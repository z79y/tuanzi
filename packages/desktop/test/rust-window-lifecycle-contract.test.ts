/**
 * 主窗生命周期 ↔ Rust 退出契约:主窗是团子本体,关闭或销毁都必须结束整个应用。
 * 隐藏子窗仍存活时不得留下「PID 活着但团子消失」的孤儿进程;正常 Exit 仍统一清理心跳。
 * @author ZHANGYU1507
 * @date 2026-11-16
 */
import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** 读取压缩空白后的 Rust run 回调,避免格式调整造成无意义红灯。 */
async function readRunHandler(): Promise<string> {
  const rs = await readFile(join(__dirname, '..', 'src-tauri', 'src', 'main.rs'), 'utf8');
  const start = rs.indexOf('.run(|app, event|');
  expect(start, 'main.rs 应使用带 app 句柄的 RunEvent 回调').toBeGreaterThanOrEqual(0);
  return rs.slice(start).replace(/\s+/g, ' ');
}

describe('主窗生命周期 ↔ 应用退出契约', () => {
  it('主窗 CloseRequested 先阻止默认关闭再请求应用退出', async () => {
    const run = await readRunHandler();
    expect(run).toContain(
      'tauri::RunEvent::WindowEvent { label, event: tauri::WindowEvent::CloseRequested { api, .. }, .. } if label == "main" => {',
    );
    const preventAt = run.indexOf('api.prevent_close();');
    const exitAt = run.indexOf('app.exit(0);', preventAt);
    expect(preventAt, '主窗关闭前必须 prevent_close,避免重复进入销毁分支').toBeGreaterThanOrEqual(0);
    expect(exitAt, 'prevent_close 后必须请求整个应用退出').toBeGreaterThan(preventAt);
  });

  it('主窗 Destroyed 兜底退出,其他事件与子窗不触发强制退出', async () => {
    const run = await readRunHandler();
    expect(run).toContain(
      'tauri::RunEvent::WindowEvent { label, event: tauri::WindowEvent::Destroyed, .. } if label == "main" => {',
    );
    expect(run).toContain('_ => {}');
  });

  it('正常 Exit 保留 desktop.json 心跳清理', async () => {
    const run = await readRunHandler();
    expect(run).toContain('tauri::RunEvent::Exit => { remove_heartbeat(&tuanzi_dir()); }');
  });
});
