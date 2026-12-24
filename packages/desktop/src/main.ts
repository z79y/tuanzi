/**
 * 桌面端入口:装配渲染循环 + 状态机 + 交互;M3 起气泡台词走 core TemplateBrain(文案红线归 core)
 * T9 起大脑由 config.json 装配(独立大脑失败经 withFallback 落回模板);聊天/设置是独立窗,经事件总线进出
 * @author ZHANGYU1507
 * @date 2026-09-20
 */
import * as THREE from 'three';
import {
  newPet, settle, settleVacationChange, applyEvent, shouldApplyPetEvent, formatPetMetrics, PetState, Reaction,
  PetBrain, TemplateBrain, IndependentBrain, ClaudeCodeBrain, ClaudeCodeRunner, withFallback,
  TuanziConfig, parseConfig, CHAT_TEXT_MAX, GONE_CHAT_HINT, SETTINGS_SAVED_LINE,
  CHAT_SLOW_HINT, INDEPENDENT_TIMEOUT_MS, ChatTurn, chatFailLine,
  resolveBrain, CliProbe, BrainResolution, INDEPENDENT_INCOMPLETE_LINE,
  utcDay, DEFAULT_CONFIG, detectSettleCrossing, SettleCrossing,
  LEAVE_LINE, SATIETY_WARN_LINE, SATIETY_SOS_LINE, SQUISH_DIZZY_LINES, SPIN_LINES,
  isSessionCountQuestion, sessionCountLine, BORED_LINES, conditionOf,
  ShortcutAction, ShortcutMatch, ShortcutLine, matchShortcut, SHORTCUT_ACTIONS,
  shortcutAckLine, shortcutUnknownAppLine,
  SHORTCUT_FAIL_LINE,
  matchFocusIntent, matchFocusExit, focusStartLine, FOCUS_END_LINE, FOCUS_EXIT_LINE,
  Memo, matchMemoAdd, matchMemoList, matchMemoForget, matchMemoReminder,
  addMemo, addMemoReminder, dueMemoReminders, completeMemoReminders, forgetMemo, deleteMemoById,
  memoAddedLine, MEMO_EMPTY_LINE, memoListLine, memoForgotLine, memoSpokenReminderLine,
  DailyStats, noteEvent, matchTodayStatsQuestion, todayStatsLine, freshDailyStats,
  MemoryJournal, SharedMemoryEvent, noteMemoryEvent, hasSeenMemoryEvent, refreshCompanionMemories,
  CompanionUnlock, companionAppearance, companionUnlockLine, diffCompanionUnlocks, ensureCompanionIdentity,
  matchMemoryQuestion, recentSharedMemories, recentMemoriesLine, getWeeklySummary, weeklySummaryLine,
  MEMORIES_DAMAGED_LINE, MEMORIES_READ_ONLY_LINE,
  matchShellCommand, isShellBlacklisted, isConfirmText, clipShellOutput,
  shellConfirmLine, shellRunLine, shellDoneLine, SHELL_DENIED_LINE, SHELL_FAIL_LINE,
  parseRunRequest, ToolResult, agentTraceLine, RUN_CANCEL_TRACE, SHELL_CONFIRM_ACTIONS, BUTTON_CONFIRM_TEXT,
  PetActionId, nextDoubleClickAction, shouldShowSpinLine,
} from '@tuanzi/core';
import { readActiveSessionCount } from './session-stats';
import { boredomAction } from './boredom';
import { squishDizzy, SqueezeDragWatch } from './squeeze';
import { gazeOffset } from './gaze';
import { HoverStare } from './hover';
import { pickIdleFidget, shouldSleepy, IdleFidget } from './idle-fidget';
import { drainEvents, drainShortcuts } from './event-consumer';
import { writeTextFile, rename, BaseDirectory } from '@tauri-apps/plugin-fs';
import { getCurrentWindow, getAllWindows, currentMonitor, cursorPosition, Window } from '@tauri-apps/api/window';
import { LogicalPosition } from '@tauri-apps/api/dpi';
import { clampToArea, LogicalArea, LogicalPoint, LogicalSize } from './window-placement';
import { emit, listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { BlobSkin } from './blob-skin';
import { TauriFsStore, StatePersistence, RENAME_OPTS, appendChatLog, readChatLog, readChatLogForBackup, readMemos, writeMemos, readDailyStats, writeDailyStats, replaceChatLog, writeSafetyBackup } from './tauri-store';
import { appendRound, parseChatLog, turnToLogLine } from './chat-history';
import { bindInteractions } from './interactions';
import { nextBubbleTs, REACTION_THEME, resolveBubbleHoldMs } from './bubble';
import { ActiveBubble, bubbleActionMatches, bubblePlaybackHides, bubbleTimeoutMatches } from './bubble-lifecycle';
import { mergeFeatureConfigPatch, normalizeFeatureCommand } from './settings-model';
import { readBackupChatAfterWrites } from './backup-model';
import { createLocalDataController } from './local-data-controller';
import { readMemoryJournal, writeMemoryJournal } from './memory-store';
import { ChatOperationGeneration } from './chat-generation';
import {
  ActivationEvidence, ActivationEvidenceWriter, readActivationEvidence, reduceActivationEvidence, writeActivationEvidence,
} from './activation-evidence';
import { ShellExecutionTracker } from './shell-execution-tracker';
import { decideShellCommand } from './shell-command-policy';
import { loadConfig, saveConfig, resolveApiKey } from './llm-config';
import { dispatchReactions } from './reaction-speech';
import { actionForReaction } from './action-feedback';
import {
  EV_CHAT_OPEN, EV_CHAT_SUBMIT, EV_SETTINGS_OPEN, EV_SETTINGS_SAVE, EV_THINKING, EV_CHAT_HIDDEN,
  EV_HISTORY_OPEN, EV_HISTORY_HIDDEN, EV_SPEECH, EV_BUBBLE_ACTION, EV_BUBBLE_PLAYBACK_DONE,
  EV_MEMORIES_UPDATE,
  EV_FEATURE_SNAPSHOT, EV_FEATURE_COMMAND,
  EV_BACKUP_SNAPSHOT_REQUEST, EV_BACKUP_RESTORE_REQUEST,
  EV_DATA_MANAGEMENT_REQUEST,
  ChatSubmitPayload, SettingsSavePayload, SettingsOpenPayload, ThinkingPayload, SpeechPayload,
  BubbleActionPayload, BubblePlaybackDonePayload, FeatureSnapshot, FeatureCommandPayload,
  MemoryHistoryPayload,
  BackupSnapshotRequest, BackupRestoreRequest, DataManagementRequest,
} from './window-bus';
import { BubbleAction, buildPayload } from './bubble-payload';
import {
  createAutoExitTracker, evaluateAutoExit, isPetInteractionEvent, markPetInteraction,
} from './auto-exit';

// 在任何 top-level await 之前记下进程宽限起点,避免大脑/配置初始化耗时偷走自动退出宽限期。
let autoExitTracker = createAutoExitTracker(Date.now());

/**
 * 说话的大脑:默认 TemplateBrain;config.json 配了独立大脑则 withFallback 装配
 * (LLM 失败/超时/空回复自动落回模板,不向外抛错——spec §6)
 * chatBrain = 未包降级的原生大脑:chat 问答路径专用——模板兜底对「有问有答」是答非所问式敷衍
 * (病例 001),失败必须明说(chatFailLine);reaction/打招呼无问答语义,继续走 brain 降级。
 */
let brain: PetBrain = new TemplateBrain();
let chatBrain: PetBrain = brain;
const chatAnswerGeneration = new ChatOperationGeneration();
let config: TuanziConfig = await loadConfig();
/** REQ-018 当前桌面运行内的上一双击动作；重开从配置首项重新开始，不写宠物存档。 */
let lastDoubleClickAction: PetActionId | null = null;
let configMutationChain: Promise<void> = Promise.resolve();

/**
 * 串行执行“读最新配置 → 合并 → 落盘 → 更新内存”，防止并发 patch 基于旧配置互相覆盖。
 *
 * @param mutate 本次完整配置变更；执行时才读取最新 config
 * @returns 本次变更完成后 resolve；失败向调用方抛出且后续队列仍可继续
 */
function queueConfigMutation(mutate: () => Promise<void>): Promise<void> {
  const run = configMutationChain.then(mutate);
  configMutationChain = run.catch((err: unknown) => console.warn('[tuanzi] config mutation failed', err));
  return run;
}

/**
 * CLI 嗅探(REQ-004):Rust detect_clis 与 run_claude_code 同一 PATH 上下文——
 * 探测若在前端另搞一套,nvm 场景会「探到了跑不了/能跑却探不到」。
 * 启动嗅探一次(REQ-004:不在每次开设置窗都起子进程);失败按「都没探到」降级,不挡启动。
 */
async function probeClis(): Promise<CliProbe> {
  try {
    return JSON.parse(await invoke<string>('detect_clis')) as CliProbe;
  } catch (err) {
    console.warn('[tuanzi] detect_clis failed, treat as none found', err);
    return {};
  }
}
let cliProbe: CliProbe = await probeClis();

/** 装配后的真实结果 + 依据(REQ-004:设置窗展示它,不复读 config 字段) */
let effective: BrainResolution = resolveBrain(config.brain, config.llm, cliProbe);

/** 按当前 config 重装配大脑(启动时与保存设置后各调一次);auto 经 resolveBrain 嗅探链落具体大脑 */
async function rearmBrain(): Promise<void> {
  effective = resolveBrain(config.brain, config.llm, cliProbe);
  if (effective.brain === 'independent' && config.llm) {
    const apiKey = await resolveApiKey(config);
    chatBrain = new IndependentBrain({ baseURL: config.llm.baseURL, model: config.llm.model, apiKey });
    brain = withFallback(chatBrain, new TemplateBrain());
  } else if (effective.brain === 'claude-code') {
    // 桌面执行层 = Rust 命令(webview 没有 child_process);凭证由官方 CLI 自理,不经此处
    const runner: ClaudeCodeRunner = (prompt, timeoutMs) =>
      invoke<string>('run_claude_code', { prompt, timeoutMs });
    // timeoutMs=0 不限时(用户裁决:完全按大模型返回节奏显示,由 CLI 自身网络超时兜底)
    chatBrain = new ClaudeCodeBrain(runner, 0);
    brain = withFallback(chatBrain, new TemplateBrain());
  } else {
    chatBrain = new TemplateBrain();
    brain = chatBrain;
  }
}
await rearmBrain();

const store = new TauriFsStore();
const skin = new BlobSkin();

// ── 渲染场景 ──
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
camera.position.z = 3.2;
scene.add(new THREE.AmbientLight(0xffffff, 0.8));
const sun = new THREE.DirectionalLight(0xffffff, 1.2);
sun.position.set(2, 3, 4);
scene.add(sun);
scene.add(skin.group);

const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
// NOTE: 修 Retina 模糊——canvas 固定 80×80,setPixelRatio 一次即可(缓冲 80×dpr,CSS 尺寸不变)
renderer.setPixelRatio(window.devicePixelRatio || 1);
// NOTE: 窗口尺寸三处硬编码(conf.json/index.html/main.ts),改尺寸要同步改
renderer.setSize(80, 80);
renderer.setClearColor(0x000000, 0);
document.getElementById('pet')!.appendChild(renderer.domElement);

/**
 * 气泡窗(窗B)架构(用户提出,controller 采纳):团子窗(窗A)恒 80×80 永不 resize/move,
 * 气泡独立成窗(tauri.conf.json windows[bubble],启动即建、visible:false),
 * 突变全部移入窗B 隐藏态——撑窗路线(EXPANDED/钳制/锚点切换/位移补偿/淡化)是抖动与残影总根源,已拆除。
 * PET 必须等于上面三处硬编码的 80;窗B 尺寸与尾巴尖窗内 x 见 bubble.html(气泡钉左缘,尾巴 left:12 → 尖 +20)。
 */
const PET = 80;
const BUBBLE_WIN = { w: 300, h: 130 };
const TAIL_TIP_X = 20;
const appWindow = getCurrentWindow();
let bubbleHideTimer: ReturnType<typeof setTimeout> | undefined;
let lastBubbleTs = 0;

type CurrentBubble = ActiveBubble & { window: Window };
/** 当前上屏气泡;普通归播放完成事件,确认归 60s 闸,所有收尾先对 ts */
let activeBubble: CurrentBubble | null = null;

/** 结束当前气泡:清计时、停跟随、隐藏;旧 ts 调不到这里(lifecycle 纯函数先把关) */
function finishBubble(bubble: CurrentBubble): void {
  if (activeBubble?.ts !== bubble.ts) return;
  activeBubble = null;
  clearTimeout(bubbleHideTimer);
  stopFollow();
  void bubble.window.hide().catch((err: unknown) => console.warn('[tuanzi] bubble hide failed', err));
}

/** 按 label 解析窗句柄(静态窗启动即随 conf 创建,visible:false);找不到返回 null(调用方 warn)。
 *  NOTE: null 不缓存——窗暂未解析到时允许后续重试,缓存 null 会永久失明 */
const winCache = new Map<string, Window>();
async function resolveWindow(label: string): Promise<Window | null> {
  const hit = winCache.get(label);
  if (hit) return hit;
  const all = await getAllWindows();
  const w = all.find((x) => x.label === label) ?? null;
  if (w) winCache.set(label, w);
  return w;
}

/** 解析窗B 句柄;找不到返回 null(调用方 warn) */
async function resolveBubbleWindow(): Promise<Window | null> {
  return resolveWindow('bubble');
}

/**
 * 将窗口约束进团子所在显示器工作区(避开菜单栏/程序坞);仅查询失败时退化为旧版主屏原点钳位。
 * NOTE: 左侧/上方扩展屏坐标合法且可能为负，成功取得显示器后绝不能再与 0 取大。
 * @param position 期望窗口左上角（逻辑像素）
 * @param size 窗口完整尺寸（逻辑像素）
 * @param sf 团子所在显示器的缩放比
 * @returns 当前显示器内的位置；查询失败时返回非负坐标
 */
async function clampToCurrentMonitor(
  position: LogicalPoint,
  size: LogicalSize,
  sf: number,
): Promise<LogicalPoint> {
  try {
    const mon = await currentMonitor();
    if (mon) {
      const ms = mon.workArea.size.toLogical(sf);
      const mp = mon.workArea.position.toLogical(sf);
      const area: LogicalArea = { x: mp.x, y: mp.y, width: ms.width, height: ms.height };
      return clampToArea(position, size, area);
    }
  } catch (err) {
    console.warn('[tuanzi] monitor query failed, fallback to origin clamp', err);
  }
  return { x: Math.max(0, position.x), y: Math.max(0, position.y) };
}

/** 按团子当前位置重算窗B 位并放置(尾巴尖落脑袋中心;窗口完整钳进当前显示器工作区)。show 前与跟随共用同一实现 */
async function placeBubble(bw: Window): Promise<void> {
  const sf = await appWindow.scaleFactor();
  const head = (await appWindow.outerPosition()).toLogical(sf);
  const position = await clampToCurrentMonitor({
    x: head.x + PET / 2 - TAIL_TIP_X,
    y: head.y - BUBBLE_WIN.h,
  }, { width: BUBBLE_WIN.w, height: BUBBLE_WIN.h }, sf);
  await bw.setPosition(new LogicalPosition(position.x, position.y));
}

/** 跟随注册表(按窗 label):气泡(头顶)与聊天窗(脚下)各自独立跟随,互不干扰 */
const followStops = new Map<string, () => void>();
const followGates = new Map<string, number>();
const followTrailers = new Map<string, ReturnType<typeof setTimeout> | undefined>();

/** 跟随节流(每窗独立):拖拽 moved 高频触发,≤10/s 且带尾随校正(松手后补最后一帧位置) */
function throttledFollow(label: string, place: () => Promise<void>): void {
  const now = Date.now();
  clearTimeout(followTrailers.get(label));
  const last = followGates.get(label) ?? 0;
  if (now - last >= 100) {
    followGates.set(label, now);
    void place().catch((err: unknown) => console.warn('[tuanzi] follow place failed', err));
  } else {
    followTrailers.set(
      label,
      setTimeout(() => {
        followGates.set(label, Date.now());
        void place().catch((err: unknown) => console.warn('[tuanzi] follow place failed', err));
      }, 100),
    );
  }
}

function stopFollowWindow(label: string): void {
  followStops.get(label)?.();
  followStops.delete(label);
  clearTimeout(followTrailers.get(label));
}

/**
 * 启动跟随(visible 期间团子被拖 → 目标窗实时跟):优先窗A onMoved 事件;
 * 事件走不通降级 100ms 轮询(与气泡同策略,取舍已登记)。
 */
async function followWindow(target: Window, place: () => Promise<void>): Promise<void> {
  stopFollowWindow(target.label);
  const run = (): void => throttledFollow(target.label, place);
  try {
    followStops.set(target.label, await appWindow.onMoved(run));
  } catch (err) {
    console.warn('[tuanzi] onMoved unavailable, fallback to 100ms poll', err);
    const timer = setInterval(run, 100);
    followStops.set(target.label, () => clearInterval(timer));
  }
}

/** 气泡窗跟随启停的薄封装(label 固定 bubble,兼容既有调用点) */
async function startFollow(bw: Window): Promise<void> {
  await followWindow(bw, () => placeBubble(bw));
}
function stopFollow(): void {
  stopFollowWindow('bubble');
}

/**
 * 气泡上屏:原子写 bubble.json → 按团子当前位置放置窗B(隐藏态)→ show → 启动跟随 → 默认 5s 后停跟随+hide。
 * 团子窗口零调用(架构裁决:窗A 永不 resize/move);「气泡相对团子固定」是完整语义——
 * show 时按当前位置算,visible 期间团子被拖动则气泡实时跟随(用户点名升级)。
 * 失败语义(沿用保底线):任何一步失败 console.warn 且窗B 保持隐藏,绝不污染团子窗。
 * NOTE: 全程逻辑像素——outerPosition 是物理像素,Retina(sf=2)下先 toLogical。
 */
let logChain: Promise<void> = Promise.resolve();

/**
 * 记录一句话:jsonl 落盘(失败只 warn,记录是锦上添花不挡台词)+ 广播给记录窗实时追加
 * NOTE: 多条必须一次 appendChatLog 写入(单写调用保序)——逐条 fire-and-forget 的并发 append
 *       会在文件里乱序(团子回话跑到用户提问前),乱序病例见 .problems/001。
 *       且所有写入经 logChain 串行排队(同 StatePersistence 串行模式)——连发气泡的两批 append 也不许竞态。
 * (记录窗没在跑时 emit 是空投递,无害;它下次打开会全量重读)
 */
function logSpeech(turns: ChatTurn[]): void {
  if (localDataController.isRestoreInProgress()) return;
  if (turns.length === 0) return;
  logChain = logChain
    .then(async () => {
      await appendChatLog(turns.map(turnToLogLine));
      chatLogCount += turns.length;
      void emitFeatureSnapshot();
    })
    .catch((err: unknown) => console.warn('[tuanzi] chat log append failed', err));
  for (const turn of turns) {
    emit<SpeechPayload>(EV_SPEECH, { turn }).catch(() => {});
  }
}

/**
 * 气泡总入口:写 bubble.json(窗B 轮询消费)→ 定位 show → 跟随 → 落记录 → 生命周期分流。
 * 普通气泡由窗B尾页完成事件隐藏;REQ-006:确认气泡带按钮,holdMs=shellConfirmMs,主窗 60s 硬闸到期作废。
 * 压制规则:pendingShell 存活(确认气泡等决策)期间,其他气泡一律降级为只进记录窗——确认气泡优先级最高。
 * @returns 写入的气泡 ts(调用方用它校验按钮点击是不是当前这笔);被压制/未 show 成功归 null
 */
async function showBubble(
  text: string,
  reaction?: Reaction,
  log: 'bubble' | 'none' = 'bubble',
  opts: { holdMs?: number; actions?: BubbleAction[]; onTimeout?: () => void } = {},
): Promise<number | null> {
  if (localDataController.isRestoreInProgress()) return null;
  if (pendingShell && !opts.actions) {
    if (log === 'bubble') logSpeech([{ role: 'pet', kind: 'bubble', text, ts: Date.now() }]);
    return null;
  }
  const theme = (reaction && REACTION_THEME[reaction]) ?? REACTION_THEME.happy!; // 无 reaction(如 onStatus)兜底 happy 组
  let bw: Window | null = null;
  const ts = nextBubbleTs(Date.now(), lastBubbleTs);
  const kind: ActiveBubble['kind'] = opts.actions ? 'confirm' : 'normal';
  let previousBubble: CurrentBubble | null = null;
  lastBubbleTs = ts;
  try {
    // 1. 原子写 bubble.json(tmp+rename,窗B 150ms 轮询消费;覆盖写 = 连发气泡刷新内容;长文不截断,窗B分页)
    const payload = buildPayload(text, theme, ts, opts.actions);
    const tmp = '.tuanzi/bubble.json.tmp';
    await writeTextFile(tmp, JSON.stringify(payload), { baseDir: BaseDirectory.Home });
    await rename(tmp, '.tuanzi/bubble.json', RENAME_OPTS);

    // 2. 解析窗口后、place/show 的 await 前先安装新身份:迟到完成/超时只能命中旧 ts,不能击落新泡
    bw = await resolveBubbleWindow();
    if (!bw) throw new Error('bubble window not found');
    previousBubble = activeBubble;
    activeBubble = { ts, kind, window: bw };
    clearTimeout(bubbleHideTimer);
    await placeBubble(bw);
    await bw.show();
  } catch (err) {
    // show 失败时恢复进入换泡前的身份;写盘失败根本没换身份,不动 activeBubble
    if (bw && activeBubble?.ts === ts) activeBubble = previousBubble;
    console.warn('[tuanzi] bubble window failed', err);
    return null; // 未 show 成功就不装跟随/隐藏计时,窗B 维持隐藏
  }
  // 3. 启动跟随(visible 期间团子被拖 → 气泡实时跟)
  await startFollow(bw);
  // 台词进记录(chat 回话由调用方传 'none'——它走成对写,不在这里重复记)
  if (log === 'bubble') logSpeech([{ role: 'pet', kind: 'bubble', text, ts }]);
  // 4. 生命周期分流:普通气泡等窗B尾页完成事件;确认气泡保留主窗 60s 硬闸
  if (kind === 'confirm') {
    bubbleHideTimer = setTimeout(() => {
      const current = activeBubble;
      if (!current || !bubbleTimeoutMatches(current, ts)) return;
      finishBubble(current);
      opts.onTimeout?.();
    }, resolveBubbleHoldMs(opts.holdMs));
  }
  return ts;
}

/**
 * 阈值播报(REQ-001 R5):settle 下行穿越 60 提醒 / 10 求救 / 饿扁 leave。
 * R2 免打扰:聊天/思考期只进记录窗不上气泡;R4 预算:仅 warn 档受约束,
 * SOS 与饿扁是告警档——职责就是喊用户回来救,豁免预算。
 */
function announceSettleCrossing(crossing: SettleCrossing | null): void {
  if (!crossing) return;
  const text =
    crossing === 'leave' ? LEAVE_LINE
    : crossing === 'satiety_sos' ? SATIETY_SOS_LINE
    : SATIETY_WARN_LINE;
  const theme: Reaction | undefined = crossing === 'satiety_warn' ? undefined : 'sad';
  if (automaticSpeechQuietNow()) {
    logSpeech([{ role: 'pet', kind: 'bubble', text, ts: Date.now() }]); // 免打扰/专注/害羞:留记录不上屏
    return;
  }
  if (crossing === 'satiety_warn') {
    if (Date.now() - lastAutoSpeechAt < DEFAULT_CONFIG.autoSpeechBudgetMs) {
      logSpeech([{ role: 'pet', kind: 'bubble', text, ts: Date.now() }]); // 预算压掉:记录留痕
      return;
    }
    lastAutoSpeechAt = Date.now();
  }
  void showBubble(text, theme); // showBubble 默认落盘(log='bubble'),无需重复记
}

/**
 * 久坐提醒(F1「它陪你一起坐麻了」):无交互 45min 打哈欠(只演不说)、90min 喊话。
 * 档位只升不降,喊过不复读;任何事件(用户互动/编码事件)清零——见 applyAndReact。
 * 喊话守免打扰(聊天/思考期只进记录窗);不吃说话预算(档位本身就是节流)。
 */
let lastActivityAt = Date.now();
let boredomStage = 0;

/** 记录真实用户互动;只刷新自动退出锚,不改变 F1 既有的「任何事件都算活动」语义。
 * @param eventAt 互动发生时刻 ms epoch,缺省取当前时刻
 */
function notePetInteraction(eventAt: number = Date.now()): void {
  autoExitTracker = markPetInteraction(autoExitTracker, eventAt);
}

function checkBoredom(): void {
  if (state.gone || focusing) return; // 饿扁趴着没力气闹;专注中它也在趴着,不无聊
  const action = boredomAction(Date.now() - lastActivityAt, boredomStage, DEFAULT_CONFIG, config.boredomEnabled);
  if (action === 'none') return;
  boredomStage = action === 'nudge' ? 2 : 1;
  void emitFeatureSnapshot(); // F1 阶段变化后,功能面板倒计时/状态立即更新
  if (action === 'yawn') {
    skin.play('sleep'); // 打哈欠犯困(不说话,纯氛围)
    return;
  }
  skin.play('greet'); // 蹦起来引起注意
  const pool = BORED_LINES[conditionOf(state)];
  const text = pool[Math.floor(Math.random() * pool.length)]!;
  if (automaticSpeechQuietNow()) {
    logSpeech([{ role: 'pet', kind: 'bubble', text, ts: Date.now() }]);
    return;
  }
  void showBubble(text, 'happy');
}

/** REQ-009 闲置小动作/打瞌睡:忙(思考/被捏/专注/饿扁)不播也不困;深夜闲置久了困;否则 90s+ 播一个小动作 */
let lastFidget: IdleFidget = 'none';
function checkIdleFidgets(): void {
  const idleMs = Date.now() - lastActivityAt;
  const hour = new Date().getHours();
  if (interactionLocked || squeezingNow || focusing || state.gone) {
    if (squeezingNow || interactionLocked) skin.setSleepy(false); // 被捏/思考时吵醒;专注/饿扁不动它(本来也是趴着)
    return;
  }
  if (shouldSleepy(idleMs, hour)) {
    skin.setSleepy(true);
    return; // 睡着不蹦:打瞌睡优先级高于小动作
  }
  skin.setSleepy(false);
  const f = pickIdleFidget(idleMs, hour, lastFidget);
  if (f === 'none') return;
  lastFidget = f;
  if (f === 'look') skin.playLook();
  else skin.playHop();
}

// ── 聊天窗(窗C)/ 设置窗(窗D):独立窗 + 事件总线,同气泡窗的多窗范式 ──
/** 窗尺寸与 conf.json/html 三处硬编码同步,改尺寸要三处一起改 */
const CHAT_WIN = { w: 280, h: 56 };
const SETTINGS_WIN = { w: 420, h: 560 };
const HISTORY_WIN = { w: 340, h: 480 };

/**
 * 把窗放到团子正下方(横向居中),并按自身完整尺寸钳进当前显示器工作区;
 * 显示器查询失败退化为 ≥0 钳位(与 placeBubble 同款保底)
 */
async function placeBelowPet(
  w: Window,
  size: { w: number; h: number },
  gapPx = 8, // 顶边与团子窗底的缝隙;聊天窗按用户布局需求钉 4px(设置窗维持 8 不变)
): Promise<void> {
  const sf = await appWindow.scaleFactor();
  const head = (await appWindow.outerPosition()).toLogical(sf);
  const position = await clampToCurrentMonitor({
    x: head.x + PET / 2 - size.w / 2,
    y: head.y + PET + gapPx,
  }, { width: size.w, height: size.h }, sf);
  await w.setPosition(new LogicalPosition(position.x, position.y));
}

/** 聊天窗开关:可见则收起(同时停跟随);否则钉在团子正下方(4px 缝)→ show → 启动跟随 → 通知窗C 聚焦输入 */
async function toggleChat(): Promise<void> {
  const w = await resolveWindow('chat');
  if (!w) {
    console.warn('[tuanzi] chat window not found');
    return;
  }
  try {
    if (await w.isVisible()) {
      stopFollowWindow('chat');
      await w.hide();
      chatOpen = false; // R2 免打扰闸门:关窗即解除
      return;
    }
    await placeBelowPet(w, CHAT_WIN, 4);
    await w.show();
    chatOpen = true; // R2 免打扰闸门:开窗即上岗
    await followWindow(w, () => placeBelowPet(w, CHAT_WIN, 4)); // visible 期间团子被拖 → 聊天窗实时跟
    await emit<ThinkingPayload>(EV_CHAT_OPEN, { thinking: interactionLocked });
  } catch (err) {
    console.warn('[tuanzi] chat toggle failed', err);
  }
}

/** 设置窗开关:普通入口可见则收起；指定页签时保持打开并深链，例如一级「动作」菜单。 */
async function toggleSettings(tab?: SettingsOpenPayload['tab']): Promise<void> {
  const w = await resolveWindow('settings');
  if (!w) {
    console.warn('[tuanzi] settings window not found');
    return;
  }
  try {
    if (await w.isVisible()) {
      if (!tab) {
        await w.hide();
        return;
      }
    } else {
      await placeBelowPet(w, SETTINGS_WIN);
      await w.show();
    }
    await refreshSessionSnapshot();
    // REQ-004 可视化 + F1-F6 统一面板:发「配置 + 装配结果 + 功能快照」,设置窗不自行读业务文件
    await emit<SettingsOpenPayload>(EV_SETTINGS_OPEN, { config, effective, features: buildFeatureSnapshot(), tab });
  } catch (err) {
    console.warn('[tuanzi] settings toggle failed', err);
  }
}

/** 记录窗开关:可见则收起(同时停跟随);否则钉在团子下方 → show → 启动跟随 → 通知窗F 全量渲染 */
async function toggleHistory(): Promise<void> {
  const w = await resolveWindow('history');
  if (!w) {
    console.warn('[tuanzi] history window not found');
    return;
  }
  try {
    if (await w.isVisible()) {
      stopFollowWindow('history');
      await w.hide();
      return;
    }
    await placeBelowPet(w, HISTORY_WIN);
    await w.show();
    await followWindow(w, () => placeBelowPet(w, HISTORY_WIN)); // visible 期间团子被拖 → 记录窗实时跟
    await emit<MemoryHistoryPayload>(EV_HISTORY_OPEN, memoryHistoryPayload());
  } catch (err) {
    console.warn('[tuanzi] history toggle failed', err);
  }
}

/** 思考期交互锁(用户原话:思考过程中只能拖动,不能响应其他事件);只锁用户交互,hooks/MCP 事件照常进状态机 */
let interactionLocked = false;

/**
 * 说话仲裁现场信号(REQ-001):
 * chatOpen = 聊天窗可见中(R2 免打扰:自动台词只进记录窗);
 * lastAutoSpeechAt = 预算锚点(R4:非告警自动台词每 autoSpeechBudgetMs 最多一句,落地才消耗)
 */
let chatOpen = false;
let lastAutoSpeechAt = 0;

/** F3 专注态(陪我专注):专注期它趴下陪你安静——一切自动台词(含告警/阈值/久坐/里程碑)
 * 全部 log-only 进记录窗,不上气泡;用户主动互动(聊天/喂食/抚摸)照常。
 * 内存态不落盘:重启 = 专注破功,可接受。
 */
let focusing = false;
/** 钉住只锁本次运行的主窗拖拽,不写 config.json;重启自然恢复为 false */
let pinned = false;
let focusUntil: number | null = null; // 功能面板剩余时间锚点(运行时状态,不落盘)
let focusMinutes: number | null = null; // 当前专注真实时长(分钟);自然到点写入共同回忆
let focusTimer: ReturnType<typeof setTimeout> | undefined;

async function enterFocus(minutes: number): Promise<void> {
  focusing = true;
  focusUntil = Date.now() + minutes * 60_000;
  focusMinutes = minutes;
  interactionUi.setFocusing(true);
  skin.play('sleep'); // 趴下陪你
  await showBubble(focusStartLine(minutes));
  clearTimeout(focusTimer);
  focusTimer = setTimeout(() => void exitFocus(true), minutes * 60_000);
  void emitFeatureSnapshot();
}

async function exitFocus(timeUp: boolean): Promise<void> {
  if (!focusing) return;
  // 自然到点的源时间取计划结束锚点，而非延迟执行的回调时刻;提前退出不产生完成事实。
  const completedAt = focusUntil ?? Date.now();
  const completedMinutes = focusMinutes;
  focusing = false;
  focusUntil = null;
  focusMinutes = null;
  interactionUi.setFocusing(false);
  clearTimeout(focusTimer);
  let companionUnlocks: CompanionUnlock[] = [];
  if (timeUp && completedMinutes !== null) {
    companionUnlocks = noteMemory({ type: 'focus_completed', minutes: completedMinutes }, completedAt, state, state);
  }
  if (companionUnlocks.length > 0) {
    // 专注完成与纪念解锁属于同一事件：奖励文案替代普通到点台词，不能连发两句。
    await announceCompanionUnlocks(companionUnlocks);
  } else {
    skin.play('greet'); // 蹦起来
    await showBubble(timeUp ? FOCUS_END_LINE : FOCUS_EXIT_LINE);
  }
  void emitFeatureSnapshot();
}

/** 全局安静闸门(R2 免打扰 + F3 专注):自动台词只进记录窗 */
function quietNow(): boolean {
  return chatOpen || interactionLocked || focusing;
}

/** 自动台词额外遵守害羞禁言；用户明确请求的回答/确认不走这个闸门。 */
function automaticSpeechQuietNow(): boolean {
  return quietNow() || skin.shying;
}

// ── F1-F6 功能面板:主窗统一快照/命令执行;设置窗只渲染与发意图 ──
let featureRevision = 0;
let sessionSnapshot: FeatureSnapshot['sessions'] = { count: null, readAt: 0 };

/** F2 刷新:只在打开面板/用户点刷新时读 sessions 档,倒计时显示不触发文件 I/O */
async function refreshSessionSnapshot(): Promise<void> {
  sessionSnapshot = { count: await readActiveSessionCount(Date.now()), readAt: Date.now() };
}

/** 当前日统计:快照时刻跨 UTC 日则给空表,不把昨日数据伪装成今天 */
function currentDailyStats(now: number): DailyStats {
  const today = utcDay(now);
  return dailyStats.day === today ? dailyStats : freshDailyStats(today);
}

/** 组装 F1-F6 全量快照;revision 单调递增,设置窗据此拒绝旧快照回填 */
function buildFeatureSnapshot(): FeatureSnapshot {
  const now = Date.now();
  featureRevision += 1;
  return {
    revision: featureRevision,
    boredom: {
      enabled: config.boredomEnabled,
      stage: boredomStage,
      lastActivityAt,
      paused: state.gone ? 'gone' : focusing ? 'focusing' : null,
      yawnMs: DEFAULT_CONFIG.boredYawnMs,
      nudgeMs: DEFAULT_CONFIG.boredNudgeMs,
    },
    sessions: sessionSnapshot,
    autoExit: { enabled: config.autoExitEnabled, idleMs: DEFAULT_CONFIG.autoExitIdleMs },
    autoWake: { enabled: config.autoWake },
    vacation: { enabled: config.vacationMode },
    focus: { focusing, until: focusUntil },
    dailyStats: currentDailyStats(now),
    memos: memoList.map((m) => ({ ...m })),
    shortcuts: { builtin: SHORTCUT_ACTIONS, apps: { ...(config.shortcuts?.apps ?? {}) } },
    dataManagement: {
      chatEntries: chatLogCount,
      memoEntries: memoList.length,
      memoryEntries: memoryJournal.memories.length,
      companionUnlocks: memoryJournal.companion.unlocks.length,
    },
  };
}

/** 推送最新功能快照;设置窗隐藏时 emit 空投递,无害 */
async function emitFeatureSnapshot(): Promise<void> {
  await emit<FeatureSnapshot>(EV_FEATURE_SNAPSHOT, buildFeatureSnapshot())
    .catch((err: unknown) => console.warn('[tuanzi] feature snapshot emit failed', err));
}

/** 应用功能配置 patch:进入串行队列后才读取最新配置，避免并发丢补丁。 */
function applyFeatureConfigPatch(patch: Parameters<typeof mergeFeatureConfigPatch>[1]): Promise<void> {
  return queueConfigMutation(async () => {
    const previous = config;
    const next = parseConfig(mergeFeatureConfigPatch(previous, patch));
    const vacationChanged = previous.vacationMode !== next.vacationMode;
    await saveConfig(next);
    // NOTE: 落盘 await 期间仍可能有编码事件;必须基于此刻最新 state 切换,不能用保存前快照覆盖它们。
    if (vacationChanged) {
      state = settleVacationChange(state, Date.now(), previous.vacationMode, next.vacationMode);
    }
    config = next;
    if (vacationChanged) {
      renderPet();
      enqueuePersist();
    }
    if (!previous.boredomEnabled && config.boredomEnabled) {
      lastActivityAt = Date.now();
      boredomStage = 0;
    }
    if (!config.boredomEnabled) boredomStage = 0;
    if (!previous.autoExitEnabled && config.autoExitEnabled) {
      autoExitTracker = createAutoExitTracker(Date.now()); // 重新开启给完整宽限期,不沿用关闭前的旧锚
    }
    interactionUi.setApps(config.shortcuts?.apps ?? {}); // F6 菜单热更新走 interactions 延迟闸,绝不碰 popup 中菜单
    await emitFeatureSnapshot();
  });
}

/** 双击与动作列表共用的本体播放出口；列表预览不在这里推进双击轮换游标。 */
let lastSpinLineAt: number | null = null;
function playRequestedAction(action: PetActionId): void {
  if (state.gone || focusing) return;
  lastActivityAt = Date.now();
  skin.setSleepy(false);
  skin.playAction(action);
  if (action === 'spin') {
    const now = Date.now();
    if (shouldShowSpinLine(lastSpinLineAt, now, DEFAULT_CONFIG.spinSpeechCooldownMs)) {
      lastSpinLineAt = now;
      void showBubble(SPIN_LINES[Math.floor(Math.random() * SPIN_LINES.length)]!, 'happy');
    }
  }
}

/** 功能命令唯一入口:先 normalize,再复用主窗既有业务通路;坏命令静默丢弃 */
async function handleFeatureCommand(raw: FeatureCommandPayload): Promise<void> {
  if (localDataController.isDrainPaused() || localDataController.isRestoreInProgress()) return;
  const cmd = normalizeFeatureCommand(raw);
  if (!cmd) return;
  notePetInteraction();
  switch (cmd.kind) {
    case 'refresh':
      if (cmd.target === 'sessions') await refreshSessionSnapshot();
      await emitFeatureSnapshot();
      return;
    case 'focus-start':
      await enterFocus(cmd.minutes);
      return;
    case 'focus-stop':
      await exitFocus(false);
      return;
    case 'memo-add': {
      const now = Date.now();
      const reminder = matchMemoReminder(cmd.text, now);
      const next = reminder ? addMemoReminder(memoList, reminder, now) : addMemo(memoList, cmd.text, now);
      if (!next) return;
      memoList = next;
      enqueueMemos();
      await emitFeatureSnapshot();
      return;
    }
    case 'memo-delete': {
      const next = deleteMemoById(memoList, cmd.id);
      if (!next) return;
      memoList = next;
      enqueueMemos();
      await emitFeatureSnapshot();
      return;
    }
    case 'action-play':
      playRequestedAction(cmd.action);
      return;
    case 'config-patch':
      await applyFeatureConfigPatch(cmd.patch);
      return;
  }
}

/**
 * 团子 shell(聊天窗跑腿):手动命令的信任闸在设置窗「命令免确认」开关——
 * 关闭 = 条条确认(举着命令原文问「确定」);打开 = 永久豁免直接跑;
 * Agent 自动 RUN 仅只读白名单直跑,其余逐条确认。
 * 灭世命令(黑名单)两种模式都拒跑。命令原文+退出码+输出全文进记录窗(可审计)。
 */
/** agent 待确认上下文(REQ-005):大脑请求的命令被批准后要接着喂第 2 轮,带上原始问句与提问时刻 */
let pendingShell: {
  command: string;
  until: number;
  /** 发起命令的聊天代际；手动与 agent 确认共用，旧代际获批也不得执行或交付。 */
  generation: number;
  agent?: { text: string; askedAt: number };
  /** REQ-006:确认气泡的 ts——按钮点击据此对号,旧气泡的迟到点击忽略(防串单) */
  bubbleTs?: number;
} | null = null;

/** 恢复前在途 shell 计数器；等待范围包含结果处理与审计入队。 */
const shellExecutionTracker = new ShellExecutionTracker();

/** 待确认命令作废(点取消/超时/打字改口):清闸 + 留痕进记录窗(agent/手动同款,可审计);幂等 */
function cancelPendingShell(): void {
  if (!pendingShell) return;
  pendingShell = null;
  logSpeech([{ role: 'pet', kind: 'bubble', text: RUN_CANCEL_TRACE, ts: Date.now() }]);
}

/** 批准待确认命令(气泡按钮/打字「确定」同闸):一次性;过期不执行,作废留痕 */
function approvePendingShell(confirmText?: string): void {
  if (localDataController.isDrainPaused() || localDataController.isRestoreInProgress()) return;
  const p = pendingShell;
  if (!p) return;
  pendingShell = null;
  if (!chatAnswerGeneration.isCurrent(p.generation)) return;
  if (Date.now() > p.until) {
    logSpeech([{ role: 'pet', kind: 'bubble', text: RUN_CANCEL_TRACE, ts: Date.now() }]);
    return;
  }
  // REQ-005:agent 请求的命令获批 → 接着跑腿喂第 2 轮;手动 shell 获批 → 跑完报摘要
  if (p.agent) void runAgentTool(p.command, p.agent.text, p.agent.askedAt, p.generation);
  else void runShellCommand(p.command, confirmText ?? BUTTON_CONFIRM_TEXT, Date.now(), p.generation);
}

/**
 * 举命令问(REQ-006):确认气泡带确定/取消按钮,停留与确认闸同寿命(shellConfirmMs);
 * 气泡寿尽 = 闸过期:超时即作废。返回气泡 ts 供 pendingShell.bubbleTs 对号。
 */
function askConfirmBubble(cmd: string, log: 'bubble' | 'none'): Promise<number | null> {
  return showBubble(shellConfirmLine(cmd), undefined, log, {
    holdMs: DEFAULT_CONFIG.shellConfirmMs,
    actions: SHELL_CONFIRM_ACTIONS.map((a) => ({ ...a })),
    onTimeout: cancelPendingShell,
  });
}

/** 聊天窗收到 shell 意图:黑名单拒跑 / 非豁免先问 / 豁免直跑 */
async function handleShell(text: string, askedAt: number, cmd: string, generation: number): Promise<void> {
  if (!chatAnswerGeneration.isCurrent(generation)) return;
  const decision = decideShellCommand({
    origin: 'manual', command: cmd, shellTrust: config.shellTrust, blacklisted: isShellBlacklisted(cmd),
  });
  if (decision === 'deny') {
    answerDirectly(text, askedAt, SHELL_DENIED_LINE, generation);
    return;
  }
  if (decision === 'confirm') {
    // 确认气泡先行(拿到 ts 对号),问答成对照旧进记忆与记录(气泡不重复记)
    const bubbleTs = await askConfirmBubble(cmd, 'none');
    if (localDataController.isDrainPaused() || localDataController.isRestoreInProgress() || !chatAnswerGeneration.isCurrent(generation)) {
      if (activeBubble?.ts === bubbleTs) finishBubble(activeBubble);
      return;
    }
    pendingShell = {
      command: cmd, until: Date.now() + DEFAULT_CONFIG.shellConfirmMs, generation,
      ...(bubbleTs !== null ? { bubbleTs } : {}),
    };
    logChatPair(text, askedAt, shellConfirmLine(cmd), generation);
    return;
  }
  await showBubble(shellRunLine(cmd), undefined, 'none'); // 豁免也报一声:跑了什么看得见
  await runShellCommand(cmd, text, askedAt, generation);
}

/** 真正执行:恢复等待计数覆盖结果处理与审计入队，不能仅覆盖 invoke 等待。 */
async function runShellCommand(cmd: string, text: string, askedAt: number, generation: number): Promise<void> {
  if (localDataController.isDrainPaused() || localDataController.isRestoreInProgress() || !chatAnswerGeneration.isCurrent(generation)) return;
  shellExecutionTracker.begin();
  try {
    const raw = await invoke<string>('run_shell', { command: cmd });
    const res = JSON.parse(raw) as { code: number; stdout: string; stderr: string };
    const summary = shellDoneLine(res.code);
    const detail =
      `$ ${cmd}\n(exit ${res.code})\n${clipShellOutput(res.stdout)}` +
      (res.stderr.trim() ? `\nstderr:\n${clipShellOutput(res.stderr)}` : '');
    commitChatSideEffects(generation, () => {
      chatHistory = appendRound(chatHistory, { text, ts: askedAt }, { text: summary, ts: Date.now() });
      logSpeech([
        { role: 'user', kind: 'chat', text, ts: askedAt },
        { role: 'pet', kind: 'chat', text: `${summary}\n${detail}`, ts: Date.now() },
      ]);
      void showBubble(summary, res.code === 0 ? undefined : 'sad', 'none');
    });
  } catch (err) {
    console.warn('[tuanzi] shell failed', err);
    answerDirectly(text, askedAt, SHELL_FAIL_LINE, generation);
  } finally {
    shellExecutionTracker.end();
  }
}

/**
 * 快捷指令执行(F6):先应一声再动手;失败明说(降级透明)。
 * Rust 侧 run_shortcut 是白名单枚举执行层,action 之外的东西过不了桥。
 */
async function executeShortcut(action: ShortcutAction, target?: string): Promise<void> {
  await showBubble(shortcutAckLine(action, target));
  try {
    await invoke('run_shortcut', { action, target });
  } catch (err) {
    console.warn('[tuanzi] shortcut failed', err);
    await showBubble(SHORTCUT_FAIL_LINE);
  }
}

/** 聊天窗通路:设置/记录开窗,其余直接办(高危指令已随关机/重启下架,见病例 003) */
async function handleChatShortcut(sc: ShortcutMatch): Promise<void> {
  if (sc.action === 'open_settings') {
    await showBubble(shortcutAckLine('open_settings'));
    await toggleSettings();
    return;
  }
  if (sc.action === 'open_history') {
    await showBubble(shortcutAckLine('open_history'));
    await toggleHistory();
    return;
  }
  await executeShortcut(sc.action, sc.action === 'open_app' ? sc.appName : undefined);
}

/** CLI 通路(shortcuts.jsonl):App 白名单校验归桌面(config 所有者) */
function handleCliShortcut(line: ShortcutLine): void {
  if (line.action === 'open_settings') {
    void toggleSettings();
    return;
  }
  if (line.action === 'open_history') {
    void toggleHistory();
    return;
  }
  if (line.action === 'open_app') {
    // hook 不读 config,只提取了目标原名;昵称或应用名对上白名单才办
    const hit = Object.entries(config.shortcuts?.apps ?? {})
      .find(([nick, name]) => nick === line.target || name === line.target);
    if (!hit) {
      void showBubble(shortcutUnknownAppLine(line.target ?? ''));
      return;
    }
    void executeShortcut('open_app', hit[1]);
    return;
  }
  void executeShortcut(line.action);
}

/** 思考态切换:皮肤眼珠转圈 + 菜单置灰 + 事件总线广播(窗C 输入框禁用);回复/出错/超时归 false */
function setThinking(on: boolean): void {
  if (interactionLocked === on) return;
  interactionLocked = on;
  skin.setThinking(on);
  interactionUi.setThinking(on);
  void emit<ThinkingPayload>(EV_THINKING, { thinking: on }).catch((err: unknown) =>
    console.warn('[tuanzi] thinking emit failed', err),
  );
}

/**
 * 所有聊天答案的统一副作用边界：上下文、chat-log、记录窗与回答气泡必须同属当前代际。
 * 恢复锁与代际缺一不可；异步直通不能绕过这里直接 append。
 */
function commitChatSideEffects(generation: number, effect: () => void): boolean {
  if (localDataController.isRestoreInProgress()) return false;
  return chatAnswerGeneration.deliver(generation, effect);
}

/** 成对记 chat 轮(不进大脑的固定应答共用):进记忆 + 记录窗;气泡由调用方自理 */
function logChatPair(text: string, askedAt: number, reply: string, generation: number): void {
  commitChatSideEffects(generation, () => {
    chatHistory = appendRound(
      chatHistory, { text, ts: askedAt }, { text: reply, ts: Date.now() },
    );
    logSpeech(chatHistory.slice(-2));
  });
}

/** 直通回答(F2 计数 / F5 备忘录共用):不进大脑的固定应答,照常成对记 chat 轮(气泡不重复记) */
function answerDirectly(text: string, askedAt: number, reply: string, generation: number): void {
  commitChatSideEffects(generation, () => {
    void showBubble(reply, undefined, 'none');
    chatHistory = appendRound(
      chatHistory, { text, ts: askedAt }, { text: reply, ts: Date.now() },
    );
    logSpeech(chatHistory.slice(-2));
  });
}

/**
 * 作废当前代际的全部在途脑回答并解除旧思考锁。
 * 底层大脑调用不强制 kill；交付、失败提示与慢回答计时都会核对代际，绝不写入新聊天。
 */
function invalidatePendingChatAnswers(): void {
  chatAnswerGeneration.invalidate();
  setThinking(false);
}

/** chat 最终答案交付:校验代际后解锁 + 气泡 + 成对进记忆与记录(全文件 chat 答案唯一出口) */
function deliverChatAnswer(text: string, askedAt: number, reply: string, generation: number): void {
  if (localDataController.isRestoreInProgress()) {
    if (chatAnswerGeneration.isCurrent(generation)) setThinking(false);
    return;
  }
  commitChatSideEffects(generation, () => {
    setThinking(false);
    void showBubble(reply, undefined, 'none'); // 回话由下方成对写记录,气泡不再重复记
    chatHistory = appendRound(
      chatHistory, { text, ts: askedAt }, { text: reply, ts: Date.now() },
    );
    logSpeech(chatHistory.slice(-2));
  });
}

/**
 * 慢回话兜底计时(claude-code 不限时不挂,转圈到回话/报错;independent 8s+2s / 模板 5s)。
 * agent 两轮各自起各自(REQ-005);判定看装配后的 effective,不看 config.brain 原文(REQ-004)。
 * 旧代际计时器即使无法立即回收，也不得解除新代际思考锁或弹出旧提示。
 */
function makeSlowTimer(generation: number): ReturnType<typeof setTimeout> | undefined {
  return effective.brain === 'claude-code' ? undefined
    : setTimeout(() => {
        if (!chatAnswerGeneration.isCurrent(generation)) return;
        setThinking(false);
        void showBubble(CHAT_SLOW_HINT);
      }, effective.brain === 'independent' ? INDEPENDENT_TIMEOUT_MS + 2_000 : 5_000);
}

/**
 * REQ-005 agent 风险闸：只读白名单自动执行，其余命令无论 shellTrust 是否开启都逐条确认；
 * 黑名单直接拒跑并把事实喂回第 2 轮，直跑与人工批准共用同一个执行/结果交付入口。
 */
async function handleAgentRun(cmd: string, text: string, askedAt: number, generation: number): Promise<void> {
  if (localDataController.isDrainPaused() || localDataController.isRestoreInProgress() || !chatAnswerGeneration.isCurrent(generation)) return;
  const decision = decideShellCommand({
    origin: 'agent', command: cmd, shellTrust: config.shellTrust, blacklisted: isShellBlacklisted(cmd),
  });
  if (decision === 'deny') {
    const denied: ToolResult = { command: cmd, outcome: { kind: 'denied' } };
    logSpeech([{ role: 'pet', kind: 'bubble', text: agentTraceLine(denied), ts: Date.now() }]);
    await runAgentRound2(denied, text, askedAt, generation);
    return;
  }
  if (decision === 'confirm') {
    // 举命令问:先解锁——思考期输入是禁用的,不解锁用户连「确定」都发不出
    setThinking(false);
    const bubbleTs = await askConfirmBubble(cmd, 'bubble'); // 轨迹落 bubble 记录(中间轨迹不喂记忆)
    if (localDataController.isDrainPaused() || localDataController.isRestoreInProgress() || !chatAnswerGeneration.isCurrent(generation)) {
      if (activeBubble?.ts === bubbleTs) finishBubble(activeBubble);
      return;
    }
    pendingShell = {
      command: cmd, until: Date.now() + DEFAULT_CONFIG.shellConfirmMs, generation,
      agent: { text, askedAt },
      ...(bubbleTs !== null ? { bubbleTs } : {}),
    };
    return;
  }
  if (decision === 'run') {
    // 白名单直跑也展示并记录命令轨迹；第二轮仍由大脑根据真实结果生成最终回答
    await showBubble(shellRunLine(cmd), undefined, 'bubble');
    await runAgentTool(cmd, text, askedAt, generation);
  }
}

/** agent 真正跑腿:恢复只等待 shell 与审计入队，不限时等待后续大脑回答。 */
async function runAgentTool(cmd: string, text: string, askedAt: number, generation: number): Promise<void> {
  if (localDataController.isDrainPaused() || localDataController.isRestoreInProgress() || !chatAnswerGeneration.isCurrent(generation)) return;
  setThinking(true); // 白名单直跑或人工获批后:继续转圈(执行 + 第 2 轮思考中)
  shellExecutionTracker.begin();
  let result: ToolResult;
  try {
    try {
      const raw = await invoke<string>('run_shell', { command: cmd });
      const res = JSON.parse(raw) as { code: number; stdout: string; stderr: string };
      // 非零退出码也算 ok 分支:命令跑了但失败,大脑据此明说没查成(REQ-005 旅程 3)
      result = { command: cmd, outcome: { kind: 'ok', code: res.code, stdout: res.stdout, stderr: res.stderr } };
    } catch (err) {
      console.warn('[tuanzi] agent tool failed', err);
      result = { command: cmd, outcome: { kind: 'failed', reason: err instanceof Error ? err.message : String(err) } };
    }
    logSpeech([{ role: 'pet', kind: 'bubble', text: agentTraceLine(result), ts: Date.now() }]);
  } finally {
    shellExecutionTracker.end();
  }
  await runAgentRound2(result, text, askedAt, generation);
}

/** agent 第 2 轮:跑腿事实喂回大脑给最终答案;不再解析标记;失败明说(chatFailLine),不模板敷衍 */
async function runAgentRound2(result: ToolResult, text: string, askedAt: number, generation: number): Promise<void> {
  if (localDataController.isDrainPaused() || localDataController.isRestoreInProgress() || !chatAnswerGeneration.isCurrent(generation)) return;
  setThinking(true);
  const slowTimer = makeSlowTimer(generation);
  try {
    const n = await readActiveSessionCount();
    if (localDataController.isDrainPaused() || localDataController.isRestoreInProgress() || !chatAnswerGeneration.isCurrent(generation)) return;
    const reply = await chatBrain.react({
      state, trigger: { kind: 'chat', text }, history: chatHistory, now: Date.now(),
      ...(n !== null ? { env: { activeSessions: n } } : {}),
      toolResult: result,
    });
    clearTimeout(slowTimer);
    deliverChatAnswer(text, askedAt, reply, generation);
  } catch (err: unknown) {
    clearTimeout(slowTimer);
    if (!chatAnswerGeneration.isCurrent(generation)) return;
    setThinking(false);
    const reason = err instanceof Error ? err.message : String(err);
    void showBubble(chatFailLine(reason));
  } finally {
    clearTimeout(slowTimer);
  }
}

/**
 * 聊天提交(窗C → 事件总线 → 这里):心情 +10 走 applyEvent(T4 通路,冷却由 core 把关;
 * R7 起 chat 的 reaction 通道禁言,applyAndReact 只演不说不盖泡),
 * 回话走这里的直调 brain.react——全文件 chat 路径唯一话柄。
 * 饿扁时团子饿得说不出话(conditionOf 不感知 gone,事件管线有守卫但 brain.react 直调没有)——只弹饿扁提示。
 * 直通链顺序:F6 高危确认 → F6 快捷指令 → F3 专注进/退 → F5 备忘录 →
 * REQ-014 共同回忆/本周小结 → F2 终端计数 → F4 日报 → shell → 大脑。
 * 新直通仍须插在备忘录之后、大脑之前，并在这里登记;拿不准的一律落给大脑(R6)。
 */
function handleChatSubmit(raw: string): void {
  if (localDataController.isDrainPaused() || localDataController.isRestoreInProgress()) return;
  const text = raw.trim();
  if (!text || text.length > CHAT_TEXT_MAX) return;
  notePetInteraction();
  if (state.gone) {
    void showBubble(GONE_CHAT_HINT);
    return;
  }
  if (interactionLocked) return; // 思考期交互锁:再次提交早退(双保险;窗C 输入框已禁用,菜单项已置灰)
  // 团子 shell 确认闸:有待确认命令时,「确定」执行(与气泡按钮同闸);改口/过期作废,落入正常聊天流
  if (pendingShell) {
    if (isConfirmText(text) && Date.now() <= pendingShell.until) {
      approvePendingShell(text);
      return;
    }
    cancelPendingShell(); // 改口/过期:作废留痕(agent/手动同款),文本继续落正常聊天流
  }
  const askedAt = Date.now(); // 提问时刻进记录(与回话时刻之差 = 大脑思考耗时)
  const generation = chatAnswerGeneration.capture();
  applyAndReact({ type: 'chat', text });
  // F6 快捷指令拦截:命中白名单直接办,不进大脑(零延迟零花费;R6 拿不准才当聊天)
  const shortcut = matchShortcut(text, config.shortcuts?.apps ?? {});
  if (shortcut) {
    void handleChatShortcut(shortcut);
    return;
  }
  // F3 陪我专注:喊它陪你专注 → 趴下陪你安静;退出同样一句话
  if (matchFocusExit(text)) {
    void exitFocus(false);
    return;
  }
  const focusMin = matchFocusIntent(text);
  if (focusMin !== null) {
    void enterFocus(focusMin);
    return;
  }
  // F5 备忘录:定时提醒/记/背/忘四条通路(它的记忆力,不调大脑)
  const memoReminder = matchMemoReminder(text, askedAt);
  if (memoReminder !== null) {
    const next = addMemoReminder(memoList, memoReminder, askedAt);
    if (next) {
      memoList = next;
      enqueueMemos();
      void emitFeatureSnapshot();
      answerDirectly(text, askedAt, memoAddedLine(memoReminder.remindAt, askedAt), generation);
    }
    return;
  }
  const memoAdd = matchMemoAdd(text);
  if (memoAdd !== null) {
    const next = addMemo(memoList, memoAdd, Date.now());
    if (next) {
      memoList = next;
      enqueueMemos();
      void emitFeatureSnapshot();
      answerDirectly(text, askedAt, memoAddedLine(), generation);
    }
    return;
  }
  if (matchMemoList(text)) {
    answerDirectly(
      text, askedAt,
      memoList.length === 0 ? MEMO_EMPTY_LINE : memoListLine(memoList.map((m) => m.text)),
      generation,
    );
    return;
  }
  const memoForget = matchMemoForget(text);
  if (memoForget !== null) {
    const next = forgetMemo(memoList, memoForget);
    if (next) {
      memoList = next;
      enqueueMemos();
      void emitFeatureSnapshot();
    }
    answerDirectly(text, askedAt, memoForgotLine(next !== null, memoForget), generation);
    return;
  }
  // REQ-014 共同回忆直通:仅本地持久化事实 + 固定模板，不调大脑、不补写经历。
  const memoryQuestion = matchMemoryQuestion(text);
  if (memoryQuestion !== null) {
    const facts = memoryQuestion === 'week'
      ? weeklySummaryLine(getWeeklySummary(memoryJournal, Date.now()))
      : recentMemoriesLine(recentSharedMemories(memoryJournal));
    const memoryWarning = !memoryWritesAllowed
      ? MEMORIES_READ_ONLY_LINE
      : memoriesCorrupted
        ? MEMORIES_DAMAGED_LINE
        : '';
    answerDirectly(text, askedAt, memoryWarning ? `${memoryWarning}\n${facts}` : facts, generation);
    return;
  }
  // F2 直通:终端计数问题不调大脑——本地数 sessions 心跳直接答(离线/模板脑也诚实,零延迟零花费)
  if (isSessionCountQuestion(text)) {
    void readActiveSessionCount().then((n) => {
      // null = sessions 读取失败;目录不存在已按 0 返回。聊天回答 best-effort,未知不阻断问答
      answerDirectly(text, askedAt, sessionCountLine(n ?? 0), generation);
    });
    return;
  }
  // F4 今天干了啥:日报背诵(答题时刻再校一次「今天」——启动排干可能把昨日事件记进昨日账)
  if (matchTodayStatsQuestion(text)) {
    const today = utcDay(Date.now());
    answerDirectly(
      text, askedAt,
      todayStatsLine(dailyStats.day === today ? dailyStats : freshDailyStats(today)),
      generation,
    );
    return;
  }
  // 团子 shell(殿后直通):动词/反引号提取命令——黑名单拒跑/非豁免先问/豁免直跑
  const shellCmd = matchShellCommand(text);
  if (shellCmd !== null) {
    void handleShell(text, askedAt, shellCmd, generation);
    return;
  }
  setThinking(true); // 本体思考态:聊天发出即转圈(设计定稿;用户减法裁决后思考信号统一归本体,聊天窗保持安静)
  const slowTimer = makeSlowTimer(generation);
  // NOTE(T3 reviewer 警告):brain.react 若同步 throw 会逃出 .catch——Promise.resolve().then 包一层再接降级
  // F2 实事注入:先数活跃终端再调大脑(本地 fs,微秒级);读不到(null)则省略 env,不造「0 个」假数据
  void Promise.resolve()
    .then(async () => {
      if (!chatAnswerGeneration.isCurrent(generation)) return null;
      const n = await readActiveSessionCount();
      if (!chatAnswerGeneration.isCurrent(generation)) return null;
      const reply = await chatBrain.react({
        state, trigger: { kind: 'chat', text }, history: chatHistory, now: Date.now(),
        ...(n !== null ? { env: { activeSessions: n } } : {}),
        // REQ-005:LLM 大脑才给 agent 能力(模板脑只会抽签,不给契约省 token 防误触)
        agentCapable: effective.brain !== 'template',
      });
      return { reply };
    })
    .then((result) => {
      clearTimeout(slowTimer);
      if (result === null || !chatAnswerGeneration.isCurrent(generation)) return;
      const { reply } = result;
      // REQ-005 agent 第 1 轮:行首 RUN 标记 = 大脑请求跑腿;无标记 = 普通回答直接交付(零退化)
      const cmd = effective.brain === 'template' ? null : parseRunRequest(reply);
      if (cmd === null) {
        deliverChatAnswer(text, askedAt, reply, generation);
        return;
      }
      void handleAgentRun(cmd, text, askedAt, generation);
    })
    .catch((err: unknown) => {
      clearTimeout(slowTimer);
      if (!chatAnswerGeneration.isCurrent(generation)) return;
      setThinking(false);
      // 降级透明:失败明说且原因进记录(气泡默认落盘)——超时/退出码/空输出一看便知
      const reason = err instanceof Error ? err.message : String(err);
      void showBubble(chatFailLine(reason));
    });
}

/** 设置保存:与功能 patch 共用完整变更队列，落盘成功后才替换内存配置。 */
async function handleSettingsSave(payload: SettingsSavePayload): Promise<void> {
  notePetInteraction();
  try {
    await queueConfigMutation(async () => {
      // REQ-004 拒绝静默回落:手动 independent 缺 baseURL/模型名 → 大脑部分不生效,其余字段照存
      const brainRejected =
        payload.brain === 'independent' && !(payload.llm?.baseURL.trim() && payload.llm?.model.trim());
      // NOTE: 执行时才取最新 config;表单不管的 shortcuts/repoPath/autoWake/backup 一律保留。
      const next = parseConfig({
        ...config,
        brain: brainRejected ? config.brain : payload.brain,
        llm: payload.llm,
        shellTrust: payload.shellTrust === true,
      });
      await saveConfig(next);
      config = next;
      await rearmBrain();
      await showBubble(brainRejected ? INDEPENDENT_INCOMPLETE_LINE : SETTINGS_SAVED_LINE);
    });
  } catch (err) {
    console.warn('[tuanzi] settings save failed', err);
  }
}

// ── 状态装载与持久化 ──
let state: PetState = await load();

// 聊天记忆:启动读回 chat-log 末尾 N 轮(跨重启记忆——明早它还记得你今晚说的);
// kinds:['chat'] 过滤:气泡台词(kind='bubble')只进记录窗,不许混进大脑上下文;
// 文件不存在/坏行由 readChatLog/parseChatLog 双层容错成空缓冲,不挡启动。
// chatLogCount 另留完整记录数供数据管理确认；chatHistory 仍是只含 chat 的有限大脑上下文。
const initialChatText = await readChatLog();
let chatLogCount = parseChatLog(initialChatText, { maxLines: Number.MAX_SAFE_INTEGER }).length;
let chatHistory: ChatTurn[] = parseChatLog(initialChatText, { kinds: ['chat'] });

// F5 备忘录:启动读回(桌面端单写者;损坏置空重开);memoChain 串行写防竞态(同 StatePersistence 串行模式)
let memoList: Memo[] = await readMemos();
let memoChain: Promise<void> = Promise.resolve();

/** 将一次备忘录写入串行排队，同时把本次失败返回给恢复调用方。 */
function queueMemoWrite(list: Memo[]): Promise<void> {
  const run = memoChain.then(() => writeMemos(list));
  memoChain = run.catch((err: unknown) => console.warn('[tuanzi] memos persist failed', err));
  return run;
}

/** 常规备忘录更新采用 fire-and-forget，失败只记录，不挡交互。 */
function enqueueMemos(): void {
  void queueMemoWrite(memoList).catch(() => {});
}

// F4 今日统计:启动读回(隔夜即废);statsChain 串行写;applyAndReact 里逐事件记账
let dailyStats: DailyStats = await readDailyStats();
let statsChain: Promise<void> = Promise.resolve();

function enqueueStats(): void {
  statsChain = statsChain
    .then(() => writeDailyStats(dailyStats))
    .catch((err: unknown) => console.warn('[tuanzi] daily-stats persist failed', err));
}

// REQ-013 首次真实编码反馈:桌面单写者证据与日报分源；明确缺失/前代 owner 才初始化空证据。
const activationLoad = await readActivationEvidence(state.bornAt);
let activationEvidence = activationLoad.evidence;
let activationEvidenceWriteAllowed = activationLoad.writeAllowed;
const activationEvidenceWriter = new ActivationEvidenceWriter(
  activationEvidence,
  activationEvidenceWriteAllowed,
  async (snapshot: ActivationEvidence) => writeActivationEvidence(snapshot),
  (err: unknown) => console.warn('[tuanzi] activation evidence persist failed', err),
);
let activationEvidenceRefreshChain: Promise<void> = Promise.resolve();

/** 常规证据发布 fire-and-forget；dirty 写入器保证失败可重试且不阻断 applyEvent。 */
function enqueueActivationEvidence(): void {
  void activationEvidenceWriter.publish(activationEvidence);
}

/**
 * 重读证据并刷新写许可。EIO/损坏保留内存 dirty；明确缺失/前代 owner 才初始化。
 * 若磁盘与未落盘内存都有激活时间，保留更早的真实事实，避免首次写失败后改票。
 */
function refreshActivationEvidenceFromDisk(): Promise<void> {
  const run = activationEvidenceRefreshChain.then(async () => {
    if (activationEvidence.ownerBornAt !== state.bornAt) {
      activationEvidence = reduceActivationEvidence(
        activationEvidence, state.bornAt, { type: 'feed' }, Date.now(), false,
      );
      // 重新孵化尽量立即写新 owner 空证据；read-only 时仅记 dirty，后续重读再补。
      await activationEvidenceWriter.publish(activationEvidence);
    }
    const loaded = await readActivationEvidence(state.bornAt);
    activationEvidenceWriteAllowed = loaded.writeAllowed;
    activationEvidenceWriter.setWriteAllowed(loaded.writeAllowed);
    if (!loaded.writeAllowed) return;
    if (loaded.initialize) {
      await activationEvidenceWriter.publish(activationEvidence);
      return;
    }
    const disk = loaded.evidence;
    const memory = activationEvidence;
    if (activationEvidenceWriter.pending && memory.activatedAt !== undefined) {
      if (disk.activatedAt !== undefined && disk.activatedAt <= memory.activatedAt) {
        activationEvidence = disk;
        activationEvidenceWriter.accept(disk);
      } else {
        await activationEvidenceWriter.publish(memory);
      }
    } else {
      activationEvidence = disk;
      activationEvidenceWriter.accept(disk);
    }
  });
  activationEvidenceRefreshChain = run.catch((err: unknown) =>
    console.warn('[tuanzi] activation evidence refresh failed', err),
  );
  return activationEvidenceRefreshChain;
}
if (activationLoad.initialize) enqueueActivationEvidence();

// REQ-014 共同回忆与周账 + REQ-015 同行成长:桌面单写者;启动损坏只隔离辅助文件,不影响 state.json。
const memoryLoad = await readMemoryJournal(state.bornAt);
let memoryJournal: MemoryJournal = refreshCompanionMemories(memoryLoad.journal, state.bornAt, Date.now());
// 存量巨兽只补唯一同行身份；noteMemoryEvent 之前的事实不会换算成首批奖励。
const startupCompanion = ensureCompanionIdentity(memoryJournal, state, Date.now());
memoryJournal = startupCompanion.journal;
let memoriesCorrupted = memoryLoad.corrupted;
let memoryWritesAllowed = memoryLoad.writeAllowed;
let memoryChain: Promise<void> = Promise.resolve();

/** 所有状态到画面的通路都经 PetSkin；非巨兽即使读入异常组合存档也不佩戴同行外观。 */
function renderPet(): void {
  skin.render(state, state.stage === 'beast' ? companionAppearance(memoryJournal) : { rewardIds: [] });
}

/** 生成记录窗只读快照;Tauri emit 负责结构化序列化，记录窗不能反向写主窗数据。 */
function memoryHistoryPayload(): MemoryHistoryPayload {
  return { journal: memoryJournal, corrupted: memoriesCorrupted, writeAllowed: memoryWritesAllowed };
}

/** 推送共同回忆与周账更新;记录窗隐藏时空投递无害。 */
async function emitMemorySnapshot(): Promise<void> {
  await emit<MemoryHistoryPayload>(EV_MEMORIES_UPDATE, memoryHistoryPayload())
    .catch((err: unknown) => console.warn('[tuanzi] memory snapshot emit failed', err));
}

/** 将一次完整 journal 写入串行排队，同时把失败返回给统一恢复调用方。 */
function queueMemoryWrite(snapshot: MemoryJournal): Promise<void> {
  const run = memoryChain.then(() => writeMemoryJournal(snapshot, { writeAllowed: memoryWritesAllowed }));
  memoryChain = run.catch((err: unknown) => console.warn('[tuanzi] memories persist failed', err));
  return run;
}

/** 常规回忆更新 fire-and-forget;失败只记录，不挡状态机、动画或问答。 */
function enqueueMemories(): void {
  void queueMemoryWrite(memoryJournal).catch(() => {});
  void emitMemorySnapshot();
}

/**
 * 归并真实事件并持久化，返回本事件首次出现的同行奖励。
 * 身份初始化与事件计数共用同一原子 journal 快照；重放不会产生第二份奖励或播报。
 */
function noteMemory(event: SharedMemoryEvent, occurredAt: number, before: PetState, after: PetState): CompanionUnlock[] {
  if (localDataController.isRestoreInProgress()) return [];
  const noted = noteMemoryEvent(memoryJournal, { event, occurredAt, before, after });
  const activated = ensureCompanionIdentity(noted, after, occurredAt);
  const next = activated.journal;
  if (next === memoryJournal) return [];
  const unlocked = diffCompanionUnlocks(memoryJournal, next);
  memoryJournal = next;
  enqueueMemories();
  return unlocked;
}

/** 非事件流(启动/专注完成)的纪念播报同样只有一句，并复用全局免打扰闸门。 */
async function announceCompanionUnlocks(unlocked: CompanionUnlock[]): Promise<void> {
  if (unlocked.length === 0) return;
  skin.play('commemorate');
  const text = companionUnlockLine(unlocked);
  if (automaticSpeechQuietNow()) {
    logSpeech([{ role: 'pet', kind: 'bubble', text, ts: Date.now() }]);
    return;
  }
  await showBubble(text, 'commemorate');
}

/** 每分钟检查功能启用后到达的相伴档位;不为存量宠物回填历史。 */
function refreshMemories(now: number): void {
  if (localDataController.isRestoreInProgress()) return;
  const next = refreshCompanionMemories(memoryJournal, state.bornAt, now);
  if (next === memoryJournal) return;
  memoryJournal = next;
  enqueueMemories();
}

async function load(): Promise<PetState> {
  const now = Date.now();
  const saved = await store.loadState();
  // NOTE: null = 首次运行或损坏转世;两种分支都要立即惰性结算
  return settle(saved ?? newPet('团子', now), now, DEFAULT_CONFIG, { vacationMode: config.vacationMode });
}

const statePersistence = new StatePersistence(() => state, store);
let drainChain: Promise<void> = Promise.resolve();

/** 串行状态写入归 StatePersistence；这里只保留渲染与事件通路使用的统一入口。 */
function enqueuePersist(): void {
  statePersistence.enqueue();
}

/** 串行替换聊天记录；恢复方能感知本次失败，后续 append 仍排在它之后。 */
function queueChatReplacement(turns: ChatTurn[]): Promise<void> {
  const run = logChain.then(() => replaceChatLog(turns.map(turnToLogLine)));
  logChain = run.catch((err: unknown) => console.warn('[tuanzi] chat log restore failed', err));
  return run;
}

/** 备份/数据控制器接线：所有文件写入仍走本文件既有队列，控制器不直接触碰 Tauri 存储。 */
const localDataController = createLocalDataController({
  now: () => Date.now(),
  snapshot: () => ({ state, memos: memoList, memoryJournal }),
  applyPatch: (patch) => {
    if (patch.state !== undefined) state = patch.state;
    if (patch.memos !== undefined) memoList = patch.memos;
    if (patch.chatHistory !== undefined) chatHistory = patch.chatHistory;
    if (patch.chatLogCount !== undefined) chatLogCount = patch.chatLogCount;
    if (patch.memoryJournal !== undefined) memoryJournal = patch.memoryJournal;
    if (patch.memoriesCorrupted !== undefined) memoriesCorrupted = patch.memoriesCorrupted;
    if (patch.memoryWritesAllowed !== undefined) memoryWritesAllowed = patch.memoryWritesAllowed;
  },
  readBackupChat: () => readBackupChatAfterWrites(() => logChain, readChatLogForBackup),
  readCurrentChat: readChatLogForBackup,
  reloadChat: readChatLog,
  readMemos,
  loadState: () => store.loadState().catch(() => null),
  readMemoryJournal,
  writeMemos: queueMemoWrite,
  replaceChatLog: queueChatReplacement,
  writeMemoryJournal: queueMemoryWrite,
  writeSafetyBackup,
  persistState: (next, operation) => statePersistence.persistNow(next, operation),
  waitForDrain: async () => { await drainChain; },
  waitForShellIdle: () => shellExecutionTracker.waitForIdle(),
  flushWrites: async () => {
    await Promise.all([statePersistence.waitForIdle(), memoChain, logChain, memoryChain]);
  },
  flushChatWrites: async () => { await logChain; },
  invalidatePendingChatAnswers,
  clearPendingShell: () => {
    // 不作废留痕，避免向刚清空或恢复不含聊天的记录里追加旧台词。
    pendingShell = null;
    if (activeBubble?.kind === 'confirm') finishBubble(activeBubble);
  },
  refreshActivationEvidenceFromDisk,
  onRehatch: () => {
    lastActivityAt = Date.now();
    boredomStage = 0;
    setThinking(false);
  },
  renderPet,
  emitMemorySnapshot,
  emitFeatureSnapshot,
  emit: (event, payload) => payload === undefined ? emit(event) : emit(event, payload),
  scheduleDrain,
});

/**
 * 结算一个宠物事件并分发反应;静音只屏蔽台词,状态、心情、动画与记录事实照常。
 * @param event 待结算的本地或文件事件
 * @param ts 文件源时间(ms epoch);缺省表示本地实时事件
 * @param muteSpeech true=双击附带抚摸专用禁言,避免与动作吐槽叠加
 */
function applyAndReact(event: Parameters<typeof applyEvent>[1], ts?: number, muteSpeech = false): void {
  if (localDataController.isRestoreInProgress()) return;
  // ts 缺省 = 本地实时交互;离线积压事件透传自带 ts,防刷窗口锚定事件时间(R9)
  const eventAt = ts ?? Date.now();
  // 重新孵化后，文件里的前世事件在互动额度、XP、journal 与日报之前共同拒绝；seenEvents 不能反向放行。
  if (!shouldApplyPetEvent(state, event, eventAt, ts === undefined ? 'local' : 'events-jsonl')) return;
  if (isPetInteractionEvent(event.type)) notePetInteraction(eventAt);
  // R1 greet 日闸:首日判定锚「事件前」状态(applyEvent 首日会把 lastSessionDay 写成今天,事后判不了)
  const firstToday = event.type === 'session_start' && utcDay(eventAt) !== state.lastSessionDay;
  const before = state;
  const newSourceEvent = !hasSeenMemoryEvent(memoryJournal, event, eventAt);
  const r = applyEvent(state, event, eventAt);
  state = r.state;
  // REQ-013:首次激活只认当前个体的新真实编码事件；写证据与 XP 共用通路，失败不阻断后续结算。
  const nextActivationEvidence = reduceActivationEvidence(
    activationEvidence, state.bornAt, event, eventAt, newSourceEvent,
  );
  if (nextActivationEvidence !== activationEvidence) {
    activationEvidence = nextActivationEvidence;
    enqueueActivationEvidence();
  }
  if (activationEvidenceWriter.pending || !activationEvidenceWriteAllowed) void refreshActivationEvidenceFromDisk();
  // REQ-014/015:同源事件在状态机结算后沉淀;新增同行奖励与本事件 reaction 共用唯一话柄。
  const companionUnlocks = noteMemory(event, eventAt, before, state);
  // F4 日报记账:逐事件计当日数(noteEvent 自己处理跨天重置与离线回放不串台)
  const nextStats = noteEvent(dailyStats, event, eventAt);
  if (nextStats !== dailyStats) {
    dailyStats = nextStats;
    enqueueStats();
  }
  // F1:任何事件(用户互动/编码事件)都算「桌上有人」——久坐计时清零重计
  lastActivityAt = Date.now();
  boredomStage = 0;
  const reactions: Reaction[] = companionUnlocks.length > 0 ? [...r.reactions, 'commemorate'] : r.reactions;
  // 说话仲裁(R0 白名单/R1 日闸/R2 免打扰/R3 一事件一句/R4 预算/R5 喊饱)全部收在 reaction-speech.ts
  dispatchReactions(event, reactions, {
    brain, state, now: Date.now(),
    gate: {
      chatBusy: quietNow(), // R2 免打扰 + F3 专注同闸
      shy: skin.shying, // 害羞期台词只进记录窗，必要确认不经过此闸门
      firstToday,
      budgetOk: Date.now() - lastAutoSpeechAt >= DEFAULT_CONFIG.autoSpeechBudgetMs,
      muteSpeech,
    },
    play: (reaction) => {
      // REQ-018 只替换测试反馈的本体动作；台词仍按原 reaction 仲裁，升级/进化继续原动画。
      const action = actionForReaction(event, reaction, config.actions);
      if (action) skin.playAction(action);
      else skin.play(reaction);
    },
    show: (text, reaction) => {
      if (reaction === 'greet') lastAutoSpeechAt = Date.now(); // R4:被预算约束的台词落地才消耗预算
      void showBubble(text, reaction);
    },
    logOnly: (text) => logSpeech([{ role: 'pet', kind: 'bubble', text, ts: Date.now() }]),
    fixedLines: companionUnlocks.length > 0 ? { commemorate: companionUnlockLine(companionUnlocks) } : undefined,
    onError: (err) => console.warn('[tuanzi] brain react failed', err),
  });
  renderPet();
  enqueuePersist();
  void emitFeatureSnapshot(); // F1 倒计时/F4 统计等面板状态跟随事件流更新
}

// ── 交互 ──
// 窗间事件:聊天提交 / 设置保存(窗C/窗D → 主窗;主窗是唯一状态机与 config.json 写者)
await listen<ChatSubmitPayload>(EV_CHAT_SUBMIT, (e) => handleChatSubmit(e.payload.text));
await listen<SettingsSavePayload>(EV_SETTINGS_SAVE, (e) => void handleSettingsSave(e.payload));
await listen<BackupSnapshotRequest>(EV_BACKUP_SNAPSHOT_REQUEST, (e) => void localDataController.handleBackupSnapshotRequest(e.payload));
await listen<BackupRestoreRequest>(EV_BACKUP_RESTORE_REQUEST, (e) => void localDataController.handleBackupRestoreRequest(e.payload));
await listen<DataManagementRequest>(EV_DATA_MANAGEMENT_REQUEST, (e) => void localDataController.handleDataManagementRequest(e.payload));
// F1-F6 功能面板命令:normalize 后由主窗执行,设置窗永远不直接写业务文件
await listen<FeatureCommandPayload>(EV_FEATURE_COMMAND, (e) =>
  void handleFeatureCommand(e.payload).catch((err: unknown) => console.warn('[tuanzi] feature command failed', err)),
);
// 聊天窗自行收起(Escape/提交后)→ 停掉它的拖动跟随(窗自己 hide 主窗感知不到)+ 解除免打扰闸门
await listen(EV_CHAT_HIDDEN, () => {
  chatOpen = false;
  stopFollowWindow('chat');
});
// 记录窗自行收起(Esc/✕)→ 停掉它的拖动跟随
await listen(EV_HISTORY_HIDDEN, () => stopFollowWindow('history'));
// 普通气泡播放完成:只收当前 ts;旧气泡/确认气泡的迟到完成一律零副作用
await listen<BubblePlaybackDonePayload>(EV_BUBBLE_PLAYBACK_DONE, (e) => {
  const current = activeBubble;
  if (!current || !bubblePlaybackHides(current, e.payload.ts)) return;
  finishBubble(current);
});
// 气泡按钮(REQ-006):先校验当前确认 ts,再清理计时/跟随;旧气泡的迟到点击完全无副作用
await listen<BubbleActionPayload>(EV_BUBBLE_ACTION, (e) => {
  const current = activeBubble;
  if (!current || !bubbleActionMatches(current, pendingShell?.bubbleTs, e.payload.ts)) return;
  notePetInteraction();
  finishBubble(current);
  if (e.payload.id === 'confirm') approvePendingShell();
  else cancelPendingShell();
});

/** REQ-008:当前是否捏压中(右键/移出窗的空松回不计数);捏晕滑窗的松手时间戳 */
let squeezingNow = false;
const squishReleases: number[] = [];
/** REQ-008 拖拽捏压:静止监听句柄 + onMoved 摘听器(松回即摘) */
let squeezeDragWatch: SqueezeDragWatch | null = null;
let unlistenSqueezeMoved: (() => void) | null = null;

/** 松回统一出口:摘拖拽监听 + 皮肤回弹 + 捏晕计数(达标晕眩吐槽,触发即清窗) */
function releaseSqueeze(): void {
  squeezeDragWatch?.cancel();
  squeezeDragWatch = null;
  unlistenSqueezeMoved?.();
  unlistenSqueezeMoved = null;
  if (!squeezingNow) return; // 空松回(右键/移出窗/重复触发)不计数
  squeezingNow = false;
  skin.setSqueezing(false);
  squishReleases.push(Date.now());
  if (squishDizzy(Date.now(), squishReleases)) {
    squishReleases.length = 0;
    skin.playDizzy();
    const text = SQUISH_DIZZY_LINES[Math.floor(Math.random() * SQUISH_DIZZY_LINES.length)]!;
    if (skin.shying) logSpeech([{ role: 'pet', kind: 'bubble', text, ts: Date.now() }]);
    else void showBubble(text, 'sad');
  }
}

/** REQ-009:悬停计时器 + 最近眼球跟随方向(歪头朝光标侧);害羞每次悬停只害一次(HoverStare 语义) */
const hoverStare = new HoverStare({
  onTilt: () => {
    if (squeezingNow || state.gone || focusing) return;
    // 光标在右 → 顶部向右倾 = rotation.z 为负,故右映射 -1
    skin.setHoverTilt(lastGazeX >= 0 ? -1 : 1);
  },
  onShy: () => {
    if (squeezingNow || state.gone || focusing) return;
    skin.playShy(); // 害羞只做渐进变色与动作，不再弹台词
  },
});
/** 最近一次眼球跟随的横向偏移(歪头方向用;未跟随过默认 0) */
let lastGazeX = 0;

let quitStarted = false;

/** 手动/自动共用退出出口:重复调用只执行一次,正常走主窗 CloseRequested → Rust app.exit。 */
async function quitDesktop(): Promise<void> {
  if (quitStarted) return;
  quitStarted = true;
  try {
    const windows = await getAllWindows();
    let closeFailed = false;
    for (const w of windows) {
      await w.close().catch((err: unknown) => {
        closeFailed = true;
        console.warn('[tuanzi] window close failed', err);
      });
    }
    // 有关闭失败且进程仍在时允许下一分钟重试,不把一次 I/O/生命周期异常当成退出成功。
    if (closeFailed) quitStarted = false;
  } catch (err) {
    quitStarted = false;
    console.warn('[tuanzi] quit desktop failed', err);
  }
}

/** 每分钟检查双条件闲置;读取失败与进行中操作由纯判定安全 veto。 */
async function checkAutoExit(): Promise<void> {
  const now = Date.now();
  const activeSessionCount = await readActiveSessionCount(now);
  const decision = evaluateAutoExit(autoExitTracker, {
    now,
    idleMs: DEFAULT_CONFIG.autoExitIdleMs,
    enabled: config.autoExitEnabled,
    activeSessionCount,
    busy: focusing || interactionLocked || pendingShell !== null || squeezingNow ||
      localDataController.isDrainPaused() || localDataController.isRestoreInProgress() || localDataController.isSnapshotInProgress(),
  });
  autoExitTracker = decision.tracker;
  if (decision.shouldExit) await quitDesktop();
}

const interactionUi = await bindInteractions(document.getElementById('pet')!, {
  // 思考期交互锁(双保险):菜单项已置灰,处理函数同样早退;退出始终放行,拖拽另受钉住状态约束
  onPet: (options) => {
    // 饿扁趴着时点本体 = 复活(原「点纸条」动作移到本体;恢复动作为救急,不吃思考锁)
    if (state.gone) {
      applyAndReact({ type: 'revive' });
      return;
    }
    if (interactionLocked) return;
    skin.setSleepy(false); // REQ-009:摸它即醒(打瞌睡让位)
    applyAndReact({ type: 'pet_click' }, undefined, options?.muteSpeech ?? false);
  },
  // REQ-008 捏压解压:纯皮肤动画不碰状态机,不吃思考锁;饿扁趴着捏不动(救急动作只有点本体复活)
  onSqueezeStart: () => {
    if (state.gone) return;
    notePetInteraction();
    lastActivityAt = Date.now(); // 捏它也算「桌上有人」,顺带吵醒
    skin.setSleepy(false);
    squeezingNow = true;
    skin.setSqueezing(true);
  },
  onSqueezeEnd: () => releaseSqueeze(),
  // 持续按住 3 秒也会害羞；与 200ms 起捏并存，取消悬停计时避免同帧重播害羞。
  onLongPressShy: () => {
    if (state.gone || focusing) return;
    hoverStare.cancel();
    skin.playShy();
  },
  // REQ-018 双击动作轮换:饿扁/专注禁演;顺序或随机由 core 选择，旋转保留原吐槽彩蛋
  onAction: () => {
    if (state.gone || focusing) return;
    notePetInteraction();
    const action = nextDoubleClickAction(config.actions, lastDoubleClickAction);
    lastDoubleClickAction = action;
    playRequestedAction(action);
  },
  // REQ-009 悬停被盯着看:进入起计时(1s 歪头/3s 害羞),离开全清
  onHoverStart: () => {
    notePetInteraction();
    lastActivityAt = Date.now(); // 来摸鼠标就是「桌上有人」
    if (state.gone || focusing) return;
    hoverStare.start();
  },
  onHoverEnd: () => {
    hoverStare.cancel();
    skin.setHoverTilt(0);
  },
  // 裁决:拖拽全程保持捏扁;macOS 原生拖拽吞 mouseup,用「移动静止 300ms」判松手
  onSqueezeDragStart: () => {
    notePetInteraction();
    squeezeDragWatch?.cancel();
    unlistenSqueezeMoved?.();
    const watch = new SqueezeDragWatch(() => releaseSqueeze());
    squeezeDragWatch = watch;
    watch.poke(); // 兜底:窗口贴边拖不动、零移动事件时也能松回
    void appWindow.onMoved(() => watch.poke())
      .then((un) => { unlistenSqueezeMoved = un; })
      .catch((err: unknown) => console.warn('[tuanzi] squeeze onMoved unavailable', err));
  },
  onFeed: () => {
    if (interactionLocked) return;
    applyAndReact({ type: 'feed' });
  },
  onChat: () => {
    if (interactionLocked) return;
    notePetInteraction();
    void toggleChat();
  },
  // F3:菜单进/出专注(点了趴下,再点起来);不碰状态机,不吃思考锁
  onFocusToggle: () => {
    notePetInteraction();
    if (focusing) void exitFocus(false);
    else void enterFocus(25); // 菜单进专注用缺省 25 分钟;具体分钟数用嘴说(「陪我专注 45 分钟」)
  },
  onPinToggle: () => {
    notePetInteraction();
    pinned = !pinned;
    interactionUi.setPinned(pinned);
  },
  // 记录窗是只读面板:不吃思考锁(思考期翻记录恰是调试场景),菜单项也不置灰
  onHistory: () => {
    notePetInteraction();
    void toggleHistory();
  },
  onStatus: () => {
    if (interactionLocked) return;
    notePetInteraction();
    void showBubble(formatPetMetrics(state, config.vacationMode));
  },
  onActions: () => {
    notePetInteraction();
    void toggleSettings('actions');
  },
  onSettings: () => {
    notePetInteraction();
    void toggleSettings();
  },
  // F6 菜单通路(⚡ 二级菜单):两段确认已在菜单内完成,这里直接办
  onShortcut: (m: ShortcutMatch) => {
    notePetInteraction();
    if (m.action === 'open_settings') {
      void toggleSettings();
      return;
    }
    if (m.action === 'open_history') {
      void toggleHistory();
      return;
    }
    if (m.action === 'open_app') {
      // 菜单热更新有安全窗口:旧菜单项可能迟到,执行前必须按当前 config 再验一次白名单
      const allowed = m.appId ? matchShortcut(`打开${m.appId}`, config.shortcuts?.apps ?? {}) : null;
      if (!allowed || allowed.action !== 'open_app' || allowed.appName !== m.appName) {
        void showBubble(shortcutUnknownAppLine(m.appId ?? ''));
        return;
      }
    }
    void executeShortcut(m.action, m.action === 'open_app' ? m.appName : undefined);
  },
  // 手动与自动退出共用同一出口,主窗关闭后由 Rust 保证整个应用退出
  onQuit: () => {
    void quitDesktop();
  },
}, { apps: config.shortcuts?.apps });

// ── 定时惰性结算(每分钟) + 渲染循环 + 自动退出检查 ──
void checkAutoExit(); // 启动即建立零会话/异常锚,随后每分钟推进,不额外等一拍
setInterval(() => {
  if (localDataController.isDrainPaused()) return;
  const prev = state;
  state = settle(state, Date.now(), DEFAULT_CONFIG, { vacationMode: config.vacationMode });
  refreshMemories(Date.now());
  // R5 阈值播报:下行穿越 60/10/饿扁 才开口,其余衰减静默(上行穿越也不说)
  announceSettleCrossing(detectSettleCrossing(prev, state));
  checkBoredom(); // F1 久坐提醒(45min 哈欠 / 90min 喊话)
  checkIdleFidgets(); // REQ-009 闲置小动作/打瞌睡(纯视觉,不占说话预算)
  renderPet();
  enqueuePersist();
  void checkAutoExit();
}, 60_000);

const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  skin.update(clock.getDelta());
  renderer.render(scene, camera);
});

