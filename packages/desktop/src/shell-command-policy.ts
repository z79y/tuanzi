/**
 * Shell 命令来源安全策略：Agent 只读白名单直跑，其余 Agent 命令逐条确认；
 * 手动命令继续使用 shellTrust 永久豁免。
 * @author Claude
 * @date 2026-11-26
 */
import { isAgentReadOnlyCommand } from '@tuanzi/core';
/** 命令来源；只有用户在聊天窗明确输入的命令属于 manual。 */
export type ShellCommandOrigin = 'manual' | 'agent';

/** 安全策略输入；blacklisted 由 core 的唯一黑名单判定提供。 */
export interface ShellCommandPolicyInput {
  origin: ShellCommandOrigin;
  /** 完整命令原文；Agent 路径据此做保守只读白名单判定。 */
  command: string;
  /** 设置窗的手动 Shell 永久豁免开关，不扩大 Agent 的只读白名单。 */
  shellTrust: boolean;
  blacklisted: boolean;
}

/** deny=直接拒绝；confirm=建立一次性人工确认闸；run=允许立即执行。 */
export type ShellCommandDecision = 'deny' | 'confirm' | 'run';

/**
 * 判定命令进入执行链前的安全动作。
 *
 * @param input 命令来源、命令原文、手动豁免配置与黑名单结果
 * @returns 黑名单优先拒绝；Agent 仅只读白名单直跑，其余确认；手动命令按 shellTrust 决定
 */
export function decideShellCommand(input: ShellCommandPolicyInput): ShellCommandDecision {
  if (input.blacklisted) return 'deny';
  // NOTE: RUN 来自模型输出；豁免只给完整匹配白名单的命令，未知命令一律回到人工确认。
  if (input.origin === 'agent') return isAgentReadOnlyCommand(input.command) ? 'run' : 'confirm';
  return input.shellTrust ? 'run' : 'confirm';
}
