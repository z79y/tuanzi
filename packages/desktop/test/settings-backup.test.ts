/**
 * REQ-011 设置窗存档操作链路测试：实时快照导出与预览确认后恢复。
 *
 * @author Claude
 * @date 2026-11-17
 */
import { describe, expect, it, vi } from 'vitest';
import { createBackupArchive, createMemoryJournal, DEFAULT_TUANZI_CONFIG, newPet, serializeBackupArchive } from '@tuanzi/core';

const tauri = vi.hoisted(() => ({
  listeners: new Map<string, (event: { payload: any }) => void>(),
  emitted: [] as { event: string; payload: any }[],
  invoked: [] as { command: string; args: any }[],
  archiveText: '',
  hasToken: false,
  deleteTokenFails: false,
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (command: string, args: any) => {
    tauri.invoked.push({ command, args });
    if (command === 'read_backup_file') return tauri.archiveText;
    if (command === 'github_has_token') return tauri.hasToken;
    if (command === 'github_delete_token') {
      if (tauri.deleteTokenFails) throw new Error('keychain denied');
      tauri.hasToken = false;
    }
    if (command === 'github_request') return { status: 200, body: { login: 'tuanzi-user' } };
    return undefined;
  }),
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (event: string, callback: (event: { payload: any }) => void) => {
    tauri.listeners.set(event, callback);
    return () => {};
  }),
  emit: vi.fn(async (event: string, payload: any) => {
    tauri.emitted.push({ event, payload });
    if (event === 'tuanzi:backup-snapshot-request') {
      const archive = createBackupArchive(newPet('团子', 1), 2);
      tauri.listeners.get('tuanzi:backup-snapshot-result')?.({ payload: { requestId: payload.requestId, archive } });
    }
    if (event === 'tuanzi:backup-restore-request') {
      tauri.listeners.get('tuanzi:backup-restore-result')?.({
        payload: { requestId: payload.requestId, ok: true, safetyBackupPath: '.tuanzi/backups/safe.json' },
      });
    }
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({
  save: vi.fn(async () => '/tmp/tuanzi.json'),
  open: vi.fn(async () => '/tmp/import.json'),
}));

/** 仅实现存档页使用的 DOM 能力，所有 id 自动创建。 */
class FakeElement {
  readonly listeners = new Map<string, Array<() => void>>();
  readonly classes = new Set<string>();
  readonly classList = {
    add: (name: string) => this.classes.add(name),
    remove: (name: string) => this.classes.delete(name),
    toggle: (name: string, on: boolean) => { if (on) this.classes.add(name); else this.classes.delete(name); },
  };
  textContent = '';
  value = '';
  checked = false;
  disabled = false;
  placeholder = '';

  addEventListener(type: string, listener: () => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  click(): void {
    for (const listener of this.listeners.get('click') ?? []) listener();
  }
}

describe('设置窗存档链路', () => {
  it('导出使用实时快照；导入先预览，确认后才请求主窗恢复', async () => {
    const elements = new Map<string, FakeElement>();
    vi.stubGlobal('document', {
      getElementById: (id: string) => {
        if (!elements.has(id)) elements.set(id, new FakeElement());
        return elements.get(id)!;
      },
    });
    const { bindBackupSettings } = await import('../src/settings-backup');
    const controller = bindBackupSettings();

    elements.get('backup-export')!.click();
    await vi.waitFor(() => expect(tauri.invoked.some((call) => call.command === 'write_backup_file')).toBe(true));
    const snapshotRequest = tauri.emitted.find((call) => call.event === 'tuanzi:backup-snapshot-request');
    expect(snapshotRequest?.payload).toMatchObject({ includeMemos: false, includeChat: false, includeMemories: false });
    const exported = tauri.invoked.find((call) => call.command === 'write_backup_file');
    expect(exported?.args.path).toBe('/tmp/tuanzi.json');
    expect(exported?.args.contents).not.toContain('memos');

    elements.get('backup-include-memories')!.checked = true;
    elements.get('backup-export')!.click();
    await vi.waitFor(() => expect(tauri.emitted.filter((call) => call.event === 'tuanzi:backup-snapshot-request')).toHaveLength(2));
    const selectedRequest = tauri.emitted.filter((call) => call.event === 'tuanzi:backup-snapshot-request').at(-1);
    expect(selectedRequest?.payload.includeMemories).toBe(true);

    const imported = createBackupArchive({ ...newPet('恢复团子', 10), level: 1 }, 20, {
      memos: [{ id: 1, text: '带伞', createdAt: 20 }],
      memoryJournal: createMemoryJournal(10, 20),
    });
    tauri.archiveText = serializeBackupArchive(imported);
    elements.get('backup-import')!.click();
    await vi.waitFor(() => expect(elements.get('backup-confirm')!.classes.has('on')).toBe(true));
    expect(tauri.emitted.some((call) => call.event === 'tuanzi:backup-restore-request')).toBe(false);
    expect(elements.get('backup-preview')!.textContent).toContain('Lv.1');
    expect(elements.get('backup-preview')!.textContent).toContain('备忘录 1 条');
    expect(elements.get('backup-preview')!.textContent).toContain('共同回忆 1 条');

    elements.get('backup-confirm-restore')!.click();
    await vi.waitFor(() => expect(elements.get('backup-status')!.textContent).toContain('恢复完成'));
    const restore = tauri.emitted.find((call) => call.event === 'tuanzi:backup-restore-request');
    expect(restore?.payload.archive.state.name).toBe('恢复团子');
    expect(elements.get('backup-confirm')!.classes.has('on')).toBe(false);

    // REQ-017：断开只删本机授权，先确认；失败时账号与本机授权状态均不伪装清除。
    tauri.hasToken = true;
    controller.onOpen(DEFAULT_TUANZI_CONFIG);
    await vi.waitFor(() => expect(elements.get('backup-connection')!.textContent).toContain('tuanzi-user'));
    elements.get('backup-disconnect')!.click();
    expect(tauri.invoked.some((call) => call.command === 'github_delete_token')).toBe(false);
    expect(elements.get('backup-disconnect-confirm')!.classes.has('on')).toBe(true);
    elements.get('backup-cancel-disconnect')!.click();
    expect(tauri.invoked.some((call) => call.command === 'github_delete_token')).toBe(false);

    elements.get('backup-disconnect')!.click();
    tauri.deleteTokenFails = true;
    elements.get('backup-confirm-disconnect')!.click();
    await vi.waitFor(() => expect(elements.get('backup-status')!.textContent).toContain('断开失败'));
    expect(elements.get('backup-connection')!.textContent).toContain('tuanzi-user');
    expect(tauri.hasToken).toBe(true);

    tauri.deleteTokenFails = false;
    elements.get('backup-confirm-disconnect')!.click();
    await vi.waitFor(() => expect(elements.get('backup-status')!.textContent).toContain('云端仓库和存档仍保留'));
    expect(tauri.hasToken).toBe(false);
    expect(elements.get('backup-connection')!.textContent).toContain('尚未连接');
  });
});
