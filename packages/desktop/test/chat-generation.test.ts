/**
 * REQ-017 聊天操作代际测试：清空/恢复使在途旧回答失效，新代际回答不受影响。
 * @author Claude
 * @date 2026-11-18
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ChatOperationGeneration } from '../src/chat-generation';

describe('REQ-017 聊天回答代际', () => {
  it('清空前 pending 的旧回答不得交付，清空后的新回答仍可交付', async () => {
    const generation = new ChatOperationGeneration();
    const oldTicket = generation.capture();
    const delivered: string[] = [];
    let resolveOld!: (reply: string) => void;
    const oldReply = new Promise<string>((resolve) => { resolveOld = resolve; });

    const pendingDelivery = oldReply.then((reply) => generation.deliver(oldTicket, () => {
      // 主窗交付闭包内会更新 chatHistory、append chat-log 并 emit 记录窗；旧代际不得进入这里。
      delivered.push(reply);
    }));
    generation.invalidate();
    const newTicket = generation.capture();
    resolveOld('清空前的迟到回答');
    await pendingDelivery;

    expect(delivered).toEqual([]);
    expect(generation.deliver(newTicket, () => delivered.push('清空后的新回答'))).toBe(true);
    expect(delivered).toEqual(['清空后的新回答']);
  });

  it('F2 与 shell 等所有直接回答都经统一代际副作用边界，不允许无票据调用', () => {
    const source = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');

    expect(source).toContain('function commitChatSideEffects(');
    expect(source).toContain('answerDirectly(text, askedAt, sessionCountLine(n ?? 0), generation);');
    for (const name of ['answerDirectly', 'logChatPair', 'handleShell', 'runShellCommand']) {
      const calls = source.match(new RegExp(`${name}\\([^;]*\\)`, 'g')) ?? [];
      expect(calls.length, name).toBeGreaterThan(0);
      for (const call of calls) expect(call, call).toContain('generation');
    }
  });

  it('主窗手动聊天与 agent 两轮共用代际票据，清空聊天和恢复都会作废旧回答', () => {
    const source = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    const controller = readFileSync(new URL('../src/local-data-controller.ts', import.meta.url), 'utf8');

    expect(source).toContain('const generation = chatAnswerGeneration.capture();');
    expect(source).toContain('void handleAgentRun(cmd, text, askedAt, generation);');
    expect(source).toContain('await runAgentRound2(result, text, askedAt, generation);');
    expect(source.match(/deliverChatAnswer\(text, askedAt, reply, generation\)/g)).toHaveLength(2);
    expect(controller).toContain("payload.action === 'clear-chat' || payload.action === 'rehatch'");
    expect(controller.match(/invalidatePendingChatAnswers\(\);/g)?.length).toBeGreaterThanOrEqual(2);

    const restoreBody = controller.slice(controller.indexOf('async function handleBackupRestoreRequest'));
    expect(restoreBody.indexOf('invalidatePendingChatAnswers();'))
      .toBeLessThan(restoreBody.indexOf('waitForDrain();'));
    const dataBody = controller.slice(controller.indexOf('async function handleDataManagementRequest'));
    expect(dataBody.indexOf('invalidatePendingChatAnswers();'))
      .toBeLessThan(dataBody.indexOf('waitForDrain();'));
  });
});
