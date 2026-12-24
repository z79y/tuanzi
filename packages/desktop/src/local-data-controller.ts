/**
 * REQ-011/017 本地数据控制器：备份快照、恢复与分类数据动作共用互斥和事件暂停。
 * 主窗通过端口提供 live 状态、串行写队列、单写者存储和窗口通知；本模块不直接持有 Tauri 或文件系统。
 * @author Claude
 * @date 2026-11-23
 */
import {
  ChatTurn,
  DataManagementAction,
  Memo,
  MemoryJournal,
  PetState,
  ensureCompanionIdentity,
} from '@tuanzi/core';
import { buildSnapshotArchive } from './backup-model';
import { restoreBackupArchive, type BackupRestoreOutcome } from './backup-restore';
import {
  DataManagementError,
  executeLocalDataAction,
  type LocalDataActionOutcome,
  type LocalDataSnapshot,
} from './data-management';
import { parseChatLog, turnToLogLine } from './chat-history';
import type { MemoryJournalLoadResult } from './memory-store';
import {
  EV_BACKUP_SNAPSHOT_RESULT,
  EV_BACKUP_RESTORE_RESULT,
  EV_CHAT_CLEARED,
  EV_DATA_MANAGEMENT_RESULT,
  type BackupSnapshotRequest,
  type BackupSnapshotResult,
  type BackupRestoreRequest,
  type BackupRestoreResult,
  type DataManagementRequest,
  type DataManagementResult,
} from './window-bus';

/** 控制器允许替换的主窗 live 数据；未列出的字段不属于备份/数据动作。 */
export interface LocalDataLivePatch {
  state?: PetState;
  memos?: Memo[];
  chatHistory?: ChatTurn[];
  chatLogCount?: number;
  memoryJournal?: MemoryJournal;
  memoriesCorrupted?: boolean;
  memoryWritesAllowed?: boolean;
}

/** 主窗适配端口；所有写实现必须沿用原有串行队列和原子写契约。 */
export interface LocalDataControllerPorts {
  /** 当前操作时间，ms epoch。 */
  now(): number;
  /** 读取当前状态、备忘录与共同回忆；不把字段展开成可绕过的写入口。 */
  snapshot(): LocalDataSnapshot;
  /** 将控制器确认成功的数据同步回主窗内存。 */
  applyPatch(patch: LocalDataLivePatch): void;
  /** 含聊天快照：先等待 logChain，再严格读取全文。 */
  readBackupChat(): Promise<string>;
  /** 恢复安全存档使用的严格聊天全文读取。 */
  readCurrentChat(): Promise<string>;
  /** 失败回载使用的容错聊天读取。 */
  reloadChat(): Promise<string>;
  readMemos(): Promise<Memo[]>;
  loadState(): Promise<PetState | null>;
  readMemoryJournal(bornAt: number, now?: number, repairHatch?: boolean): Promise<MemoryJournalLoadResult>;
  /** 经 memoChain 写入。 */
  writeMemos(memos: Memo[]): Promise<void>;
  /** 经 logChain 原子替换完整聊天。 */
  replaceChatLog(turns: ChatTurn[]): Promise<void>;
  /** 经 memoryChain 原子替换共同回忆。 */
  writeMemoryJournal(journal: MemoryJournal): Promise<void>;
  writeSafetyBackup(archiveJson: string, now: number): Promise<string>;
  /** 经桌面唯一状态写者持久化，并补写 statusline。 */
  persistState(state: PetState, operation: 'restore' | 'rehatch'): Promise<void>;
  waitForDrain(): Promise<void>;
  waitForShellIdle(): Promise<void>;
  /** 等待 persist/memo/log/memory 四条既有队列。 */
  flushWrites(): Promise<void>;
  /** 清聊天前再次等待 logChain，防迟到 append 复活旧记录。 */
  flushChatWrites(): Promise<void>;
  invalidatePendingChatAnswers(): void;
  /** 清空 pendingShell，并关闭仍在显示的确认气泡。 */
  clearPendingShell(): void;
  refreshActivationEvidenceFromDisk(): Promise<void>;
  /** 新个体已生效后的主窗活动与思考态复位。 */
  onRehatch(): void;
  renderPet(): void;
  emitMemorySnapshot(): Promise<void>;
  emitFeatureSnapshot(): Promise<void>;
  /** 原样使用 window-bus 事件名与 payload。 */
  emit(event: string, payload?: unknown): Promise<unknown>;
  scheduleDrain(): void;
}

