/**
 * 团子核心类型与数值配置——全项目的「数值契约」唯一来源
 * @author ZHANGYU1507
 * @date 2026-09-18
 */

/** 进化阶段:水滴 → 团子 → 巨兽 */
export type EvolutionStage = 'droplet' | 'dango' | 'beast';

/** 巨兽进化等级门槛；同行身份复用现有进化事实，不另造第四阶段。 */
export const BEAST_MIN_LEVEL = 15;

/** 语义化反应指令:皮肤把指令翻译成动画,状态机不认识任何形象 */
export type Reaction =
  | 'greet' | 'happy' | 'sad' | 'eat' | 'sleep'
  | 'sick' | 'levelup' | 'evolve' | 'leave' | 'revive' | 'commemorate';

/** 编码事件类型(hook 传感器喂入;feed/pet_click/revive 是本地互动事件) */
export type CodingEventType =
  | 'session_start' | 'code_written' | 'command_result' | 'turn_end' | 'session_end';

/** 去重键:命令失败与成功分通道,避免成功/失败在一分钟内互相吞反应。 */
export type EventDedupKey = CodingEventType | 'command_result_failed';

/** 同类编码事件的去重窗口(spec §4.2:同类事件一分钟内只算一次) */
export const EVENT_DEDUP_WINDOW_MS = 60_000;

/** 宠物状态(state.json 的 schema,变更必须同步 spec §4.5) */
export interface PetState {
  name: string;
  stage: EvolutionStage;
  level: number;
  xp: number;
  /** 饱食度 0-100,每小时 -1 */
  satiety: number;
  /** 心情 0-100,每小时 -1 */
  mood: number;
  /** 健康 0-100,归零出走 */
  health: number;
  gone: boolean;
  leaveCount: number;
  bornAt: number;        // ms epoch
  lastSettledAt: number; // ms epoch,惰性结算锚点
  lastFedDay: string;    // UTC 日 YYYY-MM-DD,配合 fedCountToday 限次
  fedCountToday: number;
  lastPetAt: number;     // ms epoch,抚摸冷却锚点;0 表示从未被摸
  lastChatAt: number;    // ms epoch,聊天冷却锚点;0 表示从未聊天
  /** 上次领到「早安 XP」的 UTC 日;'' 表示从未(session_start 防刷+每日首奖锚点) */
  lastSessionDay: string;
  /** 各去重键上次接受时间 ms;command_result_failed 与成功分开,其余同类事件 60s 去重 */
  eventDedup: Partial<Record<EventDedupKey, number>>;
}

