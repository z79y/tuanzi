/**
 * REQ-014 ~/.tuanzi/memories.json 桌面单写者存储：原子写、严格读取、损坏隔离与失败写保护。
 * 读取失败不会触碰 state.json，也不会触发宠物转世；非明确 ENOENT 不得用新空账覆盖原文件。
 * @author Claude
 * @date 2026-11-18
 */
import { BaseDirectory, mkdir, readTextFile, rename, writeTextFile } from '@tauri-apps/plugin-fs';
import {
  MemoryJournal,
  createMemoryJournal,
  ensureHatchMemory,
  parseMemoryJournal,
  serializeMemoryJournal,
} from '@tuanzi/core';
import { RENAME_OPTS } from './tauri-store';

const DIR = '.tuanzi';
const MEMORIES = `${DIR}/memories.json`;
const OPTS = { baseDir: BaseDirectory.Home };

/** 可注入文件系统端口；测试可模拟 Node Error 与 plugin-fs 字符串异常，不靠真实 Home 文件。 */
export interface MemoryJournalStoragePorts {
  readTextFile: typeof readTextFile;
  writeTextFile: typeof writeTextFile;
  rename: typeof rename;
  mkdir: typeof mkdir;
}

const DEFAULT_PORTS: MemoryJournalStoragePorts = { readTextFile, writeTextFile, rename, mkdir };

/** 启动读取结果；corrupted 供记录窗和问答展示明确提示，writeAllowed 决定新账能否落盘。 */
export interface MemoryJournalLoadResult {
  journal: MemoryJournal;
  corrupted: boolean;
  /** 只有明确缺失、合法读取或损坏隔离成功时为 true；其余情况禁止覆盖未知原文件。 */
  writeAllowed: boolean;
}

/** 原子写选项；启动读取失败时必须传入 writeAllowed=false。 */
export interface MemoryJournalWriteOptions {
  writeAllowed?: boolean;
  ports?: MemoryJournalStoragePorts;
}

/**
 * 识别明确的文件不存在错误。
 * Node/Tauri 可能给 {code:'ENOENT'}，plugin-fs IPC 也可能直接 reject Rust io 文本；
 * 只接受结构化 code 或完整已知文本，不用 includes 把权限/I/O 异常猜成缺失。
 *
 * @param error 文件系统 reject 的未知值
 * @returns true=可以按首次运行创建新账；false=必须保守禁止覆盖
 */
export function isExplicitFileMissingError(error: unknown): boolean {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return true;
  }
  const message = typeof error === 'string'
    ? error
    : typeof error === 'object' && error !== null && 'message' in error &&
      typeof (error as { message?: unknown }).message === 'string'
      ? (error as { message: string }).message
      : null;
  const normalized = message?.trim();
  return normalized === 'ENOENT' || normalized === 'No such file or directory (os error 2)';
}

/**
 * 读取共同回忆与持久化周账；明确不存在时新建，损坏时保留副本后新建。
 * 非 ENOENT 读取失败或损坏隔离失败仍返回内存快照以不挡桌面启动，但 writeAllowed=false。
 *
 * @param bornAt 当前宠物真实孵化时间(ms epoch)，只允许补该条回忆
 * @param now 本次启动/损坏副本时间(ms epoch)
 * @param repairHatch 是否为合法旧账补当前个体孵化回忆；部分失败重载传 false 以严格反映磁盘
 * @param ports 可替换文件系统端口
 * @returns 可继续运行的 journal、损坏状态与新账写许可；读取/隔离失败不向调用方抛出
 */
export async function readMemoryJournal(
  bornAt: number,
  now: number = Date.now(),
  repairHatch = true,
  ports: MemoryJournalStoragePorts = DEFAULT_PORTS,
): Promise<MemoryJournalLoadResult> {
  let raw: string;
  try {
    raw = await ports.readTextFile(MEMORIES, OPTS);
  } catch (error) {
    if (isExplicitFileMissingError(error)) {
      return { journal: createMemoryJournal(bornAt, now), corrupted: false, writeAllowed: true };
    }
    console.warn('[tuanzi] memories read failed; keep original file read-only', error);
    return { journal: createMemoryJournal(bornAt, now), corrupted: false, writeAllowed: false };
  }
  try {
    const parsed = parseMemoryJournal(raw);
    return {
      journal: repairHatch ? ensureHatchMemory(parsed, bornAt) : parsed,
      corrupted: false,
      writeAllowed: true,
    };
  } catch {
    // 与 state.json 的“损坏转世”刻意不同：只隔离辅助数据，原文件留作排查。
    try {
      await ports.rename(MEMORIES, `${DIR}/memories.broken.${now}.json`, RENAME_OPTS);
      return { journal: createMemoryJournal(bornAt, now), corrupted: true, writeAllowed: true };
    } catch (error) {
      console.warn('[tuanzi] memories quarantine failed; keep original file read-only', error);
      return { journal: createMemoryJournal(bornAt, now), corrupted: true, writeAllowed: false };
    }
  }
}

/**
 * 原子替换共同回忆文件；调用方必须经主窗 memoryChain 串行排队并携带启动读取写许可。
 * @param journal 当前完整共同回忆与周账
 * @param options 写许可与可替换文件系统端口
 * @returns 写入完成后无返回值
 * @throws 写保护、序列化、目录创建、写入或 rename 失败时抛出，不静默丢数据
 */
export async function writeMemoryJournal(
  journal: MemoryJournal,
  options: MemoryJournalWriteOptions = {},
): Promise<void> {
  if (options.writeAllowed === false) {
    throw new Error('Memory journal is read-only because the original file could not be read or quarantined.');
  }
  const ports = options.ports ?? DEFAULT_PORTS;
  await ports.mkdir(DIR, { ...OPTS, recursive: true });
  const tmp = `${MEMORIES}.tmp`;
  await ports.writeTextFile(tmp, serializeMemoryJournal(journal), OPTS);
  await ports.rename(tmp, MEMORIES, RENAME_OPTS);
}
