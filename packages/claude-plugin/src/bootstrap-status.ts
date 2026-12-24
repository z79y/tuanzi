/**
 * REQ-012 首次唤醒准备状态与并发锁：bootstrap 子进程单写状态，唤醒入口读取锁避免重复安装。
 * 锁文件保留 {pid, startedAt} 并新增可选 token；旧版无 token / 损坏锁仍可按 stale 回收。
 *
 * @author Claude
 * @date 2026-11-17
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, fstatSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

/** 后台准备阶段；failed / ready 是终态，其余阶段由锁中的 pid 判活。 */
export type BootstrapPhase =
  | 'checking' | 'installing-rust' | 'installing-deps' | 'compiling' | 'waiting-desktop' | 'ready' | 'failed';

/** 可失败的工作阶段；failedPhase 用它保留终态前的最后进度。 */
export type BootstrapWorkPhase = Exclude<BootstrapPhase, 'ready' | 'failed'>;

/** 给用户与下一次唤醒读取的非敏感进度；详细命令输出只进 bootstrap.log。 */
export interface BootstrapStatus {
  version: 1;
  pid: number;
  repoRoot: string;
  phase: BootstrapPhase;
  /** phase=failed 时记录具体失败阶段；旧版 bootstrap.json 可缺省。 */
  failedPhase?: BootstrapWorkPhase;
  message: string;
  startedAt: number;
  updatedAt: number;
}

interface BootstrapLock {
  /** 0 = 父进程正在拉起 bootstrap 的短暂占位；正数 = bootstrap 子进程 PID。 */
  pid: number;
  /** 领取时间(ms epoch)，同时作为占位与真实 PID 的统一生命周期起点。 */
  startedAt: number;
  /** 随机所有权身份；旧版锁可缺省，set/clear 仅接受本进程领取的 token。 */
  token?: string;
}

interface LockSnapshot {
  lock: BootstrapLock | null;
  /** token 是新锁的稳定身份；旧锁以 inode + 内容哈希区分每一次创建。 */
  identity: string;
}

const LOCK_FILE = 'bootstrap.lock';
const STATUS_FILE = 'bootstrap.json';
const CLAIM_GRACE_MS = 60_000;
/**
 * 真实 PID 的最大生命周期为 2 小时：当前命令超时与桌面等待合计上限约 80 分钟，保留余量。
 * 即使 PID 被系统复用，旧锁也不会无限报告 preparing。
 */
const BOOTSTRAP_LOCK_MAX_AGE_MS = 2 * 60 * 60_000;

/** 每个唤醒进程对同一状态目录至多拥有一个锁；token 不写入日志。 */
const ownedLocks = new Map<string, { token: string }>();
/** 回收守卫与旧锁隔离文件分开持有，避免守卫被 stale 内容覆盖后再次放行竞争者。 */
const ownedGuards = new Map<string, string>();

/** 从已打开的 inode 读取一致快照，避免路径替换把旧内容与新 stat 拼在一起。 */
function readSnapshotAt(path: string): LockSnapshot | null {
  let fd: number | undefined;
  try {
    fd = openSync(path, 'r');
    const stat = fstatSync(fd);
    const raw = readFileSync(fd, 'utf8');
    let parsed: Partial<BootstrapLock> | null = null;
    try { parsed = JSON.parse(raw) as Partial<BootstrapLock>; } catch {}
    const valid = parsed && typeof parsed.pid === 'number' && Number.isFinite(parsed.pid) &&
      typeof parsed.startedAt === 'number' && Number.isFinite(parsed.startedAt) &&
      (parsed.token === undefined || (typeof parsed.token === 'string' && parsed.token.length > 0));
    const lock: BootstrapLock | null = valid && parsed ? {
      pid: parsed.pid as number,
      startedAt: parsed.startedAt as number,
      ...(typeof parsed.token === 'string' ? { token: parsed.token } : {}),
    } : null;
    const identity = lock?.token
      ? `token:${lock.token}`
      : `legacy:${stat.dev}:${stat.ino}:${createHash('sha256').update(raw).digest('hex')}`;
    return { lock, identity };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
  }
}

/** 读取当前锁与原子 quarantine 所需身份；文件不可读时返回 null。 */
function readSnapshot(tuanziDir: string): LockSnapshot | null {
  return readSnapshotAt(join(tuanziDir, LOCK_FILE));
}

/** 进程存在性检查；EPERM 表示存在但无权发送信号，也按活跃处理。 */
function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** 判断单个快照是否仍代表活跃准备任务；未来时间与超龄锁均可回收。 */
function lockActive(lock: BootstrapLock | null, now: number): boolean {
  if (!lock) return false;
  const age = now - lock.startedAt;
  if (age < 0 || age >= BOOTSTRAP_LOCK_MAX_AGE_MS) return false;
  if (lock.pid > 0) return pidAlive(lock.pid);
  return lock.pid === 0 && age < CLAIM_GRACE_MS;
}

