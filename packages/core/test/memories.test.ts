/**
 * REQ-014 共同回忆与每周小结纯逻辑测试：真实事件、源时间、去重、本地周界与查询。
 * @author Claude
 * @date 2026-11-18
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  PetEvent,
  PetState,
  applyEvent,
  clearPersonalMemories,
  createMemoryJournal,
  createRehatchMemoryJournal,
  emptyCompanionGrowth,
  ensureCompanionIdentity,
  ensureHatchMemory,
  getWeeklySummary,
  hasSeenMemoryEvent,
  listSharedMemories,
  matchMemoryQuestion,
  newPet,
  noteMemoryEvent,
  parseMemoryJournal,
  recentMemoriesLine,
  recentSharedMemories,
  refreshCompanionMemories,
  serializeMemoryJournal,
  weeklySummaryLine,
} from '../src';

const T0 = new Date(2026, 10, 16, 12, 0, 0).getTime(); // 本地周一，避免测试依赖 UTC 周界
const DAY = 24 * 60 * 60 * 1000;

/** 经真实状态机应用编码事件，再喂共同回忆 reducer，覆盖 accepted/dedup 的接缝。 */
function applyMemoryEvent(
  journal: ReturnType<typeof createMemoryJournal>,
  state: PetState,
  event: PetEvent,
  occurredAt: number,
  config = DEFAULT_CONFIG,
) {
  const after = applyEvent(state, event, occurredAt, config).state;
  return {
    state: after,
    journal: noteMemoryEvent(journal, { event, occurredAt, before: state, after }, config),
  };
}

