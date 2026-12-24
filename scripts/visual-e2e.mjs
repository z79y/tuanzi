#!/usr/bin/env node
/**
 * macOS 真实桌面视觉 E2E：隔离 HOME 启动 Tauri，注入编码事件并直接分析用户窗口截图。
 * 不读取动作日志作为通过依据；只有真实 PNG 像素满足条件才判定成功。
 *
 * @author Claude
 * @date 2026-11-19
 */
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  copyFile, mkdir, mkdtemp, readFile, rm, writeFile,
} from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeJump, analyzeSad, countGreenMarkPixels, decodePng, measureBluePet } from './visual-image.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BINARY = resolve(ROOT, 'packages/desktop/src-tauri/target/release/tuanzi-desktop');
const delay = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms));

/** 执行短命令并返回 stdout；失败时保留 stdout/stderr 便于定位原生权限问题。 */
function runText(command, args) {
  return new Promise((resolveText, reject) => {
    execFile(command, args, { cwd: ROOT, maxBuffer: 20 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        error.message += `\n${stdout}\n${stderr}`;
        reject(error);
      } else resolveText(stdout.trim());
    });
  });
}

/** 等待条件成立或超时；最后一次原生错误会作为失败原因抛出。 */
async function waitFor(probe, timeoutMs, intervalMs = 250) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try { return await probe(); } catch (error) { lastError = error; }
    await delay(intervalMs);
  }
  throw lastError ?? new Error(`等待超过 ${timeoutMs}ms`);
}

