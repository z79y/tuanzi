/**
 * 经验值 / 升级 / 进化规则(spec §4.2、§4.4)
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { PetState, PetConfig, DEFAULT_CONFIG, EvolutionStage, BEAST_MIN_LEVEL } from './types';

/**
 * 从 level 升到 level+1 所需 XP
 * NOTE: spec 公式是 level×20,但 Lv.0 会得出 0(死循环),故 Lv.0 保底 20
 */
export function xpForLevel(level: number, config: PetConfig = DEFAULT_CONFIG): number {
  return Math.max(level, 1) * config.xpPerLevelFactor;
}

/** 等级 → 进化阶段:水滴 Lv.0-4,团子 Lv.5-14,巨兽 Lv.15+ */
export function stageForLevel(level: number): EvolutionStage {
  if (level >= BEAST_MIN_LEVEL) return 'beast';
  if (level >= 5) return 'dango';
  return 'droplet';
}

export interface XpResult {
  state: PetState;
  leveledUp: boolean;
  evolved: boolean;
}

/**
 * 加经验并结算连升/进化。健康 < sickThreshold 时 XP 冻结(spec §4.1)。
 * @param amount 必须为正数;调用方负责按事件类型算好数值
 */
export function addXp(
  state: PetState,
  amount: number,
  config: PetConfig = DEFAULT_CONFIG,
): XpResult {
  if (state.health < config.sickThreshold) {
    return { state, leveledUp: false, evolved: false };
  }
  const s = { ...state, xp: state.xp + amount };
  const stageBefore = s.stage;
  let leveledUp = false;
  while (s.xp >= xpForLevel(s.level, config)) {
    s.xp -= xpForLevel(s.level, config);
    s.level += 1;
    leveledUp = true;
  }
  s.stage = stageForLevel(s.level);
  return { state: s, leveledUp, evolved: s.stage !== stageBefore };
}
