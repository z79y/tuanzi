/**
 * 核心类型与数值契约单测:newPet / utcDay / isPetState / DEFAULT_CONFIG
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { describe, it, expect } from 'vitest';
import { newPet, utcDay, isPetState, withDefaults, DEFAULT_CONFIG } from '../src/types';

describe('newPet', () => {
  it('出生即满血水滴,Lv.0', () => {
    const now = Date.UTC(2026, 8, 18, 9, 0, 0);
    const p = newPet('团子', now);
    expect(p).toMatchObject({
      name: '团子', stage: 'droplet', level: 0, xp: 0,
      satiety: 100, mood: 100, health: 100,
      gone: false, leaveCount: 0,
      bornAt: now, lastSettledAt: now, lastFedDay: '2026-09-18',
      fedCountToday: 0, lastPetAt: 0,
    });
  });
});

describe('utcDay', () => {
  it('按 UTC 切日,跨机器确定性', () => {
    expect(utcDay(Date.UTC(2026, 8, 18, 23, 59))).toBe('2026-09-18');
    expect(utcDay(Date.UTC(2026, 8, 19, 0, 1))).toBe('2026-09-19');
  });
});

describe('isPetState', () => {
  const requiredFields = [
    'name', 'stage', 'level', 'xp', 'satiety', 'mood', 'health', 'gone', 'leaveCount',
    'bornAt', 'lastSettledAt', 'lastFedDay', 'fedCountToday', 'lastPetAt',
  ] as const;
  const numericFields = [
    'level', 'xp', 'satiety', 'mood', 'health', 'leaveCount', 'bornAt', 'lastSettledAt',
    'fedCountToday', 'lastPetAt', 'lastChatAt',
  ] as const;

  it('接受完整状态与缺省三个新字段的合法 M1 状态', () => {
    expect(isPetState(newPet('x', 0))).toBe(true);
    const m1 = { ...newPet('旧团子', 0) } as Record<string, unknown>;
    delete m1.lastSessionDay;
    delete m1.lastChatAt;
    delete m1.eventDedup;
    expect(isPetState(m1)).toBe(true);
    expect(withDefaults(m1 as never)).toMatchObject({
      lastSessionDay: '',
      lastChatAt: 0,
      eventDedup: {},
    });
  });

  it.each(requiredFields)('缺必需字段 %s 返回 false', (field) => {
    const state = { ...newPet('x', 0) } as Record<string, unknown>;
    delete state[field];
    expect(isPetState(state)).toBe(false);
  });

  it.each(numericFields)('数值字段 %s 必须有限且非负', (field) => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1]) {
      expect(isPetState({ ...newPet('x', 0), [field]: value }), `${field}=${value}`).toBe(false);
    }
  });

  it.each(['satiety', 'mood', 'health'] as const)('三维字段 %s 不得超过 100', (field) => {
    expect(isPetState({ ...newPet('x', 0), [field]: 100 })).toBe(true);
    expect(isPetState({ ...newPet('x', 0), [field]: 100.01 })).toBe(false);
  });

  it.each(['level', 'leaveCount', 'fedCountToday'] as const)('计数字段 %s 必须为安全整数', (field) => {
    expect(isPetState({ ...newPet('x', 0), [field]: 0 })).toBe(true);
    expect(isPetState({ ...newPet('x', 0), [field]: 0.5 })).toBe(false);
    expect(isPetState({ ...newPet('x', 0), [field]: Number.MAX_SAFE_INTEGER + 1 })).toBe(false);
  });

  it.each([
    ['stage 枚举', { stage: 'unknown' }],
    ['name 字符串', { name: 42 }],
    ['gone 布尔', { gone: 0 }],
    ['lastFedDay 字符串', { lastFedDay: null }],
    ['lastSessionDay 可选字符串', { lastSessionDay: null }],
    ['lastChatAt 可选时间戳', { lastChatAt: null }],
    ['eventDedup null', { eventDedup: null }],
    ['eventDedup 数组', { eventDedup: [] }],
    ['eventDedup 未知键', { eventDedup: { unknown: 0 } }],
    ['eventDedup 非法时间戳', { eventDedup: { code_written: Number.POSITIVE_INFINITY } }],
    ['eventDedup 负时间戳', { eventDedup: { session_end: -1 } }],
  ])('拒绝非法形状: %s', (_label, patch) => {
    expect(isPetState({ ...newPet('x', 0), ...patch })).toBe(false);
  });

  it('接受合法 eventDedup 白名单与零时间戳', () => {
    expect(isPetState({
      ...newPet('x', 0),
      eventDedup: {
        session_start: 0,
        code_written: 1,
        command_result: 2,
        command_result_failed: 3,
        turn_end: 4,
        session_end: 5,
      },
    })).toBe(true);
  });
});

describe('DEFAULT_CONFIG(spec §4 数值契约)', () => {
  it('与 spec 一致', () => {
    expect(DEFAULT_CONFIG).toEqual({
      satietyDecayPerHour: 1,
      moodDecayPerHour: 1,
      healthDecayPerHour: 2,
      healthRegenPerHour: 2,
      feedSatiety: 30,
      feedDailyLimit: 3,
      petMood: 3,
      petCooldownMs: 60_000,
      spinSpeechCooldownMs: 60_000,
      chatMood: 10,
      chatCooldownMs: 3_600_000,
      sickThreshold: 50,
      reviveValue: 50,
      xpPerLevelFactor: 20,
      conditionGreatThreshold: 70,
      conditionBadThreshold: 30,
      moodHappyThreshold: 60,
      // ClaudeCodeBrain 超时(非 §4 宠物平衡,数值红线同样归 DEFAULT_CONFIG — coordinator 裁决)
      claudeCodeTimeoutMs: 30_000,
      // 编码事件 XP 与心情数值(spec §4.2/§4.1,红线收编 — review F2)
      xpSessionStartDaily: 5,
      xpCodeLinesPer: 10,
      xpCodeMaxPerEvent: 5,
      xpBuildTest: 3,
      xpTurnEnd: 1,
      xpSessionEndLong: 10,
      sessionEndLongMin: 120,
      codeMood: 1,
      buildTestMood: 3,
      commandFailMoodCost: 2,
      // REQ-001 R5 阈值播报 + R4 说话预算(用户裁决:60 提醒 / 10 求救 / 非告警 10 分钟一句)
      satietyWarnThreshold: 60,
      satietySosThreshold: 10,
      autoSpeechBudgetMs: 600_000,
      // F2 真感知:活跃会话判定窗口(30 分钟内有活动算活跃)
      activeSessionWindowMs: 1_800_000,
      // 闲置自动退出:无活跃终端与无真实互动分别连续满 60 分钟
      autoExitIdleMs: 3_600_000,
      // F1 久坐提醒:45min 无交互打哈欠 / 90min 喊话
      boredYawnMs: 2_700_000,
      boredNudgeMs: 5_400_000,
      // F5 定时备忘:到期前 5 分钟进入 Claude 状态栏
      memoReminderLeadMs: 300_000,
      // 普通气泡默认停留(用户 2026-10-19 裁决:2s → 5s;确认气泡由 shellConfirmMs 覆盖)
      bubbleHoldMs: 5_000,
      // 团子 shell:条条确认窗口(REQ-006 按钮化:气泡停留与闸同寿命,拉长到 60s)
      shellConfirmMs: 60_000,
      // REQ-014:最近查询条数、相伴天数与累计编码会话档位
      memoryRecentLimit: 3,
      memoryCompanionDays: [7, 30],
      memorySessionMilestones: [10, 30, 100],
      // REQ-015:3 个非连续也有效的编码日 / 3 次跑绿 / 1 次完整专注
      companionCodingDays: 3,
      companionBuildTestSuccesses: 3,
      companionFocusCompletions: 1,
    });
  });
});
