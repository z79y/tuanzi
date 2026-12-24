/**
 * REQ-012 首次唤醒后台准备器：rustup / npm 依赖安装、既有桌面启动与心跳确认。
 * 所有外部命令使用参数数组，不经 shell 拼接；不需要也不尝试 sudo。
 *
 * @author Claude
 * @date 2026-11-17
 */
import { spawn, type ChildProcess, type StdioOptions } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import { appendFile, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDesktopRunning } from './wake';
import { dependenciesInstalled, invalidateInstallStamp, recordSuccessfulInstall } from './preflight';
import { writeBootstrapStatus, type BootstrapPhase, type BootstrapWorkPhase } from './bootstrap-status';

/** 启动输入；repoRoot 必须已由 repo-discovery 验证为完整团子仓库。 */
export interface BootstrapInput {
  repoRoot: string;
  tuanziDir: string;
}

/** 外部命令执行 seam；timeoutMs 单位毫秒，超时归一为 124，spawn 异常归一为 127。 */
export type RunBootstrapCommand = (
  command: string,
  args: string[],
  cwd: string,
  logPath: string,
  timeoutMs?: number,
) => Promise<number>;

/** 可注入依赖，测试不联网、不安装、不起真实桌面。 */
export interface BootstrapDeps {
  exists?: (path: string) => boolean;
  hasCargo?: () => Promise<boolean>;
  depsInstalled?: () => boolean;
  run?: RunBootstrapCommand;
  startDesktop?: (
    repoRoot: string,
    tuanziDir: string,
    logPath: string,
    onWaiting: () => Promise<void>,
  ) => Promise<void>;
  now?: () => number;
}

/** 准备结果；详细错误只写日志，状态中的 message 保持短且不含环境变量值。 */
export interface BootstrapResult {
  ok: boolean;
  error?: string;
}

const BOOTSTRAP_LOG = 'bootstrap.log';
const DESKTOP_WAIT_MS = 30 * 60_000;
const COMMAND_PROBE_TIMEOUT_MS = 5_000;
const CURL_TIMEOUT_MS = 320_000;
const RUSTUP_TIMEOUT_MS = 15 * 60_000;
const NPM_INSTALL_TIMEOUT_MS = 30 * 60_000;
const DEFAULT_COMMAND_TIMEOUT_MS = 15 * 60_000;
const KILL_GRACE_MS = 2_000;
const TIMEOUT_EXIT_CODE = 124;

/** 尊重调用方既有工具链 PATH，再补 rustup cargo 与当前 Node 所在目录兜底。 */
function bootstrapPath(): string {
  return [join(homedir(), '.cargo', 'bin'), process.env.PATH ?? '', dirname(process.execPath)]
    .filter(Boolean).join(':');
}

/** POSIX 独立进程组可连同 npm/curl 的子进程一起终止；Windows 仅终止直接子进程。 */
function terminateCommand(child: ChildProcess, signal: NodeJS.Signals): void {
  if (!child.pid || child.exitCode !== null || child.signalCode) return;
  try {
    if (process.platform === 'win32') child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch {
    try { child.kill(signal); } catch {}
  }
}

/**
 * spawn 的统一超时边界：不经过 shell，超时先 SIGTERM、宽限后 SIGKILL。
 * 返回值沿用进程退出码，超时固定为 124，调用方因此进入可重试 failed。
 */
function executeWithTimeout(
  command: string,
  args: string[],
  cwd: string,
  stdio: StdioOptions,
  timeoutMs: number,
  onTimeout?: () => void,
): Promise<number> {
  return new Promise((resolveResult) => {
    let settled = false;
    let timedOut = false;
    let timeout: NodeJS.Timeout | undefined;
    let forceKill: NodeJS.Timeout | undefined;
    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      if (forceKill) clearTimeout(forceKill);
      resolveResult(code);
    };
    try {
      const child = spawn(command, args, {
        cwd,
        env: { ...process.env, PATH: bootstrapPath() },
        stdio,
        detached: process.platform !== 'win32',
      });
      timeout = setTimeout(() => {
        timedOut = true;
        try { onTimeout?.(); } catch {}
        terminateCommand(child, 'SIGTERM');
        forceKill = setTimeout(() => {
          terminateCommand(child, 'SIGKILL');
          // 无法收到 exit 的异常子进程也不能让 bootstrap 永久悬挂。
          finish(TIMEOUT_EXIT_CODE);
        }, KILL_GRACE_MS);
      }, Math.max(1, timeoutMs));
      child.once('error', () => finish(timedOut ? TIMEOUT_EXIT_CODE : 127));
      child.once('exit', (code) => finish(timedOut ? TIMEOUT_EXIT_CODE : code ?? 1));
    } catch {
      finish(127);
    }
  });
}

