/**
 * 聊天/台词记录纯函数模块:滚动缓冲、chat-log.jsonl 解析、记录窗时间分隔。
 * 主窗持有内存 buffer 并负责 fs 读写(tauri-store),本模块只管数据变换——
 * 对齐 desktop 测试风格:副作用靠边,逻辑全部可单测。
 * 一种记录两种用途:kind='chat' 的一问一答喂 LLM 记忆;kind='bubble' 的气泡台词只进记录窗。
 * @author ZHANGYU1507
 * @date 2026-09-29
 */
import { ChatTurn, ChatKind, CHAT_HISTORY_ROUNDS } from '@tuanzi/core';

/** 记录窗一次渲染的行数上限(记忆上限是「轮」,记录窗是「行」,两个计量别混) */
export const HISTORY_VIEW_LINES = 100;

/** 微信风时间分隔:相邻两条超过此时长插一条居中时间条 */
export const TIME_DIVIDER_GAP_MS = 5 * 60_000;

/**
 * 追加一轮(用户句 + 团子句)到缓冲,超上限从头裁。
 * NOTE: 只服务 chat——气泡台词不入 LLM 记忆缓冲(showBubble 直接写日志不进这里);
 *       且只有「它真的回了」的成对对话才允许进(开小差没回的用户独白不记)。
 * @param history   当前缓冲(不被修改)
 * @param user      用户这句(text 已 trim;ts = 提交时刻)
 * @param pet       团子回话(ts = 回话到达时刻——与 user.ts 的差就是大脑思考耗时)
 * @param maxRounds 滚动上限(轮),默认 CHAT_HISTORY_ROUNDS
 * @returns 新数组
 */
export function appendRound(
  history: ChatTurn[],
  user: { text: string; ts: number },
  pet: { text: string; ts: number },
  maxRounds: number = CHAT_HISTORY_ROUNDS,
): ChatTurn[] {
  const next: ChatTurn[] = [
    ...history,
    { role: 'user', kind: 'chat', text: user.text, ts: user.ts },
    { role: 'pet', kind: 'chat', text: pet.text, ts: pet.ts },
  ];
  return next.slice(-maxRounds * 2);
}

/** 序列化一条记录为 jsonl 单行(换行符由写盘方补,保证本函数纯) */
export function turnToLogLine(turn: ChatTurn): string {
  return JSON.stringify(turn);
}

export interface ParseChatLogOptions {
  /** 截尾行数;默认 CHAT_HISTORY_ROUNDS*2(记忆语义);记录窗传 HISTORY_VIEW_LINES */
  maxLines?: number;
  /** 只留这些 kind(先滤后截:尾巴全是气泡时,记忆照样捞到更早的 chat);缺省全收 */
  kinds?: ChatKind[];
}

/**
 * 解析 chat-log.jsonl 全文 → 记录列表(启动读回/记录窗渲染共用)。
 * 容错:空行/坏 JSON/角色或字段不合法的行一律跳过,不炸——
 * 记录是锦上添花,一行烂数据没资格挡住桌面启动。
 * 旧格式行无 kind → 归一化为 'chat'(M3 初版只有聊天记录)。
 * @param text 文件全文;空串/不存在(调用方兜底成 '')均可
 */
export function parseChatLog(
  text: string,
  opts: ParseChatLogOptions = {},
): ChatTurn[] {
  const { maxLines = CHAT_HISTORY_ROUNDS * 2, kinds } = opts;
  const turns: ChatTurn[] = [];
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    try {
      const v = JSON.parse(t) as Partial<ChatTurn>;
      if (
        (v.role === 'user' || v.role === 'pet') &&
        typeof v.text === 'string' &&
        typeof v.ts === 'number'
      ) {
        turns.push({
          role: v.role,
          text: v.text,
          ts: v.ts,
          kind: v.kind === 'bubble' ? 'bubble' : 'chat', // 旧行/未知 kind 一律归 chat
        });
      }
    } catch {
      // 坏行跳过(见函数注释)
    }
  }
  const filtered = kinds ? turns.filter((t) => kinds.includes(t.kind ?? 'chat')) : turns;
  return filtered.slice(-maxLines);
}

/** 记录窗渲染行:记录条 或 时间分隔条(>TIME_DIVIDER_GAP_MS 的相邻两条之间插入,首条之前必插) */
export type HistoryRow =
  | { type: 'turn'; turn: ChatTurn }
  | { type: 'divider'; ts: number };

/**
 * 把时间序列的记录列表展开成渲染行(纯函数,微信风)。
 * @param turns 时间升序的记录列表
 * @param gapMs 分隔阈值,默认 TIME_DIVIDER_GAP_MS(5 分钟)
 */
export function withTimeDividers(
  turns: ChatTurn[],
  gapMs: number = TIME_DIVIDER_GAP_MS,
): HistoryRow[] {
  const rows: HistoryRow[] = [];
  let prevTs: number | undefined;
  for (const turn of turns) {
    if (prevTs === undefined || turn.ts - prevTs > gapMs) {
      rows.push({ type: 'divider', ts: turn.ts });
    }
    rows.push({ type: 'turn', turn });
    prevTs = turn.ts;
  }
  return rows;
}
