/**
 * ClaudeCodeBrain:prompt 组装 / 输出解析 / 失败语义
 * 子进程层全部注入替身(execFile double),单测不联网、不真调 claude
 * @author ZHANGYU1507
 * @date 2026-09-21
 */
import { describe, it, expect } from 'vitest';
import { newPet, DEFAULT_CONFIG } from '../src/types';
import { withFallback } from '../src/brain';
import { TemplateBrain } from '../src/template-brain';
import { CHAT_LINES } from '../src/lines';
import { ClaudeCodeBrain, parseClaudeCodeOutput, ClaudeCodeRunner } from '../src/claude-code-brain';
import { makeClaudeCodeRunner, ExecFileLike, CLAUDE_CODE_ARGS } from '../src/node/claude-code-runner';

const T0 = Date.UTC(2026, 8, 21, 9, 0, 0);
const chatCtx = (text: string) => ({
  state: newPet('x', T0),
  trigger: { kind: 'chat', text } as const,
  now: T0,
});

describe('ClaudeCodeBrain(runner 注入)', () => {
  it('组装的提示含 persona 与用户消息', async () => {
    let got = '';
    const run: ClaudeCodeRunner = (prompt) => {
      got = prompt;
      return Promise.resolve('{"result":"汪"}');
    };
    await new ClaudeCodeBrain(run).react(chatCtx('今天写得动吗'));
    expect(got).toContain('团子'); // persona(复用 buildPersonaPrompt)
    expect(got).toContain('史莱姆');
    expect(got).toContain('今天写得动吗'); // 用户消息 embed
  });

  it('带聊天记忆:prompt 尾部拼最近对话,当前句仍在', async () => {
    let got = '';
    const run: ClaudeCodeRunner = (prompt) => {
      got = prompt;
      return Promise.resolve('{"result":"汪"}');
    };
    await new ClaudeCodeBrain(run).react({
      ...chatCtx('那我呢'),
      history: [
        { role: 'user' as const, text: '我在减肥', ts: T0 - 2_000 },
        { role: 'pet' as const, text: '加油嗷!', ts: T0 - 1_000 },
      ],
    });
    expect(got).toContain('最近的对话');
    expect(got).toContain('我在减肥');
    expect(got).toContain('加油嗷!');
    expect(got).toContain('那我呢'); // 当前句不丢
  });

  it('JSON 正常解析出 result 文本(trim)', async () => {
    const brain = new ClaudeCodeBrain(() => Promise.resolve('{"result":" 咕噜咕噜~ "}'));
    await expect(brain.react(chatCtx('在吗'))).resolves.toBe('咕噜咕噜~');
  });

  it('runner 拒绝(超时/非零退出)与空输出/坏 JSON 分别 throw(交 withFallback 降级)', async () => {
    await expect(
      new ClaudeCodeBrain(() => Promise.reject(new Error('claude killed'))).react(chatCtx('x')),
    ).rejects.toThrow('killed');
    await expect(new ClaudeCodeBrain(() => Promise.resolve('')).react(chatCtx('x'))).rejects.toThrow('not json');
    await expect(
      new ClaudeCodeBrain(() => Promise.resolve('{"result":"  "}')).react(chatCtx('x')),
    ).rejects.toThrow('empty result');
  });

  it('timeoutMs 透传给执行层(默认读 DEFAULT_CONFIG.claudeCodeTimeoutMs)', async () => {
    let seen = 0;
    await new ClaudeCodeBrain((_, t) => {
      seen = t;
      return Promise.resolve('{"result":"ok"}');
    }, 1234).react(chatCtx('x'));
    expect(seen).toBe(1234);
    let seenDefault = 0;
    await new ClaudeCodeBrain((_, t) => {
      seenDefault = t;
      return Promise.resolve('{"result":"ok"}');
    }).react(chatCtx('x'));
    expect(seenDefault).toBe(DEFAULT_CONFIG.claudeCodeTimeoutMs);
    expect(DEFAULT_CONFIG.claudeCodeTimeoutMs).toBe(30_000); // 数值红线:超时默认 30s
  });
});

describe('装配级降级(withFallback 组合)', () => {
  it('ClaudeCodeBrain 失败 → 最终返回 TemplateBrain 文案', async () => {
    const brain = withFallback(
      new ClaudeCodeBrain(() => Promise.reject(new Error('spawn claude ENOENT'))),
      new TemplateBrain(() => 0), // 确定性 pick:锁定池内第一条
    );
    const text = await brain.react(chatCtx('在吗'));
    expect(CHAT_LINES.great).toContain(text); // newPet 满状态 = great 档
  });
});

describe('parseClaudeCodeOutput', () => {
  it('取 result 字段并 trim', () => {
    expect(parseClaudeCodeOutput('{"result":" 你好 "}'))
      .toBe('你好');
  });
  it('坏 JSON / 缺 result / 空文本 throw', () => {
    expect(() => parseClaudeCodeOutput('不是json')).toThrow('not json');
    expect(() => parseClaudeCodeOutput('{"type":"result"}')).toThrow('empty result');
    expect(() => parseClaudeCodeOutput('{"result":"  "}')).toThrow('empty result');
  });
});

describe('makeClaudeCodeRunner(execFile 替身)', () => {
  it('调用形态:claude + 固定参数(含 --disallowedTools),提示经 stdin,timeout 透传', async () => {
    let seen: { file?: string; args?: string[]; timeout?: number } = {};
    let stdinGot = '';
    const double: ExecFileLike = (file, args, options, cb) => {
      seen = { file, args, timeout: options.timeout };
      cb(null, '{"result":"ok"}', '');
      return { stdin: { end: (s: string) => (stdinGot = s) } };
    };
    await expect(makeClaudeCodeRunner(double)('介绍一下你自己', 5000)).resolves.toBe('{"result":"ok"}');
    expect(seen.file).toBe('claude');
    expect(seen.args).toEqual([...CLAUDE_CODE_ARGS]);
    expect(seen.args).toEqual(expect.arrayContaining(['-p', '--output-format', 'json']));
    expect(seen.args?.join(' ')).toContain('--disallowedTools');
    expect(seen.args?.join(' ')).not.toContain('介绍一下你自己'); // 提示不拼进参数(防注入)
    expect(seen.timeout).toBe(5000);
    expect(stdinGot).toBe('介绍一下你自己');
  });

  it('非零退出 reject;超时 kill(error.killed)reject;启动失败(ENOENT)reject', async () => {
    const child = { stdin: { end: () => {} } };
    const nonzero: ExecFileLike = (_f, _a, _o, cb) => (cb(new Error('exit code 1'), '', ''), child);
    await expect(makeClaudeCodeRunner(nonzero)('x', 100)).rejects.toThrow('exit code 1');
    const killed: ExecFileLike = (_f, _a, _o, cb) => (
      cb(Object.assign(new Error('claude timeout'), { killed: true }), '', ''), child
    );
    await expect(makeClaudeCodeRunner(killed)('x', 100)).rejects.toThrow('timeout');
    const enoent: ExecFileLike = (_f, _a, _o, cb) => (
      cb(Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' }), '', ''), child
    );
    await expect(makeClaudeCodeRunner(enoent)('x', 100)).rejects.toThrow('ENOENT');
  });
});
