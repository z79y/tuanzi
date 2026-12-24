/**
 * resolveStage 单测:皮肤不支持目标进化阶段时的形态兜底
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { describe, it, expect } from 'vitest';
import { resolveStage } from '../src/skin';

describe('resolveStage(皮肤不支持目标阶段时,用其最高支持形态兜底)', () => {
  it('支持就直接用', () => {
    expect(resolveStage(['droplet', 'dango', 'beast'], 'dango')).toBe('dango');
  });
  it('只支持水滴的皮肤遇到 beast → 用水滴', () => {
    expect(resolveStage(['droplet'], 'beast')).toBe('droplet');
  });
  it('高阶皮肤(只有 beast)遇到 droplet → 用其最低形态 beast', () => {
    expect(resolveStage(['beast'], 'droplet')).toBe('beast');
  });
  it('中间档:droplet+beast 皮肤遇到 dango → 向下取 droplet', () => {
    expect(resolveStage(['droplet', 'beast'], 'dango')).toBe('droplet');
  });
});
