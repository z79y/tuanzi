/**
 * 交互菜单生命周期测试:原生菜单打开期间,思考/专注状态不得实时改菜单(防主线程死锁)
 * @author ZHANGYU1507
 * @date 2026-10-16
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InteractionHandlers } from '../src/interactions';

/** Tauri 菜单替身:记录菜单突变调用时机,popup 由测试手动关闭 */
const tauriMock = vi.hoisted(() => {
  const items: Array<{
    id: string;
    text: string;
    setEnabled: ReturnType<typeof vi.fn>;
    setText: ReturnType<typeof vi.fn>;
    action?: () => void;
  }> = [];
  const menu = { popup: vi.fn() };
  const shortcutSubmenu = { append: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) };
  const menuItemNew = vi.fn();
  const startDragging = vi.fn(async () => undefined);
  return { items, menu, shortcutSubmenu, menuItemNew, startDragging };
});

vi.mock('@tauri-apps/api/menu', () => ({
  MenuItem: {
    new: vi.fn(async (opts: { id: string; text: string }) => {
      tauriMock.menuItemNew(opts);
      const item = {
        ...opts,
        setEnabled: vi.fn(async () => undefined),
        setText: vi.fn(async () => undefined),
      };
      tauriMock.items.push(item);
      return item;
    }),
  },
  Submenu: { new: vi.fn(async () => tauriMock.shortcutSubmenu) },
  Menu: { new: vi.fn(async () => tauriMock.menu) },
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ startDragging: tauriMock.startDragging }),
}));

import { bindInteractions } from '../src/interactions';

type DomListener = (event: { preventDefault: () => void }) => void;

/** 最小 DOM 替身:收集监听,测试手动触发;payload 合并进事件对象(鼠标手势需要 button/screenX/screenY) */
function fakeElement(): { el: HTMLElement; fire: (type: string, payload?: Record<string, unknown>) => void } {
  const listeners = new Map<string, DomListener[]>();
  return {
    el: {
      addEventListener: (type: string, listener: DomListener) => {
        listeners.set(type, [...(listeners.get(type) ?? []), listener]);
      },
    } as unknown as HTMLElement,
    fire: (type: string, payload: Record<string, unknown> = {}) => {
      for (const listener of listeners.get(type) ?? []) listener({ preventDefault: vi.fn(), ...payload });
    },
  };
}

/** 菜单动作本测试不关心,全部放空 */
function handlers(): InteractionHandlers {
  return {
    onPet: vi.fn(),
    onSqueezeStart: vi.fn(),
    onSqueezeEnd: vi.fn(),
    onSqueezeDragStart: vi.fn(),
    onLongPressShy: vi.fn(),
    onAction: vi.fn(),
    onHoverStart: vi.fn(),
    onHoverEnd: vi.fn(),
    onFeed: vi.fn(),
    onChat: vi.fn(),
    onFocusToggle: vi.fn(),
    onPinToggle: vi.fn(),
    onHistory: vi.fn(),
    onStatus: vi.fn(),
    onActions: vi.fn(),
    onSettings: vi.fn(),
    onShortcut: vi.fn(),
    onQuit: vi.fn(),
  };
}

beforeEach(() => {
  tauriMock.items.length = 0;
  tauriMock.menu.popup.mockReset();
  tauriMock.shortcutSubmenu.append.mockClear();
  tauriMock.shortcutSubmenu.remove.mockClear();
  tauriMock.menuItemNew.mockClear();
  tauriMock.startDragging.mockClear();
});

