#!/usr/bin/env node
/**
 * 团子 statusLine 固定路径启动器:自动解析插件缓存里版本号最高的 statusline.mjs 并执行。
 * 用途:~/.claude/settings.json 的 statusLine 只配这个脚本一次,插件升级后无需改路径。
 * 安装:cp 本文件 ~/.claude/tuanzi/statusline.mjs
 *   "statusLine": { "type": "command", "command": "node \"$HOME/.claude/tuanzi/statusline.mjs\"" }
 */
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';

const versionsDir = join(homedir(), '.claude', 'plugins', 'cache', 'tuanzi', 'tuanzi');

/** 按数字段比较版本目录名,避免字典序把 0.10.0 排到 0.9.0 前面 */
function compareVersions(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

let entries = [];
try {
  entries = readdirSync(versionsDir).filter((d) => /^\d+\.\d+\.\d+/.test(d));
} catch {
  process.exit(0); // 插件未安装:状态栏留空,不报错刷屏
}
const latest = entries.sort(compareVersions).at(-1);
if (!latest) process.exit(0);

const script = join(versionsDir, latest, 'dist', 'statusline.mjs');
if (!existsSync(script)) process.exit(0);

// stdio 继承:Claude Code 喂进来的 stdin JSON 原样转交给真正的 statusline
const result = spawnSync(process.execPath, [script], { stdio: 'inherit' });
process.exit(result.status ?? 0);
