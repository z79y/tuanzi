/**
 * REQ-015 同行成长测试：身份门槛、真实里程碑、离线去重、图鉴与存档兼容。
 * @author Claude
 * @date 2026-11-18
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  MEMORY_JOURNAL_VERSION,
  MemoryJournal,
  PetEvent,
  PetState,
  SharedMemoryEvent,
  applyEvent,
  companionAppearance,
  companionUnlockLine,
  createBackupArchive,
  createMemoryJournal,
  diffCompanionUnlocks,
  ensureCompanionIdentity,
  getCompanionCodex,
  newPet,
  noteMemoryEvent,
  parseBackupArchive,
  parseMemoryJournal,
  serializeBackupArchive,
  serializeMemoryJournal,
} from '../src';

const T0 = new Date(2026, 10, 18, 12, 0, 0).getTime();
const DAY = 24 * 60 * 60 * 1000;

/** 构造已达巨兽但尚未初始化同行身份的持久化现场。 */
function beastState(at: number = T0): PetState {
  return { ...newPet('团子', at), stage: 'beast', level: 15, xp: 37 };
}

/** 与主窗共用同一接缝：先写真实事件，再补同行身份，最后取本次唯一新增奖励。 */
function recordFact(
  journal: MemoryJournal,
  state: PetState,
  event: SharedMemoryEvent,
  occurredAt: number,
  config = DEFAULT_CONFIG,
) {
  const after = event.type === 'focus_completed'
    ? state
    : applyEvent(state, event as PetEvent, occurredAt, config).state;
  const noted = noteMemoryEvent(journal, { event, occurredAt, before: state, after }, config);
  const activated = ensureCompanionIdentity(noted, after, occurredAt);
  return {
    state: after,
    journal: activated.journal,
    unlocked: diffCompanionUnlocks(journal, activated.journal),
  };
}

describe('REQ-015 同行身份', () => {
  it('Lv.15 以下不进入；真实进化到巨兽只新增身份且不清空既有数值', () => {
    const initial = createMemoryJournal(T0, T0);
    const below = newPet('团子', T0);
    expect(ensureCompanionIdentity(initial, below, T0).journal).toBe(initial);

    const before: PetState = { ...below, level: 14, stage: 'dango', xp: 279, satiety: 73, mood: 66 };
    const result = recordFact(initial, before, { type: 'code_written', lines: 10 }, T0 + 1000);

    expect(result.state.stage).toBe('beast');
    expect(result.state.level).toBe(15);
    expect(result.state.xp).toBe(0);
    expect(result.state.satiety).toBe(73);
    expect(result.state.mood).toBe(67); // 有效编码在进化同时照常 +1 心情
    expect(result.unlocked.map((reward) => reward.id)).toEqual(['companion-identity']);
    expect(result.journal.companion.codingDays).toEqual([]);
    expect(ensureCompanionIdentity(result.journal, result.state, T0 + 2000).unlocked).toEqual([]);
  });

  it('存量巨兽只补同行身份；启用前事实保留在回忆里但不换算奖励进度', () => {
    let journal = createMemoryJournal(T0 - 10 * DAY, T0 - 10 * DAY);
    const state = beastState(T0 - 10 * DAY);
    // 模拟身份尚未初始化时已经存在的 REQ-014 真实历史。
    for (let i = 0; i < 4; i++) {
      journal = noteMemoryEvent(journal, {
        event: { type: 'command_result', ok: true, kind: 'build_test' },
        occurredAt: T0 + i * 61_000, before: state, after: state,
      });
    }

    const result = ensureCompanionIdentity(journal, state, T0 + DAY);
    expect(result.unlocked.map((reward) => reward.id)).toEqual(['companion-identity']);
    expect(result.journal.companion.buildTestOk).toBe(0);
    expect(result.journal.companion.unlocks).toHaveLength(1);
    expect(result.journal.weeks.reduce((sum, week) => sum + week.buildTestOk, 0)).toBe(4);
  });

  it('同行身份按唯一 ID 跨序列化与重复初始化保持一次', () => {
    const state = beastState();
    const first = ensureCompanionIdentity(createMemoryJournal(T0, T0), state, T0 + 100);
    const restored = parseMemoryJournal(serializeMemoryJournal(first.journal));
    const second = ensureCompanionIdentity(restored, state, T0 + 200);

    expect(second.journal).toBe(restored);
    expect(second.unlocked).toEqual([]);
    expect(second.journal.companion.unlocks.map((reward) => reward.id)).toEqual(['companion-identity']);
  });
});

