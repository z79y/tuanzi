/**
 * 设置页动态内容布局契约：长文本可换行，App 白名单四个控件保持单行。
 * @author Claude
 * @date 2026-12-08
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** 读取唯一设置窗布局源，避免测试依赖进程工作目录。 */
function settingsHtml(): string {
  return readFileSync(join(__dirname, '../settings.html'), 'utf8');
}

describe('设置页动态内容布局', () => {
  it('普通列表首列允许收缩，长文本可断词且删除按钮留在窗口内', () => {
    expect(settingsHtml()).toMatch(
      /\.list-row\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto/,
    );
    expect(settingsHtml()).toMatch(
      /\.list-row\s*>\s*span\s*\{[^}]*min-width:\s*0;[^}]*overflow-wrap:\s*anywhere/,
    );
  });

  it('App 行按昵称、应用名、保存、删除四个元素定义四列', () => {
    expect(settingsHtml()).toMatch(
      /\.app-row\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)\s+auto\s+auto/,
    );
  });
});
