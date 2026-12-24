/**
 * 久坐提醒状态机(F1「它陪你一起坐麻了」):无交互时长 + 当前档位 → 动作。
 * 纯函数;档位语义:0 安静 / 1 已打哈欠 / 2 已喊话——只升不降,
 * 喊过就不再复读,直到任何事件(用户互动或编码事件)把档位清零。
 * @author ZHANGYU1507
 * @date 2026-09-30
 */
import { PetConfig, DEFAULT_CONFIG } from '@tuanzi/core';

/** none 无动于衷 / yawn 打哈欠(只演不说) / nudge 喊话(它的需求:陪我起来走走) */
export type BoredomAction = 'none' | 'yawn' | 'nudge';

/**
 * @param idleMs 距上次活动的时长
 * @param stage  当前档位(0/1/2)
 * @param config 数值契约(阈值红线归 DEFAULT_CONFIG)
 * @param enabled F1 用户开关(false = 完全静默)
 */
export function boredomAction(
  idleMs: number,
  stage: number,
  config: PetConfig = DEFAULT_CONFIG,
  enabled = true,
): BoredomAction {
  if (!enabled) return 'none';
  if (idleMs >= config.boredNudgeMs && stage < 2) return 'nudge';
  if (idleMs >= config.boredYawnMs && stage < 1) return 'yawn';
  return 'none';
}
