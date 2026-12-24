/**
 * 气泡两行分页与播放计时(纯逻辑,零 DOM 依赖):
 * 窗B 只提供真实排版后的高度与行高;页数、偏移、计时与代际取消都在这里测。
 * @author ZHANGYU1507
 * @date 2026-10-19
 */

/** 气泡播放类型:normal 播完上报;confirm 播完停在尾页,寿命仍归主窗 60s 确认闸 */
export type BubblePlaybackKind = 'normal' | 'confirm';

/** 两行分页结果;pageHeight 是两个真实行高,避免按字符数猜分页 */
export interface BubblePagePlan {
  pageCount: number;
  pageHeight: number;
}

/**
 * 根据真实排版高度计算两行分页;坏高度一律按一页保底,宁可不滚也不让气泡失踪。
 * @param contentHeight 文本完整排版高度 px
 * @param lineHeight    实际行高 px
 * @returns 页数与每页高度
 */
export function bubblePagePlan(contentHeight: number, lineHeight: number): BubblePagePlan {
  const pageHeight = Number.isFinite(lineHeight) && lineHeight > 0 ? lineHeight * 2 : 1;
  const content = Number.isFinite(contentHeight) && contentHeight > 0 ? contentHeight : 0;
  return { pageCount: Math.max(1, Math.ceil(content / pageHeight)), pageHeight };
}

/**
 * 第 page 页的垂直偏移(0 基)。
 * @param page       页码,0 基
 * @param lineHeight 实际行高 px
 * @returns 需要向上移动的 px
 */
export function bubblePageOffset(page: number, lineHeight: number): number {
  const safeLine = Number.isFinite(lineHeight) && lineHeight > 0 ? lineHeight : 0;
  return Math.max(0, Math.floor(page)) * safeLine * 2;
}

/** 注入式定时器,测试不需要接管全局 fake timers */
export interface BubblePlaybackClock<TTimer = unknown> {
  setTimeout: (fn: () => void, ms: number) => TTimer;
  clearTimeout: (timer: TTimer) => void;
}

/** 一轮播放的静态参数;ts 是代际,onDone 原样带回给主窗校验 */
export interface BubblePlaybackInput {
  ts: number;
  kind: BubblePlaybackKind;
  pageCount: number;
  pageHeight: number;
  holdMs: number;
}

/** 播放回调:onPage 用 0 基页码与偏移驱动 DOM;onDone 只用于普通气泡 */
export interface BubblePlaybackDeps<TTimer = unknown> {
  clock: BubblePlaybackClock<TTimer>;
  onPage: (page: number, offset: number) => void;
  onDone: (ts: number) => void;
}

/** 播放控制器:cancel 后旧计时器必须完全失声 */
export interface BubblePlayback {
  cancel: () => void;
}

/**
 * 启动一轮分页播放:每页 holdMs;normal 到尾页再停 holdMs 后上报,confirm 到尾页只停住。
 * @param input 播放参数
 * @param deps  定时器与回调
 * @returns 可取消控制器
 */
export function createBubblePlayback<TTimer>(
  input: BubblePlaybackInput,
  deps: BubblePlaybackDeps<TTimer>,
): BubblePlayback {
  const pageCount = Math.max(1, Math.floor(input.pageCount));
  let page = 0;
  let cancelled = false;
  let timer: TTimer | undefined;

  const tick = (): void => {
    if (cancelled) return;
    if (page >= pageCount - 1) {
      if (input.kind === 'normal') deps.onDone(input.ts);
      return; // confirm 到尾页停住,寿命不归播放器管
    }
    page += 1;
    deps.onPage(page, page * input.pageHeight);
    timer = deps.clock.setTimeout(tick, input.holdMs);
  };

  timer = deps.clock.setTimeout(tick, input.holdMs);
  return {
    cancel: () => {
      cancelled = true;
      if (timer !== undefined) deps.clock.clearTimeout(timer);
    },
  };
}
