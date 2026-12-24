/**
 * SessionEnd hook:算会话时长 → session_end{durationMin};清理本会话的起点文件
 * 会话文件按 sessionId 分存(并发会话互不踩踏);读不到按 0 计,不阻塞
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { readFile, rm } from 'node:fs/promises';
import { appendEventLine, readStdinJson, silentMain, sessionFile, LEGACY_SESSION_FILE } from './hook-kit';

/** 读会话起点:先找 sessions/<id>.json,再兜底旧版单例 session.json(升级期在途会话保护) */
async function readStartedAt(sessionId?: string): Promise<number | null> {
  const candidates = [sessionFile(sessionId), LEGACY_SESSION_FILE];
  for (const f of candidates) {
    try {
      const s = JSON.parse(await readFile(f, 'utf8')) as { startedAt?: number };
      if (typeof s.startedAt === 'number') return s.startedAt;
    } catch {
      // 文件不存在/损坏:试下一个候选
    }
  }
  return null;
}

async function main(): Promise<void> {
  const now = Date.now();
  const payload = await readStdinJson();
  const sessionId = typeof payload.session_id === 'string' ? payload.session_id : undefined;

  const startedAt = await readStartedAt(sessionId);
  const durationMin = startedAt === null ? 0 : Math.max(0, Math.round((now - startedAt) / 60_000));
  await appendEventLine({ type: 'session_end', ts: now, meta: { durationMin } });
  // 只清本会话的文件 + 顺手清旧版单例(若正好命中);别的会话文件不动
  await rm(sessionFile(sessionId), { force: true }).catch(() => {});
  await rm(LEGACY_SESSION_FILE, { force: true }).catch(() => {});
}

silentMain(main);
