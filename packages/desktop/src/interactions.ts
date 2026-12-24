/**
 * 交互绑定:点击(抚摸)与拖拽靠位移阈值区分;单击/双击经 300ms 判定窗分流;右键呼出原生菜单
 * F6:菜单挂「快捷 ⚡」二级菜单(App 列表跟 config 白名单走;关机/重启两段确认)
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { getCurrentWindow } from '@tauri-apps/api/window';
import { LogicalPosition } from '@tauri-apps/api/dpi';
import { Menu, MenuItem, Submenu } from '@tauri-apps/api/menu';
import { ShortcutMatch } from '@tuanzi/core';

export interface InteractionHandlers {
  /**
   * 点击抚摸(位移 ≤6px 的 mouseup;等待双击判定窗后上报)
   * @param options muteSpeech=true 时保留抚摸事件与动画,但屏蔽台词(双击附带抚摸专用)
   */
  onPet(options?: { muteSpeech?: boolean }): void;
  /** 捏压解压(REQ-008):左键长按满 SQUEEZE_HOLD_MS 才起捏;松手/按住移出窗调 onSqueezeEnd 松回 */
  onSqueezeStart(): void;
  onSqueezeEnd(): void;
  /** 起捏后转拖拽:保持捏扁进拖拽(裁决:拖拽全程不恢复;结束判定归 main 的静止监听) */
  onSqueezeDragStart(): void;
  /** 持续按住满 SHY_HOLD_MS 后害羞；短按、拖拽与移出窗不触发 */
  onLongPressShy(): void;
  /** REQ-018:双击播放下一项配置动作(原生 dblclick;两次快速按下均不足起捏时长,不会误捏) */
  onAction(): void;
  /** REQ-009:悬停进出(mouseenter/mouseleave)及左键按下,主侧按停留时长演歪头/害羞并在中断时回正 */
  onHoverStart(): void;
  onHoverEnd(): void;
  onFeed(): void;
  onChat(): void;
  /** F3 陪我专注:点了进专注(趴下安静),再点退出 */
  onFocusToggle(): void;
  /** 切换钉住状态;仅锁定主窗位置,不禁用其他互动 */
  onPinToggle(): void;
  onHistory(): void;
  onStatus(): void;
  /** 一级「动作」入口：直接打开动作列表，不经过设置页签寻找 */
  onActions(): void;
  onSettings(): void;
  /** F6 快捷指令(菜单通路):两段确认已在菜单内完成,主窗直接执行 */
  onShortcut(match: ShortcutMatch): void;
  onQuit(): void;
}

/** 菜单一期选项:App 白名单跟启动时的 config 走,改 config.json 后重启生效(设置窗管理 UI 二期再热更) */
export interface MenuOptions {
  /** 常用 App:昵称 → macOS 应用名(F6 config.json shortcuts.apps) */
  apps?: Record<string, string>;
}

/** 位移超过此像素即判定为拖拽,不再触发点击 */
const DRAG_THRESHOLD_PX = 6;

/** 捏压起捏所需的按住时长(REQ-008 裁决:长按才捏,快速点击只是抚摸不捏) */
export const SQUEEZE_HOLD_MS = 200;
/** 持续按住害羞所需时长；与 200ms 起捏共存，不替换捏压手势 */
export const SHY_HOLD_MS = 3_000;
/** 单击抚摸延迟判定窗:双击到达时取消普通台词,避免与动作吐槽叠加 */
const DOUBLE_CLICK_DECISION_MS = 300;

/** 交互绑定句柄:思考期交互锁的菜单纯度切换 */
export interface InteractionBinding {
  /**
   * 思考期把 喂食/聊天/看看状态 三项置灰(看得见不可用,不是点了没反应);恢复时重新启用。
   * 退出、专注、快捷指令永远可用(不碰状态机/要能从专注退出来);拖拽另受钉住状态约束。
   */
  setThinking(on: boolean): void;
  /** F3:专注态切换菜单文案(专注 🍅 ↔ 退出专注 🍅) */
  setFocusing(on: boolean): void;
  /** 切换拖拽锁与钉住菜单文案;状态只存内存,重启默认未钉住 */
  setPinned(on: boolean): void;
  /** F6:更新 App 白名单;原生菜单只在安全期重建 App 项,popup 中绝不增删 */
  setApps(apps: Record<string, string>): void;
}

