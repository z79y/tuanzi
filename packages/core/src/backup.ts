/**
 * REQ-011 团子统一备份存档:创建、严格解析与 JSON 序列化的纯函数实现。
 * 本地文件与 GitHub 云存档共用此格式;配置、授权材料与环境变量不属于存档契约。
 * @author ZHANGYU1507
 * @date 2026-11-17
 */
import type { ChatTurn } from './brain';
import type { Memo } from './memos';
import { normalizeMemoryJournal } from './memories';
import type { MemoryJournal } from './memories';
import { isPetState } from './types';
import type { EventDedupKey, PetState } from './types';

/** 当前存档格式版本;v2 增加可选共同回忆，v1 存档读取时原地迁移。 */
export const BACKUP_FORMAT_VERSION = 2;
/** 仍可读取的历史版本；所有输入最终重建为当前版本。 */
const SUPPORTED_BACKUP_VERSIONS: readonly number[] = [1, BACKUP_FORMAT_VERSION];

/** 可移植存档;exportedAt 为 ms epoch,可选字段只在用户明确选择后出现。 */
export interface BackupArchive {
  formatVersion: typeof BACKUP_FORMAT_VERSION;
  exportedAt: number;
  state: PetState;
  memos?: Memo[];
  chatLog?: ChatTurn[];
  /** 可选共同回忆、同行成长及其持久化周账；只有用户明确勾选才出现。 */
  memoryJournal?: MemoryJournal;
}

/** 创建存档时的隐私数据选择;缺省三项均不进入存档。 */
export interface BackupArchiveOptions {
  memos?: Memo[];
  chatLog?: ChatTurn[];
  memoryJournal?: MemoryJournal;
}

/** 校验失败类别,供桌面端映射稳定的用户提示,不必匹配错误文案。 */
export type BackupArchiveErrorCode =
  | 'malformed-json'
  | 'unsupported-version'
  | 'missing-field'
  | 'invalid-field'
  | 'unknown-field';

const ERROR_MESSAGES: Record<BackupArchiveErrorCode, string> = {
  'malformed-json': 'Invalid backup archive: malformed JSON.',
  'unsupported-version': 'Invalid backup archive: unsupported format version.',
  'missing-field': 'Invalid backup archive: missing required field',
  'invalid-field': 'Invalid backup archive: invalid field',
  'unknown-field': 'Invalid backup archive: unsupported extension fields.',
};

/** 不含存档原文或字段值的校验错误;field 只由实现内的已知字段路径组成。 */
export class BackupArchiveError extends Error {
  readonly code: BackupArchiveErrorCode;
  readonly field?: string;

  /**
   * @param code 稳定错误类别
   * @param field 已知字段路径;扩展字段不传,避免回显输入内容
   */
  constructor(code: BackupArchiveErrorCode, field?: string) {
    super(`${ERROR_MESSAGES[code]}${field ? ` (${field})` : ''}`);
    this.name = 'BackupArchiveError';
    this.code = code;
    this.field = field;
  }
}

const ARCHIVE_FIELDS = ['formatVersion', 'exportedAt', 'state', 'memos', 'chatLog', 'memoryJournal'] as const;
const REQUIRED_ARCHIVE_FIELDS = ['formatVersion', 'exportedAt', 'state'] as const;
const PET_STATE_FIELDS = [
  'name', 'stage', 'level', 'xp', 'satiety', 'mood', 'health', 'gone', 'leaveCount',
  'bornAt', 'lastSettledAt', 'lastFedDay', 'fedCountToday', 'lastPetAt', 'lastChatAt',
  'lastSessionDay', 'eventDedup',
] as const;
const PET_STATE_NUMBER_FIELDS = [
  'level', 'xp', 'satiety', 'mood', 'health', 'leaveCount', 'bornAt', 'lastSettledAt',
  'fedCountToday', 'lastPetAt', 'lastChatAt',
] as const;
const PET_STAGES: readonly PetState['stage'][] = ['droplet', 'dango', 'beast'];
const EVENT_DEDUP_KEYS: readonly EventDedupKey[] = [
  'session_start', 'code_written', 'command_result', 'command_result_failed', 'turn_end', 'session_end',
];
const MEMO_FIELDS = ['id', 'text', 'createdAt', 'remindAt', 'remindedAt'] as const;
const REQUIRED_MEMO_FIELDS = ['id', 'text', 'createdAt'] as const;
const CHAT_TURN_FIELDS = ['role', 'text', 'ts', 'kind'] as const;
const REQUIRED_CHAT_TURN_FIELDS = ['role', 'text', 'ts'] as const;

