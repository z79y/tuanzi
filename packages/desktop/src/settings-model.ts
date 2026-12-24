/**
 * 功能面板快照与配置合并模型(纯逻辑):设置窗只消费这里的视图数据,不直接碰业务文件。
 * @author ZHANGYU1507
 * @date 2026-10-19
 */
import {
  ActionPlaygroundConfig, DEFAULT_CONFIG, PetConfig, PetActionId, TuanziConfig, isPetActionId, normalizeActionConfig,
} from '@tuanzi/core';

/** F1 快照输入;paused = gone/focusing 等当前不提醒原因 */
export interface BoredomSnapshot {
  enabled: boolean;
  stage: number;
  lastActivityAt: number;
  paused: 'gone' | 'focusing' | null;
}

/**
 * F1 下一提醒倒计时:stage0 看打哈欠档,stage1 看喊话档,stage2/关闭/暂停不再倒计时。
 * @param snap   F1 快照
 * @param now    当前时间 ms
 * @param config 数值契约(45/90min)
 * @returns 距下一提醒 ms;无下一提醒归 null
 */
export function boredomCountdownMs(
  snap: BoredomSnapshot,
  now: number,
  config: PetConfig = DEFAULT_CONFIG,
): number | null {
  if (!snap.enabled || snap.paused !== null || snap.stage >= 2) return null;
  const threshold = snap.stage < 1 ? config.boredYawnMs : config.boredNudgeMs;
  return Math.max(0, snap.lastActivityAt + threshold - now);
}

/**
 * F3 专注剩余时间。
 * @param focusUntil 结束时间 ms;null = 未专注
 * @param now        当前时间 ms
 * @returns 剩余 ms,过期钳 0
 */
export function focusRemainingMs(focusUntil: number | null, now: number): number | null {
  if (focusUntil === null) return null;
  return Math.max(0, focusUntil - now);
}

/** F2 活跃终端数标签:null 是读取失败,不能伪装成 0 */
export function sessionCountLabel(count: number | null): string {
  return count === null ? '未知' : String(count);
}

/** 毫秒倒计时格式化:面板显示用;null = 无倒计时 */
export function formatDurationMs(ms: number | null): string {
  if (ms === null) return '—';
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  if (minutes === 0) return `${seconds} 秒`;
  return seconds === 0 ? `${minutes} 分` : `${minutes} 分 ${seconds} 秒`;
}

/** 功能面板命令:设置窗只发意图,主窗校验后执行 */
export type FeatureCommand =
  | { kind: 'refresh'; target: 'sessions' | 'daily' }
  | { kind: 'focus-start'; minutes: number }
  | { kind: 'focus-stop' }
  | { kind: 'memo-add'; text: string }
  | { kind: 'memo-delete'; id: number }
  | { kind: 'action-play'; action: PetActionId }
  | { kind: 'config-patch'; patch: FeatureConfigPatch };

/**
 * 宽容解析功能命令:坏形状归 null,分钟钳 1-180;设置窗崩了不能误伤主窗状态。
 * @param raw 事件载荷
 * @returns 合法命令;非法输入归 null
 */
export function normalizeFeatureCommand(raw: unknown): FeatureCommand | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const c = raw as Record<string, unknown>;
  switch (c.kind) {
    case 'refresh':
      return c.target === 'sessions' || c.target === 'daily' ? { kind: 'refresh', target: c.target } : null;
    case 'focus-start': {
      const minutes = typeof c.minutes === 'number' && Number.isFinite(c.minutes) ? c.minutes : 25;
      return { kind: 'focus-start', minutes: Math.min(180, Math.max(1, Math.trunc(minutes))) };
    }
    case 'focus-stop':
      return { kind: 'focus-stop' };
    case 'memo-add': {
      const text = typeof c.text === 'string' ? c.text.trim() : '';
      return text ? { kind: 'memo-add', text } : null;
    }
    case 'memo-delete':
      return typeof c.id === 'number' && Number.isInteger(c.id) && c.id > 0
        ? { kind: 'memo-delete', id: c.id }
        : null;
    case 'action-play':
      return isPetActionId(c.action) ? { kind: 'action-play', action: c.action } : null;
    case 'config-patch': {
      if (typeof c.patch !== 'object' || c.patch === null) return null;
      const p = c.patch as Record<string, unknown>;
      const patch: FeatureConfigPatch = {};
      if (typeof p.boredomEnabled === 'boolean') patch.boredomEnabled = p.boredomEnabled;
      if (typeof p.autoExitEnabled === 'boolean') patch.autoExitEnabled = p.autoExitEnabled;
      if (typeof p.autoWake === 'boolean') patch.autoWake = p.autoWake;
      if (typeof p.vacationMode === 'boolean') patch.vacationMode = p.vacationMode;
      if (typeof p.actions === 'object' && p.actions !== null) {
        // 动作面板每次提交完整子树；主窗仍重新归一化，不能信任窗间事件载荷。
        patch.actions = normalizeActionConfig(p.actions);
      }
      if (typeof p.shortcuts === 'object' && p.shortcuts !== null) {
        const rawApps = (p.shortcuts as Record<string, unknown>).apps;
        if (typeof rawApps === 'object' && rawApps !== null) {
          const apps: Record<string, string> = {};
          for (const [nick, name] of Object.entries(rawApps)) {
            if (nick.trim() && typeof name === 'string' && name.trim()) apps[nick] = name;
          }
          patch.shortcuts = { apps };
        }
      }
      if (typeof p.backup === 'object' && p.backup !== null) {
        const rawBackup = (p.backup as Record<string, unknown>);
        const backup: NonNullable<FeatureConfigPatch['backup']> = {};
        if (typeof rawBackup.githubRepository === 'string') backup.githubRepository = rawBackup.githubRepository.trim();
        if (
          typeof rawBackup.lastGitHubBackupAt === 'number' &&
          Number.isFinite(rawBackup.lastGitHubBackupAt) && rawBackup.lastGitHubBackupAt >= 0
        ) {
          backup.lastGitHubBackupAt = rawBackup.lastGitHubBackupAt;
        }
        if (Object.keys(backup).length > 0) patch.backup = backup;
      }
      return Object.keys(patch).length > 0 ? { kind: 'config-patch', patch } : null;
    }
    default:
      return null;
  }
}

