/**
 * REQ-019 wake.lock 单元回归:原子领取、超龄回收、显式接管与所有权释放。
 * 全部在临时目录操作真实文件系统,不发进程信号、不拉起桌面。
 *
 * @author Claude
 * @date 2026-11-25
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawn } from 'node:child_process';
import { build } from 'esbuild';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import {
  claimWakeLock, forceClaimWakeLock, handoffWakeLock, releaseWakeLock, wakeLockActive, wakeLockOwned, WAKE_LOCK_TTL_MS,
} from '../src/wake-lock';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tuanzi-wake-lock-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** 在独立 Node 进程中抢锁并交接给自身,驻留一拍模拟长命拉起进程。 */
async function claimInChild(
  modulePath: string,
  mode: 'ensure' | 'restart',
  allowActiveEnsure: boolean,
  startAt: number,
): Promise<boolean> {
  const script = [
    `import { claimWakeLock, forceClaimWakeLock, handoffWakeLock } from ${JSON.stringify(pathToFileURL(modulePath).href)};`,
    `while (Date.now() < ${startAt}) {}`,
    mode === 'ensure'
      ? `const claimed = claimWakeLock(${JSON.stringify(dir)});`
      : `const claimed = forceClaimWakeLock(${JSON.stringify(dir)}, Date.now(), ${allowActiveEnsure});`,
    `if (claimed) handoffWakeLock(${JSON.stringify(dir)}, process.pid);`,
    `process.stdout.write(claimed ? '1' : '0');`,
    'setTimeout(() => process.exit(0), 500);',
  ].join('\n');
  return new Promise((resolveResult, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code !== 0) reject(new Error(`claim child exit ${code}: ${stderr}`));
      else resolveResult(stdout === '1');
    });
  });
}

describe('claimWakeLock / wakeLockActive', () => {
  it('空目录首次领取成功;锁未超龄时活跃', () => {
    expect(wakeLockActive(dir)).toBe(false);
    expect(claimWakeLock(dir)).toBe(true);
    expect(wakeLockActive(dir)).toBe(true);
  });

  it('拉起权交接给子进程后按子进程判活;存活防双开,退出可立即回收', () => {
    const now = Date.now();
    expect(claimWakeLock(dir, now)).toBe(true);
    expect(handoffWakeLock(dir, 424_242)).toBe(true);
    expect(claimWakeLock(dir, now + 1_000, () => true)).toBe(false);
    expect(claimWakeLock(dir, now + 1_000, () => false)).toBe(true);
  });

  it('非持锁进程不得交接或改写他人的拉起锁', async () => {
    await writeFile(join(dir, 'wake.lock'), JSON.stringify({
      pid: 1, startedAt: Date.now(), token: 'someone-else',
    }), 'utf8');
    expect(handoffWakeLock(dir, 424_242)).toBe(false);
    expect(JSON.parse(readFileSync(join(dir, 'wake.lock'), 'utf8')).token).toBe('someone-else');
  });

  it('已交接子进程仍存活时超过 TTL 也继续防双开;死亡后仍可回收', () => {
    const now = Date.now();
    expect(claimWakeLock(dir, now)).toBe(true);
    expect(handoffWakeLock(dir, 424_242)).toBe(true);
    expect(claimWakeLock(dir, now + WAKE_LOCK_TTL_MS + 1, () => true)).toBe(false);
    expect(claimWakeLock(dir, now + WAKE_LOCK_TTL_MS + 1, () => false)).toBe(true);
  });

  it('损坏锁不视为活跃,可直接回收重领', async () => {
    await writeFile(join(dir, 'wake.lock'), 'not json{', 'utf8');
    expect(wakeLockActive(dir)).toBe(false);
    expect(claimWakeLock(dir)).toBe(true);
    expect(wakeLockActive(dir)).toBe(true);
  });

  it('未来时间戳锁按异常回收,不长期占用', async () => {
    await writeFile(join(dir, 'wake.lock'), JSON.stringify({
      pid: 1, startedAt: Date.now() + 60_000, token: 'future',
    }), 'utf8');
    expect(wakeLockActive(dir)).toBe(false);
    expect(claimWakeLock(dir)).toBe(true);
  });

  it('超龄锁可回收;TTL 边界内仍活跃', async () => {
    const now = Date.now();
    await writeFile(join(dir, 'wake.lock'), JSON.stringify({
      pid: 1, startedAt: now - WAKE_LOCK_TTL_MS - 1, token: 'old',
    }), 'utf8');
    expect(wakeLockActive(dir, now)).toBe(false);
    expect(claimWakeLock(dir, now)).toBe(true);
  });
});

