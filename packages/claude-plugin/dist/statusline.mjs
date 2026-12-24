// src/statusline.ts
import { readFile as readFile2 } from "node:fs/promises";
import { join as join3 } from "node:path";

// src/hook-kit.ts
import { homedir } from "node:os";
import { join } from "node:path";

// ../core/src/types.ts
var DEFAULT_CONFIG = {
  satietyDecayPerHour: 1,
  moodDecayPerHour: 1,
  healthDecayPerHour: 2,
  healthRegenPerHour: 2,
  feedSatiety: 30,
  feedDailyLimit: 3,
  petMood: 3,
  petCooldownMs: 6e4,
  spinSpeechCooldownMs: 6e4,
  chatMood: 10,
  chatCooldownMs: 36e5,
  sickThreshold: 50,
  reviveValue: 50,
  xpPerLevelFactor: 20,
  conditionGreatThreshold: 70,
  conditionBadThreshold: 30,
  moodHappyThreshold: 60,
  claudeCodeTimeoutMs: 3e4,
  xpSessionStartDaily: 5,
  xpCodeLinesPer: 10,
  xpCodeMaxPerEvent: 5,
  xpBuildTest: 3,
  xpTurnEnd: 1,
  xpSessionEndLong: 10,
  sessionEndLongMin: 120,
  codeMood: 1,
  buildTestMood: 3,
  commandFailMoodCost: 2,
  satietyWarnThreshold: 60,
  satietySosThreshold: 10,
  autoSpeechBudgetMs: 6e5,
  activeSessionWindowMs: 18e5,
  autoExitIdleMs: 36e5,
  boredYawnMs: 27e5,
  boredNudgeMs: 54e5,
  memoReminderLeadMs: 3e5,
  bubbleHoldMs: 5e3,
  shellConfirmMs: 6e4,
  memoryRecentLimit: 3,
  memoryCompanionDays: [7, 30],
  memorySessionMilestones: [10, 30, 100],
  companionCodingDays: 3,
  companionBuildTestSuccesses: 3,
  companionFocusCompletions: 1
};

// ../core/src/protocol.ts
function serializeEventLine(event, now) {
  const { type, ...rest } = event;
  const line = { type, ts: now };
  if (Object.keys(rest).length > 0) line.meta = rest;
  return JSON.stringify(line);
}
var PROTOCOL_FIXTURES = [
  serializeEventLine({ type: "feed" }, 1758e9),
  serializeEventLine({ type: "pet_click" }, 1758000000001),
  serializeEventLine({ type: "revive" }, 1758000000002),
  serializeEventLine({ type: "session_start" }, 1758000000003),
  serializeEventLine({ type: "code_written", lines: 42 }, 1758000000004),
  serializeEventLine({ type: "command_result", ok: true, kind: "build_test" }, 1758000000005),
  serializeEventLine({ type: "command_result", ok: false }, 1758000000006),
  serializeEventLine({ type: "turn_end" }, 1758000000007),
  serializeEventLine({ type: "session_end", durationMin: 130 }, 1758000000008),
  serializeEventLine({ type: "chat", text: "\u56E2\u5B50\u4F60\u600E\u4E48\u770B" }, 1758000000009)
];

// ../core/src/lines.ts
function memoClock(remindAt) {
  const date = new Date(remindAt);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}
function formatMemoReminderTime(remindAt, now) {
  const target = new Date(remindAt);
  const today = new Date(now);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const day = sameDay(target, today) ? "\u4ECA\u5929" : sameDay(target, tomorrow) ? "\u660E\u5929" : `${target.getMonth() + 1}\u6708${target.getDate()}\u65E5`;
  return `${day}${memoClock(remindAt)}`;
}
function memoReminderSummary(text) {
  const chars = Array.from(text.trim());
  return chars.length <= 12 ? chars.join("") : `${chars.slice(0, 12).join("")}\u2026`;
}
function memoStatusReminderLine(memo, now) {
  const summary = memoReminderSummary(memo.text);
  if (memo.remindAt === void 0) return `\u23F0 ${summary}`;
  if (now >= memo.remindAt) return `\u23F0 \u5DF2\u5230\u671F ${summary}`;
  const time = formatMemoReminderTime(memo.remindAt, now).replace(/^今天/, "");
  return `\u23F0 ${time} ${summary}`;
}

// ../core/src/actions.ts
var PET_ACTION_IDS = [
  "spin",
  "backflip",
  "happy",
  "sad",
  "wiggle",
  "bow",
  "dance",
  "shy",
  "sneeze",
  "bubble"
];
var DEFAULT_ACTION_CONFIG = {
  doubleClickMode: "sequence",
  doubleClickOrder: [...PET_ACTION_IDS],
  testSuccess: "happy",
  testFailure: "sad"
};

