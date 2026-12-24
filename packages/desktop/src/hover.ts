/**
 * 悬停被盯着看(REQ-009):进入悬停起计时,1s 歪头、3s 害羞;离开全清
 * @author ZHANGYU1507
 * @date 2026-10-27
 */

/** 悬停多久歪头(毫秒) */
export const HOVER_TILT_MS = 1_000;
/** 悬停多久害羞(毫秒;每次悬停最多害一次) */
export const HOVER_SHY_MS = 3_000;

export interface HoverStareCallbacks {
  /** 悬停满 1s:歪头盯 */
  onTilt(): void;
  /** 悬停满 3s:害羞(歪头态继续,叠加害羞) */
  onShy(): void;
}

/** 悬停计时器:两个绝对定时器(歪头/害羞),cancel 全清;重复 start 先清旧账 */
export class HoverStare {
  private tiltTimer: ReturnType<typeof setTimeout> | null = null;
  private shyTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly cbs: HoverStareCallbacks) {}

  /** 鼠标进入:开始计时 */
  start(): void {
    this.cancel();
    this.tiltTimer = setTimeout(() => {
      this.tiltTimer = null;
      this.cbs.onTilt();
    }, HOVER_TILT_MS);
    this.shyTimer = setTimeout(() => {
      this.shyTimer = null;
      this.cbs.onShy();
    }, HOVER_SHY_MS);
  }

  /** 鼠标离开(或悬停被状态打断):清掉未触发的计时 */
  cancel(): void {
    if (this.tiltTimer) clearTimeout(this.tiltTimer);
    if (this.shyTimer) clearTimeout(this.shyTimer);
    this.tiltTimer = null;
    this.shyTimer = null;
  }
}
