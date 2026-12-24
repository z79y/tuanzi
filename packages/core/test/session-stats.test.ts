/**
 * 活跃会话计数纯函数(F2):窗口内活动时间戳的计数口径。
 * 插件(node fs)与桌面(tauri fs)各自取时间戳,计数共用本函数,两处不许漂移。
 * @author ZHANGYU1507
 * @date 2026-09-30
 */
import { describe, it, expect } from 'vitest';
import { countActive } from '../src/session-stats';

const T0 = Date.UTC(2026, 8, 30, 12, 0, 0);
const MIN = 60_000;

describe('countActive(F2:窗口内算活跃)', () => {
  it('空列表 0;窗口内的算,窗外的不算', () => {
    expect(countActive([], T0, 30 * MIN)).toBe(0);
    expect(countActive([T0 - 5 * MIN, T0 - 29 * MIN], T0, 30 * MIN)).toBe(2);
    expect(countActive([T0 - 31 * MIN], T0, 30 * MIN)).toBe(0);
  });

  it('边界:恰好 windowMs 算活跃;未来时间戳(时钟漂移)也算活跃', () => {
    expect(countActive([T0 - 30 * MIN], T0, 30 * MIN)).toBe(1);
    expect(countActive([T0 + 5 * MIN], T0, 30 * MIN)).toBe(1);
  });
});
