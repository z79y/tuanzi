/**
 * 捏晕计数(squeeze.ts)红绿测试:滑动窗口语义(REQ-008)
 * @author ZHANGYU1507
 * @date 2026-10-27
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { squishDizzy, SQUISH_WINDOW_MS, SQUISH_DIZZY_COUNT, SqueezeDragWatch, SQUEEZE_DRAG_QUIET_MS } from '../src/squeeze';

describe('SqueezeDragWatch(拖拽结束判定:移动静止 300ms 才松回)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('poke 后静止满 300ms 触发一次 onQuiet', () => {
    const onQuiet = vi.fn();
    const w = new SqueezeDragWatch(onQuiet);
    w.poke();
    vi.advanceTimersByTime(SQUEEZE_DRAG_QUIET_MS - 1);
    expect(onQuiet).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onQuiet).toHaveBeenCalledTimes(1);
    // 触发后不重复触发
    vi.advanceTimersByTime(5000);
    expect(onQuiet).toHaveBeenCalledTimes(1);
  });

  it('连续 poke(拖拽中持续移动)不断推迟:静止才算结束', () => {
    const onQuiet = vi.fn();
    const w = new SqueezeDragWatch(onQuiet);
    w.poke();
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(SQUEEZE_DRAG_QUIET_MS - 50); // 每 250ms 动一下
      w.poke();
    }
    expect(onQuiet).not.toHaveBeenCalled();
    vi.advanceTimersByTime(SQUEEZE_DRAG_QUIET_MS);
    expect(onQuiet).toHaveBeenCalledTimes(1);
  });

  it('cancel(其他路径松回)后不再触发', () => {
    const onQuiet = vi.fn();
    const w = new SqueezeDragWatch(onQuiet);
    w.poke();
    w.cancel();
    vi.advanceTimersByTime(5000);
    expect(onQuiet).not.toHaveBeenCalled();
  });
});

describe('squishDizzy(捏晕滑动窗口:10s 内松手 ≥10 次)', () => {
  it('空历史不晕;窗口内不满次数不晕', () => {
    const now = 100_000;
    expect(squishDizzy(now, [])).toBe(false);
    expect(squishDizzy(now, [now - 1000])).toBe(false);
    // 9 次也不晕
    const nine = Array.from({ length: SQUISH_DIZZY_COUNT - 1 }, (_, i) => now - i * 500);
    expect(squishDizzy(now, nine)).toBe(false);
  });

  it('窗口内第 10 次晕', () => {
    const now = 100_000;
    const ten = Array.from({ length: SQUISH_DIZZY_COUNT }, (_, i) => now - i * 500);
    expect(squishDizzy(now, ten)).toBe(true);
  });

  it('次数够但最旧的已超窗 → 不晕(过期不计)', () => {
    const now = 100_000;
    // 9 次在窗内,第 10 次在 11s 前(已过期)
    const mixed = [...Array.from({ length: 9 }, (_, i) => now - i * 500), now - 11_000];
    expect(squishDizzy(now, mixed)).toBe(false);
  });

  it('窗口边界:恰好 10s 前的那次不计入(严格小于)', () => {
    const now = 100_000;
    const nine = Array.from({ length: 9 }, (_, i) => now - i * 500);
    expect(squishDizzy(now, [...nine, now - SQUISH_WINDOW_MS])).toBe(false);
    expect(squishDizzy(now, [...nine, now - SQUISH_WINDOW_MS + 1])).toBe(true);
  });
});