describe('bindInteractions(捏压手势 REQ-008:长按起捏,与点击/拖拽的边界)', () => {
  const left = { button: 0, screenX: 100, screenY: 100 };

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('快速点击(<200ms):双击判定窗后只抚摸,不起捏', async () => {
    const h = handlers();
    const { el, fire } = fakeElement();
    await bindInteractions(el, h);

    fire('mousedown', left);
    vi.advanceTimersByTime(50);
    fire('mouseup', left);
    expect(h.onSqueezeStart).not.toHaveBeenCalled();
    expect(h.onSqueezeEnd).not.toHaveBeenCalled();
    expect(h.onPet).not.toHaveBeenCalled(); // 等待区分双击,避免抚摸长台词与动作台词叠加
    vi.advanceTimersByTime(300);
    expect(h.onPet).toHaveBeenCalledTimes(1);
    expect(h.onPet).toHaveBeenCalledWith(undefined);
    expect(tauriMock.startDragging).not.toHaveBeenCalled();
  });

  it('长按满 200ms 起捏;松手:松回 + 照常抚摸(各恰好一次)', async () => {
    const h = handlers();
    const { el, fire } = fakeElement();
    await bindInteractions(el, h);

    fire('mousedown', left);
    expect(h.onSqueezeStart).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(h.onSqueezeStart).toHaveBeenCalledTimes(1);

    fire('mouseup', left);
    expect(h.onSqueezeEnd).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(300);
    expect(h.onPet).toHaveBeenCalledTimes(1);
    expect(tauriMock.startDragging).not.toHaveBeenCalled();
  });

  it('持续按住 3 秒才害羞:200ms 仍只起捏,害羞不随松手重复触发', async () => {
    const h = handlers();
    const { el, fire } = fakeElement();
    await bindInteractions(el, h);

    fire('mousedown', left);
    vi.advanceTimersByTime(200);
    expect(h.onSqueezeStart).toHaveBeenCalledTimes(1);
    expect(h.onLongPressShy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2_800);
    expect(h.onLongPressShy).toHaveBeenCalledTimes(1);
    fire('mouseup', left);
    expect(h.onLongPressShy).toHaveBeenCalledTimes(1);
  });

  it('按住不足 3 秒松手或起捏后拖拽:害羞计时取消', async () => {
    const short = handlers();
    const first = fakeElement();
    await bindInteractions(first.el, short);
    first.fire('mousedown', left);
    vi.advanceTimersByTime(2_999);
    first.fire('mouseup', left);
    vi.advanceTimersByTime(3_000);
    expect(short.onLongPressShy).not.toHaveBeenCalled();

    const dragged = handlers();
    const second = fakeElement();
    await bindInteractions(second.el, dragged);
    second.fire('mousedown', left);
    vi.advanceTimersByTime(200);
    second.fire('mousemove', { screenX: 107, screenY: 100 });
    vi.advanceTimersByTime(3_000);
    expect(dragged.onLongPressShy).not.toHaveBeenCalled();
  });

  it('长按起捏后拖走:不松回(保持捏扁),发 onSqueezeDragStart;之后松手不补抚摸', async () => {
    const h = handlers();
    const { el, fire } = fakeElement();
    await bindInteractions(el, h);

    fire('mousedown', left);
    vi.advanceTimersByTime(200); // 已起捏
    fire('mousemove', { screenX: 107, screenY: 100 }); // 位移 7px > 阈值 6px
    expect(h.onSqueezeEnd).not.toHaveBeenCalled(); // 裁决:拖拽全程保持捏扁,不中途恢复
    expect(h.onSqueezeDragStart).toHaveBeenCalledTimes(1);
    expect(tauriMock.startDragging).toHaveBeenCalledTimes(1);

    fire('mouseup', { button: 0 }); // macOS 原生拖拽吞 mouseup;即便收到也不再补
    expect(h.onSqueezeEnd).not.toHaveBeenCalled();
    expect(h.onPet).not.toHaveBeenCalled();
  });

  it('起捏前(计时未满)就拖走:不起捏不松回不发 DragStart,直接进拖拽', async () => {
    const h = handlers();
    const { el, fire } = fakeElement();
    await bindInteractions(el, h);

    fire('mousedown', left);
    vi.advanceTimersByTime(100); // 未满 200ms
    fire('mousemove', { screenX: 107, screenY: 100 });
    expect(h.onSqueezeStart).not.toHaveBeenCalled();
    expect(h.onSqueezeEnd).not.toHaveBeenCalled();
    expect(h.onSqueezeDragStart).not.toHaveBeenCalled();
    expect(tauriMock.startDragging).toHaveBeenCalledTimes(1);
  });

  it('右键按下:不起捏、不记起点;右键抬起不误触抚摸', async () => {
    const h = handlers();
    const { el, fire } = fakeElement();
    await bindInteractions(el, h);

    fire('mousedown', { button: 2, screenX: 100, screenY: 100 });
    vi.advanceTimersByTime(500);
    expect(h.onSqueezeStart).not.toHaveBeenCalled();
    fire('mouseup', { button: 2, screenX: 100, screenY: 100 });
    expect(h.onSqueezeEnd).not.toHaveBeenCalled();
    expect(h.onPet).not.toHaveBeenCalled();
  });

  it('按住移出窗口(mouseleave):松回防卡捏;之后进来松手不补抚摸', async () => {
    const h = handlers();
    const { el, fire } = fakeElement();
    await bindInteractions(el, h);

    fire('mousedown', left);
    vi.advanceTimersByTime(200); // 已起捏
    fire('mouseleave');
    expect(h.onSqueezeEnd).toHaveBeenCalledTimes(1);

    fire('mouseup', { button: 0 });
    expect(h.onPet).not.toHaveBeenCalled();
  });
});

