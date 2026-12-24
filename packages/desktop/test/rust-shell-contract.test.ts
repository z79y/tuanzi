/**
 * TS↔Rust 契约:run_shell 执行层的关键不变量(白名单闸在 core,本层锁纵深)。
 * 两端无法共享代码,漂移时红灯,替代运行时才发现。
 * @author ZHANGYU1507
 * @date 2026-10-08
 */
import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

describe('run_shell ↔ main.rs 契约', () => {
  it('命令注册 + sh -c 包装 + 30s 超时强杀 + 输出截断', async () => {
    const rs = await readFile(join(__dirname, '..', 'src-tauri', 'src', 'main.rs'), 'utf8');
    expect(rs).toContain('run_shell'); // invoke_handler 注册
    expect(rs).toContain('generate_handler!['); // 完整且精确的命令清单由 rust-backup-bridge-contract 锁定
    expect(rs).toContain('detect_clis'); // REQ-004 CLI 嗅探(与 run_claude_code 同 PATH 上下文)
    expect(rs).toContain('Command::new("sh")'); // sh -c 包装(管道/重定向可用)
    expect(rs).toContain('"-c"');
    expect(rs).toContain('from_secs(30)'); // 超时上限(病例 003:外部命令必须有上限)
    expect(rs).toContain('kill_on_drop(true)'); // 超时收尸不留孤儿
    expect(rs).toContain('clip_bytes'); // 输出截断防超大 IPC
  });
});
