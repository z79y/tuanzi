/**
 * REQ-010 快捷语录 contract:前 4 条措辞必须命中对应直通 matcher,后 2 条必须落大脑
 * (语录的快感一半在「秒回」,措辞漂了直通就 miss——本测试锁死措辞与 matcher 的契约)
 * @author ZHANGYU1507
 * @date 2026-10-28
 */
import { describe, it, expect } from 'vitest';
import { QUICK_PHRASES } from '../src/lines';
import { matchFocusIntent } from '../src/focus';
import { matchTodayStatsQuestion } from '../src/daily-stats';
import { matchMemoList } from '../src/memos';
import { isSessionCountQuestion } from '../src/cli-brain';

describe('QUICK_PHRASES 直通契约(REQ-010)', () => {
  it('「陪我专注 25 分钟」→ F3,25 分钟', () => {
    expect(matchFocusIntent(QUICK_PHRASES[0]!)).toBe(25);
  });
  it('「今天干了啥」→ F4 日报', () => {
    expect(matchTodayStatsQuestion(QUICK_PHRASES[1]!)).toBe(true);
  });
  it('「我该干嘛来着」→ F5 备忘录', () => {
    expect(matchMemoList(QUICK_PHRASES[2]!)).toBe(true);
  });
  it('「几个终端在干活」→ F2 终端计数', () => {
    expect(isSessionCountQuestion(QUICK_PHRASES[3]!)).toBe(true);
  });
  it('后两条(夸我/冷笑话)不命中任何直通 → 落给大脑', () => {
    for (const text of QUICK_PHRASES.slice(4)) {
      expect(matchFocusIntent(text)).toBeNull();
      expect(matchTodayStatsQuestion(text)).toBe(false);
      expect(matchMemoList(text)).toBe(false);
      expect(isSessionCountQuestion(text)).toBe(false);
    }
  });
});