/**
 * 判断准备任务是否活跃。
 *
 * @param tuanziDir 团子状态目录
 * @param now 当前时间(ms epoch)
 * @returns 未超龄的活子进程或刚写入的父进程占位锁为 true
 */
export function bootstrapLockActive(tuanziDir: string, now = Date.now()): boolean {
  return lockActive(readSnapshot(tuanziDir)?.lock ?? null, now);
}

/** 写入新锁并登记本进程所有权；wx 是并发下唯一有效的创建闸门。 */
function createLock(tuanziDir: string, now: number): string {
  const token = randomUUID();
  writeFileSync(join(tuanziDir, LOCK_FILE), JSON.stringify({ pid: 0, startedAt: now, token }), { flag: 'wx' });
  ownedLocks.set(resolve(tuanziDir), { token });
  return token;
}

/** quarantine 路径同时绑定锁路径与旧锁身份，递归回收预约时路径长度仍保持固定。 */
function quarantinePath(lockPath: string, identity: string): string {
  const digest = createHash('sha256').update(lockPath).update('\0').update(identity).digest('hex');
  return join(dirname(lockPath), `${LOCK_FILE}.quarantine-${digest}`);
}

/** 恢复 movedPath 时以硬链接无覆盖放回原位；绝不 unlink 当前路径。 */
function restoreMovedLock(movedPath: string, lockPath: string): void {
  try {
    linkSync(movedPath, lockPath);
    unlinkSync(movedPath);
  } catch {
    // 当前路径已有继任者时保留 movedPath 作为隔离副本，不覆盖继任者。
  }
}

/** 创建带真实 PID 的回收守卫；返回的 token 用于只释放本进程自己的守卫。 */
function createGuard(path: string, now: number): string {
  const token = randomUUID();
  writeFileSync(path, JSON.stringify({ pid: process.pid, startedAt: now, token }), { flag: 'wx' });
  ownedGuards.set(path, token);
  return token;
}

/** 守卫仍然存在且 token 吻合才释放；异常退出留下的守卫由后续 stale 回收处理。 */
function releaseGuard(path: string, token: string): void {
  if (ownedGuards.get(path) !== token) return;
  if (readSnapshotAt(path)?.lock?.token !== token) return;
  try { unlinkSync(path); } catch {}
  ownedGuards.delete(path);
}

/**
 * 原子领取回收守卫。回收守卫与 quarantine 旧锁文件使用不同路径，
 * 防止 rename 把活守卫覆盖成死锁后让第二个竞争者再次进入回收区。
 * 移动前再次确认当前文件仍是同一份 stale 锁，且没有被新持有者替换。
 */
function claimGuard(path: string, now: number): string | null {
  try {
    return createGuard(path, now);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return null;
  }
  const snapshot = readSnapshotAt(path);
  if (!snapshot || lockActive(snapshot.lock, now)) return null;
  if (readSnapshotAt(path)?.identity !== snapshot.identity) return null;

  const quarantine = quarantinePath(path, snapshot.identity);
  const recoveryGuard = `${quarantine}.guard`;
  const recoveryToken = claimGuard(recoveryGuard, now);
  if (!recoveryToken) return null;
  try {
    const latest = readSnapshotAt(path);
    if (!latest || latest.identity !== snapshot.identity || lockActive(latest.lock, now)) return null;
    try {
      renameSync(path, quarantine);
    } catch {
      return null;
    }
    const moved = readSnapshotAt(quarantine);
    if (!moved || moved.identity !== snapshot.identity) {
      restoreMovedLock(quarantine, path);
      return null;
    }
    try {
      return createGuard(path, now);
    } catch {
      return null;
    }
  } finally {
    releaseGuard(recoveryGuard, recoveryToken);
  }
}

/**
 * 以 wx 原子创建领取锁；stale / 损坏锁先按身份原子 quarantine，再竞建新锁。
 * 回收守卫独立为 `.guard`，旧锁移入 quarantine 时不会覆盖守卫；释放守卫前完成身份复核。
 * quarantine 留作迟到期竞争者的 tombstone，避免经典 unlink/recreate 双领取竞态。
 *
 * @param tuanziDir 团子状态目录
 * @param now 当前时间(ms epoch)
 * @returns 是否取得唯一准备权
 */