// ../core/src/config.ts
var DEFAULT_TUANZI_CONFIG = {
  brain: "auto",
  // REQ-004:缺省自动嗅探,零配置上岗
  llm: null,
  skin: "blob",
  autoWake: true,
  shellTrust: false,
  boredomEnabled: true,
  autoExitEnabled: true,
  vacationMode: false,
  actions: { ...DEFAULT_ACTION_CONFIG, doubleClickOrder: [...DEFAULT_ACTION_CONFIG.doubleClickOrder] }
};

// ../core/src/memos.ts
function isTimedMemo(value) {
  if (typeof value !== "object" || value === null) return false;
  const memo = value;
  return typeof memo.id === "number" && Number.isFinite(memo.id) && typeof memo.text === "string" && memo.text.trim().length > 0 && typeof memo.remindAt === "number" && Number.isFinite(memo.remindAt) && memo.remindAt >= 0 && (memo.remindedAt === void 0 || typeof memo.remindedAt === "number" && Number.isFinite(memo.remindedAt) && memo.remindedAt >= 0);
}
function findMemoReminder(value, now, leadMs = DEFAULT_CONFIG.memoReminderLeadMs) {
  if (!Array.isArray(value) || !Number.isFinite(now)) return null;
  return value.filter(isTimedMemo).filter((memo) => memo.remindedAt === void 0 && now + leadMs >= memo.remindAt).sort((a, b) => a.remindAt - b.remindAt || a.id - b.id)[0] ?? null;
}

// src/hook-kit.ts
var TUANZI_DIR = process.env.TUANZI_HOME ?? join(homedir(), ".tuanzi");
var EVENTS_FILE = join(TUANZI_DIR, "events.jsonl");
var SESSIONS_DIR = join(TUANZI_DIR, "sessions");
var LEGACY_SESSION_FILE = join(TUANZI_DIR, "session.json");
var SESSION_STALE_MS = 24 * 36e5;
function readStdinJson() {
  return new Promise((resolve2) => {
    let buf = "";
    process.stdin.on("data", (c) => buf += c.toString());
    process.stdin.on("error", () => resolve2({}));
    process.stdin.on("end", () => {
      try {
        resolve2(JSON.parse(buf));
      } catch {
        resolve2({});
      }
    });
  });
}
var SHORTCUTS_FILE = join(TUANZI_DIR, "shortcuts.jsonl");
function silentMain(fn) {
  fn().catch(() => {
  }).finally(() => process.exit(0));
}

// src/statusline-view.ts
function asObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : null;
}
function nonNegativeNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}
function contextInputTokens(context) {
  const direct = nonNegativeNumber(context.total_input_tokens);
  if (direct !== null) return direct;
  const usage = asObject(context.current_usage);
  if (!usage) return null;
  const parts = [
    nonNegativeNumber(usage.input_tokens),
    nonNegativeNumber(usage.cache_creation_input_tokens),
    nonNegativeNumber(usage.cache_read_input_tokens)
  ].filter((value) => value !== null);
  return parts.length > 0 ? parts.reduce((sum, value) => sum + value, 0) : null;
}
function formatCompactTokens(value) {
  if (!Number.isFinite(value) || value < 0) return "0";
  if (value < 1e3) return `${Math.round(value)}`;
  const divisor = value >= 1e6 ? 1e6 : 1e3;
  const suffix = value >= 1e6 ? "M" : "K";
  return `${(value / divisor).toFixed(1).replace(/\.0$/, "")}${suffix}`;
}
function formatPercentage(value) {
  return `${Math.round(value * 10) / 10}`;
}
function contextColor(usedPercentage) {
  if (usedPercentage === null) return "";
  if (usedPercentage >= 80) return "\x1B[38;2;255;0;0m";
  if (usedPercentage >= 60) return "\x1B[38;2;255;255;0m";
  return "\x1B[38;2;0;255;0m";
}
function renderStatusLine(baseStatus, payload, desktopAwake, memoReminder) {
  const base = baseStatus.trim();
  const wakeSegment = desktopAwake === void 0 ? "" : desktopAwake ? "\u2728 \u6D3B\u8DC3" : "\u{1F4A4} \u6C89\u7761";
  const reminderSegment = memoReminder?.trim() ?? "";
  const status = [wakeSegment, base].filter(Boolean).join(" \xB7 ");
  const context = asObject(payload.context_window);
  if (!context) return [status, reminderSegment].filter(Boolean).join(" \xB7 ");
  const inputTokens = contextInputTokens(context);
  const windowSize = nonNegativeNumber(context.context_window_size);
  const usedPercentage = nonNegativeNumber(context.used_percentage) ?? (inputTokens !== null && windowSize !== null && windowSize > 0 ? inputTokens / windowSize * 100 : null);
  if (inputTokens === null && usedPercentage === null) {
    return [status, reminderSegment].filter(Boolean).join(" \xB7 ");
  }
  let tokenSegment = "\u{1F9EE}";
  if (inputTokens !== null) {
    tokenSegment += ` ${formatCompactTokens(inputTokens)}`;
    if (windowSize !== null) tokenSegment += `/${formatCompactTokens(windowSize)}`;
  }
  if (usedPercentage !== null) tokenSegment += ` ${formatPercentage(usedPercentage)}%`;
  const color = contextColor(usedPercentage);
  if (color) tokenSegment = `${color}${tokenSegment}\x1B[0m`;
  return [status, tokenSegment, reminderSegment].filter(Boolean).join(" \xB7 ");
}