describe('bindInteractions(原生菜单打开期的状态延迟应用)', () => {
  it('右键菜单把点击坐标和所属窗口传给 popup,锚定团子视图', async () => {
    const { el, fire } = fakeElement();
    await bindInteractions(el, handlers());

    fire('contextmenu', { clientX: 17, clientY: 23 });

    await vi.waitFor(() => expect(tauriMock.menu.popup).toHaveBeenCalledWith(
      expect.objectContaining({ x: 17, y: 23 }),
      expect.objectContaining({ startDragging: tauriMock.startDragging }),
    ));
  });

  it('一级菜单提供「动作」入口,点击直接请求打开动作列表', async () => {
    const h = handlers();
    const { el } = fakeElement();
    await bindInteractions(el, h);
    const item = tauriMock.items.find((candidate) => candidate.id === 'actions');
    expect(item).toBeDefined();
    expect(item!.text).toContain('动作');
    item!.action!();
    expect(h.onActions).toHaveBeenCalledTimes(1);
  });

  it('一级菜单提供「钉住」入口,每次启动默认未钉住', async () => {
    const h = handlers();
    const { el } = fakeElement();
    await bindInteractions(el, h);
    const item = tauriMock.items.find((candidate) => candidate.id === 'pin');
    expect(item).toBeDefined();
    expect(item!.text).toBe('钉住 📌');
    item!.action!();
    expect(h.onPinToggle).toHaveBeenCalledTimes(1);
  });

  it('钉住后拖拽不移动本体,取消钉住后恢复拖拽', async () => {
    const h = handlers();
    const { el, fire } = fakeElement();
    const binding = await bindInteractions(el, h);
    const left = { button: 0, screenX: 100, screenY: 100 };

    binding.setPinned(true);
    fire('mousedown', left);
    fire('mousemove', { screenX: 107, screenY: 100 });
    expect(tauriMock.startDragging).not.toHaveBeenCalled();
    fire('mouseup', left);

    binding.setPinned(false);
    fire('mousedown', left);
    fire('mousemove', { screenX: 107, screenY: 100 });
    expect(tauriMock.startDragging).toHaveBeenCalledTimes(1);
  });

  it('钉住态在菜单打开时变化:不实时 setText;菜单关闭后应用最新文案', async () => {
    let closeMenu!: () => void;
    tauriMock.menu.popup.mockImplementation(() => new Promise<void>((resolve) => { closeMenu = resolve; }));
    const { el, fire } = fakeElement();
    const binding = await bindInteractions(el, handlers());

    fire('contextmenu');
    await vi.waitFor(() => expect(tauriMock.menu.popup).toHaveBeenCalledTimes(1));
    binding.setPinned(true);

    const pinItem = tauriMock.items.find((item) => item.id === 'pin');
    expect(pinItem).toBeDefined();
    expect(pinItem!.setText).not.toHaveBeenCalled();

    closeMenu();
    await vi.waitFor(() => {
      expect(pinItem!.setText).toHaveBeenCalledTimes(1);
      expect(pinItem!.setText).toHaveBeenLastCalledWith('取消钉住 📌');
    });
  });

  it('思考态在菜单打开时变化:不实时 setEnabled;菜单关闭后只应用最新状态一次', async () => {
    let closeMenu!: () => void;
    tauriMock.menu.popup.mockImplementation(() => new Promise<void>((resolve) => { closeMenu = resolve; }));
    const { el, fire } = fakeElement();
    const binding = await bindInteractions(el, handlers());

    fire('contextmenu');
    await vi.waitFor(() => expect(tauriMock.menu.popup).toHaveBeenCalledTimes(1));
    binding.setThinking(true);
    binding.setThinking(false);

    const lockedItems = tauriMock.items.filter((item) => ['feed', 'chat', 'status'].includes(item.id));
    expect(lockedItems).toHaveLength(3);
    for (const item of lockedItems) expect(item.setEnabled).not.toHaveBeenCalled();

    closeMenu();
    await vi.waitFor(() => {
      for (const item of lockedItems) {
        expect(item.setEnabled).toHaveBeenCalledTimes(1);
        expect(item.setEnabled).toHaveBeenLastCalledWith(true);
      }
    });
  });

  it('专注态在菜单打开时变化:不实时 setText;菜单关闭后只应用最新文案一次', async () => {
    let closeMenu!: () => void;
    tauriMock.menu.popup.mockImplementation(() => new Promise<void>((resolve) => { closeMenu = resolve; }));
    const { el, fire } = fakeElement();
    const binding = await bindInteractions(el, handlers());

    fire('contextmenu');
    await vi.waitFor(() => expect(tauriMock.menu.popup).toHaveBeenCalledTimes(1));
    binding.setFocusing(true);

    const focusItem = tauriMock.items.find((item) => item.id === 'focus');
    expect(focusItem).toBeDefined();
    expect(focusItem!.setText).not.toHaveBeenCalled();

    closeMenu();
    await vi.waitFor(() => {
      expect(focusItem!.setText).toHaveBeenCalledTimes(1);
      expect(focusItem!.setText).toHaveBeenLastCalledWith('退出专注 🍅');
    });
  });

  it('F6 apps 在菜单打开时变化:不实时增删菜单项;关闭后只应用最新白名单', async () => {
    let closeMenu!: () => void;
    tauriMock.menu.popup.mockImplementation(() => new Promise<void>((resolve) => { closeMenu = resolve; }));
    const { el, fire } = fakeElement();
    const binding = await bindInteractions(el, handlers(), { apps: { 微信: 'WeChat' } });
    const setApps = (binding as { setApps?: (apps: Record<string, string>) => void }).setApps;
    expect(setApps).toBeTypeOf('function');

    fire('contextmenu');
    await vi.waitFor(() => expect(tauriMock.menu.popup).toHaveBeenCalledTimes(1));
    const createdAtOpen = tauriMock.menuItemNew.mock.calls.length;
    setApps!({ 支付宝: 'Alipay' });
    setApps!({ 微博: 'Weibo' });

    expect(tauriMock.menuItemNew).toHaveBeenCalledTimes(createdAtOpen);
    expect(tauriMock.shortcutSubmenu.remove).not.toHaveBeenCalled();
    expect(tauriMock.shortcutSubmenu.append).not.toHaveBeenCalled();

    closeMenu();
    await vi.waitFor(() => {
      expect(tauriMock.shortcutSubmenu.remove).toHaveBeenCalledTimes(1);
      expect(tauriMock.menuItemNew).toHaveBeenCalledTimes(createdAtOpen + 1);
      expect(tauriMock.menuItemNew).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'sc_app_微博' }));
      expect(tauriMock.shortcutSubmenu.append).toHaveBeenCalledTimes(1);
    });
  });
});

