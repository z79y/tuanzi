/**
 * 桌面唤醒安全回归：心跳身份、PID 契约、杀树失败关闭与 detached 首次拉起结算。
 * 所有进程信号、ps/pkill/pgrep 与 npm spawn 均注入替身，不触碰真实进程。
 *
 * @author ZHANGYU1507
 * @date 2026-09-21
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import {
  isDesktopRunning, wakeDesktop, buildKillPlan, normalizeProcessCommand,
  type KillPlan, type ProcessControlDeps, type SpawnProcess,
} from '../src/wake';

/** 构造带 errno 的进程故障，避免测试发出真实信号。 */
function errno(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(code), { code });
}

/** 桌面开发/发布二进制必须位于当前仓库的 Tauri target 下。 */
function desktopCommand(repoRoot: string, profile: 'debug' | 'release' = 'debug'): string {
  return join(repoRoot, 'packages/desktop/src-tauri/target', profile, 'tuanzi-desktop');
}

/** 写入一项显式 config.repoPath 所需的项目身份证据。 */
async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value), 'utf8');
}

/** 显式仓库不要求官方 Marketplace，但根/桌面/插件身份缺一不可。 */
async function makeFakeRepo(repoRoot: string): Promise<void> {
  await writeJson(join(repoRoot, 'package.json'), { name: 'tuanzi', private: true });
  await writeJson(join(repoRoot, 'packages/desktop/package.json'), { name: '@tuanzi/desktop' });
  await writeJson(join(repoRoot, 'packages/claude-plugin/package.json'), { name: '@tuanzi/claude-plugin' });
  await writeJson(join(repoRoot, 'packages/claude-plugin/.claude-plugin/plugin.json'), { name: 'tuanzi' });
  await writeJson(join(repoRoot, 'packages/desktop/src-tauri/tauri.conf.json'), {
    productName: 'tuanzi', identifier: 'com.tuanzi.desktop',
  });
  await mkdir(join(repoRoot, 'node_modules'), { recursive: true });
}

let dir: string;
let repo: string;
let desktopFile: string;

