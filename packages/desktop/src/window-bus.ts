/**
 * 窗间事件总线契约:主窗 ↔ 聊天窗/设置窗/记录窗 的事件名与载荷类型。
 * 多窗架构(R1):聊天/设置是独立窗,一次性动作语义走 Tauri event bus
 * (core:event:default 已含 emit/listen,挂在 capabilities 的 core:default 内,
 * 不像 bubble.json 那样需要 fs 轮询——显示类常驻通路仍走 fs 不动)。
 * @author ZHANGYU1507
 * @date 2026-09-20
 */
import { BrainChoice, BrainResolution, ChatTurn, DailyStats, Memo, MemoryJournal, ShortcutAction, TuanziConfig, BackupArchive } from '@tuanzi/core';
import type { DataManagementAction, DataManagementScope, DataManagementStats } from '@tuanzi/core';
import { BoredomSnapshot, FeatureCommand } from './settings-model';

/** 主窗 → 聊天窗:聊天窗已显示,清空输入框并聚焦(载荷带思考锁状态,思考期开窗直接禁用输入) */
export const EV_CHAT_OPEN = 'tuanzi:chat-open';

/** 主窗 → 聊天窗:思考期交互锁状态变化(思考期禁用输入防双发;用户拖拽团子时若聊天窗开着同样即时同步) */
export const EV_THINKING = 'tuanzi:thinking';

/** 聊天窗 → 主窗:聊天窗自行收起(Escape/提交后)——主窗据此停掉拖动跟随(窗自己 hide 主窗感知不到) */
export const EV_CHAT_HIDDEN = 'tuanzi:chat-hidden';

/** 聊天窗 → 主窗:用户提交了一句话(主窗走 applyEvent + brain.react 通路) */
export const EV_CHAT_SUBMIT = 'tuanzi:chat-submit';

/** 主窗 → 设置窗:设置窗已显示,载荷为当前配置(设置窗只读不持有) */
export const EV_SETTINGS_OPEN = 'tuanzi:settings-open';

/** 设置窗 → 主窗:用户点了保存(主窗合并/校验后落盘并重装配大脑;config.json 单写者) */
export const EV_SETTINGS_SAVE = 'tuanzi:settings-save';

/** 主窗 → 设置窗:F1-F6 最新快照(控制成功/状态变化后推送,revision 防旧快照回填) */
export const EV_FEATURE_SNAPSHOT = 'tuanzi:feature-snapshot';

/** 设置窗 → 主窗:F1-F6 控制命令(专注/备忘/刷新/局部配置;主窗是唯一执行者) */
export const EV_FEATURE_COMMAND = 'tuanzi:feature-command';

/** 设置窗 → 主窗:生成实时存档快照;主窗统一读取状态与可选隐私数据 */
export const EV_BACKUP_SNAPSHOT_REQUEST = 'tuanzi:backup-snapshot-request';

/** 主窗 → 设置窗:实时存档快照结果;requestId 防止迟到响应串单 */
export const EV_BACKUP_SNAPSHOT_RESULT = 'tuanzi:backup-snapshot-result';

/** 设置窗 → 主窗:用户已确认的恢复请求;主窗仍是唯一状态与业务文件写者 */
export const EV_BACKUP_RESTORE_REQUEST = 'tuanzi:backup-restore-request';

/** 主窗 → 设置窗:恢复完成或失败;成功时可带本地安全存档路径 */
export const EV_BACKUP_RESTORE_RESULT = 'tuanzi:backup-restore-result';

/** 设置窗 → 主窗:用户已二次确认的分类清空或重新孵化请求 */
export const EV_DATA_MANAGEMENT_REQUEST = 'tuanzi:data-management-request';

/** 主窗 → 设置窗:已确认数据管理动作完成或失败;部分失败带真实已写范围 */
export const EV_DATA_MANAGEMENT_RESULT = 'tuanzi:data-management-result';

/** 主窗 → 记录窗:聊天文件已被原子清空，可见聊天页必须全量重读而非等待追加 */
export const EV_CHAT_CLEARED = 'tuanzi:chat-cleared';

/** 主窗 → 记录窗:记录窗已显示，载荷携带共同回忆与周账只读快照 */
export const EV_HISTORY_OPEN = 'tuanzi:history-open';

/** 主窗 → 记录窗:共同回忆或持久化周账已更新，可见时重渲回忆页 */
export const EV_MEMORIES_UPDATE = 'tuanzi:memories-update';

/** 记录窗 → 主窗:记录窗自行收起(Esc/✕)——主窗据此停掉拖动跟随 */
export const EV_HISTORY_HIDDEN = 'tuanzi:history-hidden';

/** 主窗 → 记录窗:说了一句新话(chat 一问一答 / 气泡台词,已落盘;记录窗可见时实时追加) */
export const EV_SPEECH = 'tuanzi:speech';

/** 气泡窗 → 主窗:普通气泡分页播放完成(尾页停留结束后发一次;主窗按 ts 防串泡) */
export const EV_BUBBLE_PLAYBACK_DONE = 'tuanzi:bubble-playback-done';

