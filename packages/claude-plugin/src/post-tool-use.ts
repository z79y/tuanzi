/**
 * PostToolUse/PostToolUseFailure hook:Bash/Edit/Write/MultiEdit → 协议事件行 + 会话活动心跳(F2) + 桌面补唤醒;任何异常静默
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { readStdinJson, appendEventLine, silentMain, touchSession } from './hook-kit';
import { payloadToEvent } from './payload-map';
import { ensureDesktopAwakeOnActivity } from './activity-wake';

async function main(): Promise<void> {
  const payload = await readStdinJson();
  const line = payloadToEvent(payload, Date.now());
  if (line) await appendEventLine(line);
  // F2 活动心跳:有工具活动 = 这个终端活着(活跃窗口判定靠它)
  const sessionId = typeof payload.session_id === 'string' ? payload.session_id : undefined;
  await touchSession(sessionId);
  await ensureDesktopAwakeOnActivity(sessionId);
}

silentMain(main);
