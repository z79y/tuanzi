/**
 * REQ-015 巨兽后的同行成长：身份、持久化事实、唯一奖励与图鉴纯函数。
 * 同行计数只从身份启用后的真实事件产生；源事件去重由 memories reducer 统一守护。
 * @author Claude
 * @date 2026-11-18
 */
import { companionRewardContent } from './lines';
import type { MemoryJournal, SharedMemoryEvent } from './memories';
import { BEAST_MIN_LEVEL, DEFAULT_CONFIG } from './types';
import type { PetConfig, PetState } from './types';
import type { PetAppearance } from './skin';

/** 首批稳定奖励 ID；持久化后不因配置阈值或文案调整而改变。 */
export const COMPANION_REWARD_IDS = [
  'companion-identity', 'companion-aura', 'green-test-mark', 'focus-commemoration',
] as const;

/** 同行身份、参数化外观与特殊纪念动作的唯一标识。 */
export type CompanionRewardId = typeof COMPANION_REWARD_IDS[number];

/** 解锁来源只允许可验证的阶段或累计事实，不接收点击、在线时长和深夜时段。 */
export type CompanionSourceKind = 'beast_stage' | 'coding_days' | 'build_test_success' | 'focus_completed';

/** 奖励来源的数值事实；value 是达成时真实值，target 是当时配置阈值。 */
export interface CompanionUnlockSource {
  kind: CompanionSourceKind;
  value: number;
  target: number;
}

/** 一条永久保留的解锁记录；文案快照防止后续模板调整篡改历史。 */
export interface CompanionUnlock {
  id: CompanionRewardId;
  /** 源事件时间；存量巨兽补身份时使用本次初始化时间(ms epoch)。 */
  unlockedAt: number;
  source: CompanionUnlockSource;
  title: string;
  fact: string;
  comment: string;
}

/** memories.json 内的同行长期汇总；startedAt=null 表示尚未进入同行阶段。 */
export interface CompanionGrowth {
  /** 同行身份真实初始化时间；早于它的离线事件不补奖励。 */
  startedAt: number | null;
  /** 身份启用后有真实编码事件的本地日期集合，不要求连续。 */
  codingDays: string[];
  /** 身份启用后可明确识别为 build_test 的成功次数。 */
  buildTestOk: number;
  /** 身份启用后完整结束的专注次数。 */
  focusCompleted: number;
  unlocks: CompanionUnlock[];
}

/** 一次身份初始化产生的新奖励；重复调用返回空数组和原 journal。 */
export interface CompanionTransition {
  journal: MemoryJournal;
  unlocked: CompanionUnlock[];
}

/** 图鉴单项；locked 项只展示目标和真实累计，不虚构完成时间或来源。 */
export interface CompanionCodexItem {
  id: CompanionRewardId;
  title: string;
  goal: string;
  unlocked: boolean;
  unlockedAt: number | null;
  fact: string | null;
  comment: string | null;
  progress: number;
  target: number;
}

/** 当前同行状态与下一项可追求奖励。 */
export interface CompanionCodex {
  isCompanion: boolean;
  nextRewardId: CompanionRewardId | null;
  items: CompanionCodexItem[];
}

const CODING_TYPES = new Set<SharedMemoryEvent['type']>([
  'session_start', 'code_written', 'command_result', 'turn_end', 'session_end',
]);
const REWARD_SOURCE: Record<CompanionRewardId, CompanionSourceKind> = {
  'companion-identity': 'beast_stage',
  'companion-aura': 'coding_days',
  'green-test-mark': 'build_test_success',
  'focus-commemoration': 'focus_completed',
};
const GROWTH_FIELDS = ['startedAt', 'codingDays', 'buildTestOk', 'focusCompleted', 'unlocks'] as const;
const UNLOCK_FIELDS = ['id', 'unlockedAt', 'source', 'title', 'fact', 'comment'] as const;
const SOURCE_FIELDS = ['kind', 'value', 'target'] as const;

