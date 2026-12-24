/**
 * REQ-014 共同回忆与持久化周账：真实事件归并、里程碑去重、本地周界与自然语言意图识别。
 * 本模块只有数值、时间戳和 core 固定文案，不接收项目名、代码、命令原文或命令输出。
 * @author Claude
 * @date 2026-11-18
 */
import { PetEvent } from './events';
import { emptyCompanionGrowth, normalizeCompanionGrowth, noteCompanionGrowth } from './companion';
import type { CompanionGrowth } from './companion';
import { sharedMemoryContent } from './lines';
import {
  CodingEventType,
  DEFAULT_CONFIG,
  EvolutionStage,
  PetConfig,
  PetState,
} from './types';

/** 当前共同回忆持久化格式版本；v3 增加个体清空军规，v1/v2 读取时原地迁移。 */
export const MEMORY_JOURNAL_VERSION = 3;

/** 首批真实里程碑类型；id 另含档位或形态，保证同一事实只出现一次。 */
export type SharedMemoryKind =
  | 'hatch'
  | 'first_code'
  | 'first_build_test'
  | 'evolution'
  | 'first_focus'
  | 'companion'
  | 'coding_sessions';

/** 一条用户可见共同回忆；occurredAt 永远取源事件或真实档位时间(ms epoch)。 */
export interface SharedMemory {
  id: string;
  kind: SharedMemoryKind;
  occurredAt: number;
  title: string;
  /** 由本地数值生成的事实摘要，不经过 LLM 改写。 */
  fact: string;
  /** 团子固定模板短评，不承担事实来源。 */
  comment: string;
}

/** 一个本地自然周(周一开始)的持久化匿名计数。 */
export interface WeeklyMemoryBucket {
  /** 本地周一日期 YYYY-MM-DD，同时是周账主键。 */
  weekStart: string;
  /** 有真实编码事件的本地日期列表；activeDays 由数组长度推导，避免双源漂移。 */
  codingDays: string[];
  /** code_written 累计修改行数。 */
  codeLines: number;
  /** 线协议能明确识别为 build_test 的成功次数。 */
  buildTestOk: number;
  /** 失败命令次数；现有线协议失败时不带 kind，不能冒充构建/测试失败。 */
  commandFail: number;
  /** 完整结束的专注次数，提前退出不计。 */
  focusCompleted: number;
  /** 本事件前后真实等级差累计。 */
  levelUps: number;
  /** 本事件前后真实形态变化目标。 */
  evolutions: EvolutionStage[];
}

/** 桌面端单写者的 memories.json 数据形态。 */
export interface MemoryJournal {
  version: typeof MEMORY_JOURNAL_VERSION;
  /** 功能初始化时间(ms epoch)；只用于禁止为存量宠物回填相伴档位。 */
  initializedAt: number;
  memories: SharedMemory[];
  /** 已消费的编码会话数，重放由 seenEvents 去重。 */
  codingSessions: number;
  /** 已处理源事件的匿名稳定键，只含类型、时间和数值。 */
  seenEvents: string[];
  /** 跨周持久化周账；查询不读取 events.jsonl。 */
  weeks: WeeklyMemoryBucket[];
  /** REQ-015 同行身份、启用后的长期汇总与唯一奖励；v1 读取时补空账。 */
  companion: CompanionGrowth;
  /** REQ-017 最近清空个体回忆时间(ms epoch)；null=未清空，防止重启补回旧孵化回忆。 */
  individualClearedAt: number | null;
}

/** 桌面本地专注完成事实；它不是插件线协议事件，也不会进入状态机防刷表。 */
export type SharedMemoryEvent = PetEvent | { type: 'focus_completed'; minutes: number };

/** 事件归并输入；before/after 用来证明等级或形态确实由该事件改变。 */
export interface NoteMemoryEventInput {
  event: SharedMemoryEvent;
  /** 源事件发生时间(ms epoch)，不得用桌面消费时间替代。 */
  occurredAt: number;
  before: PetState;
  after: PetState;
}

/** 用户询问本周时返回的扁平统计，activeDays 由持久化日期列表推导。 */
export interface WeeklySummaryStats {
  /** 本地周一日期 YYYY-MM-DD。 */
  weekStart: string;
  /** 本周有真实编码事件的天数。 */
  activeDays: number;
  codeLines: number;
  buildTestOk: number;
  commandFail: number;
  focusCompleted: number;
  levelUps: number;
  evolutions: EvolutionStage[];
}