// src/wake.ts
import { execFile, spawn } from "node:child_process";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname, isAbsolute, join as join2, resolve } from "node:path";

// src/bootstrap-status.ts
var BOOTSTRAP_LOCK_MAX_AGE_MS = 2 * 60 * 6e4;

// src/wake-lock.ts
var WAKE_LOCK_TTL_MS = 10 * 6e4;

// src/wake.ts
function isValidPid(pid) {
  return typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0;
}
function normalizeProcessCommand(command, cwd) {
  const value = command.trim();
  if (!value || isAbsolute(value) || !cwd || !isAbsolute(cwd)) return value;
  const argumentStart = value.search(/\s/);
  const executable = argumentStart < 0 ? value : value.slice(0, argumentStart);
  const args = argumentStart < 0 ? "" : value.slice(argumentStart);
  return `${resolve(cwd, executable)}${args}`;
}
var realInspectProcess = (pid) => new Promise((resolveInspect, rejectInspect) => {
  try {
    execFile("ps", ["-p", String(pid), "-ww", "-o", "command="], { encoding: "utf8" }, (error, stdout) => {
      if (error) {
        if (error.code === 1) resolveInspect(null);
        else rejectInspect(error);
        return;
      }
      const command = stdout.trim();
      if (!command) {
        resolveInspect(null);
        return;
      }
      if (isAbsolute(command)) {
        resolveInspect({ command });
        return;
      }
      inspectWorkingDirectory(pid).then((cwd) => resolveInspect({ command: normalizeProcessCommand(command, cwd) })).catch(rejectInspect);
    });
  } catch (error) {
    rejectInspect(error);
  }
});
function inspectWorkingDirectory(pid) {
  return new Promise((resolveCwd, rejectCwd) => {
    try {
      execFile("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], { encoding: "utf8" }, (error, stdout) => {
        if (error) {
          if (error.code === 1) resolveCwd(null);
          else rejectCwd(error);
          return;
        }
        const entry = stdout.split(/\r?\n/).find((line) => line.startsWith("n/"));
        resolveCwd(entry ? entry.slice(1) : null);
      });
    } catch (error) {
      rejectCwd(error);
    }
  });
}
function desktopExecutables(repoRoot) {
  return ["debug", "release"].map((profile) => join2(
    repoRoot,
    "packages/desktop/src-tauri/target",
    profile,
    "tuanzi-desktop"
  ));
}
function isTuanziProcess(identity, repoRoot) {
  const command = identity.command.trim();
  return desktopExecutables(repoRoot).some((executable) => command === executable || command.startsWith(`${executable} `) || command.startsWith(`${executable}	`));
}
async function desktopState(raw, repoRoot, inspectProcess) {
  const pid = raw?.pid;
  if (!isValidPid(pid)) return "stopped";
  try {
    const identity = await inspectProcess(pid);
    if (!identity) return "stopped";
    return isTuanziProcess(identity, repoRoot) ? "running" : "mismatch";
  } catch {
    return "unknown";
  }
}
async function readHeartbeat(desktopFile) {
  try {
    return JSON.parse(await readFile(desktopFile, "utf8"));
  } catch {
    return null;
  }
}
async function isDesktopRunning(desktopFile, repoRoot, inspectProcess = realInspectProcess) {
  const raw = await readHeartbeat(desktopFile);
  const pid = raw?.pid;
  if (!isValidPid(pid)) return false;
  if (!repoRoot) {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error?.code === "EPERM";
    }
  }
  return await desktopState(raw, repoRoot, inspectProcess) === "running";
}

// src/statusline.ts
async function readMemoReminder(now) {
  try {
    const value = JSON.parse(await readFile2(join3(TUANZI_DIR, "memos.json"), "utf8"));
    const memo = findMemoReminder(value, now);
    return memo ? memoStatusReminderLine(memo, now) : void 0;
  } catch {
    return void 0;
  }
}
async function main() {
  const payload = await readStdinJson();
  let baseStatus = "";
  try {
    baseStatus = await readFile2(join3(TUANZI_DIR, "statusline.txt"), "utf8");
  } catch {
  }
  const desktopAwake = await isDesktopRunning(join3(TUANZI_DIR, "desktop.json"));
  const memoReminder = await readMemoReminder(Date.now());
  process.stdout.write(renderStatusLine(baseStatus, payload, desktopAwake, memoReminder));
}
silentMain(main);