/**
 * 执行命令并把 stdout/stderr 追加到日志；超时事件也保留在完整日志中。
 *
 * @param command 可执行文件，不经 shell 拼接
 * @param args 独立参数数组
 * @param cwd 仓库工作目录
 * @param logPath bootstrap 完整日志路径
 * @param timeoutMs 最大执行时间(毫秒)
 * @returns 进程退出码；超时为 124，spawn 失败为 127
 */
export const runCommand: RunBootstrapCommand = async (
  command, args, cwd, logPath, timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS,
) => {
  mkdirSync(dirname(logPath), { recursive: true });
  appendFileSync(logPath, `\n[${new Date().toISOString()}] $ ${command} ${args.join(' ')}\n`);
  const fd = openSync(logPath, 'a');
  try {
    return await executeWithTimeout(command, args, cwd, ['ignore', fd, fd], timeoutMs, () => {
      appendFileSync(logPath, `[${new Date().toISOString()}] 命令超时（超过 ${timeoutMs}ms），已请求终止进程组\n`);
    });
  } finally {
    try { closeSync(fd); } catch {}
  }
};

/**
 * 本地命令探测不输出日志；cargo --version 失败或超时即视为需要 rustup。
 *
 * @param command 可执行文件
 * @param args 独立参数数组
 * @param cwd 工作目录
 * @param timeoutMs 最大探测时间(毫秒)，默认 5 秒
 * @returns 仅在超时前以 exit 0 结束时为 true
 */
export async function commandWorks(
  command: string,
  args: string[],
  cwd: string,
  timeoutMs = COMMAND_PROBE_TIMEOUT_MS,
): Promise<boolean> {
  return await executeWithTimeout(command, args, cwd, 'ignore', timeoutMs) === 0;
}

/** 等待 detached 桌面心跳；编译进程先退出或超时均明确失败，心跳进程必须属于当前仓库。 */
async function waitForDesktop(child: ChildProcess, desktopFile: string, repoRoot: string): Promise<void> {
  let exitCode: number | null | undefined;
  child.once('exit', (code) => { exitCode = code; });
  child.once('error', () => { exitCode = 127; });
  const deadline = Date.now() + DESKTOP_WAIT_MS;
  while (Date.now() < deadline) {
    if (await isDesktopRunning(desktopFile, repoRoot)) {
      child.unref();
      return;
    }
    if (exitCode !== undefined) throw new Error(`npm run dev 提前退出(exit ${exitCode ?? 'unknown'})`);
    await new Promise((resolveWait) => setTimeout(resolveWait, 2_000));
  }
  if (child.pid) {
    try { process.kill(-child.pid, 'SIGTERM'); } catch {}
  }
  throw new Error('桌面编译启动超过 30 分钟，请查看日志后重试');
}

/** 启动既有 npm run dev，不引入第二种桌面运行架构；spawn 后单独暴露等待心跳阶段。 */
async function startDesktop(
  repoRoot: string,
  tuanziDir: string,
  logPath: string,
  onWaiting: () => Promise<void>,
): Promise<void> {
  appendFileSync(logPath, `\n[${new Date().toISOString()}] $ npm run dev\n`);
  const fd = openSync(logPath, 'a');
  const child = spawn('npm', ['run', 'dev'], {
    cwd: repoRoot,
    detached: true,
    env: { ...process.env, PATH: bootstrapPath(), TUANZI_HOME: tuanziDir },
    stdio: ['ignore', fd, fd],
  });
  try {
    // npm run dev 同时承担编译与启动；等待心跳期间编译仍可能继续，不伪报编译已完成。
    await onWaiting();
    await waitForDesktop(child, join(tuanziDir, 'desktop.json'), repoRoot);
  } finally {
    try { closeSync(fd); } catch {}
  }
}

/** 非零退出码转短错误，命令完整输出仍在 bootstrap.log；124 明示超时。 */
async function checked(
  run: RunBootstrapCommand,
  command: string,
  args: string[],
  cwd: string,
  logPath: string,
  timeoutMs: number,
): Promise<void> {
  const code = await run(command, args, cwd, logPath, timeoutMs);
  if (code === TIMEOUT_EXIT_CODE) throw new Error(`${command} ${args[0] ?? ''} 超时（超过 ${timeoutMs}ms），已终止`);
  if (code !== 0) throw new Error(`${command} ${args[0] ?? ''} 失败(exit ${code})`);
}

/**
 * 执行完整准备流程并落进度；任何异常都转为 failed 结果，不向 MCP / hooks 外抛。
 *
 * @param input 完整仓库与状态目录
 * @param deps 测试注入 seam
 * @returns ok=true 表示桌面心跳已确认，不只是进程已 spawn
 */
