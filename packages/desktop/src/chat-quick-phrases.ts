/**
 * 快捷语录弹层(REQ-010):纯 DOM 绑定——渲染列表/开关/点选,零 tauri 依赖(可假 DOM 单测)
 * 窗口伸缩/提交流程经 actions 回调注入,由 chat-window.ts 接 tauri
 * @author ZHANGYU1507
 * @date 2026-10-28
 */

/** 列表行高(px)、行间距(px)与容器纵向内边距/边框(px)——与 chat.html 样式同源 */
export const PHRASE_ROW_PX = 28;
export const PHRASE_GAP_PX = 4;
export const PHRASE_LIST_PAD_PX = 12;
export const PHRASE_LIST_BORDER_PX = 6;

/**
 * 语录列表完整外高(px):所有行与真实行间距、内边距、边框都计入,末行后没有行间距。
 * @param count 列表项数量
 * @returns 聊天窗需要额外容纳的列表高度
 */
export function phraseListHeight(count: number): number {
  return count * PHRASE_ROW_PX + Math.max(0, count - 1) * PHRASE_GAP_PX
    + PHRASE_LIST_PAD_PX + PHRASE_LIST_BORDER_PX;
}

export interface QuickPhraseEls {
  /** ⚡ 开关钮 */
  button: HTMLElement;
  /** 列表容器(初始 hidden) */
  list: HTMLElement;
}

export interface QuickPhraseActions {
  /** 点选某条:与打字提交同路(调用方负责后续关窗语义) */
  submit(text: string): void;
  /** 展开:请求窗口向下长 listHeightPx */
  expand(listHeightPx: number): void;
  /** 收起:请求窗口缩回原高 */
  collapse(): void;
}

export interface QuickPhrasePanel {
  /** 收起列表(幂等;已关不重复 collapse) */
  hide(): void;
  isOpen(): boolean;
}

/**
 * 绑定快捷语录:bind 时一次性渲染列表项;⚡ 切换展开/收起;
 * 点 item = 先收起(缩窗)再 submit(与打字同通路)。
 */
export function bindQuickPhrases(
  phrases: readonly string[],
  els: QuickPhraseEls,
  actions: QuickPhraseActions,
): QuickPhrasePanel {
  let open = false;

  const panel: QuickPhrasePanel = {
    hide(): void {
      if (!open) return;
      open = false;
      els.list.hidden = true;
      actions.collapse();
    },
    isOpen(): boolean {
      return open;
    },
  };

  for (const text of phrases) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'phrase-item';
    item.textContent = text;
    item.addEventListener('click', () => {
      panel.hide(); // 先收(缩窗)再发,避免关窗动画里还撑着列表
      actions.submit(text);
    });
    els.list.appendChild(item);
  }

  els.button.addEventListener('click', (e) => {
    e.preventDefault(); // 钮在 form 里,防触发表单提交
    if (open) {
      panel.hide();
    } else {
      open = true;
      els.list.hidden = false;
      actions.expand(phraseListHeight(phrases.length));
    }
  });

  return panel;
}
