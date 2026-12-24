/**
 * PetBrain 人格化对话抽象(spec §5):三实现可切换,失败自动降级 TemplateBrain
 * 借壳(CLIBrain)只在 CLI 会话内成立;桌面自由聊天走 IndependentBrain
 * @author ZHANGYU1507
 * @date 2026-09-19
 */
import { PetState, PetConfig, DEFAULT_CONFIG, Reaction } from './types';
import { ToolResult } from './agent';

/** 什么触发了团子开口 */
export type SpeechTrigger =
  | { kind: 'reaction'; reaction: Reaction } // 事件反应(气泡台词)
  | { kind: 'greeting' }                      // 会话/应用开场
  | { kind: 'chat'; text: string };           // 用户主动对它说话

/** 记录种类:chat = 聊天窗一问一答(喂 LLM 记忆);bubble = 团子气泡台词(只进记录窗,不喂记忆) */
export type ChatKind = 'chat' | 'bubble';

/** 一条聊天记忆(用户一句或团子一句);一轮 = user + pet 各一条 */
export interface ChatTurn {
  role: 'user' | 'pet';
  text: string;
  ts: number; // ms epoch
  /** 缺省视为 'chat'(M3 初版 chat-log.jsonl 无此字段,旧行全部兼容成 chat) */
  kind?: ChatKind;
}

/** 聊天记忆滚动上限(轮);桌面主窗的内存缓冲与 chat-log.jsonl 读回共用此值,两处不许漂移 */
export const CHAT_HISTORY_ROUNDS = 10;

/** 团子真实可知的实事(F2 感知通道):有数据才注入,注入即可照实说(不是幻觉) */
export interface EnvFacts {
  /** 活跃 Claude 终端数(sessions 档在 activeSessionWindowMs 窗口内有活动) */
  activeSessions?: number;
}

/** 团子说话时的上下文(state 必须先经 settle 结算) */
export interface SpeechContext {
  state: PetState;
  trigger: SpeechTrigger;
  now: number; // ms epoch,注入保证可测
  /**
   * 最近若干轮聊天记忆(时间升序,最多 CHAT_HISTORY_ROUNDS 轮)。
   * 仅桌面聊天窗喂入(M3 起);模板大脑无视;两个 LLM 大脑各自按原生格式拼接——
   * IndependentBrain 走 messages 结构化历史,ClaudeCodeBrain 走 formatHistorySuffix 文本后缀。
   * 插件侧(CLI 会话注入)无状态调用,不传此字段。
   */
  history?: ChatTurn[];
  /** 环境实事(F2):桌面聊天窗与插件 SessionStart 注入;无数据时省略,prompt 一字不变 */
  env?: EnvFacts;
  /**
   * REQ-005 agent 能力声明:true = 允许第 1 轮输出 RUN 跑腿请求(仅桌面聊天窗 LLM 大脑开启;
   * 模板脑/借壳/插件路径不设,prompt 一字不变)
   */
  agentCapable?: boolean;
  /** REQ-005 agent 第 2 轮:第 1 轮请求的命令已跑完(或被拒),事实在此——据此直接回答,不再请求 */
  toolResult?: ToolResult;
}

/**
 * 团子的大脑。react 返回一句台词;借壳大脑的「台词」是给宿主模型的
 * 注入提示词,不直接展示给用户。实现方失败由 withFallback 降级,不得外抛。
 */
export interface PetBrain {
  readonly id: 'template' | 'cli' | 'independent' | 'claude-code';
  react(context: SpeechContext): Promise<string>;
}

/** 状态分档:台词/调性锚点(最差维度决定,三档) */
export type ConditionTier = 'great' | 'ok' | 'bad';

/**
 * @param s 已结算的宠物状态
 * @returns 最差维度 ≥conditionGreatThreshold 为 great;<conditionBadThreshold 为 bad
 */
export function conditionOf(
  s: PetState,
  config: PetConfig = DEFAULT_CONFIG,
): ConditionTier {
  const worst = Math.min(s.health, s.mood, s.satiety);
  if (worst >= config.conditionGreatThreshold) return 'great';
  if (worst >= config.conditionBadThreshold) return 'ok';
  return 'bad';
}

/** 失败自动降级(spec §6):primary 抛错即落 fallback(超时由各实现自行 abort 后 reject 体现),不向外抛 */
export function withFallback(primary: PetBrain, fallback: PetBrain): PetBrain {
  return {
    id: primary.id,
    async react(ctx) {
      try {
        return await primary.react(ctx);
      } catch {
        return fallback.react(ctx);
      }
    },
  };
}
