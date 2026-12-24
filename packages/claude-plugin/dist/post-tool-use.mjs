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
function isPetActionId(value) {
  return typeof value === "string" && PET_ACTION_IDS.includes(value);
}
function normalizeActionOrder(value) {
  const input = Array.isArray(value) ? value : [];
  const chosen = input.filter(isPetActionId);
  const unique = [...new Set(chosen)];
  return [...unique, ...PET_ACTION_IDS.filter((id) => !unique.includes(id))];
}
function normalizeActionConfig(value) {
  const raw = typeof value === "object" && value !== null ? value : {};
  return {
    doubleClickMode: raw.doubleClickMode === "random" ? "random" : "sequence",
    doubleClickOrder: normalizeActionOrder(raw.doubleClickOrder),
    testSuccess: isPetActionId(raw.testSuccess) ? raw.testSuccess : DEFAULT_ACTION_CONFIG.testSuccess,
    testFailure: isPetActionId(raw.testFailure) ? raw.testFailure : DEFAULT_ACTION_CONFIG.testFailure
  };
}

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
function parseConfig(raw) {
  if (typeof raw !== "object" || raw === null) return DEFAULT_TUANZI_CONFIG;
  const c = raw;
  const brain = c.brain === "auto" || c.brain === "independent" || c.brain === "claude-code" || c.brain === "template" ? c.brain : "auto";
  const skin = typeof c.skin === "string" && c.skin ? c.skin : "blob";
  const repoPath = typeof c.repoPath === "string" && c.repoPath ? c.repoPath : void 0;
  const autoWake = typeof c.autoWake === "boolean" ? c.autoWake : true;
  const shellTrust = c.shellTrust === true;
  const boredomEnabled = typeof c.boredomEnabled === "boolean" ? c.boredomEnabled : true;
  const autoExitEnabled = typeof c.autoExitEnabled === "boolean" ? c.autoExitEnabled : true;
  const vacationMode = typeof c.vacationMode === "boolean" ? c.vacationMode : false;
  const actions = normalizeActionConfig(c.actions);
  let llm = null;
  if (typeof c.llm === "object" && c.llm !== null) {
    const l = c.llm;
    if (typeof l.baseURL === "string" && typeof l.model === "string") {
      llm = {
        baseURL: l.baseURL,
        model: l.model,
        apiKeyRef: typeof l.apiKeyRef === "string" ? l.apiKeyRef : void 0
      };
    }
  }
  let shortcuts;
  if (typeof c.shortcuts === "object" && c.shortcuts !== null) {
    const rawApps = c.shortcuts.apps;
    if (typeof rawApps === "object" && rawApps !== null) {
      const apps = {};
      for (const [nick, name] of Object.entries(rawApps)) {
        if (typeof name === "string" && nick.trim() && name.trim()) apps[nick] = name;
      }
      shortcuts = { apps };
    }
  }
  let backup;
  if (typeof c.backup === "object" && c.backup !== null) {
    const rawBackup = c.backup;
    const githubRepository = typeof rawBackup.githubRepository === "string" && rawBackup.githubRepository.trim() ? rawBackup.githubRepository.trim() : void 0;
    const lastGitHubBackupAt = typeof rawBackup.lastGitHubBackupAt === "number" && Number.isFinite(rawBackup.lastGitHubBackupAt) && rawBackup.lastGitHubBackupAt >= 0 ? rawBackup.lastGitHubBackupAt : void 0;
    if (githubRepository !== void 0 || lastGitHubBackupAt !== void 0) {
      backup = { githubRepository, lastGitHubBackupAt };
    }
  }
  return {
    brain,
    llm,
    skin,
    repoPath,
    autoWake,
    shellTrust,
    boredomEnabled,
    autoExitEnabled,
    vacationMode,
    actions,
    ...backup === void 0 ? {} : { backup },
    shortcuts
  };
}

