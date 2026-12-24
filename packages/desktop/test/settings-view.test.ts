/**
 * 功能面板视图渲染(纯逻辑 seam):DOM 写值/列表渲染回调注入,测试不建真实 DOM
 * @author ZHANGYU1507
 * @date 2026-10-19
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, DEFAULT_TUANZI_CONFIG, freshDailyStats } from '@tuanzi/core';
import type { FeatureSnapshot } from '../src/window-bus';

/** 动态加载视图模块,红阶段缺模块表现为断言失败 */
async function loadView(): Promise<typeof import('../src/settings-view') | null> {
  return import('../src/settings-view').catch(() => null);
}

/** 最小快照:只关心本测试的字段 */
function snapshot(overrides: Partial<FeatureSnapshot> = {}): FeatureSnapshot {
  return {
    revision: 1,
    boredom: {
      enabled: true,
      stage: 0,
      lastActivityAt: 10_000,
      paused: null,
      yawnMs: DEFAULT_CONFIG.boredYawnMs,
      nudgeMs: DEFAULT_CONFIG.boredNudgeMs,
    },
    sessions: { count: null, readAt: 10_000 },
    autoExit: { enabled: true, idleMs: DEFAULT_CONFIG.autoExitIdleMs },
    autoWake: { enabled: false },
    vacation: { enabled: true },
    focus: { focusing: true, until: 70_000 },
    dailyStats: freshDailyStats('2026-10-19'),
    memos: [{ id: 2, text: '带伞', createdAt: 1 }],
    shortcuts: { builtin: ['lock_screen', 'sleep'], apps: { 微信: 'WeChat' } },
    dataManagement: { chatEntries: 4, memoEntries: 1, memoryEntries: 2, companionUnlocks: 0 },
    ...overrides,
  };
}

describe('renderFeatureSnapshot(F1-F6 统一面板)', () => {
  it('渲染六项状态;F2 null 显示未知;F1/F3 倒计时按当前时间格式化', async () => {
    const view = await loadView();
    expect(view).not.toBeNull();
    const target = {
      f1Enabled: { checked: false },
      f1Countdown: { textContent: '' },
      f2Count: { textContent: '' },
      autoExitEnabled: { checked: false },
      autoWakeEnabled: { checked: true },
      vacationEnabled: { checked: false },
      vacationStatus: { textContent: '' },
      f3Status: { textContent: '' },
      f3Remaining: { textContent: '' },
      f4Stats: { textContent: '' },
      renderMemos: vi.fn(),
      renderApps: vi.fn(),
    };
    const s = snapshot();
    s.dailyStats = { ...s.dailyStats, sessions: 2, codeLines: 42, buildTestOk: 3, commandFail: 1 };
    view!.renderFeatureSnapshot(s, target, 20_000);

    expect(target.f1Enabled.checked).toBe(true);
    expect(target.f1Countdown.textContent).toBe(DEFAULT_CONFIG.boredYawnMs === 0 ? '0 秒' : '44 分 50 秒');
    expect(target.f2Count.textContent).toBe('未知');
    expect(target.autoExitEnabled.checked).toBe(true);
    // REQ-019:自动唤醒勾选态以主窗快照为准,覆盖设置窗本地初值
    expect(target.autoWakeEnabled.checked).toBe(false);
    expect(target.vacationEnabled.checked).toBe(true);
    expect(target.vacationStatus.textContent).toBe('休假中');
    expect(target.f3Status.textContent).toBe('专注中');
    expect(target.f3Remaining.textContent).toBe('50 秒');
    expect(target.f4Stats.textContent).toBe('会话 2 · 代码 42 行 · 构建测试 3 次 · 失败 1 次');
    expect(target.renderMemos).toHaveBeenCalledWith(s.memos);
    expect(target.renderApps).toHaveBeenCalledWith(s.shortcuts.apps);
  });

  it('旧 revision 不回填新面板', async () => {
    const view = await loadView();
    expect(view).not.toBeNull();
    expect(view!.shouldApplySnapshot(2, 1)).toBe(false);
    expect(view!.shouldApplySnapshot(2, 2)).toBe(true);
  });

  it('快照内容未变时:不重建备忘/App 列表,也不回写 F1 勾选态', async () => {
    const view = await loadView();
    expect(view).not.toBeNull();
    let checkboxWrites = 0;
    const f1Enabled = {
      get checked() { return true; },
      set checked(_value: boolean) { checkboxWrites += 1; },
    };
    const target = {
      f1Enabled,
      f1Countdown: { textContent: '' },
      f2Count: { textContent: '' },
      autoExitEnabled: { checked: false },
      autoWakeEnabled: { checked: true },
      vacationEnabled: { checked: false },
      vacationStatus: { textContent: '' },
      f3Status: { textContent: '' },
      f3Remaining: { textContent: '' },
      f4Stats: { textContent: '' },
      renderMemos: vi.fn(),
      renderApps: vi.fn(),
    };
    const first = snapshot();
    view!.renderFeatureSnapshot(first, target, 20_000);
    expect(checkboxWrites).toBe(1);
    expect(target.renderMemos).toHaveBeenCalledTimes(1);
    expect(target.renderApps).toHaveBeenCalledTimes(1);

    const second = { ...first, revision: 2 };
    view!.renderFeatureSnapshot(second, target, 21_000, first);
    expect(checkboxWrites).toBe(1);
    expect(target.renderMemos).toHaveBeenCalledTimes(1);
    expect(target.renderApps).toHaveBeenCalledTimes(1);
  });
});
