/**
 * 设置窗(窗D)渲染端:「功能」页展示 F1-F6 快照并发送控制意图;
 * 「设置」页保留大脑/LLM/shellTrust 表单,保存仍回主窗合并落盘(config.json 单写者)。
 * @author ZHANGYU1507
 * @date 2026-09-20
 */
import { getCurrentWindow } from '@tauri-apps/api/window';
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { ConcreteBrain, Memo, formatMemoReminderTime } from '@tuanzi/core';
import {
  EV_FEATURE_COMMAND,
  EV_FEATURE_SNAPSHOT,
  EV_SETTINGS_OPEN,
  EV_SETTINGS_SAVE,
  FeatureCommandPayload,
  FeatureSnapshot,
  SettingsOpenPayload,
  SettingsSavePayload,
} from './window-bus';
import {
  appCandidates,
  appSelectionPatch,
  boredomCountdownMs,
  focusRemainingMs,
  formatDurationMs,
  InstalledApp,
} from './settings-model';
import { renderFeatureSnapshot, shouldApplySnapshot } from './settings-view';
import { bindBackupSettings } from './settings-backup';
import { bindDataManagementSettings } from './settings-data';
import { bindActionSettings } from './settings-actions';

/** 按 id 取元素;HTML 是本窗唯一布局源,缺 id 立即失败便于发现 */
function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const brainSelect = el<HTMLSelectElement>('set-brain');
const baseUrlInput = el<HTMLInputElement>('set-baseurl');
const modelInput = el<HTMLInputElement>('set-model');
const keyRefInput = el<HTMLInputElement>('set-keyref');
const shellTrustBox = el<HTMLInputElement>('set-shell-trust');
const curBrain = el<HTMLElement>('cur-brain');
const curBrainReason = el<HTMLElement>('cur-brain-reason');

const f1Enabled = el<HTMLInputElement>('f1-enabled');
const f1Countdown = el<HTMLElement>('f1-countdown');
const f2Count = el<HTMLElement>('f2-count');
const autoExitEnabled = el<HTMLInputElement>('auto-exit-enabled');
const autoWakeEnabled = el<HTMLInputElement>('auto-wake-enabled');
const vacationEnabled = el<HTMLInputElement>('vacation-enabled');
const vacationStatus = el<HTMLElement>('vacation-status');
const f3Status = el<HTMLElement>('f3-status');
const f3Remaining = el<HTMLElement>('f3-remaining');
const f3Minutes = el<HTMLInputElement>('f3-minutes');
const f3Toggle = el<HTMLButtonElement>('f3-toggle');
const f4Stats = el<HTMLElement>('f4-stats');
const f5List = el<HTMLElement>('f5-list');
const f5Text = el<HTMLInputElement>('f5-text');
const f6Apps = el<HTMLElement>('f6-apps');
const f6Nick = el<HTMLInputElement>('f6-nick');
const f6App = el<HTMLInputElement>('f6-app');
const f6Pick = el<HTMLButtonElement>('f6-pick');
const f6Picker = el<HTMLElement>('f6-picker');
const f6Search = el<HTMLInputElement>('f6-search');
const f6PickStatus = el<HTMLElement>('f6-pick-status');
const f6Candidates = el<HTMLElement>('f6-candidates');

/** 当前生效大脑的显示名(装配结果 → 人话) */
const BRAIN_LABEL: Record<ConcreteBrain, string> = {
  'claude-code': 'claude CLI',
  independent: 'OpenAI 兼容接口',
  template: '模板脑(离线)',
};

let latestFeatures: FeatureSnapshot | null = null;
let appliedRevision = 0;
let currentApps: Record<string, string> = {};
let installedApps: InstalledApp[] | null = null;
let appPickerOpen = false;
let appPickerLoading = false;
const backupSettings = bindBackupSettings();
const dataManagementSettings = bindDataManagementSettings();
const actionSettings = bindActionSettings(sendFeatureCommand);

/** 发送 F1-F6 控制意图;主窗 normalize + 执行,失败只记控制台不挡表单 */
function sendFeatureCommand(payload: FeatureCommandPayload): void {
  void emit<FeatureCommandPayload>(EV_FEATURE_COMMAND, payload)
    .catch((err: unknown) => console.warn('[tuanzi] feature command emit failed', err));
}

/** F5 列表渲染:textContent 防注入;删除按稳定 id 回主窗 */
function renderMemos(memos: Memo[]): void {
  f5List.innerHTML = '';
  if (memos.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'hint';
    empty.textContent = '还没有备忘';
    f5List.appendChild(empty);
    return;
  }
  for (const memo of memos) {
    const row = document.createElement('div');
    row.className = 'list-row';
    const text = document.createElement('span');
    text.textContent = memo.remindAt === undefined
      ? memo.text
      : `${formatMemoReminderTime(memo.remindAt, Date.now())} · ${memo.text}`;
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'mini';
    del.textContent = '删除';
    del.addEventListener('click', () => sendFeatureCommand({ kind: 'memo-delete', id: memo.id }));
    row.append(text, del);
    f5List.appendChild(row);
  }
}

