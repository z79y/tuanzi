/**
 * 眼球跟随限幅换算(gaze.ts)红绿测试(REQ-009)
 * @author ZHANGYU1507
 * @date 2026-10-27
 */
import { describe, it, expect } from 'vitest';
import { gazeOffset, GAZE_MAX_OFFSET, GAZE_RANGE_PX } from '../src/gaze';

describe('gazeOffset(光标像素偏移 → 眼珠场景偏移)', () => {
  it('零偏移回中', () => {
    expect(gazeOffset(0, 0)).toEqual({ x: 0, y: 0 });
  });

  it('方向归一:正右满偏 = (+max, 0),正上满偏 = (0, +max)(屏幕 y 向下翻转)', () => {
    const right = gazeOffset(GAZE_RANGE_PX * 2, 0);
    expect(right.x).toBeCloseTo(GAZE_MAX_OFFSET, 5);
    expect(right.y).toBeCloseTo(0, 5);
    const up = gazeOffset(0, -GAZE_RANGE_PX * 2);
    expect(up.x).toBeCloseTo(0, 5);
    expect(up.y).toBeCloseTo(GAZE_MAX_OFFSET, 5); // 光标在上(屏幕负 y)→ 眼珠往上看(场景正 y)
  });

  it('半距半偏:线性跟手,不超满偏', () => {
    const half = gazeOffset(GAZE_RANGE_PX / 2, 0);
    expect(half.x).toBeCloseTo(GAZE_MAX_OFFSET / 2, 5);
  });

  it('斜向超距限幅:模长恒等于 max(不瞪穿脸)', () => {
    const far = gazeOffset(GAZE_RANGE_PX * 3, GAZE_RANGE_PX * 3);
    expect(Math.hypot(far.x, far.y)).toBeCloseTo(GAZE_MAX_OFFSET, 5);
  });
});
