/**
 * 足迹窗(原记录窗F)渲染端:左侧「聊天记录 / 共同回忆 / 同行图鉴」导航 + 右侧只读内容。
 * 聊天仍读 chat-log.jsonl 并接收实时台词;回忆、周账与奖励只消费主窗广播的持久化快照。
 * 所有原文与回忆字段一律 textContent，Esc/✕ 双通道关闭，不新增子窗。
 * @author ZHANGYU1507
 * @date 2026-09-29
 */
import { getCurrentWindow } from '@tauri-apps/api/window';
import { emit, listen } from '@tauri-apps/api/event';
import { ChatTurn, HISTORY_LINES } from '@tuanzi/core';
import {
  parseChatLog, withTimeDividers, HISTORY_VIEW_LINES, TIME_DIVIDER_GAP_MS, HistoryRow,
} from './chat-history';
import { readChatLog } from './tauri-store';
import { buildMemoryView, MemoryViewItem } from './memory-view';
import { buildCompanionView, CompanionViewItem } from './companion-view';
import {
  EV_HISTORY_OPEN, EV_HISTORY_HIDDEN, EV_MEMORIES_UPDATE, EV_SPEECH, EV_CHAT_CLEARED,
  MemoryHistoryPayload, SpeechPayload,
} from './window-bus';

const list = document.getElementById('list') as HTMLDivElement;
const nav = document.getElementById('history-tabs') as HTMLElement;
const brand = document.getElementById('brand') as HTMLDivElement;
const currentViewTitle = document.getElementById('current-view-title') as HTMLSpanElement;
const chatTab = document.getElementById('history-tab-chat') as HTMLButtonElement;
const memoriesTab = document.getElementById('history-tab-memories') as HTMLButtonElement;
const codexTab = document.getElementById('history-tab-codex') as HTMLButtonElement;
const win = getCurrentWindow();
brand.textContent = HISTORY_LINES.windowTitle;
document.title = HISTORY_LINES.windowTitle;
nav.setAttribute('aria-label', HISTORY_LINES.navAriaLabel);
currentViewTitle.textContent = HISTORY_LINES.chatTab;
chatTab.textContent = HISTORY_LINES.chatTab;
memoriesTab.textContent = HISTORY_LINES.memoriesTab;
codexTab.textContent = HISTORY_LINES.codexTab;

/** 当前视图;隐藏再打开时保留用户上次选择。 */
let activeTab: 'chat' | 'memories' | 'codex' = 'chat';
/** 主窗最近一次广播的只读回忆快照。 */
let memoryPayload: MemoryHistoryPayload | null = null;
/** 已渲染的最后一条聊天 ts:实时追加时判断要不要先补时间条;undefined = 列表为空。 */
let lastTs: number | undefined;

/** 格式化聊天时间条为本地 HH:mm。 */
function fmtTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/** 一条聊天消息行:头像 + 名字 + 气泡，方位与名字共同区分说话人。 */
function buildTurnEl(turn: ChatTurn): HTMLElement {
  const row = document.createElement('div');
  row.className = `row ${turn.role}`;
  const avatar = document.createElement('div');
  avatar.className = `avatar ${turn.role}`;
  avatar.textContent = turn.role === 'pet' ? '团' : '你';
  const col = document.createElement('div');
  col.className = 'col';
  const name = document.createElement('div');
  name.className = 'name';
  name.textContent = turn.role === 'pet' ? '团子' : '你';
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = turn.text;
  col.append(name, bubble);
  row.append(avatar, col);
  return row;
}

/** 构造聊天时间分隔条。 */
function buildDividerEl(ts: number): HTMLElement {
  const el = document.createElement('div');
  el.className = 'divider';
  el.textContent = fmtTime(ts);
  return el;
}

/** 追加一个聊天视图行。 */
function appendRow(row: HistoryRow): void {
  list.appendChild(row.type === 'divider' ? buildDividerEl(row.ts) : buildTurnEl(row.turn));
}

/** 滚动到最新聊天或回忆末尾。 */
function scrollToBottom(): void {
  list.scrollTop = list.scrollHeight;
}

/** 构造带标题与正文的回忆卡片容器。 */
function memoryCard(className: string): { card: HTMLElement; title: HTMLElement; body: HTMLElement } {
  const card = document.createElement('article');
  card.className = className;
  const title = document.createElement('b');
  const body = document.createElement('p');
  card.append(title, body);
  return { card, title, body };
}

/** 一条共同经历:发生日期、事实摘要和固定短评分节点展示。 */
function buildMemoryEl(item: MemoryViewItem): HTMLElement {
  const { card, title, body } = memoryCard('memory-item');
  title.textContent = `${item.date}「${item.title}」`;
  body.textContent = item.fact;
  const comment = document.createElement('p');
  comment.className = 'memory-comment';
  comment.textContent = item.comment;
  card.appendChild(comment);
  return card;
}

/** 全量渲染共同回忆页;数据只来自主窗快照，周界在每次查看时重算。 */
function renderMemories(): void {
  if (!memoryPayload) return;
  const view = buildMemoryView(
    memoryPayload.journal, Date.now(), memoryPayload.corrupted, memoryPayload.writeAllowed,
  );
  list.replaceChildren();
  lastTs = undefined;
  if (view.errorText) {
    const error = document.createElement('div');
    error.className = 'memory-error';
    error.textContent = view.errorText;
    list.appendChild(error);
  }
  const week = memoryCard('memory-week');
  week.title.textContent = view.weeklyTitle;
  week.body.textContent = view.weeklyText;
  list.appendChild(week.card);
  if (view.emptyText) {
    const empty = document.createElement('div');
    empty.id = 'empty';
    empty.textContent = view.emptyText;
    list.appendChild(empty);
    return;
  }
  for (const item of view.items) list.appendChild(buildMemoryEl(item));
}

