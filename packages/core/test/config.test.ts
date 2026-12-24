/**
 * config.json schema:宽容解析,坏配置回落默认(宠物永远不能挡住用户干活)
 * @author ZHANGYU1507
 * @date 2026-09-19
 */
import { describe, it, expect } from 'vitest';
import { parseConfig, DEFAULT_TUANZI_CONFIG } from '../src/config';

describe('parseConfig', () => {
  it('空/坏输入 → 默认配置(auto 大脑,blob 皮肤)', () => {
    expect(parseConfig(null)).toEqual(DEFAULT_TUANZI_CONFIG);
    expect(parseConfig(' garbage')).toEqual(DEFAULT_TUANZI_CONFIG);
    expect(parseConfig({})).toEqual(DEFAULT_TUANZI_CONFIG);
    expect(DEFAULT_TUANZI_CONFIG.brain).toBe('auto'); // REQ-004:缺省自动嗅探
  });
  it('合法 independent 配置透传;llm 缺字段回退 null', () => {
    const c = parseConfig({
      brain: 'independent',
      llm: { baseURL: 'http://localhost:11434/v1', model: 'qwen3', apiKeyRef: 'env:TUANZI_LLM_API_KEY' },
      skin: 'blob',
    });
    expect(c.brain).toBe('independent');
    expect(c.llm?.model).toBe('qwen3');
    expect(parseConfig({ brain: 'independent', llm: { baseURL: 1 } }).llm).toBeNull();
  });
  it('REQ-004:四种合法 brain 透传(auto/claude-code/independent/template)', () => {
    for (const b of ['auto', 'claude-code', 'independent', 'template'] as const) {
      expect(parseConfig({ brain: b }).brain).toBe(b);
    }
  });
  it('未知 brain 值/缺省 → auto(REQ-004 新缺省;旧配置显式三态不受影响)', () => {
    expect(parseConfig({ brain: 'hal9000' }).brain).toBe('auto');
    expect(parseConfig({}).brain).toBe('auto');
    expect(parseConfig({ brain: 42 }).brain).toBe('auto');
  });
  it('repoPath:非空 string 透传;缺省/空串/非 string → undefined', () => {
    expect(parseConfig({ repoPath: '/Users/x/tuanzi' }).repoPath).toBe('/Users/x/tuanzi');
    expect(parseConfig({}).repoPath).toBeUndefined();
    expect(parseConfig({ repoPath: '' }).repoPath).toBeUndefined();
    expect(parseConfig({ repoPath: 42 }).repoPath).toBeUndefined();
  });
  it('F1 boredomEnabled:缺省/坏值默认开启;显式 false 才关闭', () => {
    expect(parseConfig({}).boredomEnabled).toBe(true);
    expect(parseConfig({ boredomEnabled: 'no' }).boredomEnabled).toBe(true);
    expect(parseConfig({ boredomEnabled: true }).boredomEnabled).toBe(true);
    expect(parseConfig({ boredomEnabled: false }).boredomEnabled).toBe(false);
  });
  it('autoExitEnabled:缺省/坏值默认开启;显式 false 才关闭', () => {
    expect(parseConfig({}).autoExitEnabled).toBe(true);
    expect(parseConfig({ autoExitEnabled: 'no' }).autoExitEnabled).toBe(true);
    expect(parseConfig({ autoExitEnabled: true }).autoExitEnabled).toBe(true);
    expect(parseConfig({ autoExitEnabled: false }).autoExitEnabled).toBe(false);
  });
  it('REQ-016:vacationMode 缺省/坏值安全关闭,显式布尔值保留', () => {
    expect(parseConfig({}).vacationMode).toBe(false);
    expect(parseConfig({ vacationMode: 'yes' }).vacationMode).toBe(false);
    expect(parseConfig({ vacationMode: true }).vacationMode).toBe(true);
    expect(parseConfig({ vacationMode: false }).vacationMode).toBe(false);
  });
  it('REQ-018:旧配置补默认动作库；合法排序与成功/失败绑定透传，坏值归一化', () => {
    expect(parseConfig({}).actions.doubleClickOrder).toHaveLength(10);
    const c = parseConfig({
      actions: {
        doubleClickMode: 'random',
        doubleClickOrder: ['bubble', 'spin', 'spin', 'bad-action'],
        testSuccess: 'dance',
        testFailure: 'sneeze',
      },
    });
    expect(c.actions.doubleClickMode).toBe('random');
    expect(c.actions.doubleClickOrder.slice(0, 2)).toEqual(['bubble', 'spin']);
    expect(c.actions.doubleClickOrder).toHaveLength(10);
    expect(c.actions.testSuccess).toBe('dance');
    expect(c.actions.testFailure).toBe('sneeze');
  });
});
