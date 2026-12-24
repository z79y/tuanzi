/**
 * Agent / 手动 Shell 安全策略测试：Agent 只读白名单直跑，其余命令按风险确认。
 * @author Claude
 * @date 2026-11-26
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decideShellCommand } from '../src/shell-command-policy';

describe('Shell 命令安全策略', () => {
  it('Agent 的公开天气与明确只读查询不受 shellTrust 影响，直接执行', () => {
    expect(decideShellCommand({
      origin: 'agent', command: "curl -s 'https://wttr.in/Beijing?lang=zh&1'",
      shellTrust: false, blacklisted: false,
    })).toBe('run');
    expect(decideShellCommand({
      origin: 'agent', command: 'adb devices', shellTrust: true, blacklisted: false,
    })).toBe('run');
  });

  it('Agent 的敏感、写入或无法证明只读的命令仍需人工确认', () => {
    expect(decideShellCommand({
      origin: 'agent', command: 'cat ~/.ssh/id_rsa', shellTrust: false, blacklisted: false,
    })).toBe('confirm');
    expect(decideShellCommand({
      origin: 'agent', command: 'curl -o /tmp/weather https://wttr.in/Beijing',
      shellTrust: true, blacklisted: false,
    })).toBe('confirm');
  });

  it('手动 Shell 保留 shellTrust 原语义', () => {
    expect(decideShellCommand({
      origin: 'manual', command: 'date', shellTrust: false, blacklisted: false,
    })).toBe('confirm');
    expect(decideShellCommand({
      origin: 'manual', command: 'date', shellTrust: true, blacklisted: false,
    })).toBe('run');
  });

  it('任何来源的黑名单命令都直接拒绝', () => {
    expect(decideShellCommand({
      origin: 'agent', command: 'sudo whoami', shellTrust: true, blacklisted: true,
    })).toBe('deny');
    expect(decideShellCommand({
      origin: 'manual', command: 'sudo whoami', shellTrust: true, blacklisted: true,
    })).toBe('deny');
  });

  it('只读直跑与人工批准共用执行和第二轮，未放行命令不能直接执行', () => {
    const source = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    const agentGate = source.slice(
      source.indexOf('async function handleAgentRun'),
      source.indexOf('async function runAgentTool'),
    );
    const approval = source.slice(
      source.indexOf('function approvePendingShell'),
      source.indexOf('function askConfirmBubble'),
    );

    expect(agentGate).toContain("origin: 'agent'");
    expect(agentGate).toContain('command: cmd');
    expect(agentGate).toContain('shellTrust: config.shellTrust');
    expect(agentGate).toContain("decision === 'confirm'");
    expect(agentGate).toContain("decision === 'run'");
    expect(agentGate).toContain('await runAgentTool(cmd, text, askedAt, generation);');
    expect(approval).toContain('if (p.agent) void runAgentTool(p.command, p.agent.text, p.agent.askedAt, p.generation);');
    expect(approval).toContain('chatAnswerGeneration.isCurrent(p.generation)');
  });

  it('手动入口也使用同一策略，runAgentTool 与第二轮继续校验代际', () => {
    const source = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    const manualGate = source.slice(
      source.indexOf('async function handleShell'),
      source.indexOf('async function runShellCommand'),
    );
    const agentTool = source.slice(
      source.indexOf('async function runAgentTool'),
      source.indexOf('async function runAgentRound2'),
    );
    const round2 = source.slice(
      source.indexOf('async function runAgentRound2'),
      source.indexOf('function handleChatSubmit'),
    );

    expect(manualGate).toContain("origin: 'manual'");
    expect(manualGate).toContain('command: cmd');
    expect(manualGate).toContain('shellTrust: config.shellTrust');
    expect(agentTool).toContain('chatAnswerGeneration.isCurrent(generation)');
    expect(round2).toContain('chatAnswerGeneration.isCurrent(generation)');
  });
});
