/**
 * 陪我专注(F3 番茄钟)意图解析:从聊天文本提取专注分钟数 / 退出意图。
 * 聊天窗语境是用户直接对它说话,关键词命中即指令;分钟数缺省 25,钳 [1, 180]。
 * @author ZHANGYU1507
 * @date 2026-09-30
 */

/** 专注关键词(「注意力不集中」不含「专注」子串,天然安全) */
const FOCUS_KEYWORD = /专注|番茄/u;
const MINUTES_PATTERN = /(\d{1,3})/u;

/** 退出专注(提前结束) */
const FOCUS_EXIT_PATTERN = /^(?:退出|结束|取消)专注|不专注了/u;

/**
 * @param text 聊天原文
 * @returns 专注分钟数(1–180,缺省 25);不是专注意图返回 null
 */
export function matchFocusIntent(text: string): number | null {
  const t = text.trim();
  if (!FOCUS_KEYWORD.test(t)) return null;
  if (FOCUS_EXIT_PATTERN.test(t)) return null; // 退出意图归 matchFocusExit
  const m = MINUTES_PATTERN.exec(t);
  const minutes = m ? Number(m[1]) : 25;
  return Math.min(180, Math.max(1, minutes));
}

/** @param text 聊天原文 @returns 是否为「退出专注」意图 */
export function matchFocusExit(text: string): boolean {
  return FOCUS_EXIT_PATTERN.test(text.trim());
}
