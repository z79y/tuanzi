/**
 * 桌面本体唤醒：repoRoot 强身份探测 + detached 拉起 + REQ-007 重启。
 * - ensure/restart 使用 macOS ps 核对桌面命令是否属于当前仓库，PID 复用或探测失败均失败关闭。
 * - 发 SIGTERM/SIGKILL 前再次核对身份；ESRCH 表示已退出，EPERM 与其他错误不得吞掉。
 * - pattern 清理区分 pgrep=1（无匹配）与执行故障，SIGKILL 后仍存活会阻断再次拉起。
 * - 拉起只等待 spawn/error 首次结算，保持 detached/unref，绝不同步等待 Rust 编译。
 *
 * @author ZHANGYU1507
 * @date 2026-09-21
 */
import { execFile, spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverRepoRoot } from './repo-discovery';
import { checkEnvironment } from './preflight';
import {
  bootstrapLockActive, claimBootstrapLock, clearBootstrapLock, setBootstrapLockPid,
} from './bootstrap-status';
import { claimWakeLock, forceClaimWakeLock, handoffWakeLock, releaseWakeLock, wakeLockOwned } from './wake-lock';
import { TUANZI_DIR } from './hook-kit';

/** 唤醒模式：ensure = 幂等（默认）；restart = 杀旧树起新（REQ-007）。 */
export type WakeMode = 'ensure' | 'restart';

/** 唤醒结果：已在跑 / 已拉起 / 另一终端正在拉起 / 后台准备环境 / 已重启 / 找不到仓库 / 动作失败。 */
export type WakeResult = 'already' | 'spawned' | 'starting' | 'preparing' | 'restarted' | 'no-repo' | 'failed';

/**
 * 拉起命令的注入点；异步实现必须至少在 spawn/error 首次结算后完成 Promise。
 *
 * @param cwd 已验证的团子仓库根
 * @param logPath 桌面输出日志路径
 * @returns 已 spawn 的长命子进程 PID(可取得时);ENOENT 等错误必须 reject
 */
export type SpawnDetached = (cwd: string, logPath: string) => number | void | Promise<number | void>;

/** 后台准备器拉起 seam；返回子进程 PID 供锁判活。 */
export type BootstrapDetached = (repoRoot: string, tuanziDir: string, logPath: string) => number | undefined;

/** ps 观测到的进程命令；生产值来自 `ps -ww -o command=`。 */
export interface ProcessIdentity {
  command: string;
}

/** 可注入的进程身份探测；null 表示 PID 不存在，执行错误必须 reject。 */
export type InspectProcess = (pid: number) => Promise<ProcessIdentity | null>;

/** 进程信号 seam；0 仅用于退出轮询，SIGTERM/SIGKILL 前必须另做身份核对。 */
export type SignalProcess = (pid: number, signal: 0 | NodeJS.Signals) => void;

/** pkill/pgrep seam；退出码 1 表示无匹配，spawn 错误与其他退出码均由调用方视为失败。 */
export type RunProcessMatcher = (bin: 'pkill' | 'pgrep', args: string[]) => Promise<number>;

/** 真实杀树所需的可注入副作用，测试不得回退到真实进程。 */
export interface ProcessControlDeps {
  inspectProcess?: InspectProcess;
  signalProcess?: SignalProcess;
  runProcessMatcher?: RunProcessMatcher;
  sleep?: (ms: number) => Promise<void>;
}

/** 与 node:child_process.spawn 兼容的窄签名，便于模拟 spawn/error 事件。 */
export type SpawnProcess = (command: string, args: string[], options: SpawnOptions) => ChildProcess;

/** detached 桌面拉起的环境与进程 seam。 */
export interface ProcessSpawnDeps {
  spawnProcess?: SpawnProcess;
  env?: NodeJS.ProcessEnv;
}

/** 杀树计划：pid 只可来自正安全整数心跳，patterns 已按 ERE 转义并限定 repoRoot。 */
export interface KillPlan {
  pid: number | null;
  patterns: string[];
  repoRoot: string;
}

/** 杀树动作注入点；任何失败都会阻断 wake 的后续 spawn。 */
export type KillTree = (plan: KillPlan) => void | Promise<void>;

