/**
 * 久坐提醒状态机(F1):无交互时长 + 当前档位 → 动作。
 * 45min 打哈欠(只演不说)、90min 喊话(它的需求);任何事件重置档位;
 * 档只升不降,喊过一次不再复读(直到下次活动清零)。
 * @author ZHANGYU1507
 * @date 2026-09-30
 */
import { describe, it, expect } from 'vitest';
import { DEFAULT_CONFIG } from '@tuanzi/core';
import { boredomAction } from '../src/boredom';

const MIN = 60_000;

describe('boredomAction(F1:它陪你坐麻了)', () => {
  it('45min 内:无动于衷', () => {
    expect(boredomAction(44 * MIN, 0)).toBe('none');
  });

  it('过 45min(stage 0):打哈欠;已打过(stage≥1)不重复', () => {
    expect(boredomAction(45 * MIN, 0)).toBe('yawn');
    expect(boredomAction(60 * MIN, 1)).toBe('none');
  });

  it('过 90min:喊话(从 stage 0 一步到 2 也只喊一次);喊过(stage 2)不复读', () => {
    expect(boredomAction(90 * MIN, 0)).toBe('nudge');
    expect(boredomAction(90 * MIN, 1)).toBe('nudge');
    expect(boredomAction(180 * MIN, 2)).toBe('none');
  });

  it('阈值走 DEFAULT_CONFIG 数值契约', () => {
    expect(DEFAULT_CONFIG.boredYawnMs).toBe(45 * MIN);
    expect(DEFAULT_CONFIG.boredNudgeMs).toBe(90 * MIN);
    const cfg = { ...DEFAULT_CONFIG, boredYawnMs: 10 * MIN };
    expect(boredomAction(10 * MIN, 0, cfg)).toBe('yawn');
  });

  it('F1 开关关闭:即使超过 45/90min 也无动作;重新开启由主窗重置本轮锚点', () => {
    expect(boredomAction(90 * MIN, 0, DEFAULT_CONFIG, false)).toBe('none');
    expect(boredomAction(180 * MIN, 2, DEFAULT_CONFIG, false)).toBe('none');
  });
});