describe('共同回忆只来自可证明事实', () => {
  it('存量宠物只用 bornAt 补一条孵化回忆，不回填首次事件或相伴周年', () => {
    const bornAt = T0 - 40 * DAY;
    const journal = refreshCompanionMemories(createMemoryJournal(bornAt, T0), bornAt, T0);

    expect(journal.memories).toHaveLength(1);
    expect(journal.memories[0]).toMatchObject({ id: `hatch:${bornAt}`, occurredAt: bornAt });
    expect(journal.memories[0]?.title).toContain('孵化');
    expect(journal.codingSessions).toBe(0);
    expect(getWeeklySummary(journal, T0).stats.codeLines).toBe(0);
  });

  it('首个 code_written 使用源事件时间和行数，完全重放不重复计回忆或周账', () => {
    const initial = createMemoryJournal(T0, T0);
    const state = newPet('团子', T0);
    const event: PetEvent = { type: 'code_written', lines: 12 };
    const occurredAt = T0 + 60_000;
    const first = applyMemoryEvent(initial, state, event, occurredAt);
    const replayed = noteMemoryEvent(first.journal, {
      event, occurredAt, before: state, after: first.state,
    });

    expect(replayed).toBe(first.journal);
    expect(first.journal.memories.filter((m) => m.id === 'first-code')).toHaveLength(1);
    expect(first.journal.memories.find((m) => m.id === 'first-code')).toMatchObject({ occurredAt });
    expect(first.journal.memories.find((m) => m.id === 'first-code')?.fact).toContain('12');
    expect(getWeeklySummary(first.journal, occurredAt).stats).toMatchObject({ codeLines: 12, activeDays: 1 });
  });

  it('源事件查询区分首次到达与重放，供桌面激活证据复用 journal 去重事实', () => {
    const state = newPet('团子', T0);
    const input = {
      event: { type: 'code_written', lines: 10 } as const,
      occurredAt: T0 + 1000,
      before: state,
      after: state,
    };
    const initial = createMemoryJournal(T0, T0);

    expect(hasSeenMemoryEvent(initial, input.event, input.occurredAt)).toBe(false);
    const noted = noteMemoryEvent(initial, input);
    expect(hasSeenMemoryEvent(noted, input.event, input.occurredAt)).toBe(true);
  });

  it('XP 分钟防刷不吞掉不同源事件的真实行数，只有完全重放才去重', () => {
    const state = newPet('团子', T0);
    const first = applyMemoryEvent(createMemoryJournal(T0, T0), state, { type: 'code_written', lines: 10 }, T0);
    const rejectedState = applyEvent(first.state, { type: 'code_written', lines: 99 }, T0 + 1_000).state;
    const next = noteMemoryEvent(first.journal, {
      event: { type: 'code_written', lines: 99 }, occurredAt: T0 + 1_000,
      before: first.state, after: rejectedState,
    });

    expect(next).not.toBe(first.journal);
    expect(getWeeklySummary(next, T0).stats.codeLines).toBe(109);
  });

  it('构建成功只记一条首次回忆，失败如实进入失败计数且不造成功回忆', () => {
    let journal = createMemoryJournal(T0, T0);
    let state = newPet('团子', T0);
    ({ journal, state } = applyMemoryEvent(journal, state, { type: 'command_result', ok: true, kind: 'build_test' }, T0));
    ({ journal, state } = applyMemoryEvent(journal, state, { type: 'command_result', ok: true, kind: 'build_test' }, T0 + 60_000));
    ({ journal, state } = applyMemoryEvent(journal, state, { type: 'command_result', ok: false }, T0 + 120_000));

    expect(journal.memories.filter((m) => m.id === 'first-build-test')).toHaveLength(1);
    expect(getWeeklySummary(journal, T0).stats).toMatchObject({ buildTestOk: 2, commandFail: 1, activeDays: 1 });
  });

  it('进化回忆记录真实等级与目标形态，周账保留等级和形态变化', () => {
    const state: PetState = { ...newPet('团子', T0), level: 4, xp: 79 };
    const { journal } = applyMemoryEvent(createMemoryJournal(T0, T0), state, { type: 'code_written', lines: 10 }, T0);
    const evolution = journal.memories.find((m) => m.id === 'evolution:dango');

    expect(evolution).toMatchObject({ occurredAt: T0, kind: 'evolution' });
    expect(evolution?.fact).toContain('Lv.5');
    expect(getWeeklySummary(journal, T0).stats).toMatchObject({ levelUps: 1, evolutions: ['dango'] });
  });

  it('只有完整结束的专注才产生首次回忆和完成计数', () => {
    const state = newPet('团子', T0);
    const journal = noteMemoryEvent(createMemoryJournal(T0, T0), {
      event: { type: 'focus_completed', minutes: 25 }, occurredAt: T0 + 25 * 60_000,
      before: state, after: state,
    });

    expect(journal.memories.find((m) => m.id === 'first-focus')?.fact).toContain('25');
    expect(getWeeklySummary(journal, T0).stats.focusCompleted).toBe(1);
  });

  it('累计会话档位走 DEFAULT_CONFIG 可覆盖阈值，事件重放不重复累计', () => {
    const config = { ...DEFAULT_CONFIG, memorySessionMilestones: [2] };
    let journal = createMemoryJournal(T0, T0);
    let state = newPet('团子', T0);
    ({ journal, state } = applyMemoryEvent(journal, state, { type: 'session_start' }, T0, config));
    ({ journal, state } = applyMemoryEvent(journal, state, { type: 'session_start' }, T0 + 60_000, config));
    const replayed = noteMemoryEvent(journal, {
      event: { type: 'session_start' }, occurredAt: T0 + 60_000,
      before: state, after: state,
    }, config);

    expect(replayed).toBe(journal);
    expect(journal.codingSessions).toBe(2);
    expect(journal.memories.filter((m) => m.id === 'sessions:2')).toHaveLength(1);
  });

  it('相伴档位只在功能启用后的真实到达时间生成，迟到检测仍用档位发生时间', () => {
    const initial = createMemoryJournal(T0, T0);
    expect(refreshCompanionMemories(initial, T0 - 40 * DAY, T0).memories).toHaveLength(1);

    const later = refreshCompanionMemories(initial, T0, T0 + 40 * DAY);
    expect(later.memories.find((m) => m.id === 'companion:7')?.occurredAt).toBe(T0 + 7 * DAY);
    expect(later.memories.find((m) => m.id === 'companion:30')?.occurredAt).toBe(T0 + 30 * DAY);
  });
});

