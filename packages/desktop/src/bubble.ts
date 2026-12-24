/**
 * 气泡配色、停留时长与代际规则(纯函数,可测)
 * @author ZHANGYU1507
 * @date 2026-09-20
 */
import { DEFAULT_CONFIG, Reaction } from '@tuanzi/core';

/**
 * 生成单调递增的气泡代际:同一毫秒连发时后一条至少 +1,防窗B `<= lastTs` 判旧。
 * @param now      当前时间 ms
 * @param previous 上一条气泡 ts
 * @returns 新气泡 ts
 */
export function nextBubbleTs(now: number, previous: number): number {
  return Math.max(Math.trunc(now), previous + 1);
}

/**
 * 计算气泡隐藏计时:普通气泡读数值契约,确认气泡等显式 holdMs 优先。
 * @param overrideMs 调用方显式指定的停留时长 ms
 * @returns 实际停留时长 ms
 */
export function resolveBubbleHoldMs(overrideMs?: number): number {
  return overrideMs ?? DEFAULT_CONFIG.bubbleHoldMs;
}

/** 反应 → 气泡 pastel 主题(「软糖云朵」方案 A,用户选定):bg 底色 / border 描边 / text 文字 */
export const REACTION_THEME: Partial<Record<Reaction, { bg: string; border: string; text: string }>> = {
  greet: { bg: '#ADD8E6', border: '#7FB8D8', text: '#1F3A4D' },
  happy: { bg: '#FDBCB4', border: '#E88F83', text: '#4A2C2A' },
  eat: { bg: '#98FF98', border: '#6FDD77', text: '#1E4620' },
  sad: { bg: '#E6E6FA', border: '#B8B8DC', text: '#3B3B5C' },
  revive: { bg: '#FFF3B0', border: '#E8D45F', text: '#4D441E' },
};