beforeEach(async () => {
  // 旧实现的 kill(pid, 0) 也经过此替身：当前 PID 判活，其余判 ESRCH，绝不发真实信号。
  vi.spyOn(process, 'kill').mockImplementation(((pid: number) => {
    if (pid === process.pid) return true;
    throw errno('ESRCH');
  }) as typeof process.kill);
  dir = await mkdtemp(join(tmpdir(), 'tuanzi-wake-'));
  repo = join(dir, 'tuanzi');
  desktopFile = join(dir, 'desktop.json');
  await makeFakeRepo(repo);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

describe('normalizeProcessCommand', () => {
  it('Cargo 相对命令按进程 cwd 归一，参数原样保留', () => {
    const cwd = join(repo, 'packages/desktop/src-tauri');
    expect(normalizeProcessCommand('target/debug/tuanzi-desktop --foreground', cwd)).toBe(
      `${desktopCommand(repo)} --foreground`,
    );
  });

  it('绝对命令不改写，cwd 缺失时相对命令保持失败关闭', () => {
    const absolute = desktopCommand(repo);
    expect(normalizeProcessCommand(absolute, '/tmp/other')).toBe(absolute);
    expect(normalizeProcessCommand('target/debug/tuanzi-desktop', null)).toBe('target/debug/tuanzi-desktop');
  });
});

describe('isDesktopRunning', () => {
  it('进程身份使用 Cargo 包对应的实际二进制名', () => {
    const cargo = readFileSync(new URL('../../desktop/src-tauri/Cargo.toml', import.meta.url), 'utf8');
    const binaryName = /^name = "([^"]+)"$/m.exec(cargo)?.[1];
    expect(binaryName).toBe('tuanzi-desktop');
    expect(desktopCommand('/repo')).toBe(join(
      '/repo', 'packages/desktop/src-tauri/target', 'debug', binaryName!,
    ));
  });

  it('desktop.json 不存在或坏 JSON → false', async () => {
    expect(await isDesktopRunning(desktopFile, repo)).toBe(false);
    await writeFile(desktopFile, 'not json{', 'utf8');
    expect(await isDesktopRunning(desktopFile, repo)).toBe(false);
  });

  it('ps 找不到 PID → false', async () => {
    await writeFile(desktopFile, JSON.stringify({ pid: 4242, startedAt: 0 }), 'utf8');
    expect(await isDesktopRunning(desktopFile, repo, async () => null)).toBe(false);
  });

  it('PID 存活且 ps 可执行路径属于当前 repoRoot → true', async () => {
    await writeFile(desktopFile, JSON.stringify({ pid: process.pid, startedAt: 0 }), 'utf8');
    expect(await isDesktopRunning(desktopFile, repo, async () => ({ command: desktopCommand(repo) }))).toBe(true);
  });

  it('Cargo 相对路径经 cwd 归一后属于当前 repoRoot → true', async () => {
    await writeFile(desktopFile, JSON.stringify({ pid: process.pid, startedAt: 0 }), 'utf8');
    const cwd = join(repo, 'packages/desktop/src-tauri');
    const command = normalizeProcessCommand('target/debug/tuanzi-desktop', cwd);
    expect(await isDesktopRunning(desktopFile, repo, async () => ({ command }))).toBe(true);
  });

  it('相对路径归一后属于其他仓库 → false，不得借同名进程通过身份核验', async () => {
    await writeFile(desktopFile, JSON.stringify({ pid: process.pid, startedAt: 0 }), 'utf8');
    const foreignCwd = join(dir, 'other-repo/packages/desktop/src-tauri');
    const command = normalizeProcessCommand('target/debug/tuanzi-desktop', foreignCwd);
    expect(await isDesktopRunning(desktopFile, repo, async () => ({ command }))).toBe(false);
  });

  it('生产故障：PID 被无关 Node 进程复用时不得当成团子', async () => {
    await writeFile(desktopFile, JSON.stringify({ pid: process.pid, startedAt: 0 }), 'utf8');
    expect(await isDesktopRunning(desktopFile, repo, async () => ({
      command: '/usr/bin/node /tmp/unrelated.js',
    }))).toBe(false);
  });

  it('ps 执行失败无法确认身份时返回 false，不外抛异常', async () => {
    await writeFile(desktopFile, JSON.stringify({ pid: process.pid, startedAt: 0 }), 'utf8');
    expect(await isDesktopRunning(desktopFile, repo, async () => { throw errno('EPERM'); })).toBe(false);
  });

  it.each([0, -1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1])('非法 pid=%s 不调用 ps', async (pid) => {
    await writeFile(desktopFile, JSON.stringify({ pid, startedAt: 0 }), 'utf8');
    const inspectProcess = vi.fn(async () => ({ command: desktopCommand(repo) }));
    expect(await isDesktopRunning(desktopFile, repo, inspectProcess)).toBe(false);
    expect(inspectProcess).not.toHaveBeenCalled();
  });
});

