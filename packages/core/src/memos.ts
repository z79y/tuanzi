/**
 * 备忘录(F5「它的记忆力」):普通备忘与定时提醒的意图解析、列表纯逻辑。
 * 数据落 ~/.tuanzi/memos.json,桌面端单写者(红线);插件状态栏只读。
 * @author ZHANGYU1507
 * @date 2026-09-30
 */
import { DEFAULT_CONFIG } from './types';

/** 一条备忘 */
export interface Memo {
  id: number;      // 自增(列表内 max+1)
  text: string;
  createdAt: number; // ms epoch
  /** 到期提醒时间(ms epoch);缺省表示普通备忘 */
  remindAt?: number;
  /** 旧版桌面气泡播报时间(ms epoch);现版播报后直接删条目,保留字段用于兼容旧存档 */
  remindedAt?: number;
}

/** 从自然语言识别出的定时备忘草稿。 */
export interface MemoReminderDraft {
  text: string;
  /** 本地日历日对应的到期时间(ms epoch) */
  remindAt: number;
}

/** 备忘上限(条):再多就从头裁——记性再好也有脑子不够使的时候 */
export const MEMO_MAX = 50;

/** 归一化:剥称呼前缀与句尾语气标点(与 shortcuts.ts 同一手感) */
function normalize(text: string): string {
  return text
    .trim()
    .replace(/^(?:@?(?:团子|团团)|@?tuanzi)[,,\s]*/iu, '')
    .replace(/^(?:帮我|给我|麻烦你?|请)/u, '')
    .replace(/[。!??~…\s]+$/u, '')
    .trim();
}

/**
 * 「帮我记着 X」→ X。动词词头精确匹配:记着/记住/记一下/记个。
 * 「我记得你说过」是回忆不是指令(词头不是我开头),落空。
 */
export function matchMemoAdd(text: string): string | null {
  const t = normalize(text);
  const m = /^记(?:着|住|一下|个)(.+)$/u.exec(t);
  const memo = m?.[1]?.trim();
  return memo ? memo : null;
}

// 日期与提醒动词都须明确,避免把「明天15点天气怎么样」误存成备忘(R6)。
const MEMO_REMINDER_PATTERN = /^(?:(今天|今日|明天|明日|后天)\s*)?(?:在\s*)?(?:(下午|晚上)\s*)?(\d{1,2})(?:\s*点\s*(?:(\d{1,2})\s*分?|(半))?|\s*:\s*(\d{1,2}))\s*(?:提醒我|叫我|喊我)(?:去)?\s*(.+)$/u;

/**
 * 识别「[今天/明天/后天] [下午/晚上] 15点[:30] 提醒我 X」。
 * 未写日期固定取今天,即使时间已过也不擅自滚到明天;逾期由状态栏显示「已到期」。
 *
 * @param input 用户原始聊天文本
 * @param now 当前时间(ms epoch),由调用方注入以保证纯函数可测
 * @returns 事项简述与本地到期时间;形状或时间非法时返回 null
 */
export function matchMemoReminder(input: string, now: number): MemoReminderDraft | null {
  if (!Number.isFinite(now)) return null;
  const match = MEMO_REMINDER_PATTERN.exec(normalize(input));
  if (!match) return null;

  const day = match[1];
  const dayOffset = day === '明天' || day === '明日' ? 1 : day === '后天' ? 2 : 0;
  const period = match[2];
  let hour = Number(match[3]);
  let extraDay = 0;
  if (period) {
    if (hour < 1 || hour > 12) return null;
    if (hour === 12) {
      // 下午12点=当天12:00;晚上12点=次日00:00。
      if (period === '晚上') {
        hour = 0;
        extraDay = 1;
      }
    } else {
      hour += 12;
    }
  } else if (hour > 23) {
    return null;
  }
  const minute = Number(match[4] ?? match[6] ?? (match[5] ? 30 : 0));
  if (minute < 0 || minute > 59) return null;

  const text = match[7]?.trim();
  if (!text) return null;
  const target = new Date(now);
  target.setDate(target.getDate() + dayOffset + extraDay);
  target.setHours(hour, minute, 0, 0);
  return { text, remindAt: target.getTime() };
}

/** 「我要干嘛/你记着什么/备忘录」→ 背诵意图 */
export function matchMemoList(text: string): boolean {
  const t = normalize(text);
  return /(?:要|该)干嘛|记着什么|有什么.*(?:事|todo)|备忘录|要做什么/i.test(t);
}

/** 「忘掉 X / 别记 X 了 / 把 X 删了」→ 关键词;闲聊(「忘不了你」)落空 */
export function matchMemoForget(text: string): string | null {
  const t = normalize(text);
  let m = /^(?:忘掉|忘记)(.+)$/u.exec(t);
  if (m?.[1]?.trim()) return m[1].trim();
  m = /^别记(?:着|住)?(.+?)了?$/u.exec(t);
  if (m?.[1]?.trim()) return m[1].trim();
  m = /^把(.+?)(?:删了|删掉|删了啦)$/u.exec(t);
  if (m?.[1]?.trim()) return m[1].trim();
  return null;
}

