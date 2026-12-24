/**
 * REQ-011 统一备份存档单测:默认仅状态、可选隐私数据、严格且安全的导入校验。
 * @author ZHANGYU1507
 * @date 2026-11-17
 */
import { describe, expect, it } from 'vitest';
import {
  BACKUP_FORMAT_VERSION,
  BackupArchive,
  BackupArchiveError,
  BackupArchiveErrorCode,
  ChatTurn,
  Memo,
  MemoryJournal,
  PetState,
  createBackupArchive,
  createMemoryJournal,
  ensureCompanionIdentity,
  newPet,
  parseBackupArchive,
  serializeBackupArchive,
} from '../src';

const T0 = Date.UTC(2026, 10, 17, 9, 30, 0);

/** 构造覆盖当前 PetState 全字段的固定样本,避免依赖真实运行档。 */
function sampleState(): PetState {
  return {
    ...newPet('团子', T0),
    stage: 'dango',
    level: 3,
    xp: 42,
    satiety: 81,
    mood: 72,
    health: 93,
    leaveCount: 1,
    lastPetAt: T0 + 1,
    lastChatAt: T0 + 2,
    lastSessionDay: '2026-11-17',
    eventDedup: { code_written: T0 + 3 },
  };
}

/** 捕获契约错误供断言 code 与消息;非预期错误继续抛出,避免误报通过。 */
function captureBackupError(run: () => unknown): BackupArchiveError {
  try {
    run();
  } catch (error) {
    if (error instanceof BackupArchiveError) return error;
    throw error;
  }
  throw new Error('expected BackupArchiveError');
}

/** 生成可直接做变异输入的合法存档。 */
function validArchive(): BackupArchive {
  return createBackupArchive(sampleState(), T0, {
    memos: [{ id: 1, text: '带伞', createdAt: T0 + 4 }],
    chatLog: [{ role: 'user', kind: 'chat', text: '你好', ts: T0 + 5 }],
  });
}

/** 把预期错误断言集中在一处,同时校验错误不携带存档原文。 */
function expectBackupError(run: () => unknown, code: BackupArchiveErrorCode): BackupArchiveError {
  const error = captureBackupError(run);
  expect(error.code).toBe(code);
  expect(error.message).toMatch(/^Invalid backup archive:/);
  return error;
}