describe('REQ-015 首批真实里程碑', () => {
  it('累计 3 个不要求连续的有效编码日解锁光环；同日与重放不重复计数', () => {
    const config = { ...DEFAULT_CONFIG, companionCodingDays: 3 };
    const state = beastState();
    let journal = ensureCompanionIdentity(createMemoryJournal(T0, T0), state, T0).journal;
    const unlocked: string[] = [];
    for (const at of [T0 + DAY, T0 + 2 * DAY, T0 + 2 * DAY + 61_000]) {
      const result = recordFact(journal, state, { type: 'code_written', lines: 12 }, at, config);
      journal = result.journal;
      unlocked.push(...result.unlocked.map((reward) => reward.id));
    }
    expect(journal.companion.codingDays).toHaveLength(2);
    expect(unlocked).not.toContain('companion-aura');

    const at = T0 + 4 * DAY;
    const third = recordFact(journal, state, { type: 'code_written', lines: 12 }, at, config);
    expect(third.unlocked.map((reward) => reward.id)).toEqual(['companion-aura']);
    expect(third.unlocked[0]).toMatchObject({ unlockedAt: at, source: { kind: 'coding_days', value: 3, target: 3 } });

    const replayed = recordFact(third.journal, state, { type: 'code_written', lines: 12 }, at, config);
    expect(replayed.journal).toBe(third.journal);
    expect(replayed.unlocked).toEqual([]);
  });

  it('累计 3 次可识别构建/测试成功解锁绿测印记，失败与普通成功不算', () => {
    const config = { ...DEFAULT_CONFIG, companionBuildTestSuccesses: 3 };
    const state = beastState();
    let journal = ensureCompanionIdentity(createMemoryJournal(T0, T0), state, T0).journal;
    const facts: SharedMemoryEvent[] = [
      { type: 'command_result', ok: true, kind: 'build_test' },
      { type: 'command_result', ok: false },
      { type: 'command_result', ok: true },
      { type: 'command_result', ok: true, kind: 'build_test' },
    ];
    facts.forEach((event, index) => { journal = recordFact(journal, state, event, T0 + index * 61_000, config).journal; });
    expect(journal.companion.buildTestOk).toBe(2);
    expect(journal.companion.unlocks.some((reward) => reward.id === 'green-test-mark')).toBe(false);

    const third = recordFact(journal, state, { type: 'command_result', ok: true, kind: 'build_test' }, T0 + 4 * 61_000, config);
    expect(third.unlocked.map((reward) => reward.id)).toEqual(['green-test-mark']);
    expect(third.journal.companion.buildTestOk).toBe(3);
  });

  it('同一成功构建同时跨编码日与跑绿阈值时，一次解锁两项并只生成一句合并文案', () => {
    const config = { ...DEFAULT_CONFIG, companionCodingDays: 1, companionBuildTestSuccesses: 1 };
    const state = beastState();
    const active = ensureCompanionIdentity(createMemoryJournal(T0, T0), state, T0);
    const result = recordFact(active.journal, state, { type: 'command_result', ok: true, kind: 'build_test' }, T0 + 1000, config);

    expect(result.unlocked.map((reward) => reward.id)).toEqual(['companion-aura', 'green-test-mark']);
    const line = companionUnlockLine(result.unlocked);
    expect(line).toContain('同行光环');
    expect(line).toContain('绿测印记');
    expect(line).not.toContain('\n');
  });

  it('完整专注 1 次解锁纪念动作；互动、捏压与进程挂时不提供进度', () => {
    const state = beastState();
    let journal = ensureCompanionIdentity(createMemoryJournal(T0, T0), state, T0).journal;
    for (const event of [{ type: 'feed' }, { type: 'pet_click' }, { type: 'chat', text: '嗨' }] as const) {
      journal = recordFact(journal, state, event, T0 + 61_000).journal;
    }
    journal = ensureCompanionIdentity(journal, state, T0 + 30 * DAY).journal;
    expect(journal.companion.focusCompleted).toBe(0);

    const completedAt = T0 + 25 * 60_000;
    const focused = recordFact(journal, state, { type: 'focus_completed', minutes: 25 }, completedAt);
    expect(focused.unlocked.map((reward) => reward.id)).toEqual(['focus-commemoration']);
    expect(focused.unlocked[0]?.fact).toContain('25');
    expect(recordFact(focused.journal, state, { type: 'focus_completed', minutes: 25 }, completedAt).unlocked).toEqual([]);
  });

  it('离线事件按源时间结算；身份启用前的迟到事件不补奖励，之后的事件用源时间解锁', () => {
    const config = { ...DEFAULT_CONFIG, companionFocusCompletions: 1 };
    const state = beastState();
    const active = ensureCompanionIdentity(createMemoryJournal(T0, T0), state, T0);
    const old = recordFact(active.journal, state, { type: 'focus_completed', minutes: 25 }, T0 - DAY, config);
    expect(old.journal.companion.focusCompleted).toBe(0);
    expect(old.unlocked).toEqual([]);

    const lateButValidAt = T0 + 1000;
    const valid = recordFact(old.journal, state, { type: 'focus_completed', minutes: 25 }, lateButValidAt, config);
    expect(valid.unlocked[0]).toMatchObject({ id: 'focus-commemoration', unlockedAt: lateButValidAt });
  });

  it('阈值提高不收回已经获得的奖励或可见外观', () => {
    const state = beastState();
    const active = ensureCompanionIdentity(createMemoryJournal(T0, T0), state, T0);
    const unlocked = recordFact(active.journal, state, { type: 'focus_completed', minutes: 25 }, T0 + 1000, {
      ...DEFAULT_CONFIG, companionFocusCompletions: 1,
    });
    const codex = getCompanionCodex(unlocked.journal, { ...DEFAULT_CONFIG, companionFocusCompletions: 99 });

    expect(codex.items.find((item) => item.id === 'focus-commemoration')?.unlocked).toBe(true);
    expect(companionAppearance(unlocked.journal).rewardIds).toContain('focus-commemoration');
  });
});

