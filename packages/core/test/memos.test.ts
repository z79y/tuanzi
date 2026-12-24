/**
 * 备忘录(F5「它的记忆力」)意图解析与列表纯逻辑。
 * 三条通路:帮我记着 X(存)/ 我要干嘛(背)/ 忘掉 X(删)。
 * R6 同款保守:动词词头精确匹配,拿不准当聊天。
 * @author ZHANGYU1507
 * @date 2026-09-30
 */
import { describe, it, expect } from 'vitest';
import * as memos from '../src/memos';
import {
  matchMemoAdd, matchMemoList, matchMemoForget, matchMemoReminder,
  addMemo, addMemoReminder, findMemoReminder, dueMemoReminders, completeMemoReminders, forgetMemo, Memo,
} from '../src/memos';

const T0 = Date.UTC(2026, 8, 30, 12, 0, 0);

describe('matchMemoAdd(帮我记着 X)', () => {
  it('记着/记住/记一下/记个 各形态', () => {
    expect(matchMemoAdd('帮我记着下午 Review 代码')).toBe('下午 Review 代码');
    expect(matchMemoAdd('记住买牛奶')).toBe('买牛奶');
    expect(matchMemoAdd('记一下 周三复诊')).toBe('周三复诊');
    expect(matchMemoAdd('团子,帮我记个事儿:带伞')).toBe('事儿:带伞');
  });
  it('光杆动词/非记忆意图不命中', () => {
    expect(matchMemoAdd('记着')).toBeNull();
    expect(matchMemoAdd('我记得你说过')).toBeNull(); // 「我记得」是回忆不是指令
    expect(matchMemoAdd('今天很开心')).toBeNull();
  });
});

describe('matchMemoReminder(定时提醒)', () => {
  const now = new Date(2026, 10, 25, 10, 0, 0).getTime();
  const at = (dayOffset: number, hour: number, minute = 0): number => {
    const value = new Date(now);
    value.setDate(value.getDate() + dayOffset);
    value.setHours(hour, minute, 0, 0);
    return value.getTime();
  };

  it('无日期默认今天，明天/后天按本地日历日偏移', () => {
    expect(matchMemoReminder('在15点提醒我喝水', now))
      .toEqual({ text: '喝水', remindAt: at(0, 15) });
    expect(matchMemoReminder('明天15点提醒我交作业', now))
      .toEqual({ text: '交作业', remindAt: at(1, 15) });
    expect(matchMemoReminder('后天15点05分提醒我吃药', now))
      .toEqual({ text: '吃药', remindAt: at(2, 15, 5) });
  });

  it('支持下午、点半与冒号分钟，事情文本不带走时间词', () => {
    expect(matchMemoReminder('团子,今天下午3点提醒我开会', now))
      .toEqual({ text: '开会', remindAt: at(0, 15) });
    expect(matchMemoReminder('15点半提醒我喝水', now))
      .toEqual({ text: '喝水', remindAt: at(0, 15, 30) });
    expect(matchMemoReminder('明天15:30提醒我交作业', now))
      .toEqual({ text: '交作业', remindAt: at(1, 15, 30) });
  });

  it('过去时间仍保留在今天并交由到期提示处理，不擅自滚到明天', () => {
    const afternoon = new Date(2026, 10, 25, 16, 0, 0).getTime();
    expect(matchMemoReminder('15点提醒我喝水', afternoon))
      .toEqual({ text: '喝水', remindAt: at(0, 15) });
  });

  it('非法时间、空事项与非提醒聊天一律不命中', () => {
    expect(matchMemoReminder('明天25点提醒我喝水', now)).toBeNull();
    expect(matchMemoReminder('明天15:60提醒我喝水', now)).toBeNull();
    expect(matchMemoReminder('明天15点提醒我', now)).toBeNull();
    expect(matchMemoReminder('明天15点天气怎么样', now)).toBeNull();
  });
});

describe('matchMemoList(背给我听)', () => {
  it('问法各形态', () => {
    expect(matchMemoList('我今天要干嘛')).toBe(true);
    expect(matchMemoList('你记着什么')).toBe(true);
    expect(matchMemoList('备忘录')).toBe(true);
    expect(matchMemoList('我有什么事情来着')).toBe(true);
  });
  it('闲聊不命中', () => {
    expect(matchMemoList('你在干嘛呢')).toBe(false); // 问它,不是问备忘录
    expect(matchMemoList('今天天气怎么样')).toBe(false);
  });
});

