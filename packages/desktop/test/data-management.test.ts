/**
 * REQ-017 本地数据管理编排测试：分类写入边界、聊天队列与重新孵化安全备份。
 * @author Claude
 * @date 2026-11-18
 */
import { describe, expect, it, vi } from 'vitest';
import { createMemoryJournal, newPet, parseBackupArchive } from '@tuanzi/core';
import { DataManagementError, executeLocalDataAction } from '../src/data-management';

const T0 = Date.UTC(2026, 10, 18, 9, 0, 0);

/** 构造可记录顺序的副作用端口；默认全部成功。 */
function ports(overrides: Partial<Record<string, unknown>> = {}) {
  const calls: string[] = [];
  const base = {
    now: () => T0 + 100,
    flushChatWrites: vi.fn(async () => { calls.push('flush-chat'); }),
    replaceChatLog: vi.fn(async () => { calls.push('replace-chat'); }),
    writeMemos: vi.fn(async () => { calls.push('write-memos'); }),
    writeMemoryJournal: vi.fn(async () => { calls.push('write-memories'); }),
    writeSafetyBackup: vi.fn(async (_archiveJson: string, _now: number) => { calls.push('safety-backup'); return '.tuanzi/backups/before-rehatch.json'; }),
    persistState: vi.fn(async () => { calls.push('persist-state'); }),
  };
  return { calls, ...base, ...overrides } as typeof base & { calls: string[] };
}

/** 当前 live 数据固定样本。 */
function current() {
  return {
    state: { ...newPet('旧团子', T0), level: 9, xp: 88 },
    memos: [{ id: 1, text: '保留我', createdAt: T0 }],
    memoryJournal: createMemoryJournal(T0, T0),
  };
}

describe('REQ-017 分类清空', () => {
  it('聊天严格先 flush 再替换空文件，不触碰其他数据', async () => {
    const p = ports();
    const result = await executeLocalDataAction('clear-chat', current(), p);

    expect(p.calls).toEqual(['flush-chat', 'replace-chat']);
    expect(p.replaceChatLog).toHaveBeenCalledWith([]);
    expect(p.writeMemos).not.toHaveBeenCalled();
    expect(p.writeMemoryJournal).not.toHaveBeenCalled();
    expect(p.persistState).not.toHaveBeenCalled();
    expect(result.chatLog).toEqual([]);
  });

  it('备忘录和共同回忆分别只写自己的目标文件', async () => {
    const memoPorts = ports();
    const memoResult = await executeLocalDataAction('clear-memos', current(), memoPorts);
    expect(memoPorts.calls).toEqual(['write-memos']);
    expect(memoResult.memos).toEqual([]);

    const memoryPorts = ports();
    const memoryResult = await executeLocalDataAction('clear-memories', current(), memoryPorts);
    expect(memoryPorts.calls).toEqual(['write-memories']);
    expect(memoryResult.memoryJournal?.memories).toEqual([]);
    expect(memoryResult.state).toBeUndefined();
  });
});

describe('REQ-017 重新孵化', () => {
  it('安全备份只含旧状态和回忆，成功后才写新回忆与新状态', async () => {
    const p = ports();
    const live = current();

    const result = await executeLocalDataAction('rehatch', live, p);

    expect(p.calls).toEqual(['safety-backup', 'write-memories', 'persist-state']);
    const safetyText = vi.mocked(p.writeSafetyBackup).mock.calls[0]?.[0] ?? '';
    const safety = parseBackupArchive(safetyText);
    expect(safety.state).toEqual(live.state);
    expect(safety.memoryJournal).toEqual(live.memoryJournal);
    expect(safety.memos).toBeUndefined();
    expect(safety.chatLog).toBeUndefined();
    expect(result.state).toMatchObject({ stage: 'droplet', level: 0, xp: 0, bornAt: T0 + 100 });
    expect(result.memoryJournal?.memories.map((memory) => memory.id)).toEqual([`hatch:${T0 + 100}`]);
    expect(result.memos).toBeUndefined();
    expect(result.chatLog).toBeUndefined();
  });

  it('安全备份失败必须中止，状态与回忆均零写入', async () => {
    const p = ports({
      writeSafetyBackup: vi.fn(async () => { throw new Error('disk full'); }),
    });

    const failure = await executeLocalDataAction('rehatch', current(), p).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(DataManagementError);
    expect((failure as DataManagementError).stage).toBe('backup');
    expect((failure as DataManagementError).completedScopes).toEqual([]);
    expect(p.writeMemoryJournal).not.toHaveBeenCalled();
    expect(p.persistState).not.toHaveBeenCalled();
  });

  it('跨文件部分失败如实报告已完成范围，不伪装成全部成功', async () => {
    const p = ports({
      persistState: vi.fn(async () => { throw new Error('state write failed'); }),
    });

    const failure = await executeLocalDataAction('rehatch', current(), p).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(DataManagementError);
    expect((failure as DataManagementError).completedScopes).toEqual(['memories']);
    expect((failure as DataManagementError).safetyBackupPath).toBe('.tuanzi/backups/before-rehatch.json');
  });
});
