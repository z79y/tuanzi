/**
 * TemplateBrain:离线兜底大脑——按状态分档从文案库抽台词,pick 注入确定性
 * @author ZHANGYU1507
 * @date 2026-09-19
 */
import { describe, it, expect } from 'vitest';
import { newPet, REACTIONS, PetState } from '../src/types';
import { SpeechContext } from '../src/brain';
import { REACTION_LINES, GREETING_LINES, CHAT_LINES } from '../src/lines';
import { TemplateBrain } from '../src/template-brain';

const T0 = Date.UTC(2026, 8, 19, 9, 0, 0);
const ctx = (state: PetState, trigger: SpeechContext['trigger']): SpeechContext =>
  ({ state, trigger, now: T0 });

describe('react(按 trigger 与分档选台词)', () => {
  const tired: PetState = { ...newPet('x', T0), satiety: 10, mood: 10, health: 10 };

  it('reaction:状态好/差抽到对应档位的台词', async () => {
    const brain = new TemplateBrain(() => 0); // 恒取第一条
    await expect(
      brain.react(ctx(newPet('x', T0), { kind: 'reaction', reaction: 'eat' })),
    ).resolves.toBe(REACTION_LINES.eat.great[0]);
    await expect(
      brain.react(ctx(tired, { kind: 'reaction', reaction: 'eat' })),
    ).resolves.toBe(REACTION_LINES.eat.bad[0]);
  });

  it('greeting / chat 走各自文案库', async () => {
    const brain = new TemplateBrain(() => 0);
    await expect(brain.react(ctx(tired, { kind: 'greeting' }))).resolves.toBe(GREETING_LINES.bad[0]);
    await expect(
      brain.react(ctx(tired, { kind: 'chat', text: '你好' })),
    ).resolves.toBe(CHAT_LINES.bad[0]);
  });

  it('pick 越界安全:0.999 取到最后一条', async () => {
    const brain = new TemplateBrain(() => 0.999);
    const pool = GREETING_LINES.great;
    await expect(
      brain.react(ctx(newPet('x', T0), { kind: 'greeting' })),
    ).resolves.toBe(pool[pool.length - 1]);
  });
});

describe('文案库全量自检(防漏写)', () => {
  it('每个 reaction × 每档至少一条非空台词', () => {
    for (const r of REACTIONS) {
      for (const tier of ['great', 'ok', 'bad'] as const) {
        expect(REACTION_LINES[r][tier].length, `${r}/${tier}`).toBeGreaterThan(0);
        for (const line of REACTION_LINES[r][tier]) expect(line.trim().length).toBeGreaterThan(0);
      }
    }
  });
});
