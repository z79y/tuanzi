/**
 * 快捷语录弹层(chat-quick-phrases.ts)红绿测试:渲染/开关/点选(REQ-010)
 * @author ZHANGYU1507
 * @date 2026-10-28
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { bindQuickPhrases, phraseListHeight } from '../src/chat-quick-phrases';

type FakeEl = {
  hidden: boolean;
  className: string;
  type: string;
  textContent: string;
  children: FakeEl[];
  appendChild(c: FakeEl): void;
  addEventListener(t: string, l: (e: { preventDefault: () => void }) => void): void;
  click(): void;
};

/** 最小 DOM 替身:button/容器同构,click() 手动触发(与 interactions.test.ts 同款思路) */
function fakeEl(): FakeEl {
  const listeners = new Map<string, Array<(e: { preventDefault: () => void }) => void>>();
  const el: FakeEl = {
    hidden: false,
    className: '',
    type: '',
    textContent: '',
    children: [],
    appendChild(c: FakeEl) { el.children.push(c); },
    addEventListener(t, l) { listeners.set(t, [...(listeners.get(t) ?? []), l]); },
    click() { for (const l of listeners.get('click') ?? []) l({ preventDefault: vi.fn() }); },
  };
  return el;
}

const PHRASES = ['陪我专注 25 分钟', '今天干了啥', '夸我一句'];

function setup() {
  vi.stubGlobal('document', { createElement: () => fakeEl() });
  const button = fakeEl();
  const list = fakeEl();
  list.hidden = true;
  const actions = { submit: vi.fn(), expand: vi.fn(), collapse: vi.fn() };
  const panel = bindQuickPhrases(PHRASES, {
    button: button as unknown as HTMLElement,
    list: list as unknown as HTMLElement,
  }, actions);
  return { button, list, actions, panel };
}

beforeEach(() => vi.unstubAllGlobals());

describe('bindQuickPhrases(REQ-010:⚡ 弹层)', () => {
  it('bind 时一次性渲染全部列表项(文案一致),初始收起', () => {
    const { list, panel } = setup();
    expect(list.children).toHaveLength(PHRASES.length);
    expect(list.children.map((c) => c.textContent)).toEqual(PHRASES);
    expect(panel.isOpen()).toBe(false);
  });

  it('点 ⚡ 展开:列表可见 + expand(行数×行高+内边距);再点收起:collapse', () => {
    const { button, list, actions, panel } = setup();
    button.click();
    expect(panel.isOpen()).toBe(true);
    expect(list.hidden).toBe(false);
    expect(actions.expand).toHaveBeenCalledTimes(1);
    expect(actions.expand).toHaveBeenLastCalledWith(phraseListHeight(PHRASES.length));
    button.click();
    expect(panel.isOpen()).toBe(false);
    expect(list.hidden).toBe(true);
    expect(actions.collapse).toHaveBeenCalledTimes(1);
  });

  it('phraseListHeight:28px 行高 + 4px 行间距 + 12px 内边距 + 6px 边框,末行后无间距', () => {
    expect(phraseListHeight(3)).toBe(110);
    expect(phraseListHeight(6)).toBe(206);
  });

  it('点列表 item:先收起(缩窗)再 submit 该条文案', () => {
    const { button, list, actions } = setup();
    button.click(); // 展开
    actions.collapse.mockClear();
    list.children[1]!.click();
    expect(actions.collapse).toHaveBeenCalledTimes(1);
    expect(actions.submit).toHaveBeenCalledTimes(1);
    expect(actions.submit).toHaveBeenLastCalledWith(PHRASES[1]);
  });

  it('hide 幂等:未展开时 collapse 不重复触发', () => {
    const { panel, actions } = setup();
    panel.hide();
    panel.hide();
    expect(actions.collapse).not.toHaveBeenCalled();
  });
});
