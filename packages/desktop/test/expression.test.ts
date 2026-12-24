/**
 * expressionFor 单测:宠物状态 → 表情参数的纯映射
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { describe, it, expect } from 'vitest';
import { newPet } from '@tuanzi/core';
import { expressionFor, STAGE_PROFILES } from '../src/expression';

const base = newPet('团子', 0);

describe('expressionFor(状态 → 表情参数)', () => {
  it('健康满状态:睁眼 1、微笑、体型饱满、天蓝', () => {
    expect(expressionFor(base)).toEqual({
      eyeOpen: 1, mouthCurve: 0.6, squash: 1, color: 0x9ad1ff, flat: 0,
      profile: STAGE_PROFILES.droplet,
    });
  });
  it('生病(health<50):眼睛下垂、颜色灰暗', () => {
    const e = expressionFor({ ...base, health: 40 });
    expect(e.eyeOpen).toBe(0.4);
    expect(e.color).toBe(0xb7c4cc);
  });
  it('饿扁了:satiety=0 时体型缩到 0.7', () => {
    expect(expressionFor({ ...base, satiety: 0 }).squash).toBeCloseTo(0.7);
  });
  it('心情 30 以下撇嘴,60 以上微笑', () => {
    expect(expressionFor({ ...base, mood: 20 }).mouthCurve).toBeLessThan(0);
    expect(expressionFor({ ...base, mood: 50 }).mouthCurve).toBe(0);
    expect(expressionFor({ ...base, mood: 80 }).mouthCurve).toBeGreaterThan(0);
  });
  it('饿扁(gone):flat=1 趴下,闭眼撇嘴灰蓝,体型仍随饱食缩(不再 squash=0 隐身)', () => {
    const e = expressionFor({ ...base, gone: true, satiety: 0 });
    expect(e.flat).toBe(1);
    expect(e.eyeOpen).toBe(0);
    expect(e.mouthCurve).toBeLessThan(0);
    expect(e.color).toBe(0xb7c4cc); // 用户预览定稿体色
    expect(e.squash).toBeCloseTo(0.7); // 饿扁 = 又瘦又瘪
  });
  it('stage 维度:水滴最小无嘴,巨兽大只有角发光', () => {
    const b = newPet('x', 0);
    const droplet = expressionFor({ ...b, stage: 'droplet' });
    expect(droplet.profile.size).toBeLessThan(1);
    expect(droplet.profile.hasMouth).toBe(false);
    const beast = expressionFor({ ...b, stage: 'beast' });
    expect(beast.profile.size).toBeGreaterThan(1);
    expect(beast.profile.hasHorns).toBe(true);
    expect(beast.profile.emissive).toBeGreaterThan(0);
  });
  it('开心阈值走 config:默认 60,与 statusline 一致', () => {
    expect(expressionFor({ ...newPet('x', 0), mood: 60 }).mouthCurve).toBeGreaterThan(0);
  });
});