/** 主窗事件接线与自动退出所需的只读锁状态。 */
export interface LocalDataController {
  isDrainPaused(): boolean;
  isRestoreInProgress(): boolean;
  isSnapshotInProgress(): boolean;
  handleBackupSnapshotRequest(payload: BackupSnapshotRequest): Promise<void>;
  handleBackupRestoreRequest(payload: BackupRestoreRequest): Promise<void>;
  handleDataManagementRequest(payload: DataManagementRequest): Promise<void>;
}

const DATA_MANAGEMENT_ACTIONS: readonly DataManagementAction[] = [
  'clear-chat', 'clear-memos', 'clear-memories', 'rehatch',
];

/**
 * 创建备份恢复与本地数据管理控制器。
 *
 * @param ports 主窗 live 状态、串行存储、代际和窗口事件适配端口
 * @returns 三个请求处理器及只读互斥状态；写盘与状态所有权仍归桌面主窗
 */
export function createLocalDataController(ports: LocalDataControllerPorts): LocalDataController {
  /** 先停新排干；restoreInProgress 等在途排干结束后才拦截状态事件。 */
  let drainPaused = false;
  let restoreInProgress = false;
  /** 快照与破坏性写入互斥，但不阻塞普通聊天 append。 */
  let snapshotInProgress = false;

  /** 刷新主窗与两个只读子窗；结果事件由调用方随后单独发送。 */
  async function publishLiveSnapshots(): Promise<void> {
    ports.renderPet();
    await ports.emitMemorySnapshot();
    await ports.emitFeatureSnapshot();
  }

  /** 将完整聊天 JSONL 同步为大脑上下文与数据管理计数。 */
  function chatPatch(text: string): LocalDataLivePatch {
    return {
      chatHistory: parseChatLog(text, { kinds: ['chat'] }),
      chatLogCount: parseChatLog(text, { maxLines: Number.MAX_SAFE_INTEGER }).length,
    };
  }

  /** 恢复成功只同步已包含的数据；缺失身份可补齐但不重播历史奖励。 */
  async function applyRestoreOutcome(outcome: BackupRestoreOutcome): Promise<void> {
    ports.applyPatch({ state: outcome.state });
    await ports.refreshActivationEvidenceFromDisk();
    const patch: LocalDataLivePatch = {};
    if (outcome.memos !== undefined) patch.memos = outcome.memos;
    if (outcome.chatLog !== undefined) {
      patch.chatHistory = parseChatLog(outcome.chatLog.map(turnToLogLine).join('\n'), { kinds: ['chat'] });
      patch.chatLogCount = outcome.chatLog.length;
    }
    if (outcome.memoryJournal !== undefined) {
      patch.memoryJournal = outcome.memoryJournal;
      patch.memoriesCorrupted = false;
    }
    ports.applyPatch(patch);

    const current = ports.snapshot();
    const ensured = ensureCompanionIdentity(current.memoryJournal, current.state, ports.now()).journal;
    if (ensured !== current.memoryJournal) {
      ports.applyPatch({ memoryJournal: ensured });
      await ports.writeMemoryJournal(ensured);
    }
  }

  /** 部分恢复失败后从磁盘重载，避免旧内存再次覆盖已写入的可选文件。 */
  async function reloadAfterRestoreFailure(): Promise<void> {
    const diskState = await ports.loadState();
    if (diskState) ports.applyPatch({ state: diskState });
    const memos = await ports.readMemos();
    const text = await ports.reloadChat();
    const reloaded = await ports.readMemoryJournal(ports.snapshot().state.bornAt, ports.now(), true);
    const memoryJournal = ensureCompanionIdentity(reloaded.journal, ports.snapshot().state, ports.now()).journal;
    ports.applyPatch({
      memos,
      ...chatPatch(text),
      memoryJournal,
      memoriesCorrupted: reloaded.corrupted,
      memoryWritesAllowed: reloaded.writeAllowed,
    });
    await publishLiveSnapshots();
  }

  /** 数据动作成功后只替换该动作实际触碰的范围。 */
  async function applyDataManagementOutcome(outcome: LocalDataActionOutcome): Promise<void> {
    if (outcome.state !== undefined) {
      ports.applyPatch({ state: outcome.state });
      ports.onRehatch();
      await ports.refreshActivationEvidenceFromDisk();
    }
    if (outcome.memos !== undefined) ports.applyPatch({ memos: outcome.memos });
    if (outcome.chatLog !== undefined) {
      ports.applyPatch({ chatHistory: [], chatLogCount: 0 });
      await ports.emit(EV_CHAT_CLEARED).catch(() => {});
    }
    if (outcome.memoryJournal !== undefined) {
      ports.applyPatch({ memoryJournal: outcome.memoryJournal, memoriesCorrupted: false });
    }
  }

  /** 数据管理失败后只回载该动作可能触碰的文件。 */
  async function reloadAfterDataManagementFailure(action: DataManagementAction): Promise<void> {
    if (action === 'rehatch') {
      const diskState = await ports.loadState();
      if (diskState) ports.applyPatch({ state: diskState });
    }
    if (action === 'clear-chat') {
      ports.applyPatch(chatPatch(await ports.reloadChat()));
      await ports.emit(EV_CHAT_CLEARED).catch(() => {});
    }
    if (action === 'clear-memos') ports.applyPatch({ memos: await ports.readMemos() });
    if (action === 'clear-memories' || action === 'rehatch') {
      // 部分失败重载必须忠实反映磁盘，不能补一条尚未落盘的孵化回忆。
      const reloaded = await ports.readMemoryJournal(ports.snapshot().state.bornAt, ports.now(), false);
      ports.applyPatch({
        memoryJournal: reloaded.journal,
        memoriesCorrupted: reloaded.corrupted,
        memoryWritesAllowed: reloaded.writeAllowed,
      });
    }
    await publishLiveSnapshots();
  }

  /** 生成实时备份快照；隐私数据只在请求明确选择时读取并进入统一存档。 */
  async function handleBackupSnapshotRequest(payload: BackupSnapshotRequest): Promise<void> {
    const result: BackupSnapshotResult = { requestId: payload.requestId };
    if (drainPaused || restoreInProgress || snapshotInProgress) {
      result.error = 'BACKUP_BUSY';
    } else {
      snapshotInProgress = true;
      try {
        const current = ports.snapshot();
        result.archive = buildSnapshotArchive({
          state: current.state,
          exportedAt: ports.now(),
          memos: current.memos,
          chatText: payload.includeChat ? await ports.readBackupChat() : '',
          includeMemos: payload.includeMemos === true,
          includeChat: payload.includeChat === true,
          memoryJournal: ports.snapshot().memoryJournal,
          includeMemories: payload.includeMemories === true,
        });
      } catch (err) {
        console.warn('[tuanzi] backup snapshot failed', err);
        result.error = 'BACKUP_SNAPSHOT_FAILED';
      } finally {
        snapshotInProgress = false;
      }
    }
    await ports.emit(EV_BACKUP_SNAPSHOT_RESULT, result).catch(() => {});
  }

  /** 执行已确认的恢复；接收点作废旧回答，排干与在途 shell 完成后才锁状态事件。 */
  async function handleBackupRestoreRequest(payload: BackupRestoreRequest): Promise<void> {
    if (drainPaused || restoreInProgress || snapshotInProgress) {
      await ports.emit(EV_BACKUP_RESTORE_RESULT, {
        requestId: payload.requestId, ok: false, error: 'BACKUP_BUSY',
      } satisfies BackupRestoreResult).catch(() => {});
      return;
    }

    drainPaused = true;
    ports.invalidatePendingChatAnswers();
    ports.clearPendingShell();
    try {
      await ports.waitForDrain();
      await ports.waitForShellIdle();
      restoreInProgress = true;
      await ports.flushWrites();
      const current = ports.snapshot();
      const outcome = await restoreBackupArchive(payload.archive, current.state, current.memos, {
        now: ports.now,
        readCurrentChat: ports.readCurrentChat,
        writeMemos: ports.writeMemos,
        replaceChatLog: ports.replaceChatLog,
        readCurrentMemoryJournal: async () => ports.snapshot().memoryJournal,
        writeMemoryJournal: ports.writeMemoryJournal,
        writeSafetyBackup: ports.writeSafetyBackup,
        persistState: async (restored) => ports.persistState(restored, 'restore'),
      });
      await applyRestoreOutcome(outcome);
      await publishLiveSnapshots();
      await ports.emit(EV_BACKUP_RESTORE_RESULT, {
        requestId: payload.requestId, ok: true, safetyBackupPath: outcome.safetyBackupPath,
      } satisfies BackupRestoreResult).catch(() => {});
    } catch (err) {
      console.warn('[tuanzi] backup restore failed', err);
      await reloadAfterRestoreFailure();
      await ports.emit(EV_BACKUP_RESTORE_RESULT, {
        requestId: payload.requestId, ok: false, error: 'BACKUP_RESTORE_FAILED',
      } satisfies BackupRestoreResult).catch(() => {});
    } finally {
      restoreInProgress = false;
      drainPaused = false;
      ports.scheduleDrain();
    }
  }

  /** 执行已二次确认的数据动作；与恢复共用暂停和单写者互斥区。 */
  async function handleDataManagementRequest(payload: DataManagementRequest): Promise<void> {
    if (!DATA_MANAGEMENT_ACTIONS.includes(payload.action) || typeof payload.requestId !== 'string') return;
    const baseResult: DataManagementResult = { requestId: payload.requestId, action: payload.action, ok: false };
    if (drainPaused || restoreInProgress || snapshotInProgress) {
      await ports.emit(EV_DATA_MANAGEMENT_RESULT, {
        ...baseResult, error: 'DATA_MANAGEMENT_BUSY',
      }).catch(() => {});
      return;
    }

    drainPaused = true;
    if (payload.action === 'clear-chat' || payload.action === 'rehatch') ports.invalidatePendingChatAnswers();
    ports.clearPendingShell();
    try {
      await ports.waitForDrain();
      await ports.waitForShellIdle();
      restoreInProgress = true;
      await ports.flushWrites();
      const outcome = await executeLocalDataAction(payload.action, ports.snapshot(), {
        now: ports.now,
        flushChatWrites: ports.flushChatWrites,
        replaceChatLog: ports.replaceChatLog,
        writeMemos: ports.writeMemos,
        writeMemoryJournal: ports.writeMemoryJournal,
        writeSafetyBackup: ports.writeSafetyBackup,
        persistState: async (next) => ports.persistState(next, 'rehatch'),
      });
      await applyDataManagementOutcome(outcome);
      await publishLiveSnapshots();
      await ports.emit(EV_DATA_MANAGEMENT_RESULT, {
        requestId: payload.requestId,
        action: payload.action,
        ok: true,
        ...(outcome.safetyBackupPath === undefined ? {} : { safetyBackupPath: outcome.safetyBackupPath }),
      } satisfies DataManagementResult).catch(() => {});
    } catch (err) {
      console.warn('[tuanzi] data management failed', err);
      const failure = err instanceof DataManagementError ? err : null;
      const completedScopes = failure?.completedScopes ?? [];
      const safetyBackupPath = failure?.safetyBackupPath;
      await reloadAfterDataManagementFailure(payload.action).catch((reloadError: unknown) =>
        console.warn('[tuanzi] data management reload failed', reloadError),
      );
      await ports.emit(EV_DATA_MANAGEMENT_RESULT, {
        ...baseResult,
        error: failure?.stage === 'backup'
          ? 'DATA_MANAGEMENT_BACKUP_FAILED'
          : completedScopes.length > 0
            ? 'DATA_MANAGEMENT_PARTIAL'
            : 'DATA_MANAGEMENT_FAILED',
        completedScopes,
        ...(safetyBackupPath === undefined ? {} : { safetyBackupPath }),
      }).catch(() => {});
    } finally {
      restoreInProgress = false;
      drainPaused = false;
      ports.scheduleDrain();
    }
  }

  return {
    /** @returns true=暂停新事件排干 */
    isDrainPaused: () => drainPaused,
    /** @returns true=恢复或破坏性数据动作正在写 live 数据 */
    isRestoreInProgress: () => restoreInProgress,
    /** @returns true=正在读取实时备份快照 */
    isSnapshotInProgress: () => snapshotInProgress,
    handleBackupSnapshotRequest,
    handleBackupRestoreRequest,
    handleDataManagementRequest,
  };
}