/** 功能面板配置 patch:字段缺省 = 保留原值;显式 false/空表照常生效 */
export interface FeatureConfigPatch {
  boredomEnabled?: boolean;
  autoExitEnabled?: boolean;
  /** REQ-019 自动唤醒开关;缺省表示保留,只决定插件 SessionStart 是否自动拉起桌面 */
  autoWake?: boolean;
  /** REQ-016 本机休假开关;缺省表示保留,不随存档恢复 */
  vacationMode?: boolean;
  /** REQ-018 完整动作偏好；缺省保留当前配置。 */
  actions?: ActionPlaygroundConfig;
  backup?: {
    /** 已有 GitHub 仓库；空字符串表示恢复自动默认仓库。 */
    githubRepository?: string;
    /** 最近成功云备份时间，ms epoch。 */
    lastGitHubBackupAt?: number;
  };
  shortcuts?: {
    apps?: Record<string, string>;
  };
}

/**
 * 合并功能面板配置 patch,未提及字段一律保留。
 * @param current 当前完整配置
 * @param patch   面板提交的局部配置
 * @returns 新配置(不改入参)
 */
export function mergeFeatureConfigPatch(
  current: TuanziConfig,
  patch: FeatureConfigPatch,
): TuanziConfig {
  const next: TuanziConfig = { ...current };
  if (patch.boredomEnabled !== undefined) next.boredomEnabled = patch.boredomEnabled;
  if (patch.autoExitEnabled !== undefined) next.autoExitEnabled = patch.autoExitEnabled;
  if (patch.autoWake !== undefined) next.autoWake = patch.autoWake;
  if (patch.vacationMode !== undefined) next.vacationMode = patch.vacationMode;
  if (patch.actions !== undefined) next.actions = normalizeActionConfig(patch.actions);
  if (patch.backup !== undefined) {
    next.backup = { ...current.backup };
    if (patch.backup.githubRepository !== undefined) next.backup.githubRepository = patch.backup.githubRepository;
    if (patch.backup.lastGitHubBackupAt !== undefined) next.backup.lastGitHubBackupAt = patch.backup.lastGitHubBackupAt;
  }
  if (patch.shortcuts !== undefined) {
    next.shortcuts = { ...current.shortcuts };
    if (patch.shortcuts.apps !== undefined) next.shortcuts.apps = { ...patch.shortcuts.apps };
  }
  return next;
}

/** Rust list_installed_apps 返回的本机 App 条目 */
export interface InstalledApp {
  name: string;
  path: string;
}

/** App 候选:added 供界面置灰,nickname 是不撞车的默认昵称 */
export interface AppCandidate extends InstalledApp {
  added: boolean;
  nickname: string;
}

/** 默认昵称:优先应用名;撞车追加 2/3...,避免覆盖已有白名单 */
export function uniqueAppNickname(name: string, existing: Record<string, string>): string {
  if (!(name in existing)) return name;
  for (let i = 2; ; i += 1) {
    const nick = `${name} ${i}`;
    if (!(nick in existing)) return nick;
  }
}

/** 搜索本机 App 候选:名称/路径大小写不敏感;同一应用换过昵称也识别为已添加 */
export function appCandidates(
  apps: InstalledApp[],
  query: string,
  existing: Record<string, string>,
): AppCandidate[] {
  const q = query.trim().toLowerCase();
  return apps
    .filter((app) => !q || app.name.toLowerCase().includes(q) || app.path.toLowerCase().includes(q))
    .map((app) => ({
      ...app,
      added: Object.values(existing).includes(app.name),
      nickname: uniqueAppNickname(app.name, existing),
    }));
}

/** 选择一个 App 生成白名单 patch;同一应用已存在(无论昵称)则不重复添加 */
export function appSelectionPatch(
  app: InstalledApp,
  existing: Record<string, string>,
): FeatureConfigPatch | null {
  if (Object.values(existing).includes(app.name)) return null;
  const nickname = uniqueAppNickname(app.name, existing);
  return { shortcuts: { apps: { ...existing, [nickname]: app.name } } };
}
