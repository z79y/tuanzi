/**
 * 自动退出判定测试:规则来自「无活跃终端 + 无真实互动」双条件闲置需求。
 * 验证启动宽限、连续零会话、互动重置、异常兜底、进行中操作 veto 与开关重置。
 * @author ZHANGYU1507
 * @date 2026-11-16
 */
import { describe, it, expect } from 'vitest';
import {
  createAutoExitTracker,
  evaluateAutoExit,
  markPetInteraction,
  isPetInteractionEvent,
} from '../src/auto-exit';

const T0 = 1_000_000;
const IDLE = 60_000;

/** 构造分钟级时间锚,避免用例里散落难以阅读的毫秒算式。 */
function at(minutes: number): number {
  return T0 + minutes * 60_000;
}

describe('自动退出双条件判定', () => {
  it('新进程必须享完整启动宽限期,恰好同时到期才退出', () => {
    const zero = evaluateAutoExit(createAutoExitTracker(T0), {
      now: T0, idleMs: IDLE, enabled: true, activeSessionCount: 0, busy: false,
    });
    const before = evaluateAutoExit(zero.tracker, {
      now: at(0.999), idleMs: IDLE, enabled: true, activeSessionCount: 0, busy: false,
    });
    expect(before.shouldExit).toBe(false);

    const due = evaluateAutoExit(before.tracker, {
      now: at(1), idleMs: IDLE, enabled: true, activeSessionCount: 0, busy: false,
    });
    expect(due.shouldExit).toBe(true);
  });

  it('只有无终端一个条件不够,近期互动会单独推迟退出', () => {
    const zero = evaluateAutoExit(createAutoExitTracker(T0), {
      now: T0, idleMs: IDLE, enabled: true, activeSessionCount: 0, busy: false,
    });
    const initial = markPetInteraction(zero.tracker, at(0.5));
    const result = evaluateAutoExit(initial, {
      now: at(1), idleMs: IDLE, enabled: true, activeSessionCount: 0, busy: false,
    });
    expect(result.shouldExit).toBe(false);

    const due = evaluateAutoExit(result.tracker, {
      now: at(1.5), idleMs: IDLE, enabled: true, activeSessionCount: 0, busy: false,
    });
    expect(due.shouldExit).toBe(true);
  });

  it('活跃终端会清零无会话计时,零会话必须连续满阈值', () => {
    const zero = evaluateAutoExit(createAutoExitTracker(T0), {
      now: T0, idleMs: IDLE, enabled: true, activeSessionCount: 0, busy: false,
    });
    const active = evaluateAutoExit(zero.tracker, {
      now: at(0.5), idleMs: IDLE, enabled: true, activeSessionCount: 1, busy: false,
    });
    expect(active.tracker.noActiveSessionsSince).toBeNull();

    const restarted = evaluateAutoExit(active.tracker, {
      now: at(0.75), idleMs: IDLE, enabled: true, activeSessionCount: 0, busy: false,
    });
    const notDue = evaluateAutoExit(restarted.tracker, {
      now: at(1), idleMs: IDLE, enabled: true, activeSessionCount: 0, busy: false,
    });
    expect(notDue.shouldExit).toBe(false);

    const due = evaluateAutoExit(notDue.tracker, {
      now: at(1.75), idleMs: IDLE, enabled: true, activeSessionCount: 0, busy: false,
    });
    expect(due.shouldExit).toBe(true);
  });

  it('会话读取失败既阻止退出也清零连续计时', () => {
    const zero = evaluateAutoExit(createAutoExitTracker(T0), {
      now: T0, idleMs: IDLE, enabled: true, activeSessionCount: 0, busy: false,
    });
    const failed = evaluateAutoExit(zero.tracker, {
      now: at(0.5), idleMs: IDLE, enabled: true, activeSessionCount: null, busy: false,
    });
    expect(failed.shouldExit).toBe(false);
    expect(failed.tracker.noActiveSessionsSince).toBeNull();

    const restarted = evaluateAutoExit(failed.tracker, {
      now: at(1), idleMs: IDLE, enabled: true, activeSessionCount: 0, busy: false,
    });
    expect(restarted.shouldExit).toBe(false);
    expect(restarted.tracker.noActiveSessionsSince).toBe(at(1));
  });

  it('专注思考等待确认等进行中操作在阈值到来时 veto,结束后可按原计时退出', () => {
    const zero = evaluateAutoExit(createAutoExitTracker(T0), {
      now: T0, idleMs: IDLE, enabled: true, activeSessionCount: 0, busy: false,
    });
    const busy = evaluateAutoExit(zero.tracker, {
      now: at(1), idleMs: IDLE, enabled: true, activeSessionCount: 0, busy: true,
    });
    expect(busy.shouldExit).toBe(false);
    expect(busy.tracker.noActiveSessionsSince).toBe(T0);

    const idle = evaluateAutoExit(busy.tracker, {
      now: at(1.01), idleMs: IDLE, enabled: true, activeSessionCount: 0, busy: false,
    });
    expect(idle.shouldExit).toBe(true);
  });

  it('开关关闭时绝不退出并清掉零会话锚,重新开启使用全新宽限期', () => {
    const zero = evaluateAutoExit(createAutoExitTracker(T0), {
      now: T0, idleMs: IDLE, enabled: true, activeSessionCount: 0, busy: false,
    });
    const disabled = evaluateAutoExit(zero.tracker, {
      now: at(1), idleMs: IDLE, enabled: false, activeSessionCount: 0, busy: false,
    });
    expect(disabled.shouldExit).toBe(false);
    expect(disabled.tracker.noActiveSessionsSince).toBeNull();

    const reenabled = createAutoExitTracker(at(1.1));
    const immediate = evaluateAutoExit(reenabled, {
      now: at(1.1), idleMs: IDLE, enabled: true, activeSessionCount: 0, busy: false,
    });
    expect(immediate.shouldExit).toBe(false);
  });

  it('迟到的旧互动事件不会把互动锚倒退', () => {
    const tracker = markPetInteraction(createAutoExitTracker(T0), at(1));
    const reordered = markPetInteraction(tracker, at(0.5));
    expect(reordered.lastPetInteractionAt).toBe(at(1));
  });
});

describe('真实互动事件白名单', () => {
  it('喂食抚摸复活聊天算互动,编码会话和渲染类事件不算', () => {
    for (const type of ['feed', 'pet_click', 'revive', 'chat']) {
      expect(isPetInteractionEvent(type), `${type} 应算真实互动`).toBe(true);
    }
    for (const type of ['session_start', 'session_end', 'code_written', 'command_result', 'turn_end', 'settle', 'render']) {
      expect(isPetInteractionEvent(type), `${type} 不应算真实互动`).toBe(false);
    }
  });
});