/** 仅接受非数组 JSON 对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 对不可信持久化数据执行固定字段白名单校验。 */
function assertFields(value: Record<string, unknown>, allowed: readonly string[]): void {
  for (const key of allowed) {
    if (value[key] === undefined) throw new Error('Invalid companion growth: missing field.');
  }
  if (Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new Error('Invalid companion growth: unknown field.');
  }
}

/** 读取非负有限数值；计数和阈值必须同时是整数。 */
function numericValue(value: unknown, integer: boolean): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (integer && !Number.isInteger(value))) {
    throw new Error('Invalid companion growth: invalid number.');
  }
  return value;
}

/** 读取字符串字段，不把不可信值带入错误消息。 */
function stringValue(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Invalid companion growth: invalid string.');
  return value;
}

/**
 * 构造不含历史推定的空同行账。
 * @returns startedAt 为空、计数与奖励均为空的新对象
 */
export function emptyCompanionGrowth(): CompanionGrowth {
  return { startedAt: null, codingDays: [], buildTestOk: 0, focusCompleted: 0, unlocks: [] };
}

/** 按稳定 ID 查找已解锁记录。 */
function findUnlock(growth: CompanionGrowth, id: CompanionRewardId): CompanionUnlock | undefined {
  return growth.unlocks.find((reward) => reward.id === id);
}

/** 生成带来源与固定文案快照的唯一解锁记录。 */
function makeUnlock(
  id: CompanionRewardId,
  unlockedAt: number,
  source: CompanionUnlockSource,
  minutes?: number,
  level?: number,
): CompanionUnlock {
  const { title, fact, comment } = companionRewardContent(id, {
    target: source.target,
    value: source.value,
    minutes,
    level,
  });
  return { id, unlockedAt, source, title, fact, comment };
}

/**
 * 给已达巨兽的宠物补同行身份；不读取等级反推任何其他里程碑。
 * @param journal 当前共同回忆与同行账
 * @param state 当前真实宠物状态，函数不会修改它
 * @param now 身份初始化时间(ms epoch)
 * @returns 首次初始化返回一条身份奖励，否则返回原 journal 与空数组
 */
export function ensureCompanionIdentity(
  journal: MemoryJournal,
  state: PetState,
  now: number,
): CompanionTransition {
  if (state.stage !== 'beast' || findUnlock(journal.companion, 'companion-identity')) {
    return { journal, unlocked: [] };
  }
  if (!Number.isFinite(now) || now < 0) return { journal, unlocked: [] };
  // 清空后的迟到文件事件不得重建旧个体身份；等于清空时刻的新事件仍可作为新下界。
  if (journal.individualClearedAt !== null && now < journal.individualClearedAt) {
    return { journal, unlocked: [] };
  }
  const identity = makeUnlock('companion-identity', now, {
    kind: 'beast_stage', value: state.level, target: BEAST_MIN_LEVEL,
  }, undefined, state.level);
  const growth = emptyCompanionGrowth();
  const next: MemoryJournal = {
    ...journal,
    companion: { ...growth, startedAt: now, unlocks: [identity] },
  };
  return { journal: next, unlocked: [identity] };
}

/**
 * 将已由 noteMemoryEvent 去重的真实事件并入同行汇总并结算阈值。
 * NOTE: 本函数只供 memories reducer 调用；单独重复调用不具备源事件去重能力。
 * @param growth 事件前的同行汇总
 * @param event 已接受的真实编码或完整专注事件
 * @param occurredAt 源事件时间(ms epoch)
 * @param localDay 源时间对应的本地 YYYY-MM-DD
 * @param config 集中阈值契约
 * @returns 有计数或奖励变化时返回新对象，否则返回原引用
 */
