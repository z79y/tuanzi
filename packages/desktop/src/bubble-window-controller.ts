/**
 * 气泡窗播放装配(纯逻辑 seam):连接真实 DOM 测量结果与 bubble-player。
 * 定时器、视图和完成回调全部注入,测试不依赖 WKWebView。
 * @author ZHANGYU1507
 * @date 2026-10-19
 */
import { DEFAULT_CONFIG } from '@tuanzi/core';
import { BubblePayload } from './bubble-payload';
import {
  bubblePagePlan,
  BubblePlayback,
  BubblePlaybackClock,
  createBubblePlayback,
} from './bubble-player';

/** 气泡文本视图:实现方负责写文本、回第一页、测量和移动页偏移 */
export interface BubbleTextView {
  setText: (text: string) => void;
  resetPage: () => void;
  measure: () => { contentHeight: number; lineHeight: number };
  setPageOffset: (offset: number) => void;
}

/** 播放运行环境:previous 用于新气泡抢占旧气泡 */
export interface BubblePlaybackRuntime<TTimer = unknown> {
  clock: BubblePlaybackClock<TTimer>;
  onDone: (ts: number) => void;
  previous?: BubblePlayback;
}

/**
 * 播放一条气泡载荷:先取消旧播放,再按真实排版测量分页;普通/确认每页均读数值契约。
 * @param payload 气泡载荷(actions 存在 = 确认气泡)
 * @param view    文本视图
 * @param runtime 定时器与完成回调
 * @returns 当前轮播放控制器
 */
export function playBubblePayload<TTimer>(
  payload: BubblePayload,
  view: BubbleTextView,
  runtime: BubblePlaybackRuntime<TTimer>,
): BubblePlayback {
  runtime.previous?.cancel();
  view.setText(payload.text);
  view.resetPage();
  const measured = view.measure();
  const plan = bubblePagePlan(measured.contentHeight, measured.lineHeight);
  return createBubblePlayback(
    {
      ts: payload.ts,
      kind: payload.actions?.length ? 'confirm' : 'normal',
      pageCount: plan.pageCount,
      pageHeight: plan.pageHeight,
      holdMs: DEFAULT_CONFIG.bubbleHoldMs,
    },
    {
      clock: runtime.clock,
      onPage: (_page, offset) => view.setPageOffset(offset),
      onDone: runtime.onDone,
    },
  );
}
