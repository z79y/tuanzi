/**
 * SessionStart hook:追加 session_start 事件 + 记录会话起点 + 输出团子状态上下文
 * + 唤醒桌面本体(autoWake 开启且桌面没跑时 detached 拉起,首次编译补上下文提示)
 * @author ZHANGYU1507
 * @date 2026-09-20
 */
import { writeFile, mkdir, access } from 'node:fs/promises';
import { join } from 'node:path';
import { buildPersonaPrompt, buildSetupPrompt, WAKE_HATCHING_HINT, WAKE_PEER_STARTING_HINT, WAKE_STARTING_HINT, DEFAULT_CONFIG } from '@tuanzi/core';
import { readStdinJson, appendEventLine, silentMain, SESSIONS_DIR, sessionFile, countActiveSessions, sweepStaleSessions, SESSION_STALE_MS } from './hook-kit';
import { readPetState } from './state-read';
import { readPluginConfig } from './config-read';
import { wakeDesktop } from './wake';
import { discoverRepoRoot } from './repo-discovery';
import { checkEnvironment } from './preflight';

/** 该仓库的 desktop 是否从未编译过(src-tauri/target 不存在 = 首次 tauri dev 要数分钟) */
async function needsFirstCompile(repoRoot: string | null): Promise<boolean> {
  if (!repoRoot) return false;
  try {
    await access(join(repoRoot, 'packages/desktop/src-tauri/target'));
    return false;
  } catch {
    return true;
  }
}

async function main(): Promise<void> {
  const now = Date.now();
  const payload = await readStdinJson();

  // 1. 追加 session_start 事件
  await appendEventLine({ type: 'session_start', ts: now });

  // 2. 记录会话起点(SessionEnd 算时长用;按 sessionId 分文件,并发会话互不覆盖)
  //    防幻影:嵌套大脑会话(TUANZI_BRAIN_CALL)不建档——它 30min 内会污染 F2 活跃计数
  const sessionId = typeof payload.session_id === 'string' ? payload.session_id : undefined;
  if (!process.env.TUANZI_BRAIN_CALL) {
    await mkdir(SESSIONS_DIR, { recursive: true });
    await writeFile(
      sessionFile(sessionId),
      JSON.stringify({ sessionId: sessionId ?? null, startedAt: now }),
      'utf8',
    );
    // F2:顺手扫僵硬会话档(超龄无活动 = 进程早死),再数活跃(本档刚建,计数含本会话)
    await sweepStaleSessions(SESSION_STALE_MS, now);
  }
  const activeSessions = await countActiveSessions(DEFAULT_CONFIG.activeSessionWindowMs, now);

  // 3. 读 state 生成上下文(只读不写;结算只在内存里算,写回权归 desktop)
  //    F2 实事注入:活跃终端数进 persona,借壳人格被问「几个终端」能照实答
  const s = await readPetState(now);
  // 未出生:先跑环境自检,带检测结果引导 Claude 帮忙装;桌面源码缺失(独立分发)退回简单提示
  let context = s
    ? buildPersonaPrompt({ state: s, trigger: { kind: 'greeting' }, now, env: { activeSessions } })
    : buildSetupPrompt(checkEnvironment());

  // 4. 唤醒桌面本体:autoWake=false 跳过;找不到仓库/拉起失败一律静默(不挡会话)
  const config = await readPluginConfig();
  if (config.autoWake) {
    const result = await wakeDesktop(config.repoPath);
    if (result === 'spawned' || result === 'preparing') {
      const wakeLine = result === 'preparing' || (await needsFirstCompile(await discoverRepoRoot(config.repoPath)))
        ? WAKE_HATCHING_HINT
        : WAKE_STARTING_HINT;
      // 未出生且已自动拉起:换掉「请手动 npm run dev」的提示,避免与拉起动作矛盾
      context = s ? `${context}\n${wakeLine}` : wakeLine;
    } else if (result === 'starting') {
      // REQ-019:另一个终端已领到拉起锁,本会话不重复拉起,只提示团子正在路上
      context = s ? `${context}\n${WAKE_PEER_STARTING_HINT}` : WAKE_PEER_STARTING_HINT;
    }
  }

  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context },
  }));
}

silentMain(main);