describe('持久化周统计与自然语言查询', () => {
  it('本地时区周一切周，迟到事件记回源事件所在周而不依赖 events 队列', () => {
    const sunday = new Date(2026, 10, 15, 23, 30, 0).getTime();
    const monday = new Date(2026, 10, 16, 0, 30, 0).getTime();
    const initial = createMemoryJournal(monday, monday);
    const state = newPet('团子', sunday);
    const { journal } = applyMemoryEvent(initial, state, { type: 'code_written', lines: 8 }, sunday);

    expect(getWeeklySummary(journal, sunday).stats).toMatchObject({ weekStart: '2026-11-09', codeLines: 8 });
    expect(getWeeklySummary(journal, monday).stats).toMatchObject({ weekStart: '2026-11-16', codeLines: 0, activeDays: 0 });
    expect(weeklySummaryLine(getWeeklySummary(journal, monday))).toContain('没有记录');
  });

  it('跨月仍按同一个本地周归账，下一周一切分', () => {
    const saturday = new Date(2026, 9, 31, 12, 0, 0).getTime();
    const sunday = new Date(2026, 10, 1, 12, 0, 0).getTime();
    const monday = new Date(2026, 10, 2, 0, 30, 0).getTime();
    let journal = createMemoryJournal(saturday, saturday);
    let state = newPet('团子', saturday);
    ({ journal, state } = applyMemoryEvent(journal, state, { type: 'code_written', lines: 3 }, saturday));
    ({ journal, state } = applyMemoryEvent(journal, state, { type: 'code_written', lines: 4 }, sunday));

    expect(getWeeklySummary(journal, sunday).stats).toMatchObject({ weekStart: '2026-10-26', codeLines: 7, activeDays: 2 });
    expect(getWeeklySummary(journal, monday).stats).toMatchObject({ weekStart: '2026-11-02', codeLines: 0, activeDays: 0 });
  });

  it('最近回忆倒序且条数走配置，回答只引用已有事实', () => {
    const initial = createMemoryJournal(T0, T0);
    const state = newPet('团子', T0);
    const first = applyMemoryEvent(initial, state, { type: 'code_written', lines: 10 }, T0 + 1_000);
    const second = applyMemoryEvent(first.journal, first.state, { type: 'command_result', ok: true, kind: 'build_test' }, T0 + 61_000);

    expect(listSharedMemories(second.journal)[0]?.id).toBe('first-build-test');
    expect(recentSharedMemories(second.journal, 2)).toHaveLength(2);
    expect(recentMemoriesLine(recentSharedMemories(second.journal, 2))).toContain('第一次');
    expect(recentMemoriesLine([])).toContain('还没有共同回忆');
  });

  it('周报包含各项持久化事实和代表性回忆，无数据与失败周都不做绩效评判', () => {
    const state = newPet('团子', T0);
    const failed = applyMemoryEvent(createMemoryJournal(T0, T0), state, { type: 'command_result', ok: false }, T0);
    const line = weeklySummaryLine(getWeeklySummary(failed.journal, T0));

    expect(line).toContain('失败 1 次');
    expect(line).not.toMatch(/效率|排名|要努力|加油/);
    expect(weeklySummaryLine(getWeeklySummary(failed.journal, T0 + 7 * DAY))).toContain('没有记录');
  });

  it('只拦截明确的回忆和本周问法，技术问题继续落给大脑', () => {
    expect(matchMemoryQuestion('我们最近一起做了什么')).toBe('recent');
    expect(matchMemoryQuestion('这周怎么样')).toBe('week');
    expect(matchMemoryQuestion('本周小结')).toBe('week');
    expect(matchMemoryQuestion('帮我总结这个函数最近为什么失败')).toBeNull();
    expect(matchMemoryQuestion('这周这个 bug 怎么修')).toBeNull();
  });

  it('共同回忆与周账 JSON 可严格往返，重启后重放仍去重，损坏形状明确拒绝', () => {
    const state = newPet('团子', T0);
    const event: PetEvent = { type: 'code_written', lines: 10 };
    const after = applyEvent(state, event, T0).state;
    const journal = noteMemoryEvent(createMemoryJournal(T0, T0), { event, occurredAt: T0, before: state, after });
    const restored = parseMemoryJournal(serializeMemoryJournal(journal));

    expect(restored).toEqual(journal);
    expect(restored).not.toBe(journal);
    expect(noteMemoryEvent(restored, { event, occurredAt: T0, before: state, after })).toBe(restored);
    expect(() => parseMemoryJournal('{bad json}')).toThrow();
    expect(() => parseMemoryJournal('{"version":1}')).toThrow();
    expect(() => parseMemoryJournal(JSON.stringify({ ...journal, project: 'secret-project' }))).toThrow();
  });
});

