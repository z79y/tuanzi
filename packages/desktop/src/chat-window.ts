/**
 * 聊天窗(窗C)渲染端:输入表单 + 快捷语录弹层(REQ-010)——提交经事件总线回主窗(状态机/大脑唯一通路在主窗),
 * 自身不碰 state/config,提交即隐藏(再聊从右键菜单重新呼出)
 * @author ZHANGYU1507
 * @date 2026-09-20
 */
import { getCurrentWindow, currentMonitor, LogicalSize } from '@tauri-apps/api/window';
import { LogicalPosition } from '@tauri-apps/api/dpi';
import { emit, listen } from '@tauri-apps/api/event';
import { CHAT_TEXT_MAX, QUICK_PHRASES } from '@tuanzi/core';
import { EV_CHAT_OPEN, EV_CHAT_SUBMIT, EV_THINKING, EV_CHAT_HIDDEN, ChatSubmitPayload, ThinkingPayload } from './window-bus';
import { bindQuickPhrases } from './chat-quick-phrases';
import { clampToArea, LogicalArea, LogicalPoint } from './window-placement';

const win = getCurrentWindow();
const form = document.getElementById('chat') as HTMLFormElement;
const input = document.getElementById('chat-input') as HTMLInputElement;
const phraseBtn = document.getElementById('phrase-btn') as HTMLButtonElement;
const phraseList = document.getElementById('phrase-list') as HTMLElement;
// 输入上限单一来源在 core(CHAT_TEXT_MAX,与协议校验同值)
input.maxLength = CHAT_TEXT_MAX;

/** 窗体基础尺寸(与 conf.json/chat.html/main.ts CHAT_WIN 三处同步) */
const BASE_W = 280;
const BASE_H = 56;

// REQ-010 语录弹层:展开 = 窗体向下长个;仅下缘空间不足时先上移,否则列表会整体落在屏外。
// 窗自己调 setSize/setPosition,团子窗/主窗零调用;expanded 标记防重复缩。
let expanded = false;
/** 伸缩请求代际;快速连续开关时只允许最后一次请求继续改窗口。 */
let resizeGeneration = 0;
/** 展开前的逻辑像素位置;普通收起时恢复,用户拖动后不再回抢位置。 */
let restorePosition: LogicalPoint | null = null;
/** 本次展开的程序定位目标,用于在 onMoved 中区别于主窗拖动跟随。 */
let programmaticMove: { position: LogicalPoint; sf: number } | null = null;

/**
 * 展开语录窗;下缘空间不足时先向上校正,再向下长个,输入框在常规场景保持原地。
 * @param listH 列表完整外高(逻辑像素)
 * @returns 定位与尺寸请求完成后 resolve;失败保留旧布局并输出警告
 */
async function expandWindow(listH: number): Promise<void> {
  const generation = ++resizeGeneration;
  expanded = true;
  programmaticMove = null;
  try {
    const sf = await win.scaleFactor();
    if (generation !== resizeGeneration) return;
    const current = (await win.outerPosition()).toLogical(sf);
    if (generation !== resizeGeneration) return;
    restorePosition = { x: current.x, y: current.y };
    const mon = await currentMonitor();
    if (generation !== resizeGeneration) return;
    if (mon) {
      const ms = mon.workArea.size.toLogical(sf);
      const mp = mon.workArea.position.toLogical(sf);
      const area: LogicalArea = { x: mp.x, y: mp.y, width: ms.width, height: ms.height };
      const target = clampToArea(current, { width: BASE_W, height: BASE_H + listH }, area);
      if (target.x !== current.x || target.y !== current.y) {
        programmaticMove = { position: target, sf };
        await win.setPosition(new LogicalPosition(target.x, target.y));
        if (generation !== resizeGeneration) return;
      }
    }
  } catch (err) {
    console.warn('[tuanzi] phrase expand position failed', err);
  }
  await win.setSize(new LogicalSize(BASE_W, BASE_H + listH))
    .catch((err: unknown) => console.warn('[tuanzi] phrase expand failed', err));
}

