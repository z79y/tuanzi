/**
 * UserPromptSubmit hook:用户喊「团子」时注入团子人格+状态,并记一次 chat 事件
 * F6:喊团子 + 命中快捷指令 → 写 shortcuts.jsonl(桌面消费执行),注入回执上下文
 * 普通 prompt 也刷新会话活动并补唤醒;不喊团子的消息静默放行(零输出 exit 0)
 * @author ZHANGYU1507
 * @date 2026-09-19
 */
import { buildPersonaPrompt, isAddressingPet, matchShortcut, matchOpenAppTarget, CHAT_TEXT_MAX } from '@tuanzi/core';
import { appendEventLine, appendShortcutLine, readStdinJson, silentMain, touchSession } from './hook-kit';
import { readPetState } from './state-read';
import { ensureDesktopAwakeOnActivity } from './activity-wake';

async function main(): Promise<void> {
  const now = Date.now();
  const payload = await readStdinJson();
  // 普通用户 prompt 同样证明终端活跃;必须放在「没喊团子」早退之前。嵌套大脑由 touchSession 自激闸拦截。
  const sessionId = typeof payload.session_id === 'string' ? payload.session_id : undefined;
  await touchSession(sessionId, now);
  await ensureDesktopAwakeOnActivity(sessionId);
  const prompt = typeof payload.prompt === 'string' ? payload.prompt : '';
  if (!isAddressingPet(prompt)) return; // 没喊团子:静默放行

  // 聊天也是互动:心情 +10 交给状态机(冷却/上限由 core 把关);注入原话与事件同一截断,保证对称
  const text = prompt.slice(0, CHAT_TEXT_MAX);
  await appendEventLine({ type: 'chat', ts: now, meta: { text } });

  // F6 快捷指令:喊团子 + 命中白名单 → 进指令通道(hook 不读 config,App 白名单校验归桌面)
  const sc = matchShortcut(prompt);
  const appTarget = sc ? null : matchOpenAppTarget(prompt);
  if (sc || appTarget) {
    await appendShortcutLine(
      sc
        ? { action: sc.action, target: sc.action === 'open_app' ? sc.appName : undefined, ts: now }
        : { action: 'open_app', target: appTarget!, ts: now },
    );
    // 回执:hook fire-and-forget 等不了桌面执行结果,让宿主模型转达一句「收到」;
    // 明确禁工具——「锁屏」不是给 CLI 的 shell 指令
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        additionalContext:
          '(系统:用户通过「团子」触发了桌面快捷指令,桌面端几秒内执行;高危指令(关机/重启)桌面会拒办并引导到聊天窗确认。' +
          '请用一句团子口吻转达「收到,马上去办」,不要调用任何工具,不要自己执行命令。)',
      },
    }));
    return;
  }

  const state = await readPetState(now);
  if (!state) return; // 还没出生:不注入(session-start 的提醒已够)
  const additionalContext = buildPersonaPrompt({
    state, trigger: { kind: 'chat', text }, now,
  });
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext },
  }));
}

silentMain(main);
