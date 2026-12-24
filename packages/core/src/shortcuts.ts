/**
 * 快捷指令识别与线协议(F6「喊它办事」):聊天/CLI 文本 → 白名单指令。
 * R6 同款保守:称呼/请求语/语气词归一后精确匹配,拿不准一律返回 null(当聊天处理,绝不乱执行)。
 * 执行层(Rust run_shortcut)只认 SHORTCUT_ACTIONS 枚举;open_app 的目标由桌面按 config 白名单校验。
 * @author ZHANGYU1507
 * @date 2026-09-30
 */

/** 白名单指令 id(Rust 执行层逐字匹配;增删指令两端同步,契约测试锁死) */
export type ShortcutAction =
  | 'lock_screen'           // 锁屏(pmset displaysleepnow)
  | 'open_settings'         // 打开团子设置窗
  | 'open_history'          // 打开足迹窗(内部 history id 不变)
  | 'open_system_settings'  // 打开 macOS 系统设置
  | 'sleep'                 // 哄电脑睡觉(pmset sleepnow,可恢复;真关机已下架,见病例 003)
  | 'open_app';             // 打开常用 App(config.json shortcuts.apps 白名单)

/** 全部指令 id(契约测试/遍历用;新增指令必须同步这里与 main.rs) */
export const SHORTCUT_ACTIONS: readonly ShortcutAction[] = [
  'lock_screen', 'open_settings', 'open_history', 'open_system_settings', 'sleep', 'open_app',
];

/**
 * 需要 Rust 执行层落地的指令(与 main.rs run_shortcut 的 match 分支一一对应,契约测试锁死)。
 * open_settings/open_history 是桌面内开窗动作,不过桥。
 */
export const RUST_SHORTCUT_ACTIONS: readonly ShortcutAction[] = [
  'lock_screen', 'open_system_settings', 'sleep', 'open_app',
];

/** 识别结果;open_app 带白名单解析后的昵称(appId)与 macOS 应用名(appName) */
export type ShortcutMatch =
  | { action: Exclude<ShortcutAction, 'open_app'> }
  | { action: 'open_app'; appId: string; appName: string };

/**
 * 归一化:剥称呼前缀(团子/团团/tuanzi)、请求语(帮我/给我/麻烦/请)、句尾语气标点。
 * 剥完再精确匹配——「锁屏是怎么实现的」这类讨论剥完仍不是精确指令,自然落空(R6)。
 */
function normalize(text: string): string {
  return text
    .trim()
    .replace(/^(?:@?(?:团子|团团)|@?tuanzi)[,,\s]*/iu, '')
    .replace(/^(?:帮我|给我|麻烦你?|请)/u, '')
    .replace(/[。!??~…\s]+$/u, '')
    .trim();
}

/**
 * 聊天文本 → 白名单指令。
 * @param text 用户原话(聊天窗/CLI 均可,称呼前缀自动剥)
 * @param apps App 昵称白名单(config.json 的 shortcuts.apps:昵称 → macOS 应用名);缺省空 = 不认识任何 App
 * @returns 命中返回指令;拿不准返回 null(当聊天)
 */
export function matchShortcut(text: string, apps: Record<string, string> = {}): ShortcutMatch | null {
  const t = normalize(text);
  if (!t) return null;
  if (/^(?:去)?锁(?:个|一下)?屏[吧呀呢]?$/u.test(t)) return { action: 'lock_screen' };
  // 哄电脑睡觉(病例 003:真关机/重启已下架——macOS 协作式关机会被挂起的 App 卡死,无干净的无 sudo 方案)
  if (/^(?:哄电脑)?(?:睡个?觉|睡眠)$/u.test(t)) return { action: 'sleep' };
  // 系统设置先于团子设置匹配,防「打开系统设置」被「设置」截胡
  if (/^(?:打开)?系统(?:偏好)?设置$/u.test(t)) return { action: 'open_system_settings' };
  if (/^(?:打开|开)?(?:团子)?设置$/u.test(t)) return { action: 'open_settings' };
  // 「足迹」为 2026-11-19 用户定名;旧「记录 / 聊天记录」指令继续兼容。
  if (/^(?:(?:打开|看看|看下)?(?:聊天)?记录|(?:打开|看看|看下)?(?:团子)?足迹)$/u.test(t)) {
    return { action: 'open_history' };
  }
  // 打开 App:昵称精确命中,或 动词+昵称;昵称只在白名单里认
  if (Object.prototype.hasOwnProperty.call(apps, t)) {
    return { action: 'open_app', appId: t, appName: apps[t]! };
  }
  const m = /^(?:打开|开一下|开|启动)([^\s]{1,20})$/u.exec(t);
  if (m && Object.prototype.hasOwnProperty.call(apps, m[1]!)) {
    return { action: 'open_app', appId: m[1]!, appName: apps[m[1]!]! };
  }
  return null;
}

/**
 * CLI 通路的「打开X」粗识别:hook 不读 config,只提取目标原名,
 * 白名单校验归桌面(config 的所有者)。动词必须有(光说「微信」不算,聊天概率太高)。
 * @returns 目标原名(≤20 字);不算指令返回 null
 */
export function matchOpenAppTarget(text: string): string | null {
  const t = normalize(text);
  const m = /^(?:打开|开一下|开|启动)([^\s]{1,20})$/u.exec(t);
  return m?.[1] ?? null;
}

/** shortcuts.jsonl 一行(CLI → 桌面的快捷指令请求) */
export interface ShortcutLine {
  action: ShortcutAction;
  ts: number;
  /** open_app 的目标原名(昵称或应用名;桌面按 config 白名单二次校验) */
  target?: string;
}

/** shortcuts.jsonl 行解析:action 白名单校验,事件行/脏行/未知 action 一律 null */
export function parseShortcutLine(line: string): ShortcutLine | null {
  if (!line.trim()) return null;
  try {
    const v = JSON.parse(line) as { type?: unknown; ts?: unknown; meta?: Record<string, unknown> };
    if (v.type !== 'shortcut_request' || typeof v.ts !== 'number') return null;
    const action = v.meta?.action;
    if (typeof action !== 'string' || !SHORTCUT_ACTIONS.includes(action as ShortcutAction)) return null;
    const target = typeof v.meta?.target === 'string' ? v.meta.target : undefined;
    return { action: action as ShortcutAction, ts: v.ts, target };
  } catch {
    return null;
  }
}
