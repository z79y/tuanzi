/**
 * TS↔Rust 契约:core SHORTCUT_ACTIONS 白名单与 main.rs run_shortcut 的 match 分支
 * 必须一致(两端无法共享常量,原为人肉护栏)。漂移时本测试红灯,替代运行时才发现。
 * @author ZHANGYU1507
 * @date 2026-09-30
 */
import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { RUST_SHORTCUT_ACTIONS } from '@tuanzi/core';

describe('RUST_SHORTCUT_ACTIONS ↔ main.rs run_shortcut 契约', () => {
  it('每个需要过桥的 action 都在 Rust 侧有字符串分支(开窗类不过桥)', async () => {
    const rs = await readFile(join(__dirname, '..', 'src-tauri', 'src', 'main.rs'), 'utf8');
    expect(rs).toContain('run_shortcut');
    for (const a of RUST_SHORTCUT_ACTIONS) {
      expect(rs, `main.rs 应有 "${a}" 分支`).toContain(`"${a}"`);
    }
  });
});
