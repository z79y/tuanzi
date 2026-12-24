/**
 * F6 本机 App 选择器接线契约:面板元素与 Rust invoke 通路不漂移
 * @author ZHANGYU1507
 * @date 2026-10-19
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

describe('F6 本机 App 选择器接线', () => {
  it('设置窗有选择按钮/搜索框/候选列表,并通过 list_installed_apps 取本机应用', () => {
    const html = readFileSync(new URL('../settings.html', import.meta.url), 'utf8');
    const ts = readFileSync(new URL('../src/settings-window.ts', import.meta.url), 'utf8');
    for (const id of ['f6-pick', 'f6-picker', 'f6-search', 'f6-candidates']) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(ts).toContain("invoke<InstalledApp[]>('list_installed_apps')");
    expect(ts).toContain('appCandidates(');
    expect(ts).toContain('appSelectionPatch(');
  });
});