/** 一项同行奖励：解锁状态、真实进度、目标或来源事实分节点展示。 */
function buildCompanionEl(item: CompanionViewItem): HTMLElement {
  const { card, title, body } = memoryCard(`memory-item companion-item ${item.unlocked ? 'unlocked' : 'locked'}`);
  title.textContent = `「${item.title}」 ${item.statusText} · ${item.progressText}`;
  body.textContent = item.detailText;
  if (item.comment) {
    const comment = document.createElement('p');
    comment.className = 'memory-comment';
    comment.textContent = item.comment;
    card.appendChild(comment);
  }
  return card;
}

/** 全量渲染同行图鉴；与共同回忆共用主窗快照，不读取 events 队列。 */
function renderCodex(): void {
  if (!memoryPayload) return;
  const view = buildCompanionView(memoryPayload.journal);
  list.replaceChildren();
  lastTs = undefined;
  const status = memoryCard('memory-week companion-status');
  status.title.textContent = view.title;
  status.body.textContent = view.statusText;
  const next = document.createElement('p');
  next.className = 'companion-next';
  next.textContent = view.nextText;
  status.card.appendChild(next);
  list.appendChild(status.card);
  for (const item of view.items) list.appendChild(buildCompanionEl(item));
}

/** 全量重渲聊天页:读最近 N 条 + 时间条展开;空记录给一句引导。 */
async function renderAll(): Promise<void> {
  if (activeTab !== 'chat') return;
  const turns = parseChatLog(await readChatLog(), { maxLines: HISTORY_VIEW_LINES });
  list.replaceChildren();
  lastTs = undefined;
  if (turns.length === 0) {
    const empty = document.createElement('div');
    empty.id = 'empty';
    empty.textContent = HISTORY_LINES.chatEmpty;
    list.appendChild(empty);
    return;
  }
  for (const row of withTimeDividers(turns)) appendRow(row);
  lastTs = turns[turns.length - 1]!.ts;
  scrollToBottom();
}

/** 切换左侧导航;同步视觉选中、aria-pressed 与右侧标题,不产生业务写入。 */
function activateTab(tab: 'chat' | 'memories' | 'codex'): void {
  activeTab = tab;
  const entries = [
    [chatTab, 'chat', HISTORY_LINES.chatTab],
    [memoriesTab, 'memories', HISTORY_LINES.memoriesTab],
    [codexTab, 'codex', HISTORY_LINES.codexTab],
  ] as const;
  for (const [button, id, title] of entries) {
    const active = tab === id;
    button.classList.toggle('on', active);
    button.setAttribute('aria-pressed', String(active));
    if (active) currentViewTitle.textContent = title;
  }
  // 切视图不得继承旧列表滚动位置;聊天随后仍会滚到最新,回忆与图鉴从顶部开始。
  list.scrollTop = 0;
  if (tab === 'memories') renderMemories();
  else if (tab === 'codex') renderCodex();
  else void renderAll();
}

chatTab.addEventListener('click', () => activateTab('chat'));
memoriesTab.addEventListener('click', () => activateTab('memories'));
codexTab.addEventListener('click', () => activateTab('codex'));

void listen<MemoryHistoryPayload>(EV_HISTORY_OPEN, (event) => {
  memoryPayload = event.payload;
  if (activeTab === 'memories') renderMemories();
  else if (activeTab === 'codex') renderCodex();
  else void renderAll();
});

// 主窗事件落盘后广播;隐藏期间只更新缓存，下次打开按最新快照全量重渲。
void listen<MemoryHistoryPayload>(EV_MEMORIES_UPDATE, (event) => {
  memoryPayload = event.payload;
  void (async () => {
    if (!(await win.isVisible())) return;
    if (activeTab === 'memories') renderMemories();
    else if (activeTab === 'codex') renderCodex();
  })();
});

// 聊天实时追加:仅聊天页可见时增量;隐藏期间靠下次打开全量重读，不背无限 DOM。
void listen<SpeechPayload>(EV_SPEECH, (e) => {
  void (async () => {
    if (activeTab !== 'chat' || !(await win.isVisible())) return;
    if (lastTs === undefined) return renderAll();
    const { turn } = e.payload;
    if (turn.ts - lastTs > TIME_DIVIDER_GAP_MS) appendRow({ type: 'divider', ts: turn.ts });
    appendRow({ type: 'turn', turn });
    lastTs = turn.ts;
    scrollToBottom();
  })();
});

// 分类清空不是一条新台词：已打开聊天页必须全量重读空文件，隐藏页下次打开自然读到同一结果。
void listen(EV_CHAT_CLEARED, () => {
  if (activeTab !== 'chat') return;
  void (async () => {
    if (await win.isVisible()) await renderAll();
  })();
});

/** 先告知主窗停跟随再收起(同聊天窗范式:窗自己 hide 主窗感知不到)。 */
function close(): void {
  void emit(EV_HISTORY_HIDDEN).then(() => win.hide());
}
document.getElementById('close')!.addEventListener('click', close);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') close();
});
