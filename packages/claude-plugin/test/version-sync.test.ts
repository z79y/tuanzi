/**
 * 版本号一致性锁:package.json(唯一来源)与 .claude-plugin/plugin.json 不许漂移;
 * mcp-server 运行时版本经打包内联自 package.json(bundle-smoke 的自包含不变量覆盖)
 * @author ZHANGYU1507
 * @date 2026-09-27
 */
import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

describe('版本号同步', () => {
  it('package.json 与 plugin.json 版本一致', async () => {
    const pkg = JSON.parse(await readFile(join(__dirname, '..', 'package.json'), 'utf8')) as { version: string };
    const plugin = JSON.parse(
      await readFile(join(__dirname, '..', '.claude-plugin', 'plugin.json'), 'utf8'),
    ) as { version: string };
    expect(plugin.version).toBe(pkg.version);
  });
});
