/**
 * 打包产物冒烟:dist/*.mjs 自包含(无 workspace 依赖)、TUANZI_HOME 隔离下行为正确
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, rm, readFile, writeFile, mkdir, access, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newPet } from '@tuanzi/core';
import { recordSuccessfulInstall } from '../src/preflight';

const DIST = join(__dirname, '..', 'dist');
let home: string;
// HOME 也指到隔离目录:repo-discovery 缺省读 $HOME/.claude/plugins/known_marketplaces.json,
// 不隔离的话测试会发现真实仓库并真的拉起桌面端
const env = () => ({ ...process.env, TUANZI_HOME: home, HOME: home });

/** 在隔离 HOME 摆一个满足项目身份与安装指纹的假仓库；根包无 scripts，拉起后不会执行被测代码。 */
async function plantFakeRepo(): Promise<string> {
  const repo = join(home, 'tuanzi-repo');
  await mkdir(join(repo, 'packages/desktop/src-tauri'), { recursive: true });
  await mkdir(join(repo, 'packages/claude-plugin/.claude-plugin'), { recursive: true });
  await mkdir(join(repo, '.claude-plugin'), { recursive: true });
  await writeFile(join(repo, 'package.json'), JSON.stringify({ name: 'tuanzi', private: true }), 'utf8');
  await writeFile(join(repo, 'package-lock.json'), JSON.stringify({
    lockfileVersion: 3,
    packages: {
      '': { name: 'tuanzi' },
      'packages/claude-plugin': { name: '@tuanzi/claude-plugin' },
      'packages/desktop': { name: '@tuanzi/desktop' },
    },
  }), 'utf8');
  await writeFile(join(repo, 'packages/desktop/package.json'), JSON.stringify({ name: '@tuanzi/desktop' }), 'utf8');
  await writeFile(join(repo, 'packages/desktop/src-tauri/tauri.conf.json'), JSON.stringify({
    productName: 'tuanzi', identifier: 'com.tuanzi.desktop',
  }), 'utf8');
  await writeFile(join(repo, 'packages/claude-plugin/package.json'), JSON.stringify({ name: '@tuanzi/claude-plugin' }), 'utf8');
  await writeFile(join(repo, 'packages/claude-plugin/.claude-plugin/plugin.json'), JSON.stringify({ name: 'tuanzi' }), 'utf8');
  await writeFile(join(repo, '.claude-plugin/marketplace.json'), JSON.stringify({
    name: 'tuanzi', owner: { name: 'z79y' },
    plugins: [{ name: 'tuanzi', source: './packages/claude-plugin' }],
  }), 'utf8');
  await mkdir(join(repo, 'node_modules/.bin'), { recursive: true });
  await writeFile(join(repo, 'node_modules/.bin/vite'), '');
  await writeFile(join(repo, 'node_modules/.bin/tauri'), '');
  recordSuccessfulInstall(repo);
  await mkdir(join(home, '.cargo/bin'), { recursive: true });
  await writeFile(join(home, '.cargo/bin/cargo'), '');
  await mkdir(join(home, '.claude/plugins'), { recursive: true });
  await writeFile(
    join(home, '.claude/plugins/known_marketplaces.json'),
    JSON.stringify({
      tuanzi: {
        source: { source: 'git', url: 'https://github.com/z79y/tuanzi.git' },
        installLocation: repo,
      },
    }),
    'utf8',
  );
  return repo;
}

/** wake.log 是否被创建(拉起动作的副作用锚点) */
async function wakeLogExists(): Promise<boolean> {
  try {
    await access(join(home, 'wake.log'));
    return true;
  } catch {
    return false;
  }
}

beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'tuanzi-hook-')); });
afterEach(async () => { await rm(home, { recursive: true, force: true }); });