/** 全部可调数值(spec §4);改平衡只动这里 */
export interface PetConfig {
  satietyDecayPerHour: number;
  moodDecayPerHour: number;
  healthDecayPerHour: number;
  healthRegenPerHour: number;
  feedSatiety: number;
  feedDailyLimit: number;
  petMood: number;
  petCooldownMs: number;
  /** 旋转动作吐槽冷却 ms;只节流台词,不阻止动作(REQ-009 2026-11-25 降噪裁决) */
  spinSpeechCooldownMs: number;
  /** 聊天一次涨的心情(spec §4.1) */
  chatMood: number;
  /** 聊天冷却 ms(spec §4.1:每小时限 1 次) */
  chatCooldownMs: number;
  /** 健康低于此值冻结 XP */
  sickThreshold: number;
  reviveValue: number;
  /** 升级所需 XP = max(level,1) × 此系数 */
  xpPerLevelFactor: number;
  /** 状态分档:最差维度 ≥ 此值算「很好」(台词/调性用) */
  conditionGreatThreshold: number;
  /** 状态分档:最差维度 < 此值算「很差」 */
  conditionBadThreshold: number;
  /** 心情 ≥ 此值算「开心」(表情/状态栏笑脸的统一阈值,M1 终审 Minor#5 对齐) */
  moodHappyThreshold: number;
  /** ClaudeCodeBrain 超时(ms):spawn claude -p 后超过即 kill 降级(数值红线归此,见 coordinator 裁决) */
  claudeCodeTimeoutMs: number;
  /** session_start 每日首奖 XP(spec §4.2) */
  xpSessionStartDaily: number;
  /** code_written:每写 N 行 +1 XP(spec §4.2) */
  xpCodeLinesPer: number;
  /** code_written:单次 XP 上限(spec §4.2) */
  xpCodeMaxPerEvent: number;
  /** command_result 构建/测试类成功 XP(spec §4.2) */
  xpBuildTest: number;
  /** turn_end XP(spec §4.2) */
  xpTurnEnd: number;
  /** session_end 连续工作奖 XP(spec §4.2「听话奖」) */
  xpSessionEndLong: number;
  /** 连续工作多少分钟算「长会话」(spec §4.2) */
  sessionEndLongMin: number;
  /** 有效编码增加的心情;新增行数足够获得 XP 才算有效(spec §4.1) */
  codeMood: number;
  /** 构建/测试成功增加的心情(spec §4.1) */
  buildTestMood: number;
  /** command_result 失败扣的心情(spec §4.1) */
  commandFailMoodCost: number;
  /** 饱食下行穿越此值播报「有点饿」(REQ-001 R5;上行静默,穿越只报一次) */
  satietyWarnThreshold: number;
  /** 饱食下行穿越此值播报「救命」(REQ-001 R5 告警档,豁免说话预算) */
  satietySosThreshold: number;
  /** 非告警自动台词全局预算 ms(REQ-001 R4:每 10 分钟最多一句;告警/里程碑/用户主动豁免) */
  autoSpeechBudgetMs: number;
  /** 活跃会话判定窗口 ms(F2:sessions 档在此窗口内有活动算「活跃终端」) */
  activeSessionWindowMs: number;
  /** 闲置自动退出阈值 ms:无活跃终端与无真实互动必须分别连续满此时长 */
  autoExitIdleMs: number;
  /** 久坐提醒一档 ms(F1:无交互超过此值打哈欠,只演不说) */
  boredYawnMs: number;
  /** 久坐提醒二档 ms(F1:无交互超过此值喊话「陪我起来走走」) */
  boredNudgeMs: number;
  /** 定时备忘提前进入 Claude 状态栏的窗口 ms(F5;到期未播报则继续显示) */
  memoReminderLeadMs: number;
  /** 普通气泡每页停留 ms(用户 2026-10-19 裁决:2s → 5s;确认气泡由 shellConfirmMs 覆盖) */
  bubbleHoldMs: number;
  /** shell 命令条条确认的窗口 ms(确认过期作废;豁免模式不用。REQ-006:确认气泡带按钮,停留时长与闸同寿命) */
  shellConfirmMs: number;
  /** 「最近一起做了什么」最多返回的回忆条数(REQ-014) */
  memoryRecentLimit: number;
  /** 相伴里程碑天数;只在功能启用后真实到达的档位生成,不为存量宠物回填(REQ-014) */
  memoryCompanionDays: readonly number[];
  /** 累计编码会话里程碑档位(次);按功能启用后的真实 session_start 累计(REQ-014) */
  memorySessionMilestones: readonly number[];
  /** 同行光环所需有效编码日数；不同本地日期累计，不要求连续(REQ-015) */
  companionCodingDays: number;
  /** 绿测印记所需可识别构建/测试成功次数(REQ-015) */
  companionBuildTestSuccesses: number;
  /** 纪念动作所需完整专注次数(REQ-015) */
  companionFocusCompletions: number;
}

export const DEFAULT_CONFIG: PetConfig = {
  satietyDecayPerHour: 1,
  moodDecayPerHour: 1,
  healthDecayPerHour: 2,
  healthRegenPerHour: 2,
  feedSatiety: 30,
  feedDailyLimit: 3,
  petMood: 3,
  petCooldownMs: 60_000,
  spinSpeechCooldownMs: 60_000,
  chatMood: 10,
  chatCooldownMs: 3_600_000,
  sickThreshold: 50,
  reviveValue: 50,
  xpPerLevelFactor: 20,
  conditionGreatThreshold: 70,
  conditionBadThreshold: 30,
  moodHappyThreshold: 60,
  claudeCodeTimeoutMs: 30_000,
  xpSessionStartDaily: 5,
  xpCodeLinesPer: 10,
  xpCodeMaxPerEvent: 5,
  xpBuildTest: 3,
  xpTurnEnd: 1,
  xpSessionEndLong: 10,
  sessionEndLongMin: 120,
  codeMood: 1,
  buildTestMood: 3,
  commandFailMoodCost: 2,
  satietyWarnThreshold: 60,
  satietySosThreshold: 10,
  autoSpeechBudgetMs: 600_000,
  activeSessionWindowMs: 1_800_000,
  autoExitIdleMs: 3_600_000,
  boredYawnMs: 2_700_000,
  boredNudgeMs: 5_400_000,
  memoReminderLeadMs: 300_000,
  bubbleHoldMs: 5_000,
  shellConfirmMs: 60_000,
  memoryRecentLimit: 3,
  memoryCompanionDays: [7, 30],
  memorySessionMilestones: [10, 30, 100],
  companionCodingDays: 3,
  companionBuildTestSuccesses: 3,
  companionFocusCompletions: 1,
};