/** F6 应用白名单渲染:昵称稳定为 key,应用名可改;删除/保存都发完整最新映射 */
function renderApps(apps: Record<string, string>): void {
  currentApps = { ...apps };
  f6Apps.innerHTML = '';
  const entries = Object.entries(apps);
  if (entries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'hint';
    empty.textContent = '还没有常用 App';
    f6Apps.appendChild(empty);
    return;
  }
  for (const [nick, appName] of entries) {
    const row = document.createElement('div');
    row.className = 'list-row app-row';
    const nickEl = document.createElement('span');
    nickEl.textContent = nick;
    const appInput = document.createElement('input');
    appInput.type = 'text';
    appInput.value = appName;
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'mini';
    save.textContent = '存';
    save.addEventListener('click', () => {
      const name = appInput.value.trim();
      if (!name) return;
      sendFeatureCommand({
        kind: 'config-patch',
        patch: { shortcuts: { apps: { ...currentApps, [nick]: name } } },
      });
    });
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'mini';
    del.textContent = '删';
    del.addEventListener('click', () => {
      const next = { ...currentApps };
      delete next[nick];
      sendFeatureCommand({ kind: 'config-patch', patch: { shortcuts: { apps: next } } });
    });
    row.append(nickEl, appInput, save, del);
    f6Apps.appendChild(row);
  }
}

/** 渲染本机 App 候选:已加入的置灰;选择后由主窗 config-patch 持久化并回推快照 */
function renderAppCandidates(): void {
  if (!appPickerOpen) return;
  f6Candidates.innerHTML = '';
  if (appPickerLoading) {
    f6PickStatus.textContent = '读取本机 App 中…';
    return;
  }
  if (!installedApps) return; // 错误文案由打开路径写入
  const candidates = appCandidates(installedApps, f6Search.value, currentApps);
  f6PickStatus.textContent = candidates.length > 0 ? `找到 ${candidates.length} 个 App` : '没有匹配的 App';
  for (const app of candidates) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'candidate-row';
    row.disabled = app.added;
    const name = document.createElement('span');
    name.textContent = app.added ? `${app.name}（已添加）` : app.name;
    const path = document.createElement('span');
    path.className = 'candidate-path';
    path.textContent = app.path;
    row.append(name, path);
    row.addEventListener('click', () => {
      const patch = appSelectionPatch(app, currentApps);
      if (patch) sendFeatureCommand({ kind: 'config-patch', patch });
    });
    f6Candidates.appendChild(row);
  }
}

/** 打开/收起本机 App 选择器;首次打开才调 Rust 枚举,后续搜索纯本地过滤 */
async function toggleAppPicker(): Promise<void> {
  appPickerOpen = !appPickerOpen;
  f6Picker.classList.toggle('on', appPickerOpen);
  f6Pick.textContent = appPickerOpen ? '收起 App 列表' : '选择本机 App';
  if (!appPickerOpen || installedApps || appPickerLoading) return;
  appPickerLoading = true;
  renderAppCandidates();
  try {
    installedApps = await invoke<InstalledApp[]>('list_installed_apps');
  } catch (err) {
    f6PickStatus.textContent = `读取失败:${err instanceof Error ? err.message : String(err)}`;
  } finally {
    appPickerLoading = false;
    renderAppCandidates();
  }
}

/** 应用主窗快照:revision 防旧快照回填;列表重建只在快照到达时发生 */
function applyFeatures(features: FeatureSnapshot): void {
  if (!shouldApplySnapshot(appliedRevision, features.revision)) return;
  const previous = latestFeatures ?? undefined;
  appliedRevision = features.revision;
  latestFeatures = features;
  dataManagementSettings.onSnapshot(features.dataManagement);
  renderFeatureSnapshot(features, {
    f1Enabled,
    f1Countdown,
    f2Count,
    autoExitEnabled,
    autoWakeEnabled,
    vacationEnabled,
    vacationStatus,
    f3Status,
    f3Remaining,
    f4Stats,
    renderMemos,
    renderApps,
  }, Date.now(), previous);
  f3Toggle.textContent = features.focus.focusing ? '结束' : '开始';
  renderAppCandidates(); // 白名单变化后,候选列表里的「已添加」同步更新
}

// 主窗 show 后发来「配置 + 装配结果 + F1-F6 快照」:回填表单与功能页
void listen<SettingsOpenPayload>(EV_SETTINGS_OPEN, (e) => {
  brainSelect.value = e.payload.config.brain;
  baseUrlInput.value = e.payload.config.llm?.baseURL ?? '';
  modelInput.value = e.payload.config.llm?.model ?? '';
  keyRefInput.value = e.payload.config.llm?.apiKeyRef ?? '';
  shellTrustBox.checked = e.payload.config.shellTrust === true;
  curBrain.textContent = BRAIN_LABEL[e.payload.effective.brain];
  curBrainReason.textContent = e.payload.effective.reason;
  backupSettings.onOpen(e.payload.config);
  actionSettings.onOpen(e.payload.config);
  if (e.payload.tab) activateSettingsTab(e.payload.tab);
  applyFeatures(e.payload.features);
});

