/**
 * 环境自检(session-start 未出生分支用):桌面源码 / Rust 工具链 / 依赖安装指纹。
 * 全部本地探测(fs + 同步 SHA-256),不 spawn、不联网,预算 <50ms(hook 5s 红线)。
 * 本模块只出报告;实际安装由首次唤醒的独立后台 bootstrap 执行,绝不在 hook 内同步安装。
 * @author ZHANGYU1507
 * @date 2026-09-27
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SetupReport } from '@tuanzi/core';

/** 可注入依赖(测试给假 fs;生产缺省走真实环境)。 */
export interface PreflightDeps {
  exists?: (p: string) => boolean;
  /** UTF-8 同步读取；只读本地安装输入，不执行任何代码。 */
  readFile?: (p: string) => string;
  pathEnv?: string;
  home?: string;
  /** 已知完整仓库根；缺省才从插件兄弟目录反推。 */
  repoRoot?: string;
  pluginRoot?: string;
  /** 当前 Node 主版本号；测试可模拟升级后的运行环境。 */
  nodeMajor?: string;
}

/** 依赖指纹的测试注入项；生产只使用同步本地 IO。 */
export interface DependencyInstallOptions {
  readFile?: (p: string) => string;
  nodeMajor?: string;
}

/** 安装在 node_modules 内的成功凭据；缺失表示旧版本或未完成安装。 */
const INSTALL_STAMP = '.tuanzi-install.json';
const INSTALL_STAMP_VERSION = 1;

/** 默认 UTF-8 读取封装，避免把 readFileSync 的 Buffer 重载泄漏进 seam。 */
function defaultReadFile(path: string): string {
  return readFileSync(path, 'utf8');
}

/** 当前 Node 主版本；npm 原生依赖与锁解析结果可能随 major 改变。 */
function currentNodeMajor(): string {
  return process.versions.node.split('.')[0] ?? process.versions.node;
}

/** cargo 可用性:PATH 各目录 + ~/.cargo/bin(rustup 默认装法不一定进 PATH)。 */
function cargoAvailable(exists: (p: string) => boolean, pathEnv: string, home: string): boolean {
  if (exists(join(home, '.cargo', 'bin', 'cargo'))) return true;
  return pathEnv
    .split(delimiter)
    .filter(Boolean)
    .some((dir) => exists(join(dir, 'cargo')));
}

/** 插件根目录:Claude Code 注入 CLAUDE_PLUGIN_ROOT;缺省按本文件位置推(dist/.. 或 src/..)。 */
function defaultPluginRoot(): string {
  return (
    process.env.CLAUDE_PLUGIN_ROOT ?? fileURLToPath(new URL('..', import.meta.url))
  );
}

/**
 * 计算当前 npm 安装输入的同步指纹。
 * lockfile 的 packages 键同时提供 workspace 清单，避免扫描 node_modules 或递归仓库。
 *
 * @param exists 文件存在性探测
 * @param repoRoot 完整仓库根
 * @param options 本地读取与 Node major 注入
 * @returns 指纹；package.json / package-lock.json 缺失或损坏时返回 null
 */