/** 仅接受 JSON 对象形态;数组与 null 不能冒充存档或条目。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 存档内所有 epoch 毫秒及非负数值共用同一约束,防止时钟回拨数据或非有限数进入恢复。 */
function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** 拼接实现内固定字段路径,供定位缺字段或非法字段使用。 */
function childPath(path: string, key: string): string {
  return path ? `${path}.${key}` : key;
}

/** 严格字段白名单同时承担缺字段检查与配置/密钥扩展拒收。 */
function assertFields(
  value: Record<string, unknown>,
  allowed: readonly string[],
  required: readonly string[],
  path: string,
): void {
  for (const key of required) {
    if (value[key] === undefined) {
      throw new BackupArchiveError('missing-field', childPath(path, key));
    }
  }
  if (Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new BackupArchiveError('unknown-field');
  }
}

/** 校验并重建事件去重表,防止额外扩展随状态进入可移植存档。 */
function normalizeEventDedup(value: unknown): PetState['eventDedup'] {
  if (!isRecord(value)) throw new BackupArchiveError('invalid-field', 'state.eventDedup');
  assertFields(value, EVENT_DEDUP_KEYS, [], 'state.eventDedup');
  const result: PetState['eventDedup'] = {};
  for (const key of EVENT_DEDUP_KEYS) {
    const timestamp = value[key];
    if (timestamp === undefined) continue;
    if (!isFiniteNonNegative(timestamp)) {
      throw new BackupArchiveError('invalid-field', `state.eventDedup.${key}`);
    }
    result[key] = timestamp;
  }
  return result;
}

/** 先复用核心状态守卫,再补齐其未覆盖的当前 PetState 字段与 JSON 有限数值约束。 */
function normalizeState(value: unknown): PetState {
  if (!isRecord(value)) throw new BackupArchiveError('invalid-field', 'state');
  assertFields(value, PET_STATE_FIELDS, PET_STATE_FIELDS, 'state');
  // NOTE: 先走存档白名单，保留未知扩展键 unknown-field 的稳定错误契约。
  const eventDedup = normalizeEventDedup(value.eventDedup);
  if (!isPetState(value)) throw new BackupArchiveError('invalid-field', 'state');

  if (!PET_STAGES.includes(value.stage)) {
    throw new BackupArchiveError('invalid-field', 'state.stage');
  }
  for (const key of PET_STATE_NUMBER_FIELDS) {
    if (!isFiniteNonNegative(value[key])) {
      throw new BackupArchiveError('invalid-field', `state.${key}`);
    }
  }
  if (
    typeof value.lastFedDay !== 'string' ||
    typeof value.lastSessionDay !== 'string'
  ) {
    throw new BackupArchiveError('invalid-field', 'state');
  }

  return {
    name: value.name,
    stage: value.stage,
    level: value.level,
    xp: value.xp,
    satiety: value.satiety,
    mood: value.mood,
    health: value.health,
    gone: value.gone,
    leaveCount: value.leaveCount,
    bornAt: value.bornAt,
    lastSettledAt: value.lastSettledAt,
    lastFedDay: value.lastFedDay,
    fedCountToday: value.fedCountToday,
    lastPetAt: value.lastPetAt,
    lastChatAt: value.lastChatAt,
    lastSessionDay: value.lastSessionDay,
    eventDedup,
  };
}

/** 校验并重建可选备忘录列表;条目扩展字段同样不允许混入存档。 */
function normalizeMemos(value: unknown): Memo[] {
  if (!Array.isArray(value)) throw new BackupArchiveError('invalid-field', 'memos');
  return value.map((entry, index) => {
    const path = `memos[${index}]`;
    if (!isRecord(entry)) throw new BackupArchiveError('invalid-field', path);
    assertFields(entry, MEMO_FIELDS, REQUIRED_MEMO_FIELDS, path);
    if (
      typeof entry.id !== 'number' || !Number.isFinite(entry.id) ||
      typeof entry.text !== 'string' ||
      !isFiniteNonNegative(entry.createdAt) ||
      (entry.remindAt !== undefined && !isFiniteNonNegative(entry.remindAt)) ||
      (entry.remindedAt !== undefined && !isFiniteNonNegative(entry.remindedAt))
    ) {
      throw new BackupArchiveError('invalid-field', path);
    }
    return {
      id: entry.id,
      text: entry.text,
      createdAt: entry.createdAt,
      ...(entry.remindAt === undefined ? {} : { remindAt: entry.remindAt }),
      ...(entry.remindedAt === undefined ? {} : { remindedAt: entry.remindedAt }),
    };
  });
}

