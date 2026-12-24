/**
 * REQ-015 记录窗同行图鉴视图测试：真实目标、来源与既有窗口布局。
 * @author Claude
 * @date 2026-11-18
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createMemoryJournal,
  ensureCompanionIdentity,
  newPet,
  noteMemoryEvent,
} from '@tuanzi/core';
import { buildCompanionView } from '../src/companion-view';

const T0 = new Date(2026, 10, 18, 12, 0, 0).getTime();

describe('REQ-015 同行图鉴视图', () => {
  it('未达巨兽时明说尚未进入，不展示虚构完成度', () => {
    const view = buildCompanionView(createMemoryJournal(T0, T0));

    expect(view.isCompanion).toBe(false);
    expect(view.statusText).toContain('巨兽');
    expect(view.nextText).toContain('巨兽');
    expect(view.items.every((item) => !item.unlocked)).toBe(true);
  });

  it('已解锁项展示源时间和事实，下一项展示真实目标与当前进度', () => {
    const state = { ...newPet('团子', T0), stage: 'beast' as const, level: 15 };
    const active = ensureCompanionIdentity(createMemoryJournal(T0, T0), state, T0).journal;
    const focusedAt = T0 + 25 * 60_000;
    const journal = noteMemoryEvent(active, {
      event: { type: 'focus_completed', minutes: 25 }, occurredAt: focusedAt,
      before: state, after: state,
    });
    const view = buildCompanionView(journal);
    const focus = view.items.find((item) => item.id === 'focus-commemoration');
    const aura = view.items.find((item) => item.id === 'companion-aura');

    expect(view.isCompanion).toBe(true);
    expect(view.nextText).toContain('同行光环');
    expect(focus).toMatchObject({ unlocked: true, progressText: '1/1' });
    expect(focus?.detailText).toContain('2026/11/18');
    expect(focus?.detailText).toContain('25');
    expect(aura).toMatchObject({ unlocked: false, progressText: '0/3' });
    expect(aura?.detailText).toContain('非连续');
  });
});

describe('REQ-015 记录窗布局', () => {
  it('在原记录窗注册同行图鉴页签，不增加子窗', () => {
    const html = readFileSync(join(__dirname, '../history.html'), 'utf8');
    expect(html).toContain('id="history-tab-codex"');
    const conf = JSON.parse(readFileSync(join(__dirname, '../src-tauri/tauri.conf.json'), 'utf8')) as {
      app: { windows: Array<{ label: string }> };
    };
    expect(conf.app.windows.map((w) => w.label).sort()).toEqual(['bubble', 'chat', 'history', 'main', 'settings']);
  });
});