/** 本周事实与源时间落在本周的最新一条代表性回忆。 */
export interface WeeklySummary {
  stats: WeeklySummaryStats;
  representative: SharedMemory | null;
}

const CODING_TYPES: readonly CodingEventType[] = [
  'session_start', 'code_written', 'command_result', 'turn_end', 'session_end',
];
const MEMORY_KINDS: readonly SharedMemoryKind[] = [
  'hatch', 'first_code', 'first_build_test', 'evolution', 'first_focus', 'companion', 'coding_sessions',
];
const STAGES: readonly EvolutionStage[] = ['droplet', 'dango', 'beast'];
const JOURNAL_FIELDS = [
  'version', 'initializedAt', 'memories', 'codingSessions', 'seenEvents', 'weeks', 'companion', 'individualClearedAt',
] as const;
const V2_JOURNAL_FIELDS = ['version', 'initializedAt', 'memories', 'codingSessions', 'seenEvents', 'weeks', 'companion'] as const;
const LEGACY_JOURNAL_FIELDS = ['version', 'initializedAt', 'memories', 'codingSessions', 'seenEvents', 'weeks'] as const;
const MEMORY_FIELDS = ['id', 'kind', 'occurredAt', 'title', 'fact', 'comment'] as const;
const WEEK_FIELDS = [
  'weekStart', 'codingDays', 'codeLines', 'buildTestOk', 'commandFail',
  'focusCompleted', 'levelUps', 'evolutions',
] as const;

/** 只接受 JSON 对象，数组和 null 不得冒充持久化结构。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 严格校验固定字段，未知扩展(例如项目名)不得混入回忆文件或存档。 */
function assertFields(value: Record<string, unknown>, allowed: readonly string[]): void {
  for (const key of allowed) {
    if (value[key] === undefined) throw new Error('Invalid memory journal: missing field.');
  }
  if (Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new Error('Invalid memory journal: unknown field.');
  }
}

/** 读取有限非负数值；计数要求整数，时间戳允许 JSON 可往返的有限数值。 */
function finiteNumber(value: unknown, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (integer && !Number.isInteger(value))) {
    throw new Error('Invalid memory journal: invalid number.');
  }
  return value;
}

/** 读取字符串字段，不将输入内容放进错误消息。 */
function stringValue(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Invalid memory journal: invalid string.');
  return value;
}

/** 校验字符串数组并去重，保持首次出现顺序。 */
function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error('Invalid memory journal: invalid string array.');
  return [...new Set(value.map(stringValue))];
}

/**
 * 将天数格式化为本地 YYYY-MM-DD；周账与视图共用同一时区口径。
 * @param ts 源时间(ms epoch)
 * @returns 本地日期字符串
 */
