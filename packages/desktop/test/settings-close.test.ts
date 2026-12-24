/**
 * 设置面板关闭按钮回归:右上角 × 与 Esc 一样只隐藏当前窗口
 * @author ZHANGYU1507
 * @date 2026-10-19
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

/** Tauri 窗口替身:记录 hide 调用 */
const tauri = vi.hoisted(() => ({ hide: vi.fn(async () => undefined) }));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ hide: tauri.hide }),
}));
vi.mock('@tauri-apps/api/event', () => ({
  emit: vi.fn(async () => undefined),
  listen: vi.fn(async () => undefined),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

/** 最小 DOM 节点:auto 创建所有 id,避免本测试关心功能面板全部结构 */
class FakeElement {
  readonly listeners = new Map<string, Array<() => void>>();
  readonly classList = {
    add: vi.fn(),
    remove: vi.fn(),
    toggle: vi.fn(),
  };
  textContent = '';
  value = '';
  checked = false;
  innerHTML = '';
  type = '';
  disabled = false;
  readonly dataset: Record<string, string> = {};

  addEventListener(type: string, listener: () => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  appendChild<T>(child: T): T {
    return child;
  }

  append(..._children: unknown[]): void {}

  replaceChildren(..._children: unknown[]): void {}

  setAttribute(_name: string, _value: string): void {}

  click(): void {
    for (const listener of this.listeners.get('click') ?? []) listener();
  }
}

describe('设置面板关闭按钮', () => {
  it('HTML 提供 settings-close,点击后调用当前窗口 hide', async () => {
    const html = readFileSync(new URL('../settings.html', import.meta.url), 'utf8');
    expect(html).toContain('id="settings-close"');

    const elements = new Map<string, FakeElement>();
    vi.stubGlobal('document', {
      getElementById: (id: string) => {
        if (!elements.has(id)) elements.set(id, new FakeElement());
        return elements.get(id)!;
      },
      createElement: () => new FakeElement(),
      addEventListener: vi.fn(),
    });

    await import('../src/settings-window');
    elements.get('settings-close')!.click();
    expect(tauri.hide).toHaveBeenCalledTimes(1);
  });
});