export async function bindInteractions(
  el: HTMLElement,
  h: InteractionHandlers,
  opts: MenuOptions = {},
): Promise<InteractionBinding> {
  const win = getCurrentWindow();

  // NOTE: mousedown 即 startDragging 会吞掉 click;先记起点,超阈值才进入拖拽
  // REQ-008:捏压走「长按」——按下开计时,按住满 SQUEEZE_HOLD_MS 才起捏(裁决:快速点击只是抚摸不捏);
  // 转拖拽/松手/移出窗都会清计时,已起捏才松回
  let downAt: { x: number; y: number } | null = null;
  /** 钉住是本次运行的交互状态,不落盘;主侧切换后同步到这里拦截拖拽 */
  let pinnedOn = false;
  let squeezeTimer: ReturnType<typeof setTimeout> | null = null;
  let shyTimer: ReturnType<typeof setTimeout> | null = null;
  let squeezing = false;
  /** 清害羞计时；转拖拽时保留捏压，只取消尚未发生的害羞。 */
  function clearShyTimer(): void {
    if (shyTimer) clearTimeout(shyTimer);
    shyTimer = null;
  }
  /** 清按压计时并按需松回;返回是否曾处于捏压中 */
  function cancelPress(): void {
    if (squeezeTimer) {
      clearTimeout(squeezeTimer);
      squeezeTimer = null;
    }
    clearShyTimer();
    if (squeezing) {
      squeezing = false;
      h.onSqueezeEnd();
    }
  }
  let pendingPetCount = 0;
  let petTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * 排干已松开的点击;双击时把既有的两次附带抚摸统一静音,单击超时则正常回应。
   * @param muteSpeech true=只结算抚摸与动画,不生成台词
   */
  function flushPetClicks(muteSpeech: boolean): void {
    if (petTimer) clearTimeout(petTimer);
    petTimer = null;
    const count = pendingPetCount;
    pendingPetCount = 0;
    for (let i = 0; i < count; i += 1) h.onPet(muteSpeech ? { muteSpeech: true } : undefined);
  }
  /** 松开一次先排队,300ms 内原生 dblclick 到达则改走静音抚摸 + 动作。 */
  function queuePetClick(): void {
    pendingPetCount += 1;
    if (petTimer) clearTimeout(petTimer);
    petTimer = setTimeout(() => flushPetClicks(false), DOUBLE_CLICK_DECISION_MS);
  }
  el.addEventListener('mousedown', (e) => {
    // NOTE: 只响应左键;右键留给 contextmenu 菜单,否则右键按下会误记起点,抬起时误触抚摸
    if (e.button !== 0) return;
    // NOTE: 点击也结束本轮「被盯着看」;否则歪头目标会留到 mouseleave/dblclick,单击无法回正。
    h.onHoverEnd();
    downAt = { x: e.screenX, y: e.screenY };
    squeezeTimer = setTimeout(() => {
      squeezeTimer = null;
      if (!downAt) return; // 计时到期前已松手/转拖拽/移出:不起捏
      squeezing = true;
      h.onSqueezeStart();
    }, SQUEEZE_HOLD_MS);
    shyTimer = setTimeout(() => {
      shyTimer = null;
      if (!downAt) return;
      h.onLongPressShy();
    }, SHY_HOLD_MS);
  });
  el.addEventListener('mousemove', (e) => {
    if (!downAt || pinnedOn) return;
    if (Math.hypot(e.screenX - downAt.x, e.screenY - downAt.y) > DRAG_THRESHOLD_PX) {
      downAt = null;
      if (squeezing) {
        // 裁决:拖拽全程保持捏扁;macOS 原生拖拽吞 mouseup 时由 main 的静止监听收尾。
        // 害羞只属于原地持续按住,转拖拽即取消。
        clearShyTimer();
        h.onSqueezeDragStart();
      } else {
        cancelPress(); // 计时未满就拖走:从没捏过
      }
      void win.startDragging();
    }
  });
  el.addEventListener('mouseup', () => {
    if (downAt) {
      downAt = null;
      cancelPress();
      queuePetClick();
    }
  });
  el.addEventListener('mouseleave', () => {
    // 按住移出窗:松回并清起点——防按压态卡死;顺带修掉起点残留致下次移动误判拖拽的旧毛病
    if (downAt) {
      downAt = null;
      cancelPress();
    }
    h.onHoverEnd(); // REQ-009:悬停结束(无论是否在捏)
  });
  // REQ-009:悬停进入;REQ-018:双击动作轮换
  el.addEventListener('mouseenter', () => h.onHoverStart());
  el.addEventListener('dblclick', () => {
    // REQ-018 保留两次附带抚摸及冷却/心情,但台词归动作,避免同一手势长短两句叠加。
    flushPetClicks(true);
    // REQ-018:双击先结束本轮悬停，取消 3s 害羞与歪头；离开再进入才开启下一轮。
    h.onHoverEnd();
    h.onAction();
  });

  const feed = await MenuItem.new({ id: 'feed', text: '喂食 🍙', action: () => h.onFeed() });
  const chat = await MenuItem.new({ id: 'chat', text: '聊天 💬', action: () => h.onChat() });
  const focus = await MenuItem.new({ id: 'focus', text: '专注 🍅', action: () => h.onFocusToggle() });
  const pin = await MenuItem.new({ id: 'pin', text: '钉住 📌', action: () => h.onPinToggle() });
  const history = await MenuItem.new({ id: 'history', text: '足迹 👣', action: () => h.onHistory() });
  const actions = await MenuItem.new({ id: 'actions', text: '动作 🎭', action: () => h.onActions() });
  const status = await MenuItem.new({ id: 'status', text: '看看状态', action: () => h.onStatus() });

  // F6 快捷 ⚡ 二级菜单:锁屏 + 睡眠 + App 白名单(config 驱动)
  // (关机/重启已下架:macOS 协作式关机会被挂起的 App 卡死,见病例 003)
  const lockItem = await MenuItem.new({
    id: 'sc_lock', text: '锁屏 🔒', action: () => h.onShortcut({ action: 'lock_screen' }),
  });
  const sleepItem = await MenuItem.new({
    id: 'sc_sleep', text: '睡眠 😴', action: () => h.onShortcut({ action: 'sleep' }),
  });
  const appItems: MenuItem[] = [];
  for (const [nick, appName] of Object.entries(opts.apps ?? {})) {
    appItems.push(await MenuItem.new({
      id: `sc_app_${nick}`,
      text: `打开${nick}`,
      action: () => h.onShortcut({ action: 'open_app', appId: nick, appName }),
    }));
  }
  const shortcutMenu = await Submenu.new({
    id: 'shortcuts',
    text: '快捷 ⚡',
    items: [lockItem, sleepItem, ...appItems],
  });

  const settings = await MenuItem.new({ id: 'settings', text: '设置 ⚙️', action: () => h.onSettings() });
  const quit = await MenuItem.new({ id: 'quit', text: '退出', action: () => h.onQuit() });
  const menu = await Menu.new({ items: [feed, chat, focus, pin, history, actions, status, shortcutMenu, settings, quit] });

  /**
   * 原生菜单生命周期闸门:菜单打开/关闭同步期绝不实时改菜单。
   * 死锁病例:思考结束 setEnabled 撞上 popup 事件循环,主线程卡在 Tauri ResourceTable 互斥锁。
   * 故这里只记录期望态,统一在「下次打开前」与「本次关闭后」应用;处理函数的思考锁仍是最终兜底。
   */
  let menuOpen = false;
  let thinkingOn = false;
  let focusingOn = false;
  let thinkingDirty = false;
  let focusingDirty = false;
  let pinnedDirty = false;
  let appsDirty = false;
  let desiredApps: Record<string, string> = { ...(opts.apps ?? {}) };

  /** 安全期同步 App 菜单项:先建最新项,再移旧项并追加;期间状态又变则留脏重跑 */
  async function syncAppItems(): Promise<void> {
    const applying = desiredApps;
    const nextItems: MenuItem[] = [];
    for (const [nick, appName] of Object.entries(applying)) {
      nextItems.push(await MenuItem.new({
        id: `sc_app_${nick}`,
        text: `打开${nick}`,
        action: () => h.onShortcut({ action: 'open_app', appId: nick, appName }),
      }));
    }
    for (const item of appItems.splice(0)) {
      await shortcutMenu.remove(item)
        .catch((err: unknown) => console.warn('[tuanzi] shortcut menu remove failed', err));
    }
    if (nextItems.length > 0) {
      await shortcutMenu.append(nextItems)
        .catch((err: unknown) => console.warn('[tuanzi] shortcut menu append failed', err));
    }
    appItems.push(...nextItems);
    if (desiredApps === applying) appsDirty = false;
  }

  /** 把期望态应用到已关闭的原生菜单;应用期间菜单保持 menuOpen,防用户立刻重开造成竞态 */
  async function applyMenuState(): Promise<void> {
    while (thinkingDirty || focusingDirty || pinnedDirty || appsDirty) {
      if (thinkingDirty) {
        const on = thinkingOn;
        await Promise.all([feed, chat, status].map((item) =>
          item.setEnabled(!on).catch((err: unknown) => console.warn('[tuanzi] menu lock failed', err)),
        ));
        if (thinkingOn === on) thinkingDirty = false; // 应用期间又变了:留脏,下一轮应用最新值
      }
      if (focusingDirty) {
        const on = focusingOn;
        await focus.setText(on ? '退出专注 🍅' : '专注 🍅')
          .catch((err: unknown) => console.warn('[tuanzi] focus menu text failed', err));
        if (focusingOn === on) focusingDirty = false;
      }
      if (pinnedDirty) {
        const on = pinnedOn;
        await pin.setText(on ? '取消钉住 📌' : '钉住 📌')
          .catch((err: unknown) => console.warn('[tuanzi] pin menu text failed', err));
        if (pinnedOn === on) pinnedDirty = false;
      }
      if (appsDirty) await syncAppItems();
    }
  }

  /** popup 前先把菜单同步到最新期望态;popup 关闭后再吸收打开期间积累的变化 */
  async function popupMenu(position: LogicalPosition): Promise<void> {
    if (menuOpen) return;
    menuOpen = true;
    try {
      await applyMenuState();
      // 必须传窗口内坐标:muda 在 macOS 无坐标时以 inView=nil 弹菜单,
      // 菜单不锚定团子 NSView,失焦后可能永久留在 NSMenuTrackingSession,冻结动画与定时器。
      await menu.popup(position, win);
    } catch (err) {
      console.warn('[tuanzi] menu popup failed', err);
    } finally {
      try {
        await applyMenuState();
      } finally {
        menuOpen = false;
      }
    }
  }

  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    void popupMenu(new LogicalPosition(e.clientX, e.clientY));
  });

  return {
    setThinking(on: boolean): void {
      if (thinkingOn === on) return;
      thinkingOn = on;
      thinkingDirty = true;
    },
    setFocusing(on: boolean): void {
      if (focusingOn === on) return;
      focusingOn = on;
      focusingDirty = true;
    },
    setPinned(on: boolean): void {
      if (pinnedOn === on) return;
      pinnedOn = on;
      pinnedDirty = true;
    },
    setApps(apps: Record<string, string>): void {
      desiredApps = { ...apps };
      appsDirty = true;
    },
  };
}
