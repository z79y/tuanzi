/**
 * 气泡生命周期裁决(纯逻辑):普通气泡由播放完成驱动隐藏,确认气泡归 60s 闸;
 * 所有迟到事件必须先过 ts 身份校验,绝不允许先产生清理副作用。
 * @author ZHANGYU1507
 * @date 2026-10-19
 */

/** 主窗当前上屏的气泡身份 */
export interface ActiveBubble {
  ts: number;
  kind: 'normal' | 'confirm';
}

/**
 * 播放完成是否应隐藏气泡。
 * @param active   当前上屏气泡
 * @param eventTs  完成事件携带的 ts
 * @returns 仅当前普通气泡完成时 true
 */
export function bubblePlaybackHides(active: ActiveBubble | null, eventTs: number): boolean {
  return active?.kind === 'normal' && active.ts === eventTs;
}

/**
 * 按钮事件是否属于当前待确认命令。
 * @param active          当前上屏气泡
 * @param pendingBubbleTs pendingShell 中登记的确认气泡 ts
 * @param eventTs         按钮事件携带的 ts
 * @returns 三者一致且当前为确认气泡时 true
 */
export function bubbleActionMatches(
  active: ActiveBubble | null,
  pendingBubbleTs: number | undefined,
  eventTs: number,
): boolean {
  return active?.kind === 'confirm' && pendingBubbleTs === eventTs && active.ts === eventTs;
}

/**
 * 隐藏/作废超时是否属于当前确认气泡。
 * @param active    当前上屏气泡
 * @param timeoutTs 定时器创建时捕获的 ts
 * @returns 当前确认气泡同 ts 时 true
 */
export function bubbleTimeoutMatches(active: ActiveBubble | null, timeoutTs: number): boolean {
  return active?.kind === 'confirm' && active.ts === timeoutTs;
}