/** wake 的外部依赖；新增进程 seam 同时用于生产故障测试，默认实现仍在 macOS 上执行。 */
export interface WakeDeps extends ProcessControlDeps, ProcessSpawnDeps {
  /** 状态目录；缺省取 hook-kit 的 TUANZI_DIR（吃 TUANZI_HOME 环境变量）。 */
  tuanziDir?: string;
  /** known_marketplaces.json 路径；缺省按 CLAUDE_CONFIG_DIR/HOME 解析。 */
  knownMarketplacesPath?: string;
  /** 桌面拉起实现；缺省真实 detached spawn。 */
  spawnDetached?: SpawnDetached;
  /** 首次环境准备拉起实现；测试注入避免真实安装。 */
  bootstrapDetached?: BootstrapDetached;
  /** 是否需要准备环境；生产根据 cargo / node_modules 检测。 */
  needsBootstrap?: (repoRoot: string) => boolean;
  /** 杀树实现（restart 用）；缺省使用带身份复核的真实杀树。 */
  killTree?: KillTree;
}

/** 心跳和锁中的真实进程 PID 必须为正安全整数；占位锁 pid=0 不属于此入口的真实 PID。 */
function isValidPid(pid: unknown): pid is number {
  return typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 0;
}

/** 与 bootstrap 保持一致的 PATH：rustup 默认目录、调用方 PATH、当前 Node 所在目录。 */
function wakePath(env: NodeJS.ProcessEnv): string {
  return [join(homedir(), '.cargo', 'bin'), env.PATH ?? '', dirname(process.execPath)]
    .filter(Boolean).join(':');
}

/**
 * 生产拉起：等待 spawn/error 首次结算后 unref；错误不会被静默当成 spawned。
 *
 * @param cwd 已验证的仓库根
 * @param logPath wake.log 路径
 * @param deps 进程与环境注入点
 * @returns spawn 首次成功后返回子进程 PID；同步/异步拉起失败均 reject
 */
export async function realSpawnDetached(
  cwd: string,
  logPath: string,
  deps: ProcessSpawnDeps = {},
): Promise<number | undefined> {
  const env = deps.env ?? process.env;
  const spawnProcess = deps.spawnProcess ?? (spawn as SpawnProcess);
  const fd = openSync(logPath, 'a');
  try {
    const child = spawnProcess('npm', ['run', 'dev'], {
      cwd,
      detached: true,
      env: { ...env, PATH: wakePath(env) },
      stdio: ['ignore', fd, fd],
    });
    await new Promise<void>((resolveSpawn, rejectSpawn) => {
      child.once('spawn', () => resolveSpawn());
      child.once('error', (error) => rejectSpawn(error));
    });
    child.unref();
    return child.pid;
  } finally {
    // fd 只是父进程副本；关闭失败不能覆盖更关键的 spawn ENOENT，也不应诱发重复拉起。
    try { closeSync(fd); } catch {}
  }
}

/** 插件根目录：开发时 src/..，打包后 dist/..，优先采用 Claude Code 注入值。 */
function pluginRoot(): string {
  return process.env.CLAUDE_PLUGIN_ROOT ?? fileURLToPath(new URL('..', import.meta.url));
}

/** 拉起自包含 bootstrap.mjs；父进程立即返回，安装与编译由子进程顺序执行。 */
const realBootstrapDetached: BootstrapDetached = (repoRoot, tuanziDir, logPath) => {
  const script = join(pluginRoot(), 'dist', 'bootstrap.mjs');
  const fd = openSync(logPath, 'a');
  try {
    const child = spawn(process.execPath, [script, '--repo', repoRoot, '--tuanzi-dir', tuanziDir], {
      detached: true,
      env: { ...process.env, TUANZI_HOME: tuanziDir },
      stdio: ['ignore', fd, fd],
    });
    child.once('error', () => {});
    child.unref();
    return child.pid;
  } finally {
    closeSync(fd);
  }
};

