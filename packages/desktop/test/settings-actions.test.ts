/**
 * REQ-018 设置窗动作排序、模式切换与测试反馈绑定交互测试。
 * @author Claude
 * @date 2026-11-19
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_TUANZI_CONFIG } from '@tuanzi/core';

/** 只实现动作面板用到的 DOM 能力；事件由测试主动触发。 */
class FakeElement {
  readonly listeners = new Map<string, Array<(event?: any) => void>>();
  readonly children: FakeElement[] = [];
  readonly dataset: Record<string, string> = {};
  readonly attributes: Record<string, string> = {};
  readonly style: Record<string, string> = {};
  value = '';
  textContent = '';
  disabled = false;
  type = '';
  className = '';
  focused = false;
  rectTop = 0;
  capturedPointer: number | null = null;

  addEventListener(type: string, listener: (event?: any) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  append(...children: FakeElement[]): void { this.children.push(...children); }
  appendChild(child: FakeElement): FakeElement { this.children.push(child); return child; }
  replaceChildren(...children: FakeElement[]): void { this.children.splice(0, this.children.length, ...children); }
  setAttribute(name: string, value: string): void { this.attributes[name] = value; }
  fire(type: string, event: Record<string, unknown> = {}): void {
    for (const fn of this.listeners.get(type) ?? []) fn({ preventDefault: vi.fn(), ...event });
  }
  click(): void { if (!this.disabled) this.fire('click'); }
  change(): void { this.fire('change'); }
  focus(): void { this.focused = true; }
  setPointerCapture(pointerId: number): void { this.capturedPointer = pointerId; }
  releasePointerCapture(pointerId: number): void { if (this.capturedPointer === pointerId) this.capturedPointer = null; }
  getBoundingClientRect(): { top: number; height: number } { return { top: this.rectTop, height: 20 }; }
  querySelector(selector: string): FakeElement | null {
    const direction = selector.match(/data-direction="(-?1)"/)?.[1];
    for (const child of this.children) {
      if (direction !== undefined && child.dataset.direction === direction) return child;
      if (selector === '[data-play]' && child.dataset.play !== undefined) return child;
      if (selector === '[data-drag-handle]' && child.dataset.dragHandle !== undefined) return child;
      const nested = child.querySelector(selector);
      if (nested) return nested;
    }
    return null;
  }
}

describe('设置窗动作面板', () => {
  it('打开回填偏好；无上下按钮,顺序/随机和成功/失败选择都发完整 actions patch', async () => {
    const elements = new Map<string, FakeElement>();
    vi.stubGlobal('document', {
      getElementById: (id: string) => {
        if (!elements.has(id)) elements.set(id, new FakeElement());
        return elements.get(id)!;
      },
      createElement: () => new FakeElement(),
    });
    const sent: any[] = [];
    const { bindActionSettings } = await import('../src/settings-actions');
    const controller = bindActionSettings((payload) => sent.push(payload));
    controller.onOpen(DEFAULT_TUANZI_CONFIG);

    const list = elements.get('action-order-list')!;
    expect(list.children).toHaveLength(10);
    expect(list.children[0]!.dataset.action).toBe('spin');
    expect(list.children[0]!.querySelector('[data-direction="1"]')).toBeNull();

    const mode = elements.get('action-mode')!;
    mode.value = 'random';
    mode.change();
    expect(sent.at(-1).patch.actions.doubleClickMode).toBe('random');

    const success = elements.get('action-test-success')!;
    success.value = 'dance';
    success.change();
    const failure = elements.get('action-test-failure')!;
    failure.value = 'bubble';
    failure.change();
    expect(sent.at(-2).patch.actions.testSuccess).toBe('dance');
    expect(sent.at(-1).patch.actions.testFailure).toBe('bubble');
    expect(sent).toHaveLength(3);
  });

  it('整个动作行单击立即播放;指针拖拽完成排序并保存完整顺序', async () => {
    const elements = new Map<string, FakeElement>();
    vi.stubGlobal('document', {
      getElementById: (id: string) => {
        if (!elements.has(id)) elements.set(id, new FakeElement());
        return elements.get(id)!;
      },
      createElement: () => new FakeElement(),
    });
    const sent: any[] = [];
    const { bindActionSettings } = await import('../src/settings-actions');
    const controller = bindActionSettings((payload) => sent.push(payload));
    controller.onOpen(DEFAULT_TUANZI_CONFIG);

    const list = elements.get('action-order-list')!;
    const first = list.children[0]!;
    first.fire('click', { target: first });
    expect(sent.at(-1)).toEqual({ kind: 'action-play', action: 'spin' });

    const handle = first.querySelector('[data-drag-handle]')!;
    expect(handle).toBeDefined();
    first.fire('click', { target: handle });
    expect(sent).toHaveLength(1);
    list.children.forEach((row, index) => { row.rectTop = index * 20; });
    handle.fire('pointerdown', { pointerId: 7, clientY: 10, button: 0 });
    expect(handle.capturedPointer).toBe(7);
    handle.fire('pointermove', { pointerId: 7, clientY: 59 });
    handle.fire('pointerup', { pointerId: 7, clientY: 59 });
    expect(sent.at(-1).patch.actions.doubleClickOrder.slice(0, 3)).toEqual(['backflip', 'happy', 'spin']);

    const writeCount = sent.length;
    list.children.forEach((row, index) => { row.rectTop = index * 20; });
    const nextHandle = list.children[0]!.querySelector('[data-drag-handle]')!;
    nextHandle.fire('pointerdown', { pointerId: 8, clientY: 10, button: 0 });
    nextHandle.fire('pointermove', { pointerId: 8, clientY: 12 });
    nextHandle.fire('pointerup', { pointerId: 8, clientY: 12 });
    expect(sent).toHaveLength(writeCount);

    nextHandle.fire('pointerdown', { pointerId: 9, clientY: 10, button: 0 });
    nextHandle.fire('pointermove', { pointerId: 9, clientY: 59 });
    nextHandle.fire('pointercancel', { pointerId: 9, clientY: 59 });
    expect(sent).toHaveLength(writeCount);
  });
});