function dependencyFingerprint(
  exists: (path: string) => boolean,
  repoRoot: string,
  options: DependencyInstallOptions,
): string | null {
  const readFile = options.readFile ?? defaultReadFile;
  const nodeMajor = options.nodeMajor ?? currentNodeMajor();
  try {
    const rootManifestPath = join(repoRoot, 'package.json');
    const lockPath = join(repoRoot, 'package-lock.json');
    if (!exists(rootManifestPath) || !exists(lockPath)) return null;
    const rootManifest = readFile(rootManifestPath);
    const lockContent = readFile(lockPath);
    const lock = JSON.parse(lockContent) as { packages?: Record<string, unknown> };
    if (!lock.packages || typeof lock.packages !== 'object') return null;

    const root = resolve(repoRoot);
    const inputs = new Map<string, string>([
      ['package.json', rootManifest],
      ['package-lock.json', lockContent],
    ]);
    for (const workspace of Object.keys(lock.packages).sort()) {
      if (!workspace || workspace.split('/').includes('node_modules')) continue;
      const workspaceRoot = resolve(root, workspace);
      const workspaceRelative = relative(root, workspaceRoot);
      // lockfile 是安装输入而不是路径授权；越界路径不得导致读取仓库外文件。
      if (!workspaceRelative || workspaceRelative.startsWith('..') || isAbsolute(workspaceRelative)) continue;
      const manifestPath = join(workspaceRoot, 'package.json');
      if (exists(manifestPath)) inputs.set(join(workspaceRelative, 'package.json'), readFile(manifestPath));
    }

    const hash = createHash('sha256');
    hash.update(`tuanzi-install-v${INSTALL_STAMP_VERSION}\0node-major:${nodeMajor}\0`);
    for (const [path, content] of [...inputs.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      // 路径与长度一并入哈希，避免文件边界移动产生拼接碰撞。
      hash.update(path);
      hash.update('\0');
      hash.update(String(Buffer.byteLength(content, 'utf8')));
      hash.update('\0');
      hash.update(content);
      hash.update('\0');
    }
    return hash.digest('hex');
  } catch {
    return null;
  }
}

/**
 * 判断 npm 依赖是否完整；bin、成功 stamp 与当前安装指纹必须同时匹配。
 * 没有 stamp 的旧安装会返回 false，由 bootstrap 修复一次后补齐凭据。
 *
 * @param exists 文件存在性探测
 * @param repoRoot 完整仓库根
 * @param options 本地读取与 Node major 注入
 * @returns 最近一次成功安装仍覆盖当前输入时为 true
 */
export function dependenciesInstalled(
  exists: (path: string) => boolean,
  repoRoot: string,
  options: DependencyInstallOptions = {},
): boolean {
  if (!exists(join(repoRoot, 'node_modules/.bin/vite')) || !exists(join(repoRoot, 'node_modules/.bin/tauri'))) {
    return false;
  }
  const fingerprint = dependencyFingerprint(exists, repoRoot, options);
  if (!fingerprint) return false;
  try {
    const readFile = options.readFile ?? defaultReadFile;
    const stampPath = join(repoRoot, 'node_modules', INSTALL_STAMP);
    if (!exists(stampPath)) return false;
    const stamp = JSON.parse(readFile(stampPath)) as {
      version?: number;
      fingerprint?: string;
      nodeMajor?: string;
      installedAt?: number;
    };
    return stamp.version === INSTALL_STAMP_VERSION && stamp.fingerprint === fingerprint &&
      stamp.nodeMajor === (options.nodeMajor ?? currentNodeMajor()) &&
      typeof stamp.installedAt === 'number' && Number.isFinite(stamp.installedAt);
  } catch {
    return false;
  }
}

/**
 * npm 开始前使旧成功凭据失效。
 * 调用方必须让本操作失败时中止安装，否则半途失败可能沿用旧 stamp 误判就绪。
 *
 * @param repoRoot 完整仓库根
 */
export function invalidateInstallStamp(repoRoot: string): void {
  rmSync(join(repoRoot, 'node_modules', INSTALL_STAMP), { force: true });
}

/**
 * 仅在 npm 成功退出后原子记录安装指纹。
 *
 * @param repoRoot 完整仓库根
 * @param installedAt 成功时间(ms epoch)
 * @param options 本地读取与 Node major 注入
 * @throws 安装输入不可读或 stamp 无法原子落盘时抛错，调用方应进入 failed
 */
export function recordSuccessfulInstall(
  repoRoot: string,
  installedAt = Date.now(),
  options: DependencyInstallOptions = {},
): void {
  const fingerprint = dependencyFingerprint(existsSync, repoRoot, options);
  if (!fingerprint) throw new Error('npm 已完成但无法生成依赖安装指纹');
  const nodeModules = join(repoRoot, 'node_modules');
  mkdirSync(nodeModules, { recursive: true });
  const stampPath = join(nodeModules, INSTALL_STAMP);
  const temporary = `${stampPath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify({
      version: INSTALL_STAMP_VERSION,
      fingerprint,
      nodeMajor: options.nodeMajor ?? currentNodeMajor(),
      installedAt,
    }), 'utf8');
    renameSync(temporary, stampPath);
  } catch (error) {
    try { rmSync(temporary, { force: true }); } catch {}
    throw error;
  }
}

/** 检测桌面端安装环境；仓库布局为 <repo>/packages/{claude-plugin,desktop}。 */
export function checkEnvironment(deps: PreflightDeps = {}): SetupReport {
  const exists = deps.exists ?? existsSync;
  const pathEnv = deps.pathEnv ?? process.env.PATH ?? '';
  const home = deps.home ?? homedir();
  const pluginRoot = deps.pluginRoot ?? defaultPluginRoot();

  const repoRoot = deps.repoRoot ?? join(pluginRoot, '..', '..');
  const desktopDir = join(repoRoot, 'packages', 'desktop');
  const hasDesktop = exists(join(desktopDir, 'package.json'));

  return {
    desktopDir: hasDesktop ? desktopDir : null,
    cargo: cargoAvailable(exists, pathEnv, home),
    depsInstalled: hasDesktop && dependenciesInstalled(exists, repoRoot, {
      readFile: deps.readFile,
      nodeMajor: deps.nodeMajor,
    }),
  };
}
