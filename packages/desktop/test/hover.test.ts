/**
 * 悬停被盯着看(hover.ts)红绿测试:1s 歪头 / 3s 害羞 / 离开全清(REQ-009)
 * @author ZHANGYU1507
 * @date 2026-10-27
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { HoverStare, HOVER_TILT_MS, HOVER_SHY_MS } from '../src/hover';

describe('HoverStare(悬停计时:1s 歪头,3s 害羞)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('悬停满 1s 歪头,满 3s 害羞,各恰好一次', () => {
    const onTilt = vi.fn();
    const onShy = vi.fn();
    const h = new HoverStare({ onTilt, onShy });
    h.start();
    vi.advanceTimersByTime(HOVER_TILT_MS);
    expect(onTilt).toHaveBeenCalledTimes(1);
    expect(onShy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(HOVER_SHY_MS - HOVER_TILT_MS);
    expect(onShy).toHaveBeenCalledTimes(1);
    // 不再重复触发
    vi.advanceTimersByTime(10_000);
    expect(onTilt).toHaveBeenCalledTimes(1);
    expect(onShy).toHaveBeenCalledTimes(1);
  });

  it('1s 内离开:什么都不发生', () => {
    const onTilt = vi.fn();
    const onShy = vi.fn();
    const h = new HoverStare({ onTilt, onShy });
    h.start();
    vi.advanceTimersByTime(HOVER_TILT_MS - 1);
    h.cancel();
    vi.advanceTimersByTime(10_000);
    expect(onTilt).not.toHaveBeenCalled();
    expect(onShy).not.toHaveBeenCalled();
  });

  it('1~3s 之间离开:只歪头,不害羞', () => {
    const onTilt = vi.fn();
    const onShy = vi.fn();
    const h = new HoverStare({ onTilt, onShy });
    h.start();
    vi.advanceTimersByTime(HOVER_TILT_MS + 500);
    h.cancel();
    vi.advanceTimersByTime(10_000);
    expect(onTilt).toHaveBeenCalledTimes(1);
    expect(onShy).not.toHaveBeenCalled();
  });

  it('重复 start 不叠加计时(先清旧账)', () => {
    const onTilt = vi.fn();
    const h = new HoverStare({ onTilt, onShy: vi.fn() });
    h.start();
    vi.advanceTimersByTime(500);
    h.start(); // 重新进入:计时归零
    vi.advanceTimersByTime(HOVER_TILT_MS);
    expect(onTilt).toHaveBeenCalledTimes(1);
  });
});
