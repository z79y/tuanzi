/**
 * 事件消费器纯逻辑:文本 → 逐行解析 → 喂状态机;脏行静默跳过
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { describe, it, expect } from 'vitest';
import {
  PROTOCOL_FIXTURES, PetEvent, serializeEventLine, ShortcutLine, applyEvent,
  createMemoryJournal, createRehatchMemoryJournal, getWeeklySummary, newPet,
  noteMemoryEvent, shouldApplyPetEvent,
} from '@tuanzi/core';
import { consumeText, consumeShortcutText } from '../src/event-consumer';

describe('consumeText', () => {
  it('fixture 全量消费,返回消费数', () => {
    const got: PetEvent[] = [];
    const n = consumeText(PROTOCOL_FIXTURES.join('\n'), (e) => got.push(e));
    expect(n).toBe(PROTOCOL_FIXTURES.length);
    expect(got[3]).toEqual({ type: 'session_start' });
    expect(got[4]).toEqual({ type: 'code_written', lines: 42 });
  });

  it('透传每条事件自带 ts(离线积压按事件时间回放,R9)', () => {
    const got: Array<[PetEvent, number]> = [];
    const t1 = 1758000000000;
    const t2 = t1 + 10 * 60_000; // 跨分钟防刷窗口,两条都该生效
    const text = [
      serializeEventLine({ type: 'code_written', lines: 42 }, t1),
      serializeEventLine({ type: 'code_written', lines: 42 }, t2),
    ].join('\n');
    const n = consumeText(text, (e, ts) => got.push([e, ts]));
    expect(n).toBe(2);
    expect(got[0]).toEqual([{ type: 'code_written', lines: 42 }, t1]);
    expect(got[1]).toEqual([{ type: 'code_written', lines: 42 }, t2]);
  });

  it('空行与脏行静默跳过,不影响好行', () => {
    const got: PetEvent[] = [];
    const n = consumeText('\n{烂掉了\n' + PROTOCOL_FIXTURES[0] + '\n\n', (e) => got.push(e));
    expect(n).toBe(1);
    expect(got).toEqual([{ type: 'feed' }]);
  });

  it('重新孵化后，已留在 seenEvents 的出生前编码事件也不能给新宠 XP 或卡住新事件', () => {
    const bornAt = 1758000100000;
    const oldAt = bornAt - 1;
    const oldEvent = { type: 'code_written', lines: 40 } as const;
    const oldState = newPet('旧团子', oldAt);
    const oldAfter = applyEvent(oldState, oldEvent, oldAt).state;
    const previous = noteMemoryEvent(createMemoryJournal(oldAt, oldAt), {
      event: oldEvent, occurredAt: oldAt, before: oldState, after: oldAfter,
    });
    let state = newPet('新团子', bornAt);
    let journal = createRehatchMemoryJournal(previous, bornAt, bornAt);
    const text = [
      serializeEventLine(oldEvent, oldAt),
      serializeEventLine({ type: 'code_written', lines: 10 }, bornAt),
    ].join('\n');

    consumeText(text, (event, ts) => {
      if (!shouldApplyPetEvent(state, event, ts, 'events-jsonl')) return;
      const before = state;
      state = applyEvent(state, event, ts).state;
      journal = noteMemoryEvent(journal, { event, occurredAt: ts, before, after: state });
    });

    expect(state.xp).toBe(1);
    expect(state.eventDedup.code_written).toBe(bornAt);
    expect(getWeeklySummary(journal, bornAt).stats.codeLines).toBe(50);
    expect(journal.seenEvents).toHaveLength(2);
  });

  it('前世文件互动不占新宠同日喂食额度，也不污染抚摸和聊天冷却', () => {
    const bornAt = 1758000100000;
    let state = { ...newPet('新团子', bornAt), satiety: 40, mood: 40 };
    const text = [
      serializeEventLine({ type: 'feed' }, bornAt - 3),
      serializeEventLine({ type: 'pet_click' }, bornAt - 2),
      serializeEventLine({ type: 'chat', text: '前世聊天' }, bornAt - 1),
      serializeEventLine({ type: 'feed' }, bornAt),
      serializeEventLine({ type: 'pet_click' }, bornAt + 1),
      serializeEventLine({ type: 'chat', text: '新生聊天' }, bornAt + 2),
    ].join('\n');

    consumeText(text, (event, ts) => {
      if (shouldApplyPetEvent(state, event, ts, 'events-jsonl')) state = applyEvent(state, event, ts).state;
    });

    expect(state.fedCountToday).toBe(1);
    expect(state.satiety).toBe(70);
    expect(state.mood).toBe(53);
    expect(state.lastPetAt).toBe(bornAt + 1);
    expect(state.lastChatAt).toBe(bornAt + 2);
  });

  it('空文本返回 0', () => {
    expect(consumeText('', () => {})).toBe(0);
  });
});

describe('consumeShortcutText(F6 CLI 快捷指令排干:shortcut_request 才收)', () => {
  it('收指令行,跳过事件行与脏行', () => {
    const got: ShortcutLine[] = [];
    const text = [
      JSON.stringify({ type: 'shortcut_request', ts: 1, meta: { action: 'lock_screen' } }),
      JSON.stringify({ type: 'shortcut_request', ts: 2, meta: { action: 'open_app', target: '微信' } }),
      PROTOCOL_FIXTURES[0]!, // feed 事件行不归这管
      '脏行',
    ].join('\n');
    const n = consumeShortcutText(text, (l) => got.push(l));
    expect(n).toBe(2);
    expect(got[0]).toEqual({ action: 'lock_screen', ts: 1, target: undefined });
    expect(got[1]).toEqual({ action: 'open_app', ts: 2, target: '微信' });
  });

  it('空文本返回 0', () => {
    expect(consumeShortcutText('', () => {})).toBe(0);
  });
});
