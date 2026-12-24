/**
 * 事件反应的话柄分发 + 说话仲裁(REQ-001 裁决定稿:自动说话从「情绪陪伴流」改为「工作流通知」)。
 *
 * 仲裁规则(详见 docs/requirements/REQ-001 §3.1 说话矩阵):
 * - R7:chat 事件对 reaction 气泡通道禁言(话柄唯一归直调回话,双倍调用/双气泡互盖的老病)
 * - R0:编码事件仅白名单开口(sad 告警 / levelup·evolve 里程碑 / greet 打招呼),
 *      成功欢呼 happy 删除(闭嘴≠白干:动画照播、XP 由状态机照算)
 * - R1:greet 仅每日首个会话(firstToday 由调用方锚事件前状态判定,复用 lastSessionDay 日闸)
 * - R2:聊天窗可见或思考转圈中(chatBusy),自动台词降级 log-only——只进记录窗不上气泡
 * - R3:一事件一句话,多 reaction 候选按 SPEECH_PRIORITY 取最高,大脑只调一次
 * - R4:全局说话预算只约束 greet(budgetOk=false → log-only);告警/里程碑豁免
 * - R5:喂食喂到 100(satiety 钳顶)喊饱覆盖进食台词,模板直出不调大脑
 * 用户主动动作(feed/pet_click/revive)除害羞期外说话:动作上下文明确,不吃聊天免打扰与预算。
 *
 * NOTE(T3 reviewer 警告):brain.react 若同步 throw 会逃出 .catch——Promise.resolve().then 包一层。
 * @author ZHANGYU1507
 * @date 2026-09-30
 */
import { PetBrain, PetEvent, PetState, Reaction, SATIETY_FULL_LINE } from '@tuanzi/core';

/** 说话裁决三档:speak 上气泡 / log-only 只进记录窗 / mute 当没发生过 */
export type SpeechVerdict = 'speak' | 'log-only' | 'mute';

/** 仲裁闸门信号(由 main.ts 按现场状态组装;纯数据,本模块不碰窗口/锁) */
export interface SpeechGate {
  /** 聊天窗可见或思考转圈中(R2 免打扰):自动台词只进记录窗 */
  chatBusy: boolean;
  /** 害羞动作进行中：原本要说的台词只进记录窗，不上气泡 */
  shy: boolean;
  /** session_start 是否今日首个会话(R1 greet 日闸;其他事件忽略此字段) */
  firstToday: boolean;
  /** 全局说话预算是否有余量(R4:仅约束 greet) */
  budgetOk: boolean;
  /** 双击附带抚摸的临时禁言:保留状态、动画与事件结算,但不调大脑也不写台词记录 */
  muteSpeech?: boolean;
}

/** 用户主动动作事件:通常直接说话；害羞期例外，只进记录窗 */
const USER_ACTIVE_EVENTS: ReadonlySet<PetEvent['type']> = new Set(['feed', 'pet_click', 'revive']);

/** 编码事件说话白名单(R0):告警 sad / 里程碑 levelup·evolve / 打招呼 greet;成功欢呼 happy 已删 */
const AUTO_SPEAKING: ReadonlySet<Reaction> = new Set(['sad', 'levelup', 'evolve', 'greet', 'commemorate']);

/** 一事件一句(R3)优先级:里程碑 > 复活 > 告警 > 招呼 > 用户主动情绪(单 reaction 事件兜底序) */
const SPEECH_PRIORITY: readonly Reaction[] = [
  'commemorate', 'evolve', 'levelup', 'revive', 'sad', 'greet', 'eat', 'happy', 'sleep', 'sick', 'leave',
];

/**
 * 说话仲裁:一个事件的一个 reaction 该不该开口、以什么形式开口。
 * @param event    触发事件
 * @param reaction 该事件产出的某个 reaction
 * @param gate     现场闸门信号(免打扰/害羞/日闸/预算)
 * @returns 裁决:speak 上气泡 / log-only 只进记录窗 / mute 不出声
 */