export async function runBootstrap(input: BootstrapInput, deps: BootstrapDeps = {}): Promise<BootstrapResult> {
  const exists = deps.exists ?? existsSync;
  const run = deps.run ?? runCommand;
  const now = deps.now ?? Date.now;
  const launch = deps.startDesktop ?? startDesktop;
  const logPath = join(input.tuanziDir, BOOTSTRAP_LOG);
  const startedAt = now();
  let currentPhase: BootstrapWorkPhase = 'checking';
  const update = (
    phase: BootstrapPhase,
    message: string,
    failedPhase?: BootstrapWorkPhase,
  ): Promise<void> => {
    if (phase !== 'ready' && phase !== 'failed') currentPhase = phase;
    return writeBootstrapStatus(input.tuanziDir, {
      version: 1, pid: process.pid, repoRoot: input.repoRoot, phase, message,
      ...(failedPhase ? { failedPhase } : {}), startedAt, updatedAt: now(),
    }).catch(() => {});
  };

  try {
    await mkdir(input.tuanziDir, { recursive: true });
    await appendFile(logPath, `[${new Date().toISOString()}] bootstrap pid=${process.pid} repo=${input.repoRoot}\n`);
    await update('checking', '正在检查团子运行环境…');
    if (!exists(join(input.repoRoot, 'packages/desktop/src-tauri/tauri.conf.json'))) {
      throw new Error('完整团子桌面源码不存在');
    }

    const hasCargo = deps.hasCargo ?? (() => commandWorks('cargo', ['--version'], input.repoRoot));
    if (!(await hasCargo())) {
      await update('installing-rust', '首次唤醒：正在为用户目录安装 Rust 工具链…');
      const runtimeDir = join(input.tuanziDir, 'runtime');
      await mkdir(runtimeDir, { recursive: true });
      const installer = join(runtimeDir, 'rustup-init.sh');
      await checked(run, 'curl', [
        '--fail', '--location', '--silent', '--show-error', '--proto', '=https', '--tlsv1.2',
        '--connect-timeout', '15', '--max-time', '300',
        'https://sh.rustup.rs', '--output', installer,
      ], input.repoRoot, logPath, CURL_TIMEOUT_MS);
      await checked(run, 'sh', [
        installer, '-y', '--no-modify-path', '--profile', 'minimal', '--default-toolchain', 'stable',
      ], input.repoRoot, logPath, RUSTUP_TIMEOUT_MS);
    }

    const depsReady = deps.depsInstalled ?? (() => dependenciesInstalled(exists, input.repoRoot));
    if (!depsReady()) {
      await update('installing-deps', '首次唤醒：正在安装团子项目依赖…');
      // npm 半途退出可能已留下 bin；先撤销旧成功凭据，只有 exit 0 才能重建。
      invalidateInstallStamp(input.repoRoot);
      await checked(run, 'npm', ['install', '--no-audit', '--no-fund'], input.repoRoot, logPath, NPM_INSTALL_TIMEOUT_MS);
      recordSuccessfulInstall(input.repoRoot, now());
    }

    await update('compiling', '正在编译并启动桌面团子，首次可能需要几分钟…');
    await launch(input.repoRoot, input.tuanziDir, logPath, () =>
      update('waiting-desktop', '桌面编译仍在后台进行，正在等待桌面心跳…'));
    await update('ready', '团子已经出现在桌面上。');
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : '未知准备错误';
    await appendFile(logPath, `[${new Date().toISOString()}] bootstrap failed: ${message}\n`).catch(() => {});
    await update('failed', `${message}；详见 ~/.tuanzi/bootstrap.log`, currentPhase);
    return { ok: false, error: message };
  }
}

/** 解析后台入口参数；缺参数直接抛错并写非零退出码。 */
function parseArgs(args: string[]): BootstrapInput {
  const repoIndex = args.indexOf('--repo');
  const homeIndex = args.indexOf('--tuanzi-dir');
  const repoRoot = repoIndex >= 0 ? args[repoIndex + 1] : undefined;
  const tuanziDir = homeIndex >= 0 ? args[homeIndex + 1] : undefined;
  if (!repoRoot || !tuanziDir) throw new Error('bootstrap 需要 --repo 与 --tuanzi-dir');
  return { repoRoot, tuanziDir };
}

// 只有作为 dist/bootstrap.mjs 直接执行时才跑主流程；测试 import 纯函数不产生副作用。
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const result = await runBootstrap(parseArgs(process.argv.slice(2)));
    process.exitCode = result.ok ? 0 : 1;
  } catch {
    process.exitCode = 1;
  }
}
