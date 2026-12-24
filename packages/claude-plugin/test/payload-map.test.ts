/**
 * hook stdin payload → 协议事件行 的纯映射(Claude Code hook 契约)
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { describe, it, expect } from 'vitest';
import { payloadToEvent, BUILD_TEST_PATTERN } from '../src/payload-map';

const T0 = 1758000000000;

describe('payloadToEvent(Bash)', () => {
  it('exit 0 且命中构建/测试关键词 → command_result{ok:true,kind:build_test}', () => {
    const e = payloadToEvent(
      { tool_name: 'Bash', tool_input: { command: 'npm run test' }, tool_response: { exit_code: 0 } },
      T0,
    );
    expect(e).toEqual({ type: 'command_result', ts: T0, meta: { ok: true, kind: 'build_test' } });
  });
  it('exit≠0 → ok:false,不带 kind', () => {
    const e = payloadToEvent(
      { tool_name: 'Bash', tool_input: { command: 'npm run test' }, tool_response: { exit_code: 1 } },
      T0,
    );
    expect(e).toEqual({ type: 'command_result', ts: T0, meta: { ok: false } });
  });
  it('退出码字段名漂移防御:exitCode/code 都认,缺失时按 0 处理', () => {
    expect(
      payloadToEvent({ tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: { exitCode: 2 } }, T0)?.meta,
    ).toEqual({ ok: false });
    expect(
      payloadToEvent({ tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: {} }, T0)?.meta,
    ).toEqual({ ok: true });
  });
  it('PostToolUseFailure 没有成功响应体时仍必须上报失败，不能按缺省退出码 0 误判', () => {
    const e = payloadToEvent(
      {
        hook_event_name: 'PostToolUseFailure',
        tool_name: 'Bash',
        tool_input: { command: 'npx vitest run broken.test.ts' },
      },
      T0,
    );
    expect(e).toEqual({ type: 'command_result', ts: T0, meta: { ok: false } });
  });
  it('BUILD_TEST_PATTERN 覆盖常见构建/测试命令', () => {
    for (const cmd of ['npm run test', 'npx vitest run', 'cargo build', 'gradle test', 'make', 'tsc -p .', 'pytest']) {
      expect(BUILD_TEST_PATTERN.test(cmd), cmd).toBe(true);
    }
    expect(BUILD_TEST_PATTERN.test('ls -la')).toBe(false);
  });
  it('收紧:裸 npm run 不误判(dev/build 以外的 script 不算构建测试)', () => {
    expect(BUILD_TEST_PATTERN.test('npm run dev')).toBe(false);
    expect(BUILD_TEST_PATTERN.test('npm run lint')).toBe(false);
    expect(BUILD_TEST_PATTERN.test('npm run build')).toBe(true);
    expect(BUILD_TEST_PATTERN.test('npm test')).toBe(true);
  });
});

describe('payloadToEvent(Edit/Write/MultiEdit)', () => {
  it('Write:按 content 行数', () => {
    const e = payloadToEvent(
      { tool_name: 'Write', tool_input: { file_path: '/a.ts', content: 'a\nb\nc\n' } },
      T0,
    );
    expect(e).toEqual({ type: 'code_written', ts: T0, meta: { lines: 3 } });
  });
  it('Edit:按 new_string 行数', () => {
    const e = payloadToEvent(
      { tool_name: 'Edit', tool_input: { file_path: '/a.ts', old_string: 'x', new_string: '1\n2\n' } },
      T0,
    );
    expect(e).toEqual({ type: 'code_written', ts: T0, meta: { lines: 2 } });
  });
  it('MultiEdit:累加各 edit 行数', () => {
    const e = payloadToEvent(
      {
        tool_name: 'MultiEdit',
        tool_input: { file_path: '/a.ts', edits: [
          { old_string: 'a', new_string: '1\n2\n' },
          { old_string: 'b', new_string: '3\n' },
        ] },
      },
      T0,
    );
    expect(e).toEqual({ type: 'code_written', ts: T0, meta: { lines: 3 } });
  });
});

describe('payloadToEvent(无关工具)', () => {
  it('Read/Glob → null', () => {
    expect(payloadToEvent({ tool_name: 'Read', tool_input: {}, tool_response: {} }, T0)).toBeNull();
  });
});