export function memoryLocalDay(ts: number): string {
  const d = new Date(ts);
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

/**
 * 返回源时间所在本地自然周的周一日期，跨月由 Date 自行进位。
 * @param ts 源时间(ms epoch)
 * @returns 本地周一日期 YYYY-MM-DD
 */
export function memoryWeekStart(ts: number): string {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return memoryLocalDay(d.getTime());
}

/** 构造一条固定模板回忆；调用方负责提供稳定 id 与源发生时间。 */
function makeMemory(
  id: string,
  kind: SharedMemoryKind,
  occurredAt: number,
  details: Parameters<typeof sharedMemoryContent>[1],
): SharedMemory {
  return { id, kind, occurredAt, ...sharedMemoryContent(kind, details) };
}

/**
 * 为 journal 补当前个体唯一一条真实孵化回忆，已有同 id 时原样返回。
 * @param journal 当前共同回忆与周账
 * @param bornAt 当前个体真实孵化时间(ms epoch)
 * @returns 含当前个体孵化回忆的新 journal，或已有时的原引用
 */
export function ensureHatchMemory(journal: MemoryJournal, bornAt: number): MemoryJournal {
  // 显式清空是用户军规，不能被启动修复逻辑撤销；重新孵化会创建 bornAt 更新的新账。
  if (journal.individualClearedAt !== null && bornAt <= journal.individualClearedAt) return journal;
  const id = `hatch:${bornAt}`;
  if (journal.memories.some((m) => m.id === id)) return journal;
  return {
    ...journal,
    memories: [...journal.memories, makeMemory(id, 'hatch', bornAt, {})],
  };
}

/**
 * 创建空周账并仅按 bornAt 补真实孵化回忆，不从高等级或既有统计推定其他历史。
 * @param bornAt 当前宠物真实孵化时间(ms epoch)
 * @param initializedAt 功能初始化时间(ms epoch)
 * @returns 可立即原子持久化的新 journal
 */
export function createMemoryJournal(bornAt: number, initializedAt: number): MemoryJournal {
  return ensureHatchMemory({
    version: MEMORY_JOURNAL_VERSION,
    initializedAt,
    memories: [],
    codingSessions: 0,
    seenEvents: [],
    weeks: [],
    companion: emptyCompanionGrowth(),
    individualClearedAt: null,
  }, bornAt);
}

/**
 * 清空当前个体的展示回忆与同行图鉴，匿名周账、会话计数和源事件去重继续保留。
 * initializedAt 同时推进到清空时刻，避免相伴档位检查立即补回旧个体里程碑。
 *
 * @param journal 当前完整共同回忆与匿名统计
 * @param clearedAt 用户确认清空的执行时间(ms epoch)
 * @returns 不含个体回忆和同行奖励的新 journal；匿名周账不共享可变数组
 * @throws Error 清空时间不是有限非负时间戳时抛出，拒绝写入无法解释的军规
 */
export function clearPersonalMemories(journal: MemoryJournal, clearedAt: number): MemoryJournal {
  if (!Number.isFinite(clearedAt) || clearedAt < 0) throw new Error('Invalid memory clear time.');
  return {
    ...journal,
    initializedAt: clearedAt,
    memories: [],
    weeks: journal.weeks.map((week) => ({
      ...week,
      codingDays: [...week.codingDays],
      evolutions: [...week.evolutions],
    })),
    seenEvents: [...journal.seenEvents],
    companion: emptyCompanionGrowth(),
    individualClearedAt: clearedAt,
  };
}

/**
 * 为重新孵化建立新个体回忆账：只保留匿名周统计与源事件去重，旧个体计数和同行成长归零。
 * 保留 seenEvents 可防止操作前排干中的旧事件在新个体上重复结算；codingSessions 属于个体里程碑，不能继承。
 *
 * @param previous 旧个体的完整回忆账
 * @param bornAt 新个体真实孵化时间(ms epoch)
 * @param initializedAt 新账初始化时间(ms epoch)
 * @returns 只有新孵化回忆、空同行成长且保留匿名周账的新 journal
 */
export function createRehatchMemoryJournal(
  previous: MemoryJournal,
  bornAt: number,
  initializedAt: number,
): MemoryJournal {
  const fresh = createMemoryJournal(bornAt, initializedAt);
  return {
    ...fresh,
    seenEvents: [...previous.seenEvents],
    weeks: previous.weeks.map((week) => ({
      ...week,
      codingDays: [...week.codingDays],
      evolutions: [...week.evolutions],
    })),
  };
}

/** 创建指定本地周的空计数桶。 */
function emptyWeek(weekStart: string): WeeklyMemoryBucket {
  return {
    weekStart, codingDays: [], codeLines: 0, buildTestOk: 0, commandFail: 0,
    focusCompleted: 0, levelUps: 0, evolutions: [],
  };
}

/** 生成只含匿名事件事实的稳定去重键；同一源事件重放得到同一键。 */
function sourceEventKey(event: SharedMemoryEvent, occurredAt: number): string {
  switch (event.type) {
    case 'code_written': return `code_written:${occurredAt}:${event.lines}`;
    case 'command_result': return `command_result:${occurredAt}:${event.ok}:${event.kind ?? ''}`;
    case 'session_end': return `session_end:${occurredAt}:${event.durationMin}`;
    case 'focus_completed': return `focus_completed:${occurredAt}:${event.minutes}`;
    case 'chat': return `chat:${occurredAt}`;
    default: return `${event.type}:${occurredAt}`;
  }
}

/**
 * 查询源事件是否已进入 journal 去重表，供激活证据区分新事实与文件重放。
 * @param journal 当前持久化回忆账
 * @param event 待判断的源事件
 * @param occurredAt 源事件时间(ms epoch)
 * @returns true=完全相同的匿名源事件已经结算过，不得冒充新激活反馈
 */
export function hasSeenMemoryEvent(
  journal: MemoryJournal,
  event: SharedMemoryEvent,
  occurredAt: number,
): boolean {
  return journal.seenEvents.includes(sourceEventKey(event, occurredAt));
}

/**
 * 将一个已被状态机接受的真实事件并入回忆与周账。
 * NOTE: XP 的一分钟防刷只限制状态机收益，不得吞掉不同源事件的真实周账；
 * seenEvents 按源时间 + 事件数值去重，兜住完全重放和 session_start 豁免去重造成的重复计数。
 * @param journal 当前持久化 journal
 * @param input 源事件、源时间及状态机前后快照
 * @param config 回忆档位数值契约
 * @returns 新 journal；无有效变化时返回原引用
 */
export function noteMemoryEvent(
  journal: MemoryJournal,
  input: NoteMemoryEventInput,
  config: PetConfig = DEFAULT_CONFIG,
): MemoryJournal {
  const { event, occurredAt, before, after } = input;
  if (!Number.isFinite(occurredAt) || occurredAt < 0) return journal;
  if (event.type === 'code_written' && event.lines <= 0) return journal;

  if (event.type === 'focus_completed') {
    if (!Number.isFinite(event.minutes) || event.minutes <= 0) return journal;
  } else {
    if (!CODING_TYPES.includes(event.type as CodingEventType)) return journal;
  }

  const key = sourceEventKey(event, occurredAt);
  if (journal.seenEvents.includes(key)) return journal;
  // 清空军规只约束当前个体的展示回忆、会话档位与同行成长；匿名周账和源事件去重独立累计。
  const individualEvent = journal.individualClearedAt === null || occurredAt >= journal.individualClearedAt;

  const weekStart = memoryWeekStart(occurredAt);
  const oldWeek = journal.weeks.find((w) => w.weekStart === weekStart) ?? emptyWeek(weekStart);
  const week: WeeklyMemoryBucket = {
    ...oldWeek,
    codingDays: [...oldWeek.codingDays],
    evolutions: [...oldWeek.evolutions],
  };
  const next: MemoryJournal = {
    ...journal,
    memories: [...journal.memories],
    seenEvents: [...journal.seenEvents, key],
    weeks: [...journal.weeks.filter((w) => w.weekStart !== weekStart), week],
  };

  const addMemory = (memory: SharedMemory): void => {
    if (!individualEvent) return;
    if (!next.memories.some((m) => m.id === memory.id)) next.memories.push(memory);
  };

  if (event.type === 'focus_completed') {
    week.focusCompleted += 1;
    addMemory(makeMemory('first-focus', 'first_focus', occurredAt, { minutes: event.minutes }));
  } else {
    const day = memoryLocalDay(occurredAt);
    if (!week.codingDays.includes(day)) week.codingDays.push(day);
    if (event.type === 'code_written') {
      week.codeLines += event.lines;
      addMemory(makeMemory('first-code', 'first_code', occurredAt, { lines: event.lines }));
    }
    if (event.type === 'command_result') {
      if (event.ok && event.kind === 'build_test') {
        week.buildTestOk += 1;
        addMemory(makeMemory('first-build-test', 'first_build_test', occurredAt, {}));
      }
      if (!event.ok) week.commandFail += 1;
    }
    if (event.type === 'session_start' && individualEvent) {
      const previousSessions = next.codingSessions;
      next.codingSessions += 1;
      for (const threshold of config.memorySessionMilestones) {
        if (previousSessions < threshold && next.codingSessions >= threshold) {
          addMemory(makeMemory(`sessions:${threshold}`, 'coding_sessions', occurredAt, { sessions: threshold }));
        }
      }
    }
  }

  const levelUps = Math.max(0, after.level - before.level);
  week.levelUps += levelUps;
  if (before.stage !== after.stage) {
    week.evolutions.push(after.stage);
    addMemory(makeMemory(`evolution:${after.stage}`, 'evolution', occurredAt, {
      from: before.stage, to: after.stage, level: after.level,
    }));
  }
  const companion = individualEvent
    ? noteCompanionGrowth(journal.companion, event, occurredAt, memoryLocalDay(occurredAt), config)
    : journal.companion;
  return companion === journal.companion ? next : { ...next, companion };
}

/**
 * 检查功能启用后真实到达的相伴档位；存量宠物已经跨过的档位不回填。
 * @param journal 当前 journal
 * @param bornAt 真实孵化时间(ms epoch)
 * @param now 检测时刻(ms epoch)
 * @param config 相伴天数阈值
 * @returns 新 journal；没有新档位时返回原引用
 */
export function refreshCompanionMemories(
  journal: MemoryJournal,
  bornAt: number,
  now: number,
  config: PetConfig = DEFAULT_CONFIG,
): MemoryJournal {
  // 清空后不再按旧 bornAt 重建相伴里程碑；新个体重新孵化时军规会随新账复位。
  if (journal.individualClearedAt !== null && bornAt <= journal.individualClearedAt) return journal;
  const additions: SharedMemory[] = [];
  for (const days of [...config.memoryCompanionDays].sort((a, b) => a - b)) {
    if (!Number.isFinite(days) || days <= 0) continue;
    const occurredAt = bornAt + days * 24 * 60 * 60 * 1000;
    if (occurredAt <= journal.initializedAt || occurredAt > now) continue;
    const id = `companion:${days}`;
    if (!journal.memories.some((m) => m.id === id) && !additions.some((m) => m.id === id)) {
      additions.push(makeMemory(id, 'companion', occurredAt, { days }));
    }
  }
  return additions.length === 0 ? journal : { ...journal, memories: [...journal.memories, ...additions] };
}

/**
 * 按源发生时间倒序返回独立条目副本，同毫秒用 id 保证稳定顺序。
 * @param journal 当前共同回忆与周账
 * @returns 全部真实回忆的倒序副本
 */
export function listSharedMemories(journal: MemoryJournal): SharedMemory[] {
  return journal.memories
    .map((memory) => ({ ...memory }))
    .sort((a, b) => b.occurredAt - a.occurredAt || a.id.localeCompare(b.id));
}

/**
 * 取最近若干条真实回忆。
 * @param journal 当前 journal
 * @param limit 最大条数，缺省使用 DEFAULT_CONFIG.memoryRecentLimit
 * @returns 倒序回忆副本，不足时返回全部
 */
export function recentSharedMemories(
  journal: MemoryJournal,
  limit: number = DEFAULT_CONFIG.memoryRecentLimit,
): SharedMemory[] {
  return listSharedMemories(journal).slice(0, Math.max(0, Math.trunc(limit)));
}

/**
 * 从持久化周账读取指定时刻所在周；绝不读取或回放 events 队列。
 * @param journal 当前 journal
 * @param now 查询时刻(ms epoch)
 * @returns 扁平统计与本周最新代表性回忆，无周账时返回全零统计
 */
export function getWeeklySummary(journal: MemoryJournal, now: number): WeeklySummary {
  const weekStart = memoryWeekStart(now);
  const week = journal.weeks.find((w) => w.weekStart === weekStart) ?? emptyWeek(weekStart);
  const representative = listSharedMemories(journal).find((m) => memoryWeekStart(m.occurredAt) === weekStart) ?? null;
  return {
    stats: {
      weekStart,
      activeDays: week.codingDays.length,
      codeLines: week.codeLines,
      buildTestOk: week.buildTestOk,
      commandFail: week.commandFail,
      focusCompleted: week.focusCompleted,
      levelUps: week.levelUps,
      evolutions: [...week.evolutions],
    },
    representative,
  };
}

/**
 * 保守识别共同回忆聊天直通；只有明确总结意图才拦截，技术问题继续交给大脑。
 * @param text 用户原始聊天文本
 * @returns recent=最近回忆，week=本周小结，null=不拦截
 */
export function matchMemoryQuestion(text: string): 'recent' | 'week' | null {
  const t = text.trim();
  if (/周报/u.test(t) || /(?:这周|本周|这一周).*(?:怎么样|如何|干了啥|干了什么|做了什么|总结|小结|战况|经历)/u.test(t)) {
    return 'week';
  }
  if (/共同回忆/u.test(t) || /(?:最近|近期).*(?:一起|共同|经历|里程碑)/u.test(t) || /(?:我们|一起).*(?:回忆|共同经历)/u.test(t)) {
    return 'recent';
  }
  return null;
}

/** 严格校验并重建一条回忆，禁止未知字段进入存档。 */
function normalizeMemory(value: unknown): SharedMemory {
  if (!isRecord(value)) throw new Error('Invalid memory journal: invalid memory.');
  assertFields(value, MEMORY_FIELDS);
  const kind = stringValue(value.kind) as SharedMemoryKind;
  if (!MEMORY_KINDS.includes(kind)) throw new Error('Invalid memory journal: invalid kind.');
  return {
    id: stringValue(value.id),
    kind,
    occurredAt: finiteNumber(value.occurredAt),
    title: stringValue(value.title),
    fact: stringValue(value.fact),
    comment: stringValue(value.comment),
  };
}

/** 严格校验并重建一周计数；日期和形态均使用白名单。 */
function normalizeWeek(value: unknown): WeeklyMemoryBucket {
  if (!isRecord(value)) throw new Error('Invalid memory journal: invalid week.');
  assertFields(value, WEEK_FIELDS);
  if (!Array.isArray(value.evolutions)) throw new Error('Invalid memory journal: invalid evolutions.');
  const evolutions = value.evolutions.map((stage) => {
    if (!STAGES.includes(stage as EvolutionStage)) throw new Error('Invalid memory journal: invalid stage.');
    return stage as EvolutionStage;
  });
  return {
    weekStart: stringValue(value.weekStart),
    codingDays: stringArray(value.codingDays),
    codeLines: finiteNumber(value.codeLines, true),
    buildTestOk: finiteNumber(value.buildTestOk, true),
    commandFail: finiteNumber(value.commandFail, true),
    focusCompleted: finiteNumber(value.focusCompleted, true),
    levelUps: finiteNumber(value.levelUps, true),
    evolutions,
  };
}

/**
 * 校验并深拷贝 journal；备份与本地存储共用同一入口，避免两套数据契约。
 * @param value 不可信 JSON 数据
 * @returns 字段白名单内的新对象
 * @throws Error 缺字段、未知字段、非法数值或重复回忆 id 时抛出，不回显输入内容
 */
export function normalizeMemoryJournal(value: unknown): MemoryJournal {
  if (!isRecord(value)) throw new Error('Invalid memory journal: invalid root.');
  if (value.version !== 1 && value.version !== 2 && value.version !== MEMORY_JOURNAL_VERSION) {
    throw new Error('Invalid memory journal: unsupported version.');
  }
  const legacy = value.version === 1;
  const beforeClearMarker = legacy || value.version === 2;
  assertFields(value, legacy ? LEGACY_JOURNAL_FIELDS : beforeClearMarker ? V2_JOURNAL_FIELDS : JOURNAL_FIELDS);
  if (!Array.isArray(value.memories) || !Array.isArray(value.weeks)) {
    throw new Error('Invalid memory journal: invalid lists.');
  }
  const memories = value.memories.map(normalizeMemory);
  if (new Set(memories.map((m) => m.id)).size !== memories.length) {
    throw new Error('Invalid memory journal: duplicate memory id.');
  }
  const weeks = value.weeks.map(normalizeWeek);
  if (new Set(weeks.map((w) => w.weekStart)).size !== weeks.length) {
    throw new Error('Invalid memory journal: duplicate week.');
  }
  let companion: CompanionGrowth;
  try {
    companion = legacy ? emptyCompanionGrowth() : normalizeCompanionGrowth(value.companion);
  } catch {
    throw new Error('Invalid memory journal: invalid companion growth.');
  }
  return {
    version: MEMORY_JOURNAL_VERSION,
    initializedAt: finiteNumber(value.initializedAt),
    memories,
    codingSessions: finiteNumber(value.codingSessions, true),
    seenEvents: stringArray(value.seenEvents),
    weeks,
    companion,
    individualClearedAt: beforeClearMarker
      ? null
      : value.individualClearedAt === null
        ? null
        : finiteNumber(value.individualClearedAt),
  };
}

/**
 * 解析 memories.json 全文。
 * @param text 单个 JSON 文本
 * @returns 通过统一校验的新 journal
 * @throws Error 坏 JSON 或结构非法时抛出；调用方负责保留损坏文件并不阻断启动
 */
export function parseMemoryJournal(text: string): MemoryJournal {
  try {
    return normalizeMemoryJournal(JSON.parse(text) as unknown);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Invalid memory journal:')) throw error;
    throw new Error('Invalid memory journal: malformed JSON.');
  }
}

/**
 * 序列化桌面单写者 journal。
 * @param journal 待持久化数据
 * @returns 两空格缩进 JSON
 * @throws Error 调用方绕类型传入非法数据时抛出
 */
export function serializeMemoryJournal(journal: MemoryJournal): string {
  return JSON.stringify(normalizeMemoryJournal(journal), null, 2);
}
