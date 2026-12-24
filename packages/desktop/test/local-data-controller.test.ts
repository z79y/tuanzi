/**
 * 本地数据控制器测试：快照选择、恢复暂停顺序、代际失效与失败解锁。
 * @author Claude
 * @date 2026-11-23
 */
import { describe, expect, it, vi } from 'vitest';
import { createBackupArchive, createMemoryJournal, newPet } from '@tuanzi/core';
import {
  createLocalDataController,
  type LocalDataControllerPorts,
  type LocalDataLivePatch,
} from '../src/local-data-controller';
import {
  EV_BACKUP_RESTORE_RESULT,
  EV_BACKUP_SNAPSHOT_RESULT,
  EV_DATA_MANAGEMENT_RESULT,
} from '../src/window-bus';

const T0 = Date.UTC(2026, 10, 23, 8, 0, 0);

/** 构造内存 live 状态与全成功端口；单个测试可覆盖需要延迟或失败的边界。 */
function fixture(overrides: Partial<LocalDataControllerPorts> = {}) {
  const state = newPet('本机团子', T0);
  const live = {
    state,
    memos: [],
    chatHistory: [],
    chatLogCount: 0,
    memoryJournal: createMemoryJournal(T0, T0),
    memoriesCorrupted: false,
    memoryWritesAllowed: true,
  };
  const calls: string[] = [];
  const events: Array<{ event: string; payload?: unknown }> = [];
  const ports: LocalDataControllerPorts = {
    now: () => T0 + 1000,
    snapshot: () => ({ state: live.state, memos: live.memos, memoryJournal: live.memoryJournal }),
    applyPatch: (patch: LocalDataLivePatch) => { Object.assign(live, patch); },
    readBackupChat: vi.fn(async () => ''),
    readCurrentChat: vi.fn(async () => ''),
    reloadChat: vi.fn(async () => ''),
    readMemos: vi.fn(async () => live.memos),
    loadState: vi.fn(async () => live.state),
    readMemoryJournal: vi.fn(async (bornAt: number) => ({
      journal: createMemoryJournal(bornAt, T0), corrupted: false, writeAllowed: true,
    })),
    writeMemos: vi.fn(async () => {}),
    replaceChatLog: vi.fn(async () => {}),
    writeMemoryJournal: vi.fn(async () => {}),
    writeSafetyBackup: vi.fn(async () => '.tuanzi/backups/safety.json'),
    persistState: vi.fn(async () => {}),
    waitForDrain: vi.fn(async () => { calls.push('drain'); }),
    waitForShellIdle: vi.fn(async () => {}),
    flushWrites: vi.fn(async () => {}),
    flushChatWrites: vi.fn(async () => {}),
    invalidatePendingChatAnswers: vi.fn(() => { calls.push('invalidate'); }),
    clearPendingShell: vi.fn(() => { calls.push('clear-shell'); }),
    refreshActivationEvidenceFromDisk: vi.fn(async () => {}),
    onRehatch: vi.fn(() => {}),
    renderPet: vi.fn(() => {}),
    emitMemorySnapshot: vi.fn(async () => {}),
    emitFeatureSnapshot: vi.fn(async () => {}),
    emit: vi.fn(async (event: string, payload?: unknown) => { events.push({ event, payload }); }),
    scheduleDrain: vi.fn(() => { calls.push('schedule-drain'); }),
    ...overrides,
  };
  return { live, calls, events, ports, controller: createLocalDataController(ports) };
}

describe('本地数据控制器', () => {
  it('快照只在用户选择时读取聊天，并保持原结果事件 payload', async () => {
    const chat = '{"role":"user","kind":"chat","text":"你好","ts":1}\n';
    const { controller, events, ports } = fixture({ readBackupChat: vi.fn(async () => chat) });

    await controller.handleBackupSnapshotRequest({
      requestId: 'snapshot-1', includeMemos: false, includeChat: true, includeMemories: false,
    });

    expect(ports.readBackupChat).toHaveBeenCalledOnce();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event: EV_BACKUP_SNAPSHOT_RESULT });
    const result = events[0]?.payload as { requestId: string; archive: { chatLog?: unknown[]; memos?: unknown[] } };
    expect(result.requestId).toBe('snapshot-1');
    expect(result.archive.chatLog).toHaveLength(1);
    expect(result.archive.memos).toBeUndefined();
    expect(controller.isSnapshotInProgress()).toBe(false);
  });

  it('恢复在接收点先作废旧问答，再等待排干，结束后恢复排干', async () => {
    let releaseDrain!: () => void;
    const drain = new Promise<void>((resolve) => { releaseDrain = resolve; });
    const { controller, ports, calls, events } = fixture({
      waitForDrain: vi.fn(async () => { calls.push('drain'); await drain; }),
    });
    const archive = createBackupArchive(newPet('导入团子', T0 - 100), T0);

    const pending = controller.handleBackupRestoreRequest({ requestId: 'restore-1', archive });
    expect(calls).toEqual(['invalidate', 'clear-shell', 'drain']);
    expect(controller.isDrainPaused()).toBe(true);
    expect(controller.isRestoreInProgress()).toBe(false);
    expect(ports.persistState).not.toHaveBeenCalled();

    releaseDrain();
    await pending;

    expect(ports.persistState).toHaveBeenCalledOnce();
    expect(events.at(-1)).toMatchObject({
      event: EV_BACKUP_RESTORE_RESULT,
      payload: { requestId: 'restore-1', ok: true, safetyBackupPath: '.tuanzi/backups/safety.json' },
    });
    expect(controller.isDrainPaused()).toBe(false);
    expect(controller.isRestoreInProgress()).toBe(false);
    expect(calls.at(-1)).toBe('schedule-drain');
  });

  it('只有清聊天和重新孵化作废旧代际，所有数据动作都作废旧确认', async () => {
    const { controller, ports } = fixture();

    await controller.handleDataManagementRequest({ requestId: 'memo-1', action: 'clear-memos' });
    expect(ports.invalidatePendingChatAnswers).not.toHaveBeenCalled();
    expect(ports.clearPendingShell).toHaveBeenCalledOnce();

    await controller.handleDataManagementRequest({ requestId: 'chat-1', action: 'clear-chat' });
    await controller.handleDataManagementRequest({ requestId: 'hatch-1', action: 'rehatch' });
    expect(ports.invalidatePendingChatAnswers).toHaveBeenCalledTimes(2);
    expect(ports.clearPendingShell).toHaveBeenCalledTimes(3);
    expect(ports.onRehatch).toHaveBeenCalledOnce();
  });

  it('重新孵化部分失败如实回传范围，重载不补回忆且最终解除暂停', async () => {
    const { controller, events, ports } = fixture({
      persistState: vi.fn(async () => { throw new Error('state write failed'); }),
    });

    await controller.handleDataManagementRequest({ requestId: 'hatch-fail', action: 'rehatch' });

    expect(ports.readMemoryJournal).toHaveBeenCalledWith(T0, T0 + 1000, false);
    expect(events.at(-1)).toMatchObject({
      event: EV_DATA_MANAGEMENT_RESULT,
      payload: {
        requestId: 'hatch-fail', action: 'rehatch', ok: false,
        error: 'DATA_MANAGEMENT_PARTIAL', completedScopes: ['memories'],
        safetyBackupPath: '.tuanzi/backups/safety.json',
      },
    });
    expect(controller.isDrainPaused()).toBe(false);
    expect(controller.isRestoreInProgress()).toBe(false);
    expect(ports.scheduleDrain).toHaveBeenCalledOnce();
  });
});
