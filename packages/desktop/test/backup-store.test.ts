/**
 * REQ-011 聊天恢复与安全存档的原子写契约测试。
 *
 * @author Claude
 * @date 2026-11-17
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newPet, type StateStore } from '@tuanzi/core';

const fs = vi.hoisted(() => ({
  readTextFile: vi.fn(), writeTextFile: vi.fn(async () => {}), rename: vi.fn(async () => {}),
  mkdir: vi.fn(async () => {}), remove: vi.fn(async () => {}), exists: vi.fn(async () => true),
}));

vi.mock('@tauri-apps/plugin-fs', () => ({ ...fs, BaseDirectory: { Home: 0 } }));

import { readChatLogForBackup, replaceChatLog, writeSafetyBackup, StatePersistence } from '../src/tauri-store';

describe('REQ-011 备份存储', () => {
  beforeEach(() => vi.clearAllMocks());

  it('聊天恢复一次原子替换全文，空记录也生成合法空文件', async () => {
    await replaceChatLog(['{"role":"user","text":"你好","ts":1}', '{"role":"pet","text":"早安","ts":2}']);

    expect(fs.writeTextFile).toHaveBeenCalledWith(
      '.tuanzi/chat-log.jsonl.tmp',
      '{"role":"user","text":"你好","ts":1}\n{"role":"pet","text":"早安","ts":2}\n',
      { baseDir: 0 },
    );
    expect(fs.rename).toHaveBeenCalledWith(
      '.tuanzi/chat-log.jsonl.tmp', '.tuanzi/chat-log.jsonl',
      { oldPathBaseDir: 0, newPathBaseDir: 0 },
    );

    await replaceChatLog([]);
    expect(fs.writeTextFile).toHaveBeenLastCalledWith('.tuanzi/chat-log.jsonl.tmp', '', { baseDir: 0 });
  });

  it('备份严格区分聊天文件不存在与读取失败', async () => {
    fs.exists.mockResolvedValueOnce(false);
    await expect(readChatLogForBackup()).resolves.toBe('');

    fs.exists.mockResolvedValueOnce(true);
    fs.readTextFile.mockRejectedValueOnce(new Error('permission denied'));
    await expect(readChatLogForBackup()).rejects.toThrow('permission denied');
  });

  it('恢复前安全存档写入 backups 子目录并原子替换', async () => {
    const now = Date.UTC(2026, 10, 17, 9, 30, 0);

    const path = await writeSafetyBackup('{"formatVersion":1}', now);

    expect(path).toBe('.tuanzi/backups/tuanzi-before-restore-2026-11-17T09-30-00.000Z.json');
    expect(fs.mkdir).toHaveBeenCalledWith('.tuanzi/backups', { baseDir: 0, recursive: true });
    expect(fs.writeTextFile).toHaveBeenCalledWith(`${path}.tmp`, '{"formatVersion":1}', { baseDir: 0 });
    expect(fs.rename).toHaveBeenCalledWith(`${path}.tmp`, path, { oldPathBaseDir: 0, newPathBaseDir: 0 });
  });

  it('状态队列串行执行，并在每次实际写入时读取最新 live 状态', async () => {
    const first = newPet('第一状态', 1);
    const second = newPet('第二状态', 2);
    let current = first;
    let releaseFirst!: () => void;
    const firstWrite = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const saved: string[] = [];
    const store: StateStore = {
      loadState: vi.fn(async () => null),
      saveState: vi.fn(async (state) => {
        saved.push(state.name);
        if (saved.length === 1) await firstWrite;
      }),
    };
    const persistence = new StatePersistence(() => current, store);

    persistence.enqueue();
    await vi.waitFor(() => expect(store.saveState).toHaveBeenCalledTimes(1));
    current = second;
    persistence.enqueue();
    releaseFirst();
    await persistence.waitForIdle();

    expect(saved).toEqual(['第一状态', '第二状态']);
    expect(fs.writeTextFile).toHaveBeenCalledWith(
      '.tuanzi/statusline.txt.tmp', expect.any(String), { baseDir: 0 },
    );
  });

  it('恢复状态本体已落盘时，statusline 失败只告警不判恢复失败', async () => {
    const store: StateStore = {
      loadState: vi.fn(async () => null),
      saveState: vi.fn(async () => {}),
    };
    const persistence = new StatePersistence(() => newPet('当前', 1), store);
    fs.writeTextFile.mockRejectedValueOnce(new Error('statusline unavailable'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      await expect(persistence.persistNow(newPet('恢复', 2), 'restore')).resolves.toBeUndefined();
      expect(store.saveState).toHaveBeenCalledOnce();
      expect(warn).toHaveBeenCalledWith('[tuanzi] statusline restore failed', expect.any(Error));
    } finally {
      warn.mockRestore();
    }
  });
});
