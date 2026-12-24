/**
 * ~/.tuanzi/state.json 的 Tauri 读写(与 NodeFsStore 同语义:原子写、损坏转世)
 * F5:memos.json 同套路(桌面端单写者;损坏置空重开,备忘是锦上添花不挡启动)
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import {
  readTextFile, writeTextFile, rename, mkdir, exists, BaseDirectory,
} from '@tauri-apps/plugin-fs';
import { PetState, isPetState, StateStore, Memo, DailyStats, freshDailyStats, utcDay, withDefaults, formatStatusLine } from '@tuanzi/core';

const DIR = '.tuanzi';
const STATE = `${DIR}/state.json`;
const CHAT_LOG = `${DIR}/chat-log.jsonl`;
const MEMOS = `${DIR}/memos.json`;
const DAILY_STATS = `${DIR}/daily-stats.json`;
const OPTS = { baseDir: BaseDirectory.Home };
/** plugin-fs 2.5.x 的 rename 选项形态(oldPathBaseDir/newPathBaseDir) */
export const RENAME_OPTS = {
  oldPathBaseDir: BaseDirectory.Home,
  newPathBaseDir: BaseDirectory.Home,
};

/**
 * 追加聊天记忆行(一行一条 jsonl;单行 <4KB 的 POSIX append 原子性契约同 events.jsonl)。
 * NOTE: 记忆落盘是锦上添花——失败由调用方 warn 降级,本函数不兜底不外抛保证。
 * @param lines 待追加的 jsonl 行(换行符由本函数补)
 */
export async function appendChatLog(lines: string[]): Promise<void> {
  if (lines.length === 0) return;
  await mkdir(DIR, { ...OPTS, recursive: true });
  await writeTextFile(CHAT_LOG, lines.map((l) => `${l}\n`).join(''), { ...OPTS, append: true });
}

/** 读 chat-log.jsonl 全文;不存在/读失败返回 ''(逐行容错归 parseChatLog) */
export async function readChatLog(): Promise<string> {
  try {
    return await readTextFile(CHAT_LOG, OPTS);
  } catch {
    return '';
  }
}

/**
 * 备份专用严格聊天读取：不存在才是空历史，权限 / I/O 失败必须阻止备份或恢复。
 *
 * @returns 完整 JSONL 文本；文件不存在时返回空串
 * @throws exists 或 readTextFile 的真实失败，防止把未读到的数据误当成空记录
 */
export async function readChatLogForBackup(): Promise<string> {
  if (!(await exists(CHAT_LOG, OPTS))) return '';
  return readTextFile(CHAT_LOG, OPTS);
}

/**
 * 恢复聊天记录时原子替换全文；调用方必须经 logChain 排队，不能与 append 并发。
 *
 * @param lines 已通过统一存档校验的 JSONL 行，不含换行符
 * @returns 替换完成后无返回值
 * @throws 文件系统写入或 rename 失败时抛出，不静默丢存档
 */
export async function replaceChatLog(lines: string[]): Promise<void> {
  await mkdir(DIR, { ...OPTS, recursive: true });
  const tmp = `${CHAT_LOG}.tmp`;
  const content = lines.length === 0 ? '' : `${lines.join('\n')}\n`;
  await writeTextFile(tmp, content, OPTS);
  await rename(tmp, CHAT_LOG, RENAME_OPTS);
}

/** 读 memos.json;不存在/损坏/形状不符返回 [](备忘是锦上添花,损坏置空重开不转世备份) */
export async function readMemos(): Promise<Memo[]> {
  try {
    const v: unknown = JSON.parse(await readTextFile(MEMOS, OPTS));
    if (!Array.isArray(v)) return [];
    return v.filter(
      (m): m is Memo =>
        typeof m === 'object' && m !== null &&
        typeof (m as Memo).id === 'number' && typeof (m as Memo).text === 'string',
    );
  } catch {
    return [];
  }
}

/** 写 memos.json(原子写 tmp+rename,同 state.json 契约) */
export async function writeMemos(list: Memo[]): Promise<void> {
  await mkdir(DIR, { ...OPTS, recursive: true });
  const tmp = `${MEMOS}.tmp`;
  await writeTextFile(tmp, JSON.stringify(list, null, 2), OPTS);
  await rename(tmp, MEMOS, RENAME_OPTS);
}

/**
 * 恢复前保留本机安全存档；任何恢复写盘前都必须先成功完成本步骤。
 *
 * @param archiveJson 包含所有即将被替换数据的安全存档
 * @param now 恢复时间，ms epoch
 * @returns 相对用户 Home 的安全存档路径
 * @throws 目录创建、写入或 rename 失败时抛出，调用方不得继续恢复
 */
