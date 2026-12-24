/**
 * REQ-019 桌面拉起互斥锁(wake.lock):多个 Claude 终端同时 SessionStart 时,
 * 桌面从 spawn 到写出 desktop.json 心跳存在空窗,锁保证空窗期内只有一个终端真正拉起。
 *
 * 与 bootstrap.lock 的差异:bootstrap 保护「首次安装/编译」长任务(按子进程 PID 判活),
 * 本锁先由短命 hook 领取,spawn 成功后交接长命拉起子进程 PID;
 * 交接前与旧版锁仍按纯 TTL 防双开,交接后子进程退出即可提前回收,不再白等 TTL。
 * 原子领取与 stale 回收沿用 bootstrap-status 已验证的 wx + 回收守卫 + quarantine 模式。
 *
 * @author Claude
 * @date 2026-11-25
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, fstatSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';

interface WakeLock {
  /** 领取锁的 hook 进程 PID,仅供排查;活跃判定不依赖它(hook 拉起后即退出)。 */
  pid: number;
  /** 领取时间(ms epoch),TTL 起点。 */
  startedAt: number;
  /** 随机所有权身份;release/ownership 复核只认本进程领取的 token。 */
  token: string;
  /** spawn 成功后交接的长命拉起子进程 PID;缺失表示交接前或旧版锁,仍按 TTL 保护。 */
  launcherPid?: number;
  /** 锁用途;旧锁缺失时按 ensure 解析。活跃的 restart 不允许被另一个 restart 再接管。 */
  mode: 'ensure' | 'restart';
}

interface LockSnapshot {
  lock: WakeLock | null;
  /** token 是锁的稳定身份;无 token 的损坏锁以 inode + 内容哈希区分每一次创建。 */
  identity: string;
}

const LOCK_FILE = 'wake.lock';
/** 子进程 PID 单独原子落盘,避免交接时覆盖 restart 刚接管的新锁。 */
const launcherPath = (lockPath: string): string => `${lockPath}.launcher`;

/** 读取与当前锁 token 匹配的子进程 PID;旧记录、坏值与读取失败一律退回 TTL 保护。 */
function readLauncherPid(lockPath: string, token: string): number | undefined {
  try {
    const value = JSON.parse(readFileSync(launcherPath(lockPath), 'utf8')) as { token?: unknown; pid?: unknown };
    return value.token === token && typeof value.pid === 'number' && Number.isSafeInteger(value.pid) && value.pid > 0
      ? value.pid
      : undefined;
  } catch {
    return undefined;
  }
}
/**
 * 拉起锁未交接前寿命 10 分钟:覆盖 hook 尚未返回子进程 PID 的窗口,并兼容旧版锁。
 * spawn 成功后改由长命子进程 PID 判活;活进程不受 TTL 限制,死进程可立即回收。
 * 同步 spawn 失败会立即释放锁。
 */
export const WAKE_LOCK_TTL_MS = 10 * 60_000;

/** 每个进程对同一状态目录至多拥有一个锁;token 不写入日志。 */
const ownedLocks = new Map<string, { token: string }>();
/** 回收守卫与旧锁隔离文件分开持有,避免守卫被 stale 内容覆盖后再次放行竞争者。 */
const ownedGuards = new Map<string, string>();

/** 从已打开的 inode 读取一致快照,避免路径替换把旧内容与新 stat 拼在一起。 */
function readSnapshotAt(path: string): LockSnapshot | null {
  let fd: number | undefined;
  try {
    fd = openSync(path, 'r');
    const stat = fstatSync(fd);
    const raw = readFileSync(fd, 'utf8');
    let parsed: Partial<WakeLock> | null = null;
    try { parsed = JSON.parse(raw) as Partial<WakeLock>; } catch {}
    const valid = parsed && typeof parsed.pid === 'number' && Number.isFinite(parsed.pid) &&
      typeof parsed.startedAt === 'number' && Number.isFinite(parsed.startedAt) &&
      typeof parsed.token === 'string' && parsed.token.length > 0;
    const lock: WakeLock | null = valid && parsed ? {
      pid: parsed.pid as number,
      startedAt: parsed.startedAt as number,
      token: parsed.token as string,
      mode: parsed.mode === 'restart' ? 'restart' : 'ensure',
    } : null;
    if (lock) lock.launcherPid = readLauncherPid(path, lock.token);
    const identity = lock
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

/** 读取当前锁与原子 quarantine 所需身份;文件不可读时返回 null。 */
function readSnapshot(tuanziDir: string): LockSnapshot | null {
  return readSnapshotAt(join(tuanziDir, LOCK_FILE));
}

/** PID 不存在才判定死亡;EPERM 与未知错误均按存活处理,绝不因探测异常制造双开。 */
function defaultProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code !== 'ESRCH';
  }
}

