/**
 * events.jsonl 线协议:hooks(生产者)与 desktop(消费者)之间的唯一契约
 * 每行一个 JSON:{type, ts, meta?};未知类型/脏行静默跳过(向前兼容)
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { PetEvent } from './events';
import { CHAT_TEXT_MAX } from './types';

/** 线上一行的形状 */
export interface EventLine {
  type: string;
  ts: number;
  meta?: Record<string, unknown>;
}

/**
 * 把状态机事件序列化为一行 JSON(无 meta 的事件不带 meta 字段)
 * @param event PetEvent
 * @param now   事件时间 ms epoch
 */
export function serializeEventLine(event: PetEvent, now: number): string {
  const { type, ...rest } = event;
  const line: EventLine = { type, ts: now };
  if (Object.keys(rest).length > 0) line.meta = rest;
  return JSON.stringify(line);
}

/** 协议中的行数、分钟数与 epoch 毫秒均由生产端取整;拒绝小数及超出安全整数范围的值。 */
function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * 解析一行;脏数据返回 null(调用方静默跳过)。
 * @param line events.jsonl 单行文本
 * @returns 具有合法事件名与非负安全整数时间戳的协议行;非法输入返回 null
 */
export function parseEventLine(line: string): EventLine | null {
  if (!line.trim()) return null;
  try {
    const v: unknown = JSON.parse(line);
    if (typeof v !== 'object' || v === null) return null;
    const e = v as Record<string, unknown>;
    if (typeof e.type !== 'string' || !isNonNegativeSafeInteger(e.ts)) return null;
    return e as unknown as EventLine;
  } catch {
    return null;
  }
}

/**
 * 协议行 → 状态机事件;未知类型/字段形状不符返回 null。
 * NOTE: 这里做严格校验——events.jsonl 是不可信输入(hook 进程外写入)。
 * @param line 已通过基本形状检查的协议行
 * @returns 可进入状态机的事件;未知类型、非法时间戳或字段形状不符返回 null
 */
export function toPetEvent(line: EventLine): PetEvent | null {
  if (!isNonNegativeSafeInteger(line.ts)) return null;
  const meta = line.meta ?? {};
  switch (line.type) {
    case 'feed':
    case 'pet_click':
    case 'revive':
    case 'session_start':
    case 'turn_end':
      return { type: line.type };
    case 'code_written': {
      const { lines } = meta;
      return isNonNegativeSafeInteger(lines) ? { type: 'code_written', lines } : null;
    }
    case 'command_result': {
      const { ok, kind } = meta;
      if (typeof ok !== 'boolean') return null;
      return { type: 'command_result', ok, kind: kind === 'build_test' ? 'build_test' : undefined };
    }
    case 'session_end': {
      const { durationMin } = meta;
      return isNonNegativeSafeInteger(durationMin)
        ? { type: 'session_end', durationMin }
        : null;
    }
    case 'chat': {
      const { text } = meta;
      return typeof text === 'string' && text.length > 0 && text.length <= CHAT_TEXT_MAX
        ? { type: 'chat', text }
        : null;
    }
    default:
      return null;
  }
}

/** 跨包契约 fixture:9 种事件共 10 条(command_result 含 ok:true/false 双形态);plugin 与 desktop 的测试都消费它 */
export const PROTOCOL_FIXTURES: string[] = [
  serializeEventLine({ type: 'feed' }, 1758000000000),
  serializeEventLine({ type: 'pet_click' }, 1758000000001),
  serializeEventLine({ type: 'revive' }, 1758000000002),
  serializeEventLine({ type: 'session_start' }, 1758000000003),
  serializeEventLine({ type: 'code_written', lines: 42 }, 1758000000004),
  serializeEventLine({ type: 'command_result', ok: true, kind: 'build_test' }, 1758000000005),
  serializeEventLine({ type: 'command_result', ok: false }, 1758000000006),
  serializeEventLine({ type: 'turn_end' }, 1758000000007),
  serializeEventLine({ type: 'session_end', durationMin: 130 }, 1758000000008),
  serializeEventLine({ type: 'chat', text: '团子你怎么看' }, 1758000000009),
];
