/**
 * REQ-015 记录窗同行图鉴视图模型：把 core 唯一奖励与长期事实整理为只读展示数据。
 * @author Claude
 * @date 2026-11-18
 */
import {
  COMPANION_LINES,
  CompanionRewardId,
  MemoryJournal,
  companionNextLine,
  getCompanionCodex,
  memoryDateLabel,
} from '@tuanzi/core';

/** 图鉴单项；detailText 在已解锁时展示真实来源，未解锁时展示追求目标。 */
export interface CompanionViewItem {
  id: CompanionRewardId;
  title: string;
  unlocked: boolean;
  statusText: string;
  progressText: string;
  detailText: string;
  comment: string | null;
}

/** 同行图鉴完整只读视图。 */
export interface CompanionViewModel {
  title: string;
  isCompanion: boolean;
  statusText: string;
  nextText: string;
  items: CompanionViewItem[];
}

/**
 * 构造同行图鉴；未解锁奖励只有目标和持久化进度，没有虚构日期或来源。
 * @param journal 主窗广播的同一份持久化 journal
 * @returns 不含 DOM 依赖的图鉴展示模型
 */
export function buildCompanionView(journal: MemoryJournal): CompanionViewModel {
  const codex = getCompanionCodex(journal);
  const next = codex.items.find((item) => item.id === codex.nextRewardId);
  return {
    title: COMPANION_LINES.codexTitle,
    isCompanion: codex.isCompanion,
    statusText: codex.isCompanion ? COMPANION_LINES.activeStatus : COMPANION_LINES.lockedStatus,
    nextText: companionNextLine(codex.isCompanion, next?.title ?? null),
    items: codex.items.map((item) => ({
      id: item.id,
      title: item.title,
      unlocked: item.unlocked,
      statusText: item.unlocked ? COMPANION_LINES.unlocked : COMPANION_LINES.locked,
      progressText: `${item.progress}/${item.target}`,
      detailText: item.unlocked && item.unlockedAt !== null
        ? `${memoryDateLabel(item.unlockedAt)} · ${item.fact ?? ''}`
        : item.goal,
      comment: item.comment,
    })),
  };
}