/**
 * 收回基础聊天窗;仅未被用户拖动接管时恢复展开前位置。
 * @returns 缩窗与位置恢复完成后 resolve
 */
async function collapseWindow(): Promise<void> {
  if (!expanded) return;
  const generation = ++resizeGeneration;
  expanded = false;
  const restore = restorePosition;
  restorePosition = null;
  programmaticMove = null;
  await win.setSize(new LogicalSize(BASE_W, BASE_H))
    .catch((err: unknown) => console.warn('[tuanzi] phrase collapse failed', err));
  if (generation !== resizeGeneration) return;
  if (restore) {
    await win.setPosition(new LogicalPosition(restore.x, restore.y))
      .catch((err: unknown) => console.warn('[tuanzi] phrase collapse position failed', err));
  }
}

/** 收起聊天窗:先经事件总线告知主窗停拖动跟随,再隐藏自身(主窗感知不到窗自己 hide) */
function closeChat(): void {
  phrases.hide(); // 关窗时列表一并收拢,防「窗关着但还撑着大个子」
  void emit(EV_CHAT_HIDDEN).then(() => win.hide());
}

/** 与打字提交同一条路:发 EV_CHAT_SUBMIT → 关窗(REQ-010 语录点选也走这) */
function submitText(text: string): void {
  void emit<ChatSubmitPayload>(EV_CHAT_SUBMIT, { text });
  closeChat();
}

// REQ-010 快捷语录弹层:bind 即渲染列表;⚡ 切换;点 item 先收后发
const phrases = bindQuickPhrases(QUICK_PHRASES, { button: phraseBtn, list: phraseList }, {
  submit: submitText,
  expand: (h) => void expandWindow(h),
  collapse: () => void collapseWindow(),
});

// 主窗拖团子 → 本窗被跟随移动:弹层收起(跟随定位按 56px 基础高算,撑着列表会错位)。
// 展开时的边缘校正也触发 onMoved,位置与程序目标一致时不得误关;真实拖动同时取消收起后的旧位置恢复。
void win.onMoved((event) => {
  if (programmaticMove) {
    const moved = event.payload.toLogical(programmaticMove.sf);
    if (Math.abs(moved.x - programmaticMove.position.x) < 1
      && Math.abs(moved.y - programmaticMove.position.y) < 1) {
      programmaticMove = null;
      return;
    }
  }
  restorePosition = null;
  phrases.hide();
})
  .catch((err: unknown) => console.warn('[tuanzi] phrase onMoved unavailable', err));

// 主窗 show 后发来:清空上一次的内容并聚焦;载荷带思考锁状态(思考期开窗直接禁用输入防双发)
void listen<ThinkingPayload>(EV_CHAT_OPEN, (e) => {
  phrases.hide(); // 复开永远是干净的小窗
  input.value = '';
  input.disabled = e.payload.thinking;
  phraseBtn.disabled = e.payload.thinking;
  if (!e.payload.thinking) input.focus();
});

// 思考期交互锁:思考中发送(输入框与语录钮)disabled,思考结束恢复
void listen<ThinkingPayload>(EV_THINKING, (e) => {
  input.disabled = e.payload.thinking;
  phraseBtn.disabled = e.payload.thinking;
  if (e.payload.thinking) phrases.hide(); // 思考来了,弹层让位
  if (!e.payload.thinking) input.focus();
});

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (input.disabled) return; // disabled 双保险:UI 置灰外,提交路径也早退
  if (!text) {
    closeChat(); // 空内容提交 = 「算了不聊了」:与 Escape 同路收起,不发消息
    return;
  }
  input.value = '';
  submitText(text);
});

// Escape 直接收起(不打断用户干活的保底线:聊天窗永远一键可关)
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeChat();
});
