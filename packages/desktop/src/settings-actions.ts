/**
 * REQ-018 动作列表：顺序/随机、指针拖拽排序、整行点击播放、测试反馈动作绑定。
 * 所有修改经主窗 config-patch 串行落盘，本模块不直接访问配置文件。
 * @author Claude
 * @date 2026-11-19
 */
import {
  ACTION_LABELS, ACTION_SETTINGS_LINES, DEFAULT_ACTION_CONFIG, PET_ACTION_IDS, PetActionId, TuanziConfig,
  moveActionBefore, normalizeActionConfig,
} from '@tuanzi/core';
import { FeatureCommandPayload } from './window-bus';

/** 设置窗动作控制器；onOpen 用主窗最新配置覆盖本地编辑态。 */
export interface ActionSettingsController {
  onOpen(config: TuanziConfig): void;
}

/** 按 id 取当前文档元素，缺失时由后续属性访问尽早暴露布局契约错误。 */
function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

/**
 * 绑定动作面板。
 *
 * @param send 发送主窗功能命令的通道
 * @returns 设置窗打开时的配置回填入口
 */
export function bindActionSettings(send: (payload: FeatureCommandPayload) => void): ActionSettingsController {
  const mode = el<HTMLSelectElement>('action-mode');
  const success = el<HTMLSelectElement>('action-test-success');
  const failure = el<HTMLSelectElement>('action-test-failure');
  const list = el<HTMLElement>('action-order-list');
  let current = { ...DEFAULT_ACTION_CONFIG, doubleClickOrder: [...DEFAULT_ACTION_CONFIG.doubleClickOrder] };
  let pointerDrag: {
    source: PetActionId;
    target: PetActionId | null;
    pointerId: number;
    startY: number;
    moved: boolean;
    row: HTMLElement;
    handle: HTMLElement;
  } | null = null;

  el('tab-btn-actions').textContent = ACTION_SETTINGS_LINES.tab;
  el('actions-title').textContent = ACTION_SETTINGS_LINES.title;
  el('action-mode-label').textContent = ACTION_SETTINGS_LINES.mode;
  el('action-order-title').textContent = ACTION_SETTINGS_LINES.order;
  el('action-test-success-label').textContent = ACTION_SETTINGS_LINES.testSuccess;
  el('action-test-failure-label').textContent = ACTION_SETTINGS_LINES.testFailure;
  el('actions-hint').textContent = ACTION_SETTINGS_LINES.hint;

  /** 用动作 ID 唯一来源重建下拉选项，避免 HTML 另维护一份会漂移的清单。 */
  function fillActionOptions(select: HTMLSelectElement): void {
    const options = PET_ACTION_IDS.map((id) => {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = ACTION_LABELS[id];
      return option;
    });
    select.replaceChildren(...options);
  }

  const sequence = document.createElement('option');
  sequence.value = 'sequence';
  sequence.textContent = ACTION_SETTINGS_LINES.sequence;
  const random = document.createElement('option');
  random.value = 'random';
  random.textContent = ACTION_SETTINGS_LINES.random;
  mode.replaceChildren(sequence, random);
  fillActionOptions(success);
  fillActionOptions(failure);

  /** 本地先更新再发完整子树；主窗保存失败由既有日志通路报告，不伪造成功提示。 */
  function save(): void {
    send({ kind: 'config-patch', patch: { actions: current } });
  }

  /** 清理指针拖拽的临时视觉状态，不在取消时写配置。 */
  function cancelPointerDrag(): void {
    if (!pointerDrag) return;
    delete pointerDrag.row.dataset.dragging;
    pointerDrag.row.style.transform = '';
    pointerDrag = null;
    delete list.dataset.dropEnd;
    for (const child of Array.from(list.children)) {
      delete (child as HTMLElement).dataset.dropBefore;
    }
  }

  /** 根据指针纵坐标寻找插入点；忽略正在移动的本体行，避免 transform 反过来影响命中。 */
  function dropTargetAt(clientY: number, source: PetActionId): PetActionId | null {
    for (const child of Array.from(list.children)) {
      const row = child as HTMLElement;
      const id = row.dataset.action as PetActionId | undefined;
      if (!id || id === source) continue;
      const rect = row.getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) return id;
    }
    return null;
  }

  /** 标记当前插入线，拖出列表末尾时给容器末尾提示。 */
  function markDropTarget(target: PetActionId | null): void {
    delete list.dataset.dropEnd;
    for (const child of Array.from(list.children)) {
      const row = child as HTMLElement;
      if (row.dataset.action === target) row.dataset.dropBefore = 'true';
      else delete row.dataset.dropBefore;
    }
    if (target === null) list.dataset.dropEnd = 'true';
  }

  /** 松开后只提交一次完整顺序；未过移动阈值视作普通点击。 */
  function commitPointerDrag(): void {
    if (!pointerDrag) return;
    const { source, target, moved } = pointerDrag;
    cancelPointerDrag();
    if (!moved) return;
    current = normalizeActionConfig({
      ...current,
      doubleClickOrder: moveActionBefore(current.doubleClickOrder, source, target),
    });
    save();
    renderOrder();
  }

  /** 重建动作列表：拖柄指针排序，整行单击播放，不保留上下排序按钮。 */
  function renderOrder(): void {
    const rows = current.doubleClickOrder.map((id) => {
      const row = document.createElement('div');
      row.className = 'list-row action-row';
      row.dataset.action = id;
      row.setAttribute('role', 'listitem');
      const handle = document.createElement('span');
      handle.className = 'action-drag-handle';
      handle.dataset.dragHandle = id;
      handle.textContent = '⠿';
      handle.title = '拖拽排序';
      handle.setAttribute('aria-label', `拖拽${ACTION_LABELS[id]}排序`);
      const name = document.createElement('button');
      name.type = 'button';
      name.className = 'action-play';
      name.dataset.play = id;
      name.textContent = ACTION_LABELS[id];
      name.setAttribute('aria-label', `播放${ACTION_LABELS[id]}`);
      row.addEventListener('click', (event) => {
        const target = event.target as HTMLElement | null;
        if (target?.dataset?.dragHandle) return; // 拖柄只排序，其他整行区域单击都播放
        send({ kind: 'action-play', action: id });
      });

      handle.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || pointerDrag) return;
        event.preventDefault();
        pointerDrag = {
          source: id, target: id, pointerId: event.pointerId, startY: event.clientY,
          moved: false, row, handle,
        };
        handle.setPointerCapture(event.pointerId);
      });
      handle.addEventListener('pointermove', (event) => {
        if (!pointerDrag || pointerDrag.pointerId !== event.pointerId) return;
        const deltaY = event.clientY - pointerDrag.startY;
        if (!pointerDrag.moved && Math.abs(deltaY) < 4) return;
        event.preventDefault();
        pointerDrag.moved = true;
        row.dataset.dragging = 'true';
        row.style.transform = `translateY(${deltaY}px)`;
        pointerDrag.target = dropTargetAt(event.clientY, pointerDrag.source);
        markDropTarget(pointerDrag.target);
      });
      handle.addEventListener('pointerup', (event) => {
        if (!pointerDrag || pointerDrag.pointerId !== event.pointerId) return;
        event.preventDefault();
        commitPointerDrag();
      });
      handle.addEventListener('pointercancel', (event) => {
        if (pointerDrag?.pointerId === event.pointerId) cancelPointerDrag();
      });
      handle.addEventListener('lostpointercapture', (event) => {
        if (pointerDrag?.pointerId === event.pointerId) cancelPointerDrag();
      });

      row.append(handle, name);
      return row;
    });
    list.replaceChildren(...rows);
  }

  mode.addEventListener('change', () => {
    current = normalizeActionConfig({ ...current, doubleClickMode: mode.value });
    save();
  });
  success.addEventListener('change', () => {
    current = normalizeActionConfig({ ...current, testSuccess: success.value });
    save();
  });
  failure.addEventListener('change', () => {
    current = normalizeActionConfig({ ...current, testFailure: failure.value });
    save();
  });
  renderOrder();

  return {
    onOpen(config: TuanziConfig): void {
      cancelPointerDrag();
      current = normalizeActionConfig(config.actions);
      mode.value = current.doubleClickMode;
      success.value = current.testSuccess;
      failure.value = current.testFailure;
      renderOrder();
    },
  };
}
