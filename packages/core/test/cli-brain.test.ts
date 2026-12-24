/**
 * CLIBrain 借壳:persona 提示词构建 + 喊团子扳机
 * @author ZHANGYU1507
 * @date 2026-09-19
 */
import { describe, it, expect } from 'vitest';
import { newPet } from '../src/types';
import { buildPersonaPrompt, isAddressingPet, CLIBrain, buildSetupPrompt, formatHistorySuffix, isSessionCountQuestion } from '../src/cli-brain';

const T0 = Date.UTC(2026, 8, 19, 9, 0, 0);

describe('isAddressingPet(句首称呼 + 技术上下文排除;R6:宁可漏,不可错)', () => {
  it('句首称呼各形态算喊团子', () => {
    expect(isAddressingPet('团子你怎么看')).toBe(true);
    expect(isAddressingPet('tuanzi 饿不饿')).toBe(true);
    expect(isAddressingPet('团团,今天写不动了')).toBe(true);
    expect(isAddressingPet('@团子 在吗')).toBe(true);
    expect(isAddressingPet('tuanzi, say hi')).toBe(true);
  });
  it('句中提及或技术上下文不算(讨论 tuanzi 项目本身不劫持宿主人格/不产假 chat)', () => {
    expect(isAddressingPet('帮我修个 bug')).toBe(false);
    expect(isAddressingPet('帮我看看 tuanzi-core 的 settle bug')).toBe(false);
    expect(isAddressingPet('TUANZI_HOME 没生效')).toBe(false);
    expect(isAddressingPet('团子.ts 报错')).toBe(false);
    expect(isAddressingPet('npm run dev 里的团子')).toBe(false);
    expect(isAddressingPet('问问团子')).toBe(false); // 句中提及:宁可漏
  });
});

describe('buildPersonaPrompt', () => {
  it('含人格、状态行与调性指令;状态差时调性变蔫', () => {
    const good = buildPersonaPrompt({ state: newPet('x', T0), trigger: { kind: 'greeting' }, now: T0 });
    expect(good).toContain('团子');
    expect(good).toContain('Lv.0');
    expect(good).toContain('活泼');
    const tired = { ...newPet('x', T0), satiety: 5, mood: 5, health: 5 };
    const bad = buildPersonaPrompt({ state: tired, trigger: { kind: 'greeting' }, now: T0 });
    expect(bad).toContain('撒娇');
  });
  it('低心情只报心情低落，饱食充足时不编造饥饿', () => {
    const lowMood = buildPersonaPrompt({
      state: { ...newPet('x', T0), satiety: 100, mood: 20, health: 100 },
      trigger: { kind: 'greeting' }, now: T0,
    });
    expect(lowMood).toContain('心情低落');
    expect(lowMood).not.toContain('又饿又累');
    const hungry = buildPersonaPrompt({
      state: { ...newPet('x', T0), satiety: 20, mood: 100, health: 100 },
      trigger: { kind: 'greeting' }, now: T0,
    });
    expect(hungry).toContain('肚子饿');
  });
  it('chat trigger 嵌入用户原话', () => {
    const p = buildPersonaPrompt({
      state: newPet('x', T0), trigger: { kind: 'chat', text: '今天写得动吗' }, now: T0,
    });
    expect(p).toContain('今天写得动吗');
  });
  it('人格带诚实边界:不知道的事情(系统状态等)老实说不知道,不许编造', () => {
    const p = buildPersonaPrompt({
      state: newPet('x', T0), trigger: { kind: 'chat', text: '我开了几个终端' }, now: T0,
    });
    expect(p).toContain('不要编造');
  });
  it('F2 实事通道:有 env 注入活跃终端数;无 env 一字不多', () => {
    const withEnv = buildPersonaPrompt({
      state: newPet('x', T0), trigger: { kind: 'greeting' }, now: T0, env: { activeSessions: 3 },
    });
    expect(withEnv).toContain('3 个 Claude 终端');
    expect(withEnv).toContain('不要编造'); // 边界仍在,实事是例外通道
    const without = buildPersonaPrompt({ state: newPet('x', T0), trigger: { kind: 'greeting' }, now: T0 });
    expect(without).not.toContain('终端活跃');
  });
});

describe('isSessionCountQuestion(F2 直通拦截:计数词与终端词双命中才算,拿不准交大脑)', () => {
  it('计数问句命中', () => {
    expect(isSessionCountQuestion('当前有几个终端')).toBe(true);
    expect(isSessionCountQuestion('现在开了多少终端?')).toBe(true);
    expect(isSessionCountQuestion('几个会话在跑')).toBe(true);
    expect(isSessionCountQuestion('有没有终端在干活')).toBe(true);
  });
  it('非计数问句不拦(技术讨论/普通聊天照走大脑)', () => {
    expect(isSessionCountQuestion('终端怎么配置环境')).toBe(false);
    expect(isSessionCountQuestion('这个会话的 bug 帮我看看')).toBe(false);
    expect(isSessionCountQuestion('你饿吗')).toBe(false);
  });
});

describe('CLIBrain(借壳:react 返回的是注入提示词,不是用户可见台词)', () => {
  it('实现 PetBrain 接口,输出同 buildPersonaPrompt', async () => {
    const ctx = { state: newPet('x', T0), trigger: { kind: 'greeting' } as const, now: T0 };
    await expect(new CLIBrain().react(ctx)).resolves.toBe(buildPersonaPrompt(ctx));
  });
});

describe('buildSetupPrompt(团子未出生时的环境自检引导)', () => {
  const dir = '/repo/packages/desktop';
  it('桌面源码缺失(独立分发)→ 退回 NOT_BORN_HINT', () => {
    const p = buildSetupPrompt({ desktopDir: null, cargo: true, depsInstalled: true });
    expect(p).toContain('还没出生');
    expect(p).not.toContain('rustup');
  });
  it('环境缺失时引导直接 /tuanzi，由首次唤醒自动安装并编译', () => {
    const p = buildSetupPrompt({ desktopDir: dir, cargo: false, depsInstalled: false });
    expect(p).toContain('还没出生');
    expect(p).toContain('/tuanzi');
    expect(p).toContain('自动');
    expect(p).toContain(dir);
    expect(p).not.toContain('征得用户同意');
  });
  it('环境齐全也不再要求用户手动执行 npm run dev', () => {
    const p = buildSetupPrompt({ desktopDir: dir, cargo: true, depsInstalled: true });
    expect(p).toContain('/tuanzi');
    expect(p).not.toContain('依次执行');
  });
});

describe('formatHistorySuffix(文本单轮世界的聊天记忆后缀)', () => {
  it('无记忆(undefined/空数组)→ 空串,提示词一字不变', () => {
    expect(formatHistorySuffix(undefined)).toBe('');
    expect(formatHistorySuffix([])).toBe('');
  });
  it('有记忆:按时间序渲染 用户/团子 对白', () => {
    const s = formatHistorySuffix([
      { role: 'user', text: '我在减肥', ts: T0 },
      { role: 'pet', text: '那晚饭少吃一口嘛', ts: T0 + 1 },
      { role: 'user', text: '但是我想吃烧烤', ts: T0 + 2 },
    ]);
    expect(s).toContain('最近的对话');
    expect(s.indexOf('用户:「我在减肥」')).toBeLessThan(s.indexOf('团子:「那晚饭少吃一口嘛」'));
    expect(s.indexOf('团子:「那晚饭少吃一口嘛」')).toBeLessThan(s.indexOf('用户:「但是我想吃烧烤」'));
  });
});
