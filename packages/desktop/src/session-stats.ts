/**
 * 桌面端活跃会话读取(F2):枚举 ~/.tuanzi/sessions 档,按活动时间窗口计数。
 * 计数口径在 core(countActive),本文件只是 tauri fs 取数层(插件侧 node fs 是同源另一实现)。
 * 目录不存在是确定的 0;权限/I/O 失败返回 null(感知是增强,挂了不挡聊天)——调用方据此省略 env 注入,不造「0 个」的假数据。
 * @author ZHANGYU1507
 * @date 2026-09-30
 */
import { readDir, readTextFile, exists, BaseDirectory } from '@tauri-apps/plugin-fs';
import { countActive, DEFAULT_CONFIG } from '@tuanzi/core';

const SESSIONS_DIR = '.tuanzi/sessions';
const OPTS = { baseDir: BaseDirectory.Home };

/**
 * @param now 判定时刻(默认实时)
 * @returns 活跃会话数;目录不存在返回 0,权限/I/O 读取失败返回 null
 */
export async function readActiveSessionCount(now: number = Date.now()): Promise<number | null> {
  try {
    // 自动退出必须区分「从未有会话」和「读不出来」:前者是确定的 0,后者只能保持未知。
    if (!await exists(SESSIONS_DIR, OPTS)) return 0;
    const entries = await readDir(SESSIONS_DIR, OPTS);
    const stamps: number[] = [];
    for (const e of entries) {
      if (!e.isFile || !e.name.endsWith('.json')) continue;
      try {
        const v = JSON.parse(await readTextFile(`${SESSIONS_DIR}/${e.name}`, OPTS)) as {
          startedAt?: number;
          lastActiveAt?: number;
        };
        // 活动时间:lastActiveAt(心跳)优先,旧格式档回落 startedAt
        const t = typeof v.lastActiveAt === 'number' ? v.lastActiveAt
          : typeof v.startedAt === 'number' ? v.startedAt : null;
        if (t !== null) stamps.push(t);
      } catch {
        // 坏档跳过
      }
    }
    return countActive(stamps, now, DEFAULT_CONFIG.activeSessionWindowMs);
  } catch {
    return null;
  }
}
