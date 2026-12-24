/**
 * 成长规则单测:升级费用 xpForLevel、进化阶段 stageForLevel、addXp
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { describe, it, expect } from 'vitest';
import { newPet } from '../src/types';
import { xpForLevel, stageForLevel, addXp } from '../src/progress';

describe('xpForLevel(spec:升级所需 = 等级×20,Lv.0 保底 20)', () => {
  it('各等级费用', () => {
    expect(xpForLevel(0)).toBe(20);  // 0→1
    expect(xpForLevel(1)).toBe(20);  // 1→2
    expect(xpForLevel(2)).toBe(40);  // 2→3
    expect(xpForLevel(14)).toBe(280);
  });
});

describe('stageForLevel(水滴 Lv.0-4 / 团子 Lv.5-14 / 巨兽 Lv.15+)', () => {
  it('边界', () => {
    expect(stageForLevel(0)).toBe('droplet');
    expect(stageForLevel(4)).toBe('droplet');
    expect(stageForLevel(5)).toBe('dango');
    expect(stageForLevel(14)).toBe('dango');
    expect(stageForLevel(15)).toBe('beast');
  });
});

describe('addXp', () => {
  it('跨级连升:+220 XP 从 Lv.0 到 Lv.5 进化成团子', () => {
    const r = addXp(newPet('x', 0), 220);
    expect(r.state.level).toBe(5);
    expect(r.state.xp).toBe(0); // 20+20+40+60+80 正好扣完
    expect(r.state.stage).toBe('dango');
    expect(r.leveledUp).toBe(true);
    expect(r.evolved).toBe(true);
  });

  it('未满级:leveledUp=false,stage 不变', () => {
    const r = addXp(newPet('x', 0), 10);
    expect(r.state).toMatchObject({ level: 0, xp: 10, stage: 'droplet' });
    expect(r.leveledUp).toBe(false);
    expect(r.evolved).toBe(false);
  });

  it('生病(health<50)冻结 XP:只攒不加?不——直接冻结,事件白来', () => {
    const sick = { ...newPet('x', 0), health: 49 };
    const r = addXp(sick, 100);
    expect(r.state.xp).toBe(0);
    expect(r.state.level).toBe(0);
  });

  it('health=50 不冻结(边界:冻结条件是 <50)', () => {
    const borderline = { ...newPet('x', 0), health: 50 };
    const r = addXp(borderline, 25);
    expect(r.state.level).toBe(1);
    expect(r.state.xp).toBe(5);
  });
});
