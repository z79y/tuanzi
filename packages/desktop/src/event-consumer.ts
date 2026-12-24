/**
 * 事件消费器:rename-drain 排干 events.jsonl(状态机事件)与 shortcuts.jsonl(F6 快捷指令)
 * 启动先恢复崩溃遗留的 events/shortcuts drain，再处理对应新文件，避免旧记录搁浅或被覆盖。
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { readTextFile, rename, remove, exists, BaseDirectory } from '@tauri-apps/plugin-fs';
import { parseEventLine, toPetEvent, PetEvent, parseShortcutLine, ShortcutLine } from '@tuanzi/core';
import { RENAME_OPTS } from './tauri-store';

const EVENTS = '.tuanzi/events.jsonl';
const DRAIN = '.tuanzi/events.drain.jsonl';
/** F6:CLI 喊团子办事的指令通道(与状态机事件分文件,互不污染) */
const SHORTCUTS = '.tuanzi/shortcuts.jsonl';
const SHORTCUTS_DRAIN = '.tuanzi/shortcuts.drain.jsonl';
const OPTS = { baseDir: BaseDirectory.Home };

/** 可注入的 plugin-fs 端口；崩溃恢复测试用内存文件模拟 rename、append 与读取失败. */
export interface EventConsumerFsPorts {
  readTextFile: typeof readTextFile;
  rename: typeof rename;
  remove: typeof remove;
  exists: typeof exists;
}

const DEFAULT_PORTS: EventConsumerFsPorts = { readTextFile, rename, remove, exists };

/**
 * 纯逻辑:文本 → 逐行解析 → 喂给 apply;返回成功消费条数。
 * 脏行/未知类型静默跳过(协议向前兼容)。
 * ts 透传事件自带时间戳:离线积压按事件时间回放,防刷窗口锚定事件时间(R9)。
 */
export function consumeText(text: string, apply: (e: PetEvent, ts: number) => void): number {
  let consumed = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const parsed = parseEventLine(line);
    const event = parsed && toPetEvent(parsed);
    if (event) {
      apply(event, parsed.ts);
      consumed += 1;
    }
  }
  return consumed;
}

/** 纯逻辑:shortcuts.jsonl 文本 → 逐行解析(白名单校验在 parseShortcutLine)→ 喂 apply */
export function consumeShortcutText(text: string, apply: (l: ShortcutLine) => void): number {
  let consumed = 0;
  for (const line of text.split('\n')) {
    const parsed = parseShortcutLine(line);
    if (parsed) {
      apply(parsed);
      consumed += 1;
    }
  }
  return consumed;
}

/** 孤儿恢复结果；ok=false 时必须停止本轮，不能用新 events 覆盖未读 drain。 */
type OrphanRecovery = { ok: true; text: string | null } | { ok: false };

/**
 * 读取并清理上次崩溃留下的 drain；文本在成功 remove 后才交给调用方消费。
 * 若读取或删除失败，文件原样保留，下次启动重试，本轮不消费以避免重复。
 *
 * @param drainPath 待恢复的隔离文件路径
 * @param ports 文件系统端口
 * @returns ok=true 时 text 为孤儿全文或 null(无孤儿)；ok=false 表示恢复失败
 */
async function recoverOrphanDrain(
  drainPath: string,
  ports: EventConsumerFsPorts,
): Promise<OrphanRecovery> {
  try {
    if (!(await ports.exists(drainPath, OPTS))) return { ok: true, text: null };
    const text = await ports.readTextFile(drainPath, OPTS);
    await ports.remove(drainPath, OPTS);
    return { ok: true, text };
  } catch (err) {
    console.warn('[tuanzi] orphan event drain recovery failed; retry next drain', err);
    return { ok: false };
  }
}

/**
 * 排干一个 jsonl 文件。
 * NOTE(rename-drain 零丢失):先把原文件原子改名成 drain 文件再读——
 * drain 期间生产者的 append 会因原路径不存在而 O_CREAT 一个新文件,
 * 新行绝不混进本次读取,无需 cursor、无需锁。
 * @param path 生产者持续 append 的原路径
 * @param drainPath 本次消费的隔离路径
 * @param ports 文件系统端口
 * @returns 文件全文;不存在或本轮安全失败返回 null
 */
async function drainFile(
  path: string,
  drainPath: string,
  ports: EventConsumerFsPorts = DEFAULT_PORTS,
): Promise<string | null> {
  try {
    await ports.rename(path, drainPath, RENAME_OPTS);
  } catch {
    return null; // ENOENT(没有文件)是常态；其他错误同样不消费不明状态
  }
  let text = '';
  try {
    text = await ports.readTextFile(drainPath, OPTS);
  } catch (err) {
    // 保留 DRAIN 下次走孤儿恢复；若生产者已重建原路径，还原 rename 会覆盖并发新事件。
    console.warn('[tuanzi] drain read failed; leave it for orphan recovery', err);
    return null;
  }
  try {
    await ports.remove(drainPath, OPTS);
  } catch (err) {
    // 删除失败就保留 drain 且本轮不消费；下次恢复重试，避免消费后残留造成重复。
    console.warn('[tuanzi] drain cleanup failed; defer consumption', err);
    return null;
  }
  return text;
}

/**
 * 排干 events.jsonl：先恢复并消费孤儿，再正常排干生产者新文件。
 * 孤儿处理期间的新 append 留在 EVENTS，会被随后的 rename 捕获；rename 后的 append 留下一轮。
 *
 * @param apply 状态机统一入口，出生下界与 journal 去重由该入口负责
 * @param ports 可替换文件系统端口
 * @returns 本轮成功消费的总条数
 */
export async function drainEvents(
  apply: (e: PetEvent, ts: number) => void,
  ports: EventConsumerFsPorts = DEFAULT_PORTS,
): Promise<number> {
  const recovered = await recoverOrphanDrain(DRAIN, ports);
  if (!recovered.ok) return 0;
  const recoveredCount = recovered.text === null ? 0 : consumeText(recovered.text, apply);
  const text = await drainFile(EVENTS, DRAIN, ports);
  return recoveredCount + (text === null ? 0 : consumeText(text, apply));
}

/**
 * 排干 shortcuts.jsonl：与状态事件共用孤儿恢复和并发新文件编排，避免 F6 指令搁浅或被覆盖。
 * @param apply 快捷指令统一处理入口
 * @param ports 可替换文件系统端口
 * @returns 本轮成功消费的快捷指令条数
 */
export async function drainShortcuts(
  apply: (l: ShortcutLine) => void,
  ports: EventConsumerFsPorts = DEFAULT_PORTS,
): Promise<number> {
  const recovered = await recoverOrphanDrain(SHORTCUTS_DRAIN, ports);
  if (!recovered.ok) return 0;
  const recoveredCount = recovered.text === null ? 0 : consumeShortcutText(recovered.text, apply);
  const text = await drainFile(SHORTCUTS, SHORTCUTS_DRAIN, ports);
  return recoveredCount + (text === null ? 0 : consumeShortcutText(text, apply));
}
