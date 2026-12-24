/**
 * 团子闲置自动退出判定(纯逻辑):无活跃终端与无真实互动必须分别连续满阈值。
 * 时间锚只存内存,不写 state.json;会话读取失败按「未知」处理并清零连续无会话计时。
 * @author ZHANGYU1507
 * @date 2026-11-16
 */

/** 自动退出的三个独立时间锚,均为 ms epoch。 */
export interface AutoExitTracker {
  /** 本次桌面进程启动时刻;保证新启动总有完整宽限期 */
  processStartedAt: number;
  /** 最近一次真实用户互动;编码事件、动画和定时器不得更新 */
  lastPetInteractionAt: number;
  /** 本轮连续零活跃终端的起点;有会话或读取失败时归 null */
  noActiveSessionsSince: number | null;
}

/** 单次自动退出判定输入。 */
export interface AutoExitEvaluation {
  /** 判定时刻 ms epoch */
  now: number;
  /** 双条件各自的连续闲置阈值 ms */
  idleMs: number;
  /** 设置开关;false 时永不退出 */
  enabled: boolean;
  /** 30 分钟窗口内的活跃终端数;null = 读取失败/未知 */
  activeSessionCount: number | null;
  /** 专注、思考、待确认 shell、捏压等任一进行中操作 */
  busy: boolean;
}

/** 判定结果:tracker 必须回填,保证连续计时跨分钟循环累积。 */
export interface AutoExitDecision {
  tracker: AutoExitTracker;
  shouldExit: boolean;
}

/**
 * 判断事件是否代表真实宠物互动;编码、会话和命令事件必须返回 false。
 * @param type 状态机事件类型
 * @returns 仅喂食、抚摸、复活、聊天为 true
 */
export function isPetInteractionEvent(type: string): boolean {
  return type === 'feed' || type === 'pet_click' || type === 'revive' || type === 'chat';
}

/**
 * 创建全新时间锚;启动和重新开启设置时共用,防止沿用旧计时立即退出。
 * @param now 当前时刻 ms epoch
 * @returns 以当前时刻为起点的 tracker
 */
export function createAutoExitTracker(now: number): AutoExitTracker {
  return {
    processStartedAt: now,
    lastPetInteractionAt: now,
    noActiveSessionsSince: null,
  };
}

/**
 * 记录真实用户互动;乱序离线事件不得把已有互动锚倒退。
 * @param tracker 当前时间锚
 * @param eventAt 互动发生时刻 ms epoch
 * @returns 更新后的 tracker(不改入参)
 */
export function markPetInteraction(
  tracker: AutoExitTracker,
  eventAt: number,
): AutoExitTracker {
  return {
    ...tracker,
    lastPetInteractionAt: Math.max(tracker.lastPetInteractionAt, eventAt),
  };
}

/**
 * 推进连续零会话计时并判断是否应退出。
 * NOTE: busy 只 veto 本次退出,不清零无会话计时;操作结束后若双条件仍满足可立即退出。
 * @param tracker 上一轮时间锚
 * @param evaluation 本轮开关、会话、busy 与时间输入
 * @returns 新时间锚及是否退出(不改入参)
 */
export function evaluateAutoExit(
  tracker: AutoExitTracker,
  evaluation: AutoExitEvaluation,
): AutoExitDecision {
  const { now, idleMs, enabled, activeSessionCount, busy } = evaluation;
  const next: AutoExitTracker = { ...tracker };
  if (!enabled || activeSessionCount !== 0) {
    next.noActiveSessionsSince = null;
  } else if (next.noActiveSessionsSince === null) {
    next.noActiveSessionsSince = now;
  }

  const shouldExit = enabled
    && !busy
    && activeSessionCount === 0
    && next.noActiveSessionsSince !== null
    && now - next.noActiveSessionsSince >= idleMs
    && now - next.lastPetInteractionAt >= idleMs
    && now - next.processStartedAt >= idleMs;
  return { tracker: next, shouldExit };
}