describe('createBackupArchive', () => {
  it('默认只含格式版本、导出时间和当前状态', () => {
    const state = sampleState();
    const archive = createBackupArchive(state, T0);

    expect(archive).toEqual({
      formatVersion: BACKUP_FORMAT_VERSION,
      exportedAt: T0,
      state,
    });
    expect(archive).not.toHaveProperty('memos');
    expect(archive).not.toHaveProperty('chatLog');
    expect(archive).not.toHaveProperty('memoryJournal');
    expect(archive).not.toHaveProperty('config');
    expect(archive.state).not.toBe(state);
  });

  it('仅显式选择时加入备忘录和聊天记录,空数组也保留选择语义', () => {
    const memos: Memo[] = [{
      id: 7, text: '周三复诊', createdAt: T0 + 1, remindAt: T0 + 2, remindedAt: T0 + 2,
    }];
    const chatLog: ChatTurn[] = [
      { role: 'user', text: '早上好', ts: T0 + 2 },
      { role: 'pet', kind: 'bubble', text: '早安', ts: T0 + 3 },
    ];
    expect(createBackupArchive(sampleState(), T0, { memos, chatLog })).toMatchObject({
      memos,
      chatLog,
    });
    expect(createBackupArchive(sampleState(), T0, { memos: [], chatLog: [] })).toMatchObject({
      memos: [],
      chatLog: [],
    });
  });

  it.each(['bornAt', 'lastSettledAt', 'lastPetAt', 'lastChatAt'] as const)(
    '状态时间字段 %s 统一拒绝负数与非有限值',
    (field) => {
      for (const timestamp of [-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        const state = { ...sampleState(), [field]: timestamp } as PetState;
        expectBackupError(() => createBackupArchive(state, T0), 'invalid-field');
      }
    },
  );

  it('eventDedup 时间戳拒绝负数与非有限值，合法失败去重键仍可备份', () => {
    for (const timestamp of [-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const state = { ...sampleState(), eventDedup: { code_written: timestamp } };
      expectBackupError(() => createBackupArchive(state, T0), 'invalid-field');
    }
    const state = { ...sampleState(), eventDedup: { command_result_failed: T0 } };
    expect(createBackupArchive(state, T0).state.eventDedup).toEqual({ command_result_failed: T0 });
  });

  it('导出、备忘录与聊天时间字段统一拒绝负数与非有限值', () => {
    for (const timestamp of [-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expectBackupError(() => createBackupArchive(sampleState(), timestamp), 'invalid-field');
      expectBackupError(
        () => createBackupArchive(sampleState(), T0, {
          memos: [{ id: 1, text: '带伞', createdAt: timestamp }],
        }),
        'invalid-field',
      );
      expectBackupError(
        () => createBackupArchive(sampleState(), T0, {
          chatLog: [{ role: 'user', text: '你好', ts: timestamp }],
        }),
        'invalid-field',
      );
    }
  });

  it('共同回忆与同行成长时间字段同样拒绝负数与非有限值', () => {
    const base = createMemoryJournal(T0 - 1000, T0);
    const activated = ensureCompanionIdentity(
      base,
      { ...sampleState(), stage: 'beast', level: 15 },
      T0,
    ).journal;
    expect(activated.companion.unlocks).toHaveLength(1);
    const mutations: Array<(timestamp: number) => MemoryJournal> = [
      (timestamp) => ({ ...activated, initializedAt: timestamp }),
      (timestamp) => ({
        ...activated,
        memories: activated.memories.map((memory, index) => (
          index === 0 ? { ...memory, occurredAt: timestamp } : memory
        )),
      }),
      (timestamp) => ({ ...activated, individualClearedAt: timestamp }),
      (timestamp) => ({
        ...activated,
        companion: { ...activated.companion, startedAt: timestamp },
      }),
      (timestamp) => ({
        ...activated,
        companion: {
          ...activated.companion,
          unlocks: activated.companion.unlocks.map((unlock) => ({ ...unlock, unlockedAt: timestamp })),
        },
      }),
    ];
    for (const mutate of mutations) {
      for (const timestamp of [-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        expectBackupError(
          () => createBackupArchive(sampleState(), T0, { memoryJournal: mutate(timestamp) }),
          'invalid-field',
        );
      }
    }
  });

  it('共同回忆只有显式选择才进入存档，并与持久化周账一起往返', () => {
    const memoryJournal = createMemoryJournal(T0 - 1000, T0);
    const archive = createBackupArchive(sampleState(), T0, { memoryJournal });

    expect(archive.memoryJournal).toEqual(memoryJournal);
    expect(archive.memoryJournal).not.toBe(memoryJournal);
    expect(parseBackupArchive(serializeBackupArchive(archive)).memoryJournal).toEqual(memoryJournal);
  });

  it('创建入口同样拒绝缺字段、非有限数值和配置扩展', () => {
    const missing = { ...sampleState() } as Partial<PetState>;
    delete missing.lastChatAt;
    expectBackupError(() => createBackupArchive(missing as PetState, T0), 'missing-field');
    expectBackupError(
      () => createBackupArchive({ ...sampleState(), xp: Number.NaN }, T0),
      'invalid-field',
    );
    expectBackupError(
      () => createBackupArchive({ ...sampleState(), config: { token: 'secret' } } as PetState, T0),
      'unknown-field',
    );
  });
});

describe('serializeBackupArchive / parseBackupArchive', () => {
  it('完整存档 JSON 往返且不改变数据', () => {
    const archive = validArchive();
    const text = serializeBackupArchive(archive);

    expect(JSON.parse(text)).toEqual(archive);
    expect(parseBackupArchive(text)).toEqual(archive);
    expect(parseBackupArchive(text)).not.toBe(archive);
  });

  it('旧版 v1 无存档扩展可迁移到当前版本，未来版本仍拒绝', () => {
    const legacy = { ...validArchive(), formatVersion: 1 };
    const migrated = parseBackupArchive(JSON.stringify(legacy));

    expect(migrated.formatVersion).toBe(BACKUP_FORMAT_VERSION);
    expect(migrated.state).toEqual(legacy.state);
    expectBackupError(
      () => parseBackupArchive(JSON.stringify({ ...validArchive(), formatVersion: BACKUP_FORMAT_VERSION + 1 })),
      'unsupported-version',
    );
  });

  it('旧聊天行可省略 kind,往返时不擅自补字段', () => {
    const archive = createBackupArchive(sampleState(), T0, {
      chatLog: [{ role: 'pet', text: '旧台词', ts: T0 }],
    });
    expect(parseBackupArchive(serializeBackupArchive(archive)).chatLog).toEqual([
      { role: 'pet', text: '旧台词', ts: T0 },
    ]);
  });

  it('序列化入口拒绝调用方绕类型添加的扩展数据', () => {
    const archive = { ...validArchive(), githubToken: 'secret' } as BackupArchive;
    const error = expectBackupError(() => serializeBackupArchive(archive), 'unknown-field');
    expect(error.message).not.toContain('secret');
  });
});

describe('parseBackupArchive 严格校验', () => {
  it('坏 JSON 报 malformed-json,且不回显原文', () => {
    const error = expectBackupError(
      () => parseBackupArchive('{"formatVersion":1,"token":"super-secret"'),
      'malformed-json',
    );
    expect(error.message).not.toContain('super-secret');
  });

  it('未知格式版本与版本类型错误分开报告', () => {
    const unknown = { ...validArchive(), formatVersion: BACKUP_FORMAT_VERSION + 1 };
    expectBackupError(() => parseBackupArchive(JSON.stringify(unknown)), 'unsupported-version');
    expectBackupError(
      () => parseBackupArchive(JSON.stringify({ ...validArchive(), formatVersion: '1' })),
      'invalid-field',
    );
  });

  it('根节点、状态与可选条目的必需字段缺失均明确拒绝', () => {
    expectBackupError(() => parseBackupArchive('{}'), 'missing-field');

    const withoutState = { ...validArchive() } as Record<string, unknown>;
    delete withoutState.state;
    expectBackupError(() => parseBackupArchive(JSON.stringify(withoutState)), 'missing-field');

    const state = { ...sampleState() } as Record<string, unknown>;
    delete state.eventDedup;
    expectBackupError(
      () => parseBackupArchive(JSON.stringify({ ...validArchive(), state })),
      'missing-field',
    );

    expectBackupError(
      () => parseBackupArchive(JSON.stringify({ ...validArchive(), memos: [{ text: '缺 id' }] })),
      'missing-field',
    );
  });

  it('拒绝非对象根节点及结构、枚举、数值非法的字段', () => {
    const invalidValues: unknown[] = [
      null,
      [],
      { ...validArchive(), exportedAt: '2026-11-17' },
      { ...validArchive(), exportedAt: -1 },
      { ...validArchive(), state: null },
      { ...validArchive(), state: { ...sampleState(), stage: 'unknown' } },
      { ...validArchive(), state: { ...sampleState(), lastPetAt: -1 } },
      { ...validArchive(), state: { ...sampleState(), eventDedup: { code_written: -1 } } },
      { ...validArchive(), memos: {} },
      { ...validArchive(), memos: [{ id: 1, text: 'x', createdAt: -1 }] },
      { ...validArchive(), memos: [{ id: 1, text: 'x', createdAt: T0, remindAt: -1 }] },
      { ...validArchive(), memos: [{ id: 1, text: 'x', createdAt: T0, remindedAt: Number.NaN }] },
      { ...validArchive(), chatLog: [{ role: 'system', text: 'x', ts: T0 }] },
      { ...validArchive(), chatLog: [{ role: 'user', text: 'x', ts: -1 }] },
    ];
    for (const value of invalidValues) {
      expectBackupError(() => parseBackupArchive(JSON.stringify(value)), 'invalid-field');
    }
  });

  it('拒绝各层扩展字段,配置和密钥值不会进入错误消息', () => {
    const extensions: unknown[] = [
      { ...validArchive(), config: { apiKey: 'top-secret' } },
      { ...validArchive(), vacationMode: false }, // REQ-016:本机休假设置不属于可移植存档
      { ...validArchive(), state: { ...sampleState(), token: 'top-secret' } },
      { ...validArchive(), state: { ...sampleState(), eventDedup: { unknown: T0 } } },
      { ...validArchive(), memos: [{ id: 1, text: 'x', createdAt: T0, token: 'top-secret' }] },
      {
        ...validArchive(),
        chatLog: [{ role: 'user', text: 'x', ts: T0, credentials: 'top-secret' }],
      },
    ];
    for (const value of extensions) {
      const error = expectBackupError(
        () => parseBackupArchive(JSON.stringify(value)),
        'unknown-field',
      );
      expect(error.message).not.toContain('top-secret');
    }
  });
});
