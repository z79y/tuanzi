/**
 * 气泡配色、停留时长与气泡代际规则(纯函数)
 * @author ZHANGYU1507
 * @date 2026-09-20
 */
import { describe, it, expect } from 'vitest';
import { REACTION_THEME } from '../src/bubble';
import * as bubble from '../src/bubble';

describe('nextBubbleTs(气泡代际)', () => {
  it('同一毫秒连续气泡也单调递增,后一条绝不等于前一条', () => {
    const next = (bubble as { nextBubbleTs?: (now: number, previous: number) => number }).nextBubbleTs;
    expect(next).toBeTypeOf('function');
    const first = next!(100, 0);
    const second = next!(100, first);
    expect(first).toBe(100);
    expect(second).toBe(101);
  });
});

describe('REACTION_THEME(软糖云朵 pastel 三件套)', () => {
  it('happy/eat/revive/greet/sad 五种反应都有 bg/border/text 三件套', () => {
    for (const r of ['happy', 'eat', 'revive', 'greet', 'sad'] as const) {
      const theme = REACTION_THEME[r];
      expect(theme, r).toBeDefined();
      for (const key of ['bg', 'border', 'text'] as const) {
        expect(theme![key], `${r}.${key}`).toMatch(/^#[0-9a-f]{6}$/i);
      }
    }
  });
  it('兜底主题 = happy 组(onStatus 等无 reaction 场景)', () => {
    expect(REACTION_THEME.happy).toEqual({ bg: '#FDBCB4', border: '#E88F83', text: '#4A2C2A' });
  });
});

describe('resolveBubbleHoldMs(气泡停留时长)', () => {
  it('普通回答默认停留 5 秒', () => {
    const resolve = (bubble as { resolveBubbleHoldMs?: (overrideMs?: number) => number }).resolveBubbleHoldMs;
    expect(resolve).toBeTypeOf('function');
    expect(resolve!()).toBe(5_000);
  });

  it('显式 holdMs 覆盖默认值(确认气泡 60 秒不被吞)', () => {
    const resolve = (bubble as { resolveBubbleHoldMs?: (overrideMs?: number) => number }).resolveBubbleHoldMs;
    expect(resolve).toBeTypeOf('function');
    expect(resolve!(60_000)).toBe(60_000);
  });
});
