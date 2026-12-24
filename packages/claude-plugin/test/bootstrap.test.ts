/**
 * REQ-012 首次唤醒自动准备环境：安装指纹、命令超时、失败状态与原子并发锁契约。
 *
 * @author Claude
 * @date 2026-11-17
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { commandWorks, runBootstrap, runCommand } from '../src/bootstrap';
import { dependenciesInstalled, recordSuccessfulInstall } from '../src/preflight';
import {
  bootstrapLockActive, claimBootstrapLock, clearBootstrapLock, readBootstrapStatus, setBootstrapLockPid,
} from '../src/bootstrap-status';

let dir: string;
let repo: string;

/** 写入两个开发入口，模拟 npm 已经留下可执行文件。 */
async function createDependencyBins(): Promise<void> {
  await mkdir(join(repo, 'node_modules/.bin'), { recursive: true });
  await writeFile(join(repo, 'node_modules/.bin/vite'), '');
  await writeFile(join(repo, 'node_modules/.bin/tauri'), '');
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tuanzi-bootstrap-'));
  repo = join(dir, 'repo');
  await mkdir(join(repo, 'packages/desktop/src-tauri'), { recursive: true });
  await writeFile(join(repo, 'packages/desktop/src-tauri/tauri.conf.json'), '{}');
  await writeFile(join(repo, 'package.json'), JSON.stringify({ private: true, workspaces: ['packages/*'] }));
  await writeFile(join(repo, 'package-lock.json'), JSON.stringify({
    lockfileVersion: 3,
    packages: { '': { name: 'tuanzi' }, 'packages/desktop': { version: '1.0.0' } },
  }));
  await writeFile(join(repo, 'packages/desktop/package.json'), JSON.stringify({ name: '@tuanzi/desktop', version: '1.0.0' }));
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('runBootstrap', () => {
  it('缺 Rust 与依赖时依次 rustup、npm install，桌面就绪后落 ready', async () => {
    const commands: string[] = [];
    const timeouts: Array<number | undefined> = [];
    let started = 0;
    const result = await runBootstrap({ repoRoot: repo, tuanziDir: dir }, {
      hasCargo: async () => false,
      run: async (command, args, _cwd, _log, timeoutMs) => {
        commands.push([command, ...args].join(' '));
        timeouts.push(timeoutMs);
        return 0;
      },
      startDesktop: async () => { started += 1; },
    });
    expect(result).toEqual({ ok: true });
    expect(commands[0]).toContain('curl');
    expect(commands[0]).toContain('https://sh.rustup.rs');
    expect(commands[0]).toContain('--connect-timeout 15');
    expect(commands[0]).toContain('--max-time 300');
    expect(commands[1]).toContain('sh ');
    expect(commands[1]).toContain('--no-modify-path');
    expect(commands[2]).toBe('npm install --no-audit --no-fund');
    expect(timeouts).toHaveLength(3);
    expect(timeouts.every((timeout) => typeof timeout === 'number' && timeout > 0)).toBe(true);
    expect(started).toBe(1);
    expect((await readBootstrapStatus(dir))?.phase).toBe('ready');
  });

  it('环境齐全时跳过安装，直接进入既有桌面启动通路', async () => {
    await mkdir(join(repo, 'node_modules'));
    let commands = 0;
    let started = 0;
    const result = await runBootstrap({ repoRoot: repo, tuanziDir: dir }, {
      hasCargo: async () => true,
      depsInstalled: () => true,
      run: async () => { commands += 1; return 0; },
      startDesktop: async () => { started += 1; },
    });
    expect(result.ok).toBe(true);
    expect(commands).toBe(0);
    expect(started).toBe(1);
  });

  it('bin 已存在但 npm 半途失败时旧 stamp 失效，重试成功后才恢复就绪', async () => {
    await createDependencyBins();
    await recordSuccessfulInstall(repo, 100);
    await writeFile(join(repo, 'package-lock.json'), JSON.stringify({
      lockfileVersion: 3,
      packages: { '': { name: 'tuanzi', dependencies: { changed: '1.0.0' } } },
    }));
    let npmAttempts = 0;
    const run = async (command: string): Promise<number> => {
      if (command !== 'npm') return 0;
      npmAttempts += 1;
      if (npmAttempts === 1) {
        expect(existsSync(join(repo, 'node_modules/.tuanzi-install.json'))).toBe(false);
      }
      return npmAttempts === 1 ? 17 : 0;
    };
    const first = await runBootstrap({ repoRoot: repo, tuanziDir: dir }, {
      hasCargo: async () => true,
      run,
      startDesktop: async () => {},
    });
    expect(first.ok).toBe(false);
    expect(existsSync(join(repo, 'node_modules/.tuanzi-install.json'))).toBe(false);
    expect(dependenciesInstalled(existsSync, repo)).toBe(false);

    const second = await runBootstrap({ repoRoot: repo, tuanziDir: dir }, {
      hasCargo: async () => true,
      run,
      startDesktop: async () => {},
    });
    expect(second.ok).toBe(true);
    expect(dependenciesInstalled(existsSync, repo)).toBe(true);
    expect(npmAttempts).toBe(2);
  });

  it('指纹无变化时不重复 npm install', async () => {
    await createDependencyBins();
    let npmAttempts = 0;
    const deps = {
      hasCargo: async () => true,
      run: async (command: string) => {
        if (command === 'npm') npmAttempts += 1;
        return 0;
      },
      startDesktop: async () => {},
    };
    expect((await runBootstrap({ repoRoot: repo, tuanziDir: dir }, deps)).ok).toBe(true);
    expect((await runBootstrap({ repoRoot: repo, tuanziDir: dir }, deps)).ok).toBe(true);
    expect(npmAttempts).toBe(1);
  });

  it('npm 安装失败时落 failed，不启动桌面且错误不外抛', async () => {
    let started = 0;
    const result = await runBootstrap({ repoRoot: repo, tuanziDir: dir }, {
      hasCargo: async () => true,
      run: async (command) => command === 'npm' ? 17 : 0,
      startDesktop: async () => { started += 1; },
    });
    expect(result.ok).toBe(false);
    expect(started).toBe(0);
    const status = await readBootstrapStatus(dir);
    expect(status?.phase).toBe('failed');
    expect(status?.message).toContain('npm');
    expect(status?.failedPhase).toBe('installing-deps');
    expect(await readFile(join(dir, 'bootstrap.log'), 'utf8')).toContain('npm');
  });

  it('npm 超时(exit 124)落 failed，下一次唤醒可以直接重试', async () => {
    let npmAttempts = 0;
    const deps = {
      hasCargo: async () => true,
      run: async (command: string) => {
        if (command !== 'npm') return 0;
        npmAttempts += 1;
        return npmAttempts === 1 ? 124 : 0;
      },
      startDesktop: async () => {},
    };
    const first = await runBootstrap({ repoRoot: repo, tuanziDir: dir }, deps);
    expect(first.ok).toBe(false);
    expect(first.error).toContain('超时');
    expect((await readBootstrapStatus(dir))?.failedPhase).toBe('installing-deps');

    const second = await runBootstrap({ repoRoot: repo, tuanziDir: dir }, deps);
    expect(second.ok).toBe(true);
    expect((await readBootstrapStatus(dir))?.phase).toBe('ready');
    expect(npmAttempts).toBe(2);
  });

  it('Rust 下载失败时记录 installing-rust，重试不会误报桌面 ready', async () => {
    const result = await runBootstrap({ repoRoot: repo, tuanziDir: dir }, {
      hasCargo: async () => false,
      run: async (command) => command === 'curl' ? 22 : 0,
    });
    expect(result.ok).toBe(false);
    const status = await readBootstrapStatus(dir);
    expect(status?.phase).toBe('failed');
    expect(status?.failedPhase).toBe('installing-rust');
    expect(status?.message).toContain('bootstrap.log');
  });

  it('桌面启动前失败记录 compiling，等待心跳后失败记录 waiting-desktop', async () => {
    const compileFailure = await runBootstrap({ repoRoot: repo, tuanziDir: dir }, {
      hasCargo: async () => true,
      depsInstalled: () => true,
      startDesktop: async () => { throw new Error('编译失败'); },
    });
    expect(compileFailure.ok).toBe(false);
    expect((await readBootstrapStatus(dir))?.failedPhase).toBe('compiling');

    const heartbeatFailure = await runBootstrap({ repoRoot: repo, tuanziDir: dir }, {
      hasCargo: async () => true,
      depsInstalled: () => true,
      startDesktop: async (_repo, _home, _log, onWaiting) => {
        await onWaiting();
        expect((await readBootstrapStatus(dir))?.phase).toBe('waiting-desktop');
        throw new Error('桌面编译启动超过 30 分钟');
      },
    });
    expect(heartbeatFailure.ok).toBe(false);
    expect((await readBootstrapStatus(dir))?.failedPhase).toBe('waiting-desktop');
    expect(await readFile(join(dir, 'bootstrap.log'), 'utf8')).toContain('桌面编译启动超过 30 分钟');
  });
});

describe('bootstrap 外部命令超时', () => {
  it('运行命令超时返回 124、终止子进程并保留日志，后续可重试', async () => {
    const pidFile = join(dir, 'command.pid');
    const logPath = join(dir, 'bootstrap.log');
    const code = await runCommand(process.execPath, [
      '-e',
      "require('node:fs').writeFileSync(process.argv[1], String(process.pid)); setTimeout(() => process.exit(0), 500);",
      pidFile,
    ], repo, logPath, 75);
    expect(code).toBe(124);
    const pid = Number(await readFile(pidFile, 'utf8'));
    expect(() => process.kill(pid, 0)).toThrow();
    expect(await readFile(logPath, 'utf8')).toContain('超时');
    expect(await runCommand(process.execPath, ['-e', 'process.exit(0)'], repo, logPath, 1_000)).toBe(0);
  });

  it('cargo 同款探测超时会终止并返回 false，不会永久等待', async () => {
    const available = await commandWorks(process.execPath, [
      '-e', 'setTimeout(() => process.exit(0), 500);',
    ], repo, 75);
    expect(available).toBe(false);
  });
});

/** 在独立 Node 进程中同时领取同一个 stale 锁，避免单进程测试掩盖系统调用竞态。 */
async function claimInChild(modulePath: string, lockDir: string, startAt: number): Promise<boolean> {
  const script = [
    `import { claimBootstrapLock } from ${JSON.stringify(pathToFileURL(modulePath).href)};`,
    `while (Date.now() < ${startAt}) {}`,
    `process.stdout.write(claimBootstrapLock(${JSON.stringify(lockDir)}) ? '1' : '0');`,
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

describe('bootstrap 并发锁', () => {
  it('占位锁与活 pid 都阻止重复任务，清理后才可重新领取', () => {
    expect(claimBootstrapLock(dir)).toBe(true);
    expect(claimBootstrapLock(dir)).toBe(false);
    setBootstrapLockPid(dir, process.pid);
    expect(bootstrapLockActive(dir)).toBe(true);
    clearBootstrapLock(dir);
    expect(claimBootstrapLock(dir)).toBe(true);
  });

  it('死 pid 的旧版无 token 锁也允许重新领取', async () => {
    expect(claimBootstrapLock(dir)).toBe(true);
    setBootstrapLockPid(dir, 99_999_999);
    expect(bootstrapLockActive(dir)).toBe(false);
    expect(claimBootstrapLock(dir)).toBe(true);
    const status = JSON.parse(await readFile(join(dir, 'bootstrap.lock'), 'utf8')) as { pid: number; token?: string };
    expect(status.pid).toBe(0);
    expect(status.token).toEqual(expect.any(String));
  });

  it('PID 复用也不能让超过最大生命周期的锁永久 preparing', async () => {
    const now = Date.now();
    await writeFile(join(dir, 'bootstrap.lock'), JSON.stringify({
      pid: process.pid,
      startedAt: now - 2 * 60 * 60_000 - 1,
      token: 'expired-owner',
    }));
    expect(bootstrapLockActive(dir, now)).toBe(false);
    expect(claimBootstrapLock(dir, now)).toBe(true);
  });

  it('set/clear 不能覆盖或删除其他 token 的新锁', async () => {
    expect(claimBootstrapLock(dir)).toBe(true);
    const foreign = { pid: process.pid, startedAt: Date.now(), token: 'foreign-owner' };
    await writeFile(join(dir, 'bootstrap.lock'), JSON.stringify(foreign));
    setBootstrapLockPid(dir, 12_345);
    clearBootstrapLock(dir);
    expect(JSON.parse(await readFile(join(dir, 'bootstrap.lock'), 'utf8'))).toEqual(foreign);
  });

  it('多个竞争者基于同一 stale 锁时原子 quarantine 只产生一个赢家', async () => {
    const modulePath = join(dir, 'bootstrap-status.mjs');
    await build({
      entryPoints: [join(process.cwd(), 'src/bootstrap-status.ts')],
      outfile: modulePath,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node18',
      logLevel: 'silent',
    });
    await writeFile(join(dir, 'bootstrap.lock'), JSON.stringify({ pid: 99_999_999, startedAt: 1 }));
    const startAt = Date.now() + 150;
    const winners = await Promise.all(Array.from({ length: 12 }, () => claimInChild(modulePath, dir, startAt)));
    expect(winners.filter(Boolean)).toHaveLength(1);
    const current = JSON.parse(await readFile(join(dir, 'bootstrap.lock'), 'utf8')) as { token?: string };
    expect(current.token).toEqual(expect.any(String));
  }, 15_000);
});
