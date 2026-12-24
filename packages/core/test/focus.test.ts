/**
 * 陪我专注(F3 番茄钟)意图解析:从聊天文本提取专注分钟数。
 * R6 同款保守:必须有「专注/番茄」关键词才命中;分钟数缺省 25,钳到 [1, 180]。
 * @author ZHANGYU1507
 * @date 2026-09-30
 */
import { describe, it, expect } from 'vitest';
import { matchFocusIntent } from '../src/focus';

describe('matchFocusIntent(F3:喊它陪你专注)', () => {
  it('各形态命中,分钟数解析', () => {
    expect(matchFocusIntent('陪我专注 25 分钟')).toBe(25);
    expect(matchFocusIntent('专注')).toBe(25); // 缺省 25
    expect(matchFocusIntent('团子,专注45分钟')).toBe(45);
    expect(matchFocusIntent('番茄钟')).toBe(25);
    expect(matchFocusIntent('来个番茄钟 50')).toBe(50);
  });

  it('分钟数钳 [1, 180](别拿番茄钟当休眠舱)', () => {
    expect(matchFocusIntent('专注 0 分钟')).toBe(1);
    expect(matchFocusIntent('专注 999 分钟')).toBe(180);
  });

  it('不喊专注不命中(闲聊/技术讨论)', () => {
    expect(matchFocusIntent('今天注意力不集中')).toBeNull();
    expect(matchFocusIntent('你饿吗')).toBeNull();
    expect(matchFocusIntent('')).toBeNull();
  });
});
