/**
 * 老终端活动补唤醒:桌面退出后,无需重开 Claude 会话即可由后续真实活动重新拉起。
 * 复用 wakeDesktop 的心跳身份核验、autoWake 开关与 wake.lock 多终端互斥。
 *
 * @author ZHANGYU1507
 * @date 2026-12-03
 */
import { readPluginConfig } from './config-read';
import { wakeDesktop } from './wake';

/**
 * 在真实用户会话活动后确保桌面存活;嵌套大脑和无会话 ID 的残缺 hook 不算用户活动。
 *
 * @param sessionId 当前 hook 的会话 ID;缺失时跳过
 * @returns 检查或补唤醒完成后 resolve;任何失败静默,不阻断原 hook
 */
export async function ensureDesktopAwakeOnActivity(sessionId?: string): Promise<void> {
  if (!sessionId || process.env.TUANZI_BRAIN_CALL) return;
  try {
    const config = await readPluginConfig();
    if (config.autoWake) await wakeDesktop(config.repoPath);
  } catch {
    // 补唤醒是增强通路,配置或进程探测故障不得影响终端正常工作。
  }
}
