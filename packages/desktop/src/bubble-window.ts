/**
 * 气泡窗(窗B)渲染端:150ms 轮询 ~/.tuanzi/bubble.json,新 ts 才重渲染并重触 pop 动画。
 * 长文由 bubble-player 在固定两行视窗内分页;普通气泡尾页停满后上报主窗,确认气泡只停尾页。
 * 气泡体仍 pointer-events:none 不挡桌面,只按钮区吃点击。
 * @author ZHANGYU1507
 * @date 2026-09-20
 */
import { readTextFile, BaseDirectory } from '@tauri-apps/plugin-fs';
import { emit } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { parsePayload, BubblePayload } from './bubble-payload';
import { BubblePlayback, BubblePlaybackClock } from './bubble-player';
import { playBubblePayload } from './bubble-window-controller';
import {
  EV_BUBBLE_ACTION,
  EV_BUBBLE_PLAYBACK_DONE,
  BubbleActionPayload,
  BubblePlaybackDonePayload,
} from './window-bus';

const el = document.getElementById('bubble')!;
const textEl = document.getElementById('bubble-text')!;
const actionsEl = document.getElementById('bubble-actions')!;
let lastTs = 0;
let playback: BubblePlayback | null = null;

/** 浏览器定时器显式注入播放器,测试侧可换手动时钟 */
const playbackClock: BubblePlaybackClock<number> = {
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (timer) => window.clearTimeout(timer),
};

/** 停止当前播放:新气泡抢占、按钮点击都会调用,旧计时器不得再出声 */
function stopPlayback(): void {
  playback?.cancel();
  playback = null;
}

/** 渲染按钮行:按钮从载荷重建(每条气泡自己的按钮);无 actions 收起,纯文本气泡零变化 */
function renderActions(data: BubblePayload): void {
  actionsEl.innerHTML = '';
  if (!data.actions) {
    actionsEl.classList.remove('on');
    return;
  }
  for (const [i, a] of data.actions.entries()) {
    const btn = document.createElement('button');
    btn.textContent = a.label;
    if (i === 0) btn.classList.add('primary'); // 约定:第一个按钮是主操作(确定)
    btn.addEventListener('click', () => {
      // 先停播放+自隐藏再上报:主窗裁决要过闸(TTL/一次性),窗B 不等结果,防连点重复发
      stopPlayback();
      void getCurrentWindow().hide();
      void emit<BubbleActionPayload>(EV_BUBBLE_ACTION, { id: a.id, ts: data.ts })
        .catch((err: unknown) => console.warn('[tuanzi] bubble action emit failed', err));
    });
    actionsEl.appendChild(btn);
  }
  actionsEl.classList.add('on');
}

/** 启动当前载荷的两行播放;真实 scrollHeight/lineHeight 由显示后的 DOM 提供 */
function startPlayback(data: BubblePayload): void {
  playback = playBubblePayload(data, {
    setText: (text) => { textEl.textContent = text; },
    resetPage: () => { textEl.style.transform = 'translateY(0px)'; },
    measure: () => ({
      contentHeight: textEl.scrollHeight,
      lineHeight: Number.parseFloat(getComputedStyle(textEl).lineHeight),
    }),
    setPageOffset: (offset) => { textEl.style.transform = `translateY(-${offset}px)`; },
  }, {
    clock: playbackClock,
    previous: playback ?? undefined,
    onDone: (ts) => {
      void emit<BubblePlaybackDonePayload>(EV_BUBBLE_PLAYBACK_DONE, { ts })
        .catch((err: unknown) => console.warn('[tuanzi] bubble playback done emit failed', err));
    },
  });
}

async function poll(): Promise<void> {
  let raw: string;
  try {
    raw = await readTextFile('.tuanzi/bubble.json', { baseDir: BaseDirectory.Home });
  } catch {
    return; // 文件还没被写过 = 无事可做
  }
  const data = parsePayload(raw);
  if (!data || data.ts <= lastTs) return;
  lastTs = data.ts;
  el.style.setProperty('--bub-bg', data.theme.bg);
  el.style.setProperty('--bub-border', data.theme.border);
  el.style.setProperty('--bub-text', data.theme.text);
  renderActions(data);
  el.style.display = 'block'; // 先显示再测量,scrollHeight 才是真实排版
  startPlayback(data);
  // 重触 pop 动画(同节点复用时动画不自动重播)
  el.style.animation = 'none';
  void el.offsetWidth;
  el.style.animation = '';
}

setInterval(() => void poll(), 150);
