/**
 * 功能面板快照与配置合并模型(纯逻辑):F1-F6 展示不直接碰业务文件
 * @author ZHANGYU1507
 * @date 2026-10-19
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, DEFAULT_TUANZI_CONFIG, ActionPlaygroundConfig } from '@tuanzi/core';
import * as bus from '../src/window-bus';

/** 动态加载模型,红阶段缺模块表现为断言失败 */
async function loadModel(): Promise<typeof import('../src/settings-model') | null> {
  return import('../src/settings-model').catch(() => null);
}

describe('settings-model(F1/F3/F2 展示模型)', () => {
  it('F1 按阶段算下一提醒倒计时;关闭/暂停/已喊话不再倒计时', async () => {
    const model = await loadModel();
    expect(model).not.toBeNull();
    const at = 1_000_000;
    expect(model!.boredomCountdownMs({ enabled: true, stage: 0, lastActivityAt: at, paused: null }, at + 1_000))
      .toBe(DEFAULT_CONFIG.boredYawnMs - 1_000);
    expect(model!.boredomCountdownMs({ enabled: true, stage: 1, lastActivityAt: at, paused: null }, at))
      .toBe(DEFAULT_CONFIG.boredNudgeMs);
    expect(model!.boredomCountdownMs({ enabled: false, stage: 0, lastActivityAt: at, paused: null }, at)).toBeNull();
    expect(model!.boredomCountdownMs({ enabled: true, stage: 2, lastActivityAt: at, paused: null }, at)).toBeNull();
    expect(model!.boredomCountdownMs({ enabled: true, stage: 0, lastActivityAt: at, paused: 'focusing' }, at)).toBeNull();
  });

  it('F3 剩余时间按 focusUntil 计算;不专注为 null,过期钳 0', async () => {
    const model = await loadModel();
    expect(model).not.toBeNull();
    expect(model!.focusRemainingMs(2_000, 1_000)).toBe(1_000);
    expect(model!.focusRemainingMs(1_000, 2_000)).toBe(0);
    expect(model!.focusRemainingMs(null, 2_000)).toBeNull();
  });

  it('F2 null 显示未知,绝不伪装成 0', async () => {
    const model = await loadModel();
    expect(model).not.toBeNull();
    expect(model!.sessionCountLabel(null)).toBe('未知');
    expect(model!.sessionCountLabel(0)).toBe('0');
    expect(model!.sessionCountLabel(3)).toBe('3');
  });

  it('倒计时格式化:不足一分显秒,超过一分显分;null 显示占位', async () => {
    const model = await loadModel();
    expect(model).not.toBeNull();
    expect(model!.formatDurationMs(null)).toBe('—');
    expect(model!.formatDurationMs(45_000)).toBe('45 秒');
    expect(model!.formatDurationMs(65_000)).toBe('1 分 5 秒');
  });
});

describe('功能面板窗间契约与命令校验', () => {
  it('提供全量快照与功能命令事件名', () => {
    expect((bus as { EV_FEATURE_SNAPSHOT?: string }).EV_FEATURE_SNAPSHOT).toBe('tuanzi:feature-snapshot');
    expect((bus as { EV_FEATURE_COMMAND?: string }).EV_FEATURE_COMMAND).toBe('tuanzi:feature-command');
  });

  it('normalizeFeatureCommand:合法命令透传,专注分钟钳 1-180', async () => {
    const model = await loadModel();
    expect(model).not.toBeNull();
    expect(model!.normalizeFeatureCommand({ kind: 'focus-start', minutes: 999 }))
      .toEqual({ kind: 'focus-start', minutes: 180 });
    expect(model!.normalizeFeatureCommand({ kind: 'memo-add', text: ' 带伞 ' }))
      .toEqual({ kind: 'memo-add', text: '带伞' });
    expect(model!.normalizeFeatureCommand({ kind: 'config-patch', patch: { boredomEnabled: false } }))
      .toEqual({ kind: 'config-patch', patch: { boredomEnabled: false } });
    expect(model!.normalizeFeatureCommand({ kind: 'config-patch', patch: { autoExitEnabled: false } }))
      .toEqual({ kind: 'config-patch', patch: { autoExitEnabled: false } });
    expect(model!.normalizeFeatureCommand({ kind: 'config-patch', patch: { vacationMode: true } }))
      .toEqual({ kind: 'config-patch', patch: { vacationMode: true } });
    expect(model!.normalizeFeatureCommand({ kind: 'config-patch', patch: { autoWake: true } }))
      .toEqual({ kind: 'config-patch', patch: { autoWake: true } });
    // 非布尔 autoWake 不得穿透；单独提交坏值时整条命令拒收
    expect(model!.normalizeFeatureCommand({ kind: 'config-patch', patch: { autoWake: 'yes' } })).toBeNull();
  });

  it('normalizeFeatureCommand:坏 kind、空备忘、坏 id 一律拒收', async () => {
    const model = await loadModel();
    expect(model).not.toBeNull();
    expect(model!.normalizeFeatureCommand({ kind: 'hack' })).toBeNull();
    expect(model!.normalizeFeatureCommand({ kind: 'memo-add', text: '   ' })).toBeNull();
    expect(model!.normalizeFeatureCommand({ kind: 'memo-delete', id: -1 })).toBeNull();
    expect(model!.normalizeFeatureCommand(null)).toBeNull();
  });
});

