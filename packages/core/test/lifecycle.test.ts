/**
 * 团子一生集成测试:用真实管线(newPet → applyEvent → settle)串完整养成闭环
 * 出生 → 会话早安奖 → 写代码升级 → 消失 3 天饿扁 → 喂食上限 → 陪玩聊天冷却
 * → 失踪饿死出走 → 复活 → 养回健康 → 坚持写代码进化成团子
 * NOTE: 本文件的 it 按「生命叙事」顺序共享同一只 pet(刻意为之,读测试即读一生);
 *       与单模块测试「每个 it 独立造状态」的风格不同,改动某个 it 时注意下游连锁。
 * @author ZHANGYU1507
 * @date 2026-09-29
 */
import { describe, it, expect } from 'vitest';
import { newPet, PetState } from '../src/types';
import { applyEvent } from '../src/events';
import { settle } from '../src/settle';

const HOUR = 3_600_000;
const MIN = 60_000;
/** 出生时刻:2026-09-29 09:00 UTC(固定锚点,保证 utcDay 断言确定) */
const T0 = Date.UTC(2026, 8, 29, 9, 0, 0);
/** 消失 3 天后的重逢时刻 */
const T3 = T0 + 72 * HOUR;
/** 又失踪 200 小时后的复活时刻 */
const TR = T3 + 200 * HOUR + MIN;

