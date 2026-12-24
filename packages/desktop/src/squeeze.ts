/**
 * 捏团子解压(REQ-008):松手计数的滑动窗口纯函数
 * 捏晕 = SQUISH_WINDOW_MS 内松手 ≥ SQUISH_DIZZY_COUNT 次;触发方清空窗口防吐槽刷屏
 * @author ZHANGYU1507
 * @date 2026-10-27
 */

/** 捏晕判定窗口(毫秒) */
export const SQUISH_WINDOW_MS = 10_000;
/** 窗口内松手次数达到即捏晕 */
export const SQUISH_DIZZY_COUNT = 10;

/**
 * 判定当前是否已捏晕。
 * @param now 当前毫秒时间戳
 * @param releases 历史松手时间戳(可含过期项,函数内按窗口过滤;不过滤调用方存储)
 * @returns true = 捏晕了;调用方应清空 releases 重新累计(一次晕只吐槽一句)
 */
export function squishDizzy(now: number, releases: readonly number[]): boolean {
  return releases.filter((ts) => now - ts < SQUISH_WINDOW_MS).length >= SQUISH_DIZZY_COUNT;
}

/**
 * 捏压拖拽结束判定(REQ-008 补充裁决:拖拽全程保持捏扁,松手才回弹)。
 * macOS 原生拖拽循环(startDragging)吞 mouseup,webview 收不到——改用「移动静止判结束」:
 * 拖拽开始/每次窗口移动 poke 一次,静止满 SQUEEZE_DRAG_QUIET_MS 即触发 onQuiet(只触发一次)。
 */
export const SQUEEZE_DRAG_QUIET_MS = 300;

export class SqueezeDragWatch {
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** @param onQuiet 静止超阈值(=松手)回调;调用方在此松回 */
  constructor(private readonly onQuiet: () => void) {}

  /** 拖拽开始或窗口移动:重置静止计时 */
  poke(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.onQuiet();
    }, SQUEEZE_DRAG_QUIET_MS);
  }

  /** 其他路径松回(如平台 mouseup 可达)时主动摘掉 */
  cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