/** pkill/pgrep 使用 ERE；仓库路径与 .bin 的字面点号必须转义，避免扩大误配面。 */
function escapeEre(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 构建杀树计划（纯函数）。非法 PID 一律剔除，残余 tooling 仍按本仓库全路径清理。
 *
 * @param raw desktop.json 解析出的原文
 * @param repoRoot 已验证的仓库根绝对路径
 * @returns 含正安全整数 PID（或 null）、repoRoot 和转义 pattern 的计划
 */
export function buildKillPlan(raw: unknown, repoRoot: string): KillPlan {
  const value = (raw as { pid?: unknown } | null)?.pid;
  return {
    pid: isValidPid(value) ? value : null,
    patterns: [`${escapeEre(repoRoot)}/node_modules/\\.bin/`],
    repoRoot,
  };
}

/** 默认 sleep 仅用于有界轮询，测试注入立即完成的替身。 */
const sleep = (ms: number): Promise<void> => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

/** 默认进程信号实现；调用方负责先验证 PID 与身份。 */
const signalProcess: SignalProcess = (pid, signal) => { process.kill(pid, signal); };

/**
 * 将 ps 的相对 argv[0] 按进程真实 cwd 归一为绝对命令，参数原样保留。
 * 缺少 cwd 时保持相对命令，后续 repoRoot 白名单会失败关闭，不会放行不明进程。
 *
 * @param command ps 输出的完整进程命令
 * @param cwd lsof 观测到的进程工作目录
 * @returns 归一后的完整进程命令
 */
export function normalizeProcessCommand(command: string, cwd?: string | null): string {
  const value = command.trim();
  if (!value || isAbsolute(value) || !cwd || !isAbsolute(cwd)) return value;
  const argumentStart = value.search(/\s/);
  const executable = argumentStart < 0 ? value : value.slice(0, argumentStart);
  const args = argumentStart < 0 ? '' : value.slice(argumentStart);
  return `${resolve(cwd, executable)}${args}`;
}

/**
 * 生产 ps 探测：退出码 1 是 PID 不存在，ENOENT/EPERM/其他退出码均向上抛错。
 * Cargo 经 npm run dev 拉起时使用相对 argv[0]，必须补 lsof cwd 后才能做强身份核验。
 *
 * @param pid 已通过正安全整数校验的 PID
 * @returns 完整进程命令；PID 不存在时返回 null
 */
const realInspectProcess: InspectProcess = (pid) => new Promise((resolveInspect, rejectInspect) => {
  try {
    execFile('ps', ['-p', String(pid), '-ww', '-o', 'command='], { encoding: 'utf8' }, (error, stdout) => {
      if (error) {
        if ((error as { code?: string | number }).code === 1) resolveInspect(null);
        else rejectInspect(error);
        return;
      }
      const command = stdout.trim();
      if (!command) {
        resolveInspect(null);
        return;
      }
      if (isAbsolute(command)) {
        resolveInspect({ command });
        return;
      }
      inspectWorkingDirectory(pid)
        .then((cwd) => resolveInspect({ command: normalizeProcessCommand(command, cwd) }))
        .catch(rejectInspect);
    });
  } catch (error) {
    rejectInspect(error);
  }
});

/**
 * 用 lsof 读取进程真实工作目录；进程已退出返回 null，其余执行故障向上抛错。
 *
 * @param pid 待探测的进程 PID
 * @returns cwd 绝对路径；无法取得时返回 null
 */
function inspectWorkingDirectory(pid: number): Promise<string | null> {
  return new Promise((resolveCwd, rejectCwd) => {
    try {
      execFile('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8' }, (error, stdout) => {
        if (error) {
          if ((error as { code?: string | number }).code === 1) resolveCwd(null);
          else rejectCwd(error);
          return;
        }
        const entry = stdout.split(/\r?\n/).find((line) => line.startsWith('n/'));
        resolveCwd(entry ? entry.slice(1) : null);
      });
    } catch (error) {
      rejectCwd(error);
    }
  });
}

/** 真实 pkill/pgrep 执行；spawn 错误绝不伪装成退出码 1。 */
const runProcessMatcher: RunProcessMatcher = (bin, args) => new Promise((resolveRun, rejectRun) => {
  try {
    const child = spawn(bin, args, { stdio: 'ignore' });
    child.once('error', (error) => rejectRun(error));
    child.once('close', (code) => {
      if (code === null) rejectRun(new Error(`${bin} 未返回退出码`));
      else resolveRun(code);
    });
  } catch (error) {
    rejectRun(error);
  }
});