export function noteCompanionGrowth(
  growth: CompanionGrowth,
  event: SharedMemoryEvent,
  occurredAt: number,
  localDay: string,
  config: PetConfig = DEFAULT_CONFIG,
): CompanionGrowth {
  if (growth.startedAt === null || occurredAt < growth.startedAt) return growth;
  let codingDays = growth.codingDays;
  let buildTestOk = growth.buildTestOk;
  let focusCompleted = growth.focusCompleted;
  if (CODING_TYPES.has(event.type)) {
    if (event.type === 'code_written' && event.lines <= 0) return growth;
    if (!codingDays.includes(localDay)) codingDays = [...codingDays, localDay];
    if (event.type === 'command_result' && event.ok && event.kind === 'build_test') buildTestOk += 1;
  } else if (event.type === 'focus_completed') {
    if (!Number.isFinite(event.minutes) || event.minutes <= 0) return growth;
    focusCompleted += 1;
  } else {
    return growth;
  }

  const milestones: Array<{ id: Exclude<CompanionRewardId, 'companion-identity'>; value: number; target: number }> = [
    { id: 'companion-aura', value: codingDays.length, target: config.companionCodingDays },
    { id: 'green-test-mark', value: buildTestOk, target: config.companionBuildTestSuccesses },
    { id: 'focus-commemoration', value: focusCompleted, target: config.companionFocusCompletions },
  ];
  const unlocks = [...growth.unlocks];
  for (const milestone of milestones) {
    if (!Number.isInteger(milestone.target) || milestone.target <= 0 || milestone.value < milestone.target) continue;
    if (findUnlock(growth, milestone.id)) continue;
    unlocks.push(makeUnlock(milestone.id, occurredAt, {
      kind: REWARD_SOURCE[milestone.id], value: milestone.value, target: milestone.target,
    }, event.type === 'focus_completed' ? event.minutes : undefined));
  }
  if (
    codingDays === growth.codingDays && buildTestOk === growth.buildTestOk &&
    focusCompleted === growth.focusCompleted && unlocks.length === growth.unlocks.length
  ) return growth;
  return { ...growth, codingDays, buildTestOk, focusCompleted, unlocks };
}

/**
 * 比较事件前后 journal，供主窗把新增奖励并入同一事件的话柄仲裁。
 * @param before 事件前 journal
 * @param after 事件后 journal
 * @returns after 中首次出现的奖励，顺序与稳定奖励 ID 无关、与解锁顺序一致
 */
export function diffCompanionUnlocks(before: MemoryJournal, after: MemoryJournal): CompanionUnlock[] {
  if (before === after) return [];
  const oldIds = new Set(before.companion.unlocks.map((reward) => reward.id));
  return after.companion.unlocks.filter((reward) => !oldIds.has(reward.id));
}

/**
 * 生成 PetSkin 的语义外观输入；皮肤不认识计数、阈值或存档结构。
 * @param journal 当前持久化同行账
 * @returns 所有仍保留的稳定奖励 ID，包括身份与纪念动作
 */
export function companionAppearance(journal: MemoryJournal): PetAppearance {
  return { rewardIds: journal.companion.unlocks.map((reward) => reward.id) };
}

/**
 * 生成图鉴只读模型；已解锁项使用历史快照，未解锁项使用当前配置目标。
 * @param journal 当前共同回忆与同行账
 * @param config 当前奖励阈值，提高阈值不会覆盖已有 unlock
 * @returns 身份与首批三项奖励的完整状态及下一项奖励 ID
 */
export function getCompanionCodex(
  journal: MemoryJournal,
  config: PetConfig = DEFAULT_CONFIG,
): CompanionCodex {
  const growth = journal.companion;
  const isCompanion = growth.startedAt !== null;
  const specs: Array<{ id: CompanionRewardId; progress: number; target: number }> = [
    { id: 'companion-identity', progress: isCompanion ? 1 : 0, target: 1 },
    { id: 'companion-aura', progress: growth.codingDays.length, target: config.companionCodingDays },
    { id: 'green-test-mark', progress: growth.buildTestOk, target: config.companionBuildTestSuccesses },
    { id: 'focus-commemoration', progress: growth.focusCompleted, target: config.companionFocusCompletions },
  ];
  const items = specs.map((spec) => {
    const unlocked = findUnlock(growth, spec.id);
    const copy = companionRewardContent(spec.id, {
      target: spec.target, value: spec.progress, level: unlocked?.source.value,
    });
    return {
      id: spec.id,
      title: unlocked?.title ?? copy.title,
      goal: copy.goal,
      unlocked: unlocked !== undefined,
      unlockedAt: unlocked?.unlockedAt ?? null,
      fact: unlocked?.fact ?? null,
      comment: unlocked?.comment ?? null,
      progress: Math.min(spec.progress, spec.target),
      target: spec.target,
    };
  });
  const next = items.find((item) => !item.unlocked);
  return { isCompanion, nextRewardId: next?.id ?? null, items };
}

