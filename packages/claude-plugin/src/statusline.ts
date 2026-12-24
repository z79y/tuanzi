/**
 * Claude Code statusLine command:读 stdin 的 context_window + 团子状态文件,输出单行状态栏
 * @author ZHANGYU1507
 * @date 2026-11-09
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readStdinJson, silentMain, TUANZI_DIR } from './hook-kit';
import { findMemoReminder, memoStatusReminderLine } from '@tuanzi/core';
import { renderStatusLine } from './statusline-view';
import { isDesktopRunning } from './wake';

/**
 * 只读 memos.json 并生成当前提醒；插件不写备忘、不删除已提醒，仍由桌面端单写。
 * @param now 当前时间(ms epoch)
 * @returns 提前 5 分钟内或到期未播报的短提醒;缺失、损坏或无到期事项返回 undefined
 */
async function readMemoReminder(now: number): Promise<string | undefined> {
  try {
    const value: unknown = JSON.parse(await readFile(join(TUANZI_DIR, 'memos.json'), 'utf8'));
    const memo = findMemoReminder(value, now);
    return memo ? memoStatusReminderLine(memo, now) : undefined;
  } catch {
    return undefined;
  }
}

/** 桌面未启动时显示沉睡标识；状态文件未生成或读取失败不阻塞 Claude Code 底栏 */
async function main(): Promise<void> {
  const payload = await readStdinJson();
  let baseStatus = '';
  try {
    baseStatus = await readFile(join(TUANZI_DIR, 'statusline.txt'), 'utf8');
  } catch {
    // statusline.txt 由桌面端惰性生成,缺失属于正常状态
  }
  // NOTE: 状态栏只做轻量活性展示；实际唤醒与杀树仍走 repoRoot + ps 强身份核验。
  const desktopAwake = await isDesktopRunning(join(TUANZI_DIR, 'desktop.json'));
  const memoReminder = await readMemoReminder(Date.now());
  process.stdout.write(renderStatusLine(baseStatus, payload, desktopAwake, memoReminder));
}

silentMain(main);