/** 已交接时按子进程活性判断;未交接的旧锁/新锁仍用 TTL 防双开。 */
function lockActive(
  lock: WakeLock | null,
  now: number,
  isProcessAlive: (pid: number) => boolean = defaultProcessAlive,
): boolean {
  if (!lock) return false;
  if (lock.launcherPid !== undefined) {
    try {
      // NOTE: 调用方已先确认没有桌面心跳;子进程也消失代表这次拉起已经结束,可立即重试。
      // 活子进程不受 TTL 限制,避免超长编译被第二个终端再拉一份。
      return isProcessAlive(lock.launcherPid);
    } catch {
      return true;
    }
  }
  const age = now - lock.startedAt;
  return age >= 0 && age < WAKE_LOCK_TTL_MS;
}

/**
 * 判断是否存在进行中的桌面拉起。
 *
 * @param tuanziDir 团子状态目录
 * @param now 当前时间(ms epoch)
 * @returns 活子进程或未超龄的交接前锁存在时为 true;缺失/损坏/失效锁均为 false
 */
export function wakeLockActive(tuanziDir: string, now = Date.now()): boolean {
  return lockActive(readSnapshot(tuanziDir)?.lock ?? null, now);
}

/** 写入新锁并登记本进程所有权;wx 是并发下唯一有效的创建闸门。 */
function createLock(tuanziDir: string, now: number, mode: WakeLock['mode'] = 'ensure'): string {
  const token = randomUUID();
  writeFileSync(join(tuanziDir, LOCK_FILE), JSON.stringify({ pid: process.pid, startedAt: now, token, mode }), { flag: 'wx' });
  ownedLocks.set(resolve(tuanziDir), { token });
  return token;
}

/** quarantine 路径同时绑定锁路径与旧锁身份,递归回收预约时路径长度仍保持固定。 */
function quarantinePath(lockPath: string, identity: string): string {
  const digest = createHash('sha256').update(lockPath).update('\0').update(identity).digest('hex');
  return join(dirname(lockPath), `${LOCK_FILE}.quarantine-${digest}`);
}

/** 恢复 movedPath 时以硬链接无覆盖放回原位;绝不 unlink 当前路径。 */
function restoreMovedLock(movedPath: string, lockPath: string): void {
  try {
    linkSync(movedPath, lockPath);
    unlinkSync(movedPath);
  } catch {
    // 当前路径已有继任者时保留 movedPath 作为隔离副本,不覆盖继任者。
  }
}

/** 创建带真实 PID 的回收守卫;返回的 token 用于只释放本进程自己的守卫。 */
function createGuard(path: string, now: number): string {
  const token = randomUUID();
  writeFileSync(path, JSON.stringify({ pid: process.pid, startedAt: now, token }), { flag: 'wx' });
  ownedGuards.set(path, token);
  return token;
}

/** 守卫仍然存在且 token 吻合才释放;异常退出留下的守卫由后续 stale 回收处理。 */
function releaseGuard(path: string, token: string): void {
  if (ownedGuards.get(path) !== token) return;
  if (readSnapshotAt(path)?.lock?.token !== token) return;
  try { unlinkSync(path); } catch {}
  ownedGuards.delete(path);
}

/**
 * 原子领取回收守卫。回收守卫与 quarantine 旧锁文件使用不同路径,
 * 防止 rename 把活守卫覆盖成死锁后让第二个竞争者再次进入回收区。
 * 移动前再次确认当前文件仍是同一份 stale 锁,且没有被新持有者替换。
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
 * spawn 成功后把拉起权交给长命子进程;只写带 token 的旁车记录,不改写锁所有权。
 * 若锁在交接前已被接管,旧 token 随即失效;固定旁车文件最多让新锁退回 TTL,不会双开。
 *
 * @param tuanziDir 团子状态目录
 * @param launcherPid 已确认 spawn 成功的子进程 PID
 * @returns 当前锁仍归本进程且记录写入成功时为 true
 */
