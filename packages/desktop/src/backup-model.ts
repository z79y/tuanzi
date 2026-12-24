/**
 * REQ-011 桌面备份编排纯逻辑：快照组装、完整聊天记录解析与恢复时间锚重置。
 *
 * @author Claude
 * @date 2026-11-17
 */
import {
  BackupArchive,
  BackupArchiveError,
  ChatTurn,
  Memo,
  MemoryJournal,
  PetState,
  createBackupArchive,
  utcDay,
  withDefaults,
} from '@tuanzi/core';

/** 主窗生成快照所需的全部输入；include* 是用户明确选择的隐私范围。 */
export interface SnapshotArchiveInput {
  state: PetState;
  /** 导出时间，ms epoch。 */
  exportedAt: number;
  memos: Memo[];
  chatText: string;
  includeMemos: boolean;
  includeChat: boolean;
  /** 当前共同回忆、同行成长与周账；includeMemories=true 时才进入存档。 */
  memoryJournal?: MemoryJournal;
  /** 隐私选择，缺省/false 均不包含共同回忆。 */
  includeMemories?: boolean;
}

/**
 * 严格解析完整 chat-log.jsonl；备份不能像运行时记忆那样静默跳坏行或截尾。
 *
 * @param text 聊天记录全文
 * @returns 逐行 JSON 数据；结构合法性由 core 统一存档校验继续检查
 * @throws BackupArchiveError 任一非空行不是合法 JSON 时抛出
 */
export function parseBackupChatLog(text: string): ChatTurn[] {
  const turns: unknown[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      turns.push(JSON.parse(line) as unknown);
    } catch {
      throw new BackupArchiveError('invalid-field', 'chatLog');
    }
  }
  return turns as ChatTurn[];
}

/**
 * 含聊天的快照必须先等已排队 append 完成，再读取全文，避免漏掉最新回答。
 *
 * @param flushWrites 当前 logChain 的等待端口
 * @param readChat 严格聊天全文读取端口
 * @returns 队列清空后读到的完整 JSONL 文本
 * @throws 等待或读取失败时向调用方抛出，不生成缺尾备份
 */
export async function readBackupChatAfterWrites(
  flushWrites: () => Promise<void>,
  readChat: () => Promise<string>,
): Promise<string> {
  await flushWrites();
  return readChat();
}

/**
 * 创建本地与 GitHub 共用的实时快照；未选择的隐私数据不会出现在结果里。
 *
 * @param input 当前状态、可选数据与导出范围
 * @returns 完整版本化存档
 * @throws BackupArchiveError 任一数据不符合统一存档契约时抛出
 */
export function buildSnapshotArchive(input: SnapshotArchiveInput): BackupArchive {
  return createBackupArchive(withDefaults(input.state), input.exportedAt, {
    ...(input.includeMemos ? { memos: input.memos } : {}),
    ...(input.includeChat ? { chatLog: parseBackupChatLog(input.chatText) } : {}),
    ...(input.includeMemories && input.memoryJournal ? { memoryJournal: input.memoryJournal } : {}),
  });
}

/**
 * 恢复冻结存档后从当下继续生活，避免把云端存放时长再次结算成衰减。
 *
 * @param state 已通过存档校验的状态
 * @param now 恢复完成时间，ms epoch
 * @returns 不共享事件去重表引用的新状态
 */
export function prepareRestoredState(state: PetState, now: number): PetState {
  return {
    ...state,
    eventDedup: { ...state.eventDedup },
    lastSettledAt: now,
    lastSessionDay: utcDay(now),
  };
}

/**
 * 生成本地导出默认文件名。
 *
 * @param exportedAt 导出时间，ms epoch
 * @returns 不含路径分隔符的 JSON 文件名
 */
export function backupFileName(exportedAt: number): string {
  return `tuanzi-backup-${new Date(exportedAt).toISOString().replace(/:/g, '-')}.json`;
}