// src/hook-kit.ts
var TUANZI_DIR = process.env.TUANZI_HOME ?? join(homedir(), ".tuanzi");
var EVENTS_FILE = join(TUANZI_DIR, "events.jsonl");
var SESSIONS_DIR = join(TUANZI_DIR, "sessions");
var LEGACY_SESSION_FILE = join(TUANZI_DIR, "session.json");
var SESSION_STALE_MS = 24 * 36e5;
async function touchSession(sessionId, now = Date.now(), dir = SESSIONS_DIR) {
  if (!sessionId || process.env.TUANZI_BRAIN_CALL) return;
  try {
    let startedAt = null;
    try {
      const v = JSON.parse(await readFile(join(dir, `${sessionId}.json`), "utf8"));
      startedAt = typeof v.startedAt === "number" ? v.startedAt : null;
    } catch {
    }
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, `${sessionId}.json`),
      JSON.stringify({ sessionId, startedAt, lastActiveAt: now }),
      "utf8"
    );
  } catch {
  }
}
function readStdinJson() {
  return new Promise((resolve6) => {
    let buf = "";
    process.stdin.on("data", (c) => buf += c.toString());
    process.stdin.on("error", () => resolve6({}));
    process.stdin.on("end", () => {
      try {
        resolve6(JSON.parse(buf));
      } catch {
        resolve6({});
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

// src/payload-map.ts
var BUILD_TEST_PATTERN = /\b(test|vitest|jest|pytest|build|gradle|make|cargo|tsc)\b/i;
function exitCodeOf(resp) {
  if (!resp) return 0;
  const v = resp.exit_code ?? resp.exitCode ?? resp.code;
  return typeof v === "number" ? v : 0;
}
function countLines(text) {
  if (typeof text !== "string" || text.length === 0) return 0;
  return text.split("\n").filter((l) => l.length > 0).length;
}
function payloadToEvent(payload, now) {
  const input = payload.tool_input ?? {};
  switch (payload.tool_name) {
    case "Bash": {
      const command = typeof input.command === "string" ? input.command : "";
      const ok = payload.hook_event_name !== "PostToolUseFailure" && exitCodeOf(payload.tool_response) === 0;
      const meta = { ok };
      if (ok && BUILD_TEST_PATTERN.test(command)) meta.kind = "build_test";
      return { type: "command_result", ts: now, meta };
    }
    case "Write": {
      return { type: "code_written", ts: now, meta: { lines: countLines(input.content) } };
    }
    case "Edit": {
      return { type: "code_written", ts: now, meta: { lines: countLines(input.new_string) } };
    }
    case "MultiEdit": {
      const edits = Array.isArray(input.edits) ? input.edits : [];
      const lines = edits.reduce(
        (sum, e) => sum + countLines(e.new_string),
        0
      );
      return { type: "code_written", ts: now, meta: { lines } };
    }
    default:
      return null;
  }
}

// src/config-read.ts
import { readFile as readFile2 } from "node:fs/promises";
import { join as join2 } from "node:path";
async function readPluginConfig(tuanziDir = TUANZI_DIR) {
  try {
    return parseConfig(JSON.parse(await readFile2(join2(tuanziDir, "config.json"), "utf8")));
  } catch {
    return DEFAULT_TUANZI_CONFIG;
  }
}

// src/wake.ts
import { execFile, spawn } from "node:child_process";
import { closeSync as closeSync3, openSync as openSync3 } from "node:fs";
import { appendFile as appendFile2, mkdir as mkdir2, readFile as readFile4 } from "node:fs/promises";
import { homedir as homedir4 } from "node:os";
import { dirname as dirname3, isAbsolute as isAbsolute2, join as join7, resolve as resolve5 } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";

// src/repo-discovery.ts
import { readFile as readFile3, realpath } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { join as join3, resolve } from "node:path";
var OFFICIAL_OWNER = "z79y";
var OFFICIAL_REPOSITORY = "z79y/tuanzi";
async function readJsonObject(path) {
  try {
    const value = JSON.parse(await readFile3(path, "utf8"));
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
async function hasTuanziProjectIdentity(root) {
  const [rootPackage, desktopPackage, pluginPackage, pluginManifest, tauriConfig] = await Promise.all([
    readJsonObject(join3(root, "package.json")),
    readJsonObject(join3(root, "packages/desktop/package.json")),
    readJsonObject(join3(root, "packages/claude-plugin/package.json")),
    readJsonObject(join3(root, "packages/claude-plugin/.claude-plugin/plugin.json")),
    readJsonObject(join3(root, "packages/desktop/src-tauri/tauri.conf.json"))
  ]);
  return rootPackage?.name === "tuanzi" && desktopPackage?.name === "@tuanzi/desktop" && pluginPackage?.name === "@tuanzi/claude-plugin" && pluginManifest?.name === "tuanzi" && tauriConfig?.productName === "tuanzi" && (tauriConfig?.identifier === "com.tuanzi.desktop" || tauriConfig?.identifier === "com.tuanzi.app");
}
function declaresOfficialTuanzi(manifest, marketplaceName, pluginSource) {
  if (manifest?.name !== marketplaceName) return false;
  const owner = manifest.owner;
  if (owner?.name !== OFFICIAL_OWNER || !Array.isArray(manifest.plugins)) return false;
  return manifest.plugins.some((value) => {
    const plugin = value;
    const source = (typeof plugin?.source === "string" ? plugin.source.replace(/^\.\//, "").replace(/\/$/, "") : "") || ".";
    return plugin?.name === "tuanzi" && source === pluginSource;
  });
}
function normalizeGitUrl(url) {
  return url.trim().toLowerCase().replace(/\/+$/, "").replace(/\.git$/, "");
}
function trustedSourceKind(marketplaceName, entry) {
  const source = entry.source;
  if (source?.source === "github" && typeof source.repo === "string" && source.repo.trim().toLowerCase().replace(/\.git$/, "") === OFFICIAL_REPOSITORY) {
    return "official-git";
  }
  if (source?.source === "git" && typeof source.url === "string") {
    const url = normalizeGitUrl(source.url);
    if ([
      `https://github.com/${OFFICIAL_REPOSITORY}`,
      `ssh://git@github.com/${OFFICIAL_REPOSITORY}`,
      `git@github.com:${OFFICIAL_REPOSITORY}`
    ].includes(url)) return "official-git";
  }
  if (marketplaceName !== "tuanzi-local" || source?.source !== "directory") return null;
  const installLocation = entry.installLocation;
  if (typeof source.path !== "string" || typeof installLocation !== "string") return null;
  return resolve(source.path) === resolve(installLocation) ? "legacy-directory" : null;
}
async function validateAutomaticCandidate(installLocation, layout) {
  const root = layout === "root" ? resolve(installLocation) : resolve(installLocation, "..", "..");
  if (layout === "legacy" && resolve(installLocation) !== join3(root, "packages/claude-plugin")) return null;
  if (!await hasTuanziProjectIdentity(root)) return null;
  const marketplacePath = layout === "root" ? join3(root, ".claude-plugin/marketplace.json") : join3(root, "packages/claude-plugin/.claude-plugin/marketplace.json");
  const marketplace = await readJsonObject(marketplacePath);
  const ownsPlugin = layout === "root" ? declaresOfficialTuanzi(marketplace, "tuanzi", "packages/claude-plugin") : declaresOfficialTuanzi(marketplace, "tuanzi-local", ".");
  if (!ownsPlugin) return null;
  try {
    return { root, canonical: await realpath(root) };
  } catch {
    return null;
  }
}
async function validateExplicitRepo(configuredPath) {
  const root = resolve(configuredPath);
  return await hasTuanziProjectIdentity(root) ? root : null;
}
function defaultKnownMarketplacesPath() {
  const configured = process.env.CLAUDE_CONFIG_DIR?.trim();
  return join3(configured || join3(homedir2(), ".claude"), "plugins", "known_marketplaces.json");
}
async function discoverRepoRoot(configRepoPath, knownMarketplacesPath = defaultKnownMarketplacesPath()) {
  if (configRepoPath) {
    const explicit = await validateExplicitRepo(configRepoPath);
    if (explicit) return explicit;
  }
  try {
    const raw = await readJsonObject(knownMarketplacesPath);
    if (!raw) return null;
    const candidates = /* @__PURE__ */ new Map();
    for (const [marketplaceName, value] of Object.entries(raw)) {
      try {
        const entry = value;
        const installLocation = entry?.installLocation;
        if (typeof installLocation !== "string" || !installLocation) continue;
        if (!trustedSourceKind(marketplaceName, entry)) continue;
        for (const layout of ["root", "legacy"]) {
          const candidate = await validateAutomaticCandidate(installLocation, layout);
          if (candidate) candidates.set(candidate.canonical, candidate);
        }
      } catch {
      }
    }
    return candidates.size === 1 ? candidates.values().next().value.root : null;
  } catch {
    return null;
  }
}

// src/preflight.ts
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { homedir as homedir3 } from "node:os";
import { delimiter, isAbsolute, join as join4, relative, resolve as resolve2 } from "node:path";
import { fileURLToPath } from "node:url";
var INSTALL_STAMP = ".tuanzi-install.json";
var INSTALL_STAMP_VERSION = 1;
function defaultReadFile(path) {
  return readFileSync(path, "utf8");
}
function currentNodeMajor() {
  return process.versions.node.split(".")[0] ?? process.versions.node;
}
function cargoAvailable(exists, pathEnv, home) {
  if (exists(join4(home, ".cargo", "bin", "cargo"))) return true;
  return pathEnv.split(delimiter).filter(Boolean).some((dir) => exists(join4(dir, "cargo")));
}
function defaultPluginRoot() {
  return process.env.CLAUDE_PLUGIN_ROOT ?? fileURLToPath(new URL("..", import.meta.url));
}
function dependencyFingerprint(exists, repoRoot, options) {
  const readFile5 = options.readFile ?? defaultReadFile;
  const nodeMajor = options.nodeMajor ?? currentNodeMajor();
  try {
    const rootManifestPath = join4(repoRoot, "package.json");
    const lockPath = join4(repoRoot, "package-lock.json");
    if (!exists(rootManifestPath) || !exists(lockPath)) return null;
    const rootManifest = readFile5(rootManifestPath);
    const lockContent = readFile5(lockPath);
    const lock = JSON.parse(lockContent);
    if (!lock.packages || typeof lock.packages !== "object") return null;
    const root = resolve2(repoRoot);
    const inputs = /* @__PURE__ */ new Map([
      ["package.json", rootManifest],
      ["package-lock.json", lockContent]
    ]);
    for (const workspace of Object.keys(lock.packages).sort()) {
      if (!workspace || workspace.split("/").includes("node_modules")) continue;
      const workspaceRoot = resolve2(root, workspace);
      const workspaceRelative = relative(root, workspaceRoot);
      if (!workspaceRelative || workspaceRelative.startsWith("..") || isAbsolute(workspaceRelative)) continue;
      const manifestPath = join4(workspaceRoot, "package.json");
      if (exists(manifestPath)) inputs.set(join4(workspaceRelative, "package.json"), readFile5(manifestPath));
    }
    const hash = createHash("sha256");
    hash.update(`tuanzi-install-v${INSTALL_STAMP_VERSION}\0node-major:${nodeMajor}\0`);
    for (const [path, content] of [...inputs.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      hash.update(path);
      hash.update("\0");
      hash.update(String(Buffer.byteLength(content, "utf8")));
      hash.update("\0");
      hash.update(content);
      hash.update("\0");
    }
    return hash.digest("hex");
  } catch {
    return null;
  }
}
function dependenciesInstalled(exists, repoRoot, options = {}) {
  if (!exists(join4(repoRoot, "node_modules/.bin/vite")) || !exists(join4(repoRoot, "node_modules/.bin/tauri"))) {
    return false;
  }
  const fingerprint = dependencyFingerprint(exists, repoRoot, options);
  if (!fingerprint) return false;
  try {
    const readFile5 = options.readFile ?? defaultReadFile;
    const stampPath = join4(repoRoot, "node_modules", INSTALL_STAMP);
    if (!exists(stampPath)) return false;
    const stamp = JSON.parse(readFile5(stampPath));
    return stamp.version === INSTALL_STAMP_VERSION && stamp.fingerprint === fingerprint && stamp.nodeMajor === (options.nodeMajor ?? currentNodeMajor()) && typeof stamp.installedAt === "number" && Number.isFinite(stamp.installedAt);
  } catch {
    return false;
  }
}
function checkEnvironment(deps = {}) {
  const exists = deps.exists ?? existsSync;
  const pathEnv = deps.pathEnv ?? process.env.PATH ?? "";
  const home = deps.home ?? homedir3();
  const pluginRoot2 = deps.pluginRoot ?? defaultPluginRoot();
  const repoRoot = deps.repoRoot ?? join4(pluginRoot2, "..", "..");
  const desktopDir = join4(repoRoot, "packages", "desktop");
  const hasDesktop = exists(join4(desktopDir, "package.json"));
  return {
    desktopDir: hasDesktop ? desktopDir : null,
    cargo: cargoAvailable(exists, pathEnv, home),
    depsInstalled: hasDesktop && dependenciesInstalled(exists, repoRoot, {
      readFile: deps.readFile,
      nodeMajor: deps.nodeMajor
    })
  };
}

// src/bootstrap-status.ts
import { createHash as createHash2, randomUUID as randomUUID2 } from "node:crypto";
import {
  closeSync,
  fstatSync,
  linkSync,
  mkdirSync as mkdirSync2,
  openSync,
  readFileSync as readFileSync2,
  renameSync as renameSync2,
  unlinkSync,
  writeFileSync as writeFileSync2
} from "node:fs";
import { dirname, join as join5, resolve as resolve3 } from "node:path";
var LOCK_FILE = "bootstrap.lock";
var CLAIM_GRACE_MS = 6e4;
var BOOTSTRAP_LOCK_MAX_AGE_MS = 2 * 60 * 6e4;
var ownedLocks = /* @__PURE__ */ new Map();
var ownedGuards = /* @__PURE__ */ new Map();
function readSnapshotAt(path) {
  let fd;
  try {
    fd = openSync(path, "r");
    const stat = fstatSync(fd);
    const raw = readFileSync2(fd, "utf8");
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
    }
    const valid = parsed && typeof parsed.pid === "number" && Number.isFinite(parsed.pid) && typeof parsed.startedAt === "number" && Number.isFinite(parsed.startedAt) && (parsed.token === void 0 || typeof parsed.token === "string" && parsed.token.length > 0);
    const lock = valid && parsed ? {
      pid: parsed.pid,
      startedAt: parsed.startedAt,
      ...typeof parsed.token === "string" ? { token: parsed.token } : {}
    } : null;
    const identity = lock?.token ? `token:${lock.token}` : `legacy:${stat.dev}:${stat.ino}:${createHash2("sha256").update(raw).digest("hex")}`;
    return { lock, identity };
  } catch {
    return null;
  } finally {
    if (fd !== void 0) {
      try {
        closeSync(fd);
      } catch {
      }
    }
  }
}
function readSnapshot(tuanziDir) {
  return readSnapshotAt(join5(tuanziDir, LOCK_FILE));
}
function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}
function lockActive(lock, now) {
  if (!lock) return false;
  const age = now - lock.startedAt;
  if (age < 0 || age >= BOOTSTRAP_LOCK_MAX_AGE_MS) return false;
  if (lock.pid > 0) return pidAlive(lock.pid);
  return lock.pid === 0 && age < CLAIM_GRACE_MS;
}
function bootstrapLockActive(tuanziDir, now = Date.now()) {
  return lockActive(readSnapshot(tuanziDir)?.lock ?? null, now);
}
function createLock(tuanziDir, now) {
  const token = randomUUID2();
  writeFileSync2(join5(tuanziDir, LOCK_FILE), JSON.stringify({ pid: 0, startedAt: now, token }), { flag: "wx" });
  ownedLocks.set(resolve3(tuanziDir), { token });
  return token;
}
function quarantinePath(lockPath, identity) {
  const digest = createHash2("sha256").update(lockPath).update("\0").update(identity).digest("hex");
  return join5(dirname(lockPath), `${LOCK_FILE}.quarantine-${digest}`);
}
function restoreMovedLock(movedPath, lockPath) {
  try {
    linkSync(movedPath, lockPath);
    unlinkSync(movedPath);
  } catch {
  }
}
function createGuard(path, now) {
  const token = randomUUID2();
  writeFileSync2(path, JSON.stringify({ pid: process.pid, startedAt: now, token }), { flag: "wx" });
  ownedGuards.set(path, token);
  return token;
}
function releaseGuard(path, token) {
  if (ownedGuards.get(path) !== token) return;
  if (readSnapshotAt(path)?.lock?.token !== token) return;
  try {
    unlinkSync(path);
  } catch {
  }
  ownedGuards.delete(path);
}
function claimGuard(path, now) {
  try {
    return createGuard(path, now);
  } catch (error) {
    if (error.code !== "EEXIST") return null;
  }
  const snapshot = readSnapshotAt(path);
  if (!snapshot || lockActive(snapshot.lock, now)) return null;
  if (readSnapshotAt(path)?.identity !== snapshot.identity) return null;
  const quarantine = quarantinePath(path, snapshot.identity);
  const recoveryGuard = `${quarantine}.guard`;
  const recoveryToken = claimGuard(recoveryGuard, now);
  if (!recoveryToken) return null;
  try {
    const latest = readSnapshotAt(path);
    if (!latest || latest.identity !== snapshot.identity || lockActive(latest.lock, now)) return null;
    try {
      renameSync2(path, quarantine);
    } catch {
      return null;
    }
    const moved = readSnapshotAt(quarantine);
    if (!moved || moved.identity !== snapshot.identity) {
      restoreMovedLock(quarantine, path);
      return null;
    }
    try {
      return createGuard(path, now);
    } catch {
      return null;
    }
  } finally {
    releaseGuard(recoveryGuard, recoveryToken);
  }
}
function claimBootstrapLock(tuanziDir, now = Date.now()) {
  mkdirSync2(tuanziDir, { recursive: true });
  const path = join5(tuanziDir, LOCK_FILE);
  try {
    createLock(tuanziDir, now);
    return true;
  } catch (error) {
    if (error.code !== "EEXIST") return false;
  }
  const snapshot = readSnapshot(tuanziDir);
  if (!snapshot || lockActive(snapshot.lock, now)) return false;
  const quarantine = quarantinePath(path, snapshot.identity);
  const recoveryGuard = `${quarantine}.guard`;
  const recoveryToken = claimGuard(recoveryGuard, now);
  if (!recoveryToken) return false;
  try {
    const latest = readSnapshotAt(path);
    if (!latest || latest.identity !== snapshot.identity || lockActive(latest.lock, now)) return false;
    try {
      renameSync2(path, quarantine);
    } catch {
      return false;
    }
    const moved = readSnapshotAt(quarantine);
    if (!moved || moved.identity !== snapshot.identity) {
      restoreMovedLock(quarantine, path);
      return false;
    }
    try {
      createLock(tuanziDir, now);
      return true;
    } catch {
      return false;
    }
  } finally {
    releaseGuard(recoveryGuard, recoveryToken);
  }
}
function ownedSnapshot(tuanziDir) {
  const owned = ownedLocks.get(resolve3(tuanziDir));
  if (!owned) return null;
  const snapshot = readSnapshot(tuanziDir);
  if (!snapshot?.lock?.token || snapshot.lock.token !== owned.token) return null;
  return { token: owned.token, snapshot };
}
function setBootstrapLockPid(tuanziDir, pid) {
  const owned = ownedSnapshot(tuanziDir);
  if (!owned?.snapshot.lock) return false;
  const path = join5(tuanziDir, LOCK_FILE);
  const temporary = `${path}.${owned.token}.${randomUUID2()}.tmp`;
  try {
    writeFileSync2(temporary, JSON.stringify({
      pid,
      startedAt: owned.snapshot.lock.startedAt,
      token: owned.token
    }), "utf8");
    if (!ownedSnapshot(tuanziDir)) return false;
    renameSync2(temporary, path);
    return true;
  } catch {
    return false;
  } finally {
    try {
      unlinkSync(temporary);
    } catch {
    }
  }
}
function clearBootstrapLock(tuanziDir) {
  const owned = ownedSnapshot(tuanziDir);
  if (!owned) return;
  const path = join5(tuanziDir, LOCK_FILE);
  const released = `${path}.${owned.token}.${randomUUID2()}.released`;
  try {
    renameSync2(path, released);
    const moved = readSnapshotAt(released);
    if (moved?.lock?.token !== owned.token) {
      restoreMovedLock(released, path);
      return;
    }
    unlinkSync(released);
    ownedLocks.delete(resolve3(tuanziDir));
  } catch {
  }
}

// src/wake-lock.ts
import { createHash as createHash3, randomUUID as randomUUID3 } from "node:crypto";
import {
  closeSync as closeSync2,
  fstatSync as fstatSync2,
  linkSync as linkSync2,
  mkdirSync as mkdirSync3,
  openSync as openSync2,
  readFileSync as readFileSync3,
  renameSync as renameSync3,
  unlinkSync as unlinkSync2,
  writeFileSync as writeFileSync3
} from "node:fs";
import { dirname as dirname2, join as join6, resolve as resolve4 } from "node:path";
var LOCK_FILE2 = "wake.lock";
var launcherPath = (lockPath) => `${lockPath}.launcher`;
function readLauncherPid(lockPath, token) {
  try {
    const value = JSON.parse(readFileSync3(launcherPath(lockPath), "utf8"));
    return value.token === token && typeof value.pid === "number" && Number.isSafeInteger(value.pid) && value.pid > 0 ? value.pid : void 0;
  } catch {
    return void 0;
  }
}
var WAKE_LOCK_TTL_MS = 10 * 6e4;
var ownedLocks2 = /* @__PURE__ */ new Map();
var ownedGuards2 = /* @__PURE__ */ new Map();
function readSnapshotAt2(path) {
  let fd;
  try {
    fd = openSync2(path, "r");
    const stat = fstatSync2(fd);
    const raw = readFileSync3(fd, "utf8");
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
    }
    const valid = parsed && typeof parsed.pid === "number" && Number.isFinite(parsed.pid) && typeof parsed.startedAt === "number" && Number.isFinite(parsed.startedAt) && typeof parsed.token === "string" && parsed.token.length > 0;
    const lock = valid && parsed ? {
      pid: parsed.pid,
      startedAt: parsed.startedAt,
      token: parsed.token,
      mode: parsed.mode === "restart" ? "restart" : "ensure"
    } : null;
    if (lock) lock.launcherPid = readLauncherPid(path, lock.token);
    const identity = lock ? `token:${lock.token}` : `legacy:${stat.dev}:${stat.ino}:${createHash3("sha256").update(raw).digest("hex")}`;
    return { lock, identity };
  } catch {
    return null;
  } finally {
    if (fd !== void 0) {
      try {
        closeSync2(fd);
      } catch {
      }
    }
  }
}
function readSnapshot2(tuanziDir) {
  return readSnapshotAt2(join6(tuanziDir, LOCK_FILE2));
}
function defaultProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code !== "ESRCH";
  }
}
function lockActive2(lock, now, isProcessAlive = defaultProcessAlive) {
  if (!lock) return false;
  if (lock.launcherPid !== void 0) {
    try {
      return isProcessAlive(lock.launcherPid);
    } catch {
      return true;
    }
  }
  const age = now - lock.startedAt;
  return age >= 0 && age < WAKE_LOCK_TTL_MS;
}
function createLock2(tuanziDir, now, mode = "ensure") {
  const token = randomUUID3();
  writeFileSync3(join6(tuanziDir, LOCK_FILE2), JSON.stringify({ pid: process.pid, startedAt: now, token, mode }), { flag: "wx" });
  ownedLocks2.set(resolve4(tuanziDir), { token });
  return token;
}
function quarantinePath2(lockPath, identity) {
  const digest = createHash3("sha256").update(lockPath).update("\0").update(identity).digest("hex");
  return join6(dirname2(lockPath), `${LOCK_FILE2}.quarantine-${digest}`);
}
function restoreMovedLock2(movedPath, lockPath) {
  try {
    linkSync2(movedPath, lockPath);
    unlinkSync2(movedPath);
  } catch {
  }
}
function createGuard2(path, now) {
  const token = randomUUID3();
  writeFileSync3(path, JSON.stringify({ pid: process.pid, startedAt: now, token }), { flag: "wx" });
  ownedGuards2.set(path, token);
  return token;
}
function releaseGuard2(path, token) {
  if (ownedGuards2.get(path) !== token) return;
  if (readSnapshotAt2(path)?.lock?.token !== token) return;
  try {
    unlinkSync2(path);
  } catch {
  }
  ownedGuards2.delete(path);
}
function claimGuard2(path, now) {
  try {
    return createGuard2(path, now);
  } catch (error) {
    if (error.code !== "EEXIST") return null;
  }
  const snapshot = readSnapshotAt2(path);
  if (!snapshot || lockActive2(snapshot.lock, now)) return null;
  if (readSnapshotAt2(path)?.identity !== snapshot.identity) return null;
  const quarantine = quarantinePath2(path, snapshot.identity);
  const recoveryGuard = `${quarantine}.guard`;
  const recoveryToken = claimGuard2(recoveryGuard, now);
  if (!recoveryToken) return null;
  try {
    const latest = readSnapshotAt2(path);
    if (!latest || latest.identity !== snapshot.identity || lockActive2(latest.lock, now)) return null;
    try {
      renameSync3(path, quarantine);
    } catch {
      return null;
    }
    const moved = readSnapshotAt2(quarantine);
    if (!moved || moved.identity !== snapshot.identity) {
      restoreMovedLock2(quarantine, path);
      return null;
    }
    try {
      return createGuard2(path, now);
    } catch {
      return null;
    }
  } finally {
    releaseGuard2(recoveryGuard, recoveryToken);
  }
}
function handoffWakeLock(tuanziDir, launcherPid) {
  if (!Number.isSafeInteger(launcherPid) || launcherPid <= 0) return false;
  const owned = ownedLocks2.get(resolve4(tuanziDir));
  if (!owned) return false;
  const path = join6(tuanziDir, LOCK_FILE2);
  if (readSnapshotAt2(path)?.lock?.token !== owned.token) return false;
  const target = launcherPath(path);
  const temporary = `${target}.${owned.token}.${randomUUID3()}.tmp`;
  try {
    writeFileSync3(temporary, JSON.stringify({ token: owned.token, pid: launcherPid }), "utf8");
    renameSync3(temporary, target);
    return true;
  } catch {
    try {
      unlinkSync2(temporary);
    } catch {
    }
    return false;
  }
}
function claimWakeLock(tuanziDir, now = Date.now(), isProcessAlive = defaultProcessAlive) {
  mkdirSync3(tuanziDir, { recursive: true });
  const path = join6(tuanziDir, LOCK_FILE2);
  try {
    createLock2(tuanziDir, now);
    return true;
  } catch (error) {
    if (error.code !== "EEXIST") return false;
  }
  const snapshot = readSnapshot2(tuanziDir);
  if (!snapshot || lockActive2(snapshot.lock, now, isProcessAlive)) return false;
  const quarantine = quarantinePath2(path, snapshot.identity);
  const recoveryGuard = `${quarantine}.guard`;
  const recoveryToken = claimGuard2(recoveryGuard, now);
  if (!recoveryToken) return false;
  try {
    const latest = readSnapshotAt2(path);
    if (!latest || latest.identity !== snapshot.identity || lockActive2(latest.lock, now, isProcessAlive)) return false;
    try {
      renameSync3(path, quarantine);
    } catch {
      return false;
    }
    const moved = readSnapshotAt2(quarantine);
    if (!moved || moved.identity !== snapshot.identity) {
      restoreMovedLock2(quarantine, path);
      return false;
    }
    try {
      createLock2(tuanziDir, now);
      return true;
    } catch {
      return false;
    }
  } finally {
    releaseGuard2(recoveryGuard, recoveryToken);
  }
}
function restartBlocked(lock, now, allowActiveEnsure, isProcessAlive) {
  if (!lockActive2(lock, now, isProcessAlive)) return false;
  return lock?.mode === "restart" || !allowActiveEnsure;
}
function forceClaimWakeLock(tuanziDir, now = Date.now(), allowActiveEnsure = true, isProcessAlive = defaultProcessAlive) {
  mkdirSync3(tuanziDir, { recursive: true });
  const path = join6(tuanziDir, LOCK_FILE2);
  try {
    createLock2(tuanziDir, now, "restart");
    return true;
  } catch (error) {
    if (error.code !== "EEXIST") return false;
  }
  const snapshot = readSnapshot2(tuanziDir);
  if (!snapshot || restartBlocked(snapshot.lock, now, allowActiveEnsure, isProcessAlive)) return false;
  const quarantine = quarantinePath2(path, snapshot.identity);
  const recoveryGuard = `${quarantine}.guard`;
  const recoveryToken = claimGuard2(recoveryGuard, now);
  if (!recoveryToken) return false;
  try {
    const latest = readSnapshotAt2(path);
    if (!latest || latest.identity !== snapshot.identity || restartBlocked(latest.lock, now, allowActiveEnsure, isProcessAlive)) return false;
    try {
      renameSync3(path, quarantine);
    } catch {
      return false;
    }
    const moved = readSnapshotAt2(quarantine);
    if (!moved || moved.identity !== snapshot.identity) {
      restoreMovedLock2(quarantine, path);
      return false;
    }
    try {
      createLock2(tuanziDir, now, "restart");
      return true;
    } catch {
      return false;
    }
  } finally {
    releaseGuard2(recoveryGuard, recoveryToken);
  }
}
function wakeLockOwned(tuanziDir) {
  const owned = ownedLocks2.get(resolve4(tuanziDir));
  if (!owned) return false;
  return readSnapshot2(tuanziDir)?.lock?.token === owned.token;
}
function releaseWakeLock(tuanziDir) {
  const owned = ownedLocks2.get(resolve4(tuanziDir));
  if (!owned) return;
  const path = join6(tuanziDir, LOCK_FILE2);
  if (readSnapshot2(tuanziDir)?.lock?.token !== owned.token) return;
  const released = `${path}.${owned.token}.${randomUUID3()}.released`;
  try {
    renameSync3(path, released);
    const moved = readSnapshotAt2(released);
    if (moved?.lock?.token !== owned.token) {
      restoreMovedLock2(released, path);
      return;
    }
    unlinkSync2(released);
    ownedLocks2.delete(resolve4(tuanziDir));
  } catch {
  }
}

// src/wake.ts
function isValidPid(pid) {
  return typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0;
}
function wakePath(env) {
  return [join7(homedir4(), ".cargo", "bin"), env.PATH ?? "", dirname3(process.execPath)].filter(Boolean).join(":");
}
async function realSpawnDetached(cwd, logPath, deps = {}) {
  const env = deps.env ?? process.env;
  const spawnProcess = deps.spawnProcess ?? spawn;
  const fd = openSync3(logPath, "a");
  try {
    const child = spawnProcess("npm", ["run", "dev"], {
      cwd,
      detached: true,
      env: { ...env, PATH: wakePath(env) },
      stdio: ["ignore", fd, fd]
    });
    await new Promise((resolveSpawn, rejectSpawn) => {
      child.once("spawn", () => resolveSpawn());
      child.once("error", (error) => rejectSpawn(error));
    });
    child.unref();
    return child.pid;
  } finally {
    try {
      closeSync3(fd);
    } catch {
    }
  }
}
function pluginRoot() {
  return process.env.CLAUDE_PLUGIN_ROOT ?? fileURLToPath2(new URL("..", import.meta.url));
}
var realBootstrapDetached = (repoRoot, tuanziDir, logPath) => {
  const script = join7(pluginRoot(), "dist", "bootstrap.mjs");
  const fd = openSync3(logPath, "a");
  try {
    const child = spawn(process.execPath, [script, "--repo", repoRoot, "--tuanzi-dir", tuanziDir], {
      detached: true,
      env: { ...process.env, TUANZI_HOME: tuanziDir },
      stdio: ["ignore", fd, fd]
    });
    child.once("error", () => {
    });
    child.unref();
    return child.pid;
  } finally {
    closeSync3(fd);
  }
};
function escapeEre(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function buildKillPlan(raw, repoRoot) {
  const value = raw?.pid;
  return {
    pid: isValidPid(value) ? value : null,
    patterns: [`${escapeEre(repoRoot)}/node_modules/\\.bin/`],
    repoRoot
  };
}
var sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
var signalProcess = (pid, signal) => {
  process.kill(pid, signal);
};
function normalizeProcessCommand(command, cwd) {
  const value = command.trim();
  if (!value || isAbsolute2(value) || !cwd || !isAbsolute2(cwd)) return value;
  const argumentStart = value.search(/\s/);
  const executable = argumentStart < 0 ? value : value.slice(0, argumentStart);
  const args = argumentStart < 0 ? "" : value.slice(argumentStart);
  return `${resolve5(cwd, executable)}${args}`;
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
      if (isAbsolute2(command)) {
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
var runProcessMatcher = (bin, args) => new Promise((resolveRun, rejectRun) => {
  try {
    const child = spawn(bin, args, { stdio: "ignore" });
    child.once("error", (error) => rejectRun(error));
    child.once("close", (code) => {
      if (code === null) rejectRun(new Error(`${bin} \u672A\u8FD4\u56DE\u9000\u51FA\u7801`));
      else resolveRun(code);
    });
  } catch (error) {
    rejectRun(error);
  }
});
function desktopExecutables(repoRoot) {
  return ["debug", "release"].map((profile) => join7(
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
    return JSON.parse(await readFile4(desktopFile, "utf8"));
  } catch {
    return null;
  }
}
async function confirmDesktopPid(pid, repoRoot, inspectProcess) {
  const identity = await inspectProcess(pid);
  if (!identity) return false;
  if (!isTuanziProcess(identity, repoRoot)) throw new Error("\u684C\u9762\u8FDB\u7A0B\u8EAB\u4EFD\u4E0E repoRoot \u4E0D\u7B26\uFF0C\u62D2\u7EDD\u53D1\u9001\u4FE1\u53F7");
  return true;
}
function pidAlive2(pid, signal) {
  try {
    signal(pid, 0);
    return true;
  } catch (error) {
    if (error?.code === "ESRCH") return false;
    if (error?.code === "EPERM") return true;
    throw error;
  }
}
async function waitForPidExit(pid, attempts, deps) {
  for (let i = 0; i < attempts; i += 1) {
    if (!pidAlive2(pid, deps.signalProcess)) return true;
    await deps.sleep(100);
  }
  return !pidAlive2(pid, deps.signalProcess);
}
async function killPidGracefully(pid, repoRoot, deps) {
  if (!await confirmDesktopPid(pid, repoRoot, deps.inspectProcess)) return;
  try {
    deps.signalProcess(pid, "SIGTERM");
  } catch (error) {
    if (error?.code === "ESRCH") return;
    throw error;
  }
  if (await waitForPidExit(pid, 15, deps)) return;
  if (!await confirmDesktopPid(pid, repoRoot, deps.inspectProcess)) return;
  try {
    deps.signalProcess(pid, "SIGKILL");
  } catch (error) {
    if (error?.code === "ESRCH") return;
    throw error;
  }
  if (!await waitForPidExit(pid, 3, deps)) throw new Error(`SIGKILL \u540E\u684C\u9762 PID ${pid} \u4ECD\u5B58\u6D3B`);
}
async function checkedMatcher(run, bin, args) {
  const code = await run(bin, args);
  if (code !== 0 && code !== 1) throw new Error(`${bin} \u6267\u884C\u5931\u8D25(exit ${code})`);
  return code;
}
async function killPattern(pattern, run, wait) {
  await checkedMatcher(run, "pkill", ["-f", pattern]);
  for (let i = 0; i < 5; i += 1) {
    if (await checkedMatcher(run, "pgrep", ["-f", pattern]) === 1) return;
    await wait(100);
  }
  await checkedMatcher(run, "pkill", ["-9", "-f", pattern]);
  for (let i = 0; i < 3; i += 1) {
    if (await checkedMatcher(run, "pgrep", ["-f", pattern]) === 1) return;
    await wait(100);
  }
  throw new Error(`pkill -9 \u540E\u4ECD\u6709 pattern \u6B8B\u7559: ${pattern}`);
}
async function realKillTree(plan, deps = {}) {
  const control = {
    inspectProcess: deps.inspectProcess ?? realInspectProcess,
    signalProcess: deps.signalProcess ?? signalProcess,
    runProcessMatcher: deps.runProcessMatcher ?? runProcessMatcher,
    sleep: deps.sleep ?? sleep
  };
  if (plan.pid !== null) {
    if (!isValidPid(plan.pid)) throw new Error("\u6740\u6811\u8BA1\u5212\u5305\u542B\u975E\u6CD5 PID");
    await killPidGracefully(plan.pid, plan.repoRoot, control);
  }
  for (const pattern of plan.patterns) {
    await killPattern(pattern, control.runProcessMatcher, control.sleep);
  }
}
async function wakeDesktop(configRepoPath, deps = {}, mode = "ensure") {
  try {
    const tuanziDir = deps.tuanziDir ?? TUANZI_DIR;
    const desktopFile = join7(tuanziDir, "desktop.json");
    const raw = await readHeartbeat(desktopFile);
    const repoRoot = await discoverRepoRoot(configRepoPath, deps.knownMarketplacesPath);
    if (!repoRoot) return "no-repo";
    const state = await desktopState(raw, repoRoot, deps.inspectProcess ?? realInspectProcess);
    if (state === "mismatch" || state === "unknown") return "failed";
    const running = state === "running";
    if (mode === "ensure" && running) return "already";
    if (bootstrapLockActive(tuanziDir)) return "preparing";
    await mkdir2(tuanziDir, { recursive: true });
    const needsBootstrap = deps.needsBootstrap ?? ((root) => {
      const report = checkEnvironment({ repoRoot: root });
      return !report.cargo || !report.depsInstalled;
    });
    if (needsBootstrap(repoRoot)) {
      if (!claimBootstrapLock(tuanziDir)) return "preparing";
      const logPath2 = join7(tuanziDir, "bootstrap.log");
      let bootstrapPid;
      try {
        await appendFile2(logPath2, `[${(/* @__PURE__ */ new Date()).toISOString()}] spawn: bootstrap @ ${repoRoot} (mode=${mode})
`).catch(() => {
        });
        bootstrapPid = (deps.bootstrapDetached ?? realBootstrapDetached)(repoRoot, tuanziDir, logPath2);
        if (!isValidPid(bootstrapPid)) throw new Error("bootstrap \u672A\u8FD4\u56DE\u6709\u6548 PID");
        if (!setBootstrapLockPid(tuanziDir, bootstrapPid)) throw new Error("bootstrap \u9501\u5199\u5165\u5931\u8D25");
        return "preparing";
      } catch {
        if (isValidPid(bootstrapPid)) {
          try {
            (deps.signalProcess ?? signalProcess)(bootstrapPid, "SIGTERM");
          } catch {
          }
        }
        clearBootstrapLock(tuanziDir);
        return "failed";
      }
    }
    const logPath = join7(tuanziDir, "wake.log");
    if (mode === "restart") {
      if (!forceClaimWakeLock(tuanziDir, Date.now(), running)) return "starting";
      try {
        const killTree = deps.killTree ?? ((plan) => realKillTree(plan, deps));
        await killTree(buildKillPlan(raw, repoRoot));
      } catch (error) {
        releaseWakeLock(tuanziDir);
        throw error;
      }
    } else {
      if (!claimWakeLock(tuanziDir)) return "starting";
    }
    if (!wakeLockOwned(tuanziDir)) return "starting";
    await appendFile2(logPath, `[${(/* @__PURE__ */ new Date()).toISOString()}] spawn: npm run dev @ ${repoRoot} (mode=${mode})
`).catch(() => {
    });
    const launch = deps.spawnDetached ?? ((cwd, path) => realSpawnDetached(cwd, path, deps));
    try {
      const launcherPid = await launch(repoRoot, logPath);
      if (isValidPid(launcherPid)) handoffWakeLock(tuanziDir, launcherPid);
    } catch (error) {
      releaseWakeLock(tuanziDir);
      throw error;
    }
    return mode === "restart" && running ? "restarted" : "spawned";
  } catch {
    return "failed";
  }
}

// src/activity-wake.ts
async function ensureDesktopAwakeOnActivity(sessionId) {
  if (!sessionId || process.env.TUANZI_BRAIN_CALL) return;
  try {
    const config = await readPluginConfig();
    if (config.autoWake) await wakeDesktop(config.repoPath);
  } catch {
  }
}

// src/post-tool-use.ts
async function main() {
  const payload = await readStdinJson();
  const line = payloadToEvent(payload, Date.now());
  if (line) await appendEventLine(line);
  const sessionId = typeof payload.session_id === "string" ? payload.session_id : void 0;
  await touchSession(sessionId);
  await ensureDesktopAwakeOnActivity(sessionId);
}
silentMain(main);