describe('团子的一生(集成:事件 × 惰性结算 × 成长)', () => {
  let pet: PetState;

  it('出生:水滴破壳,满三维', () => {
    pet = newPet('团团', T0);
    expect(pet.stage).toBe('droplet');
    expect(pet.level).toBe(0);
    expect(pet.xp).toBe(0);
    expect([pet.satiety, pet.mood, pet.health]).toEqual([100, 100, 100]);
    expect(pet.gone).toBe(false);
    expect(pet.leaveCount).toBe(0);
  });

  it('当天第一个会话:早安 XP + 打招呼;第二个会话只打招呼不重复发奖', () => {
    const r1 = applyEvent(pet, { type: 'session_start' }, T0);
    pet = r1.state;
    expect(r1.reactions).toEqual(['greet']);
    expect(pet.xp).toBe(5); // xpSessionStartDaily

    const r2 = applyEvent(pet, { type: 'session_start' }, T0 + 30 * MIN);
    pet = r2.state;
    expect(r2.reactions).toEqual(['greet']);
    expect(pet.xp).toBe(5); // 日闸:同一天不发第二次早安奖
  });

  it('写代码:行数换 XP 攒够升级;分钟级防刷吞掉连发', () => {
    // 50 行 = 5 XP(xpCodeLinesPer=10,单次上限 xpCodeMaxPerEvent=5)
    const c1 = applyEvent(pet, { type: 'code_written', lines: 50 }, T0 + 31 * MIN);
    pet = c1.state;
    expect(c1.reactions).toEqual(['happy']);
    expect(pet.xp).toBe(10);

    // 30 秒后又来一笔:落在 60s 去重窗口内,白写
    const c2 = applyEvent(pet, { type: 'code_written', lines: 50 }, T0 + 31 * MIN + 30_000);
    pet = c2.state;
    expect(c2.reactions).toEqual([]);
    expect(pet.xp).toBe(10);

    const c3 = applyEvent(pet, { type: 'code_written', lines: 50 }, T0 + 33 * MIN);
    pet = c3.state;
    expect(pet.xp).toBe(15);

    // 20 XP 正好够 Lv.0→Lv.1(xpForLevel 保底 1×20)
    const c4 = applyEvent(pet, { type: 'code_written', lines: 50 }, T0 + 35 * MIN);
    pet = c4.state;
    expect(c4.reactions).toEqual(['happy', 'levelup']);
    expect(pet.level).toBe(1);
    expect(pet.xp).toBe(0);
    expect(pet.stage).toBe('droplet'); // Lv.5 才进化,现在还早
  });

  it('主人消失 3 天:饿扁了但还活着', () => {
    pet = settle(pet, T3);
    expect(pet.satiety).toBe(28); // 100 - 72
    expect(pet.mood).toBe(28);
    expect(pet.health).toBe(100); // 没饿到 0,健康还没开始掉
    expect(pet.gone).toBe(false);
  });

  it('喂食:吃到饱;每日 3 次上限,第 4 次吃不下', () => {
    const f1 = applyEvent(pet, { type: 'feed' }, T3);
    pet = f1.state;
    expect(f1.reactions).toEqual(['eat']);
    expect(pet.satiety).toBe(58); // 28 + 30,跨天自动重置计数
    expect(pet.fedCountToday).toBe(1);

    pet = applyEvent(pet, { type: 'feed' }, T3 + 1_000).state;
    expect(pet.satiety).toBe(88);
    pet = applyEvent(pet, { type: 'feed' }, T3 + 2_000).state;
    expect(pet.satiety).toBe(100); // clamp 封顶
    expect(pet.fedCountToday).toBe(3);

    const f4 = applyEvent(pet, { type: 'feed' }, T3 + 3_000);
    expect(f4.reactions).toEqual([]); // 吃不下了
    expect(f4.state.satiety).toBe(100);
    expect(f4.state.fedCountToday).toBe(3);
  });

  it('陪玩与聊天:心情上涨,冷却期内的黏人无效', () => {
    const p1 = applyEvent(pet, { type: 'pet_click' }, T3 + 4_000);
    pet = p1.state;
    expect(p1.reactions).toEqual(['happy']);
    expect(pet.mood).toBe(31); // 28 + 3

    const p2 = applyEvent(pet, { type: 'pet_click' }, T3 + 5_000);
    expect(p2.reactions).toEqual([]); // 抚摸冷却 60s
    expect(p2.state.mood).toBe(31);

    const c1 = applyEvent(pet, { type: 'chat', text: '团团乖' }, T3 + 6_000);
    pet = c1.state;
    expect(c1.reactions).toEqual(['happy']);
    expect(pet.mood).toBe(41); // 31 + 10

    const c2 = applyEvent(pet, { type: 'chat', text: '再聊五毛' }, T3 + 7_000);
    expect(c2.reactions).toEqual([]); // 聊天冷却 1 小时
    expect(c2.state.mood).toBe(41);
  });

  it('又失踪到饿死:健康归零出走,互动全部无效', () => {
    pet = settle(pet, T3 + 200 * HOUR);
    expect(pet.satiety).toBe(0);
    expect(pet.mood).toBe(0);
    expect(pet.health).toBe(0);
    expect(pet.gone).toBe(true);

    // 出走后除了 revive,喂饭抚摸都叫不醒
    const f = applyEvent(pet, { type: 'feed' }, T3 + 200 * HOUR + 1_000);
    expect(f.reactions).toEqual([]);
    expect(f.state.gone).toBe(true);
    const p = applyEvent(pet, { type: 'pet_click' }, T3 + 200 * HOUR + 2_000);
    expect(p.reactions).toEqual([]);
    expect(p.state.gone).toBe(true);
  });

  it('复活:三维回到 50,等级不丢,记得出走次数', () => {
    const r = applyEvent(pet, { type: 'revive' }, TR);
    pet = r.state;
    expect(r.reactions).toEqual(['revive']);
    expect(pet.gone).toBe(false);
    expect(pet.leaveCount).toBe(1);
    expect([pet.satiety, pet.mood, pet.health]).toEqual([50, 50, 50]);
    expect(pet.level).toBe(1); // 死过一回,等级不清零
    expect(pet.lastSettledAt).toBe(TR); // 衰减锚点重置
  });

  it('复活后好好吃饭陪玩:健康慢慢养回来', () => {
    pet = applyEvent(pet, { type: 'feed' }, TR).state;
    expect(pet.satiety).toBe(80); // 50 + 30
    pet = applyEvent(pet, { type: 'pet_click' }, TR).state;
    expect(pet.mood).toBe(53); // 50 + 3

    // 吃饱(>50)且开心(>50)时健康每小时 +2
    pet = settle(pet, TR + HOUR);
    expect(pet.satiety).toBe(79);
    expect(pet.mood).toBe(52);
    expect(pet.health).toBe(52);
  });

  it('坚持写代码:水滴进化成团子', () => {
    // Lv.1→Lv.5 需 20+40+60+80=200 XP;每 61s 一笔 5 XP(错开 60s 去重窗),正好 40 笔
    let evolvedSeen = false;
    for (let i = 0; i < 40; i++) {
      const r = applyEvent(
        pet,
        { type: 'code_written', lines: 50 },
        TR + HOUR + (i + 1) * 61_000,
      );
      pet = r.state;
      if (r.reactions.includes('evolve')) evolvedSeen = true;
    }
    expect(pet.level).toBe(5);
    expect(pet.xp).toBe(0);
    expect(pet.stage).toBe('dango'); // 水滴毕业了
    expect(evolvedSeen).toBe(true); // 跨 Lv.5 那一刻收到过 evolve 反应
    expect(pet.gone).toBe(false);
  });
});