describe('mergeFeatureConfigPatch(功能面板配置 patch)', () => {
  it('只改 boredomEnabled 时保留大脑/shellTrust/repoPath/autoWake/skin 与旧 apps', async () => {
    const model = await loadModel();
    expect(model).not.toBeNull();
    const current = {
      ...DEFAULT_TUANZI_CONFIG,
      brain: 'claude-code' as const,
      shellTrust: true,
      repoPath: '/repo',
      autoWake: true,
      shortcuts: { apps: { 微信: 'WeChat' } },
    };
    expect(model!.mergeFeatureConfigPatch(current, { boredomEnabled: false })).toEqual({
      ...current,
      boredomEnabled: false,
    });
  });

  it('只改 autoExitEnabled 时保留久坐开关和其他完整配置', async () => {
    const model = await loadModel();
    expect(model).not.toBeNull();
    const current = {
      ...DEFAULT_TUANZI_CONFIG,
      boredomEnabled: false,
      shellTrust: true,
      repoPath: '/repo',
    };
    expect(model!.mergeFeatureConfigPatch(current, { autoExitEnabled: false })).toEqual({
      ...current,
      autoExitEnabled: false,
    });
  });

  it('REQ-019:autoWake 开关独立合并,不影响大脑/repoPath 等其他配置', async () => {
    const model = await loadModel();
    const current = {
      ...DEFAULT_TUANZI_CONFIG,
      brain: 'claude-code' as const,
      repoPath: '/repo',
      shellTrust: true,
    };
    expect(model!.mergeFeatureConfigPatch(current, { autoWake: true })).toEqual({
      ...current,
      autoWake: true,
    });
    expect(model!.mergeFeatureConfigPatch({ ...current, autoWake: true }, { autoWake: false })).toEqual({
      ...current,
      autoWake: false,
    });
    expect(model!.mergeFeatureConfigPatch({ ...current, autoWake: true }, {})).toEqual({
      ...current,
      autoWake: true,
    });
  });

  it('REQ-016:休假开关独立合并,不影响其他本机配置', async () => {
    const model = await loadModel();
    const current = {
      ...DEFAULT_TUANZI_CONFIG,
      boredomEnabled: false,
      shellTrust: true,
      repoPath: '/repo',
    };
    expect(model!.mergeFeatureConfigPatch(current, { vacationMode: true })).toEqual({
      ...current,
      vacationMode: true,
    });
    expect(model!.mergeFeatureConfigPatch({ ...current, vacationMode: true }, {})).toEqual({
      ...current,
      vacationMode: true,
    });
  });

  it('缺省 shortcuts 表示保留;显式空 apps 表示清空白名单', async () => {
    const model = await loadModel();
    expect(model).not.toBeNull();
    const current = {
      ...DEFAULT_TUANZI_CONFIG,
      boredomEnabled: false,
      shortcuts: { apps: { 微信: 'WeChat' } },
    };
    expect(model!.mergeFeatureConfigPatch(current, {}).shortcuts?.apps).toEqual({ 微信: 'WeChat' });
    expect(model!.mergeFeatureConfigPatch(current, { shortcuts: { apps: {} } }).shortcuts?.apps).toEqual({});
  });

  it('REQ-011:仓库与最近备份时间可独立合并,未提及字段保留', async () => {
    const model = await loadModel();
    const current = {
      ...DEFAULT_TUANZI_CONFIG,
      backup: { githubRepository: 'alice/old', lastGitHubBackupAt: 100 },
    };
    const command = model!.normalizeFeatureCommand({
      kind: 'config-patch', patch: { backup: { githubRepository: 'alice/new' } },
    });
    expect(command).toEqual({ kind: 'config-patch', patch: { backup: { githubRepository: 'alice/new' } } });
    expect(model!.mergeFeatureConfigPatch(current, { backup: { lastGitHubBackupAt: 200 } }).backup)
      .toEqual({ githubRepository: 'alice/old', lastGitHubBackupAt: 200 });
  });

  it('REQ-018:动作点击命令只接受动作白名单,未知 ID 静默丢弃', async () => {
    const model = await loadModel();
    expect(model!.normalizeFeatureCommand({ kind: 'action-play', action: 'dance' }))
      .toEqual({ kind: 'action-play', action: 'dance' });
    expect(model!.normalizeFeatureCommand({ kind: 'action-play', action: 'not-an-action' })).toBeNull();
  });

  it('REQ-018:动作配置经命令校验与合并后保留，未提及动作时沿用旧偏好', async () => {
    const model = await loadModel();
    const actions: ActionPlaygroundConfig = {
      doubleClickMode: 'random',
      doubleClickOrder: ['bubble', 'spin', 'happy', 'sad', 'wiggle', 'bow', 'dance', 'shy', 'sneeze', 'backflip'],
      testSuccess: 'dance',
      testFailure: 'sneeze',
    };
    const command = model!.normalizeFeatureCommand({ kind: 'config-patch', patch: { actions } });
    expect(command?.kind).toBe('config-patch');
    const merged = model!.mergeFeatureConfigPatch(DEFAULT_TUANZI_CONFIG, { actions });
    expect(merged.actions).toEqual(actions);
    expect(model!.mergeFeatureConfigPatch(merged, {}).actions).toEqual(actions);
  });
});

