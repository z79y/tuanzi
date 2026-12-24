/**
 * chat 事件:心情 +10(每小时限 1 次,spec §4.1);协议校验文本上限
 * @author ZHANGYU1507
 * @date 2026-09-19
 */
import { describe, it, expect } from 'vitest';
import { newPet, withDefaults, CHAT_TEXT_MAX } from '../src/types';
import { applyEvent } from '../src/events';
import { parseEventLine, toPetEvent, serializeEventLine } from '../src/protocol';

const T0 = Date.UTC(2026, 8, 19, 9, 0, 0);
const HOUR = 3_600_000;

describe('chat 事件(心情 +10,每小时限 1 次)', () => {
  it('首次聊天:mood +10,reactions=[happy],记录 lastChatAt', () => {
    const p = { ...newPet('x', T0), mood: 50 };
    const r = applyEvent(p, { type: 'chat', text: '你好呀' }, T0);
    expect(r.state.mood).toBe(60);
    expect(r.state.lastChatAt).toBe(T0);
    expect(r.reactions).toContain('happy');
  });
  it('1 小时内第二次:无效;1 小时后:放行', () => {
    const p = { ...newPet('x', T0), mood: 50 };
    const s1 = applyEvent(p, { type: 'chat', text: '一' }, T0).state;
    expect(applyEvent(s1, { type: 'chat', text: '二' }, T0 + HOUR - 1).state.mood).toBe(60);
    expect(applyEvent(s1, { type: 'chat', text: '三' }, T0 + HOUR).state.mood).toBe(70);
  });
  it('M2 旧 state(无 lastChatAt)经 withDefaults 兼容', () => {
    const legacy = newPet('x', T0) as unknown as Record<string, unknown>;
    delete legacy.lastChatAt;
    const r = applyEvent(withDefaults(legacy as never), { type: 'chat', text: 'hi' }, T0);
    expect(r.state.mood).toBe(100); // 90+10 封顶? 初始 100 → 仍 100
    expect(r.state.lastChatAt).toBe(T0);
  });
});

describe('chat 协议行', () => {
  it('序列化/解析往返', () => {
    const line = serializeEventLine({ type: 'chat', text: '团子你怎么看' }, T0);
    const parsed = parseEventLine(line);
    expect(parsed && toPetEvent(parsed)).toEqual({ type: 'chat', text: '团子你怎么看' });
  });
  it('空文本/超长文本/非字符串 → null', () => {
    expect(toPetEvent({ type: 'chat', ts: 1, meta: { text: '' } })).toBeNull();
    expect(toPetEvent({ type: 'chat', ts: 1, meta: { text: 'x'.repeat(CHAT_TEXT_MAX + 1) } })).toBeNull();
    expect(toPetEvent({ type: 'chat', ts: 1, meta: { text: 42 } })).toBeNull();
  });
  it('PROTOCOL_FIXTURES 含 chat 行', async () => {
    const { PROTOCOL_FIXTURES } = await import('../src/protocol');
    expect(PROTOCOL_FIXTURES.some((l) => l.includes('"chat"'))).toBe(true);
  });
});
