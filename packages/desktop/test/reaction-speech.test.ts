/**
 * reaction 话柄分发 + 说话仲裁单测(REQ-001 定稿矩阵):
 * R7 chat 禁言;R0 编码事件白名单(sad/levelup/evolve/greet),成功欢呼删除;
 * R1 greet 仅每日首个会话;R2 聊天/思考期自动台词降级 log-only;R3 一事件一句(优先级);
 * R4 预算只约束 greet;R5 喂满 100 喊饱覆盖进食台词且不调大脑。
 * @author ZHANGYU1507
 * @date 2026-09-30
 */
import { describe, it, expect } from 'vitest';
import {
  newPet, PetBrain, PetEvent, Reaction, SpeechContext, SATIETY_FULL_LINE,
} from '@tuanzi/core';
import { dispatchReactions, speechVerdict, SpeechGate } from '../src/reaction-speech';

const T0 = Date.UTC(2026, 8, 30, 9, 0, 0);

/** 默认闸门:全放行(聊天闲 / 今日首会话 / 预算足) */
const OPEN: SpeechGate = { chatBusy: false, shy: false, firstToday: true, budgetOk: true };

/** 计数 mock brain:记录调用次数与 reaction 触发器,固定回「嗷呜!」 */
function mockBrain(): { brain: PetBrain; calls: number; triggers: Reaction[] } {
  const m = {
    calls: 0,
    triggers: [] as Reaction[],
    brain: {
      id: 'template' as const,
      react: (ctx: SpeechContext) => {
        m.calls += 1;
        if (ctx.trigger.kind === 'reaction') m.triggers.push(ctx.trigger.reaction);
        return Promise.resolve('嗷呜!');
      },
    } satisfies PetBrain,
  };
  return m;
}

/** 让 dispatchReactions 的 Promise 链跑完(2-3 个微任务,给一个宏任务足够) */
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function run(
  event: PetEvent,
  reactions: Reaction[],
  opts: { gate?: SpeechGate; satiety?: number; brain?: PetBrain; fixedLines?: Partial<Record<Reaction, string>> } = {},
) {
  const m = mockBrain();
  const played: Reaction[] = [];
  const shown: string[] = [];
  const logged: string[] = [];
  const errors: unknown[] = [];
  dispatchReactions(event, reactions, {
    brain: opts.brain ?? m.brain,
    state: { ...newPet('x', T0), satiety: opts.satiety ?? 50 },
    now: T0,
    gate: opts.gate ?? OPEN,
    play: (r) => played.push(r),
    show: (t) => shown.push(t),
    logOnly: (t) => logged.push(t),
    fixedLines: opts.fixedLines,
    onError: (e) => errors.push(e),
  });
  return { m, played, shown, logged, errors };
}

describe('speechVerdict 说话仲裁', () => {
  const v = (event: PetEvent, reaction: Reaction, gate: SpeechGate = OPEN) =>
    speechVerdict(event, reaction, gate);

  it('R7:chat 事件永远禁言(话柄唯一归直调回话)', () => {
    expect(v({ type: 'chat', text: '嗨' }, 'happy')).toBe('mute');
  });

  it('R0:编码事件成功欢呼删除;告警 sad / 里程碑 levelup·evolve / greet 保留', () => {
    expect(v({ type: 'code_written', lines: 30 }, 'happy')).toBe('mute');
    expect(v({ type: 'session_end', durationMin: 200 }, 'happy')).toBe('mute');
    expect(v({ type: 'command_result', ok: true, kind: 'build_test' }, 'happy')).toBe('mute');
    expect(v({ type: 'command_result', ok: false }, 'sad')).toBe('speak');
    expect(v({ type: 'turn_end' }, 'levelup')).toBe('speak');
    expect(v({ type: 'turn_end' }, 'evolve')).toBe('speak');
    expect(v({ type: 'session_start' }, 'greet')).toBe('speak');
  });

  it('用户主动动作(feed/pet_click/revive)不吃聊天免打扰与预算;害羞期另有限制', () => {
    const busy: SpeechGate = { chatBusy: true, shy: false, firstToday: true, budgetOk: false };
    expect(v({ type: 'feed' }, 'eat', busy)).toBe('speak');
    expect(v({ type: 'pet_click' }, 'happy', busy)).toBe('speak');
    expect(v({ type: 'revive' }, 'revive', busy)).toBe('speak');
  });

  it('双击附带的静音抚摸保留动画,但不调大脑、不上气泡也不写台词记录', async () => {
    const gate = { ...OPEN, muteSpeech: true };
    expect(speechVerdict({ type: 'pet_click' }, 'happy', gate)).toBe('mute');
    const result = run({ type: 'pet_click' }, ['happy'], { gate });
    await flush();
    expect(result.played).toEqual(['happy']);
    expect(result.m.calls).toBe(0);
    expect(result.shown).toEqual([]);
    expect(result.logged).toEqual([]);
  });

  it('R1:greet 日闸——非今日首会话哑掉', () => {
    expect(v({ type: 'session_start' }, 'greet', { ...OPEN, firstToday: false })).toBe('mute');
  });

  it('R2:chatBusy 时自动台词 log-only(告警也不上气泡,但留记录)', () => {
    const busy: SpeechGate = { ...OPEN, chatBusy: true };
    expect(v({ type: 'command_result', ok: false }, 'sad', busy)).toBe('log-only');
    expect(v({ type: 'turn_end' }, 'levelup', busy)).toBe('log-only');
    expect(v({ type: 'session_start' }, 'greet', busy)).toBe('log-only');
  });

  it('害羞时原本要开口的台词全部 log-only,原本 mute 的事件仍 mute', () => {
    const shy: SpeechGate = { ...OPEN, shy: true };
    expect(v({ type: 'feed' }, 'eat', shy)).toBe('log-only');
    expect(v({ type: 'pet_click' }, 'happy', shy)).toBe('log-only');
    expect(v({ type: 'command_result', ok: false }, 'sad', shy)).toBe('log-only');
    expect(v({ type: 'turn_end' }, 'levelup', shy)).toBe('log-only');
    expect(v({ type: 'code_written', lines: 30 }, 'happy', shy)).toBe('mute');
  });

  it('R4:预算只约束 greet;告警 sad 与里程碑 levelup 豁免', () => {
    const poor: SpeechGate = { ...OPEN, budgetOk: false };
    expect(v({ type: 'session_start' }, 'greet', poor)).toBe('log-only');
    expect(v({ type: 'command_result', ok: false }, 'sad', poor)).toBe('speak');
    expect(v({ type: 'turn_end' }, 'levelup', poor)).toBe('speak');
  });
});

