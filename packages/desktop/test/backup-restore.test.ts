/**
 * REQ-011 恢复编排测试：校验、安全存档、可选数据替换与状态时间锚。
 *
 * @author Claude
 * @date 2026-11-17
 */
import { describe, expect, it, vi } from 'vitest';
import { BackupArchive, createBackupArchive, createMemoryJournal, ensureCompanionIdentity, newPet, parseBackupArchive } from '@tuanzi/core';
import { restoreBackupArchive, type BackupRestorePorts } from '../src/backup-restore';

const T0 = Date.UTC(2026, 10, 17, 10, 0, 0);

/** 构造记录调用顺序的恢复端口，默认全部成功。 */
function fakePorts(overrides: Partial<BackupRestorePorts> = {}) {
  const calls: string[] = [];
  const ports: BackupRestorePorts = {
    now: () => T0,
    readCurrentChat: async () => '{"role":"pet","kind":"bubble","text":"旧记录","ts":1}\n',
    writeMemos: vi.fn(async () => { calls.push('memos'); }),
    replaceChatLog: vi.fn(async () => { calls.push('chat'); }),
    readCurrentMemoryJournal: async () => createMemoryJournal(T0 - 1000, T0 - 1000),
    writeMemoryJournal: vi.fn(async () => { calls.push('memories'); }),
    writeSafetyBackup: vi.fn(async () => { calls.push('safety'); return '.tuanzi/backups/safe.json'; }),
    persistState: vi.fn(async () => { calls.push('state'); }),
    ...overrides,
  };
  return { calls, ports };
}

describe('restoreBackupArchive', () => {
  it('先留含将被替换数据的安全存档，再恢复可选项与冻结状态', async () => {
    const imported = createBackupArchive(newPet('导入团子', 100), 200, {
      memos: [{ id: 2, text: '新备忘', createdAt: 200 }],
      chatLog: [{ role: 'user', kind: 'chat', text: '新记录', ts: 200 }],
    });
    const currentState = newPet('本机团子', 50);
    const currentMemos = [{ id: 1, text: '旧备忘', createdAt: 50 }];
    const { calls, ports } = fakePorts();

    const result = await restoreBackupArchive(imported, currentState, currentMemos, ports);

    expect(calls).toEqual(['safety', 'memos', 'chat', 'state']);
    const safetyText = vi.mocked(ports.writeSafetyBackup).mock.calls[0]?.[0] ?? '';
    const safety = parseBackupArchive(safetyText);
    expect(safety.state.name).toBe('本机团子');
    expect(safety.memos).toEqual(currentMemos);
    expect(safety.chatLog?.[0]?.text).toBe('旧记录');
    expect(result.state.name).toBe('导入团子');
    expect(result.state.lastSettledAt).toBe(T0);
    expect(result.safetyBackupPath).toBe('.tuanzi/backups/safe.json');
  });

  it('含共同回忆时先保留本机回忆与周账，再经同一恢复通路替换', async () => {
    const importedJournal = createMemoryJournal(100, 200);
    const imported = createBackupArchive(newPet('导入团子', 100), 200, { memoryJournal: importedJournal });
    const { calls, ports } = fakePorts();

    const result = await restoreBackupArchive(imported, newPet('本机团子', 50), [], ports);

    expect(calls).toEqual(['safety', 'memories', 'state']);
    const safetyText = vi.mocked(ports.writeSafetyBackup).mock.calls[0]?.[0] ?? '';
    expect(parseBackupArchive(safetyText).memoryJournal).toEqual(await ports.readCurrentMemoryJournal());
    expect(result.memoryJournal).toEqual(importedJournal);
    expect(vi.mocked(ports.writeMemoryJournal).mock.calls[0]?.[0]).toEqual(importedJournal);
  });

  it('含同行奖励的存档只经数据端口原样恢复，不产生任何 reaction 播放调用', async () => {
    const restoredState = { ...newPet('巨兽团子', 100), stage: 'beast' as const, level: 15 };
    const importedJournal = ensureCompanionIdentity(createMemoryJournal(100, 200), restoredState, 200).journal;
    const imported = createBackupArchive(restoredState, 200, { memoryJournal: importedJournal });
    const { calls, ports } = fakePorts();

    const result = await restoreBackupArchive(imported, newPet('本机团子', 50), [], ports);

    expect(calls).toEqual(['safety', 'memories', 'state']);
    expect(result.memoryJournal?.companion).toEqual(importedJournal.companion);
    // BackupRestorePorts 刻意没有 play/show 端口：恢复编排无法重播历史动画或气泡。
    expect(ports).not.toHaveProperty('play');
    expect(ports).not.toHaveProperty('show');
  });

  it('存档省略备忘录和聊天时保留本机数据，安全存档也不虚构这些内容', async () => {
    const imported: BackupArchive = createBackupArchive(newPet('导入团子', 100), 200);
    const { calls, ports } = fakePorts();

    await restoreBackupArchive(imported, newPet('本机团子', 50), [{ id: 1, text: '旧备忘', createdAt: 50 }], ports);

    expect(calls).toEqual(['safety', 'state']);
    const safetyText = vi.mocked(ports.writeSafetyBackup).mock.calls[0]?.[0] ?? '';
    expect(parseBackupArchive(safetyText)).not.toHaveProperty('memos');
    expect(parseBackupArchive(safetyText)).not.toHaveProperty('chatLog');
    expect(parseBackupArchive(safetyText)).not.toHaveProperty('memoryJournal');
  });

  it('非法存档与安全存档失败都不触碰任何 live 数据', async () => {
    const { calls, ports } = fakePorts();
    await expect(restoreBackupArchive({ bad: true }, newPet('本机', 50), [], ports)).rejects.toThrow();
    expect(calls).toEqual([]);

    const failing = fakePorts({ writeSafetyBackup: async () => { throw new Error('disk full'); } });
    const archive = createBackupArchive(newPet('导入', 100), 200, { memos: [] });
    await expect(restoreBackupArchive(archive, newPet('本机', 50), [], failing.ports)).rejects.toThrow('disk full');
    expect(failing.calls).toEqual([]);
  });

  it('含存量长聊天的安全存档可再次经同一 UI 恢复通路还原', async () => {
    const longTurn = { role: 'pet' as const, kind: 'bubble' as const, text: '团'.repeat(1400), ts: 1 };
    const first = fakePorts({ readCurrentChat: async () => `${JSON.stringify(longTurn)}\n` });
    const imported = createBackupArchive(newPet('导入', 100), 200, { chatLog: [] });
    await restoreBackupArchive(imported, newPet('本机', 50), [], first.ports);
    const safetyText = vi.mocked(first.ports.writeSafetyBackup).mock.calls[0]?.[0] ?? '';
    const safety = parseBackupArchive(safetyText);

    const second = fakePorts();
    const restored = await restoreBackupArchive(safety, newPet('本机', 50), [], second.ports);

    expect(restored.chatLog).toEqual([longTurn]);
  });

  it('导入存量长聊天使用原子整文件恢复，保留完整内容', async () => {
    const { calls, ports } = fakePorts();
    const archive = createBackupArchive(newPet('导入', 100), 200, {
      chatLog: [{ role: 'pet', text: '团'.repeat(1400), ts: 200 }],
    });

    const result = await restoreBackupArchive(archive, newPet('本机', 50), [], ports);
    expect(result.chatLog?.[0]?.text).toHaveLength(1400);
    expect(calls).toEqual(['safety', 'chat', 'state']);
  });
});
