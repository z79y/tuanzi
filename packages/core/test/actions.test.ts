/**
 * REQ-018 动作库配置、顺序轮换与随机不重复契约测试。
 * @author Claude
 * @date 2026-11-19
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACTION_CONFIG, PET_ACTION_IDS, moveAction, moveActionBefore, nextDoubleClickAction, normalizeActionConfig,
  shouldShowSpinLine,
} from '../src/actions';

describe('REQ-018 动作库配置', () => {
  it('默认十个动作完整且不重复；旧配置缺字段时使用默认绑定', () => {
    expect(PET_ACTION_IDS).toHaveLength(10);
    expect(new Set(PET_ACTION_IDS).size).toBe(10);
    expect(normalizeActionConfig(undefined)).toEqual(DEFAULT_ACTION_CONFIG);
    expect(DEFAULT_ACTION_CONFIG.doubleClickMode).toBe('sequence');
    expect(DEFAULT_ACTION_CONFIG.testSuccess).toBe('happy');
    expect(DEFAULT_ACTION_CONFIG.testFailure).toBe('sad');
  });

  it('损坏配置去重、剔除未知动作并补齐缺项；非法模式与绑定回退默认', () => {
    const normalized = normalizeActionConfig({
      doubleClickMode: 'surprise',
      doubleClickOrder: ['bow', 'bow', 'not-an-action', 'spin'],
      testSuccess: 'not-an-action',
      testFailure: 'spin',
    });
    expect(normalized.doubleClickMode).toBe('sequence');
    expect(normalized.doubleClickOrder.slice(0, 2)).toEqual(['bow', 'spin']);
    expect(normalized.doubleClickOrder).toHaveLength(10);
    expect(new Set(normalized.doubleClickOrder).size).toBe(10);
    expect(normalized.testSuccess).toBe('happy');
    expect(normalized.testFailure).toBe('spin');
  });

  it('moveAction 原位不可变排序；越界与未知动作保持原顺序', () => {
    const order = [...DEFAULT_ACTION_CONFIG.doubleClickOrder];
    expect(moveAction(order, 'backflip', -1)).toEqual([
      'backflip', 'spin', ...order.slice(2),
    ]);
    expect(order).toEqual(DEFAULT_ACTION_CONFIG.doubleClickOrder);
    expect(moveAction(order, 'spin', -1)).toEqual(order);
    expect(moveAction(order, 'bubble', 1)).toEqual(order);
    expect(moveAction(order, 'unknown' as never, 1)).toEqual(order);
  });

  it('拖拽排序可插到目标前或移到末尾,不丢失动作且不修改原数组', () => {
    const order = ['spin', 'backflip', 'happy', 'sad'] as const;
    expect(moveActionBefore(order, 'spin', 'happy')).toEqual(['backflip', 'spin', 'happy', 'sad']);
    expect(moveActionBefore(order, 'happy', null)).toEqual(['spin', 'backflip', 'sad', 'happy']);
    expect(moveActionBefore(order, 'spin', 'spin')).toEqual(order);
    expect(order).toEqual(['spin', 'backflip', 'happy', 'sad']);
  });
});

describe('REQ-018 双击动作轮换', () => {
  it('顺序模式从首项开始，逐项前进并在末尾循环', () => {
    expect(nextDoubleClickAction(DEFAULT_ACTION_CONFIG, null)).toBe('spin');
    expect(nextDoubleClickAction(DEFAULT_ACTION_CONFIG, 'spin')).toBe('backflip');
    expect(nextDoubleClickAction(DEFAULT_ACTION_CONFIG, 'bubble')).toBe('spin');
    expect(nextDoubleClickAction(DEFAULT_ACTION_CONFIG, 'unknown' as never)).toBe('spin');
  });

  it('随机模式排除上一次动作，随机源两端都有确定结果', () => {
    const random = { ...DEFAULT_ACTION_CONFIG, doubleClickMode: 'random' as const };
    const first = nextDoubleClickAction(random, 'spin', () => 0);
    const last = nextDoubleClickAction(random, 'spin', () => 0.999999);
    expect(first).toBe('backflip');
    expect(last).toBe('bubble');
    expect(first).not.toBe('spin');
    expect(last).not.toBe('spin');
  });

  it('单项动作库没有替代项时仍返回该项，不死循环；异常随机值安全钳制', () => {
    const one = { ...DEFAULT_ACTION_CONFIG, doubleClickOrder: ['spin' as const] };
    expect(nextDoubleClickAction(one, 'spin', () => 0.5)).toBe('spin');
    expect(nextDoubleClickAction(DEFAULT_ACTION_CONFIG, null, () => Number.NaN)).toBe('spin');
  });
});

describe('转圈吐槽冷却', () => {
  it('首次可说,冷却期内连点静默,满 60 秒再说', () => {
    expect(shouldShowSpinLine(null, 1_000, 60_000)).toBe(true);
    expect(shouldShowSpinLine(1_000, 60_999, 60_000)).toBe(false);
    expect(shouldShowSpinLine(1_000, 61_000, 60_000)).toBe(true);
  });
});
