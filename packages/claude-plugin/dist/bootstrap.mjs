// src/bootstrap.ts
import { spawn as spawn2 } from "node:child_process";
import { appendFileSync, closeSync, existsSync as existsSync2, mkdirSync as mkdirSync2, openSync } from "node:fs";
import { appendFile as appendFile2, mkdir as mkdir3 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { dirname as dirname3, join as join5, resolve as resolve4 } from "node:path";
import { fileURLToPath } from "node:url";

// src/wake.ts
import { execFile, spawn } from "node:child_process";
import { appendFile, mkdir as mkdir2, readFile as readFile2 } from "node:fs/promises";
import { dirname as dirname2, isAbsolute as isAbsolute2, join as join4, resolve as resolve3 } from "node:path";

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
import { delimiter, isAbsolute, join, relative, resolve } from "node:path";
var INSTALL_STAMP = ".tuanzi-install.json";
var INSTALL_STAMP_VERSION = 1;
function defaultReadFile(path) {
  return readFileSync(path, "utf8");
}
function currentNodeMajor() {
  return process.versions.node.split(".")[0] ?? process.versions.node;
}
function dependencyFingerprint(exists, repoRoot, options) {
  const readFile3 = options.readFile ?? defaultReadFile;
  const nodeMajor = options.nodeMajor ?? currentNodeMajor();
  try {
    const rootManifestPath = join(repoRoot, "package.json");
    const lockPath = join(repoRoot, "package-lock.json");
    if (!exists(rootManifestPath) || !exists(lockPath)) return null;
    const rootManifest = readFile3(rootManifestPath);
    const lockContent = readFile3(lockPath);
    const lock = JSON.parse(lockContent);
    if (!lock.packages || typeof lock.packages !== "object") return null;
    const root = resolve(repoRoot);
    const inputs = /* @__PURE__ */ new Map([
      ["package.json", rootManifest],
      ["package-lock.json", lockContent]
    ]);
    for (const workspace of Object.keys(lock.packages).sort()) {
      if (!workspace || workspace.split("/").includes("node_modules")) continue;
      const workspaceRoot = resolve(root, workspace);
      const workspaceRelative = relative(root, workspaceRoot);
      if (!workspaceRelative || workspaceRelative.startsWith("..") || isAbsolute(workspaceRelative)) continue;
      const manifestPath = join(workspaceRoot, "package.json");
      if (exists(manifestPath)) inputs.set(join(workspaceRelative, "package.json"), readFile3(manifestPath));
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
  if (!exists(join(repoRoot, "node_modules/.bin/vite")) || !exists(join(repoRoot, "node_modules/.bin/tauri"))) {
    return false;
  }
  const fingerprint = dependencyFingerprint(exists, repoRoot, options);
  if (!fingerprint) return false;
  try {
    const readFile3 = options.readFile ?? defaultReadFile;
    const stampPath = join(repoRoot, "node_modules", INSTALL_STAMP);
    if (!exists(stampPath)) return false;
    const stamp = JSON.parse(readFile3(stampPath));
    return stamp.version === INSTALL_STAMP_VERSION && stamp.fingerprint === fingerprint && stamp.nodeMajor === (options.nodeMajor ?? currentNodeMajor()) && typeof stamp.installedAt === "number" && Number.isFinite(stamp.installedAt);
  } catch {
    return false;
  }
}
function invalidateInstallStamp(repoRoot) {
  rmSync(join(repoRoot, "node_modules", INSTALL_STAMP), { force: true });
}
function recordSuccessfulInstall(repoRoot, installedAt = Date.now(), options = {}) {
  const fingerprint = dependencyFingerprint(existsSync, repoRoot, options);
  if (!fingerprint) throw new Error("npm \u5DF2\u5B8C\u6210\u4F46\u65E0\u6CD5\u751F\u6210\u4F9D\u8D56\u5B89\u88C5\u6307\u7EB9");
  const nodeModules = join(repoRoot, "node_modules");
  mkdirSync(nodeModules, { recursive: true });
  const stampPath = join(nodeModules, INSTALL_STAMP);
  const temporary = `${stampPath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify({
      version: INSTALL_STAMP_VERSION,
      fingerprint,
      nodeMajor: options.nodeMajor ?? currentNodeMajor(),
      installedAt
    }), "utf8");
    renameSync(temporary, stampPath);
  } catch (error) {
    try {
      rmSync(temporary, { force: true });
    } catch {
    }
    throw error;
  }
}

// src/bootstrap-status.ts
import { createHash as createHash2, randomUUID as randomUUID2 } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join as join2, resolve as resolve2 } from "node:path";
var STATUS_FILE = "bootstrap.json";
var BOOTSTRAP_LOCK_MAX_AGE_MS = 2 * 60 * 6e4;
async function writeBootstrapStatus(tuanziDir, status) {
  await mkdir(tuanziDir, { recursive: true });
  const path = join2(tuanziDir, STATUS_FILE);
  const temporary = `${path}.${process.pid}.${randomUUID2()}.tmp`;
  await writeFile(temporary, JSON.stringify(status), "utf8");
  await rename(temporary, path);
}

// src/wake-lock.ts
var WAKE_LOCK_TTL_MS = 10 * 6e4;

// src/hook-kit.ts
import { homedir } from "node:os";
import { join as join3 } from "node:path";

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
var TUANZI_DIR = process.env.TUANZI_HOME ?? join3(homedir(), ".tuanzi");
var EVENTS_FILE = join3(TUANZI_DIR, "events.jsonl");
var SESSIONS_DIR = join3(TUANZI_DIR, "sessions");
var LEGACY_SESSION_FILE = join3(TUANZI_DIR, "session.json");
var SESSION_STALE_MS = 24 * 36e5;
var SHORTCUTS_FILE = join3(TUANZI_DIR, "shortcuts.jsonl");

// src/wake.ts
function isValidPid(pid) {
  return typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0;
}
function normalizeProcessCommand(command, cwd) {
  const value = command.trim();
  if (!value || isAbsolute2(value) || !cwd || !isAbsolute2(cwd)) return value;
  const argumentStart = value.search(/\s/);
  const executable = argumentStart < 0 ? value : value.slice(0, argumentStart);
  const args = argumentStart < 0 ? "" : value.slice(argumentStart);
  return `${resolve3(cwd, executable)}${args}`;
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
function desktopExecutables(repoRoot) {
  return ["debug", "release"].map((profile) => join4(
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
    return JSON.parse(await readFile2(desktopFile, "utf8"));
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

// src/bootstrap.ts
var BOOTSTRAP_LOG = "bootstrap.log";
var DESKTOP_WAIT_MS = 30 * 6e4;
var COMMAND_PROBE_TIMEOUT_MS = 5e3;
var CURL_TIMEOUT_MS = 32e4;
var RUSTUP_TIMEOUT_MS = 15 * 6e4;
var NPM_INSTALL_TIMEOUT_MS = 30 * 6e4;
var DEFAULT_COMMAND_TIMEOUT_MS = 15 * 6e4;
var KILL_GRACE_MS = 2e3;
var TIMEOUT_EXIT_CODE = 124;
function bootstrapPath() {
  return [join5(homedir2(), ".cargo", "bin"), process.env.PATH ?? "", dirname3(process.execPath)].filter(Boolean).join(":");
}
function terminateCommand(child, signal) {
  if (!child.pid || child.exitCode !== null || child.signalCode) return;
  try {
    if (process.platform === "win32") child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
    }
  }
}
function executeWithTimeout(command, args, cwd, stdio, timeoutMs, onTimeout) {
  return new Promise((resolveResult) => {
    let settled = false;
    let timedOut = false;
    let timeout;
    let forceKill;
    const finish = (code) => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      if (forceKill) clearTimeout(forceKill);
      resolveResult(code);
    };
    try {
      const child = spawn2(command, args, {
        cwd,
        env: { ...process.env, PATH: bootstrapPath() },
        stdio,
        detached: process.platform !== "win32"
      });
      timeout = setTimeout(() => {
        timedOut = true;
        try {
          onTimeout?.();
        } catch {
        }
        terminateCommand(child, "SIGTERM");
        forceKill = setTimeout(() => {
          terminateCommand(child, "SIGKILL");
          finish(TIMEOUT_EXIT_CODE);
        }, KILL_GRACE_MS);
      }, Math.max(1, timeoutMs));
      child.once("error", () => finish(timedOut ? TIMEOUT_EXIT_CODE : 127));
      child.once("exit", (code) => finish(timedOut ? TIMEOUT_EXIT_CODE : code ?? 1));
    } catch {
      finish(127);
    }
  });
}
var runCommand = async (command, args, cwd, logPath, timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS) => {
  mkdirSync2(dirname3(logPath), { recursive: true });
  appendFileSync(logPath, `
[${(/* @__PURE__ */ new Date()).toISOString()}] $ ${command} ${args.join(" ")}
`);
  const fd = openSync(logPath, "a");
  try {
    return await executeWithTimeout(command, args, cwd, ["ignore", fd, fd], timeoutMs, () => {
      appendFileSync(logPath, `[${(/* @__PURE__ */ new Date()).toISOString()}] \u547D\u4EE4\u8D85\u65F6\uFF08\u8D85\u8FC7 ${timeoutMs}ms\uFF09\uFF0C\u5DF2\u8BF7\u6C42\u7EC8\u6B62\u8FDB\u7A0B\u7EC4
`);
    });
  } finally {
    try {
      closeSync(fd);
    } catch {
    }
  }
};
async function commandWorks(command, args, cwd, timeoutMs = COMMAND_PROBE_TIMEOUT_MS) {
  return await executeWithTimeout(command, args, cwd, "ignore", timeoutMs) === 0;
}
async function waitForDesktop(child, desktopFile, repoRoot) {
  let exitCode;
  child.once("exit", (code) => {
    exitCode = code;
  });
  child.once("error", () => {
    exitCode = 127;
  });
  const deadline = Date.now() + DESKTOP_WAIT_MS;
  while (Date.now() < deadline) {
    if (await isDesktopRunning(desktopFile, repoRoot)) {
      child.unref();
      return;
    }
    if (exitCode !== void 0) throw new Error(`npm run dev \u63D0\u524D\u9000\u51FA(exit ${exitCode ?? "unknown"})`);
    await new Promise((resolveWait) => setTimeout(resolveWait, 2e3));
  }
  if (child.pid) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
    }
  }
  throw new Error("\u684C\u9762\u7F16\u8BD1\u542F\u52A8\u8D85\u8FC7 30 \u5206\u949F\uFF0C\u8BF7\u67E5\u770B\u65E5\u5FD7\u540E\u91CD\u8BD5");
}
async function startDesktop(repoRoot, tuanziDir, logPath, onWaiting) {
  appendFileSync(logPath, `
[${(/* @__PURE__ */ new Date()).toISOString()}] $ npm run dev
`);
  const fd = openSync(logPath, "a");
  const child = spawn2("npm", ["run", "dev"], {
    cwd: repoRoot,
    detached: true,
    env: { ...process.env, PATH: bootstrapPath(), TUANZI_HOME: tuanziDir },
    stdio: ["ignore", fd, fd]
  });
  try {
    await onWaiting();
    await waitForDesktop(child, join5(tuanziDir, "desktop.json"), repoRoot);
  } finally {
    try {
      closeSync(fd);
    } catch {
    }
  }
}
async function checked(run, command, args, cwd, logPath, timeoutMs) {
  const code = await run(command, args, cwd, logPath, timeoutMs);
  if (code === TIMEOUT_EXIT_CODE) throw new Error(`${command} ${args[0] ?? ""} \u8D85\u65F6\uFF08\u8D85\u8FC7 ${timeoutMs}ms\uFF09\uFF0C\u5DF2\u7EC8\u6B62`);
  if (code !== 0) throw new Error(`${command} ${args[0] ?? ""} \u5931\u8D25(exit ${code})`);
}
async function runBootstrap(input, deps = {}) {
  const exists = deps.exists ?? existsSync2;
  const run = deps.run ?? runCommand;
  const now = deps.now ?? Date.now;
  const launch = deps.startDesktop ?? startDesktop;
  const logPath = join5(input.tuanziDir, BOOTSTRAP_LOG);
  const startedAt = now();
  let currentPhase = "checking";
  const update = (phase, message, failedPhase) => {
    if (phase !== "ready" && phase !== "failed") currentPhase = phase;
    return writeBootstrapStatus(input.tuanziDir, {
      version: 1,
      pid: process.pid,
      repoRoot: input.repoRoot,
      phase,
      message,
      ...failedPhase ? { failedPhase } : {},
      startedAt,
      updatedAt: now()
    }).catch(() => {
    });
  };
  try {
    await mkdir3(input.tuanziDir, { recursive: true });
    await appendFile2(logPath, `[${(/* @__PURE__ */ new Date()).toISOString()}] bootstrap pid=${process.pid} repo=${input.repoRoot}
`);
    await update("checking", "\u6B63\u5728\u68C0\u67E5\u56E2\u5B50\u8FD0\u884C\u73AF\u5883\u2026");
    if (!exists(join5(input.repoRoot, "packages/desktop/src-tauri/tauri.conf.json"))) {
      throw new Error("\u5B8C\u6574\u56E2\u5B50\u684C\u9762\u6E90\u7801\u4E0D\u5B58\u5728");
    }
    const hasCargo = deps.hasCargo ?? (() => commandWorks("cargo", ["--version"], input.repoRoot));
    if (!await hasCargo()) {
      await update("installing-rust", "\u9996\u6B21\u5524\u9192\uFF1A\u6B63\u5728\u4E3A\u7528\u6237\u76EE\u5F55\u5B89\u88C5 Rust \u5DE5\u5177\u94FE\u2026");
      const runtimeDir = join5(input.tuanziDir, "runtime");
      await mkdir3(runtimeDir, { recursive: true });
      const installer = join5(runtimeDir, "rustup-init.sh");
      await checked(run, "curl", [
        "--fail",
        "--location",
        "--silent",
        "--show-error",
        "--proto",
        "=https",
        "--tlsv1.2",
        "--connect-timeout",
        "15",
        "--max-time",
        "300",
        "https://sh.rustup.rs",
        "--output",
        installer
      ], input.repoRoot, logPath, CURL_TIMEOUT_MS);
      await checked(run, "sh", [
        installer,
        "-y",
        "--no-modify-path",
        "--profile",
        "minimal",
        "--default-toolchain",
        "stable"
      ], input.repoRoot, logPath, RUSTUP_TIMEOUT_MS);
    }
    const depsReady = deps.depsInstalled ?? (() => dependenciesInstalled(exists, input.repoRoot));
    if (!depsReady()) {
      await update("installing-deps", "\u9996\u6B21\u5524\u9192\uFF1A\u6B63\u5728\u5B89\u88C5\u56E2\u5B50\u9879\u76EE\u4F9D\u8D56\u2026");
      invalidateInstallStamp(input.repoRoot);
      await checked(run, "npm", ["install", "--no-audit", "--no-fund"], input.repoRoot, logPath, NPM_INSTALL_TIMEOUT_MS);
      recordSuccessfulInstall(input.repoRoot, now());
    }
    await update("compiling", "\u6B63\u5728\u7F16\u8BD1\u5E76\u542F\u52A8\u684C\u9762\u56E2\u5B50\uFF0C\u9996\u6B21\u53EF\u80FD\u9700\u8981\u51E0\u5206\u949F\u2026");
    await launch(input.repoRoot, input.tuanziDir, logPath, () => update("waiting-desktop", "\u684C\u9762\u7F16\u8BD1\u4ECD\u5728\u540E\u53F0\u8FDB\u884C\uFF0C\u6B63\u5728\u7B49\u5F85\u684C\u9762\u5FC3\u8DF3\u2026"));
    await update("ready", "\u56E2\u5B50\u5DF2\u7ECF\u51FA\u73B0\u5728\u684C\u9762\u4E0A\u3002");
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : "\u672A\u77E5\u51C6\u5907\u9519\u8BEF";
    await appendFile2(logPath, `[${(/* @__PURE__ */ new Date()).toISOString()}] bootstrap failed: ${message}
`).catch(() => {
    });
    await update("failed", `${message}\uFF1B\u8BE6\u89C1 ~/.tuanzi/bootstrap.log`, currentPhase);
    return { ok: false, error: message };
  }
}
function parseArgs(args) {
  const repoIndex = args.indexOf("--repo");
  const homeIndex = args.indexOf("--tuanzi-dir");
  const repoRoot = repoIndex >= 0 ? args[repoIndex + 1] : void 0;
  const tuanziDir = homeIndex >= 0 ? args[homeIndex + 1] : void 0;
  if (!repoRoot || !tuanziDir) throw new Error("bootstrap \u9700\u8981 --repo \u4E0E --tuanzi-dir");
  return { repoRoot, tuanziDir };
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve4(process.argv[1])) {
  try {
    const result = await runBootstrap(parseArgs(process.argv.slice(2)));
    process.exitCode = result.ok ? 0 : 1;
  } catch {
    process.exitCode = 1;
  }
}
export {
  commandWorks,
  runBootstrap,
  runCommand
};