/** 桌面开发/发布二进制的两个合法位置；不接受仅 basename 为 tuanzi 的进程。 */
function desktopExecutables(repoRoot: string): string[] {
  return ['debug', 'release'].map((profile) => join(
    repoRoot, 'packages/desktop/src-tauri/target', profile, 'tuanzi-desktop',
  ));
}

/** ps command 可带参数，但可执行路径必须完整位于开头，不能用“包含 tuanzi”冒充身份。 */
function isTuanziProcess(identity: ProcessIdentity, repoRoot: string): boolean {
  const command = identity.command.trim();
  return desktopExecutables(repoRoot).some((executable) => (
    command === executable || command.startsWith(`${executable} `) || command.startsWith(`${executable}\t`)
  ));
}

type DesktopState = 'running' | 'stopped' | 'mismatch' | 'unknown';

/**
 * 将心跳与 ps 证据合并为四态，避免把“确定没跑”和“无法确认/身份不符”混为一谈。
 *
 * @param raw desktop.json 原文
 * @param repoRoot 已验证的仓库根
 * @param inspectProcess 可注入 ps 探测
 * @returns running/stopped 可供正常流程使用；mismatch/unknown 必须失败关闭
 */
async function desktopState(
  raw: unknown,
  repoRoot: string,
  inspectProcess: InspectProcess,
): Promise<DesktopState> {
  const pid = (raw as { pid?: unknown } | null)?.pid;
  if (!isValidPid(pid)) return 'stopped';
  try {
    const identity = await inspectProcess(pid);
    if (!identity) return 'stopped';
    return isTuanziProcess(identity, repoRoot) ? 'running' : 'mismatch';
  } catch {
    return 'unknown';
  }
}

/** 读取心跳；文件缺失/损坏与旧实现一样按未运行处理，绝不写入 desktop.json。 */
async function readHeartbeat(desktopFile: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(desktopFile, 'utf8')) as unknown;
  } catch {
    return null;
  }
}

/** 发信号前核对桌面身份；PID 已消失可安全收工，身份不明或不符必须抛错。 */
async function confirmDesktopPid(
  pid: number,
  repoRoot: string,
  inspectProcess: InspectProcess,
): Promise<boolean> {
  const identity = await inspectProcess(pid);
  if (!identity) return false;
  if (!isTuanziProcess(identity, repoRoot)) throw new Error('桌面进程身份与 repoRoot 不符，拒绝发送信号');
  return true;
}

