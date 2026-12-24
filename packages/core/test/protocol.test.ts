/**
 * events.jsonl 协议:序列化/解析/转换 + 跨包契约 fixture
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { describe, it, expect } from 'vitest';
import {
  serializeEventLine, parseEventLine, toPetEvent, PROTOCOL_FIXTURES,
} from '../src/protocol';

const T0 = Date.UTC(2026, 8, 18, 9, 0, 0);

describe('serializeEventLine', () => {
  it('无 meta 的事件不带 meta 字段', () => {
    expect(serializeEventLine({ type: 'session_start' }, T0))
      .toBe('{"type":"session_start","ts":' + T0 + '}');
  });
  it('带负载的事件负载进 meta', () => {
    expect(serializeEventLine({ type: 'code_written', lines: 42 }, T0))
      .toBe('{"type":"code_written","ts":' + T0 + ',"meta":{"lines":42}}');
  });
});

describe('parseEventLine / toPetEvent', () => {
  it('合法行解析出事件;脏行/未知类型静默跳过(null)', () => {
    expect(parseEventLine('{"type":"feed","ts":1}')).toEqual({ type: 'feed', ts: 1 });
    expect(parseEventLine('{烂掉了')).toBeNull();
    expect(parseEventLine('')).toBeNull();
    expect(toPetEvent({ type: 'future_event_v9', ts: 1 })).toBeNull(); // 向前兼容
  });
  it('meta 字段类型不对 → null(不允许坏数据进状态机)', () => {
    expect(toPetEvent({ type: 'code_written', ts: 1, meta: { lines: '42' } })).toBeNull();
    expect(toPetEvent({ type: 'command_result', ts: 1, meta: { ok: 1 } })).toBeNull();
    expect(toPetEvent({ type: 'session_end', ts: 1, meta: {} })).toBeNull();
  });
  it.each([-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    'code_written.lines 必须为非负安全整数，拒绝: %s',
    (lines) => {
      expect(toPetEvent({ type: 'code_written', ts: 1, meta: { lines } })).toBeNull();
    },
  );
  it.each([-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    'session_end.durationMin 必须为非负安全整数，拒绝: %s',
    (durationMin) => {
      expect(toPetEvent({ type: 'session_end', ts: 1, meta: { durationMin } })).toBeNull();
    },
  );
  it.each([-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    'toPetEvent 拒绝非法事件时间戳: %s',
    (ts) => {
      expect(toPetEvent({ type: 'feed', ts })).toBeNull();
    },
  );
  it('parseEventLine 拒绝负数、超精度及 JSON 解析后的无限时间戳', () => {
    for (const ts of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(parseEventLine(JSON.stringify({ type: 'feed', ts }))).toBeNull();
    }
    expect(parseEventLine('{"type":"feed","ts":1e400}')).toBeNull();
    expect(parseEventLine('{"type":"feed","ts":0}')).toEqual({ type: 'feed', ts: 0 });
  });
  it('正常整数 lines/durationMin 契约保持不变', () => {
    expect(toPetEvent({ type: 'code_written', ts: 1, meta: { lines: 0 } }))
      .toEqual({ type: 'code_written', lines: 0 });
    expect(toPetEvent({ type: 'code_written', ts: 1, meta: { lines: 42 } }))
      .toEqual({ type: 'code_written', lines: 42 });
    expect(toPetEvent({ type: 'session_end', ts: 1, meta: { durationMin: 130 } }))
      .toEqual({ type: 'session_end', durationMin: 130 });
  });
  it('command_result 的 kind 只认 build_test,其余丢弃为 undefined', () => {
    expect(toPetEvent({ type: 'command_result', ts: 1, meta: { ok: true, kind: 'build_test' } }))
      .toEqual({ type: 'command_result', ok: true, kind: 'build_test' });
    expect(toPetEvent({ type: 'command_result', ts: 1, meta: { ok: true, kind: 'hack' } }))
      .toEqual({ type: 'command_result', ok: true, kind: undefined });
  });
});

describe('PROTOCOL_FIXTURES(跨包契约:plugin 与 desktop 都拿它做解析测试)', () => {
  it('每条 fixture 都能解析成合法 PetEvent', () => {
    for (const line of PROTOCOL_FIXTURES) {
      const parsed = parseEventLine(line);
      expect(parsed, `fixture 应可解析: ${line}`).not.toBeNull();
      expect(toPetEvent(parsed!), `fixture 应可转换: ${line}`).not.toBeNull();
    }
    expect(PROTOCOL_FIXTURES.length).toBeGreaterThanOrEqual(8); // 8 种事件全覆盖
  });
});