// REQ-009 眼球跟随:100ms 轮询全局光标(物理像素 ÷ scaleFactor → 逻辑),相对窗心限幅后喂皮肤;
// 专注/饿扁/思考期喂 (0,0) 回中;轮询失败静默,下拍再来
let cachedSf = 2; // 先按 Retina 猜,拿到真值即纠正
void appWindow.scaleFactor()
  .then((sf) => { cachedSf = sf; })
  .catch((err: unknown) => console.warn('[tuanzi] scaleFactor unavailable', err));
setInterval(() => {
  void (async () => {
    try {
      const cursor = await cursorPosition();
      const winPos = await appWindow.outerPosition();
      const gated = focusing || state.gone || interactionLocked;
      const off = gated
        ? { x: 0, y: 0 }
        : gazeOffset(
            (cursor.x - (winPos.x + 40 * cachedSf)) / cachedSf,
            (cursor.y - (winPos.y + 40 * cachedSf)) / cachedSf,
          );
      lastGazeX = off.x;
      skin.setGaze(off.x, off.y);
    } catch (err) {
      console.warn('[tuanzi] gaze poll failed', err);
    }
  })();
}, 100);

// ── 事件消费:启动排干一次(hooks 离线攒的事件),之后每 5s 轮询;F6 快捷指令同节奏 ──
/**
 * 桌面到期人声提醒:免打扰或气泡被更高优先级确认闸压住时不删除,下一拍继续尝试。
 * 只有 showBubble 真正展示成功才删除对应备忘;多条同时到期合并成一句,避免互相覆盖。
 */