describe('REQ-017 个体回忆清理与重新孵化', () => {
  it('只清个体回忆和同行图鉴，保留匿名周统计且重启不补回旧孵化回忆', () => {
    const state = { ...newPet('团子', T0), stage: 'beast' as const, level: 15 };
    const active = ensureCompanionIdentity(
      noteMemoryEvent(createMemoryJournal(T0, T0), {
        event: { type: 'code_written', lines: 12 }, occurredAt: T0 + 1_000, before: state, after: state,
      }),
      state,
      T0 + 2_000,
    ).journal;

    const cleared = clearPersonalMemories(active, T0 + 3_000);

    expect(cleared.memories).toEqual([]);
    expect(cleared.companion).toEqual(emptyCompanionGrowth());
    expect(cleared.weeks).toEqual(active.weeks);
    expect(cleared.seenEvents).toEqual(active.seenEvents);
    expect(cleared.codingSessions).toBe(active.codingSessions);
    expect(getWeeklySummary(cleared, T0 + 3_000).stats.codeLines).toBe(12);
    expect(ensureHatchMemory(cleared, T0)).toBe(cleared);
    expect(parseMemoryJournal(serializeMemoryJournal(cleared))).toEqual(cleared);
    expect(refreshCompanionMemories(cleared, T0, T0 + 40 * DAY).memories).toEqual([]);
  });

  it('清空后迟到旧事件只计匿名周账与去重，个体回忆和会话 milestone 以清空时刻为下界', () => {
    const state = newPet('团子', T0);
    const clearedAt = T0 + 10_000;
    const cleared = clearPersonalMemories(createMemoryJournal(T0, T0), clearedAt);
    const lateInput = {
      event: { type: 'code_written', lines: 9 } as const,
      occurredAt: clearedAt - 1,
      before: state,
      after: state,
    };

    const late = noteMemoryEvent(cleared, lateInput);
    const withLateSession = noteMemoryEvent(late, {
      event: { type: 'session_start' }, occurredAt: clearedAt - 2, before: state, after: state,
    });

    expect(withLateSession.memories).toEqual([]);
    expect(withLateSession.codingSessions).toBe(0);
    expect(getWeeklySummary(withLateSession, clearedAt).stats).toMatchObject({ codeLines: 9, activeDays: 1 });
    expect(withLateSession.seenEvents).toHaveLength(2);
    expect(noteMemoryEvent(withLateSession, lateInput)).toBe(withLateSession);

    const atBoundary = noteMemoryEvent(withLateSession, {
      event: { type: 'code_written', lines: 4 }, occurredAt: clearedAt, before: state, after: state,
    });
    expect(atBoundary.memories.find((memory) => memory.id === 'first-code')?.occurredAt).toBe(clearedAt);
  });

  it('清空前的迟到事件不得重建同行身份或奖励，清空后的新事件仍可结算', () => {
    const state = { ...newPet('团子', T0), stage: 'beast' as const, level: 15 };
    const clearedAt = T0 + 10_000;
    const cleared = clearPersonalMemories(createMemoryJournal(T0, T0), clearedAt);
    const noted = noteMemoryEvent(cleared, {
      event: { type: 'command_result', ok: true, kind: 'build_test' },
      occurredAt: clearedAt - 1,
      before: state,
      after: state,
    });

    const late = ensureCompanionIdentity(noted, state, clearedAt - 1).journal;
    expect(late.companion).toEqual(emptyCompanionGrowth());
    expect(getWeeklySummary(late, clearedAt).stats.buildTestOk).toBe(1);

    const activated = ensureCompanionIdentity(late, state, clearedAt).journal;
    const rewarded = noteMemoryEvent(activated, {
      event: { type: 'command_result', ok: true, kind: 'build_test' },
      occurredAt: clearedAt + 1,
      before: state,
      after: state,
    }, { ...DEFAULT_CONFIG, companionBuildTestSuccesses: 1 });
    expect(activated.companion.unlocks.map((reward) => reward.id)).toEqual(['companion-identity']);
    expect(rewarded.companion.unlocks.map((reward) => reward.id)).toContain('green-test-mark');
  });

  it('重新孵化只带新个体的孵化回忆，重置同行成长并保留匿名周账与事件去重', () => {
    const previous = noteMemoryEvent(createMemoryJournal(T0, T0), {
      event: { type: 'code_written', lines: 7 }, occurredAt: T0, before: newPet('旧团子', T0), after: newPet('旧团子', T0),
    });
    const rebornAt = T0 + DAY;

    const next = createRehatchMemoryJournal(previous, rebornAt, rebornAt);

    expect(next.memories.map((memory) => memory.id)).toEqual([`hatch:${rebornAt}`]);
    expect(next.codingSessions).toBe(0);
    expect(next.companion).toEqual(emptyCompanionGrowth());
    expect(next.weeks).toEqual(previous.weeks);
    expect(next.seenEvents).toEqual(previous.seenEvents);
    expect(next.individualClearedAt).toBeNull();
  });

  it('v2 持久化数据迁移时不清空，也不误设清空军规', () => {
    const current = createMemoryJournal(T0, T0);
    const { individualClearedAt: _marker, ...legacyV2 } = current;

    const migrated = parseMemoryJournal(JSON.stringify({ ...legacyV2, version: 2 }));

    expect(migrated).toEqual(current);
    expect(migrated.individualClearedAt).toBeNull();
  });
});
