/**
 * 活跃会话计数纯函数(F2 真·系统感知):窗口内活动时间戳 → 活跃数。
 * 插件(node fs)与桌面(tauri fs)各自从 sessions 目录取时间戳,计数口径共用本函数,两处不许漂移。
 * @author ZHANGYU1507
 * @date 2026-09-30
 */

/**
 * @param stamps   各会话最后活动时间(lastActiveAt,旧格式回落 startedAt)ms epoch
 * @param now      判定时刻
 * @param windowMs 活跃窗口(DEFAULT_CONFIG.activeSessionWindowMs);窗口内(含恰好压线)算活跃,
 *                 未来时间戳(时钟漂移)也算活跃
 * @returns 活跃会话数
 */
export function countActive(stamps: number[], now: number, windowMs: number): number {
  return stamps.filter((t) => now - t <= windowMs).length;
}
