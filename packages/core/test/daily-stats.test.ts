/**
 * 今日统计(F4「今天干了啥」):事件流 → 当日计数。
 * 只记事件自带 ts 所在的那一天;跨天重置;问句必须有「今天/日报」锚点(防「总结这个函数」误拦)。
 * @author ZHANGYU1507
 * @date 2026-09-30
 */
import { describe, it, expect } from 'vitest';
import {
  freshDailyStats, noteEvent, matchTodayStatsQuestion, DailyStats,
} from '../src/daily-stats';

const T0 = Date.UTC(2026, 8, 30, 9, 0, 0);
const DAY = '2026-09-30';

describe('noteEvent(事件流 → 当日计数)', () => {
  it('各事件计数:写代码行数累加、构建测试绿、命令挂、开会话;其余忽略', () => {
    let s = freshDailyStats(DAY);
    s = noteEvent(s, { type: 'code_written', lines: 42 }, T0);
    s = noteEvent(s, { type: 'code_written', lines: 8 }, T0 + 1);
    s = noteEvent(s, { type: 'command_result', ok: true, kind: 'build_test' }, T0 + 2);
    s = noteEvent(s, { type: 'command_result', ok: false }, T0 + 3);
    s = noteEvent(s, { type: 'command_result', ok: true }, T0 + 4); // 普通成功不计
    s = noteEvent(s, { type: 'session_start' }, T0 + 5);
    s = noteEvent(s, { type: 'feed' }, T0 + 6); // 互动不入日报
    expect(s).toEqual({ day: DAY, codeLines: 50, buildTestOk: 1, commandFail: 1, sessions: 1 });
  });

  it('跨天重置(锚事件 ts 所在日);旧事件回放不串台', () => {
    let s = freshDailyStats(DAY);
    s = noteEvent(s, { type: 'code_written', lines: 10 }, T0);
    const nextDay = Date.UTC(2026, 9, 1, 9, 0, 0);
    s = noteEvent(s, { type: 'code_written', lines: 5 }, nextDay);
    expect(s).toEqual({ day: '2026-10-01', codeLines: 5, buildTestOk: 0, commandFail: 0, sessions: 0 });
  });
});

describe('matchTodayStatsQuestion(日报问句:必须有今天/日报锚点)', () => {
  it('命中', () => {
    expect(matchTodayStatsQuestion('我今天干了啥')).toBe(true);
    expect(matchTodayStatsQuestion('今天做了什么')).toBe(true);
    expect(matchTodayStatsQuestion('今天战况如何')).toBe(true);
    expect(matchTodayStatsQuestion('日报')).toBe(true);
  });
  it('无锚点不拦(「总结这个函数」是技术活,不是日报)', () => {
    expect(matchTodayStatsQuestion('帮我总结这个函数')).toBe(false);
    expect(matchTodayStatsQuestion('明天要干嘛')).toBe(false);
    expect(matchTodayStatsQuestion('你饿吗')).toBe(false);
  });
});