async function announceDueMemoReminders(): Promise<void> {
  if (automaticSpeechQuietNow()) return;
  const due = dueMemoReminders(memoList, Date.now());
  if (due.length === 0) return;
  const shownAt = await showBubble(memoSpokenReminderLine(due.map((memo) => memo.text)), 'happy');
  if (shownAt === null) return;
  memoList = completeMemoReminders(memoList, due.map((memo) => memo.id));
  enqueueMemos();
  await emitFeatureSnapshot();
}

/** 串行排干并支持恢复暂停；暂停期间生产者继续 append，恢复后统一消费，不丢事件。 */
function scheduleDrain(): void {
  if (localDataController.isDrainPaused()) return;
  if (activationEvidenceWriter.pending || !activationEvidenceWriteAllowed) void refreshActivationEvidenceFromDisk();
  const run = drainChain.then(async () => {
    await drainEvents(applyAndReact);
    await drainShortcuts(handleCliShortcut);
    await announceDueMemoReminders();
  });
  drainChain = run.catch((err: unknown) => console.warn('[tuanzi] drain failed', err));
}
scheduleDrain();
setInterval(scheduleDrain, 5_000);

renderPet();
enqueuePersist();
enqueueMemories();
// 只有首次补同行身份才播；重启或恢复出的既有 ID 不会进入 startupCompanion.unlocked。
void announceCompanionUnlocks(startupCompanion.unlocked);