describe('dist bundle(需先 npm run build)', () => {
  it('自包含不变量:8 个产物顶层 import 全部以 node: 开头(非 node: 即回归)', async () => {
    // NOTE: 子进程在 monorepo 内跑,行为测试验不出残留的 @tuanzi/core / ../../core import,必须扫产物文本
    for (const f of ['session-start.mjs', 'post-tool-use.mjs', 'stop.mjs', 'session-end.mjs', 'user-prompt-submit.mjs', 'mcp-server.mjs', 'statusline.mjs', 'bootstrap.mjs']) {
      const code = await readFile(join(DIST, f), 'utf8');
      const specs = [...code.matchAll(/^import\s+(?:.+?\s+from\s+)?['"]([^'"]+)['"]/gm)].map((m) => m[1]!);
      expect(specs.length, `${f} 应有 node: 内置 import`).toBeGreaterThan(0);
      for (const spec of specs) expect(spec, `${f} 残留非内置依赖`).toMatch(/^node:/);
    }
  });

  it('post-tool-use:Bash payload → events.jsonl 追加一行', () => {
    execFileSync('node', [join(DIST, 'post-tool-use.mjs')], {
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'npm run test' }, tool_response: { exit_code: 0 } }),
      env: env(),
    });
    // stop hook 同样静默可用
    execFileSync('node', [join(DIST, 'stop.mjs')], { input: '{}', env: env() });
    return readFile(join(home, 'events.jsonl'), 'utf8').then((text) => {
      const lines = text.trim().split('\n');
      expect(lines).toHaveLength(2);
      expect(JSON.parse(lines[0]!)).toMatchObject({ type: 'command_result', meta: { ok: true, kind: 'build_test' } });
      expect(JSON.parse(lines[1]!)).toMatchObject({ type: 'turn_end' });
    });
  });

  it('post-tool-use:PostToolUseFailure 无 tool_response 也写入失败事件', async () => {
    execFileSync('node', [join(DIST, 'post-tool-use.mjs')], {
      input: JSON.stringify({
        hook_event_name: 'PostToolUseFailure',
        tool_name: 'Bash',
        tool_input: { command: 'npx vitest run broken.test.ts' },
        error: 'Exit code 1',
      }),
      env: env(),
    });
    const text = await readFile(join(home, 'events.jsonl'), 'utf8');
    expect(JSON.parse(text.trim())).toMatchObject({ type: 'command_result', meta: { ok: false } });
  });

  it('session-start:无 state 时输出「还没出生」上下文;有 state 时输出状态上下文', async () => {
    const out1 = execFileSync('node', [join(DIST, 'session-start.mjs')], { input: '{}', env: env(), encoding: 'utf8' });
    const ctx1 = JSON.parse(out1).hookSpecificOutput.additionalContext as string;
    expect(ctx1).toContain('还没出生');
    // 未出生统一引导 /tuanzi，由首次唤醒自动准备环境，不再要求手动启动。
    expect(ctx1).toContain('/tuanzi');

    const state = newPet('团子', Date.now());
    await writeFile(join(home, 'state.json'), JSON.stringify(state), 'utf8');
    const out2 = execFileSync('node', [join(DIST, 'session-start.mjs')], { input: '{}', env: env(), encoding: 'utf8' });
    const ctx = JSON.parse(out2).hookSpecificOutput.additionalContext as string;
    expect(ctx).toContain('团子');
    expect(ctx).toContain('Lv.0');
    // 同时事件也进了总线
    const text = await readFile(join(home, 'events.jsonl'), 'utf8');
    expect(text).toContain('"session_start"');
  });

  it('session-end:按 session.json 算时长,追加 session_end 并删除会话文件', async () => {
    const startedAt = Date.now() - 130 * 60_000;
    await writeFile(join(home, 'session.json'), JSON.stringify({ sessionId: 'smoke', startedAt }), 'utf8');
    execFileSync('node', [join(DIST, 'session-end.mjs')], { input: '{}', env: env() });
    const lines = (await readFile(join(home, 'events.jsonl'), 'utf8')).trim().split('\n');
    const end = JSON.parse(lines.at(-1)!);
    expect(end).toMatchObject({ type: 'session_end' });
    expect(end.meta.durationMin).toBeGreaterThanOrEqual(120);
    await expect(readFile(join(home, 'session.json'), 'utf8')).rejects.toThrow();
  });

  it('并发会话互不踩踏:两个 session-start 各自建档,session-end 只结算/清理本会话', async () => {
    // 会话 A 开了 130 分钟,会话 B 刚开 10 分钟
    execFileSync('node', [join(DIST, 'session-start.mjs')], {
      input: JSON.stringify({ session_id: 'A' }), env: env(),
    });
    execFileSync('node', [join(DIST, 'session-start.mjs')], {
      input: JSON.stringify({ session_id: 'B' }), env: env(),
    });
    // 把 A 的起点回拨到 130 分钟前(模拟长会话)
    const aFile = join(home, 'sessions', 'A.json');
    const a = JSON.parse(await readFile(aFile, 'utf8')) as { startedAt: number };
    a.startedAt = Date.now() - 130 * 60_000;
    await writeFile(aFile, JSON.stringify(a), 'utf8');

    // A 结束:结算 ≥120min,且 B 的会话文件原样保留
    execFileSync('node', [join(DIST, 'session-end.mjs')], {
      input: JSON.stringify({ session_id: 'A' }), env: env(),
    });
    const lines = (await readFile(join(home, 'events.jsonl'), 'utf8')).trim().split('\n');
    const end = JSON.parse(lines.at(-1)!);
    expect(end).toMatchObject({ type: 'session_end' });
    expect(end.meta.durationMin).toBeGreaterThanOrEqual(120);
    await expect(readFile(aFile, 'utf8')).rejects.toThrow();
    await expect(readFile(join(home, 'sessions', 'B.json'), 'utf8')).resolves.toContain('"B"');

    // B 结束:按 B 自己的起点结算(短会话,拿不到听话奖时长)
    execFileSync('node', [join(DIST, 'session-end.mjs')], {
      input: JSON.stringify({ session_id: 'B' }), env: env(),
    });
    const lines2 = (await readFile(join(home, 'events.jsonl'), 'utf8')).trim().split('\n');
    const endB = JSON.parse(lines2.at(-1)!);
    expect(endB.meta.durationMin).toBeLessThan(120);
  });

  it('statusline:活跃/沉睡标识 + 宠物状态 + 当前上下文 token', async () => {
    await writeFile(join(home, 'statusline.txt'), '(・-・)～ 团子 Lv.18 ♥♥ 🍙46\n', 'utf8');
    await writeFile(join(home, 'desktop.json'), JSON.stringify({ pid: process.pid, startedAt: Date.now() }), 'utf8');
    const payload = {
      context_window: {
        total_input_tokens: 12_345,
        context_window_size: 1_000_000,
        used_percentage: 1.2,
      },
    };
    const out = execFileSync('node', [join(DIST, 'statusline.mjs')], {
      input: JSON.stringify(payload), env: env(), encoding: 'utf8',
    });
    expect(out).toBe('✨ 活跃 · (・-・)～ 团子 Lv.18 ♥♥ 🍙46 · \u001b[38;2;0;255;0m🧮 12.3K/1M 1.2%\u001b[0m');

    const legacy = execFileSync('node', [join(DIST, 'statusline.mjs')], {
      input: '{}', env: env(), encoding: 'utf8',
    });
    expect(legacy).toBe('✨ 活跃 · (・-・)～ 团子 Lv.18 ♥♥ 🍙46');

    await rm(join(home, 'desktop.json'), { force: true });
    const sleeping = execFileSync('node', [join(DIST, 'statusline.mjs')], {
      input: JSON.stringify(payload), env: env(), encoding: 'utf8',
    });
    expect(sleeping).toBe('💤 沉睡 · (・-・)～ 团子 Lv.18 ♥♥ 🍙46 · \u001b[38;2;0;255;0m🧮 12.3K/1M 1.2%\u001b[0m');

    await writeFile(join(home, 'memos.json'), JSON.stringify([
      { id: 1, text: '喝水', createdAt: Date.now(), remindAt: Date.now() },
    ]), 'utf8');
    const reminder = execFileSync('node', [join(DIST, 'statusline.mjs')], {
      input: JSON.stringify(payload), env: env(), encoding: 'utf8',
    });
    expect(reminder).toBe('💤 沉睡 · (・-・)～ 团子 Lv.18 ♥♥ 🍙46 · \u001b[38;2;0;255;0m🧮 12.3K/1M 1.2%\u001b[0m · ⏰ 已到期 喝水');

    await writeFile(join(home, 'memos.json'), JSON.stringify([
      { id: 1, text: '喝水', createdAt: Date.now(), remindAt: Date.now(), remindedAt: Date.now() },
    ]), 'utf8');
    const reminded = execFileSync('node', [join(DIST, 'statusline.mjs')], {
      input: JSON.stringify(payload), env: env(), encoding: 'utf8',
    });
    expect(reminded).toBe(sleeping);

    const highContext = execFileSync('node', [join(DIST, 'statusline.mjs')], {
      input: JSON.stringify({
        context_window: {
          total_input_tokens: 800_000,
          context_window_size: 1_000_000,
          used_percentage: 80,
        },
      }),
      env: env(), encoding: 'utf8',
    });
    expect(highContext).toBe(
      '💤 沉睡 · (・-・)～ 团子 Lv.18 ♥♥ 🍙46 · \u001b[38;2;255;0;0m🧮 800K/1M 80%\u001b[0m',
    );
    expect(highContext).not.toContain('/clear');
  });

  it('坏 stdin 不崩,静默 exit 0', () => {
    expect(() =>
      execFileSync('node', [join(DIST, 'post-tool-use.mjs')], { input: '不是json', env: env() }),
    ).not.toThrow();
  });

  it('user-prompt-submit:喊团子 → 注入 persona + chat 事件进总线;没喊 → 零输出', async () => {
    const state = newPet('团子', Date.now());
    await writeFile(join(home, 'state.json'), JSON.stringify(state), 'utf8');

    const out = execFileSync('node', [join(DIST, 'user-prompt-submit.mjs')], {
      input: JSON.stringify({ prompt: '团子你怎么看这个方案' }), env: env(), encoding: 'utf8',
    });
    const ctx = JSON.parse(out).hookSpecificOutput.additionalContext as string;
    expect(ctx).toContain('团子你怎么看这个方案');
    const text = await readFile(join(home, 'events.jsonl'), 'utf8');
    expect(text).toContain('"chat"');

    const out2 = execFileSync('node', [join(DIST, 'user-prompt-submit.mjs')], {
      input: JSON.stringify({ prompt: '帮我修 bug', session_id: 'normal-user' }), env: env(), encoding: 'utf8',
    });
    expect(out2.trim()).toBe('');
    const heartbeat = JSON.parse(await readFile(join(home, 'sessions', 'normal-user.json'), 'utf8')) as { lastActiveAt?: number };
    expect(typeof heartbeat.lastActiveAt).toBe('number');
  });

  it('session-start 唤醒:autoWake=true 且桌面没跑、仓库可发现 → 拉起(写 wake.log)+ 首次孵化提示进上下文', async () => {
    await plantFakeRepo();
    await writeFile(join(home, 'config.json'), JSON.stringify({ autoWake: true }), 'utf8');
    const out = execFileSync('node', [join(DIST, 'session-start.mjs')], { input: '{}', env: env(), encoding: 'utf8' });
    expect(await wakeLogExists()).toBe(true);
    const ctx = JSON.parse(out).hookSpecificOutput.additionalContext as string;
    expect(ctx).toContain('孵化');
  });

  it('session-start 唤醒:autoWake 缺省(REQ-019 默认 true)→ 仓库可发现即自动拉起(写 wake.log)', async () => {
    await plantFakeRepo();
    execFileSync('node', [join(DIST, 'session-start.mjs')], { input: '{}', env: env() });
    expect(await wakeLogExists()).toBe(true);
  });

  it('session-start 唤醒:多终端同时开会话,第二个终端只报「另一终端在唤醒」不重复拉起', async () => {
    await plantFakeRepo();
    execFileSync('node', [join(DIST, 'session-start.mjs')], { input: '{}', env: env() });
    const out2 = execFileSync('node', [join(DIST, 'session-start.mjs')], { input: '{}', env: env(), encoding: 'utf8' });
    const ctx = JSON.parse(out2).hookSpecificOutput.additionalContext as string;
    expect(ctx).toContain('另一个 Claude 终端');
    // wake.log 只在真正 spawn 前写一行;第二次会话命中 wake.lock,不得再写第二行
    const log = await readFile(join(home, 'wake.log'), 'utf8');
    expect(log.trim().split('\n')).toHaveLength(1);
  });

  it.each([
    {
      name: 'PostToolUse',
      file: 'post-tool-use.mjs',
      payload: {
        session_id: 'existing-session', tool_name: 'Bash',
        tool_input: { command: 'npm run test' }, tool_response: { exit_code: 0 },
      },
    },
    { name: 'Stop', file: 'stop.mjs', payload: { session_id: 'existing-session' } },
    {
      name: 'UserPromptSubmit',
      file: 'user-prompt-submit.mjs',
      payload: { session_id: 'existing-session', prompt: '继续工作' },
    },
  ])('老终端活动补唤醒:$name 发现桌面退出后重新拉起', async ({ file, payload }) => {
    await plantFakeRepo();
    await writeFile(join(home, 'config.json'), JSON.stringify({ autoWake: true }), 'utf8');
    execFileSync('node', [join(DIST, file)], { input: JSON.stringify(payload), env: env() });
    expect(await wakeLogExists()).toBe(true);
  });

  it('老终端活动补唤醒:autoWake=false 时不拉起', async () => {
    await plantFakeRepo();
    await writeFile(join(home, 'config.json'), JSON.stringify({ autoWake: false }), 'utf8');
    execFileSync('node', [join(DIST, 'stop.mjs')], {
      input: JSON.stringify({ session_id: 'existing-session' }), env: env(),
    });
    expect(await wakeLogExists()).toBe(false);
  });

  it('老终端活动补唤醒:无会话 ID 或嵌套大脑活动不拉起', async () => {
    await plantFakeRepo();
    execFileSync('node', [join(DIST, 'stop.mjs')], { input: '{}', env: env() });
    execFileSync('node', [join(DIST, 'stop.mjs')], {
      input: JSON.stringify({ session_id: 'nested-brain' }),
      env: { ...env(), TUANZI_BRAIN_CALL: '1' },
    });
    expect(await wakeLogExists()).toBe(false);
  });

  it('session-start 唤醒:autoWake=false → 即使仓库可发现也不拉起(无 wake.log)', async () => {
    await plantFakeRepo();
    await writeFile(join(home, 'config.json'), JSON.stringify({ autoWake: false }), 'utf8');
    execFileSync('node', [join(DIST, 'session-start.mjs')], { input: '{}', env: env(), encoding: 'utf8' });
    expect(await wakeLogExists()).toBe(false);
  });

  it('session-start 唤醒:autoWake=true 但 desktop.json 心跳活着 → 不重复拉起(无 wake.log)', async () => {
    const repo = await plantFakeRepo();
    await writeFile(join(home, 'config.json'), JSON.stringify({ autoWake: true }), 'utf8');
    // 用指向 /bin/sleep 的临时可执行路径模拟本仓库桌面，让真实 ps 身份核验通过。
    const executable = join(repo, 'packages/desktop/src-tauri/target/debug/tuanzi-desktop');
    await mkdir(join(repo, 'packages/desktop/src-tauri/target/debug'), { recursive: true });
    await symlink('/bin/sleep', executable);
    const fakeDesktop = spawn(executable, ['30'], { stdio: 'ignore' });
    await new Promise<void>((resolve, reject) => {
      fakeDesktop.once('spawn', resolve);
      fakeDesktop.once('error', reject);
    });
    try {
      await writeFile(join(home, 'desktop.json'), JSON.stringify({ pid: fakeDesktop.pid, startedAt: 0 }), 'utf8');
      execFileSync('node', [join(DIST, 'session-start.mjs')], { input: '{}', env: env(), encoding: 'utf8' });
      expect(await wakeLogExists()).toBe(false);
    } finally {
      fakeDesktop.kill('SIGTERM');
    }
  });

  it('session-start 唤醒:仓库发现不到 → 静默不拉起,上下文仍是「还没出生」', async () => {
    const out = execFileSync('node', [join(DIST, 'session-start.mjs')], { input: '{}', env: env(), encoding: 'utf8' });
    expect(await wakeLogExists()).toBe(false);
    expect(JSON.parse(out).hookSpecificOutput.additionalContext).toContain('还没出生');
  });

  it('大脑自调用防回声:TUANZI_BRAIN_CALL=1 时 hooks 照常静默跑完,但事件和会话心跳都不写', async () => {
    // 模拟桌面 claude-code 大脑 spawn 的嵌套会话:run_claude_code 会给子进程打这个标记
    const brainEnv = () => ({ ...env(), TUANZI_BRAIN_CALL: '1' });
    const session = { session_id: 'nested-brain' };
    execFileSync('node', [join(DIST, 'session-start.mjs')], { input: JSON.stringify(session), env: brainEnv() });
    execFileSync('node', [join(DIST, 'session-end.mjs')], { input: JSON.stringify(session), env: brainEnv() });
    // SessionEnd 之后再跑 Stop/PostToolUse,也不得把嵌套会话心跳重新造出来。
    execFileSync('node', [join(DIST, 'post-tool-use.mjs')], {
      input: JSON.stringify({ ...session, tool_name: 'Bash', tool_input: { command: 'npm run test' }, tool_response: { exit_code: 0 } }),
      env: brainEnv(),
    });
    execFileSync('node', [join(DIST, 'stop.mjs')], { input: JSON.stringify(session), env: brainEnv() });
    execFileSync('node', [join(DIST, 'user-prompt-submit.mjs')], {
      input: JSON.stringify({ ...session, prompt: '团子你怎么看' }), env: brainEnv(),
    });
    // 五个 hook 全跑完,事件总线和活跃会话目录都必须保持为空——有回声就会越说越起劲,也会挡住自动退出。
    await expect(readFile(join(home, 'events.jsonl'), 'utf8')).rejects.toThrow();
    await expect(readFile(join(home, 'sessions', 'nested-brain.json'), 'utf8')).rejects.toThrow();
  });
});
