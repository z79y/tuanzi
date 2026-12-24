/**
 * Claude Code hook stdin payload → events.jsonl 协议行 的纯映射
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { EventLine } from '@tuanzi/core';

/**
 * 构建/测试类命令的粗匹配(spec:初版按关键词)。
 * NOTE: 不含裸「npm run」——它会命中 npm run dev 等一切 script;
 * npm run test/build 已由 test/build 关键词自然覆盖。
 */
export const BUILD_TEST_PATTERN =
  /\b(test|vitest|jest|pytest|build|gradle|make|cargo|tsc)\b/i;

interface HookPayload {
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_response?: Record<string, unknown>;
}

/** 退出码字段名漂移防御:exit_code / exitCode / code 都认,缺失按 0 */
function exitCodeOf(resp: Record<string, unknown> | undefined): number {
  if (!resp) return 0;
  const v = resp.exit_code ?? resp.exitCode ?? resp.code;
  return typeof v === 'number' ? v : 0;
}

function countLines(text: unknown): number {
  if (typeof text !== 'string' || text.length === 0) return 0;
  return text.split('\n').filter((l) => l.length > 0).length;
}

/**
 * @param payload hook stdin JSON
 * @param now    事件时间 ms epoch(注入,便于测试)
 * @returns 协议行;无关工具/形状不符返回 null
 */
export function payloadToEvent(payload: HookPayload, now: number): EventLine | null {
  const input = payload.tool_input ?? {};
  switch (payload.tool_name) {
    case 'Bash': {
      const command = typeof input.command === 'string' ? input.command : '';
      // NOTE: 工具失败走 PostToolUseFailure，响应体没有成功时的退出码；必须按事件名判负，不能缺省成 0。
      const ok = payload.hook_event_name !== 'PostToolUseFailure' && exitCodeOf(payload.tool_response) === 0;
      const meta: Record<string, unknown> = { ok };
      if (ok && BUILD_TEST_PATTERN.test(command)) meta.kind = 'build_test';
      return { type: 'command_result', ts: now, meta };
    }
    case 'Write': {
      return { type: 'code_written', ts: now, meta: { lines: countLines(input.content) } };
    }
    case 'Edit': {
      return { type: 'code_written', ts: now, meta: { lines: countLines(input.new_string) } };
    }
    case 'MultiEdit': {
      const edits = Array.isArray(input.edits) ? input.edits : [];
      const lines = edits.reduce(
        (sum: number, e) => sum + countLines((e as Record<string, unknown>).new_string),
        0,
      );
      return { type: 'code_written', ts: now, meta: { lines } };
    }
    default:
      return null;
  }
}
