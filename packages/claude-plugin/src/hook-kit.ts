/**
 * hook 进程小工具:读 stdin、追加事件行、静默兜底
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { appendFile, mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { EventLine, serializeEventLine, toPetEvent, countActive, parseShortcutLine } from '@tuanzi/core';

/** 状态目录;测试可用 TUANZI_HOME 隔离,不碰真实 ~/.tuanzi */
export const TUANZI_DIR = process.env.TUANZI_HOME ?? join(homedir(), '.tuanzi');
export const EVENTS_FILE = join(TUANZI_DIR, 'events.jsonl');
/** 会话目录:每会话一个文件(sessionId 命名),并发会话互不覆盖 */
export const SESSIONS_DIR = join(TUANZI_DIR, 'sessions');
/** 旧版单例会话文件(读兜底用,新会话不再写) */
export const LEGACY_SESSION_FILE = join(TUANZI_DIR, 'session.json');

/** 会话起点文件路径;无 sessionId 回落 unknown(并发防护只对带 id 的会话生效) */
export function sessionFile(sessionId?: string | null): string {
  return join(SESSIONS_DIR, `${sessionId || 'unknown'}.json`);
}

/** 会话档超龄判定(F2):超过此时长无活动 = 进程早死,SessionStart 顺手扫掉 */
export const SESSION_STALE_MS = 24 * 3_600_000;

/** 会话档里的活动时间:lastActiveAt(心跳)优先,旧格式回落 startedAt;都缺返回 null */
function activityOf(v: { startedAt?: unknown; lastActiveAt?: unknown }): number | null {
  if (typeof v.lastActiveAt === 'number') return v.lastActiveAt;
  return typeof v.startedAt === 'number' ? v.startedAt : null;
}

/**
 * 会话活动心跳(F2):PostToolUse/Stop 时刷新 lastActiveAt。
 * read-modify-write 保留 startedAt(SessionEnd 算时长靠它);无档补建(残缺会话);
 * 任何失败静默——心跳是锦上添花,绝不阻塞 hook;TUANZI_BRAIN_CALL 嵌套大脑会话直接跳过。
 * @param sessionId 会话 id(hook payload 的 session_id);缺省直接跳过
 * @param now       心跳时刻 ms epoch
 * @param dir       会话目录(测试注入隔离)
 */
export async function touchSession(
  sessionId?: string,
  now: number = Date.now(),
  dir: string = SESSIONS_DIR,
): Promise<void> {
  if (!sessionId || process.env.TUANZI_BRAIN_CALL) return;
  try {
    let startedAt: number | null = null;
    try {
      const v = JSON.parse(await readFile(join(dir, `${sessionId}.json`), 'utf8')) as { startedAt?: number };
      startedAt = typeof v.startedAt === 'number' ? v.startedAt : null;
    } catch {
      // 无档/坏档:startedAt 留空补建
    }
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, `${sessionId}.json`),
      JSON.stringify({ sessionId, startedAt, lastActiveAt: now }),
      'utf8',
    );
  } catch {
    // 静默(见函数注释)
  }
}

/**
 * 活跃会话数(F2):sessions 目录里窗口内有活动的档数。
 * 目录不存在/读取失败返回 0——感知是增强,挂了不挡任何主流程。
 * @param windowMs 活跃窗口(DEFAULT_CONFIG.activeSessionWindowMs)
 */
export async function countActiveSessions(
  windowMs: number,
  now: number = Date.now(),
  dir: string = SESSIONS_DIR,
): Promise<number> {
  try {
    const files = await readdir(dir);
    const stamps: number[] = [];
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      try {
        const v = JSON.parse(await readFile(join(dir, f), 'utf8')) as { startedAt?: number; lastActiveAt?: number };
        const t = activityOf(v);
        if (t !== null) stamps.push(t);
      } catch {
        // 坏档跳过
      }
    }
    return countActive(stamps, now, windowMs);
  } catch {
    return 0;
  }
}

/**
 * 扫掉僵硬会话档(超 SESSION_STALE_MS 无活动 = 进程早死没来得及走 SessionEnd;不扫越攒越多)。
 * @returns 清理掉的档数
 */
export async function sweepStaleSessions(
  olderThanMs: number,
  now: number = Date.now(),
  dir: string = SESSIONS_DIR,
): Promise<number> {
  try {
    const files = await readdir(dir);
    let removed = 0;
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      try {
        const v = JSON.parse(await readFile(join(dir, f), 'utf8')) as { startedAt?: number; lastActiveAt?: number };
        const t = activityOf(v);
        if (t !== null && now - t > olderThanMs) {
          await rm(join(dir, f), { force: true });
          removed += 1;
        }
      } catch {
        // 坏档一并清掉(内容都读不出,留着无用)
        await rm(join(dir, f), { force: true }).catch(() => {});
        removed += 1;
      }
    }
    return removed;
  } catch {
    return 0;
  }
}

/** 读完整 stdin JSON(hook 契约) */
export function readStdinJson(): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let buf = '';
    process.stdin.on('data', (c: Buffer) => (buf += c.toString()));
    // stdin 出错同样降级空 payload:堵住唯一绕过 exit-0 保证的路径(resolve 幂等,'end' 后到无副作用)
    process.stdin.on('error', () => resolve({}));
    process.stdin.on('end', () => {
      try {
        resolve(JSON.parse(buf) as Record<string, unknown>);
      } catch {
        resolve({}); // 坏输入当空 payload,绝不抛
      }
    });
  });
}

/** 追加一行到 events.jsonl(单行 <4KB,POSIX append 原子) */
export async function appendEventLine(line: EventLine): Promise<void> {
  // 防自激回声:桌面 claude-code 大脑 spawn 的嵌套会话带 TUANZI_BRAIN_CALL 标记
  // (run_claude_code 注入)——团子自己的「说话」不许回流成新事件,否则越说越起劲
  if (process.env.TUANZI_BRAIN_CALL) return;
  const event = toPetEvent(line);
  if (!event) return; // 不允许坏数据进总线
  await mkdir(TUANZI_DIR, { recursive: true });
  await appendFile(EVENTS_FILE, serializeEventLine(event, line.ts) + '\n', 'utf8');
}

/** F6 快捷指令文件(CLI → 桌面;与状态机事件分文件,互不污染) */
export const SHORTCUTS_FILE = join(TUANZI_DIR, 'shortcuts.jsonl');

/**
 * 追加一条快捷指令请求(F6):action 白名单校验(shortcuts.ts 单一来源),非法静默丢。
 * 同样带防自激闸(嵌套大脑会话不许往指令通道写)。
 */
export async function appendShortcutLine(line: { action: string; target?: string; ts: number }): Promise<void> {
  if (process.env.TUANZI_BRAIN_CALL) return;
  const parsed = parseShortcutLine(JSON.stringify({ type: 'shortcut_request', ts: line.ts, meta: { action: line.action, target: line.target } }));
  if (!parsed) return; // 白名单外的 action 不进通道
  await mkdir(TUANZI_DIR, { recursive: true });
  await appendFile(SHORTCUTS_FILE, JSON.stringify({ type: 'shortcut_request', ts: line.ts, meta: { action: parsed.action, target: parsed.target } }) + '\n', 'utf8');
}

/** hook 入口统一兜底:任何异常静默 exit 0,绝不阻塞 CLI */
export function silentMain(fn: () => Promise<void>): void {
  fn().catch(() => {}).finally(() => process.exit(0));
}
