/**
 * REQ-013 唤醒 CLI 报告：将结构化准备/激活事实转成稳定、可直接转述的中文输出。
 * 新增文案留在插件侧，避免为首启观察越界修改 core 文案库。
 *
 * @author Claude
 * @date 2026-11-18
 */
import { WAKE_TOOL_LINES } from '@tuanzi/core';
import { join } from 'node:path';
import type { ActivationObservation } from './activation';
import type { BootstrapPhase, BootstrapStatus } from './bootstrap-status';
import type { WakeResult } from './wake';

export interface WakeReportInput {
  result: WakeResult;
  /** 唤醒动作之后读取到的最新准备进度；无首次准备时可为 null。 */
  status: BootstrapStatus | null;
  /** 现有 wake 锁是否仍判活，用于区分后台运行与可重试终态。 */
  lockActive: boolean;
  observation: ActivationObservation;
  tuanziDir: string;
}

const PHASE_LABELS: Record<BootstrapPhase, string> = {
  checking: '检查环境',
  'installing-rust': '准备 Rust',
  'installing-deps': '安装 npm 依赖',
  compiling: '编译桌面端',
  'waiting-desktop': '等待桌面心跳',
  ready: '桌面已就绪（ready）',
  failed: '准备失败',
};

/** 输出失败阶段、短原因与恢复动作；完整命令细节仍只留在 bootstrap.log。 */
function formatFailure(status: BootstrapStatus, logPath: string): string {
  const failedPhase = status.failedPhase ?? 'checking';
  return [
    '【首次准备失败】',
    `失败阶段：${PHASE_LABELS[failedPhase]}`,
    `原因：${status.message}`,
    `日志：${logPath}`,
    '恢复：修复外部原因后再次执行 /tuanzi 即可继续；已成功阶段会自动跳过，不会并发安装。',
  ].join('\n');
}

/** 输出进行中阶段与最近更新时间，避免把长时间编译误读为卡死。 */
function formatProgress(status: BootstrapStatus, lockActive: boolean, logPath: string): string {
  return [
    '【首次准备进度】',
    `当前阶段：${PHASE_LABELS[status.phase]}`,
    `任务状态：${lockActive ? '后台运行中；重复执行不会启动第二份准备任务' : '任务未运行，可再次执行 /tuanzi 继续'}`,
    `最近进度：${new Date(status.updatedAt).toISOString()}`,
    `说明：${status.message}`,
    `日志：${logPath}`,
  ].join('\n');
}

/**
 * 格式化激活观察，ready 只代表当前心跳，activated 只代表此前已有真实编码消费证据。
 *
 * @param observation 激活观察快照
 * @returns 可直接附加到 MCP 状态或唤醒结果后的多行文本
 * @throws 无；仅格式化已校验的结构化输入
 */
export function formatActivationStatus(observation: ActivationObservation): string {
  const lines = [
    '【激活观察】',
    `ready：${observation.ready ? '是（桌面心跳已确认）' : '否（桌面未运行或心跳尚未确认）'}`,
    `activated：${observation.activated ? '是（已观察到首次真实编码反馈）' : '否'}`,
  ];
  if (observation.activated) {
    lines.push('编码事件：首次反馈已记录；本地观察，无远程统计。');
  } else if (observation.eventPending && !observation.ready) {
    lines.push('编码事件：已收到编码事件，但桌面未运行，等待唤醒后消费。');
  } else if (observation.eventPending) {
    lines.push('编码事件：已收到编码事件，等待桌面消费与可见反馈。');
  } else {
    lines.push('编码事件：当前未观察到待消费事件；若刚刚写过代码，可能正在结算，请稍后再查。');
  }
  return lines.join('\n');
}

/**
 * 组装唤醒结果、准备进度、一次性引导与激活观察。
 *
 * @param input 唤醒及唤醒后的最新本地事实
 * @returns 完整 CLI 文本；ready 永远不会被写成 activated
 * @throws 无；仅格式化已校验的结构化输入
 */
export function formatWakeReport(input: WakeReportInput): string {
  const logPath = join(input.tuanziDir, 'bootstrap.log');
  // wake 返回后 bootstrap 可能刚好完成：最新 ready + 心跳优先于上一拍 preparing，禁止同屏自相矛盾。
  const settledReady = input.result === 'preparing' && input.status?.phase === 'ready' && input.observation.ready;
  const readyButOffline =
    input.result === 'preparing' && input.status?.phase === 'ready' && !input.observation.ready && !input.lockActive;
  const headline = settledReady ? 'already' : readyButOffline ? 'failed' : input.result;
  const parts: string[] = [WAKE_TOOL_LINES[headline]];
  if (input.result === 'preparing' && !settledReady) {
    if (input.status?.phase === 'ready') {
      parts.push([
        '【首次准备进度】',
        '当前阶段：等待桌面心跳确认',
        `任务状态：${input.lockActive ? '后台运行中；重复执行不会启动第二份准备任务' : '准备任务已结束，桌面心跳未确认；可再次执行 /tuanzi 唤醒'}`,
        `日志：${logPath}`,
      ].join('\n'));
    } else if (input.status?.phase === 'failed') {
      if (input.lockActive) {
        const failedPhase = input.status.failedPhase ?? 'checking';
        parts.push([
          '【继续首次准备】',
          `上次失败：${PHASE_LABELS[failedPhase]}——${input.status.message}`,
          '当前阶段：重新检查环境（新任务已拉起，进度稍后刷新）',
          `任务状态：后台运行中；重复执行不会启动第二份准备任务`,
          `日志：${logPath}`,
        ].join('\n'));
      } else {
        parts.push(formatFailure(input.status, logPath));
      }
    } else if (input.status) {
      parts.push(formatProgress(input.status, input.lockActive, logPath));
    } else {
      parts.push([
        '【首次准备进度】',
        '当前阶段：检查环境（后台任务已拉起，进度稍后刷新）',
        '任务状态：后台运行中；重复执行不会启动第二份准备任务',
        `日志：${logPath}`,
      ].join('\n'));
    }
  } else if (input.result === 'failed' && input.status?.phase === 'failed') {
    parts.push(formatFailure(input.status, logPath));
  }

  if (input.observation.guide) {
    parts.push([
      '【首次引导】',
      '1. 团子已经上桌，可右键查看状态或喂食。',
      '2. 回到终端继续写代码，团子会对真实编码活动作出反应。',
      '3. 在 Claude Code 中以「团子」开头可与它互动。',
    ].join('\n'));
  }
  parts.push(formatActivationStatus(input.observation));
  return parts.join('\n\n');
}
