/**
 * 气泡窗播放装配(纯逻辑 seam):DOM 测量/事件回调注入,测试不依赖真实 WebView
 * @author ZHANGYU1507
 * @date 2026-10-19
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '@tuanzi/core';
import type { BubblePayload } from '../src/bubble-payload';
import * as bus from '../src/window-bus';

/** 动态加载控制器,红阶段缺模块也应表现为断言失败而不是 import 崩溃 */
async function loadController(): Promise<typeof import('../src/bubble-window-controller') | null> {
  return import('../src/bubble-window-controller').catch(() => null);
}

const theme = { bg: '#FDBCB4', border: '#E88F83', text: '#4A2C2A' };

/** 手动时钟:与 bubble-player 测试同一模式,按注册顺序驱动 */
function manualClock(): {
  clock: { setTimeout: (fn: () => void, ms: number) => number; clearTimeout: (id: number) => void };
  runNext: () => void;
  pending: () => number;
  } {
  let nextId = 1;
  const timers = new Map<number, { fn: () => void; ms: number }>();
  return {
    clock: {
      setTimeout: (fn, ms) => {
        const id = nextId++;
        timers.set(id, { fn, ms });
        return id;
      },
      clearTimeout: (id) => timers.delete(id),
    },
    runNext: () => {
      const first = timers.entries().next().value;
      if (!first) return;
      timers.delete(first[0]);
      first[1].fn();
    },
    pending: () => timers.size,
  };
}

describe('气泡播放窗间契约', () => {
  it('提供播放完成事件,载荷带气泡 ts 供主窗防串泡', () => {
    expect((bus as { EV_BUBBLE_PLAYBACK_DONE?: string }).EV_BUBBLE_PLAYBACK_DONE)
      .toBe('tuanzi:bubble-playback-done');
  });
});

describe('playBubblePayload(真实排版播放装配)', () => {
  it('新载荷先取消旧播放,从第一页开始;普通尾页完成后上报当前 ts', async () => {
    const controller = await loadController();
    expect(controller).not.toBeNull();
    const { clock, runNext, pending } = manualClock();
    const view = {
      text: '',
      offsets: [] as number[],
      setText: vi.fn(function (this: { text: string }, text: string) { this.text = text; }),
      resetPage: vi.fn(),
      measure: vi.fn(() => ({ contentHeight: 120, lineHeight: 20 })),
      setPageOffset: vi.fn(function (this: { offsets: number[] }, offset: number) { this.offsets.push(offset); }),
    };
    const done = vi.fn();
    const old = { cancel: vi.fn() };
    const payload: BubblePayload = { text: '长文', theme, ts: 42 };

    const playback = controller!.playBubblePayload(payload, view, {
      clock,
      onDone: done,
      previous: old,
    });

    expect(old.cancel).toHaveBeenCalledTimes(1);
    expect(view.setText).toHaveBeenCalledWith('长文');
    expect(view.resetPage).toHaveBeenCalledTimes(1);
    expect(view.measure).toHaveBeenCalledTimes(1);
    runNext();
    expect(view.setPageOffset).toHaveBeenLastCalledWith(40);
    runNext();
    runNext();
    expect(done).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledWith(42);
    expect(pending()).toBe(0);

    playback.cancel();
  });

  it('普通/确认气泡都使用 DEFAULT_CONFIG.bubbleHoldMs 作为每页停留', async () => {
    const controller = await loadController();
    expect(controller).not.toBeNull();
    const { clock } = manualClock();
    const view = {
      setText: vi.fn(),
      resetPage: vi.fn(),
      measure: vi.fn(() => ({ contentHeight: 60, lineHeight: 20 })),
      setPageOffset: vi.fn(),
    };
    const setTimeoutSpy = vi.spyOn(clock, 'setTimeout');

    controller!.playBubblePayload({ text: '普通', theme, ts: 1 }, view, { clock, onDone: vi.fn() });
    controller!.playBubblePayload({ text: '确认', theme, ts: 2, actions: [{ id: 'confirm', label: '确定' }] }, view, { clock, onDone: vi.fn() });

    expect(setTimeoutSpy).toHaveBeenNthCalledWith(1, expect.any(Function), DEFAULT_CONFIG.bubbleHoldMs);
    expect(setTimeoutSpy).toHaveBeenNthCalledWith(2, expect.any(Function), DEFAULT_CONFIG.bubbleHoldMs);
  });
});