describe('bindInteractions(趣味手势 REQ-009/018:双击动作 / 悬停进出)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('完整双击保留两次静音抚摸,只发一次动作,不叠加抚摸长台词', async () => {
    const h = handlers();
    const { el, fire } = fakeElement();
    await bindInteractions(el, h);
    const left = { button: 0, screenX: 100, screenY: 100 };

    fire('mousedown', left);
    fire('mouseup', left);
    vi.advanceTimersByTime(100);
    fire('mousedown', left);
    fire('mouseup', left);
    fire('dblclick');
    vi.advanceTimersByTime(300);

    expect(h.onPet).toHaveBeenCalledTimes(2);
    expect(h.onPet).toHaveBeenNthCalledWith(1, { muteSpeech: true });
    expect(h.onPet).toHaveBeenNthCalledWith(2, { muteSpeech: true });
    expect(h.onAction).toHaveBeenCalledTimes(1);
  });

  it('dblclick → onAction 恰好一次，并取消本轮悬停，避免害羞计时插进动作', async () => {
    const h = handlers();
    const { el, fire } = fakeElement();
    await bindInteractions(el, h);
    fire('mouseenter');
    fire('dblclick');
    expect(h.onAction).toHaveBeenCalledTimes(1);
    expect(h.onHoverEnd).toHaveBeenCalledTimes(1);
  });

  it('左键按下即结束本轮悬停，单击即可回正，不必等双击', async () => {
    const h = handlers();
    const { el, fire } = fakeElement();
    await bindInteractions(el, h);
    fire('mouseenter');
    fire('mousedown', { button: 0, screenX: 100, screenY: 100 });
    expect(h.onHoverEnd).toHaveBeenCalledTimes(1);
    fire('mouseup', { button: 0 });
    vi.advanceTimersByTime(300);
    expect(h.onPet).toHaveBeenCalledTimes(1);
    expect(h.onHoverEnd).toHaveBeenCalledTimes(1);
  });

  it('mouseenter → onHoverStart;mouseleave → onHoverEnd(与捏压松回共存)', async () => {
    const h = handlers();
    const { el, fire } = fakeElement();
    await bindInteractions(el, h);
    fire('mouseenter');
    expect(h.onHoverStart).toHaveBeenCalledTimes(1);
    fire('mouseleave');
    expect(h.onHoverEnd).toHaveBeenCalledTimes(1);
  });
});