describe('wakeDesktop', () => {
  it('已验证的桌面进程在跑 → already，不重复拉起或清理', async () => {
    await writeFile(desktopFile, JSON.stringify({ pid: process.pid, startedAt: 0 }), 'utf8');
    const spawnDetached = vi.fn();
    const killTree = vi.fn();
    const result = await wakeDesktop(repo, {
      tuanziDir: dir,
      inspectProcess: async () => ({ command: desktopCommand(repo) }),
      needsBootstrap: () => false,
      spawnDetached,
      killTree,
    });
    expect(result).toBe('already');
    expect(spawnDetached).not.toHaveBeenCalled();
    expect(killTree).not.toHaveBeenCalled();
  });

  it('生产故障：ensure 遇到 PID 复用进程时 failed，不得 already 或盲目再拉一份', async () => {
    await writeFile(desktopFile, JSON.stringify({ pid: process.pid, startedAt: 0 }), 'utf8');
    const spawnDetached = vi.fn();
    const result = await wakeDesktop(repo, {
      tuanziDir: dir,
      inspectProcess: async () => ({ command: '/usr/bin/node /tmp/unrelated.js' }),
      needsBootstrap: () => false,
      spawnDetached,
    });
    expect(result).toBe('failed');
    expect(spawnDetached).not.toHaveBeenCalled();
  });

  it('生产故障：restart 遇到 PID 复用进程时不杀不拉', async () => {
    await writeFile(desktopFile, JSON.stringify({ pid: process.pid, startedAt: 0 }), 'utf8');
    const killTree = vi.fn();
    const spawnDetached = vi.fn();
    const result = await wakeDesktop(repo, {
      tuanziDir: dir,
      inspectProcess: async () => ({ command: '/usr/bin/node /tmp/unrelated.js' }),
      needsBootstrap: () => false,
      killTree,
      spawnDetached,
    }, 'restart');
    expect(result).toBe('failed');
    expect(killTree).not.toHaveBeenCalled();
    expect(spawnDetached).not.toHaveBeenCalled();
  });

  it('restart 无法执行 ps 核对身份时失败关闭，不杀不拉', async () => {
    await writeFile(desktopFile, JSON.stringify({ pid: process.pid, startedAt: 0 }), 'utf8');
    const killTree = vi.fn();
    const spawnDetached = vi.fn();
    const result = await wakeDesktop(repo, {
      tuanziDir: dir,
      inspectProcess: async () => { throw errno('EIO'); },
      needsBootstrap: () => false,
      killTree,
      spawnDetached,
    }, 'restart');
    expect(result).toBe('failed');
    expect(killTree).not.toHaveBeenCalled();
    expect(spawnDetached).not.toHaveBeenCalled();
  });

  it('未在跑 + 仓库可解析 → spawned，以仓库根为 cwd 拉起一次', async () => {
    const calls: string[] = [];
    const result = await wakeDesktop(repo, {
      tuanziDir: dir,
      needsBootstrap: () => false,
      spawnDetached: (cwd) => { calls.push(cwd); },
    });
    expect(result).toBe('spawned');
    expect(calls).toEqual([repo]);
  });

  it('缺依赖时进入后台准备，不直接拉起桌面，也不重复领取任务', async () => {
    const calls: string[] = [];
    const directSpawn = vi.fn();
    const deps = {
      tuanziDir: dir,
      needsBootstrap: () => true,
      bootstrapDetached: (cwd: string) => { calls.push(cwd); return process.pid; },
      spawnDetached: directSpawn,
    };
    expect(await wakeDesktop(repo, deps)).toBe('preparing');
    expect(await wakeDesktop(repo, deps)).toBe('preparing');
    expect(calls).toEqual([repo]);
    expect(directSpawn).not.toHaveBeenCalled();
  });

  it('后台准备启动失败时返回 failed 并释放锁，允许下次重试', async () => {
    const deps = {
      tuanziDir: dir,
      needsBootstrap: () => true,
      bootstrapDetached: () => { throw new Error('spawn failed'); },
    };
    expect(await wakeDesktop(repo, deps)).toBe('failed');
    expect(await wakeDesktop(repo, { ...deps, bootstrapDetached: () => 123 })).toBe('preparing');
  });

  it('锁 PID 更新失去所有权时终止新任务，不误报 preparing 或删除他人锁', async () => {
    const signalProcess = vi.fn();
    const directSpawn = vi.fn();
    const result = await wakeDesktop(repo, {
      tuanziDir: dir,
      needsBootstrap: () => true,
      bootstrapDetached: () => {
        writeFileSync(join(dir, 'bootstrap.lock'), JSON.stringify({
          pid: 0, startedAt: Date.now(), token: 'foreign-owner',
        }));
        return 4242;
      },
      signalProcess,
      spawnDetached: directSpawn,
    });

    expect(result).toBe('failed');
    expect(signalProcess).toHaveBeenCalledWith(4242, 'SIGTERM');
    expect(directSpawn).not.toHaveBeenCalled();
    expect(JSON.parse(readFileSync(join(dir, 'bootstrap.lock'), 'utf8')).token).toBe('foreign-owner');
  });

  it('bootstrap 返回 pid=0 等非正安全整数时 failed，绝不写锁或对进程组发信号', async () => {
    const result = await wakeDesktop(repo, {
      tuanziDir: dir,
      needsBootstrap: () => true,
      bootstrapDetached: () => 0,
    });
    expect(result).toBe('failed');
    expect(process.kill).not.toHaveBeenCalledWith(0, 'SIGTERM');
  });

  it('未在跑 + 两条发现通道都断 → no-repo，不拉起', async () => {
    const spawnDetached = vi.fn();
    const result = await wakeDesktop(undefined, {
      tuanziDir: dir,
      knownMarketplacesPath: join(dir, '不存在.json'),
      spawnDetached,
    });
    expect(result).toBe('no-repo');
    expect(spawnDetached).not.toHaveBeenCalled();
  });

  it('spawner 同步抛错 → failed，异常不外溢', async () => {
    const result = await wakeDesktop(repo, {
      tuanziDir: dir,
      needsBootstrap: () => false,
      spawnDetached: () => { throw new Error('npm not found'); },
    });
    expect(result).toBe('failed');
  });

  it('spawn/error 首次异步结算为 ENOENT → failed，不得谎报 spawned', async () => {
    const rejectedThenable = {
      then(_onFulfilled: unknown, onRejected: (error: Error) => void) { onRejected(errno('ENOENT')); },
    };
    const result = await wakeDesktop(repo, {
      tuanziDir: dir,
      needsBootstrap: () => false,
      spawnDetached: () => rejectedThenable as unknown as Promise<void>,
    });
    expect(result).toBe('failed');
  });

  it('restart + 桌面在跑 → 身份核对后先杀树再拉起，返回 restarted', async () => {
    await writeFile(desktopFile, JSON.stringify({ pid: process.pid, startedAt: 0 }), 'utf8');
    const order: string[] = [];
    const result = await wakeDesktop(repo, {
      tuanziDir: dir,
      inspectProcess: async () => ({ command: desktopCommand(repo) }),
      needsBootstrap: () => false,
      killTree: () => { order.push('kill'); },
      spawnDetached: () => { order.push('spawn'); },
    }, 'restart');
    expect(result).toBe('restarted');
    expect(order).toEqual(['kill', 'spawn']);
  });

  it('restart + 桌面没在跑 → 仍清残余，直接拉起 spawned', async () => {
    const order: string[] = [];
    const result = await wakeDesktop(repo, {
      tuanziDir: dir,
      needsBootstrap: () => false,
      killTree: () => { order.push('kill'); },
      spawnDetached: () => { order.push('spawn'); },
    }, 'restart');
    expect(result).toBe('spawned');
    expect(order).toEqual(['kill', 'spawn']);
  });

  it('restart + 非法 pid=0 → 杀树计划不得携带 PID，但仍可清本仓库残余', async () => {
    await writeFile(desktopFile, JSON.stringify({ pid: 0, startedAt: 0 }), 'utf8');
    let plan: KillPlan | undefined;
    const result = await wakeDesktop(repo, {
      tuanziDir: dir,
      needsBootstrap: () => false,
      killTree: (value) => { plan = value; },
      spawnDetached: () => {},
    }, 'restart');
    expect(result).toBe('spawned');
    expect(plan?.pid).toBeNull();
  });

  it('restart + 仓库不可解析 → no-repo，不杀不拉', async () => {
    const calls: string[] = [];
    const result = await wakeDesktop(undefined, {
      tuanziDir: dir,
      knownMarketplacesPath: join(dir, '不存在.json'),
      killTree: () => { calls.push('kill'); },
      spawnDetached: () => { calls.push('spawn'); },
    }, 'restart');
    expect(result).toBe('no-repo');
    expect(calls).toEqual([]);
  });

  it('restart + killTree 抛错 → failed 且不拉起，异常不外溢', async () => {
    await writeFile(desktopFile, JSON.stringify({ pid: process.pid, startedAt: 0 }), 'utf8');
    const spawnDetached = vi.fn();
    const result = await wakeDesktop(repo, {
      tuanziDir: dir,
      inspectProcess: async () => ({ command: desktopCommand(repo) }),
      needsBootstrap: () => false,
      killTree: () => { throw new Error('EPERM'); },
      spawnDetached,
    }, 'restart');
    expect(result).toBe('failed');
    expect(spawnDetached).not.toHaveBeenCalled();
  });

  // REQ-019:多个 Claude 终端同时 SessionStart 时,桌面从 spawn 到写出 desktop.json
  // 心跳有空窗;wake.lock 必须保证空窗期内只有一个终端真正拉起桌面。
  describe('REQ-019 多终端拉起互斥(wake.lock)', () => {
    it('第一个终端 spawned 后,心跳出现前的其他终端只报 starting,不重复拉起', async () => {
      const spawnDetached = vi.fn();
      const deps = { tuanziDir: dir, needsBootstrap: () => false, spawnDetached };
      expect(await wakeDesktop(repo, deps)).toBe('spawned');
      expect(await wakeDesktop(repo, deps)).toBe('starting');
      expect(await wakeDesktop(repo, deps)).toBe('starting');
      expect(spawnDetached).toHaveBeenCalledTimes(1);
    });

    it('拉起进程仍存活时,短命 hook 退出后仍只报 starting,不重复拉起', async () => {
      const spawnDetached = vi.fn(() => process.pid);
      const deps = { tuanziDir: dir, needsBootstrap: () => false, spawnDetached };
      expect(await wakeDesktop(repo, deps)).toBe('spawned');
      expect(await wakeDesktop(repo, deps)).toBe('starting');
      expect(spawnDetached).toHaveBeenCalledTimes(1);
    });

    it('桌面退出且拉起进程已消失时,未到期锁不得阻断重新拉起', async () => {
      // beforeEach 的 process.kill 替身让该 PID 返回 ESRCH,全程不触碰真实进程。
      const spawnDetached = vi.fn(() => 424_242);
      const deps = { tuanziDir: dir, needsBootstrap: () => false, spawnDetached };
      expect(await wakeDesktop(repo, deps)).toBe('spawned');
      expect(await wakeDesktop(repo, deps)).toBe('spawned');
      expect(spawnDetached).toHaveBeenCalledTimes(2);
    });

    it('桌面心跳已确认在跑时,残留锁不影响 already 判定', async () => {
      const spawnDetached = vi.fn();
      const deps = { tuanziDir: dir, needsBootstrap: () => false, spawnDetached };
      expect(await wakeDesktop(repo, deps)).toBe('spawned');
      await writeFile(desktopFile, JSON.stringify({ pid: process.pid, startedAt: 0 }), 'utf8');
      expect(await wakeDesktop(repo, {
        ...deps,
        inspectProcess: async () => ({ command: desktopCommand(repo) }),
      })).toBe('already');
      expect(spawnDetached).toHaveBeenCalledTimes(1);
    });

    it('spawn 失败立即释放锁,下一个终端可以重试拉起', async () => {
      expect(await wakeDesktop(repo, {
        tuanziDir: dir,
        needsBootstrap: () => false,
        spawnDetached: () => { throw new Error('npm not found'); },
      })).toBe('failed');
      const spawnDetached = vi.fn();
      expect(await wakeDesktop(repo, { tuanziDir: dir, needsBootstrap: () => false, spawnDetached }))
        .toBe('spawned');
      expect(spawnDetached).toHaveBeenCalledTimes(1);
    });

    it('超龄锁按 stale 回收,允许重新拉起;损坏锁同样不挡路', async () => {
      await writeFile(join(dir, 'wake.lock'), JSON.stringify({
        pid: 999_999, startedAt: Date.now() - 11 * 60_000, token: 'old',
      }), 'utf8');
      const spawnDetached = vi.fn();
      expect(await wakeDesktop(repo, { tuanziDir: dir, needsBootstrap: () => false, spawnDetached }))
        .toBe('spawned');
      expect(spawnDetached).toHaveBeenCalledTimes(1);
    });

    it('桌面未运行且 ensure 正在拉起时,restart 返回 starting,不得杀树或双开', async () => {
      const spawnDetached = vi.fn();
      const deps = { tuanziDir: dir, needsBootstrap: () => false, spawnDetached, killTree: vi.fn() };
      expect(await wakeDesktop(repo, deps)).toBe('spawned');
      expect(await wakeDesktop(repo, deps, 'restart')).toBe('starting');
      expect(spawnDetached).toHaveBeenCalledTimes(1);
      expect(deps.killTree).not.toHaveBeenCalled();
    });

    it('桌面已确认在跑时,restart 可接管旧锁;并发重启锁本身仍防双开', async () => {
      const spawnDetached = vi.fn();
      const deps = {
        tuanziDir: dir,
        needsBootstrap: () => false,
        spawnDetached,
        killTree: vi.fn(),
        inspectProcess: async () => ({ command: desktopCommand(repo) }),
      };
      expect(await wakeDesktop(repo, deps)).toBe('spawned');
      await writeFile(desktopFile, JSON.stringify({ pid: process.pid, startedAt: Date.now() }), 'utf8');
      expect(await wakeDesktop(repo, deps, 'restart')).toBe('restarted');
      expect(spawnDetached).toHaveBeenCalledTimes(2);
      expect(deps.killTree).toHaveBeenCalledTimes(1);
    });

  });
});