describe('App 选择器候选模型', () => {
  const apps = [
    { name: 'WeChat', path: '/Applications/WeChat.app' },
    { name: 'Safari', path: '/System/Applications/Safari.app' },
    { name: 'Warp', path: '/Applications/Warp.app' },
  ];

  it('默认昵称取应用名;昵称撞车自动追加 2/3', async () => {
    const model = await loadModel();
    expect(model).not.toBeNull();
    expect(model!.uniqueAppNickname('WeChat', {})).toBe('WeChat');
    expect(model!.uniqueAppNickname('WeChat', { WeChat: 'WeChat' })).toBe('WeChat 2');
    expect(model!.uniqueAppNickname('WeChat', { WeChat: 'WeChat', 'WeChat 2': 'WeChat' })).toBe('WeChat 3');
  });

  it('搜索按名称/路径大小写不敏感;同一应用即使换了昵称也标已添加', async () => {
    const model = await loadModel();
    expect(model).not.toBeNull();
    const candidates = model!.appCandidates(apps, 'wechat', { 微信: 'WeChat' });
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ name: 'WeChat', added: true, nickname: 'WeChat' });
    expect(model!.appCandidates(apps, 'system/applications', {})).toHaveLength(1);
    expect(model!.appCandidates(apps, '不存在', {})).toHaveLength(0);
  });

  it('选择候选生成 config patch;已添加应用不重复生成', async () => {
    const model = await loadModel();
    expect(model).not.toBeNull();
    expect(model!.appSelectionPatch(apps[0]!, {})).toEqual({
      shortcuts: { apps: { WeChat: 'WeChat' } },
    });
    expect(model!.appSelectionPatch(apps[0]!, { WeChat: 'WeChat' })).toBeNull();
    expect(model!.appSelectionPatch(apps[0]!, { 微信: 'WeChat' })).toBeNull();
  });
});