/** 文件存在才复制；测试初始状态只读真实 HOME，所有写入都落在隔离目录。 */
async function copyIfExists(name, home) {
  try {
    await copyFile(join(process.env.HOME, '.tuanzi', name), join(home, '.tuanzi', name));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

/** 通过 System Events 获取指定 PID、指定标题窗口的真实屏幕几何。 */
async function windowGeometry(pid, title = 'tuanzi') {
  const script = `
tell application "System Events"
  tell (first process whose unix id is ${pid})
    repeat with w in windows
      if name of w is "${title}" then
        set p to position of w
        set s to size of w
        return (item 1 of p as text) & "," & (item 2 of p as text) & "," & (item 1 of s as text) & "," & (item 2 of s as text)
      end if
    end repeat
  end tell
end tell`;
  const output = await runText('osascript', ['-e', script]);
  if (!output) throw new Error(`PID ${pid} 尚未出现窗口 ${title}`);
  const parts = output.split(',').map((value) => Number(value.trim()));
  if (parts.length !== 4 || parts.some((value) => !Number.isFinite(value))) {
    throw new Error(`无法解析窗口几何: ${output}`);
  }
  return parts;
}

/** 截取指定团子窗口，返回 PNG、测量结果与文件路径；同一轮连拍复用固定窗口几何。 */
async function capturePet(pid, path, geometry) {
  const [x, y, width, height] = geometry ?? await windowGeometry(pid);
  await runText('screencapture', ['-x', `-R${x},${y},${width},${height}`, path]);
  const png = decodePng(await readFile(path));
  return { path, png, pet: measureBluePet(png) };
}

/** 连续捕捉真实窗口帧；测试窗口固定，每轮只定位一次，避免 AppleScript 耗时漏掉短动画。 */
async function captureSeries(pid, directory, prefix, count, intervalMs = 60) {
  const frames = [];
  const geometry = await windowGeometry(pid);
  for (let i = 0; i < count; i += 1) {
    const path = join(directory, `${prefix}-${String(i).padStart(2, '0')}.png`);
    frames.push(await capturePet(pid, path, geometry));
    if (i + 1 < count) await delay(intervalMs);
  }
  return frames;
}

/** 读取临时状态目录中的桌面 PID，确保后续只操作本次测试进程。 */
async function readTestPid(home) {
  const raw = JSON.parse(await readFile(join(home, '.tuanzi', 'desktop.json'), 'utf8'));
  if (typeof raw.pid !== 'number') throw new Error('测试桌面心跳缺少 pid');
  return raw.pid;
}

/** 等待本次事件被桌面状态机结算，再立即连拍；只用于同步时机，不作为视觉通过依据。 */
async function waitForEventApplied(statePath, key, eventAt) {
  return waitFor(async () => {
    const state = JSON.parse(await readFile(statePath, 'utf8'));
    if (state.eventDedup[key] !== eventAt) throw new Error(`事件 ${key}@${eventAt} 尚未结算`);
    return true;
  }, 10_000, 40);
}

/** 只结束本次启动的测试二进制，绝不按进程名或模式匹配用户真实团子。 */
async function stopTestApp(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  const closed = await Promise.race([once(child, 'close').then(() => true), delay(5_000).then(() => false)]);
  if (!closed && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
}

/** 生成可直接查看截图证据的 Markdown 报告。 */
function markdownReport(report) {
  const lines = [
    '# 团子真实桌面视觉 E2E 报告', '',
    `- 结果：**${report.success ? 'PASS' : 'FAIL'}**`,
    `- 截图目录：${report.artifactsDir}`, '',
  ];
  for (const check of report.checks) {
    lines.push(`## ${check.title}`, '', `- 结果：${check.passed ? 'PASS' : 'FAIL'}`);
    for (const [key, value] of Object.entries(check.details)) lines.push(`- ${key}：${value}`);
    for (const image of check.images) lines.push('', `![${check.title}](${image})`, '');
  }
  lines.push('> 结论来自真实 Tauri 窗口 PNG 像素，不是 skin.play 或动作日志。', '');
  return lines.join('\n');
}

/** 执行完整视觉场景并保留证据；任何一步失败都不会清理截图。 */
async function main() {
  if (process.platform !== 'darwin') throw new Error('真实视觉 E2E 当前仅支持 macOS 原生窗口与 screencapture');
  const artifactsDir = resolve(ROOT, 'artifacts/visual-e2e', String(Date.now()));
  await mkdir(artifactsDir, { recursive: true });
  if (!process.argv.includes('--skip-build')) {
    console.log('[视觉 E2E] 构建当前真实桌面二进制');
    console.log(await runText('npm', ['run', 'tauri', 'build', '-w', '@tuanzi/desktop']));
  }
  const home = await mkdtemp(join(tmpdir(), 'tuanzi-visual-home-'));
  await mkdir(join(home, '.tuanzi'), { recursive: true });
  for (const name of ['state.json', 'memories.json', 'config.json', 'daily-stats.json']) {
    await copyIfExists(name, home);
  }
  // 仅修改隔离副本：避免复制状态的一分钟去重挡住本次构建事件，也不补算测试启动前衰减。
  const statePath = join(home, '.tuanzi', 'state.json');
  const state = JSON.parse(await readFile(statePath, 'utf8'));
  state.eventDedup.command_result = 0;
  state.eventDedup.command_result_failed = 0;
  state.lastSettledAt = Date.now();
  await writeFile(statePath, JSON.stringify(state), 'utf8');
  // 本场景按 REQ-018 验收默认反馈；用户自定义动作绑定只留在真实配置，不污染隔离断言。
  const configPath = join(home, '.tuanzi', 'config.json');
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  config.actions = { ...config.actions, testSuccess: 'happy', testFailure: 'sad' };
  await writeFile(configPath, JSON.stringify(config), 'utf8');
  const journal = JSON.parse(await readFile(join(home, '.tuanzi', 'memories.json'), 'utf8'));
  const greenUnlocked = journal.companion.unlocks.some((reward) => reward.id === 'green-test-mark');

  const appLogPath = join(artifactsDir, 'desktop.log');
  const appLog = createWriteStream(appLogPath);
  const child = spawn(BINARY, [], {
    cwd: ROOT,
    env: { ...process.env, HOME: home, TUANZI_HOME: join(home, '.tuanzi') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.pipe(appLog);
  child.stderr.pipe(appLog);
  const checks = [];
  let success = false;
  try {
    const pid = await waitFor(() => readTestPid(home), 30_000);
    console.log(`[视觉 E2E] 隔离桌面 PID=${pid}`);
    await waitFor(() => windowGeometry(pid), 30_000);
    await delay(1_000);

    const before = await captureSeries(pid, artifactsDir, 'build-before', 6);
    const afterPromise = captureSeries(pid, artifactsDir, 'build-after', 30);
    const successAt = Date.now();
    await writeFile(
      join(home, '.tuanzi', 'events.jsonl'),
      `${JSON.stringify({ type: 'command_result', ts: successAt, meta: { ok: true, kind: 'build_test' } })}\n`,
      { flag: 'a' },
    );
    await waitForEventApplied(statePath, 'command_result', successAt);
    const after = await afterPromise;
    const successConsumed = true;
    const jump = analyzeJump(before.map((frame) => frame.pet), after.map((frame) => frame.pet));
    const peak = after.reduce((best, frame) => frame.pet.centerY < best.pet.centerY ? frame : best, after[0]);
    await copyFile(before[0].path, join(artifactsDir, 'build-baseline.png'));
    await copyFile(peak.path, join(artifactsDir, 'build-jump-peak.png'));
    checks.push({
      id: 'build-success-jump',
      title: '构建成功后，真实团子画面发生上跳',
      passed: jump.passed && successConsumed,
      details: {
        状态机已结算本次事件: successConsumed,
        向上位移像素: jump.upwardPx,
        基线波动像素: jump.baselineRangePx,
        判定阈值像素: jump.thresholdPx,
      },
      images: ['build-baseline.png', 'build-jump-peak.png'],
    });

    const greenPixels = countGreenMarkPixels(after[after.length - 1].png);
    await copyFile(after[after.length - 1].path, join(artifactsDir, 'green-test-mark-hidden.png'));
    checks.push({
      id: 'green-test-mark-hidden',
      title: '绿测印记已解锁时，真实画面仍不显示绿点',
      passed: greenUnlocked && greenPixels === 0,
      details: { 临时存档已解锁绿测印记: greenUnlocked, 命中绿色像素数: greenPixels },
      images: ['green-test-mark-hidden.png'],
    });

    const failureBefore = await captureSeries(pid, artifactsDir, 'failure-before', 5);
    const failureAfterPromise = captureSeries(pid, artifactsDir, 'failure-after', 24);
    const failureAt = Date.now();
    await writeFile(
      join(home, '.tuanzi', 'events.jsonl'),
      `${JSON.stringify({ type: 'command_result', ts: failureAt, meta: { ok: false } })}\n`,
      { flag: 'a' },
    );
    await waitForEventApplied(statePath, 'command_result_failed', failureAt);
    const failureAfter = await failureAfterPromise;
    const failureConsumed = true;
    const sad = analyzeSad(failureBefore.map((frame) => frame.pet), failureAfter.map((frame) => frame.pet));
    const heightOf = (frame) => frame.pet.maxY - frame.pet.minY + 1;
    const saddest = failureAfter.reduce((best, frame) => heightOf(frame) < heightOf(best) ? frame : best, failureAfter[0]);
    await copyFile(failureBefore[0].path, join(artifactsDir, 'failure-baseline.png'));
    await copyFile(saddest.path, join(artifactsDir, 'failure-sad-peak.png'));
    checks.push({
      id: 'command-failure-sad',
      title: '测试失败后，真实团子立即垂头轻压',
      passed: sad.passed && failureConsumed,
      details: {
        状态机已结算本次事件: failureConsumed,
        主体高度收缩像素: sad.shrinkPx,
        基线波动像素: sad.baselineRangePx,
        判定阈值像素: sad.thresholdPx,
      },
      images: ['failure-baseline.png', 'failure-sad-peak.png'],
    });
    success = checks.every((check) => check.passed);
  } finally {
    await stopTestApp(child);
    appLog.end();
    await rm(home, { recursive: true, force: true });
  }

  const report = { version: 1, success, artifactsDir, checks, desktopLog: appLogPath };
  await writeFile(join(artifactsDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  await writeFile(join(artifactsDir, 'report.md'), markdownReport(report), 'utf8');
  console.log(`[视觉 E2E] ${success ? 'PASS' : 'FAIL'}：${join(artifactsDir, 'report.md')}`);
  if (!success) process.exitCode = 1;
}

main().catch((error) => {
  console.error('[视觉 E2E 失败]', error);
  process.exitCode = 1;
});
