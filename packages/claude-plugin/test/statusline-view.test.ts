/**
 * 终端状态行 token 段格式化测试
 * @author ZHANGYU1507
 * @date 2026-11-09
 */
import { describe, expect, it } from 'vitest';
import { formatCompactTokens, renderStatusLine } from '../src/statusline-view';

describe('formatCompactTokens', () => {
  it('千以内原样、千/百万保留一位小数并去掉多余的 .0', () => {
    expect(formatCompactTokens(999)).toBe('999');
    expect(formatCompactTokens(1000)).toBe('1K');
    expect(formatCompactTokens(12_345)).toBe('12.3K');
    expect(formatCompactTokens(1_000_000)).toBe('1M');
    expect(formatCompactTokens(1_234_567)).toBe('1.2M');
  });
});

describe('renderStatusLine', () => {
  it('用独立标识区分桌面活跃与沉睡，保留原来的心情表情', () => {
    expect(renderStatusLine('(>_<)～ 团子', {}, true)).toBe('✨ 活跃 · (>_<)～ 团子');
    expect(renderStatusLine('(>_<)～ 团子', {}, false)).toBe('💤 沉睡 · (>_<)～ 团子');
    expect(renderStatusLine('', {}, false)).toBe('💤 沉睡');
    expect(renderStatusLine('团子', {}, true, '⏰ 15:00 喝水'))
      .toBe('✨ 活跃 · 团子 · ⏰ 15:00 喝水');
  });

  it('在宠物状态后追加当前上下文 token / 窗口 / 百分比', () => {
    const out = renderStatusLine('(・-・)～ 团子 Lv.18 ♥♥ 🍙46\n', {
      context_window: {
        total_input_tokens: 12_345,
        context_window_size: 1_000_000,
        used_percentage: 1.2,
      },
    });
    expect(out).toBe('(・-・)～ 团子 Lv.18 ♥♥ 🍙46 · \u001b[38;2;0;255;0m🧮 12.3K/1M 1.2%\u001b[0m');
  });

  it('按上下文占比只切换 token 段颜色：绿色正常、黄色警告、红色建议清理', () => {
    const contextAt = (usedPercentage: number) => ({
      context_window: {
        total_input_tokens: 800,
        context_window_size: 1000,
        used_percentage: usedPercentage,
      },
    });

    expect(renderStatusLine('团子', contextAt(59.9)))
      .toBe('团子 · \u001b[38;2;0;255;0m🧮 800/1K 59.9%\u001b[0m');
    expect(renderStatusLine('团子', contextAt(60)))
      .toBe('团子 · \u001b[38;2;255;255;0m🧮 800/1K 60%\u001b[0m');
    expect(renderStatusLine('团子', contextAt(79.9)))
      .toBe('团子 · \u001b[38;2;255;255;0m🧮 800/1K 79.9%\u001b[0m');
    expect(renderStatusLine('团子', contextAt(80)))
      .toBe('团子 · \u001b[38;2;255;0;0m🧮 800/1K 80%\u001b[0m');
    expect(renderStatusLine('团子', contextAt(80))).not.toContain('/clear');
  });

  it('total_input_tokens 缺失时由 current_usage 三项输入合计，百分比缺省时推导', () => {
    const out = renderStatusLine('团子', {
      context_window: {
        current_usage: {
          input_tokens: 100,
          cache_creation_input_tokens: 20,
          cache_read_input_tokens: 30,
          output_tokens: 999,
        },
        context_window_size: 1000,
      },
    });
    expect(out).toBe('团子 · \u001b[38;2;0;255;0m🧮 150/1K 15%\u001b[0m');
  });

  it('没有 token 数据时原样返回，坏输入不拼接多余分隔符', () => {
    expect(renderStatusLine('团子\n', {})).toBe('团子');
    expect(renderStatusLine('团子', { context_window: { current_usage: null } })).toBe('团子');
    expect(renderStatusLine('', { context_window: null })).toBe('');
  });

  it('宠物状态文件缺失时也能只显示 token 段', () => {
    const out = renderStatusLine('', {
      context_window: { total_input_tokens: 0, context_window_size: 1000, used_percentage: 0 },
    });
    expect(out).toBe('\u001b[38;2;0;255;0m🧮 0/1K 0%\u001b[0m');
  });
});