export function claimBootstrapLock(tuanziDir: string, now = Date.now()): boolean {
  mkdirSync(tuanziDir, { recursive: true });
  const path = join(tuanziDir, LOCK_FILE);
  try {
    createLock(tuanziDir, now);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return false;
  }

  const snapshot = readSnapshot(tuanziDir);
  if (!snapshot || lockActive(snapshot.lock, now)) return false;
  const quarantine = quarantinePath(path, snapshot.identity);
  const recoveryGuard = `${quarantine}.guard`;
  const recoveryToken = claimGuard(recoveryGuard, now);
  if (!recoveryToken) return false;
  try {
    // 持有独立回收守卫期间，旧锁身份若已变化或出现新活锁，必须放弃本次回收。
    const latest = readSnapshotAt(path);
    if (!latest || latest.identity !== snapshot.identity || lockActive(latest.lock, now)) return false;
    try {
      renameSync(path, quarantine);
    } catch {
      return false;
    }
    const moved = readSnapshotAt(quarantine);
    if (!moved || moved.identity !== snapshot.identity) {
      restoreMovedLock(quarantine, path);
      return false;
    }
    try {
      createLock(tuanziDir, now);
      return true;
    } catch {
      // 另一个观察者可在 rename 后的空窗期 wx 创建新锁；它是唯一赢家。
      return false;
    }
  } finally {
    releaseGuard(recoveryGuard, recoveryToken);
  }
}

/** 读取本进程仍拥有的锁；文件已被其他 token 替换时禁止 set/clear。 */
function ownedSnapshot(tuanziDir: string): { token: string; snapshot: LockSnapshot } | null {
  const owned = ownedLocks.get(resolve(tuanziDir));
  if (!owned) return null;
  const snapshot = readSnapshot(tuanziDir);
  if (!snapshot?.lock?.token || snapshot.lock.token !== owned.token) return null;
  return { token: owned.token, snapshot };
}

/**
 * 子进程拉起后把占位锁换成真实 PID；只有本进程领取且仍持有 token 的锁可更新。
 *
 * @param tuanziDir 团子状态目录
 * @param pid bootstrap 子进程 PID
 * @returns true=真实 PID 已原子落锁；false=所有权丢失或写入失败，调用方必须终止新任务并重试
 */
export function setBootstrapLockPid(tuanziDir: string, pid: number): boolean {
  const owned = ownedSnapshot(tuanziDir);
  if (!owned?.snapshot.lock) return false;
  const path = join(tuanziDir, LOCK_FILE);
  const temporary = `${path}.${owned.token}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify({
      pid,
      startedAt: owned.snapshot.lock.startedAt,
      token: owned.token,
    }), 'utf8');
    // rename 原子替换避免读者看到半份 JSON；二次 ownership 检查缩小 stale 竞态窗口。
    if (!ownedSnapshot(tuanziDir)) return false;
    renameSync(temporary, path);
    return true;
  } catch {
    return false;
  } finally {
    try { unlinkSync(temporary); } catch {}
  }
}

/**
 * 拉起失败时释放本进程的锁，让下一次显式唤醒可以重试。
 * 先 rename 到私有路径再验证 token，因此即使竞态发生也不会 unlink 他人的新锁。
 *
 * @param tuanziDir 团子状态目录
 */
export function clearBootstrapLock(tuanziDir: string): void {
  const owned = ownedSnapshot(tuanziDir);
  if (!owned) return;
  const path = join(tuanziDir, LOCK_FILE);
  const released = `${path}.${owned.token}.${randomUUID()}.released`;
  try {
    renameSync(path, released);
    const moved = readSnapshotAt(released);
    if (moved?.lock?.token !== owned.token) {
      restoreMovedLock(released, path);
      return;
    }
    unlinkSync(released);
    ownedLocks.delete(resolve(tuanziDir));
  } catch {
    // 锁已消失或被替换都不影响继任者；保留无法释放的文件供 stale 回收。
  }
}

/**
 * 原子写进度，读取方不会看到半份 JSON。
 *
 * @param tuanziDir 团子状态目录
 * @param status 完整进度快照
 */
export async function writeBootstrapStatus(tuanziDir: string, status: BootstrapStatus): Promise<void> {
  await mkdir(tuanziDir, { recursive: true });
  const path = join(tuanziDir, STATUS_FILE);
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(status), 'utf8');
  await rename(temporary, path);
}

/**
 * 读取进度；文件不存在、损坏或结构不完整时返回 null。
 *
 * @param tuanziDir 团子状态目录
 * @returns 完整进度快照；不可读时返回 null
 */
export async function readBootstrapStatus(tuanziDir: string): Promise<BootstrapStatus | null> {
  try {
    const value = JSON.parse(await readFile(join(tuanziDir, STATUS_FILE), 'utf8')) as Partial<BootstrapStatus>;
    if (
      value.version !== 1 || typeof value.pid !== 'number' || typeof value.repoRoot !== 'string' ||
      typeof value.phase !== 'string' || typeof value.message !== 'string' ||
      typeof value.startedAt !== 'number' || typeof value.updatedAt !== 'number' ||
      (value.failedPhase !== undefined && !['checking', 'installing-rust', 'installing-deps', 'compiling', 'waiting-desktop'].includes(value.failedPhase))
    ) return null;
    return value as BootstrapStatus;
  } catch {
    return null;
  }
}
