/**
 * PetBrain 接口契约:状态分档 conditionOf、失败降级 withFallback
 * @author ZHANGYU1507
 * @date 2026-09-19
 */
import { describe, it, expect } from 'vitest';
import { newPet } from '../src/types';
import { conditionOf, withFallback, PetBrain, SpeechContext } from '../src/brain';

const T0 = Date.UTC(2026, 8, 19, 9, 0, 0);

describe('conditionOf(最差维度决定调性)', () => {
  it('最差维度 ≥70 → great;<30 → bad;其间 → ok', () => {
    expect(conditionOf(newPet('x', T0))).toBe('great'); // 新生全 100
    expect(conditionOf({ ...newPet('x', T0), satiety: 40, mood: 90, health: 90 })).toBe('ok');
    expect(conditionOf({ ...newPet('x', T0), health: 10 })).toBe('bad');
  });
  it('阈值边界:70 算 great,30 算 ok', () => {
    const s = { ...newPet('x', T0), satiety: 70, mood: 70, health: 70 };
    expect(conditionOf(s)).toBe('great');
    expect(conditionOf({ ...s, mood: 30, satiety: 30, health: 30 })).toBe('ok');
  });
});

describe('withFallback(spec §6:失败自动降级,不向外抛)', () => {
  const ctx: SpeechContext = { state: newPet('x', T0), trigger: { kind: 'greeting' }, now: T0 };
  const fallback: PetBrain = { id: 'template', react: () => Promise.resolve('兜底') };

  it('primary 成功:用 primary 的台词', async () => {
    const primary: PetBrain = { id: 'independent', react: () => Promise.resolve('好') };
    await expect(withFallback(primary, fallback).react(ctx)).resolves.toBe('好');
  });
  it('primary 抛错:降级 fallback,不抛', async () => {
    const primary: PetBrain = { id: 'independent', react: () => Promise.reject(new Error('boom')) };
    await expect(withFallback(primary, fallback).react(ctx)).resolves.toBe('兜底');
  });
});