/** kill(pid,0) 仅用于已发信号后的退出轮询；ESRCH=false，EPERM=true，其余错误上抛。 */
function pidAlive(pid: number, signal: SignalProcess): boolean {
  try {
    signal(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ESRCH') return false;
    if ((error as NodeJS.ErrnoException)?.code === 'EPERM') return true;
    throw error;
  }
}

/** 有界等待 PID 退出，每次 sleep 前都重新观测；调用方注入 sleep 后测试无真实等待。 */
async function waitForPidExit(pid: number, attempts: number, deps: Required<Pick<ProcessControlDeps, 'signalProcess' | 'sleep'>>): Promise<boolean> {
  for (let i = 0; i < attempts; i += 1) {
    if (!pidAlive(pid, deps.signalProcess)) return true;
    await deps.sleep(100);
  }
  return !pidAlive(pid, deps.signalProcess);
}

/** 单 PID 优雅杀：两次致命信号前均复核身份，SIGKILL 后仍存活明确失败。 */
async function killPidGracefully(
  pid: number,
  repoRoot: string,
  deps: Required<Pick<ProcessControlDeps, 'inspectProcess' | 'signalProcess' | 'sleep'>>,
): Promise<void> {
  if (!await confirmDesktopPid(pid, repoRoot, deps.inspectProcess)) return;
  try {
    deps.signalProcess(pid, 'SIGTERM');
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ESRCH') return;
    throw error;
  }
  if (await waitForPidExit(pid, 15, deps)) return;

  // NOTE: 等待期间 PID 可能退出并被复用；SIGKILL 前不能沿用 SIGTERM 前的身份结论。
  if (!await confirmDesktopPid(pid, repoRoot, deps.inspectProcess)) return;
  try {
    deps.signalProcess(pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ESRCH') return;
    throw error;
  }
  if (!await waitForPidExit(pid, 3, deps)) throw new Error(`SIGKILL 后桌面 PID ${pid} 仍存活`);
}

/** 只接受 pkill/pgrep 的 0/1；退出码 2+、null 与执行异常均不是“无匹配”。 */
async function checkedMatcher(
  run: RunProcessMatcher,
  bin: 'pkill' | 'pgrep',
  args: string[],
): Promise<number> {
  const code = await run(bin, args);
  if (code !== 0 && code !== 1) throw new Error(`${bin} 执行失败(exit ${code})`);
  return code;
}

/** pattern 清理：SIGTERM 后有界确认，补 SIGKILL 后仍需确认无残留。 */
async function killPattern(
  pattern: string,
  run: RunProcessMatcher,
  wait: (ms: number) => Promise<void>,
): Promise<void> {
  await checkedMatcher(run, 'pkill', ['-f', pattern]);
  for (let i = 0; i < 5; i += 1) {
    if (await checkedMatcher(run, 'pgrep', ['-f', pattern]) === 1) return;
    await wait(100);
  }
  await checkedMatcher(run, 'pkill', ['-9', '-f', pattern]);
  for (let i = 0; i < 3; i += 1) {
    if (await checkedMatcher(run, 'pgrep', ['-f', pattern]) === 1) return;
    await wait(100);
  }
  throw new Error(`pkill -9 后仍有 pattern 残留: ${pattern}`);
}

/**
 * 生产杀树：先身份核对并杀 app，再清本仓库 .bin 残余；任何故障都阻止 wake 双开。
 *
 * @param plan buildKillPlan 生成的有界计划
 * @param deps 可注入进程控制副作用
 * @returns 旧树全部清理完成时 resolve；身份/权限/存活/执行故障均 reject
 */
export async function realKillTree(plan: KillPlan, deps: ProcessControlDeps = {}): Promise<void> {
  const control = {
    inspectProcess: deps.inspectProcess ?? realInspectProcess,
    signalProcess: deps.signalProcess ?? signalProcess,
    runProcessMatcher: deps.runProcessMatcher ?? runProcessMatcher,
    sleep: deps.sleep ?? sleep,
  };
  if (plan.pid !== null) {
    if (!isValidPid(plan.pid)) throw new Error('杀树计划包含非法 PID');
    await killPidGracefully(plan.pid, plan.repoRoot, control);
  }
  for (const pattern of plan.patterns) {
    await killPattern(pattern, control.runProcessMatcher, control.sleep);
  }
}

/**
 * 桌面本体是否在跑。带 repoRoot 时使用 ps 强身份核验；单参数轻量入口仅供 activation
 * 与 statusline 的活性展示保留 kill(pid,0) 兼容语义，wake、bootstrap 与杀树绝不使用该入口。
 *
 * @param desktopFile desktop.json 心跳文件路径
 * @param repoRoot 可选的已验证仓库根；wake 必须传入
 * @param inspectProcess 可注入 ps 探测
 * @returns 已确认团子进程时为 true；非法 PID、身份不明或不符均为 false
 */
export async function isDesktopRunning(
  desktopFile: string,
  repoRoot?: string,
  inspectProcess: InspectProcess = realInspectProcess,
): Promise<boolean> {
  const raw = await readHeartbeat(desktopFile);
  const pid = (raw as { pid?: unknown } | null)?.pid;
  if (!isValidPid(pid)) return false;
  if (!repoRoot) {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException)?.code === 'EPERM';
    }
  }
  return await desktopState(raw, repoRoot, inspectProcess) === 'running';
}

/**
 * 唤醒桌面本体。ensure/restart 都先确认心跳进程身份，restart 清理失败后绝不继续 spawn。
 *
 * @param configRepoPath config.json 的 repoPath（显式优先，可 undefined）
 * @param deps 文件、进程与拉起注入点
 * @param mode 唤醒模式，缺省 ensure
 * @returns 唤醒结果；任何异常统一转 failed，不向 hooks/MCP 外抛
 */
