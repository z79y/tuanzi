/**
 * REQ-014 记录窗共同回忆视图模型：把 core 持久化事实整理为可测试的只读展示数据。
 * @author Claude
 * @date 2026-11-18
 */
import {
  HISTORY_LINES,
  MEMORIES_DAMAGED_LINE,
  MEMORIES_READ_ONLY_LINE,
  MEMORY_EMPTY_LINE,
  MemoryJournal,
  getWeeklySummary,
  listSharedMemories,
  memoryDateLabel,
  weeklySummaryLine,
} from '@tuanzi/core';

/** 单条回忆展示数据；全部字段最终以 textContent 渲染。 */
export interface MemoryViewItem {
  id: string;
  date: string;
  title: string;
  fact: string;
  comment: string;
}

/** 共同回忆页完整只读视图；空态与损坏提示彼此独立。 */
export interface MemoryViewModel {
  weeklyTitle: string;
  weeklyText: string;
  items: MemoryViewItem[];
  emptyText: string | null;
  errorText: string | null;
}

/**
 * 构造共同回忆页数据；按源时间倒序并读取当前本地周账。
 * @param journal 主窗广播的同一份持久化 journal
 * @param now 查看时刻(ms epoch)，决定“本周”边界
 * @param corrupted 本次启动是否发现损坏文件
 * @param writeAllowed 原文件是否允许被新账覆盖；读取/隔离失败时为 false
 * @returns 不含 DOM 依赖的展示模型
 */
export function buildMemoryView(
  journal: MemoryJournal,
  now: number,
  corrupted: boolean,
  writeAllowed = true,
): MemoryViewModel {
  const items = listSharedMemories(journal).map((memory) => ({
    id: memory.id,
    date: memoryDateLabel(memory.occurredAt),
    title: memory.title,
    fact: memory.fact,
    comment: memory.comment,
  }));
  return {
    weeklyTitle: HISTORY_LINES.weeklyTitle,
    weeklyText: weeklySummaryLine(getWeeklySummary(journal, now)),
    items,
    emptyText: items.length === 0 ? MEMORY_EMPTY_LINE : null,
    errorText: !writeAllowed
      ? MEMORIES_READ_ONLY_LINE
      : corrupted
        ? MEMORIES_DAMAGED_LINE
        : null,
  };
}
