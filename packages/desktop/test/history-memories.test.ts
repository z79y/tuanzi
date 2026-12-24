/**
 * REQ-014 记录窗共同回忆视图测试：复用现有窗口、空态/损坏提示、源时间与本周摘要。
 * @author Claude
 * @date 2026-11-18
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MEMORIES_DAMAGED_LINE,
  MEMORIES_READ_ONLY_LINE,
  MEMORY_EMPTY_LINE,
  applyEvent,
  createMemoryJournal,
  newPet,
  noteMemoryEvent,
} from '@tuanzi/core';
import { buildMemoryView } from '../src/memory-view';

const T0 = new Date(2026, 10, 18, 12, 0, 0).getTime();

describe('共同回忆视图模型', () => {
  it('无回忆时展示诚实空状态和空周报，损坏时给出明确提示', () => {
    const journal = { ...createMemoryJournal(T0, T0), memories: [] };

    const empty = buildMemoryView(journal, T0, false);
    expect(empty.emptyText).toBe(MEMORY_EMPTY_LINE);
    expect(empty.weeklyText).toContain('没有记录');
    expect(empty.errorText).toBeNull();

    const damaged = buildMemoryView(journal, T0, true);
    expect(damaged.errorText).toBe(MEMORIES_DAMAGED_LINE);

    const readOnly = buildMemoryView(journal, T0, true, false);
    expect(readOnly.errorText).toBe(MEMORIES_READ_ONLY_LINE);
    expect(readOnly.errorText).not.toContain('已保留损坏副本');
  });

  it('条目按源时间倒序，展示发生日期、事实摘要和固定短评', () => {
    const before = newPet('团子', T0);
    const event = { type: 'code_written', lines: 12 } as const;
    const after = applyEvent(before, event, T0 + 1000).state;
    const journal = noteMemoryEvent(createMemoryJournal(T0, T0), {
      event, occurredAt: T0 + 1000, before, after,
    });

    const view = buildMemoryView(journal, T0 + 2000, false);

    expect(view.errorText).toBeNull();
    expect(view.emptyText).toBeNull();
    expect(view.items[0]?.title).toBe('第一次一起写代码');
    expect(view.items[0]?.fact).toContain('12');
    expect(view.items[0]?.comment.length).toBeGreaterThan(0);
    expect(view.items[0]?.date).toMatch(/^\d{4}\/\d{1,2}\/\d{1,2}$/);
    expect(view.weeklyText).toContain('修改 12 行');
  });
});

describe('足迹窗不新增子窗的布局契约', () => {
  it('history.html 使用左侧导航注册三视图，右侧保留只读内容区', () => {
    const html = readFileSync(join(__dirname, '../history.html'), 'utf8');
    expect(html).toContain('<aside id="sidebar">');
    expect(html).toContain('id="history-tab-chat"');
    expect(html).toContain('id="history-tab-memories"');
    expect(html).toContain('id="history-tab-codex"');
    expect(html).toContain('id="current-view-title"');
    expect(html).toContain('<section id="workspace">');
    expect(html).toContain('id="list"');
  });

  it('切换足迹侧边导航时，右侧内容从顶部开始展示', () => {
    const source = readFileSync(join(__dirname, '../src/history-window.ts'), 'utf8');
    expect(source).toMatch(/function activateTab[\s\S]*list\.scrollTop = 0;/);
  });

  it('Tauri 窗口注册仍只有主窗和原有四个静态子窗', () => {
    const conf = JSON.parse(readFileSync(join(__dirname, '../src-tauri/tauri.conf.json'), 'utf8')) as {
      app: { windows: Array<{ label: string }> };
    };
    expect(conf.app.windows.map((w) => w.label).sort()).toEqual(['bubble', 'chat', 'history', 'main', 'settings']);
  });
});
