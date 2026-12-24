/**
 * REQ-017 设置窗数据管理交互测试：二次确认、取消零请求、防双击与真实失败反馈。
 * @author Claude
 * @date 2026-11-18
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const tauri = vi.hoisted(() => ({
  listeners: new Map<string, (event: { payload: any }) => void>(),
  emitted: [] as { event: string; payload: any }[],
  nextError: undefined as string | undefined,
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (event: string, callback: (event: { payload: any }) => void) => {
    tauri.listeners.set(event, callback);
    return () => {};
  }),
  emit: vi.fn(async (event: string, payload: any) => {
    tauri.emitted.push({ event, payload });
    if (event === 'tuanzi:data-management-request') {
      tauri.listeners.get('tuanzi:data-management-result')?.({
        payload: { requestId: payload.requestId, action: payload.action, ok: !tauri.nextError, error: tauri.nextError },
      });
    }
  }),
}));

/** 只实现数据管理设置区使用的 DOM 能力。 */
class FakeElement {
  readonly listeners = new Map<string, Array<() => void>>();
  readonly classes = new Set<string>();
  readonly classList = {
    add: (name: string) => this.classes.add(name),
    remove: (name: string) => this.classes.delete(name),
    toggle: (name: string, on: boolean) => { if (on) this.classes.add(name); else this.classes.delete(name); },
  };
  textContent = '';
  disabled = false;

  addEventListener(type: string, listener: () => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  click(): void {
    for (const listener of this.listeners.get('click') ?? []) listener();
  }
}

describe('REQ-017 设置窗数据管理', () => {
  it('范围与数量先进确认；取消零写入，确认防双击，失败不显示成功', async () => {
    const elements = new Map<string, FakeElement>();
    vi.stubGlobal('document', {
      getElementById: (id: string) => {
        if (!elements.has(id)) elements.set(id, new FakeElement());
        return elements.get(id)!;
      },
    });
    const { bindDataManagementSettings } = await import('../src/settings-data');
    const controller = bindDataManagementSettings();
    controller.onSnapshot({
      chatEntries: 8, memoEntries: 2, memoryEntries: 3, companionUnlocks: 1,
    });

    elements.get('data-clear-chat')!.click();
    expect(tauri.emitted).toHaveLength(0);
    expect(elements.get('data-confirm-copy')!.textContent).toContain('8 条');
    expect(elements.get('data-confirm-copy')!.textContent).toContain('不影响宠物状态、备忘录、共同回忆和设置');
    elements.get('data-cancel')!.click();
    expect(elements.get('data-confirm')!.classes.has('on')).toBe(false);
    expect(tauri.emitted).toHaveLength(0);

    elements.get('data-clear-chat')!.click();
    elements.get('data-confirm-action')!.click();
    elements.get('data-confirm-action')!.click();
    await vi.waitFor(() => expect(elements.get('data-status')!.textContent).toContain('已清空聊天记录'));
    expect(tauri.emitted.filter((call) => call.event === 'tuanzi:data-management-request')).toHaveLength(1);

    tauri.nextError = 'DATA_MANAGEMENT_BACKUP_FAILED';
    elements.get('data-rehatch')!.click();
    expect(elements.get('data-confirm-copy')!.textContent).toContain('安全备份');
    expect(elements.get('data-confirm-copy')!.textContent).toContain('保留设置、聊天记录、备忘录和 GitHub 连接');
    elements.get('data-confirm-action')!.click();
    await vi.waitFor(() => expect(elements.get('data-status')!.textContent).toContain('安全备份失败'));
    expect(elements.get('data-status')!.textContent).not.toContain('重新孵化完成');
    expect(elements.get('data-rehatch')!.disabled).toBe(false);
  });

  it('复用存档页滚动区且不提供清空整个目录的总开关', () => {
    const html = readFileSync(join(__dirname, '../settings.html'), 'utf8');
    for (const id of ['data-clear-chat', 'data-clear-memos', 'data-clear-memories', 'data-rehatch', 'data-confirm-action']) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toMatch(/id="tab-backup"[\s\S]*id="data-clear-chat"/);
    expect(html).not.toMatch(/一键清空|清空整个|清空全部数据/);
  });
});
