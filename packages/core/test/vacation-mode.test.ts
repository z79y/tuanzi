/**
 * REQ-016 休假模式契约：时间结算暂停、开关锚点、真实事件与本机状态展示。
 *
 * @author Claude
 * @date 2026-11-18
 */
import { describe, expect, it } from 'vitest';
import {
  applyEvent,
  detectSettleCrossing,
  formatPetMetrics,
  newPet,
  settle,
  settleVacationChange,
} from '../src/index';

const HOUR = 3_600_000;
const MINUTE = 60_000;
const T0 = Date.UTC(2026, 10, 18, 9, 0, 0);

describe('REQ-016 休假时间结算', () => {
  it.each([1, 7, 30])('休假中推进 %i 天只移动时间锚，三维与告警均不变', (days) => {
    const before = {
      ...newPet('团子', T0),
      satiety: 70,
      mood: 65,
      health: 80,
      lastSettledAt: T0,
    };
    const now = T0 + days * 24 * HOUR;

    const after = settle(before, now, undefined, { vacationMode: true });

    expect(after).toEqual({ ...before, lastSettledAt: now });
    expect(after.gone).toBe(false);
    expect(detectSettleCrossing(before, after)).toBeNull();
  });

  it('休假中时钟回拨不产生负时长、额外衰减或时间锚倒退', () => {
    const before = { ...newPet('团子', T0), satiety: 70, lastSettledAt: T0 };

    expect(settle(before, T0 - 7 * 24 * HOUR, undefined, { vacationMode: true }))
      .toEqual(before);
  });

  it('休假回拨后关闭再恢复时钟，只结算恢复后的一小时，不重复扣回拨区间', () => {
    const initial = { ...newPet('团子', T0), satiety: 80, mood: 80, health: 90 };
    const rolledBackAt = T0 - 2 * 24 * HOUR;
    const vacation = settle(initial, rolledBackAt, undefined, { vacationMode: true });

    const disabled = settleVacationChange(vacation, rolledBackAt, true, false);
    expect(disabled.lastSettledAt).toBe(T0);
    const restored = settle(disabled, T0 + HOUR);

    expect(restored.satiety).toBe(79);
    expect(restored.mood).toBe(79);
    expect(restored.health).toBe(92);
    expect(restored.lastSettledAt).toBe(T0 + HOUR);
  });

  it('时钟回拨时开启休假也不得把既有时间锚倒退', () => {
    const initial = { ...newPet('团子', T0), satiety: 80, mood: 80, health: 90 };

    const enabled = settleVacationChange(initial, T0 - HOUR, false, true);

    expect(enabled).toEqual(initial);
  });

  it('已出走的团子开启休假不会复活', () => {
    const gone = { ...newPet('团子', T0), gone: true, satiety: 0, mood: 0, health: 0 };

    const after = settleVacationChange(gone, T0 + 24 * HOUR, false, true);

    expect(after.gone).toBe(true);
    expect(after.health).toBe(0);
  });

  it('开启先结清正常时段，关闭不补扣休假，下一周期只算正常的一小时', () => {
    const initial = { ...newPet('团子', T0), satiety: 80, mood: 80, health: 90 };
    const enabledAt = T0 + HOUR;
    const disabledAt = T0 + 8 * 24 * HOUR;

    const enabled = settleVacationChange(initial, enabledAt, false, true);
    expect(enabled.satiety).toBe(79);
    expect(enabled.mood).toBe(79);
    expect(enabled.health).toBe(92);
    const offline = settle(enabled, disabledAt, undefined, { vacationMode: true });
    const disabled = settleVacationChange(offline, disabledAt, true, false);
    expect(disabled).toEqual(offline);

    const next = settle(disabled, disabledAt + HOUR);
    expect(next.satiety).toBe(78);
    expect(next.mood).toBe(78);
    expect(next.health).toBe(94);
    expect(next.lastSettledAt).toBe(disabledAt + HOUR);
  });

  it('重复保存相同开关不改状态，也不重置喂食、抚摸、聊天或事件去重锚点', () => {
    const original = {
      ...newPet('团子', T0),
      xp: 12,
      fedCountToday: 2,
      lastPetAt: T0 + 10,
      lastChatAt: T0 + 20,
      eventDedup: { code_written: T0 + 30 },
    };

    expect(settleVacationChange(original, T0 + HOUR, false, false)).toBe(original);
    const enabled = settleVacationChange(original, T0 + HOUR, false, true);
    expect(settleVacationChange(enabled, T0 + 2 * HOUR, true, true)).toBe(enabled);
    expect(enabled).toMatchObject({
      xp: 12,
      fedCountToday: 2,
      lastPetAt: T0 + 10,
      lastChatAt: T0 + 20,
      eventDedup: { code_written: T0 + 30 },
    });
  });
});

