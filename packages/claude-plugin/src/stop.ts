/**
 * Stop hook:回合结束 → turn_end(XP 在状态机里结算) + 会话活动心跳(F2) + 桌面补唤醒
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { appendEventLine, readStdinJson, silentMain, touchSession } from './hook-kit';
import { ensureDesktopAwakeOnActivity } from './activity-wake';

async function main(): Promise<void> {
  const payload = await readStdinJson();
  await appendEventLine({ type: 'turn_end', ts: Date.now() });
  // F2 活动心跳:回合结束也是活动(纯问答回合没有 PostToolUse,靠它续命)
  const sessionId = typeof payload.session_id === 'string' ? payload.session_id : undefined;
  await touchSession(sessionId);
  await ensureDesktopAwakeOnActivity(sessionId);
}

silentMain(main);
