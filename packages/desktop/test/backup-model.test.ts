/**
 * REQ-011 桌面备份编排纯逻辑测试。
 *
 * @author Claude
 * @date 2026-11-17
 */
import { describe, expect, it } from 'vitest';
import { BackupArchiveError, createMemoryJournal, newPet } from '@tuanzi/core';
import {
  backupFileName,
  buildSnapshotArchive,
  parseBackupChatLog,
  prepareRestoredState,
  readBackupChatAfterWrites,
} from '../src/backup-model';

const T0 = Date.UTC(2026, 10, 17, 9, 30, 0);

describe('backup-model', () => {
  it('快照默认只含状态，显式选择才附备忘录和完整聊天记录', () => {
    const state = newPet('团子', T0);
    const memos = [{ id: 1, text: '带伞', createdAt: T0 }];
    const chatText = '{"role":"user","text":"你好","ts":1}\n{"role":"pet","kind":"bubble","text":"早安","ts":2}\n';

    expect(buildSnapshotArchive({ state, exportedAt: T0, memos, chatText, includeMemos: false, includeChat: false }))
      .not.toHaveProperty('memos');
    expect(buildSnapshotArchive({ state, exportedAt: T0, memos, chatText, includeMemos: true, includeChat: true }))
      .toMatchObject({ memos, chatLog: [{ role: 'user', text: '你好', ts: 1 }, { role: 'pet', kind: 'bubble', text: '早安', ts: 2 }] });
  });

  it('共同回忆默认不进入快照，显式选择时连同持久化周账加入统一存档', () => {
    const memoryJournal = createMemoryJournal(T0, T0);
    const base = {
      state: newPet('团子', T0), exportedAt: T0, memos: [], chatText: '',
      memoryJournal, includeMemos: false, includeChat: false,
    };

    expect(buildSnapshotArchive({ ...base, includeMemories: false })).not.toHaveProperty('memoryJournal');
    expect(buildSnapshotArchive({ ...base, includeMemories: true }).memoryJournal).toEqual(memoryJournal);
  });

  it('聊天记录坏行不会被静默跳过', () => {
    expect(() => parseBackupChatLog('{bad json}')).toThrow(BackupArchiveError);
  });

  it('存量超长聊天可完整备份，不把历史数据误判成坏档', () => {
    const chatText = JSON.stringify({ role: 'pet', text: '团'.repeat(1400), ts: 1 });
    const archive = buildSnapshotArchive({
      state: newPet('团子', T0), exportedAt: T0, memos: [], chatText,
      includeMemos: false, includeChat: true,
    });

    expect(archive.chatLog?.[0]?.text).toHaveLength(1400);
  });

  it('含聊天快照必须先等待 append 队列完成，再读取全文', async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });

    const reading = readBackupChatAfterWrites(
      async () => { order.push('flush-start'); await gate; order.push('flush-done'); },
      async () => { order.push('read'); return 'chat'; },
    );
    await Promise.resolve();
    expect(order).toEqual(['flush-start']);
    release();

    await expect(reading).resolves.toBe('chat');
    expect(order).toEqual(['flush-start', 'flush-done', 'read']);
  });

  it('旧版本机运行状态导出前补齐新字段，外部导入仍由 core 严格校验', () => {
    const legacy = { ...newPet('团子', T0) } as Partial<ReturnType<typeof newPet>>;
    delete legacy.lastChatAt;
    delete legacy.lastSessionDay;
    delete legacy.eventDedup;

    const archive = buildSnapshotArchive({
      state: legacy as ReturnType<typeof newPet>, exportedAt: T0,
      memos: [], chatText: '', includeMemos: false, includeChat: false,
    });

    expect(archive.state.lastChatAt).toBe(0);
    expect(archive.state.lastSessionDay).toBe('');
    expect(archive.state.eventDedup).toEqual({});
  });

  it('恢复冻结存档从恢复当下继续结算，不回放云端存放时长', () => {
    const state = { ...newPet('团子', T0), lastSettledAt: T0 - 100_000, lastSessionDay: '2020-01-01' };

    const restored = prepareRestoredState(state, T0);

    expect(restored).toEqual({ ...state, lastSettledAt: T0, lastSessionDay: '2026-11-17' });
    expect(restored).not.toBe(state);
  });

  it('本地文件名包含安全的时间戳', () => {
    expect(backupFileName(T0)).toBe('tuanzi-backup-2026-11-17T09-30-00.000Z.json');
  });
});