describe('REQ-016 休假中的主动事件', () => {
  it('喂食、抚摸和聊天继续生效，开关不重置既有冷却', () => {
    const initial = { ...newPet('团子', T0), satiety: 40, mood: 50 };
    const vacation = settleVacationChange(initial, T0, false, true);
    const fed = applyEvent(vacation, { type: 'feed' }, T0 + HOUR).state;
    const petted = applyEvent(fed, { type: 'pet_click' }, T0 + HOUR + MINUTE).state;
    const toggled = settleVacationChange(petted, T0 + HOUR + MINUTE + 15_000, true, false);
    const petDuringCooldown = applyEvent(toggled, { type: 'pet_click' }, T0 + HOUR + MINUTE + 30_000);
    const chatted = applyEvent(
      petDuringCooldown.state,
      { type: 'chat', text: '我回来啦' },
      T0 + HOUR + 2 * MINUTE,
    ).state;

    expect(fed.satiety).toBe(70);
    expect(petted.mood).toBe(53);
    expect(chatted.mood).toBe(63);
    expect(toggled.fedCountToday).toBe(1);
    expect(petDuringCooldown.state.mood).toBe(53);
    expect(petDuringCooldown.reactions).toEqual([]);
  });

  it('真实编码事件继续成长与升级，同一事件去重不受开关影响', () => {
    const vacation = settleVacationChange({ ...newPet('团子', T0), xp: 18 }, T0, false, true);
    const first = applyEvent(vacation, { type: 'code_written', lines: 42 }, T0 + HOUR).state;
    const toggled = settleVacationChange(first, T0 + HOUR + 15_000, true, false);
    const duplicate = applyEvent(toggled, { type: 'code_written', lines: 42 }, T0 + HOUR + 30_000);

    expect(first.xp).toBe(2);
    expect(first.level).toBe(1);
    expect(duplicate.state.xp).toBe(2);
    expect(duplicate.state.level).toBe(1);
    expect(duplicate.reactions).toEqual([]);
    const later = applyEvent(duplicate.state, { type: 'code_written', lines: 42 }, T0 + HOUR + MINUTE);
    expect(later.state.xp).toBe(6);
  });

  it('健康低于 50 时保留既有 XP 冻结，不因休假豁免', () => {
    const sick = { ...newPet('团子', T0), health: 40 };
    const vacation = settleVacationChange(sick, T0, false, true);

    const result = applyEvent(vacation, { type: 'code_written', lines: 100 }, T0 + HOUR);

    expect(result.state.xp).toBe(0);
    expect(result.state.eventDedup.code_written).toBe(T0 + HOUR);
  });
});

describe('REQ-016 主动状态查询', () => {
  it('数值明细按本机配置追加休假标识，默认不常驻', () => {
    const state = { ...newPet('团子', T0), satiety: 64, mood: 72, health: 100, level: 3 };

    expect(formatPetMetrics(state)).toBe('🍙64 😊72 ❤️100 Lv.3');
    expect(formatPetMetrics(state, true)).toBe('🍙64 😊72 ❤️100 Lv.3 · 休假中');
  });
});
