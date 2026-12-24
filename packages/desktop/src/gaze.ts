/**
 * 眼球跟随(REQ-009):光标相对窗口中心的像素偏移 → 眼珠场景偏移(限幅纯函数)
 * @author ZHANGYU1507
 * @date 2026-10-27
 */

/** 眼珠最大偏移(场景单位;再大就瞪穿脸了) */
export const GAZE_MAX_OFFSET = 0.06;
/** 满偏所需的光标距离(逻辑像素;超出维持最大,不再放大) */
export const GAZE_RANGE_PX = 200;

/**
 * 光标偏移 → 眼珠偏移。
 * @param dxPx 光标相对窗口中心的横向偏移(逻辑 px,右为正)
 * @param dyPx 纵向偏移(逻辑 px,下为正——屏幕坐标系)
 * @returns 眼珠场景偏移(y 已翻转为场景坐标系:上为正);模长 ≤ GAZE_MAX_OFFSET
 */
export function gazeOffset(dxPx: number, dyPx: number): { x: number; y: number } {
  const len = Math.hypot(dxPx, dyPx);
  if (len < 1e-6) return { x: 0, y: 0 };
  const k = Math.min(1, len / GAZE_RANGE_PX);
  return {
    x: (dxPx / len) * GAZE_MAX_OFFSET * k,
    y: (-dyPx / len) * GAZE_MAX_OFFSET * k, // 屏幕 y 向下,场景 y 向上
  };
}
