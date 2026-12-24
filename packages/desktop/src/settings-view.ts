/**
 * 功能面板视图渲染(纯逻辑 seam):把主窗快照写到视图目标;
 * DOM 节点与列表渲染回调由 settings-window.ts 注入,测试不需要真实 WebView。
 * @author ZHANGYU1507
 * @date 2026-10-19
 */
import { Memo } from '@tuanzi/core';
import {
  boredomCountdownMs,
  focusRemainingMs,
  formatDurationMs,
  sessionCountLabel,
} from './settings-model';
import { FeatureSnapshot } from './window-bus';

/** 功能面板视图目标:文本/勾选节点用最小结构,列表用回调隔离 DOM 细节 */
export interface FeatureViewTarget {
  f1Enabled: { checked: boolean };
  f1Countdown: { textContent: string };
  f2Count: { textContent: string };
  autoExitEnabled: { checked: boolean };
  autoWakeEnabled: { checked: boolean };
  vacationEnabled: { checked: boolean };
  vacationStatus: { textContent: string };
  f3Status: { textContent: string };
  f3Remaining: { textContent: string };
  f4Stats: { textContent: string };
  renderMemos: (memos: Memo[]) => void;
  renderApps: (apps: Record<string, string>) => void;
}

/** 备忘列表浅比较:id/text/createdAt 全同才算没变 */
function sameMemos(a: Memo[], b: Memo[]): boolean {
  return a.length === b.length && a.every((m, i) => {
    const other = b[i];
    return other?.id === m.id && other.text === m.text && other.createdAt === m.createdAt;
  });
}

/** App 白名单浅比较:条目数与每个值都相同才算没变 */
function sameApps(a: Record<string, string>, b: Record<string, string>): boolean {
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  return ak.length === bk.length && ak.every((k) => b[k] === a[k]);
}

/**
 * 渲染 F1-F6 快照;列表复制后再交给视图,防调用方改快照。
 * previous 存在时做差异渲染,快照心跳不得冲掉用户正在编辑的输入框。
 * @param snapshot 主窗最新快照
 * @param target   视图目标
 * @param now      当前时间 ms
 * @param previous 上一次已应用的快照
 */
export function renderFeatureSnapshot(
  snapshot: FeatureSnapshot,
  target: FeatureViewTarget,
  now: number,
  previous?: FeatureSnapshot,
): void {
  if (!previous || previous.boredom.enabled !== snapshot.boredom.enabled) {
    target.f1Enabled.checked = snapshot.boredom.enabled;
  }
  target.f1Countdown.textContent = snapshot.boredom.paused
    ? '暂停中'
    : snapshot.boredom.enabled
      ? formatDurationMs(boredomCountdownMs(snapshot.boredom, now))
      : '已关闭';
  target.f2Count.textContent = sessionCountLabel(snapshot.sessions.count);
  if (!previous || previous.autoExit.enabled !== snapshot.autoExit.enabled) {
    target.autoExitEnabled.checked = snapshot.autoExit.enabled;
  }
  if (!previous || previous.autoWake.enabled !== snapshot.autoWake.enabled) {
    target.autoWakeEnabled.checked = snapshot.autoWake.enabled;
  }
  if (!previous || previous.vacation.enabled !== snapshot.vacation.enabled) {
    target.vacationEnabled.checked = snapshot.vacation.enabled;
  }
  target.vacationStatus.textContent = snapshot.vacation.enabled ? '休假中' : '未休假';
  target.f3Status.textContent = snapshot.focus.focusing ? '专注中' : '未专注';
  target.f3Remaining.textContent = formatDurationMs(focusRemainingMs(snapshot.focus.until, now));
  const s = snapshot.dailyStats;
  target.f4Stats.textContent = `会话 ${s.sessions} · 代码 ${s.codeLines} 行 · 构建测试 ${s.buildTestOk} 次 · 失败 ${s.commandFail} 次`;
  if (!previous || !sameMemos(previous.memos, snapshot.memos)) {
    target.renderMemos(snapshot.memos.map((m) => ({ ...m })));
  }
  if (!previous || !sameApps(previous.shortcuts.apps, snapshot.shortcuts.apps)) {
    target.renderApps({ ...snapshot.shortcuts.apps });
  }
}

/** 快照闸门:只接受不旧于当前 revision 的快照,防异步旧快照回填 */
export function shouldApplySnapshot(currentRevision: number, incomingRevision: number): boolean {
  return incomingRevision >= currentRevision;
}