describe('matchMemoForget(忘掉 X)', () => {
  it('忘掉/别记/删了 各形态', () => {
    expect(matchMemoForget('忘掉买牛奶')).toBe('买牛奶');
    expect(matchMemoForget('别记复诊了')).toBe('复诊');
    expect(matchMemoForget('把带伞删了')).toBe('带伞');
  });
  it('闲聊不命中', () => {
    expect(matchMemoForget('忘不了你')).toBeNull();
  });
});

describe('memos 列表纯逻辑(单写者数据)', () => {
  const m = (id: number, text: string): Memo => ({ id, text, createdAt: T0 + id });

  it('addMemo:追加尾部,id 自增;空文本拒收;超上限从头裁', () => {
    let list: Memo[] = [];
    list = addMemo(list, '第一件事', T0)!;
    list = addMemo(list, '第二件事', T0 + 1)!;
    expect(list.map((x) => x.text)).toEqual(['第一件事', '第二件事']);
    expect(list[1]!.id).toBe(list[0]!.id + 1);
    expect(addMemo(list, '  ', T0 + 2)).toBeNull(); // 空文本
    const full: Memo[] = Array.from({ length: 50 }, (_, i) => m(i + 1, `事${i}`));
    const over = addMemo(full, '挤进来', T0)!;
    expect(over).toHaveLength(50);
    expect(over[49]!.text).toBe('挤进来');
    expect(over[0]!.text).toBe('事1'); // 头被裁
  });

  it('定时备忘保存 remindAt；提前 5 分钟进入状态栏，已播报后撤下', () => {
    const remindAt = new Date(2026, 10, 25, 15, 0, 0).getTime();
    const next = addMemoReminder([], { text: '喝水', remindAt }, T0)!;
    expect(next).toEqual([{ id: 1, text: '喝水', createdAt: T0, remindAt }]);
    const early = new Date(2026, 10, 25, 14, 54, 59).getTime();
    const lead = new Date(2026, 10, 25, 14, 55, 0).getTime();
    expect(findMemoReminder(next, early)).toBeNull();
    expect(findMemoReminder(next, lead)).toEqual(next[0]);
    expect(findMemoReminder(next, remindAt + 60_000)).toEqual(next[0]); // 未播报到点后仍保留
    expect(findMemoReminder([{ ...next[0]!, remindedAt: remindAt }], lead)).toBeNull();
  });

  it('到期只选未播报备忘，成功播报后删除对应条目且不改其他备忘', () => {
    const remindAt = T0 + 10_000;
    const list = [
      { ...m(1, '喝水'), remindAt },
      { ...m(2, '作业'), remindAt, remindedAt: remindAt },
      m(3, '普通备忘'),
    ];
    expect(dueMemoReminders(list, remindAt - 1)).toEqual([]);
    expect(dueMemoReminders(list, remindAt)).toEqual([list[0]]);

    const completed = completeMemoReminders(list, [1]);
    expect(completed).toEqual([list[1], list[2]]);
    expect(completed[0]).toBe(list[1]);
    expect(completed[1]).toBe(list[2]);
    expect(list).toHaveLength(3);
  });

  it('forgetMemo:关键词包含匹配删第一条命中;没命中返回 null;不改入参', () => {
    const list = [m(1, '买牛奶'), m(2, '买牛奶和鸡蛋'), m(3, '复诊')];
    const next = forgetMemo(list, '买牛奶');
    expect(next!.map((x) => x.text)).toEqual(['买牛奶和鸡蛋', '复诊']);
    expect(list).toHaveLength(3); // 纯函数不改入参
    expect(forgetMemo(list, '不存在')).toBeNull();
  });

  it('deleteMemoById:面板按稳定 id 精确删除,同文本不误删;不存在返回 null', () => {
    const del = (memos as { deleteMemoById?: (list: Memo[], id: number) => Memo[] | null }).deleteMemoById;
    expect(del).toBeTypeOf('function');
    const list = [m(1, '买牛奶'), m(2, '买牛奶'), m(3, '复诊')];
    expect(del!(list, 2)).toEqual([m(1, '买牛奶'), m(3, '复诊')]);
    expect(list).toHaveLength(3);
    expect(del!(list, 99)).toBeNull();
  });
});
