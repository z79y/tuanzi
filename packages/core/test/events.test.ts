/**
 * applyEvent 事件单测:feed/pet_click 防刷、gone 守卫与 revive
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { describe, it, expect } from 'vitest';
import { newPet } from '../src/types';
import { applyEvent } from '../src/events';

const T0 = Date.UTC(2026, 8, 18, 9, 0, 0);
const MIN = 60_000;

describe('feed(喂食 +30 饱食,每天前 3 次有效)', () => {
  it('第一次喂:饱食 +30,fedCountToday=1,reactions=[eat]', () => {
    const p = { ...newPet('x', T0), satiety: 40 };
    const r = applyEvent(p, { type: 'feed' }, T0);
    expect(r.state.satiety).toBe(70);
    expect(r.state.fedCountToday).toBe(1);
    expect(r.reactions).toEqual(['eat']);
  });

  it('第 4 次喂:无效(防刷)', () => {
    const p = { ...newPet('x', T0), satiety: 40, fedCountToday: 3, lastFedDay: '2026-09-18' };
    const r = applyEvent(p, { type: 'feed' }, T0 + 10 * MIN);
    expect(r.state.satiety).toBe(40);
    expect(r.reactions).toEqual([]);
  });

  it('跨 UTC 日重置次数', () => {
    const p = { ...newPet('x', T0), satiety: 40, fedCountToday: 3, lastFedDay: '2026-09-18' };
    const r = applyEvent(p, { type: 'feed' }, Date.UTC(2026, 8, 19, 1, 0));
    expect(r.state.satiety).toBe(70);
    expect(r.state.fedCountToday).toBe(1);
    expect(r.state.lastFedDay).toBe('2026-09-19');
  });

  it('饱食封顶 100', () => {
    const p = { ...newPet('x', T0), satiety: 90 };
    expect(applyEvent(p, { type: 'feed' }, T0).state.satiety).toBe(100);
  });
});

describe('pet_click(抚摸 +3 心情,每分钟限 1 次)', () => {
  it('首次摸:心情 +3,reactions=[happy]', () => {
    const p = { ...newPet('x', T0), mood: 50 };
    const r = applyEvent(p, { type: 'pet_click' }, T0);
    expect(r.state.mood).toBe(53);
    expect(r.state.lastPetAt).toBe(T0);
    expect(r.reactions).toEqual(['happy']);
  });

  it('冷却期内再摸:无效', () => {
    const p = { ...newPet('x', T0), mood: 50, lastPetAt: T0 };
    const r = applyEvent(p, { type: 'pet_click' }, T0 + 30_000);
    expect(r.state.mood).toBe(50);
    expect(r.reactions).toEqual([]);
  });

  it('冷却期外:生效', () => {
    const p = { ...newPet('x', T0), mood: 50, lastPetAt: T0 };
    expect(applyEvent(p, { type: 'pet_click' }, T0 + MIN).state.mood).toBe(53);
  });
});

describe('gone 守卫与 revive', () => {
  it('出走后 feed/pet_click 全部无效', () => {
    const g = { ...newPet('x', T0), gone: true, satiety: 10 };
    expect(applyEvent(g, { type: 'feed' }, T0).state.satiety).toBe(10);
    expect(applyEvent(g, { type: 'pet_click' }, T0).reactions).toEqual([]);
  });

  it('revive:三围重置 50,gone=false,leaveCount+1,reactions=[revive]', () => {
    const g = { ...newPet('x', T0), gone: true, leaveCount: 0, level: 7, xp: 33 };
    const r = applyEvent(g, { type: 'revive' }, T0 + 100_000);
    expect(r.state).toMatchObject({
      gone: false, leaveCount: 1,
      satiety: 50, mood: 50, health: 50,
      level: 7, xp: 33,               // 等级经验保留(spec §4.3)
      lastSettledAt: T0 + 100_000,    // 重置衰减锚点,防止复活瞬间又被结算死
    });
    expect(r.reactions).toEqual(['revive']);
  });

  it('没出走时 revive 无效', () => {
    const p = newPet('x', T0);
    expect(applyEvent(p, { type: 'revive' }, T0).reactions).toEqual([]);
  });
});