describe('REQ-015 图鉴与存档兼容', () => {
  it('图鉴展示当前身份、下一项目标、真实进度、解锁时间与来源事实', () => {
    const state = beastState();
    const active = ensureCompanionIdentity(createMemoryJournal(T0, T0), state, T0);
    const locked = getCompanionCodex(active.journal);
    expect(locked.isCompanion).toBe(true);
    expect(locked.nextRewardId).toBe('companion-aura');
    expect(locked.items.find((item) => item.id === 'companion-aura')).toMatchObject({ progress: 0, target: 3 });

    const focused = recordFact(active.journal, state, { type: 'focus_completed', minutes: 25 }, T0 + 1000);
    const item = getCompanionCodex(focused.journal).items.find((goal) => goal.id === 'focus-commemoration');
    expect(item).toMatchObject({ unlocked: true, unlockedAt: T0 + 1000, progress: 1 });
    expect(item?.fact).toContain('25');
  });

  it('v1 memories.json 迁移为空同行账；当前奖励严格往返且拒绝重复奖励 ID', () => {
    const current = createMemoryJournal(T0, T0);
    const { companion: _companion, individualClearedAt: _clearMarker, ...legacyFields } = current;
    const migrated = parseMemoryJournal(JSON.stringify({ ...legacyFields, version: 1 }));
    expect(migrated.version).toBe(MEMORY_JOURNAL_VERSION);
    expect(migrated.companion.startedAt).toBeNull();
    expect(migrated.companion.unlocks).toEqual([]);

    const state = beastState();
    const active = ensureCompanionIdentity(current, state, T0).journal;
    expect(parseMemoryJournal(serializeMemoryJournal(active))).toEqual(active);
    const focused = recordFact(active, state, { type: 'focus_completed', minutes: 25 }, T0 + 1000);
    const restarted = parseMemoryJournal(serializeMemoryJournal(focused.journal));
    const replayed = recordFact(restarted, state, { type: 'focus_completed', minutes: 25 }, T0 + 1000);
    expect(replayed.journal).toBe(restarted);
    expect(replayed.unlocked).toEqual([]);
    expect(restarted.companion.focusCompleted).toBe(1);
    const duplicate = {
      ...active,
      companion: { ...active.companion, unlocks: [...active.companion.unlocks, active.companion.unlocks[0]] },
    };
    expect(() => parseMemoryJournal(JSON.stringify(duplicate))).toThrow();
  });

  it('奖励与回忆共用可选存档范围；旧外层存档与 v1 journal 仍可读取', () => {
    const state = beastState();
    const journal = ensureCompanionIdentity(createMemoryJournal(T0, T0), state, T0).journal;
    const archive = createBackupArchive(state, T0, { memoryJournal: journal });
    expect(parseBackupArchive(serializeBackupArchive(archive)).memoryJournal).toEqual(journal);
    expect(createBackupArchive(state, T0)).not.toHaveProperty('memoryJournal');

    const { companion: _companion, individualClearedAt: _clearMarker, ...legacyFields } = journal;
    const legacy = parseBackupArchive(JSON.stringify({
      ...archive, formatVersion: 1, memoryJournal: { ...legacyFields, version: 1 },
    }));
    expect(legacy.memoryJournal?.companion.unlocks).toEqual([]);
  });
});
