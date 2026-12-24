/**
 * 设置窗侧边栏布局契约：左侧导航、右侧内容与原窗口滚动边界必须同时成立。
 *
 * @author Claude
 * @date 2026-11-17
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** 读取唯一设置窗布局源，避免测试依赖进程工作目录。 */
function settingsHtml(): string {
  return readFileSync(join(__dirname, '../settings.html'), 'utf8');
}

describe('设置窗侧边栏布局', () => {
  it('标题横跨顶部，竖向导航与滚动内容固定在同一行左右两栏', () => {
    const html = settingsHtml();
    expect(html).toMatch(/#settings\s*\{[^}]*grid-template-columns:\s*72px minmax\(0,\s*1fr\)/);
    expect(html).toMatch(/#settings-title\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/);
    expect(html).toMatch(/#tabs\s*\{[^}]*grid-row:\s*2;[^}]*flex-direction:\s*column/);
    expect(html).toMatch(/\.tab-panel\s*\{[^}]*grid-column:\s*2;[^}]*grid-row:\s*2;[^}]*overflow-y:\s*auto/);
  });

  it('REQ-016:功能页提供休假开关、真实状态与准确影响说明', () => {
    const html = settingsHtml();
    expect(html).toContain('id="vacation-enabled"');
    expect(html).toContain('id="vacation-status"');
    expect(html).toContain('在线和离线都暂停');
    expect(html).toContain('恢复时不补扣');
  });

  it('保留语义导航、选中态与非鼠标操作的可见焦点', () => {
    const html = settingsHtml();
    expect(html).toContain('<nav id="tabs" aria-label="团子面板导航">');
    expect(html).toMatch(/#tabs button\.on\s*\{[^}]*font-weight:\s*700/);
    expect(html).toMatch(/#tabs button:focus-visible\s*\{[^}]*outline:/);
  });
});
