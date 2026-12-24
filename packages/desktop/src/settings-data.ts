/**
 * REQ-017 设置窗数据管理控制器：分类数量、准确范围、二次确认与主窗结果反馈。
 * 本模块不读写业务文件；所有破坏性动作都由主窗唯一执行。
 * @author Claude
 * @date 2026-11-18
 */
import { emit, listen } from '@tauri-apps/api/event';
import {
  DATA_MANAGEMENT_LINES,
  DataManagementAction,
  DataManagementStats,
  dataManagementConfirmationLine,
  dataManagementCountLine,
  dataManagementFailureLine,
  dataManagementSuccessLine,
} from '@tuanzi/core';
import {
  EV_DATA_MANAGEMENT_REQUEST,
  EV_DATA_MANAGEMENT_RESULT,
  DataManagementRequest,
  DataManagementResult,
} from './window-bus';

/** 设置窗数据管理控制器；快照只更新数量，不会覆盖正在展示的确认范围。 */
export interface DataManagementSettingsController {
  /**
   * 应用主窗最新真实计数。
   * @param stats 聊天、备忘、个体回忆与同行奖励条数
   * @returns 无返回值
   */
  onSnapshot(stats: DataManagementStats): void;
}

/** 按 id 获取本窗元素；HTML 缺少契约节点时在后续操作中显式失败。 */
function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const ACTIONS: readonly DataManagementAction[] = ['clear-chat', 'clear-memos', 'clear-memories', 'rehatch'];
const ACTION_BUTTON: Record<DataManagementAction, string> = {
  'clear-chat': 'data-clear-chat',
  'clear-memos': 'data-clear-memos',
  'clear-memories': 'data-clear-memories',
  rehatch: 'data-rehatch',
};
const ACTION_LABEL: Record<DataManagementAction, string> = {
  'clear-chat': DATA_MANAGEMENT_LINES.clearChat,
  'clear-memos': DATA_MANAGEMENT_LINES.clearMemos,
  'clear-memories': DATA_MANAGEMENT_LINES.clearMemories,
  rehatch: DATA_MANAGEMENT_LINES.rehatch,
};

/**
 * 绑定数据管理按钮与确认区。
 * @returns 主窗功能快照的计数回填入口
 */
export function bindDataManagementSettings(): DataManagementSettingsController {
  const confirmBox = el<HTMLElement>('data-confirm');
  const confirmCopy = el<HTMLElement>('data-confirm-copy');
  const confirmButton = el<HTMLButtonElement>('data-confirm-action');
  const cancelButton = el<HTMLButtonElement>('data-cancel');
  const status = el<HTMLElement>('data-status');
  let stats: DataManagementStats = { chatEntries: 0, memoEntries: 0, memoryEntries: 0, companionUnlocks: 0 };
  let pendingAction: DataManagementAction | null = null;
  let busy = false;
  let sequence = 0;
  let pendingRequest: { id: string; resolve(result: DataManagementResult): void } | null = null;

  el<HTMLElement>('data-title').textContent = DATA_MANAGEMENT_LINES.title;
  el<HTMLElement>('data-confirm-title').textContent = DATA_MANAGEMENT_LINES.confirmTitle;
  confirmButton.textContent = DATA_MANAGEMENT_LINES.confirm;
  cancelButton.textContent = DATA_MANAGEMENT_LINES.cancel;
  for (const action of ACTIONS) {
    el<HTMLButtonElement>(ACTION_BUTTON[action]).textContent = ACTION_LABEL[action];
  }
  el<HTMLElement>('data-clear-chat-hint').textContent = DATA_MANAGEMENT_LINES.clearChatHint;
  el<HTMLElement>('data-clear-memos-hint').textContent = DATA_MANAGEMENT_LINES.clearMemosHint;
  el<HTMLElement>('data-clear-memories-hint').textContent = DATA_MANAGEMENT_LINES.clearMemoriesHint;
  el<HTMLElement>('data-rehatch-hint').textContent = DATA_MANAGEMENT_LINES.rehatchHint;

  /** 刷新数量与防双击状态；执行期间不能通过取消制造“已中止”的错觉。 */
  function update(): void {
    for (const action of ACTIONS) {
      el<HTMLButtonElement>(ACTION_BUTTON[action]).disabled = busy;
      el<HTMLElement>(`${ACTION_BUTTON[action]}-count`).textContent = dataManagementCountLine(action, stats);
    }
    confirmButton.disabled = busy || pendingAction === null;
    cancelButton.disabled = busy;
  }

  /** 关闭未执行确认；此函数只在非 busy 时调用，保证取消语义是零写入。 */
  function closeConfirmation(): void {
    pendingAction = null;
    confirmBox.classList.remove('on');
    update();
  }

  void listen<DataManagementResult>(EV_DATA_MANAGEMENT_RESULT, (event) => {
    if (pendingRequest?.id !== event.payload.requestId) return;
    const resolve = pendingRequest.resolve;
    pendingRequest = null;
    resolve(event.payload);
  }).catch(() => {});

  for (const action of ACTIONS) {
    el<HTMLButtonElement>(ACTION_BUTTON[action]).addEventListener('click', () => {
      if (busy) return;
      pendingAction = action;
      confirmCopy.textContent = dataManagementConfirmationLine(action, stats);
      status.textContent = '';
      confirmBox.classList.add('on');
      update();
    });
  }
  cancelButton.addEventListener('click', () => {
    if (!busy) closeConfirmation();
  });
  confirmButton.addEventListener('click', () => void (async () => {
    if (busy || pendingAction === null) return;
    const action = pendingAction;
    busy = true;
    status.textContent = DATA_MANAGEMENT_LINES.working;
    update();
    sequence += 1;
    const id = `${Date.now()}-${sequence}`;
    const waiting = new Promise<DataManagementResult>((resolve) => {
      pendingRequest = { id, resolve };
    });
    try {
      const payload: DataManagementRequest = { requestId: id, action };
      await emit<DataManagementRequest>(EV_DATA_MANAGEMENT_REQUEST, payload);
      const result = await waiting;
      status.textContent = result.ok
        ? dataManagementSuccessLine(action, result.safetyBackupPath)
        : dataManagementFailureLine(
            result.error ?? 'DATA_MANAGEMENT_FAILED',
            result.completedScopes ?? [],
            result.safetyBackupPath,
          );
    } catch {
      pendingRequest = null;
      status.textContent = dataManagementFailureLine('DATA_MANAGEMENT_FAILED');
    } finally {
      busy = false;
      closeConfirmation();
    }
  })());

  update();
  return {
    onSnapshot(next: DataManagementStats): void {
      stats = { ...next };
      if (pendingAction !== null && !busy) {
        confirmCopy.textContent = dataManagementConfirmationLine(pendingAction, stats);
      }
      update();
    },
  };
}