describe('buildKillPlan', () => {
  it('合法心跳携带 pid、repoRoot 与转义后的本仓库 .bin pattern', () => {
    const plan = buildKillPlan({ pid: 1234, startedAt: 0 }, '/repo/tuanzi');
    expect(plan.pid).toBe(1234);
    expect(plan.repoRoot).toBe('/repo/tuanzi');
    expect(plan.patterns).toEqual(['/repo/tuanzi/node_modules/\\.bin/']);
  });

  it.each([null, {}, { pid: '1234' }, { pid: 0 }, { pid: -1 }, { pid: 1.5 }, { pid: Infinity }, { pid: NaN }])(
    '坏心跳/非法 PID %j 归 null，pattern 保留', (raw) => {
      const plan = buildKillPlan(raw, '/r');
      expect(plan.pid).toBeNull();
      expect(plan.patterns).toEqual(['/r/node_modules/\\.bin/']);
    },
  );
});

describe('realSpawnDetached 生产故障边界', () => {
  it('等待 spawn 首次结算即返回，保留 detached/unref，并补 Node 与 cargo PATH', async () => {
    const { realSpawnDetached } = await import('../src/wake');
    const child = Object.assign(new EventEmitter(), { pid: 4567, unref: vi.fn() }) as unknown as ChildProcess;
    let options: SpawnOptions | undefined;
    const spawnProcess: SpawnProcess = (_command, _args, spawnOptions) => {
      options = spawnOptions;
      queueMicrotask(() => child.emit('spawn'));
      return child;
    };
    await expect(realSpawnDetached(repo, join(dir, 'wake.log'), {
      spawnProcess,
      env: { PATH: '/usr/bin' },
    })).resolves.toBe(4567);
    expect(options).toMatchObject({ cwd: repo, detached: true });
    expect(options?.env?.PATH).toContain(join(homedir(), '.cargo', 'bin'));
    expect(options?.env?.PATH).toContain(dirname(process.execPath));
    expect(child.unref).toHaveBeenCalledOnce();
  });

  it('异步 ENOENT 必须 reject，不能吞错后按成功返回', async () => {
    const { realSpawnDetached } = await import('../src/wake');
    const child = Object.assign(new EventEmitter(), { unref: vi.fn() }) as unknown as ChildProcess;
    const spawnProcess: SpawnProcess = () => {
      queueMicrotask(() => child.emit('error', errno('ENOENT')));
      return child;
    };
    await expect(realSpawnDetached(repo, join(dir, 'wake.log'), { spawnProcess }))
      .rejects.toMatchObject({ code: 'ENOENT' });
    expect(child.unref).not.toHaveBeenCalled();
  });
});

