/**
 * REQ-010 弹层伸缩的运行时前提契约:聊天窗必须有 set-size 权限,且列表 hidden 语义不被 CSS 压掉
 * (缺权限 → setSize 被 ACL 拒绝,弹层裁在窗外;hidden 被 display:flex 压掉 → 列表永不隐藏)
 * @author ZHANGYU1507
 * @date 2026-10-28
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const CAP_DIR = join(__dirname, '../src-tauri/capabilities');

interface Capability {
  windows?: string[];
  permissions?: Array<string | { identifier: string }>;
}

function permissionsFor(windowLabel: string): Set<string> {
  const granted = new Set<string>();
  for (const file of readdirSync(CAP_DIR)) {
    if (!file.endsWith('.json')) continue;
    const cap = JSON.parse(readFileSync(join(CAP_DIR, file), 'utf8')) as Capability;
    if (!cap.windows?.includes(windowLabel)) continue;
    for (const p of cap.permissions ?? []) {
      granted.add(typeof p === 'string' ? p : p.identifier);
    }
  }
  return granted;
}

describe('REQ-010 弹层运行时前提(capabilities + hidden 语义)', () => {
  it('聊天窗拥有 core:window:allow-set-size(否则弹层被裁在 56px 窗外)', () => {
    expect(permissionsFor('chat').has('core:window:allow-set-size')).toBe(true);
  });

  it('团子窗(main)仍无 set-size 权限(「窗A 永不 resize」架构裁决由权限兜底)', () => {
    expect(permissionsFor('main').has('core:window:allow-set-size')).toBe(false);
  });

  it('chat.html 用 [hidden] 选择器压住 display:flex(否则列表永不隐藏)', () => {
    const html = readFileSync(join(__dirname, '../chat.html'), 'utf8');
    expect(html).toMatch(/#phrase-list\[hidden\]\s*\{[^}]*display:\s*none/);
  });

  it('#chat 表单高度固定(否则弹层展开时 inset 拉伸把整个输入框撑成巨型药丸)', () => {
    const html = readFileSync(join(__dirname, '../chat.html'), 'utf8');
    const formRule = html.match(/#chat\s*\{[^}]*\}/)?.[0] ?? '';
    expect(formRule).not.toBe('');
    // 表单只能钉在顶部(高 44 = 基础窗 56 - 上下各 6),禁止 bottom/inset 把它拉满全窗
    expect(formRule).toMatch(/height:\s*44px/);
    expect(formRule).not.toMatch(/inset:/);
    expect(formRule).not.toMatch(/bottom:/);
  });
});
