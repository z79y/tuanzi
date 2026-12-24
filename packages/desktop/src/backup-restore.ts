/**
 * REQ-011 恢复编排：统一校验、恢复前安全存档与可选数据替换；队列和暂停由主窗负责。
 *
 * @author Claude
 * @date 2026-11-17
 */
import {
  BackupArchive,
  ChatTurn,
  Memo,
  MemoryJournal,
  PetState,
  createBackupArchive,
  parseBackupArchive,
  serializeBackupArchive,
} from '@tuanzi/core';
import { parseBackupChatLog, prepareRestoredState } from './backup-model';

/** 恢复所需副作用端口；实现位于主窗，测试可全部替换。 */
export interface BackupRestorePorts {
  /** 当前恢复时间，ms epoch。 */
  now(): number;
  /** 仅在导入存档包含聊天记录时读取本机完整记录。 */
  readCurrentChat(): Promise<string>;
  /** 替换备忘录；实现需经过 memoChain。 */
  writeMemos(memos: Memo[]): Promise<void>;
  /** 替换完整聊天记录；实现需经过 logChain。 */
  replaceChatLog(turns: ChatTurn[]): Promise<void>;
  /** 仅在导入存档包含共同回忆时读取当前内存快照。 */
  readCurrentMemoryJournal(): Promise<MemoryJournal>;
  /** 原子替换共同回忆与周账；实现需经过 memoryChain。 */
  writeMemoryJournal(journal: MemoryJournal): Promise<void>;
  /** 写入恢复前安全存档，成功后才允许继续。 */
  writeSafetyBackup(archiveJson: string, now: number): Promise<string>;
  /** 原子保存恢复后的状态与状态栏快照。 */
  persistState(state: PetState): Promise<void>;
}

/** 恢复完成后的新内存快照与安全存档位置。 */
export interface BackupRestoreOutcome {
  state: PetState;
  memos?: Memo[];
  chatLog?: ChatTurn[];
  memoryJournal?: MemoryJournal;
  safetyBackupPath: string;
}

/**
 * 校验并恢复一个存档；省略的可选数据保持本机现状，不解释成清空。
 *
 * @param input 来自事件总线的不可信存档对象
 * @param currentState 当前实时团子状态
 * @param currentMemos 当前实时备忘录
 * @param ports 文件与状态持久化端口
 * @returns 全部写入成功后的新内存快照
 * @throws 校验、安全存档或任一写盘失败时抛出；安全存档失败保证不写 live 数据
 */
export async function restoreBackupArchive(
  input: unknown,
  currentState: PetState,
  currentMemos: Memo[],
  ports: BackupRestorePorts,
): Promise<BackupRestoreOutcome> {
  // 事件载荷跨越窗口边界，不能信任 TypeScript 类型；序列化后再走 core 唯一校验入口。
  const archive = parseBackupArchive(JSON.stringify(input));
  const now = ports.now();
  const currentChat = archive.chatLog === undefined ? '' : await ports.readCurrentChat();
  const currentMemoryJournal = archive.memoryJournal === undefined
    ? null
    : await ports.readCurrentMemoryJournal();
  const safetyArchive = createBackupArchive(currentState, now, {
    ...(archive.memos === undefined ? {} : { memos: currentMemos }),
    ...(archive.chatLog === undefined ? {} : { chatLog: parseBackupChatLog(currentChat) }),
    ...(currentMemoryJournal === null ? {} : { memoryJournal: currentMemoryJournal }),
  });
  const safetyBackupPath = await ports.writeSafetyBackup(serializeBackupArchive(safetyArchive), now);

  if (archive.memos !== undefined) await ports.writeMemos(archive.memos);
  if (archive.chatLog !== undefined) await ports.replaceChatLog(archive.chatLog);
  if (archive.memoryJournal !== undefined) await ports.writeMemoryJournal(archive.memoryJournal);
  const restoredState = prepareRestoredState(archive.state, now);
  await ports.persistState(restoredState);

  return {
    state: restoredState,
    ...(archive.memos === undefined ? {} : { memos: archive.memos }),
    ...(archive.chatLog === undefined ? {} : { chatLog: archive.chatLog }),
    ...(archive.memoryJournal === undefined ? {} : { memoryJournal: archive.memoryJournal }),
    safetyBackupPath,
  };
}
