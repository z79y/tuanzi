/**
 * 惰性结算:不开定时器,读取时按 now - lastSettledAt 一次性结算衰减
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { PetState, PetConfig, DEFAULT_CONFIG, clamp100 } from './types';

const MS_PER_HOUR = 3_600_000;

/** 单次惰性结算的本机运行选项;不属于可移植 PetState。 */
export interface SettleOptions {
  /** REQ-016:true 时只推进时间锚,三维、gone 与 XP 均不随时间变化 */
  vacationMode?: boolean;
}

/**
 * 把状态从 lastSettledAt 结算到 now。
 * NOTE: 健康增减按「结算结束时刻」的饱食/心情条件对整段时间统一施加,
 *       是近似算法(不逐小时回溯拐点)——对电子鸡体验足够准,且保证纯函数。
 * @param state 当前状态(不被修改)
 * @param now   结算目标时刻 ms epoch
 * @param config 数值契约
 * @param options 本机运行选项;休假中只重置锚点,避免恢复时补扣
 * @returns 新状态;健康归零时 gone=true(出走,由 UI 播 leave 动画)
 */
export function settle(
  state: PetState,
  now: number,
  config: PetConfig = DEFAULT_CONFIG,
  options: SettleOptions = {},
): PetState {
  // NOTE: 休假连健康恢复也暂停,保证「三维不随时间变化」;主动事件仍走 applyEvent 改状态。
  // 时钟回拨时锚点只能停住，不能倒退，否则关闭休假后会把已跨过的区间重复衰减。
  if (options.vacationMode === true) {
    return { ...state, lastSettledAt: Math.max(now, state.lastSettledAt) };
  }
  const hours = Math.max(0, (now - state.lastSettledAt) / MS_PER_HOUR);
  const s: PetState = {
    ...state,
    satiety: clamp100(state.satiety - config.satietyDecayPerHour * hours),
    mood: clamp100(state.mood - config.moodDecayPerHour * hours),
    lastSettledAt: now,
  };
  const starving = s.satiety <= 0 || s.mood <= 0;
  const recovering = s.satiety > 50 && s.mood > 50;
  if (starving) {
    s.health = clamp100(s.health - config.healthDecayPerHour * hours);
  } else if (recovering) {
    s.health = clamp100(s.health + config.healthRegenPerHour * hours);
  }
  if (s.health <= 0) s.gone = true;
  return s;
}

/**
 * 处理休假开关边界:开启前结清经典模式,关闭时按休假规则只换锚点。
 * 相同开关重复保存返回原对象,避免无意义持久化;XP、去重表和互动冷却一律原样保留。
 *
 * @param state 当前宠物状态
 * @param now 用户切换发生时刻 ms epoch
 * @param previousVacationMode 切换前的本机休假开关
 * @param nextVacationMode 即将生效的本机休假开关
 * @param config 数值契约
 * @returns 切换边界结算后的状态;开关未变时返回原引用
 */
export function settleVacationChange(
  state: PetState,
  now: number,
  previousVacationMode: boolean,
  nextVacationMode: boolean,
  config: PetConfig = DEFAULT_CONFIG,
): PetState {
  if (previousVacationMode === nextVacationMode) return state;
  // 开关边界同样保持锚点单调；经典模式直接调用 settle 的既有语义不在此处扩散修改。
  const boundaryNow = Math.max(now, state.lastSettledAt);
  return settle(state, boundaryNow, config, { vacationMode: previousVacationMode });
}

/** 惰性结算阈值穿越档(REQ-001 R5):leave 饿扁 > satiety_sos 求救 > satiety_warn 提醒 */
export type SettleCrossing = 'leave' | 'satiety_sos' | 'satiety_warn';

/**
 * 检测一次 settle 前后最值得播报的一档阈值穿越;无穿越返回 null。
 * 只报下行穿越(前值 > 阈值且新值 ≤ 阈值),上行静默;一次结算最多一档,饿扁压过饥饿档
 * (一步从 70 掉到 5 只报 SOS,warn 不补)。
 * @param prev 结算前状态
 * @param next 结算后状态
 * @param config 数值契约(阈值红线归 DEFAULT_CONFIG)
 */
export function detectSettleCrossing(
  prev: PetState,
  next: PetState,
  config: PetConfig = DEFAULT_CONFIG,
): SettleCrossing | null {
  if (!prev.gone && next.gone) return 'leave';
  if (prev.satiety > config.satietySosThreshold && next.satiety <= config.satietySosThreshold) {
    return 'satiety_sos';
  }
  if (prev.satiety > config.satietyWarnThreshold && next.satiety <= config.satietyWarnThreshold) {
    return 'satiety_warn';
  }
  return null;
}
