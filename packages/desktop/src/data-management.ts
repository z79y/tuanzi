/**
 * REQ-017 本地数据管理编排：每类清空只写一个目标，重新孵化先安全备份再替换个体数据。
 * 主窗负责互斥、事件暂停与队列注入；本模块只编排可替换副作用端口。
 * @author Claude
 * @date 2026-11-18
 */
import {
  ChatTurn,
  DataManagementAction,
  DataManagementScope,
  Memo,
  MemoryJournal,
  PetState,
  clearPersonalMemories,
  createBackupArchive,
  createRehatchMemoryJournal,
  newPet,
  serializeBackupArchive,
} from '@tuanzi/core';

/** 执行动作时的 live 数据只读快照；调用方在全部成功后才替换自己的内存。 */
export interface LocalDataSnapshot {
  state: PetState;
  memos: Memo[];
  memoryJournal: MemoryJournal;
}

/** 文件与状态副作用端口；实现必须沿用各文件既有串行队列和原子写。 */
export interface LocalDataActionPorts {
  /** 当前执行时间，ms epoch。 */
  now(): number;
  /** 等待 logChain 中既有 append 全部结束。 */
  flushChatWrites(): Promise<void>;
  /** 经 logChain 原子替换完整聊天记录。 */
  replaceChatLog(turns: ChatTurn[]): Promise<void>;
  /** 经 memoChain 原子替换备忘录。 */
  writeMemos(memos: Memo[]): Promise<void>;
  /** 经 memoryChain 原子替换共同回忆与匿名周账。 */
  writeMemoryJournal(journal: MemoryJournal): Promise<void>;
  /** 写入重新孵化前安全存档，成功后才允许继续。 */
  writeSafetyBackup(archiveJson: string, now: number): Promise<string>;
  /** 原子保存新状态，并刷新状态栏快照。 */
  persistState(state: PetState): Promise<void>;
}

/** 成功完成后供主窗同步内存的结果；缺省字段表示该类数据未被触碰。 */
export interface LocalDataActionOutcome {
  action: DataManagementAction;
  state?: PetState;
  memos?: Memo[];
  chatLog?: ChatTurn[];
  memoryJournal?: MemoryJournal;
  safetyBackupPath?: string;
}

/** 失败阶段：backup 保证 live 零写入；write 可能含已完成的原子范围。 */
export type DataManagementFailureStage = 'backup' | 'write';

/** 可审计的破坏性操作失败；cause 只留日志，不由设置窗直接回显。 */
export class DataManagementError extends Error {
  /**
   * @param action 本次失败动作
   * @param stage 安全备份或 live 写入阶段
   * @param completedScopes 已确认落盘的原子范围
   * @param safetyBackupPath 已成功建立的安全存档；备份失败时为空
   * @param cause 原始文件系统或序列化错误
   */
  constructor(
    readonly action: DataManagementAction,
    readonly stage: DataManagementFailureStage,
    readonly completedScopes: DataManagementScope[],
    readonly safetyBackupPath: string | undefined,
    cause: unknown,
  ) {
    super(`Data management action failed: ${action}`, { cause });
    this.name = 'DataManagementError';
  }
}

/**
 * 执行一个已经由用户二次确认的本地数据动作。
 * 清聊天严格先 flush 再替换；重新孵化的安全存档不包含明确保留的聊天、备忘录、配置或授权。
 *
 * @param action 已确认的分类动作
 * @param current 当前 live 数据快照
 * @param ports 串行文件写入与安全备份端口
 * @returns 全部写入成功后的内存替换结果
 * @throws DataManagementError 任一步失败；completedScopes 如实列出已落盘范围
 */
export async function executeLocalDataAction(
  action: DataManagementAction,
  current: LocalDataSnapshot,
  ports: LocalDataActionPorts,
): Promise<LocalDataActionOutcome> {
  const completedScopes: DataManagementScope[] = [];
  let safetyBackupPath: string | undefined;
  try {
    switch (action) {
      case 'clear-chat':
        await ports.flushChatWrites();
        await ports.replaceChatLog([]);
        return { action, chatLog: [] };
      case 'clear-memos':
        await ports.writeMemos([]);
        return { action, memos: [] };
      case 'clear-memories': {
        const memoryJournal = clearPersonalMemories(current.memoryJournal, ports.now());
        await ports.writeMemoryJournal(memoryJournal);
        return { action, memoryJournal };
      }
      case 'rehatch': {
        const now = ports.now();
        const safety = createBackupArchive(current.state, now, { memoryJournal: current.memoryJournal });
        try {
          safetyBackupPath = await ports.writeSafetyBackup(serializeBackupArchive(safety), now);
        } catch (error) {
          throw new DataManagementError(action, 'backup', [], undefined, error);
        }
        const memoryJournal = createRehatchMemoryJournal(current.memoryJournal, now, now);
        await ports.writeMemoryJournal(memoryJournal);
        completedScopes.push('memories');
        const state = newPet('团子', now);
        await ports.persistState(state);
        completedScopes.push('state');
        return { action, state, memoryJournal, safetyBackupPath };
      }
    }
  } catch (error) {
    if (error instanceof DataManagementError) throw error;
    throw new DataManagementError(action, 'write', completedScopes, safetyBackupPath, error);
  }
}