export function speechVerdict(event: PetEvent, reaction: Reaction, gate: SpeechGate): SpeechVerdict {
  if (event.type === 'chat') return 'mute'; // R7
  if (gate.muteSpeech) return 'mute'; // 双击附带抚摸只结算/演动作,不生成任何台词
  if (USER_ACTIVE_EVENTS.has(event.type)) return gate.shy ? 'log-only' : 'speak'; // 害羞期不上屏
  if (!AUTO_SPEAKING.has(reaction)) return 'mute'; // R0 成功欢呼删除
  if (reaction === 'greet' && !gate.firstToday) return 'mute'; // R1 日闸:哑到当没发生过
  if (gate.chatBusy || gate.shy) return 'log-only'; // 免打扰/害羞:留记录不上气泡
  if (reaction === 'greet' && !gate.budgetOk) return 'log-only'; // R4 预算(唯一被约束的自动台词)
  return 'speak';
}

export interface ReactionDeps {
  brain: PetBrain;
  state: PetState;
  now: number;
  /** 仲裁闸门(main.ts 现场组装) */
  gate: SpeechGate;
  /** 每个 reaction 都回调(动画不因禁言/静音而省) */
  play: (reaction: Reaction) => void;
  /** 裁决 speak:台词上气泡(reaction 供调用方查主题/记预算) */
  show: (text: string, reaction: Reaction) => void;
  /** 裁决 log-only:台词只进记录窗(免打扰/预算压掉的台词不丢,可回溯) */
  logOnly: (text: string) => void;
  /** 真实里程碑等固定文案；命中后不再调用大脑，事实只来自 core 解锁记录。 */
  fixedLines?: Partial<Record<Reaction, string>>;
  /** brain 失败只上抛日志,不向外抛(保底线) */
  onError: (err: unknown) => void;
}

/**
 * reaction 序列分发:全部 play(演);说话候选经仲裁后取优先级最高者开口一句(R3)。
 * log-only 也照常调大脑——记录窗要词;mute 才完全不动。
 */
export function dispatchReactions(event: PetEvent, reactions: Reaction[], deps: ReactionDeps): void {
  for (const reaction of reactions) deps.play(reaction);
  const chosen = reactions
    .map((reaction) => ({ reaction, verdict: speechVerdict(event, reaction, deps.gate) }))
    // 类型谓词:滤掉 mute 后 TS 才知道剩下的 verdict 只剩 speak/log-only
    .filter((c): c is { reaction: Reaction; verdict: Exclude<SpeechVerdict, 'mute'> } => c.verdict !== 'mute')
    .sort((a, b) => SPEECH_PRIORITY.indexOf(a.reaction) - SPEECH_PRIORITY.indexOf(b.reaction))[0];
  if (!chosen) return;
  const fixedLine = deps.fixedLines?.[chosen.reaction];
  if (fixedLine !== undefined) {
    deliver(fixedLine, chosen.reaction, chosen.verdict, deps);
    return;
  }
  // R5:喂满 100 喊饱覆盖进食台词(一事件一句),模板直出零延迟零花费
  if (event.type === 'feed' && deps.state.satiety >= 100) {
    deliver(SATIETY_FULL_LINE, chosen.reaction, chosen.verdict, deps);
    return;
  }
  void Promise.resolve()
    .then(() => deps.brain.react({ state: deps.state, trigger: { kind: 'reaction', reaction: chosen.reaction }, now: deps.now }))
    .then((text) => deliver(text, chosen.reaction, chosen.verdict, deps))
    .catch(deps.onError);
}

/** 按裁决交付台词:speak 上气泡,log-only 只进记录窗 */
function deliver(
  text: string,
  reaction: Reaction,
  verdict: Exclude<SpeechVerdict, 'mute'>,
  deps: ReactionDeps,
): void {
  if (verdict === 'speak') deps.show(text, reaction);
  else deps.logOnly(text);
}
