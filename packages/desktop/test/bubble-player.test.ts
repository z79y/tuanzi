/**
 * 气泡两行分页与播放计时(纯逻辑):真实行高输入,定时器注入可测
 * @author ZHANGYU1507
 * @date 2026-10-19
 */
import { describe, expect, it, vi } from 'vitest';

/** 动态加载播放器,红阶段缺模块也应表现为断言失败而不是 import 崩溃 */
async function loadPlayer(): Promise<typeof import('../src/bubble-player') | null> {
  return import('../src/bubble-player').catch(() => null);
}

describe('bubblePagePlan(真实排版两行分页)', () => {
  it('0/1/2 行为一页,3/4 行两页,5 行三页;偏移始终两个行高', async () => {
    const player = await loadPlayer();
    expect(player).not.toBeNull();
    expect(player!.bubblePagePlan(0, 20)).toEqual({ pageCount: 1, pageHeight: 40 });
    expect(player!.bubblePagePlan(20, 20).pageCount).toBe(1);
    expect(player!.bubblePagePlan(40, 20).pageCount).toBe(1);
    expect(player!.bubblePagePlan(41, 20)).toEqual({ pageCount: 2, pageHeight: 40 });
    expect(player!.bubblePagePlan(80, 20).pageCount).toBe(2);
    expect(player!.bubblePagePlan(81, 20).pageCount).toBe(3);
    expect(player!.bubblePageOffset(2, 20)).toBe(80);
  });
});

describe('createBubblePlayback(每页 5 秒,尾页停住不循环)', () => {
  /** 手动定时器:按注册顺序驱动,不依赖 Date/fake timer 全局状态 */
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

  it('普通气泡两页:5 秒翻页,尾页再停 5 秒只完成一次', async () => {
    const player = await loadPlayer();
    expect(player).not.toBeNull();
    const { clock, runNext, pending } = manualClock();
    const onPage = vi.fn();
    const onDone = vi.fn();
    player!.createBubblePlayback(
      { ts: 7, kind: 'normal', pageCount: 2, pageHeight: 40, holdMs: 5_000 },
      { clock, onPage, onDone },
    );

    expect(onPage).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    runNext();
    expect(onPage).toHaveBeenCalledWith(1, 40);
    expect(onDone).not.toHaveBeenCalled();
    runNext();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith(7);
    expect(pending()).toBe(0);
  });

  it('确认气泡两页:5 秒翻页,尾页停住但不发普通完成事件', async () => {
    const player = await loadPlayer();
    expect(player).not.toBeNull();
    const { clock, runNext, pending } = manualClock();
    const onPage = vi.fn();
    const onDone = vi.fn();
    player!.createBubblePlayback(
      { ts: 8, kind: 'confirm', pageCount: 2, pageHeight: 40, holdMs: 5_000 },
      { clock, onPage, onDone },
    );

    runNext();
    expect(onPage).toHaveBeenCalledWith(1, 40);
    runNext();
    expect(onDone).not.toHaveBeenCalled();
    expect(pending()).toBe(0);
  });

  it('cancel 后旧计时器全部作废,不再翻页或完成', async () => {
    const player = await loadPlayer();
    expect(player).not.toBeNull();
    const { clock, runNext, pending } = manualClock();
    const onPage = vi.fn();
    const onDone = vi.fn();
    const playback = player!.createBubblePlayback(
      { ts: 9, kind: 'normal', pageCount: 3, pageHeight: 40, holdMs: 5_000 },
      { clock, onPage, onDone },
    );

    playback.cancel();
    expect(pending()).toBe(0);
    runNext();
    expect(onPage).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });
});
