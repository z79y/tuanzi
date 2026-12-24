/**
 * REQ-018 语义反应到用户动作绑定的纯映射。
 * 只决定本体表现，气泡仲裁与状态机 reaction 保持原语义。
 * @author Claude
 * @date 2026-11-19
 */
import { ActionPlaygroundConfig, PetActionId, PetEvent, Reaction } from '@tuanzi/core';

/**
 * 找出需要被用户偏好替换的动作。
 *
 * @param event 当前状态机事件
 * @param reaction 状态机产出的语义反应
 * @param config 当前动作偏好
 * @returns 命中绑定返回动作 ID；其他事件与附加反应返回 null，继续原动画
 */
export function actionForReaction(
  event: PetEvent,
  reaction: Reaction,
  config: ActionPlaygroundConfig,
): PetActionId | null {
  if (event.type !== 'command_result') return null;
  if (event.ok && event.kind === 'build_test' && reaction === 'happy') return config.testSuccess;
  if (!event.ok && reaction === 'sad') return config.testFailure;
  return null;
}
