/**
 * TS↔Rust 契约测试:core 的 CLAUDE_CODE_ARGS 与 Rust run_claude_code 的 spawn 参数
 * 必须一致(两端无法共享常量,原为人肉护栏)。漂移时本测试红灯,替代运行时才发现。
 * @author ZHANGYU1507
 * @date 2026-09-27
 */
import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CLAUDE_CODE_ARGS } from '@tuanzi/core/node/claude-code';

describe('CLAUDE_CODE_ARGS ↔ main.rs 契约', () => {
  it('Rust run_claude_code 的参数与 TS 常量逐一同序出现', async () => {
    const rs = await readFile(join(__dirname, '..', 'src-tauri', 'src', 'main.rs'), 'utf8');
    let cursor = -1;
    for (const arg of CLAUDE_CODE_ARGS) {
      const at = rs.indexOf(arg, cursor + 1);
      expect(at, `main.rs 应在 ${cursor} 之后出现参数 "${arg}"`).toBeGreaterThan(cursor);
      cursor = at;
    }
  });

  it('run_claude_code 给嵌套会话打 TUANZI_BRAIN_CALL 标记(防自激回声:插件 hooks 凭此不写事件)', async () => {
    const rs = await readFile(join(__dirname, '..', 'src-tauri', 'src', 'main.rs'), 'utf8');
    expect(rs).toContain('.env("TUANZI_BRAIN_CALL", "1")');
  });
});
