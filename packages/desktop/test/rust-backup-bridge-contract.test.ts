/**
 * REQ-011 桌面原生桥契约：命令注册、依赖与最小窗口权限必须在 TS 接入前保持稳定。
 *
 * @author Claude
 * @date 2026-11-17
 */
import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const DESKTOP_DIR = join(__dirname, '..');
const NATIVE_DIR = join(DESKTOP_DIR, 'src-tauri');

/** 读取原生桥文件，避免测试依赖当前 shell 的工作目录。 */
async function nativeFile(path: string): Promise<string> {
  return readFile(join(NATIVE_DIR, path), 'utf8');
}

/** 提取并规范化 invoke_handler，格式调整不应掩盖命令增删。 */
async function invokeCommands(): Promise<string[]> {
  const main = await nativeFile('src/main.rs');
  const match = main.match(/invoke_handler\(\s*tauri::generate_handler!\[([\s\S]*?)\]\s*\)/);
  expect(match, 'main.rs 必须注册唯一的 Tauri invoke handler').not.toBeNull();
  return match?.[1]?.split(',').map((command) => command.trim()).filter(Boolean) ?? [];
}

describe('REQ-011 原生桥命令与依赖', () => {
  it('保留全部既有命令并精确注册 GitHub 与本地存档命令', async () => {
    await expect(invokeCommands()).resolves.toEqual([
      'read_env',
      'run_claude_code',
      'run_shortcut',
      'run_shell',
      'detect_clis',
      'list_installed_apps',
      'github_request',
      'github_oauth_client_id',
      'github_store_token',
      'github_has_token',
      'github_delete_token',
      'github_open_device_page',
      'read_backup_file',
      'write_backup_file',
    ]);
  });

  it('接入受限网络、钥匙串、浏览器与原生对话框依赖', async () => {
    const [cargo, main, npm] = await Promise.all([
      nativeFile('Cargo.toml'),
      nativeFile('src/main.rs'),
      readFile(join(DESKTOP_DIR, 'package.json'), 'utf8'),
    ]);
    for (const dependency of ['reqwest', 'keyring', 'open', 'tauri-plugin-dialog']) {
      expect(cargo).toMatch(new RegExp(`^${dependency}\\s*=`, 'm'));
    }
    expect(main).toContain('.plugin(tauri_plugin_dialog::init())');
    expect(JSON.parse(npm).dependencies['@tauri-apps/plugin-dialog']).toBe('^2.8.4');
  });

  it('只给设置窗打开/保存对话框权限，不扩大 fs scope', async () => {
    const capability = JSON.parse(await nativeFile('capabilities/backup.json')) as {
      windows: string[];
      permissions: string[];
    };
    expect(capability.windows).toEqual(['settings']);
    expect(capability.permissions).toEqual(['dialog:allow-open', 'dialog:allow-save']);

    const defaults = await nativeFile('capabilities/default.json');
    expect(defaults).not.toContain('dialog:');
    expect(defaults).toContain('$HOME/.tuanzi/**');
  });
});