describe('forceClaimWakeLock / wakeLockOwned / releaseWakeLock', () => {
  it('桌面在跑时 restart 可接管 ensure 活锁;同一时刻已有 restart 则拒绝重复接管', () => {
    expect(claimWakeLock(dir)).toBe(true);
    const before = JSON.parse(readFileSync(join(dir, 'wake.lock'), 'utf8')).token as string;
    expect(forceClaimWakeLock(dir, Date.now(), true)).toBe(true);
    const after = JSON.parse(readFileSync(join(dir, 'wake.lock'), 'utf8')).token as string;
    expect(after).not.toBe(before);
    expect(wakeLockActive(dir)).toBe(true);
    expect(wakeLockOwned(dir)).toBe(true);
    expect(forceClaimWakeLock(dir, Date.now(), true)).toBe(false);
    releaseWakeLock(dir);
    expect(wakeLockActive(dir)).toBe(false);
  });

  it('桌面未运行时 restart 不强抢进行中的 ensure;锁释放后可接管', () => {
    expect(claimWakeLock(dir)).toBe(true);
    expect(forceClaimWakeLock(dir, Date.now(), false)).toBe(false);
    releaseWakeLock(dir);
    expect(forceClaimWakeLock(dir, Date.now(), false)).toBe(true);
  });

  it('释放只认本进程持有的 token;释放后锁不再活跃', () => {
    expect(claimWakeLock(dir)).toBe(true);
    releaseWakeLock(dir);
    expect(wakeLockActive(dir)).toBe(false);
    expect(wakeLockOwned(dir)).toBe(false);
    // 已释放后可立即重领,验证自动唤醒失败重试路径
    expect(claimWakeLock(dir)).toBe(true);
  });

  it('未持锁进程释放是 no-op,不会删掉他人锁', async () => {
    await writeFile(join(dir, 'wake.lock'), JSON.stringify({
      pid: 1, startedAt: Date.now(), token: 'someone-else',
    }), 'utf8');
    releaseWakeLock(dir);
    expect(wakeLockActive(dir)).toBe(true);
  });
});

describe('两个独立 CLI 进程并发抢锁', () => {
  it.each([
    { mode: 'ensure' as const, runningDesktop: false },
    { mode: 'restart' as const, runningDesktop: false },
    { mode: 'restart' as const, runningDesktop: true },
  ])('$mode(runningDesktop=$runningDesktop) 同时执行只有一个赢家', async ({ mode, runningDesktop }) => {
    if (runningDesktop) {
      // 用主进程存活 PID 模拟已上桌后的旧 ensure 锁;restart 允许接管这种已完成启动的锁。
      expect(claimWakeLock(dir)).toBe(true);
      expect(handoffWakeLock(dir, process.pid)).toBe(true);
    }
    const modulePath = join(dir, 'wake-lock.mjs');
    await build({
      entryPoints: [join(process.cwd(), 'src/wake-lock.ts')],
      outfile: modulePath,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node18',
      logLevel: 'silent',
    });
    const startAt = Date.now() + 150;
    const winners = await Promise.all(Array.from(
      { length: 2 },
      () => claimInChild(modulePath, mode, runningDesktop, startAt),
    ));
    expect(winners.filter(Boolean)).toHaveLength(1);
  }, 15_000);
});