describe('realKillTree 生产故障边界', () => {
  /** 默认所有外部进程操作均为替身；单个测试只覆盖需要变化的故障。 */
  function control(overrides: ProcessControlDeps = {}): ProcessControlDeps {
    return {
      inspectProcess: async () => ({ command: desktopCommand(repo) }),
      signalProcess: () => {},
      runProcessMatcher: async () => 1,
      sleep: async () => {},
      ...overrides,
    };
  }

  it('SIGTERM 的 ESRCH 表示已退出，可继续清理 pattern', async () => {
    const { realKillTree } = await import('../src/wake');
    const signalProcess = vi.fn((pid: number, signal: 0 | NodeJS.Signals) => {
      if (pid === 1234 && signal === 'SIGTERM') throw errno('ESRCH');
    });
    const runProcessMatcher = vi.fn(async () => 1);
    await expect(realKillTree(
      buildKillPlan({ pid: 1234 }, repo),
      control({ signalProcess, runProcessMatcher }),
    )).resolves.toBeUndefined();
    expect(signalProcess).toHaveBeenCalledTimes(1);
    expect(runProcessMatcher).toHaveBeenCalled();
  });

  it('SIGTERM 的 EPERM 不得伪装成 ESRCH，禁止继续 SIGKILL/spawn 前置步骤', async () => {
    const { realKillTree } = await import('../src/wake');
    const signalProcess = vi.fn(() => { throw errno('EPERM'); });
    const runProcessMatcher = vi.fn(async () => 1);
    await expect(realKillTree(
      buildKillPlan({ pid: 1234 }, repo),
      control({ signalProcess, runProcessMatcher }),
    )).rejects.toMatchObject({ code: 'EPERM' });
    expect(signalProcess).toHaveBeenCalledTimes(1);
    expect(signalProcess).not.toHaveBeenCalledWith(1234, 'SIGKILL');
    expect(runProcessMatcher).not.toHaveBeenCalled();
  });

  it('SIGKILL 后 PID 仍存活必须抛错，不得静默继续', async () => {
    const { realKillTree } = await import('../src/wake');
    const signalProcess = vi.fn(() => true);
    await expect(realKillTree(
      buildKillPlan({ pid: 1234 }, repo),
      control({ signalProcess }),
    )).rejects.toThrow(/SIGKILL/);
    expect(signalProcess).toHaveBeenCalledWith(1234, 'SIGTERM');
    expect(signalProcess).toHaveBeenCalledWith(1234, 'SIGKILL');
  });

  it('发信号前发现命令身份不属于 repoRoot，不得发 SIGTERM/SIGKILL', async () => {
    const { realKillTree } = await import('../src/wake');
    const signalProcess = vi.fn();
    await expect(realKillTree(
      buildKillPlan({ pid: 1234 }, repo),
      control({
        inspectProcess: async () => ({ command: join(dir, 'other-repo/packages/desktop/src-tauri/target/debug/tuanzi') }),
        signalProcess,
      }),
    )).rejects.toThrow(/身份|identity/i);
    expect(signalProcess).not.toHaveBeenCalled();
  });

  it('ps 无法确认身份时不得发 SIGTERM/SIGKILL', async () => {
    const { realKillTree } = await import('../src/wake');
    const signalProcess = vi.fn();
    await expect(realKillTree(
      buildKillPlan({ pid: 1234 }, repo),
      control({ inspectProcess: async () => { throw errno('EIO'); }, signalProcess }),
    )).rejects.toMatchObject({ code: 'EIO' });
    expect(signalProcess).not.toHaveBeenCalled();
  });

  it('pgrep 退出码 1 是无匹配，清理成功', async () => {
    const { realKillTree } = await import('../src/wake');
    const runProcessMatcher = vi.fn(async (bin: 'pkill' | 'pgrep') => bin === 'pgrep' ? 1 : 0);
    await expect(realKillTree(
      { ...buildKillPlan(null, repo), pid: null },
      control({ runProcessMatcher }),
    )).resolves.toBeUndefined();
    expect(runProcessMatcher).toHaveBeenCalledWith('pgrep', expect.any(Array));
  });

  it('pgrep 执行异常不同于退出码 1，必须抛错', async () => {
    const { realKillTree } = await import('../src/wake');
    const runProcessMatcher = vi.fn(async (bin: 'pkill' | 'pgrep') => {
      if (bin === 'pgrep') throw errno('ENOENT');
      return 0;
    });
    await expect(realKillTree(
      buildKillPlan(null, repo),
      control({ runProcessMatcher }),
    )).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('pattern 在 pkill -9 后仍有匹配必须抛错', async () => {
    const { realKillTree } = await import('../src/wake');
    const runProcessMatcher = vi.fn(async () => 0);
    await expect(realKillTree(
      buildKillPlan(null, repo),
      control({ runProcessMatcher }),
    )).rejects.toThrow(/残留|存活/);
    expect(runProcessMatcher).toHaveBeenCalledWith(
      'pkill', ['-9', '-f', expect.stringContaining(repo)],
    );
  });
});