/**
 * 追加一条备忘(纯函数,不改入参):id = 列表内 max+1,超 MEMO_MAX 从头裁。
 * @param list 当前备忘列表
 * @param text 完整事项文本
 * @param now 创建时间(ms epoch)
 * @param max 最大保留条数
 * @returns 新列表;空文本返回 null
 */
export function addMemo(list: Memo[], text: string, now: number, max: number = MEMO_MAX): Memo[] | null {
  const t = text.trim();
  if (!t) return null;
  const id = list.reduce((mx, m) => Math.max(mx, m.id), 0) + 1;
  return [...list, { id, text: t, createdAt: now }].slice(-max);
}

/**
 * 追加一条定时备忘,复用普通备忘的 id 与容量规则。
 * @param list 当前备忘列表
 * @param reminder 已解析的事项与到期时间
 * @param now 创建时间(ms epoch)
 * @param max 最大保留条数
 * @returns 含 remindAt 的新列表;空事项或非法时间返回 null
 */
export function addMemoReminder(
  list: Memo[], reminder: MemoReminderDraft, now: number, max: number = MEMO_MAX,
): Memo[] | null {
  if (!Number.isFinite(reminder.remindAt) || reminder.remindAt < 0) return null;
  const next = addMemo(list, reminder.text, now, max);
  if (!next) return null;
  const added = next[next.length - 1]!;
  return [...next.slice(0, -1), { ...added, remindAt: reminder.remindAt }];
}

/** 只接受字段形状完整的定时备忘;坏 remindedAt 不当作未提醒,防止异常数据反复播报。 */
function isTimedMemo(value: unknown): value is Memo {
  if (typeof value !== 'object' || value === null) return false;
  const memo = value as Memo;
  return typeof memo.id === 'number' && Number.isFinite(memo.id)
    && typeof memo.text === 'string' && memo.text.trim().length > 0
    && typeof memo.remindAt === 'number' && Number.isFinite(memo.remindAt) && memo.remindAt >= 0
    && (memo.remindedAt === undefined
      || (typeof memo.remindedAt === 'number' && Number.isFinite(memo.remindedAt) && memo.remindedAt >= 0));
}

/**
 * 找到当前应占状态栏的最近一条提醒;到期前 leadMs 开始出现,未播报的逾期提醒继续保留。
 * @param value memos.json 解析值;接受 unknown 以便插件只读校验外部文件
 * @param now 当前时间(ms epoch)
 * @param leadMs 提前展示时长(ms),缺省取 DEFAULT_CONFIG.memoReminderLeadMs
 * @returns 最早到期的一条未播报提醒;无匹配或数据损坏返回 null
 */
export function findMemoReminder(
  value: unknown, now: number, leadMs: number = DEFAULT_CONFIG.memoReminderLeadMs,
): Memo | null {
  if (!Array.isArray(value) || !Number.isFinite(now)) return null;
  return value
    .filter(isTimedMemo)
    .filter((memo) => memo.remindedAt === undefined && now + leadMs >= memo.remindAt!)
    .sort((a, b) => a.remindAt! - b.remindAt! || a.id - b.id)[0] ?? null;
}

/**
 * 选出已到时间且尚未成功播报的备忘;同一批多条可由桌面合并成一句人声提醒。
 * @param list 当前备忘列表
 * @param now 当前时间(ms epoch)
 * @returns 按到期时间与 id 排序的到期条目
 */
export function dueMemoReminders(list: readonly Memo[], now: number): Memo[] {
  return list
    .filter(isTimedMemo)
    .filter((memo) => memo.remindedAt === undefined && memo.remindAt! <= now)
    .sort((a, b) => a.remindAt! - b.remindAt! || a.id - b.id);
}

/**
 * 删除已成功展示的定时提醒,普通备忘与未到期提醒保持原对象引用。
 * @param list 当前备忘列表
 * @param ids 本次成功播报的备忘 id
 * @returns 移除已完成提醒后的新列表
 */
export function completeMemoReminders(list: Memo[], ids: readonly number[]): Memo[] {
  const completedIds = new Set(ids);
  return list.filter((memo) => !completedIds.has(memo.id));
}

/**
 * 按关键词删第一条包含命中(纯函数,不改入参)。
 * @param list 当前备忘列表
 * @param keyword 删除关键词
 * @returns 新列表;没命中返回 null
 */
export function forgetMemo(list: Memo[], keyword: string): Memo[] | null {
  const k = keyword.trim();
  if (!k) return null;
  const idx = list.findIndex((m) => m.text.includes(k));
  if (idx < 0) return null;
  return list.filter((_, i) => i !== idx);
}

/**
 * 面板按稳定 id 精确删除(不复用关键词语义,同文本不误删)。
 * @param list 当前备忘列表
 * @param id   要删除的备忘 id
 * @returns 新列表;id 不存在返回 null
 */
export function deleteMemoById(list: Memo[], id: number): Memo[] | null {
  const idx = list.findIndex((m) => m.id === id);
  if (idx < 0) return null;
  return list.filter((_, i) => i !== idx);
}
