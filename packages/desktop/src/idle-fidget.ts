/**
 * 闲置小动作挑选(REQ-009):纯函数——闲置达标播一个、不与上次重复;深夜打瞌睡判定
 * @author ZHANGYU1507
 * @date 2026-10-27
 */

/** 闲置多久播小动作(毫秒) */
export const FIDGET_IDLE_MS = 90_000;
/** 深夜阈值:此时刻(含)以后才算「深夜」 */
export const SLEEPY_HOUR = 23;
/** 深夜闲置多久进打瞌睡(毫秒) */
export const SLEEPY_IDLE_MS = 600_000;

export type IdleFidget = 'look' | 'hop' | 'none';

/**
 * 挑一个闲置小动作。
 * @param idleMs 当前闲置毫秒数
 * @param _hour 保留参数:小时不参与小动作挑选(只参与打瞌睡),留着对齐 shouldSleepy 签名
 * @param last 上次播的动作(防连续重复)
 * @param rng 随机源(注入便于测试)
 * @returns 要播的动作;'none' = 不播
 */
export function pickIdleFidget(
  idleMs: number,
  _hour: number,
  last: IdleFidget,
  rng: () => number = Math.random,
): IdleFidget {
  if (idleMs < FIDGET_IDLE_MS) return 'none';
  const pool = (['look', 'hop'] as const).filter((f) => f !== last);
  return pool[Math.floor(rng() * pool.length)]!;
}

/**
 * 是否进入打瞌睡:深夜(23 点后,含凌晨 0-6 点)且闲置够久。
 * @param idleMs 当前闲置毫秒数
 * @param hourOfDay 当前小时 0-23
 */
export function shouldSleepy(idleMs: number, hourOfDay: number): boolean {
  const lateNight = hourOfDay >= SLEEPY_HOUR || hourOfDay < 6;
  return lateNight && idleMs >= SLEEPY_IDLE_MS;
}