// 控制成功后主窗推最新快照;旧 revision 不覆盖新界面
void listen<FeatureSnapshot>(EV_FEATURE_SNAPSHOT, (e) => applyFeatures(e.payload));

// 页签切换:纯视图,不产生业务命令；存档页与功能/大脑设置共用原窗口。
type SettingsTab = 'features' | 'actions' | 'brain' | 'backup';

/** 激活一个页签并收起其余面板。 */
function activateSettingsTab(active: SettingsTab): void {
  for (const tab of ['features', 'actions', 'brain', 'backup'] as const) {
    el<HTMLButtonElement>(`tab-btn-${tab}`).classList.toggle('on', tab === active);
    el<HTMLElement>(`tab-${tab}`).classList.toggle('on', tab === active);
  }
}
for (const tab of ['features', 'actions', 'brain', 'backup'] as const) {
  el<HTMLButtonElement>(`tab-btn-${tab}`).addEventListener('click', () => activateSettingsTab(tab));
}

f1Enabled.addEventListener('change', () => {
  sendFeatureCommand({ kind: 'config-patch', patch: { boredomEnabled: f1Enabled.checked } });
});
el<HTMLButtonElement>('f2-refresh').addEventListener('click', () => {
  sendFeatureCommand({ kind: 'refresh', target: 'sessions' });
});
autoExitEnabled.addEventListener('change', () => {
  sendFeatureCommand({ kind: 'config-patch', patch: { autoExitEnabled: autoExitEnabled.checked } });
});
autoWakeEnabled.addEventListener('change', () => {
  sendFeatureCommand({ kind: 'config-patch', patch: { autoWake: autoWakeEnabled.checked } });
});
vacationEnabled.addEventListener('change', () => {
  sendFeatureCommand({ kind: 'config-patch', patch: { vacationMode: vacationEnabled.checked } });
});
el<HTMLButtonElement>('f4-refresh').addEventListener('click', () => {
  sendFeatureCommand({ kind: 'refresh', target: 'daily' });
});
f3Toggle.addEventListener('click', () => {
  if (latestFeatures?.focus.focusing) {
    sendFeatureCommand({ kind: 'focus-stop' });
    return;
  }
  const minutes = Number.parseInt(f3Minutes.value, 10);
  sendFeatureCommand({ kind: 'focus-start', minutes: Number.isFinite(minutes) ? minutes : 25 });
});
el<HTMLButtonElement>('f5-add').addEventListener('click', () => {
  const text = f5Text.value.trim();
  if (!text) return;
  sendFeatureCommand({ kind: 'memo-add', text });
  f5Text.value = '';
});
f6Pick.addEventListener('click', () => void toggleAppPicker());
f6Search.addEventListener('input', () => renderAppCandidates());
el<HTMLButtonElement>('f6-add').addEventListener('click', () => {
  const nick = f6Nick.value.trim();
  const appName = f6App.value.trim();
  if (!nick || !appName) return;
  sendFeatureCommand({
    kind: 'config-patch',
    patch: { shortcuts: { apps: { ...currentApps, [nick]: appName } } },
  });
  f6Nick.value = '';
  f6App.value = '';
});

// 本地秒级倒计时:不重渲列表,避免用户正在输入的备忘/App 被快照打断
setInterval(() => {
  if (!latestFeatures) return;
  const now = Date.now();
  const b = latestFeatures.boredom;
  f1Countdown.textContent = b.paused
    ? '暂停中'
    : b.enabled
      ? formatDurationMs(boredomCountdownMs(b, now))
      : '已关闭';
  f3Remaining.textContent = formatDurationMs(focusRemainingMs(latestFeatures.focus.until, now));
}, 1_000);

document.getElementById('set-save')!.addEventListener('click', () => {
  const baseURL = baseUrlInput.value.trim();
  const model = modelInput.value.trim();
  const apiKeyRef = keyRefInput.value.trim();
  const payload: SettingsSavePayload = {
    brain: brainSelect.value as SettingsSavePayload['brain'],
    // llm 字段不再是 independent 专属:auto 嗅探链也拿它当「配了 OpenAI」的判据(REQ-004)
    llm: baseURL && model ? { baseURL, model, ...(apiKeyRef ? { apiKeyRef } : {}) } : null,
    shellTrust: shellTrustBox.checked,
  };
  void emit<SettingsSavePayload>(EV_SETTINGS_SAVE, payload);
  void getCurrentWindow().hide();
});

// 右上角关闭按钮与 Escape 同语义:只收起设置窗,不触发保存
el<HTMLButtonElement>('settings-close').addEventListener('click', () => {
  void getCurrentWindow().hide();
});

// Escape 放弃修改直接收起(不发起保存)
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') void getCurrentWindow().hide();
});
