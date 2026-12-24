/**
 * IndependentBrain:OpenAI 兼容端点调用;失败/超时/空回复一律抛(由 withFallback 降级)
 * @author ZHANGYU1507
 * @date 2026-09-19
 */
import { describe, it, expect } from 'vitest';
import { newPet } from '../src/types';
import { SpeechContext, withFallback } from '../src/brain';
import { TemplateBrain } from '../src/template-brain';
import { IndependentBrain } from '../src/independent-brain';

const T0 = Date.UTC(2026, 8, 19, 9, 0, 0);
const ctx: SpeechContext = { state: newPet('x', T0), trigger: { kind: 'chat', text: '你好' }, now: T0 };
const OPTS = { baseURL: 'https://api.example.com/v1/', model: 'm', apiKey: 'k' };

function fakeFetch(status: number, body: unknown): typeof fetch {
  return (() =>
    Promise.resolve(new Response(JSON.stringify(body), { status }))) as unknown as typeof fetch;
}

describe('IndependentBrain.react', () => {
  it('成功:取 choices[0].message.content;baseURL 尾斜杠去重;带 Bearer', async () => {
    let seen: RequestInit | undefined;
    let seenUrl = '';
    const f = ((url: string, init: RequestInit) => {
      seenUrl = url; seen = init;
      return Promise.resolve(new Response(
        JSON.stringify({ choices: [{ message: { content: ' 嗷呜! ' } }] }), { status: 200 }));
    }) as unknown as typeof fetch;
    const brain = new IndependentBrain(OPTS, f);
    await expect(brain.react(ctx)).resolves.toBe('嗷呜!');
    expect(seenUrl).toBe('https://api.example.com/v1/chat/completions');
    expect((seen!.headers as Record<string, string>).authorization).toBe('Bearer k');
    // system prompt 是 core 唯一人格(借壳/独立共用)
    expect(JSON.parse(seen!.body as string).messages[0].content).toContain('团子');
  });
  it('http 非 200 / 空回复 → 抛错', async () => {
    await expect(new IndependentBrain(OPTS, fakeFetch(500, {})).react(ctx)).rejects.toThrow();
    await expect(
      new IndependentBrain(OPTS, fakeFetch(200, { choices: [{ message: { content: '  ' } }] })).react(ctx),
    ).rejects.toThrow();
  });
  it('带聊天记忆:history 按序拼成 user/assistant 对,当前句殿后;system 不重复灌历史', async () => {
    let seen: RequestInit | undefined;
    const f = ((url: string, init: RequestInit) => {
      seen = init;
      return Promise.resolve(new Response(
        JSON.stringify({ choices: [{ message: { content: '记得呀' } }] }), { status: 200 }));
    }) as unknown as typeof fetch;
    const withHistory: SpeechContext = {
      ...ctx,
      history: [
        { role: 'user', text: '我在减肥', ts: T0 - 2_000 },
        { role: 'pet', text: '加油嗷!', ts: T0 - 1_000 },
      ],
    };
    await new IndependentBrain(OPTS, f).react(withHistory);
    const messages = JSON.parse(seen!.body as string)
      .messages as { role: string; content: string }[];
    expect(messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(messages[1]!.content).toBe('我在减肥');
    expect(messages[2]!.content).toBe('加油嗷!');
    expect(messages[3]!.content).toBe('你好'); // ctx 的当前句
    expect(messages[0]!.content).not.toContain('我在减肥'); // 历史不重复进 system
  });
  it('withFallback 串接:LLM 挂了落到 TemplateBrain,不抛', async () => {
    const brain = withFallback(
      new IndependentBrain(OPTS, fakeFetch(500, {})),
      new TemplateBrain(() => 0),
    );
    await expect(brain.react(ctx)).resolves.toBeTruthy();
  });
});