export async function wakeDesktop(
  configRepoPath: string | undefined,
  deps: WakeDeps = {},
  mode: WakeMode = 'ensure',
): Promise<WakeResult> {
  try {
    const tuanziDir = deps.tuanziDir ?? TUANZI_DIR;
    const desktopFile = join(tuanziDir, 'desktop.json');
    const raw = await readHeartbeat(desktopFile);
    const repoRoot = await discoverRepoRoot(configRepoPath, deps.knownMarketplacesPath);
    if (!repoRoot) return 'no-repo';
    const state = await desktopState(raw, repoRoot, deps.inspectProcess ?? realInspectProcess);
    if (state === 'mismatch' || state === 'unknown') return 'failed';
    const running = state === 'running';
    if (mode === 'ensure' && running) return 'already';
    // 安装与编译期间重复唤醒只报告准备中，不能并发执行多份 npm/rustup。
    if (bootstrapLockActive(tuanziDir)) return 'preparing';
    await mkdir(tuanziDir, { recursive: true });

    const needsBootstrap = deps.needsBootstrap ?? ((root: string) => {
      const report = checkEnvironment({ repoRoot: root });
      return !report.cargo || !report.depsInstalled;
    });
    if (needsBootstrap(repoRoot)) {
      if (!claimBootstrapLock(tuanziDir)) return 'preparing';
      const logPath = join(tuanziDir, 'bootstrap.log');
      let bootstrapPid: number | undefined;
      try {
        await appendFile(logPath, `[${new Date().toISOString()}] spawn: bootstrap @ ${repoRoot} (mode=${mode})\n`).catch(() => {});
        bootstrapPid = (deps.bootstrapDetached ?? realBootstrapDetached)(repoRoot, tuanziDir, logPath);
        if (!isValidPid(bootstrapPid)) throw new Error('bootstrap 未返回有效 PID');
        if (!setBootstrapLockPid(tuanziDir, bootstrapPid)) throw new Error('bootstrap 锁写入失败');
        return 'preparing';
      } catch {
        // 锁写入失败时不能留下“无锁安装进程”；非法 PID 则绝不允许进入 process.kill。
        if (isValidPid(bootstrapPid)) {
          try { (deps.signalProcess ?? signalProcess)(bootstrapPid, 'SIGTERM'); } catch {}
        }
        clearBootstrapLock(tuanziDir);
        return 'failed';
      }
    }

    const logPath = join(tuanziDir, 'wake.log');
    // REQ-019 多终端互斥:spawn 到桌面首次心跳有空窗,ensure 必须领锁才能拉起,
    // 否则每个新开的 Claude 终端都会再拉一份桌面(state.json 单写者会被破坏)。
    if (mode === 'restart') {
      // 桌面在跑时允许接管旧 ensure;启动空窗期的活锁一律让路,防止 restart/ensure 双开。
      if (!forceClaimWakeLock(tuanziDir, Date.now(), running)) return 'starting';
      // 先取得唯一重启权再杀树;失败立即放锁,后续终端可重试。
      try {
        const killTree = deps.killTree ?? ((plan: KillPlan) => realKillTree(plan, deps));
        await killTree(buildKillPlan(raw, repoRoot));
      } catch (error) {
        releaseWakeLock(tuanziDir);
        throw error;
      }
    } else {
      if (!claimWakeLock(tuanziDir)) return 'starting';
    }
    // 领锁后、spawn 前统一复核;任何所有权变化都失败关闭,绝不能再拉第二只。
    if (!wakeLockOwned(tuanziDir)) return 'starting';
    // 日志是排查线索，写不进也不能挡住拉起。
    await appendFile(logPath, `[${new Date().toISOString()}] spawn: npm run dev @ ${repoRoot} (mode=${mode})\n`).catch(() => {});
    const launch = deps.spawnDetached ?? ((cwd: string, path: string) => realSpawnDetached(cwd, path, deps));
    try {
      const launcherPid = await launch(repoRoot, logPath);
      // 短命 hook 即将退出:把锁的活性锚交给长命子进程,桌面退出后下个会话才能立即重试。
      if (isValidPid(launcherPid)) handoffWakeLock(tuanziDir, launcherPid);
    } catch (error) {
      // 同步拉起失败立即放锁,下一个终端可以重试;锁仍归本进程时才释放。
      releaseWakeLock(tuanziDir);
      throw error;
    }
    return mode === 'restart' && running ? 'restarted' : 'spawned';
  } catch {
    return 'failed';
  }
}
