/**
 * 气泡载荷解析(typing indicator 载荷契约):thinking 透传 / 坏形状归 null
 * @author ZHANGYU1507
 * @date 2026-09-21
 */
import { describe, it, expect } from 'vitest';
import { parsePayload, BubblePayload } from '../src/bubble-payload';
import * as bubblePayload from '../src/bubble-payload';

const theme = { bg: '#FDBCB4', border: '#E88F83', text: '#4A2C2A' };

describe('parsePayload', () => {
  it('合法载荷(回复/慢提示等普通气泡)原样解析', () => {
    const p = parsePayload(JSON.stringify({ text: '团子开小差了,再戳它一下?', theme, ts: 1 }));
    expect(p).toEqual({ text: '团子开小差了,再戳它一下?', theme, ts: 1 });
  });

  it('坏形状归 null(坏 JSON / 缺 ts / 缺 theme / theme 字段类型错)', () => {
    expect(parsePayload('不是json')).toBeNull();
    expect(parsePayload(JSON.stringify({ text: 'hi', theme }))).toBeNull();
    expect(parsePayload(JSON.stringify({ text: 'hi', ts: 1 }))).toBeNull();
    expect(parsePayload(JSON.stringify({ text: 'hi', theme: { bg: 1 }, ts: 1 }))).toBeNull();
  });

  // REQ-006:确认气泡按钮——actions 是可选增量,坏了只丢 actions 不丢气泡(用户还能打字确定)
  it('带合法 actions 的确认气泡:actions 原样解析', () => {
    const actions = [
      { id: 'confirm', label: '确定' },
      { id: 'cancel', label: '取消' },
    ];
    const p = parsePayload(JSON.stringify({ text: '要敲这个吗?', theme, ts: 1, actions }));
    expect(p).toEqual({ text: '要敲这个吗?', theme, ts: 1, actions });
  });

  it('无 actions 字段:actions 为 undefined(普通气泡向后兼容)', () => {
    const p = parsePayload(JSON.stringify({ text: 'hi', theme, ts: 1 }));
    expect(p?.actions).toBeUndefined();
  });

  it('actions 形状坏:只丢 actions 保留气泡(非数组 / 元素缺字段 / 空数组)', () => {
    expect(parsePayload(JSON.stringify({ text: 'hi', theme, ts: 1, actions: '确定' }))?.actions).toBeUndefined();
    expect(parsePayload(JSON.stringify({ text: 'hi', theme, ts: 1, actions: [{ id: 'confirm' }] }))?.actions).toBeUndefined();
    expect(parsePayload(JSON.stringify({ text: 'hi', theme, ts: 1, actions: [] }))?.actions).toBeUndefined();
  });

  it('buildPayload:长文与手动换行逐字保留,不被 40 字展示截断', () => {
    const build = (bubblePayload as {
      buildPayload?: (text: string, theme: BubblePayload['theme'], ts: number) => unknown;
    }).buildPayload;
    expect(build).toBeTypeOf('function');
    const longText = `第一行\n${'团子'.repeat(80)}\nhttps://example.com/${'x'.repeat(100)}`;
    expect(build!(longText, theme, 42)).toEqual({ text: longText, theme, ts: 42 });
  });
});