/** 严格读取一条来源事实。 */
function normalizeSource(value: unknown, expected: CompanionSourceKind): CompanionUnlockSource {
  if (!isRecord(value)) throw new Error('Invalid companion growth: invalid source.');
  assertFields(value, SOURCE_FIELDS);
  if (value.kind !== expected) throw new Error('Invalid companion growth: source mismatch.');
  const source = {
    kind: expected,
    value: numericValue(value.value, true),
    target: numericValue(value.target, true),
  };
  if (source.target <= 0) throw new Error('Invalid companion growth: invalid target.');
  return source;
}

/** 严格读取一条唯一奖励及其不可变文案快照。 */
function normalizeUnlock(value: unknown): CompanionUnlock {
  if (!isRecord(value)) throw new Error('Invalid companion growth: invalid unlock.');
  assertFields(value, UNLOCK_FIELDS);
  const id = stringValue(value.id) as CompanionRewardId;
  if (!COMPANION_REWARD_IDS.includes(id)) throw new Error('Invalid companion growth: invalid reward id.');
  return {
    id,
    unlockedAt: numericValue(value.unlockedAt, false),
    source: normalizeSource(value.source, REWARD_SOURCE[id]),
    title: stringValue(value.title),
    fact: stringValue(value.fact),
    comment: stringValue(value.comment),
  };
}

/**
 * 校验并深拷贝同行账；本地存储与统一存档共用此入口。
 * @param value 不可信 JSON 数据
 * @returns 字段白名单内的独立同行账
 * @throws Error 缺字段、未知字段、非法数值、重复 ID 或身份不一致时抛出
 */
export function normalizeCompanionGrowth(value: unknown): CompanionGrowth {
  if (!isRecord(value)) throw new Error('Invalid companion growth: invalid root.');
  assertFields(value, GROWTH_FIELDS);
  const startedAt = value.startedAt === null ? null : numericValue(value.startedAt, false);
  if (!Array.isArray(value.codingDays) || !Array.isArray(value.unlocks)) {
    throw new Error('Invalid companion growth: invalid lists.');
  }
  const codingDays = [...new Set(value.codingDays.map(stringValue))];
  const unlocks = value.unlocks.map(normalizeUnlock);
  if (new Set(unlocks.map((reward) => reward.id)).size !== unlocks.length) {
    throw new Error('Invalid companion growth: duplicate reward id.');
  }
  const identity = findUnlock({ ...emptyCompanionGrowth(), unlocks }, 'companion-identity');
  if ((startedAt === null) !== (identity === undefined)) {
    throw new Error('Invalid companion growth: identity mismatch.');
  }
  if (startedAt === null && (codingDays.length > 0 || unlocks.length > 0)) {
    throw new Error('Invalid companion growth: progress before identity.');
  }
  if (startedAt === null && (value.buildTestOk !== 0 || value.focusCompleted !== 0)) {
    throw new Error('Invalid companion growth: progress before identity.');
  }
  if (identity && identity.unlockedAt !== startedAt) {
    throw new Error('Invalid companion growth: identity timestamp mismatch.');
  }
  return {
    startedAt,
    codingDays,
    buildTestOk: numericValue(value.buildTestOk, true),
    focusCompleted: numericValue(value.focusCompleted, true),
    unlocks,
  };
}
