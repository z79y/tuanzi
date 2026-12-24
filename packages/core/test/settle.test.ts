/**
 * settle 惰性结算单测:离线衰减、健康联动与饿死判定
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { describe, it, expect } from 'vitest';
import { newPet, PetState, DEFAULT_CONFIG } from '../src/types';
import { settle, detectSettleCrossing } from '../src/settle';

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 8, 18, 9, 0, 0);

describe('settle 惰性结算', () => {
  it('1 小时:饱食/心情各 -1,健康满值不变', () => {
    const s = settle(newPet('x', T0), T0 + HOUR);
    expect(s.satiety).toBe(99);
    expect(s.mood).toBe(99);
    expect(s.health).toBe(100);
    expect(s.lastSettledAt).toBe(T0 + HOUR);
  });

  it('第 3 天:饿扁了(satiety≈28),健康尚未掉', () => {
    const s = settle(newPet('x', T0), T0 + 72 * HOUR);
    expect(s.satiety).toBe(28);
    expect(s.health).toBe(100);
    expect(s.gone).toBe(false);
  });

  it('健康恢复条件:饱食>50 且心情>50 时每小时 +2', () => {
    const hungry = { ...newPet('x', T0), satiety: 80, mood: 80, health: 90 };
    const s = settle(hungry, T0 + 5 * HOUR);
    expect(s.satiety).toBe(75);
    expect(s.health).toBe(100); // +10 但封顶 100
  });

  it('饿到 0 后健康每小时 -2;健康归零 → gone', () => {
    const starving = { ...newPet('x', T0), satiety: 0, mood: 50, health: 10 };
    const s = settle(starving, T0 + 5 * HOUR);
    expect(s.health).toBe(0);
    expect(s.gone).toBe(true);
  });

  it('不改入参(纯函数),xp/level 不受时间影响', () => {
    const p = newPet('x', T0);
    const frozen = { ...p, xp: 42, level: 2 };
    settle(frozen, T0 + 10 * HOUR);
    expect(frozen.satiety).toBe(100); // 入参未被改
    const s = settle(frozen, T0 + 10 * HOUR);
    expect(s.xp).toBe(42);
    expect(s.level).toBe(2);
  });
});

/**
 * REQ-001 R5 阈值播报检测:下行穿越才说、一次结算最多报一档(最重优先)、上行静默。
 * 档位:leave(饿扁)> satiety_sos(≤10)> satiety_warn(≤60)。
 */
describe('detectSettleCrossing(REQ-001 R5 阈值播报)', () => {
  const pet = (satiety: number, health = 100, gone = false): PetState =>
    ({ ...newPet('x', T0), satiety, health, gone });

  it('下行穿越 60 → warn;恰好压线也算(70→60)', () => {
    expect(detectSettleCrossing(pet(70), pet(60))).toBe('satiety_warn');
  });

  it('已在阈值以下继续衰减:不复读(60→59 / 10→8)', () => {
    expect(detectSettleCrossing(pet(60), pet(59))).toBeNull();
    expect(detectSettleCrossing(pet(10), pet(8))).toBeNull();
  });

  it('下行穿越 10 → sos;从 70 一步跳到 5 也只报 sos(跳过 warn,最重优先)', () => {
    expect(detectSettleCrossing(pet(61), pet(10))).toBe('satiety_sos');
    expect(detectSettleCrossing(pet(70), pet(5))).toBe('satiety_sos');
  });

  it('饿扁转变(健康归零 gone)压过一切饥饿档 → leave', () => {
    expect(detectSettleCrossing(pet(5, 2), pet(0, 0, true))).toBe('leave');
  });

  it('已出走不重复播报 leave', () => {
    expect(detectSettleCrossing(pet(0, 0, true), pet(0, 0, true))).toBeNull();
  });

  it('上行穿越静默(喂食恢复不说);无穿越静默', () => {
    expect(detectSettleCrossing(pet(5), pet(80))).toBeNull();
    expect(detectSettleCrossing(pet(80), pet(70))).toBeNull();
  });

  it('阈值走 config(数值契约),可覆盖', () => {
    const cfg = { ...DEFAULT_CONFIG, satietyWarnThreshold: 50 };
    expect(detectSettleCrossing(pet(55), pet(50), cfg)).toBe('satiety_warn');
    expect(detectSettleCrossing(pet(55), pet(50))).toBeNull(); // 默认 60 档不触发
  });
});
