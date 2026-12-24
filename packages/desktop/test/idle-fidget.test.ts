/**
 * 闲置小动作挑选(idle-fidget.ts)红绿测试(REQ-009)
 * @author ZHANGYU1507
 * @date 2026-10-27
 */
import { describe, it, expect } from 'vitest';
import { pickIdleFidget, shouldSleepy, FIDGET_IDLE_MS, SLEEPY_IDLE_MS } from '../src/idle-fidget';

describe('pickIdleFidget(闲置 ≥90s 播一个,与上次不重复)', () => {
  it('闲置不足 90s 不播', () => {
    expect(pickIdleFidget(FIDGET_IDLE_MS - 1, 15, 'none', () => 0)).toBe('none');
  });

  it('闲置达标必播一种,且不与上次重复', () => {
    // rng=0 → 池里第一个;上次 look → 本次只能 hop
    expect(pickIdleFidget(FIDGET_IDLE_MS, 15, 'look', () => 0)).toBe('hop');
    expect(pickIdleFidget(FIDGET_IDLE_MS, 15, 'hop', () => 0)).toBe('look');
  });

  it('首次(上次 none)按 rng 挑选', () => {
    expect(pickIdleFidget(FIDGET_IDLE_MS, 15, 'none', () => 0)).toBe('look');
    expect(pickIdleFidget(FIDGET_IDLE_MS, 15, 'none', () => 0.99)).toBe('hop');
  });
});

describe('shouldSleepy(深夜 23 点后 + 闲置 10min → 打瞌睡)', () => {
  it('23 点后闲置达标 → 困', () => {
    expect(shouldSleepy(SLEEPY_IDLE_MS, 23)).toBe(true);
    expect(shouldSleepy(SLEEPY_IDLE_MS, 2)).toBe(true); // 凌晨也算深夜
  });

  it('白天再久也不困;深夜不够久也不困', () => {
    expect(shouldSleepy(SLEEPY_IDLE_MS * 2, 15)).toBe(false);
    expect(shouldSleepy(SLEEPY_IDLE_MS - 1, 23)).toBe(false);
  });
});
