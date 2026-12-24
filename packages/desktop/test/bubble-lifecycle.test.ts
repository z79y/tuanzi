/**
 * 气泡生命周期裁决(纯逻辑):普通播放完成才隐藏,确认归 60s 闸,旧 ts 零副作用
 * @author ZHANGYU1507
 * @date 2026-10-19
 */
import { describe, expect, it } from 'vitest';

/** 动态加载生命周期模块,红阶段缺模块表现为断言失败 */
async function loadLifecycle(): Promise<typeof import('../src/bubble-lifecycle') | null> {
  return import('../src/bubble-lifecycle').catch(() => null);
}

describe('bubblePlaybackHides(普通气泡播放完成)', () => {
  it('只有当前普通 ts 的完成事件能触发隐藏;旧 ts 与确认气泡都不隐藏', async () => {
    const lifecycle = await loadLifecycle();
    expect(lifecycle).not.toBeNull();
    expect(lifecycle!.bubblePlaybackHides({ ts: 2, kind: 'normal' }, 1)).toBe(false);
    expect(lifecycle!.bubblePlaybackHides({ ts: 2, kind: 'normal' }, 2)).toBe(true);
    expect(lifecycle!.bubblePlaybackHides({ ts: 2, kind: 'confirm' }, 2)).toBe(false);
    expect(lifecycle!.bubblePlaybackHides(null, 2)).toBe(false);
  });
});

describe('气泡确认事件身份校验', () => {
  it('按钮事件必须同时匹配当前确认气泡与 pendingShell 的 ts', async () => {
    const lifecycle = await loadLifecycle();
    expect(lifecycle).not.toBeNull();
    expect(lifecycle!.bubbleActionMatches({ ts: 3, kind: 'confirm' }, 3, 3)).toBe(true);
    expect(lifecycle!.bubbleActionMatches({ ts: 4, kind: 'confirm' }, 3, 3)).toBe(false);
    expect(lifecycle!.bubbleActionMatches({ ts: 3, kind: 'confirm' }, 4, 3)).toBe(false);
    expect(lifecycle!.bubbleActionMatches({ ts: 3, kind: 'normal' }, 3, 3)).toBe(false);
  });

  it('隐藏超时只认当前确认气泡;旧 timeout 不能作废新确认', async () => {
    const lifecycle = await loadLifecycle();
    expect(lifecycle).not.toBeNull();
    expect(lifecycle!.bubbleTimeoutMatches({ ts: 5, kind: 'confirm' }, 5)).toBe(true);
    expect(lifecycle!.bubbleTimeoutMatches({ ts: 6, kind: 'confirm' }, 5)).toBe(false);
    expect(lifecycle!.bubbleTimeoutMatches({ ts: 5, kind: 'normal' }, 5)).toBe(false);
  });
});
