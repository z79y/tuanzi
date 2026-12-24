// src/session-end.ts
import { readFile as readFile2, rm as rm2 } from "node:fs/promises";

// src/hook-kit.ts
import { appendFile, mkdir, readFile, writeFile, readdir, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

// ../core/src/types.ts
var CHAT_TEXT_MAX = 500;

// ../core/src/protocol.ts
function serializeEventLine(event, now) {
  const { type, ...rest } = event;
  const line = { type, ts: now };
  if (Object.keys(rest).length > 0) line.meta = rest;
  return JSON.stringify(line);
}
function isNonNegativeSafeInteger(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function toPetEvent(line) {
  if (!isNonNegativeSafeInteger(line.ts)) return null;
  const meta = line.meta ?? {};
  switch (line.type) {
    case "feed":
    case "pet_click":
    case "revive":
    case "session_start":
    case "turn_end":
      return { type: line.type };
    case "code_written": {
      const { lines } = meta;
      return isNonNegativeSafeInteger(lines) ? { type: "code_written", lines } : null;
    }
    case "command_result": {
      const { ok, kind } = meta;
      if (typeof ok !== "boolean") return null;
      return { type: "command_result", ok, kind: kind === "build_test" ? "build_test" : void 0 };
    }
    case "session_end": {
      const { durationMin } = meta;
      return isNonNegativeSafeInteger(durationMin) ? { type: "session_end", durationMin } : null;
    }
    case "chat": {
      const { text } = meta;
      return typeof text === "string" && text.length > 0 && text.length <= CHAT_TEXT_MAX ? { type: "chat", text } : null;
    }
    default:
      return null;
  }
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

// src/hook-kit.ts
var TUANZI_DIR = process.env.TUANZI_HOME ?? join(homedir(), ".tuanzi");
var EVENTS_FILE = join(TUANZI_DIR, "events.jsonl");
var SESSIONS_DIR = join(TUANZI_DIR, "sessions");
var LEGACY_SESSION_FILE = join(TUANZI_DIR, "session.json");
function sessionFile(sessionId) {
  return join(SESSIONS_DIR, `${sessionId || "unknown"}.json`);
}
var SESSION_STALE_MS = 24 * 36e5;
function readStdinJson() {
  return new Promise((resolve) => {
    let buf = "";
    process.stdin.on("data", (c) => buf += c.toString());
    process.stdin.on("error", () => resolve({}));
    process.stdin.on("end", () => {
      try {
        resolve(JSON.parse(buf));
      } catch {
        resolve({});
      }
    });
  });
}
async function appendEventLine(line) {
  if (process.env.TUANZI_BRAIN_CALL) return;
  const event = toPetEvent(line);
  if (!event) return;
  await mkdir(TUANZI_DIR, { recursive: true });
  await appendFile(EVENTS_FILE, serializeEventLine(event, line.ts) + "\n", "utf8");
}
var SHORTCUTS_FILE = join(TUANZI_DIR, "shortcuts.jsonl");
function silentMain(fn) {
  fn().catch(() => {
  }).finally(() => process.exit(0));
}

// src/session-end.ts
async function readStartedAt(sessionId) {
  const candidates = [sessionFile(sessionId), LEGACY_SESSION_FILE];
  for (const f of candidates) {
    try {
      const s = JSON.parse(await readFile2(f, "utf8"));
      if (typeof s.startedAt === "number") return s.startedAt;
    } catch {
    }
  }
  return null;
}
async function main() {
  const now = Date.now();
  const payload = await readStdinJson();
  const sessionId = typeof payload.session_id === "string" ? payload.session_id : void 0;
  const startedAt = await readStartedAt(sessionId);
  const durationMin = startedAt === null ? 0 : Math.max(0, Math.round((now - startedAt) / 6e4));
  await appendEventLine({ type: "session_end", ts: now, meta: { durationMin } });
  await rm2(sessionFile(sessionId), { force: true }).catch(() => {
  });
  await rm2(LEGACY_SESSION_FILE, { force: true }).catch(() => {
  });
}
silentMain(main);