/**
 * @param now ms epoch
 * @returns UTC 日字符串 YYYY-MM-DD(不用本地时区,保证测试确定性)
 */
export function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** 把属性值钳制在 [0, 100] */
export function clamp100(v: number): number {
  return Math.min(100, Math.max(0, v));
}

/**
 * 孵化一只新宠物
 * @param name 宠物名
 * @param now  当前时间 ms epoch
 */
export function newPet(name: string, now: number): PetState {
  return {
    name, stage: 'droplet', level: 0, xp: 0,
    satiety: 100, mood: 100, health: 100,
    gone: false, leaveCount: 0,
    bornAt: now, lastSettledAt: now, lastFedDay: utcDay(now),
    fedCountToday: 0, lastPetAt: 0, lastChatAt: 0,
    lastSessionDay: '', eventDedup: {},
  };
}

/**
 * 给可能缺新字段的旧 state(M1 格式)补齐默认值。
 * NOTE: 读取路径在落地新字段前必须过它,保证 M1 的 state.json 无迁移成本。
 * 默认值先放进 Partial 再展开:s 已是全字段类型,字面量默认值写在展开前会触发 TS2783。
 */
export function withDefaults(s: PetState): PetState {
  const base: Partial<PetState> = { lastSessionDay: '', eventDedup: {}, lastChatAt: 0 };
  return { ...base, ...s };
}

/** JSON 对象形状;数组、null 与原始值均不能冒充状态或去重表。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** XP 与 epoch 毫秒等字段的共用约束：有限且非负，拒绝 NaN / Infinity。 */
function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** 等级与次数等计数字段必须使用非负安全整数，避免精度丢失。 */
function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** 饱食、心情与健康只接受 0–100 的有限数。 */
function isConditionValue(value: unknown): value is number {
  return isFiniteNonNegative(value) && value <= 100;
}

const EVOLUTION_STAGES: readonly EvolutionStage[] = ['droplet', 'dango', 'beast'];
const EVENT_DEDUP_KEYS: readonly EventDedupKey[] = [
  'session_start', 'code_written', 'command_result', 'command_result_failed', 'turn_end', 'session_end',
];

/** 去重表只接受状态机真实读写的键，时间戳与其他 epoch 字段共用有限非负约束。 */
function isEventDedup(value: unknown): value is PetState['eventDedup'] {
  if (!isRecord(value)) return false;
  return Object.entries(value).every(([key, timestamp]) => (
    (EVENT_DEDUP_KEYS as readonly string[]).includes(key) && isFiniteNonNegative(timestamp)
  ));
}

/**
 * 运行时校验:损坏的 state.json 不允许进入状态机。
 * M1 仅可缺省 lastSessionDay、lastChatAt、eventDedup，读取后仍须由 withDefaults 补齐。
 *
 * @param v 待校验的未知输入
 * @returns true 表示完整当前状态或可由 withDefaults 补齐的合法 M1 状态
 */
export function isPetState(v: unknown): v is PetState {
  if (!isRecord(v)) return false;
  const s = v;
  const hasOwn = (key: string): boolean => Object.prototype.hasOwnProperty.call(s, key);
  return (
    typeof s.name === 'string' &&
    typeof s.stage === 'string' && (EVOLUTION_STAGES as readonly string[]).includes(s.stage) &&
    isNonNegativeSafeInteger(s.level) &&
    isFiniteNonNegative(s.xp) &&
    isConditionValue(s.satiety) &&
    isConditionValue(s.mood) &&
    isConditionValue(s.health) &&
    typeof s.gone === 'boolean' &&
    isNonNegativeSafeInteger(s.leaveCount) &&
    isFiniteNonNegative(s.bornAt) &&
    isFiniteNonNegative(s.lastSettledAt) &&
    typeof s.lastFedDay === 'string' &&
    isNonNegativeSafeInteger(s.fedCountToday) &&
    isFiniteNonNegative(s.lastPetAt) &&
    (!hasOwn('lastChatAt') || isFiniteNonNegative(s.lastChatAt)) &&
    (!hasOwn('lastSessionDay') || typeof s.lastSessionDay === 'string') &&
    (!hasOwn('eventDedup') || isEventDedup(s.eventDedup))
  );
}

/** chat 事件文本上限(保证 events.jsonl 单行 <4KB 的 POSIX append 原子性) */
export const CHAT_TEXT_MAX = 500;

/** 全部语义反应指令(遍历/自检用;新增 Reaction 必须同步这里) */
export const REACTIONS: readonly Reaction[] = [
  'greet', 'happy', 'sad', 'eat', 'sleep',
  'sick', 'levelup', 'evolve', 'leave', 'revive', 'commemorate',
];
