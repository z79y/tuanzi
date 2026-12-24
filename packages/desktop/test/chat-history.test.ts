/**
 * chat-history 纯函数单测:滚动缓冲 appendRound / 日志解析 parseChatLog(kind 语义)
 * / 序列化 roundtrip / withTimeDividers 时间分隔
 * @author ZHANGYU1507
 * @date 2026-09-29
 */
import { describe, it, expect } from 'vitest';
import { ChatTurn } from '@tuanzi/core';
import {
  appendRound, parseChatLog, turnToLogLine, withTimeDividers, TIME_DIVIDER_GAP_MS,
} from '../src/chat-history';

const T0 = Date.UTC(2026, 8, 29, 9, 0, 0);

describe('appendRound(滚动缓冲,只服务 chat)', () => {
  it('追加一轮 = 用户句 + 团子句,kind 一律 chat;user/pet 各自 ts 保留(提问/回话时刻拆真);不改入参', () => {
    const before: ChatTurn[] = [{ role: 'user', kind: 'chat', text: '早', ts: T0 }];
    const next = appendRound(before, { text: '我在减肥', ts: T0 + 1 }, { text: '加油嗷!', ts: T0 + 2 });
    expect(next.map((t) => t.role)).toEqual(['user', 'user', 'pet']);
    expect(next[1]).toMatchObject({ kind: 'chat', text: '我在减肥', ts: T0 + 1 });
    expect(next[2]).toMatchObject({ kind: 'chat', text: '加油嗷!', ts: T0 + 2 });
    expect(before).toHaveLength(1); // 纯函数:入参不被改
  });

  it('超过上限从头裁,只留末尾 maxRounds 轮(一轮 = 2 条)', () => {
    let h: ChatTurn[] = [];
    for (let i = 0; i < 5; i++) {
      h = appendRound(h, { text: `u${i}`, ts: T0 + i }, { text: `p${i}`, ts: T0 + i }, 2); // maxRounds=2 → 最多 4 条
    }
    expect(h).toHaveLength(4);
    expect(h.map((t) => t.text)).toEqual(['u3', 'p3', 'u4', 'p4']); // 旧的被裁掉
  });
});

describe('parseChatLog(chat-log.jsonl 读回)', () => {
  it('逐行解析合法 turn;空行/坏 JSON/缺字段行一律跳过不炸;旧格式行 kind 归一化为 chat', () => {
    const text = [
      '{"role":"user","text":"早","ts":1}',
      '',
      'not-json{',
      '{"role":"admin","text":"越权角色","ts":2}',
      '{"role":"pet","text":"缺 ts 不行"}',
      '{"role":"pet","text":"早呀","ts":2,"kind":"bubble"}',
    ].join('\n');
    const turns = parseChatLog(text);
    expect(turns).toEqual([
      { role: 'user', text: '早', ts: 1, kind: 'chat' },   // 旧行无 kind → chat
      { role: 'pet', text: '早呀', ts: 2, kind: 'bubble' },
    ]);
  });

  it('maxLines 截尾(记录窗限量渲染)', () => {
    const lines: string[] = [];
    for (let i = 0; i < 4; i++) {
      lines.push(turnToLogLine({ role: 'user', kind: 'chat', text: `u${i}`, ts: i }));
      lines.push(turnToLogLine({ role: 'pet', kind: 'chat', text: `p${i}`, ts: i }));
    }
    const turns = parseChatLog(lines.join('\n'), { maxLines: 4 });
    expect(turns.map((t) => t.text)).toEqual(['u2', 'p2', 'u3', 'p3']);
  });

  it('kinds 过滤:先滤后截——尾巴全是气泡时,记忆照样捞到更早的 chat', () => {
    const lines = [
      turnToLogLine({ role: 'user', kind: 'chat', text: '早安', ts: 1 }),
      turnToLogLine({ role: 'pet', kind: 'chat', text: '早呀', ts: 2 }),
      // 之后刷了一屏气泡台词(测试挂了它蔫、喂食它喊香…)
      turnToLogLine({ role: 'pet', kind: 'bubble', text: '呜…', ts: 3 }),
      turnToLogLine({ role: 'pet', kind: 'bubble', text: '好吃!', ts: 4 }),
      turnToLogLine({ role: 'pet', kind: 'bubble', text: '嗝', ts: 5 }),
    ].join('\n');
    const memory = parseChatLog(lines, { kinds: ['chat'], maxLines: 4 });
    expect(memory.map((t) => t.text)).toEqual(['早安', '早呀']); // 气泡噪音进不了记忆
    const all = parseChatLog(lines, { maxLines: 100 });
    expect(all).toHaveLength(5); // 记录窗全收
  });
});

describe('roundtrip(写入再读回)', () => {
  it('appendRound 产出序列化后 parseChatLog 原样读回', () => {
    let h: ChatTurn[] = [];
    h = appendRound(h, { text: '今天写得动吗', ts: T0 }, { text: '写得动!', ts: T0 });
    h = appendRound(h, { text: '真的吗', ts: T0 + 1 }, { text: '真的!', ts: T0 + 1 });
    const log = h.map(turnToLogLine).join('\n');
    expect(parseChatLog(log, { maxLines: 100 })).toEqual(h);
  });
});

describe('withTimeDividers(微信风时间分隔条)', () => {
  const u = (text: string, ts: number): ChatTurn => ({ role: 'user', kind: 'chat', text, ts });

  it('空列表 → 空;首条之前必插一条时间条', () => {
    expect(withTimeDividers([])).toEqual([]);
    const rows = withTimeDividers([u('早', T0)]);
    expect(rows).toEqual([
      { type: 'divider', ts: T0 },
      { type: 'turn', turn: u('早', T0) },
    ]);
  });

  it('间隔 >5 分钟插新时间条;≤5 分钟不插', () => {
    const rows = withTimeDividers([
      u('a', T0),
      u('b', T0 + TIME_DIVIDER_GAP_MS),           // 距 a 正好 5 分钟:不算超
      u('c', T0 + 2 * TIME_DIVIDER_GAP_MS + 1),   // 距 b 超 5 分钟:插
      u('d', T0 + 2 * TIME_DIVIDER_GAP_MS + 2),   // 距 c 仅 1ms:不插
    ]);
    expect(rows.filter((r) => r.type === 'divider')).toHaveLength(2);
    expect(rows.map((r) => r.type)).toEqual([
      'divider', 'turn', 'turn', 'divider', 'turn', 'turn',
    ]);
  });
});