/** 气泡窗 → 主窗:用户点了气泡上的按钮(REQ-006 跑腿确认:confirm=执行 / cancel=作废) */
export const EV_BUBBLE_ACTION = 'tuanzi:bubble-action';

export interface ChatSubmitPayload {
  text: string;
}

/** EV_HISTORY_OPEN / EV_MEMORIES_UPDATE 载荷:主窗是唯一回忆写者，记录窗只读渲染。 */
export interface MemoryHistoryPayload {
  journal: MemoryJournal;
  /** 本次启动是否隔离过损坏 memories.json；提示不混入事实条目。 */
  corrupted: boolean;
  /** 读取或损坏隔离失败时为 false；记录窗必须提示写保护而非谎称已保留副本。 */
  writeAllowed: boolean;
}

/** EV_SPEECH 载荷:刚落盘的那一条记录 */
export interface SpeechPayload {
  turn: ChatTurn;
}

/** EV_CHAT_OPEN / EV_THINKING 载荷:思考期交互锁状态 */
export interface ThinkingPayload {
  thinking: boolean;
}

/** 设置表单原始值;brain 为四态之一(REQ-004:auto 或手动强制),非法值 core parseConfig 兜底成 auto */
export interface SettingsSavePayload {
  brain: BrainChoice;
  llm: { baseURL: string; model: string; apiKeyRef?: string } | null;
  /** shell 信任开关:true = 命令免确认(永久豁免);false/缺省 = 条条确认 */
  shellTrust?: boolean;
}

/**
 * EV_SETTINGS_OPEN 载荷(REQ-004 设置窗可视化):config 用于填表,
 * effective 是「装配后的真实结果 + 依据」——设置窗展示它而不是复读 config 字段,否则可视化就成了新的撒谎源
 */
export interface SettingsOpenPayload {
  config: TuanziConfig;
  effective: BrainResolution;
  /** 一级菜单深链页签；缺省保持设置窗当前页签 */
  tab?: 'features' | 'actions' | 'brain' | 'backup';
  /** F1-F6 打开时全量快照;后续变化走 EV_FEATURE_SNAPSHOT */
  features: FeatureSnapshot;
}

/** F1-F6 全量快照:所有值由主窗计算,设置窗只渲染 */
export interface FeatureSnapshot {
  revision: number;
  boredom: BoredomSnapshot & { yawnMs: number; nudgeMs: number };
  sessions: { count: number | null; readAt: number };
  /** 闲置自动退出:开关与双条件阈值 ms,由主窗实时快照 */
  autoExit: { enabled: boolean; idleMs: number };
  /** REQ-019 自动唤醒开关真实生效值;设置窗不得自行读取 config.json */
  autoWake: { enabled: boolean };
  /** REQ-016 本机休假真实生效值;设置窗不得自行读取 config.json */
  vacation: { enabled: boolean };
  focus: { focusing: boolean; until: number | null };
  dailyStats: DailyStats;
  memos: Memo[];
  shortcuts: { builtin: readonly ShortcutAction[]; apps: Record<string, string> };
  /** REQ-017 数据管理当前数量；只读快照，设置窗不能据此自行推算写入结果。 */
  dataManagement: DataManagementStats;
}

/** EV_FEATURE_COMMAND 载荷:设置窗发出的控制意图(主窗 normalize 后才执行) */
export type FeatureCommandPayload = FeatureCommand;

/** 备份时由用户明确选择的隐私数据范围。 */
export interface BackupDataSelection {
  includeMemos: boolean;
  includeChat: boolean;
  /** 共同回忆、同行奖励与周账默认 false，只有用户主动勾选才导出。 */
  includeMemories: boolean;
}

/** 实时快照请求;requestId 为设置窗内的一次性操作标识。 */
export interface BackupSnapshotRequest extends BackupDataSelection {
  requestId: string;
}

/** 快照结果;error 只含稳定错误码,不回显存档内容。 */
export interface BackupSnapshotResult {
  requestId: string;
  archive?: BackupArchive;
  error?: string;
}

/** 已预览并确认的恢复请求。 */
export interface BackupRestoreRequest {
  requestId: string;
  archive: BackupArchive;
}

/** 恢复结果;safetyBackupPath 指向恢复前自动保留的本机安全存档。 */
export interface BackupRestoreResult {
  requestId: string;
  ok: boolean;
  error?: string;
  safetyBackupPath?: string;
}

/** 已确认的数据管理请求；requestId 防止迟到响应串单。 */
export interface DataManagementRequest {
  requestId: string;
  action: DataManagementAction;
}

/** 数据管理结果；部分失败必须带 completedScopes，成功时重新孵化附安全备份路径。 */
export interface DataManagementResult {
  requestId: string;
  action: DataManagementAction;
  ok: boolean;
  error?: string;
  completedScopes?: DataManagementScope[];
  safetyBackupPath?: string;
}

/** EV_BUBBLE_PLAYBACK_DONE 载荷:完成播放的气泡 ts */
export interface BubblePlaybackDonePayload {
  ts: number;
}

/** EV_BUBBLE_ACTION 载荷:按钮 id(confirm/cancel)+ 气泡 ts(主窗据此校验是不是当前那笔待确认) */
export interface BubbleActionPayload {
  id: string;
  ts: number;
}
