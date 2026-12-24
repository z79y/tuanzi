/**
 * 文案库纯函数单测:chatFailLine 聊天失败提示(原因进记录,降级透明)
 * @author ZHANGYU1507
 * @date 2026-09-30
 */
import { describe, it, expect } from 'vitest';
import {
  chatFailLine, SATIETY_WARN_LINE, SATIETY_SOS_LINE, SATIETY_FULL_LINE,
  LEAVE_LINE, REACTION_LINES, sessionCountLine, BORED_LINES,
  shortcutAckLine, shortcutUnknownAppLine,
  SHORTCUT_FAIL_LINE,
  focusStartLine, FOCUS_END_LINE, FOCUS_EXIT_LINE,
  memoAddedLine, memoSpokenReminderLine, memoStatusReminderLine,
} from '../src/lines';
import { SHORTCUT_ACTIONS } from '../src/shortcuts';

describe('定时备忘文案', () => {
  const now = new Date(2026, 10, 25, 14, 55, 0).getTime();
  const remindAt = new Date(2026, 10, 25, 15, 0, 0).getTime();
  const memo = { id: 1, text: '喝水', createdAt: now, remindAt };

  it('确认时间、状态栏简述与到期人声提醒', () => {
    expect(memoAddedLine(remindAt, now)).toContain('今天15:00');
    expect(memoStatusReminderLine(memo, now)).toBe('⏰ 15:00 喝水');
    expect(memoStatusReminderLine(memo, remindAt)).toBe('⏰ 已到期 喝水');
    expect(memoSpokenReminderLine(['喝水'])).toBe('主人，你该喝水了');
    expect(memoSpokenReminderLine(['喝水', '交作业'])).toContain('喝水、交作业');
  });

  it('长事项在状态栏缩略，完整文本仍留在备忘录', () => {
    const line = memoStatusReminderLine({ ...memo, text: '这是一段需要被缩略的非常长的提醒事项' }, now);
    expect(line).toContain('…');
    expect(line.length).toBeLessThan(30);
  });
});

describe('chatFailLine(聊天失败明说:超时/退出码/空输出等原因进记录)', () => {
  it('带原因;多行错误压缩成一行', () => {
    expect(chatFailLine('claude timeout')).toContain('claude timeout');
    expect(chatFailLine('claude exit:\n  exit status: 1')).toContain('exit status: 1');
    expect(chatFailLine('claude exit:\n  exit status: 1')).not.toContain('\n');
  });

  it('超长原因截断(一条栈信息没资格塞爆气泡和记录窗)', () => {
    const line = chatFailLine('x'.repeat(500));
    expect(line.length).toBeLessThan(80);
    expect(line).toContain('…');
  });

  it('空原因兜底(不产出裸括号)', () => {
    expect(chatFailLine('')).toBe('唔…团子开小差了');
    expect(chatFailLine('   ')).toBe('唔…团子开小差了');
  });
});

describe('REQ-001 R5 阈值播报台词(文案唯一来源红线)', () => {
  it('有点饿/救命/喊饱三句都在,且 ≤40 字(气泡 clampBubbleText 上限内)', () => {
    for (const line of [SATIETY_WARN_LINE, SATIETY_SOS_LINE, SATIETY_FULL_LINE]) {
      expect(line.length).toBeGreaterThan(0);
      expect(line.length).toBeLessThanOrEqual(40);
    }
  });

  it('饿扁台词单点定义:REACTION_LINES.leave 三档与 LEAVE_LINE 同源', () => {
    expect(REACTION_LINES.leave.ok).toContain(LEAVE_LINE);
    expect(REACTION_LINES.leave.great).toContain(LEAVE_LINE);
  });
});

describe('sessionCountLine(F2 直通回答:活跃终端计数)', () => {
  it('0/1/n 三档,≤40 字(气泡上限)', () => {
    expect(sessionCountLine(0)).toContain('没有');
    expect(sessionCountLine(1)).toContain('1');
    expect(sessionCountLine(3)).toContain('3');
    for (const n of [0, 1, 12]) expect(sessionCountLine(n).length).toBeLessThanOrEqual(40);
  });
});

describe('BORED_LINES(F1 久坐喊话:三档齐全,元气喊走走/蔫档想躺)', () => {
  it('great/ok/bad 三档非空且每句 ≤40 字', () => {
    for (const tier of ['great', 'ok', 'bad'] as const) {
      expect(BORED_LINES[tier].length).toBeGreaterThan(0);
      for (const line of BORED_LINES[tier]) expect(line.length).toBeLessThanOrEqual(40);
    }
  });
});

describe('F6 快捷指令台词(应答/失败,气泡 40 字内;关机/重启已下架见病例 003)', () => {
  it('每个白名单 action 都有应答词;失败/不认识 App 齐', () => {
    for (const a of SHORTCUT_ACTIONS) {
      const line = shortcutAckLine(a, '微信');
      expect(line.length).toBeGreaterThan(0);
      expect(line.length).toBeLessThanOrEqual(40);
    }
    expect(SHORTCUT_FAIL_LINE.length).toBeLessThanOrEqual(40);
    expect(shortcutUnknownAppLine('某应用').length).toBeLessThanOrEqual(40);
  });
});

describe('F3 专注台词(开始/到点/提前退 ≤40 字)', () => {
  it('三句齐全', () => {
    expect(focusStartLine(25)).toContain('25');
    expect(focusStartLine(120).length).toBeLessThanOrEqual(40);
    expect(FOCUS_END_LINE.length).toBeLessThanOrEqual(40);
    expect(FOCUS_EXIT_LINE.length).toBeLessThanOrEqual(40);
  });
});