describe('dispatchReactions', () => {
  it('动画照播所有 reaction(说话仲裁不影响演)', async () => {
    const { played } = run({ type: 'code_written', lines: 50 }, ['happy', 'levelup', 'evolve']);
    await flush();
    expect(played).toEqual(['happy', 'levelup', 'evolve']);
  });

  it('R3 一事件一句:多候选取优先级最高者(levelup 压过 greet),brain 只调一次', async () => {
    const { m, shown } = run({ type: 'session_start' }, ['greet', 'levelup']);
    await flush();
    expect(m.calls).toBe(1);
    expect(m.triggers).toEqual(['levelup']);
    expect(shown).toEqual(['嗷呜!']);
  });

  it('R0+R3:code_written [happy, evolve] → 只 evolve(happy 已被白名单删)', async () => {
    const { m, shown } = run({ type: 'code_written', lines: 50 }, ['happy', 'evolve']);
    await flush();
    expect(m.triggers).toEqual(['evolve']);
    expect(shown).toEqual(['嗷呜!']);
  });

  it('全 mute 事件(写代码成功):brain 零调用、零气泡、零记录', async () => {
    const { m, shown, logged, played } = run({ type: 'code_written', lines: 50 }, ['happy']);
    await flush();
    expect(played).toEqual(['happy']); // 动画还在
    expect(m.calls).toBe(0);
    expect(shown).toEqual([]);
    expect(logged).toEqual([]);
  });

  it('R2 log-only:文本进记录回调、不上气泡(brain 仍调一次——记录窗要词)', async () => {
    const { m, shown, logged } = run(
      { type: 'command_result', ok: false },
      ['sad'],
      { gate: { ...OPEN, chatBusy: true } },
    );
    await flush();
    expect(m.calls).toBe(1);
    expect(shown).toEqual([]);
    expect(logged).toEqual(['嗷呜!']);
  });

  it('害羞禁言:动画照播,台词只进记录且迟到的异步结果也不补气泡', async () => {
    const { m, played, shown, logged } = run(
      { type: 'command_result', ok: false },
      ['sad'],
      { gate: { ...OPEN, shy: true } },
    );
    await flush();
    expect(played).toEqual(['sad']);
    expect(m.calls).toBe(1);
    expect(shown).toEqual([]);
    expect(logged).toEqual(['嗷呜!']);
  });

  it('R5:喂食喂到 100 → 喊饱覆盖进食台词,且不调大脑', async () => {
    const { m, shown } = run({ type: 'feed' }, ['eat'], { satiety: 100 });
    await flush();
    expect(m.calls).toBe(0);
    expect(shown).toEqual([SATIETY_FULL_LINE]);
  });

  it('R7:chat 事件动画照播,brain 零调用零气泡零记录', async () => {
    const { m, played, shown, logged } = run({ type: 'chat', text: '你好' }, ['happy']);
    await flush();
    expect(played).toEqual(['happy']);
    expect(m.calls).toBe(0);
    expect(shown).toEqual([]);
    expect(logged).toEqual([]);
  });

  it('REQ-015:同行奖励与升级/进化同事件最多一句，固定纪念文案不再调用大脑', async () => {
    const { m, played, shown } = run(
      { type: 'turn_end' },
      ['levelup', 'evolve', 'commemorate'],
      { fixedLines: { commemorate: '解锁「同行光环」！继续并肩前行。' } },
    );
    await flush();

    expect(played).toEqual(['levelup', 'evolve', 'commemorate']);
    expect(shown).toEqual(['解锁「同行光环」！继续并肩前行。']);
    expect(m.calls).toBe(0);
  });

  it('REQ-015:免打扰时纪念播报只进记录窗；里程碑不受 greet 预算影响', async () => {
    const busy = run(
      { type: 'command_result', ok: true, kind: 'build_test' },
      ['commemorate'],
      { gate: { ...OPEN, chatBusy: true, budgetOk: false }, fixedLines: { commemorate: '绿测印记' } },
    );
    await flush();
    expect(busy.shown).toEqual([]);
    expect(busy.logged).toEqual(['绿测印记']);

    const open = run(
      { type: 'command_result', ok: true, kind: 'build_test' },
      ['commemorate'],
      { gate: { ...OPEN, budgetOk: false }, fixedLines: { commemorate: '绿测印记' } },
    );
    await flush();
    expect(open.shown).toEqual(['绿测印记']);
  });

  it('brain 同步 throw / reject 都只走 onError,不向外抛(保底线)', async () => {
    const throwing: PetBrain = {
      id: 'template',
      react: () => { throw new Error('sync boom'); },
    };
    const { errors } = run({ type: 'feed' }, ['eat'], { brain: throwing, satiety: 50 });
    await flush();
    expect(errors).toHaveLength(1);
  });
});