export function handoffWakeLock(tuanziDir: string, launcherPid: number): boolean {
  if (!Number.isSafeInteger(launcherPid) || launcherPid <= 0) return false;
  const owned = ownedLocks.get(resolve(tuanziDir));
  if (!owned) return false;
  const path = join(tuanziDir, LOCK_FILE);
  if (readSnapshotAt(path)?.lock?.token !== owned.token) return false;
  const target = launcherPath(path);
  const temporary = `${target}.${owned.token}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify({ token: owned.token, pid: launcherPid }), 'utf8');
    renameSync(temporary, target);
    return true;
  } catch {
    try { unlinkSync(temporary); } catch {}
    return false;
  }
}

/**
 * 以 wx 原子创建领取拉起锁;stale/损坏锁先按身份原子 quarantine,再竞建新锁。
 * 回收算法与 bootstrap.lock 一致:独立回收守卫 + 身份复核,避免 unlink/recreate 双领取竞态。
 *
 * @param tuanziDir 团子状态目录
 * @param now 当前时间(ms epoch)
 * @param isProcessAlive 子进程判活注入点;测试不得探测真实 PID
 * @returns true = 本进程获得唯一拉起权;false = 已有终端正在拉起或回收竞争失败
 */
export function claimWakeLock(
  tuanziDir: string,
  now = Date.now(),
  isProcessAlive: (pid: number) => boolean = defaultProcessAlive,
): boolean {
  mkdirSync(tuanziDir, { recursive: true });
  const path = join(tuanziDir, LOCK_FILE);
  try {
    createLock(tuanziDir, now);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return false;
  }

  const snapshot = readSnapshot(tuanziDir);
  if (!snapshot || lockActive(snapshot.lock, now, isProcessAlive)) return false;
  const quarantine = quarantinePath(path, snapshot.identity);
  const recoveryGuard = `${quarantine}.guard`;
  const recoveryToken = claimGuard(recoveryGuard, now);
  if (!recoveryToken) return false;
  try {
    // 持有独立回收守卫期间,旧锁身份若已变化或出现新活锁,必须放弃本次回收。
    const latest = readSnapshotAt(path);
    if (!latest || latest.identity !== snapshot.identity || lockActive(latest.lock, now, isProcessAlive)) return false;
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
      // 另一个观察者可在 rename 后的空窗期 wx 创建新锁;它是唯一赢家。
      return false;
    }
  } finally {
    releaseGuard(recoveryGuard, recoveryToken);
  }
}

/** restart 是否必须让路:活跃 restart 一律互斥;桌面未运行时的活跃 ensure 也代表启动仍在路上。 */
function restartBlocked(
  lock: WakeLock | null,
  now: number,
  allowActiveEnsure: boolean,
  isProcessAlive: (pid: number) => boolean,
): boolean {
  if (!lockActive(lock, now, isProcessAlive)) return false;
  return lock?.mode === 'restart' || !allowActiveEnsure;
}

/**
 * 原子领取 restart 锁。桌面已在跑时允许接管 ensure;桌面未运行且有活锁时返回 false。
 * 回收守卫把多个 restart 串到同一旧锁身份上,只有最终完成 token 替换的一个进程能拉起。
 *
 * @param tuanziDir 团子状态目录
 * @param now 当前时间(ms epoch)
 * @param allowActiveEnsure 桌面心跳已确认在跑时为 true;启动中空窗期必须为 false
 * @param isProcessAlive 子进程判活注入点;测试不得探测真实 PID
 * @returns 本进程是否取得唯一 restart 拉起权
 */
export function forceClaimWakeLock(
  tuanziDir: string,
  now = Date.now(),
  allowActiveEnsure = true,
  isProcessAlive: (pid: number) => boolean = defaultProcessAlive,
): boolean {
  mkdirSync(tuanziDir, { recursive: true });
  const path = join(tuanziDir, LOCK_FILE);
  try {
    createLock(tuanziDir, now, 'restart');
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return false;
  }

  const snapshot = readSnapshot(tuanziDir);
  if (!snapshot || restartBlocked(snapshot.lock, now, allowActiveEnsure, isProcessAlive)) return false;
  const quarantine = quarantinePath(path, snapshot.identity);
  const recoveryGuard = `${quarantine}.guard`;
  const recoveryToken = claimGuard(recoveryGuard, now);
  if (!recoveryToken) return false;
  try {
    const latest = readSnapshotAt(path);
    if (!latest || latest.identity !== snapshot.identity ||
      restartBlocked(latest.lock, now, allowActiveEnsure, isProcessAlive)) return false;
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
      createLock(tuanziDir, now, 'restart');
      return true;
    } catch {
      // rename 后空窗期被 ensure 抢先创建时,ensure 是唯一赢家。
      return false;
    }
  } finally {
    releaseGuard(recoveryGuard, recoveryToken);
  }
}

/**
 * 本进程是否仍持有拉起锁;锁被 restart 接管或替换后为 false。
 *
 * @param tuanziDir 团子状态目录
 * @returns 文件中的 token 与本进程登记一致时为 true
 */
export function wakeLockOwned(tuanziDir: string): boolean {
  const owned = ownedLocks.get(resolve(tuanziDir));
  if (!owned) return false;
  return readSnapshot(tuanziDir)?.lock?.token === owned.token;
}

/**
 * 拉起失败时释放本进程的锁,让下一次唤醒可以立即重试。
 * 先 rename 到私有路径再验证 token,即使竞态发生也不会 unlink 他人的新锁。
 *
 * @param tuanziDir 团子状态目录
 */
export function releaseWakeLock(tuanziDir: string): void {
  const owned = ownedLocks.get(resolve(tuanziDir));
  if (!owned) return;
  const path = join(tuanziDir, LOCK_FILE);
  if (readSnapshot(tuanziDir)?.lock?.token !== owned.token) return;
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
    // 锁已消失或被替换都不影响继任者;保留无法释放的文件供 TTL 到期回收。
  }
}
