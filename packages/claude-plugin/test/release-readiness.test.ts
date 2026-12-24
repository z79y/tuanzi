/**
 * REQ-012 公开发布契约：根 Marketplace、带空格拉起的 hooks、图标与随包 dist 缺一不可。
 *
 * @author Claude
 * @date 2026-11-17
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPO = join(__dirname, '../../..');
const PLUGIN = join(REPO, 'packages/claude-plugin');

/** 读取仓库内发布文件。 */
function releaseFile(path: string): string {
  return readFileSync(join(REPO, path), 'utf8');
}

describe('REQ-012 公开发布材料', () => {
  it('根 Marketplace 指向完整仓库内的插件并带描述', () => {
    const marketplace = JSON.parse(releaseFile('.claude-plugin/marketplace.json')) as {
      name: string; description: string; plugins: Array<{ name: string; source: string }>;
    };
    expect(marketplace.name).toBe('tuanzi');
    expect(marketplace.description.length).toBeGreaterThan(0);
    expect(marketplace.plugins).toContainEqual(expect.objectContaining({
      name: 'tuanzi', source: './packages/claude-plugin',
    }));
  });

  it('hooks 全部引用带双引号的插件路径，避免安装目录含空格时拆词', () => {
    const hooks = JSON.parse(releaseFile('packages/claude-plugin/hooks/hooks.json')) as {
      hooks: Record<string, Array<{ hooks: Array<{ command: string }> }>>;
    };
    const commands = Object.values(hooks.hooks).flatMap((entries) => entries.flatMap((entry) => entry.hooks));
    expect(commands.length).toBeGreaterThan(0);
    for (const entry of commands) expect(entry.command).toMatch(/^node "\$\{CLAUDE_PLUGIN_ROOT\}\/dist\/.+\.mjs"$/);
  });

  it('失败工具必须注册 PostToolUseFailure，否则失败测试完全不会进入事件总线', () => {
    const hooks = JSON.parse(releaseFile('packages/claude-plugin/hooks/hooks.json')) as {
      hooks: Record<string, Array<{ matcher: string; hooks: Array<{ command: string }> }>>;
    };
    expect(hooks.hooks.PostToolUseFailure).toContainEqual(expect.objectContaining({
      matcher: 'Bash',
      hooks: [expect.objectContaining({ command: 'node "${CLAUDE_PLUGIN_ROOT}/dist/post-tool-use.mjs"' })],
    }));
  });

  it('插件图标为 512×512 PNG，bootstrap 与其余运行产物允许随 git 分发', () => {
    const icon = readFileSync(join(PLUGIN, '.claude-plugin/icon.png'));
    expect(icon.toString('hex', 0, 8)).toBe('89504e470d0a1a0a');
    expect(icon.readUInt32BE(16)).toBe(512);
    expect(icon.readUInt32BE(20)).toBe(512);
    const ignore = releaseFile('.gitignore');
    expect(ignore).toContain('!packages/claude-plugin/dist/');
    expect(ignore).toContain('!packages/claude-plugin/dist/*.mjs');
    expect(releaseFile('packages/claude-plugin/package.json')).toContain('src/bootstrap.ts');
  });
});
