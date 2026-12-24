/**
 * 今日统计(F4「今天干了啥」):事件流 → 当日计数的纯逻辑。
 * 数据落 ~/.tuanzi/daily-stats.json(桌面端单写者);只记事件 ts 所在的那一天,跨天重置。
 * @author ZHANGYU1507
 * @date 2026-09-30
 */
import { PetEvent } from './events';
import { utcDay } from './types';

/** 当日计数(日报数据源) */
export interface DailyStats {
  /** UTC 日 YYYY-MM-DD(与 utcDay 同口径) */
  day: string;
  /** code_written 累计行数 */
  codeLines: number;
  /** 构建/测试类命令成功次数 */
  buildTestOk: number;
  /** 命令失败次数(任何 Bash,不限构建) */
  commandFail: number;
  /** session_start 次数(开了几个会话) */
  sessions: number;
}

export function freshDailyStats(day: string): DailyStats {
  return { day, codeLines: 0, buildTestOk: 0, commandFail: 0, sessions: 0 };
}

/**
 * 记一个事件(纯函数,不改入参)。只记事件自带 ts 所在的那一天:
 * stats 与事件不同日 → 先重置到事件日再记(离线回放不串台,「今天」由问答时刻另行判定)。
 */
export function noteEvent(stats: DailyStats, event: PetEvent, ts: number): DailyStats {
  const day = utcDay(ts);
  const s = stats.day === day ? stats : freshDailyStats(day);
  switch (event.type) {
    case 'code_written':
      return { ...s, codeLines: s.codeLines + event.lines };
    case 'command_result':
      if (event.ok && event.kind === 'build_test') return { ...s, buildTestOk: s.buildTestOk + 1 };
      if (!event.ok) return { ...s, commandFail: s.commandFail + 1 };
      return s; // 普通命令成功不计(它不构成「干了啥」)
    case 'session_start':
      return { ...s, sessions: s.sessions + 1 };
    default:
      return s; // 互动/回合结束等不入日报
  }
}

/**
 * 日报问句识别:必须有「今天/今日/日报」锚点——
 * 「帮我总结这个函数」是技术活,不许截胡(R6 同款保守)。
 */
export function matchTodayStatsQuestion(text: string): boolean {
  const t = text.trim();
  if (/日报/u.test(t)) return true;
  return /今天|今日/u.test(t) && /干了啥|干了什么|做了什么|战况|总结/u.test(t);
}
