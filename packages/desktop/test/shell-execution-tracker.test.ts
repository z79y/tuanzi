/**
 * REQ-011 恢复前在途 shell 等待器测试。
 *
 * @author Claude
 * @date 2026-11-17
 */
import { describe, expect, it } from 'vitest';
import { ShellExecutionTracker } from '../src/shell-execution-tracker';

describe('ShellExecutionTracker', () => {
  it('在途命令结束前恢复等待不完成，结束后才放行', async () => {
    const tracker = new ShellExecutionTracker();
    tracker.begin();
    let resolved = false;
    const waiting = tracker.waitForIdle().then(() => { resolved = true; });

    await Promise.resolve();
    expect(resolved).toBe(false);
    tracker.end();
    await waiting;
    expect(resolved).toBe(true);
  });

  it('多个命令必须全部完成，零在途时立即完成', async () => {
    const tracker = new ShellExecutionTracker();
    await tracker.waitForIdle();
    tracker.begin();
    tracker.begin();
    let resolved = false;
    const waiting = tracker.waitForIdle().then(() => { resolved = true; });

    tracker.end();
    await Promise.resolve();
    expect(resolved).toBe(false);
    tracker.end();
    await waiting;
    expect(resolved).toBe(true);
  });
});