/** 校验并重建聊天条目;旧格式缺省 kind 保持缺省,由消费方按既有契约解释。 */
function normalizeChatLog(value: unknown): ChatTurn[] {
  if (!Array.isArray(value)) throw new BackupArchiveError('invalid-field', 'chatLog');
  return value.map((entry, index) => {
    const path = `chatLog[${index}]`;
    if (!isRecord(entry)) throw new BackupArchiveError('invalid-field', path);
    assertFields(entry, CHAT_TURN_FIELDS, REQUIRED_CHAT_TURN_FIELDS, path);
    if (
      (entry.role !== 'user' && entry.role !== 'pet') ||
      typeof entry.text !== 'string' ||
      !isFiniteNonNegative(entry.ts) ||
      (entry.kind !== undefined && entry.kind !== 'chat' && entry.kind !== 'bubble')
    ) {
      throw new BackupArchiveError('invalid-field', path);
    }
    return {
      role: entry.role,
      text: entry.text,
      ts: entry.ts,
      ...(entry.kind === undefined ? {} : { kind: entry.kind }),
    };
  });
}

/** 校验并重建可选共同回忆；内部错误统一映射为稳定存档字段错误。 */
function normalizeMemories(value: unknown): MemoryJournal {
  try {
    return normalizeMemoryJournal(value);
  } catch {
    throw new BackupArchiveError('invalid-field', 'memoryJournal');
  }
}

/** 统一校验入口,确保创建与导入不会接受两套不同的数据结构。 */
function normalizeArchive(value: unknown): BackupArchive {
  if (!isRecord(value)) throw new BackupArchiveError('invalid-field', 'archive');
  assertFields(value, ARCHIVE_FIELDS, REQUIRED_ARCHIVE_FIELDS, '');
  if (typeof value.formatVersion !== 'number' || !Number.isInteger(value.formatVersion)) {
    throw new BackupArchiveError('invalid-field', 'formatVersion');
  }
  if (!SUPPORTED_BACKUP_VERSIONS.includes(value.formatVersion)) {
    throw new BackupArchiveError('unsupported-version');
  }
  if (!isFiniteNonNegative(value.exportedAt)) {
    throw new BackupArchiveError('invalid-field', 'exportedAt');
  }

  return {
    formatVersion: BACKUP_FORMAT_VERSION,
    exportedAt: value.exportedAt,
    state: normalizeState(value.state),
    ...(value.memos === undefined ? {} : { memos: normalizeMemos(value.memos) }),
    ...(value.chatLog === undefined ? {} : { chatLog: normalizeChatLog(value.chatLog) }),
    ...(value.memoryJournal === undefined ? {} : { memoryJournal: normalizeMemories(value.memoryJournal) }),
  };
}

/**
 * 创建当前版本的独立数据副本;默认只含状态,隐私数据必须由 options 显式选择。
 * @param state 当前完整宠物状态
 * @param exportedAt 导出时间(ms epoch),由调用方注入以保证纯函数与可测性
 * @param options 可选备忘录与聊天记录
 * @returns 已通过同一导入校验的存档
 * @throws BackupArchiveError 状态缺字段、数值不可 JSON 往返或存在扩展字段时抛出
 */
export function createBackupArchive(
  state: PetState,
  exportedAt: number,
  options: BackupArchiveOptions = {},
): BackupArchive {
  return normalizeArchive({
    formatVersion: BACKUP_FORMAT_VERSION,
    exportedAt,
    state,
    ...(options.memos === undefined ? {} : { memos: options.memos }),
    ...(options.chatLog === undefined ? {} : { chatLog: options.chatLog }),
    ...(options.memoryJournal === undefined ? {} : { memoryJournal: options.memoryJournal }),
  });
}

/**
 * 解析本地文件或 GitHub 下载的存档文本;失败时不返回部分状态。
 * @param text 单个 JSON 存档全文
 * @returns 校验并重建后的存档,不与输入对象共享可变引用
 * @throws BackupArchiveError 坏 JSON、未知版本、缺字段、非法字段或扩展字段
 */
export function parseBackupArchive(text: string): BackupArchive {
  let value: unknown;
  try {
    if (typeof text !== 'string') throw new Error('non-string archive');
    value = JSON.parse(text) as unknown;
  } catch {
    throw new BackupArchiveError('malformed-json');
  }
  return normalizeArchive(value);
}

/**
 * 序列化为可写入本地文件或 GitHub Contents API 的单个 JSON 文本。
 * @param archive 待导出存档
 * @returns 两空格缩进的 JSON;输出前会重新执行完整校验与字段重建
 * @throws BackupArchiveError 调用方绕类型传入非法或扩展数据时抛出
 */
export function serializeBackupArchive(archive: BackupArchive): string {
  return JSON.stringify(normalizeArchive(archive), null, 2);
}
