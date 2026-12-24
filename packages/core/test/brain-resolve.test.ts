/**
 * REQ-004 大脑自动嗅探解析(纯函数):auto 按优先级链落具体大脑,
 * 手动指定透传;每种结果都带「为什么」给设置窗展示(可视化不说谎)。
 * @author ZHANGYU1507
 * @date 2026-10-10
 */
import { describe, it, expect } from 'vitest';
import { resolveBrain } from '../src/brain-resolve';

const LLM = { baseURL: 'http://localhost:11434/v1', model: 'qwen3' };

describe('resolveBrain:手动指定(透传,不嗅探)', () => {
  it('claude-code / template 直接透传,依据=手动指定', () => {
    expect(resolveBrain('claude-code', null, {}).brain).toBe('claude-code');
    expect(resolveBrain('template', null, {}).brain).toBe('template');
    expect(resolveBrain('claude-code', null, {}).reason).toContain('手动');
  });
  it('independent + llm 齐 → independent;缺 llm → template 且明说缺什么', () => {
    expect(resolveBrain('independent', LLM, {}).brain).toBe('independent');
    const r = resolveBrain('independent', null, {});
    expect(r.brain).toBe('template');
    expect(r.reason).toContain('baseURL');
  });
  it('手动 claude-code 不查 probe(CLI 缺失也尊重手动,失败由 chat 明说)', () => {
    expect(resolveBrain('claude-code', null, { claude: null }).brain).toBe('claude-code');
  });
});

describe('resolveBrain:auto 嗅探链(claude > codex占位 > llm配置 > template)', () => {
  it('发现 claude CLI → claude-code,依据带版本号', () => {
    const r = resolveBrain('auto', null, { claude: { version: '2.1.228' } });
    expect(r.brain).toBe('claude-code');
    expect(r.reason).toContain('2.1.228');
  });
  it('claude 与 llm 配置同在 → claude 优先(用户裁决)', () => {
    const r = resolveBrain('auto', LLM, { claude: { version: '2.1.228' } });
    expect(r.brain).toBe('claude-code');
  });
  it('只发现 codex → 一期占位不实装,落到下一级(不假装能用)', () => {
    const r = resolveBrain('auto', null, { codex: { version: '0.147.0' } });
    expect(r.brain).toBe('template');
  });
  it('无 CLI + llm 配置齐 → independent(预留给 ollama/公司网关)', () => {
    const r = resolveBrain('auto', LLM, { claude: null, codex: null });
    expect(r.brain).toBe('independent');
    expect(r.reason).toContain('LLM');
  });
  it('啥都没有 → template,依据明说缺什么(设置窗教你补齐)', () => {
    const r = resolveBrain('auto', null, { claude: null, codex: null });
    expect(r.brain).toBe('template');
    expect(r.reason).toContain('claude');
  });
});
