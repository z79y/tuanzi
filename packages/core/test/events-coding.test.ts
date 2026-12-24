/**
 * 编码事件(session_start/code_written/command_result/turn_end/session_end)
 * 与 XP 接线、分钟级防刷、M1 state 兼容 — 契约测试
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { describe, it, expect } from 'vitest';
import { newPet, withDefaults, DEFAULT_CONFIG } from '../src/types';
import { applyEvent, shouldApplyPetEvent } from '../src/events';

const T0 = Date.UTC(2026, 8, 18, 9, 0, 0);
const MIN = 60_000;

describe('session_start', () => {
  it('每天首次:+5 XP 且 reactions=[greet]', () => {
    const r = applyEvent(newPet('x', T0), { type: 'session_start' }, T0);
    expect(r.state.xp).toBe(5);
    expect(r.state.lastSessionDay).toBe('2026-09-18');
    expect(r.reactions).toContain('greet');
  });

  it('同日第二次:不加 XP,但仍 greet(每次开会话都打招呼)', () => {
    const p = { ...newPet('x', T0), lastSessionDay: '2026-09-18' };
    const r = applyEvent(p, { type: 'session_start' }, T0 + 2 * MIN);
    expect(r.state.xp).toBe(0);
    expect(r.reactions).toContain('greet');
  });

  it('跨日:再次 +5', () => {
    const p = { ...newPet('x', T0), lastSessionDay: '2026-09-18' };
    const r = applyEvent(p, { type: 'session_start' }, Date.UTC(2026, 8, 19, 9, 0));
    expect(r.state.xp).toBe(5);
  });

  it('60s 去重豁免:1 分钟内重开会话仍 greet,但不重复发 XP', () => {
    const p = newPet('x', T0);
    const first = applyEvent(p, { type: 'session_start' }, T0);
    const second = applyEvent(first.state, { type: 'session_start' }, T0 + 30_000);
    expect(second.reactions).toContain('greet');
    expect(second.state.xp).toBe(5); // 日闸把关,不叠加
  });
});

describe('code_written(每 10 行 +1 XP,单次上限 +5;有效编码 +1 心情)', () => {
  it('42 行 → +4 XP,+1 心情,reactions=[happy]', () => {
    const r = applyEvent({ ...newPet('x', T0), mood: 50 }, { type: 'code_written', lines: 42 }, T0);
    expect(r.state.xp).toBe(4);
    expect(r.state.mood).toBe(51);
    expect(r.reactions).toContain('happy');
  });
  it('500 行 → 封顶 +5', () => {
    expect(applyEvent(newPet('x', T0), { type: 'code_written', lines: 500 }, T0).state.xp).toBe(5);
  });
  it('3 行 → 0 XP,不加心情且无 reaction', () => {
    const r = applyEvent({ ...newPet('x', T0), mood: 50 }, { type: 'code_written', lines: 3 }, T0);
    expect(r.state.xp).toBe(0);
    expect(r.state.mood).toBe(50);
    expect(r.reactions).toEqual([]);
  });
  it('健康低只冻结 XP,有效编码与跑绿测试仍恢复心情', () => {
    const sick = { ...newPet('x', T0), health: 40, mood: 50 };
    const coded = applyEvent(sick, { type: 'code_written', lines: 42 }, T0);
    expect(coded.state).toMatchObject({ xp: 0, mood: 51 });

    const tested = applyEvent(sick, { type: 'command_result', ok: true, kind: 'build_test' }, T0);
    expect(tested.state).toMatchObject({ xp: 0, mood: 53 });
  });
});

describe('command_result', () => {
  it('构建/测试类成功:+3 XP,+3 心情 [happy]', () => {
    const r = applyEvent(
      { ...newPet('x', T0), mood: 50 },
      { type: 'command_result', ok: true, kind: 'build_test' },
      T0,
    );
    expect(r.state.xp).toBe(3);
    expect(r.state.mood).toBe(53);
    expect(r.reactions).toContain('happy');
  });
  it('失败:心情 -2 [sad],不加 XP', () => {
    const p = { ...newPet('x', T0), mood: 50 };
    const r = applyEvent(p, { type: 'command_result', ok: false }, T0);
    expect(r.state.mood).toBe(48);
    expect(r.state.xp).toBe(0);
    expect(r.reactions).toContain('sad');
  });
  it('非构建类成功:无效果', () => {
    const r = applyEvent(newPet('x', T0), { type: 'command_result', ok: true }, T0);
    expect(r.state.xp).toBe(0);
    expect(r.reactions).toEqual([]);
  });
  it('普通命令成功后立刻跑测试:不占成功去重,测试仍 +3 XP [happy]', () => {
    const ordinary = applyEvent(newPet('x', T0), { type: 'command_result', ok: true }, T0);
    const tested = applyEvent(ordinary.state, { type: 'command_result', ok: true, kind: 'build_test' }, T0 + 1000);
    expect(tested.state.xp).toBe(3);
    expect(tested.reactions).toContain('happy');
  });
  it('成功后 1 秒内失败仍必须 sad:成功通道不得吞掉失败告警', () => {
    const success = applyEvent(newPet('x', T0), { type: 'command_result', ok: true, kind: 'build_test' }, T0);
    const failure = applyEvent(success.state, { type: 'command_result', ok: false }, T0 + 1000);
    expect(failure.reactions).toContain('sad');
    expect(failure.state.mood).toBe(98);
    expect(failure.state.eventDedup.command_result_failed).toBe(T0 + 1000);

    const repeated = applyEvent(failure.state, { type: 'command_result', ok: false }, T0 + 2000);
    expect(repeated.reactions).toEqual([]);
    expect(repeated.state.mood).toBe(98);
  });
  it('失败后 1 秒内成功仍必须 happy:失败通道不得吞掉成功反馈', () => {
    const failure = applyEvent(newPet('x', T0), { type: 'command_result', ok: false }, T0);
    const success = applyEvent(failure.state, { type: 'command_result', ok: true, kind: 'build_test' }, T0 + 1000);
    expect(success.reactions).toContain('happy');
    expect(success.state.xp).toBe(3);
  });
});

describe('turn_end / session_end', () => {
  it('turn_end:+1 XP,无 reaction(回合太频繁,不打扰)', () => {
    const r = applyEvent(newPet('x', T0), { type: 'turn_end' }, T0);
    expect(r.state.xp).toBe(1);
    expect(r.reactions).toEqual([]);
  });
  it('session_end ≥120 分钟:+10「听话奖」', () => {
    expect(
      applyEvent(newPet('x', T0), { type: 'session_end', durationMin: 120 }, T0).state.xp,
    ).toBe(10);
  });
  it('session_end <120 分钟:无 XP', () => {
    expect(
      applyEvent(newPet('x', T0), { type: 'session_end', durationMin: 45 }, T0).state.xp,
    ).toBe(0);
  });
});

describe('分钟级防刷(同类事件 60s 内只算一次)', () => {
  it('1 分钟内第二个 code_written 被拒，XP 与心情都不叠加', () => {
    const p = { ...newPet('x', T0), mood: 50 };
    const first = applyEvent(p, { type: 'code_written', lines: 42 }, T0);
    const second = applyEvent(first.state, { type: 'code_written', lines: 42 }, T0 + 30_000);
    expect(second.state.xp).toBe(4); // 不叠加
    expect(second.state.mood).toBe(51);
    expect(second.reactions).toEqual([]);
  });
  it('60s 后同类型再放行;不同类型互不影响', () => {
    const p = { ...newPet('x', T0), mood: 50 };
    const s1 = applyEvent(p, { type: 'code_written', lines: 42 }, T0).state;
    const s2 = applyEvent(s1, { type: 'code_written', lines: 42 }, T0 + MIN).state;
    expect(s2.xp).toBe(8);
    expect(s2.mood).toBe(52);
    const s3 = applyEvent(s2, { type: 'turn_end' }, T0 + MIN + 1000).state;
    expect(s3.xp).toBe(9); // turn_end 不受 code_written 的去重影响
    expect(s3.mood).toBe(52);
  });
});

describe('升级/进化反应的透出', () => {
  it('事件 XP 触发升级时 reactions 含 levelup', () => {
    const p = { ...newPet('x', T0), xp: 18 }; // 差 2 升级
    const r = applyEvent(p, { type: 'session_start' }, T0);
    expect(r.state.level).toBe(1);
    expect(r.reactions).toContain('levelup');
  });
});

describe('自定义 config 生效(数值红线:调平衡只动 PetConfig)', () => {
  it('所有事件数值走 config,不再硬编码', () => {
    const cfg = {
      ...DEFAULT_CONFIG,
      xpSessionStartDaily: 50,
      xpCodeLinesPer: 5,
      xpCodeMaxPerEvent: 9,
      xpBuildTest: 7,
      xpTurnEnd: 2,
      xpSessionEndLong: 30,
      sessionEndLongMin: 60,
      codeMood: 4,
      buildTestMood: 8,
      commandFailMoodCost: 6,
    };
    // 用 Lv.5 宠物(升级线 100 XP)隔离连升干扰,直接断言 xp 增量
    const big = { ...newPet('x', T0), level: 5, mood: 50 };
    expect(applyEvent(big, { type: 'session_start' }, T0, cfg).state.xp).toBe(50);
    expect(applyEvent(big, { type: 'code_written', lines: 100 }, T0, cfg).state).toMatchObject({ xp: 9, mood: 54 }); // XP 封顶
    expect(applyEvent(big, { type: 'code_written', lines: 12 }, T0, cfg).state).toMatchObject({ xp: 2, mood: 54 }); // 12/5
    expect(applyEvent(big, { type: 'command_result', ok: true, kind: 'build_test' }, T0, cfg).state).toMatchObject({ xp: 7, mood: 58 });
    expect(applyEvent(big, { type: 'turn_end' }, T0, cfg).state.xp).toBe(2);
    expect(applyEvent(big, { type: 'session_end', durationMin: 60 }, T0, cfg).state.xp).toBe(30);
    expect(applyEvent(big, { type: 'session_end', durationMin: 59 }, T0, cfg).state.xp).toBe(0);
    const fail = applyEvent({ ...big, mood: 50 }, { type: 'command_result', ok: false }, T0, cfg);
    expect(fail.state.mood).toBe(44);
  });
});

describe('REQ-017 重新孵化后的文件事件出生下界', () => {
  it('出生前编码事件拒绝，bornAt 边界与之后的新事件接受', () => {
    const reborn = newPet('新团子', T0);
    const event = { type: 'code_written', lines: 42 } as const;

    expect(shouldApplyPetEvent(reborn, event, T0 - 1, 'events-jsonl')).toBe(false);
    expect(shouldApplyPetEvent(reborn, event, T0, 'events-jsonl')).toBe(true);
    expect(shouldApplyPetEvent(reborn, event, T0 + 1, 'events-jsonl')).toBe(true);
  });

  it('文件来源的前世 feed/pet_click/chat/revive 同样拒绝，bornAt 边界仍可接受', () => {
    const reborn = newPet('新团子', T0);

    expect(shouldApplyPetEvent(reborn, { type: 'feed' }, T0 - 1, 'events-jsonl')).toBe(false);
    expect(shouldApplyPetEvent(reborn, { type: 'pet_click' }, T0 - 1, 'events-jsonl')).toBe(false);
    expect(shouldApplyPetEvent(reborn, { type: 'chat', text: '前世聊天' }, T0 - 1, 'events-jsonl')).toBe(false);
    expect(shouldApplyPetEvent(reborn, { type: 'revive' }, T0 - 1, 'events-jsonl')).toBe(false);
    expect(shouldApplyPetEvent(reborn, { type: 'feed' }, T0, 'events-jsonl')).toBe(true);
  });

  it('实时本地互动不走文件出生下界，时钟回拨也不会误伤喂食和抚摸', () => {
    const reborn = { ...newPet('新团子', T0), satiety: 40, mood: 40 };

    expect(shouldApplyPetEvent(reborn, { type: 'feed' }, T0 - 1000, 'local')).toBe(true);
    expect(shouldApplyPetEvent(reborn, { type: 'pet_click' }, T0 - 1000, 'local')).toBe(true);
  });
});

describe('M1 state 兼容(无迁移成本)', () => {
  it('缺新字段的旧 state 也能正常处理事件', () => {
    const m1state = { ...newPet('x', T0) } as Record<string, unknown>;
    delete m1state.lastSessionDay;
    delete m1state.eventDedup;
    const r = applyEvent(m1state as never, { type: 'session_start' }, T0);
    expect(r.state.xp).toBe(5);
    expect(r.state.eventDedup).toBeDefined();
  });
  it('withDefaults 补齐缺省字段且不覆盖已有值', () => {
    const partial = { ...newPet('x', T0), lastSessionDay: '2026-01-01' } as Record<string, unknown>;
    delete partial.eventDedup;
    const s = withDefaults(partial as never);
    expect(s.eventDedup).toEqual({});
    expect(s.lastSessionDay).toBe('2026-01-01');
  });
});
