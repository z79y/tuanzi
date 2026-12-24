/**
 * 聊天窗语录伸缩集成回归：屏幕下缘定位、程序移动识别与收起位置恢复。
 * @author Claude
 * @date 2026-12-08
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const runtime = vi.hoisted(() => ({
  setPosition: vi.fn(),
  setSize: vi.fn(),
  onMoved: vi.fn(),
  outerPosition: vi.fn(),
  currentMonitor: vi.fn(),
  movedListener: null as null | ((event: { payload: { toLogical: (sf: number) => { x: number; y: number } } }) => void),
}));

vi.mock('@tauri-apps/api/window', () => ({
  LogicalSize: class {
    constructor(readonly width: number, readonly height: number) {}
  },
  getCurrentWindow: () => ({
    scaleFactor: vi.fn(async () => 2),
    outerPosition: runtime.outerPosition,
    setPosition: runtime.setPosition,
    setSize: runtime.setSize,
    onMoved: runtime.onMoved,
    hide: vi.fn(async () => undefined),
  }),
  currentMonitor: runtime.currentMonitor,
}));
vi.mock('@tauri-apps/api/dpi', () => ({
  LogicalPosition: class {
    constructor(readonly x: number, readonly y: number) {}
  },
}));
vi.mock('@tauri-apps/api/event', () => ({
  emit: vi.fn(async () => undefined),
  listen: vi.fn(async () => () => undefined),
}));

type FakeListener = (event: { preventDefault: () => void }) => void;

/** 最小 DOM 节点，保留快捷语录绑定所需的事件与子节点语义。 */
class FakeElement {
  hidden = false;
  disabled = false;
  maxLength = 0;
  value = '';
  readonly children: FakeElement[] = [];
  private readonly listeners = new Map<string, FakeListener[]>();

  /**
   * 保留监听注册顺序，供测试显式控制事件触发时机。
   * @param type 事件名
   * @param listener 事件回调
   * @returns 无
   */
  addEventListener(type: string, listener: FakeListener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  /**
   * 只保留子节点顺序，不模拟真实布局；语录项断言依赖这一最小语义。
   * @param child 新增子节点
   * @returns 无
   */
  appendChild(child: FakeElement): void {
    this.children.push(child);
  }

  /** 同步派发点击；窗口异步请求由测试经 vi.waitFor 显式等待。
   * @returns 无
   */
  click(): void {
    for (const listener of this.listeners.get('click') ?? []) listener({ preventDefault: vi.fn() });
  }

  /** 焦点不在本测试断言范围，空实现避免加载期依赖真实 DOM。
   * @returns 无
   */
  focus(): void {}
}

beforeEach(() => {
  vi.resetModules();
  runtime.setPosition.mockReset().mockResolvedValue(undefined);
  runtime.setSize.mockReset().mockResolvedValue(undefined);
  runtime.onMoved.mockReset().mockImplementation(async (listener) => {
    runtime.movedListener = listener;
    return () => undefined;
  });
  runtime.outerPosition.mockReset().mockResolvedValue({ toLogical: () => ({ x: 100, y: 700 }) });
  runtime.currentMonitor.mockReset().mockResolvedValue({
    workArea: {
      position: { toLogical: () => ({ x: 0, y: 25 }) },
      size: { toLogical: () => ({ width: 1280, height: 775 }) },
    },
  });
  runtime.movedListener = null;
});

afterEach(() => vi.unstubAllGlobals());

/** 装配最小聊天 DOM 并加载新模块实例。
 * @returns 按元素 id 索引的测试节点
 */
async function loadChatWindow(): Promise<Map<string, FakeElement>> {
  const elements = new Map<string, FakeElement>();
  vi.stubGlobal('document', {
    getElementById: (id: string) => {
      if (!elements.has(id)) elements.set(id, new FakeElement());
      return elements.get(id)!;
    },
    createElement: () => new FakeElement(),
    addEventListener: vi.fn(),
  });
  await import('../src/chat-window');
  elements.get('phrase-list')!.hidden = true;
  return elements;
}

describe('聊天窗屏幕下缘语录展开', () => {
  it('先上移再展开,程序移动不误收,收起后恢复展开前位置', async () => {
    const elements = await loadChatWindow();
    const button = elements.get('phrase-btn')!;
    const list = elements.get('phrase-list')!;

    button.click();
    await vi.waitFor(() => {
      expect(runtime.setSize).toHaveBeenCalledWith(expect.objectContaining({ width: 280, height: 262 }));
    });
    expect(runtime.setPosition).toHaveBeenCalledWith(expect.objectContaining({ x: 100, y: 538 }));
    expect(runtime.setPosition.mock.invocationCallOrder[0]!)
      .toBeLessThan(runtime.setSize.mock.invocationCallOrder[0]!);
    expect(list.hidden).toBe(false);

    runtime.movedListener?.({ payload: { toLogical: () => ({ x: 100, y: 538 }) } });
    expect(list.hidden).toBe(false);

    button.click();
    await vi.waitFor(() => {
      expect(runtime.setPosition).toHaveBeenCalledWith(expect.objectContaining({ x: 100, y: 700 }));
    });
    expect(runtime.setSize).toHaveBeenLastCalledWith(expect.objectContaining({ width: 280, height: 56 }));
    expect(list.hidden).toBe(true);
  });

  it('快速展开后立刻收起,迟到的展开请求不得再次撑大窗口', async () => {
    let resolvePosition!: (value: { toLogical: () => { x: number; y: number } }) => void;
    runtime.outerPosition.mockImplementation(() => new Promise((resolve) => {
      resolvePosition = resolve;
    }));
    const elements = await loadChatWindow();
    const button = elements.get('phrase-btn')!;
    const list = elements.get('phrase-list')!;

    button.click();
    await vi.waitFor(() => expect(runtime.outerPosition).toHaveBeenCalled());
    button.click();
    await vi.waitFor(() => {
      expect(runtime.setSize).toHaveBeenCalledWith(expect.objectContaining({ width: 280, height: 56 }));
    });
    resolvePosition({ toLogical: () => ({ x: 100, y: 700 }) });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(runtime.setSize).toHaveBeenCalledTimes(1);
    expect(runtime.setPosition).not.toHaveBeenCalled();
    expect(list.hidden).toBe(true);
  });
});