export async function writeSafetyBackup(archiveJson: string, now: number): Promise<string> {
  const backupDir = `${DIR}/backups`;
  const stamp = new Date(now).toISOString().replace(/:/g, '-');
  const path = `${backupDir}/tuanzi-before-restore-${stamp}.json`;
  await mkdir(backupDir, { ...OPTS, recursive: true });
  await writeTextFile(`${path}.tmp`, archiveJson, OPTS);
  await rename(`${path}.tmp`, path, RENAME_OPTS);
  return path;
}

/** 读 daily-stats.json;不存在/损坏/不是今天 → 返回今天的空表(F4 日报只认今天) */
export async function readDailyStats(now: number = Date.now()): Promise<DailyStats> {
  const today = utcDay(now);
  try {
    const v = JSON.parse(await readTextFile(DAILY_STATS, OPTS)) as Partial<DailyStats>;
    if (v.day !== today) return freshDailyStats(today); // 隔夜即废
    return {
      day: today,
      codeLines: typeof v.codeLines === 'number' ? v.codeLines : 0,
      buildTestOk: typeof v.buildTestOk === 'number' ? v.buildTestOk : 0,
      commandFail: typeof v.commandFail === 'number' ? v.commandFail : 0,
      sessions: typeof v.sessions === 'number' ? v.sessions : 0,
    };
  } catch {
    return freshDailyStats(today);
  }
}

/** 写 daily-stats.json(原子写 tmp+rename) */
export async function writeDailyStats(s: DailyStats): Promise<void> {
  await mkdir(DIR, { ...OPTS, recursive: true });
  const tmp = `${DAILY_STATS}.tmp`;
  await writeTextFile(tmp, JSON.stringify(s), OPTS);
  await rename(tmp, DAILY_STATS, RENAME_OPTS);
}

export class TauriFsStore implements StateStore {
  async loadState(): Promise<PetState | null> {
    let raw: string;
    try {
      raw = await readTextFile(STATE, OPTS);
    } catch {
      return null; // 不存在
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      if (isPetState(parsed)) return withDefaults(parsed);
      throw new Error('schema mismatch');
    } catch {
      // NOTE: 损坏 → 备份后返回 null,调用方重新孵化(转世)
      await rename(STATE, `${DIR}/state.broken.${Date.now()}.json`, RENAME_OPTS).catch(() => {});
      return null;
    }
  }

  async saveState(state: PetState): Promise<void> {
    await mkdir(DIR, { ...OPTS, recursive: true });
    const tmp = `${STATE}.tmp`;
    await writeTextFile(tmp, JSON.stringify(state, null, 2), OPTS);
    await rename(tmp, STATE, RENAME_OPTS); // 原子替换
  }
}

/** 原子写状态栏快照；宠物状态与状态栏仍由同一个桌面写者更新。 */
async function writeStatusLineSnapshot(snapshot: PetState): Promise<void> {
  const tmp = '.tuanzi/statusline.txt.tmp';
  await writeTextFile(tmp, formatStatusLine(snapshot), OPTS);
  await rename(tmp, '.tuanzi/statusline.txt', RENAME_OPTS);
}

/** 桌面状态串行写者：常规 enqueue 与恢复/重新孵化的 persistNow 共用状态和 statusline 存储。 */
export class StatePersistence {
  private chain: Promise<void> = Promise.resolve();

  /**
   * @param readCurrent 执行写入时才读取最新 live 状态，连击时可合并尚未开始的旧快照
   * @param store 桌面端唯一状态存储
   */
  constructor(
    private readonly readCurrent: () => PetState,
    private readonly store: StateStore,
  ) {}

  /**
   * 串行排队一次状态与 statusline 持久化；失败只记日志且不打断后续写入。
   * @returns 无返回值
   */
  enqueue(): void {
    this.chain = this.chain.then(async () => {
      await this.store.saveState(this.readCurrent());
      await writeStatusLineSnapshot(this.readCurrent());
    }).catch((err: unknown) => {
      console.error('[tuanzi] persist failed', err);
    });
  }

  /**
   * 等待已排队的状态写入全部结束。
   * @returns 当前队列完成后 resolve
   */
  waitForIdle(): Promise<void> {
    return this.chain;
  }

  /**
   * 恢复或重新孵化直接写指定状态；statusline 失败只告警，不推翻已成功的状态本体。
   *
   * @param snapshot 已确认要落盘的状态
   * @param operation 用于诊断日志的操作来源
   * @returns 状态本体落盘且 statusline 已写入或告警后 resolve
   * @throws 状态本体写盘失败时抛出，由恢复/数据动作报告失败
   */
  async persistNow(snapshot: PetState, operation: 'restore' | 'rehatch'): Promise<void> {
    await this.store.saveState(snapshot);
    await writeStatusLineSnapshot(snapshot).catch((err: unknown) =>
      console.warn(`[tuanzi] statusline ${operation} failed`, err),
    );
  }
}
