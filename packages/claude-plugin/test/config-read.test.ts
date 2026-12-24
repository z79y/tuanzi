/**
 * 插件侧 config.json 只读加载(跟随 state-read 的单写者原则:插件永不写配置)
 * @author ZHANGYU1507
 * @date 2026-09-21
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DEFAULT_TUANZI_CONFIG } from '@tuanzi/core';
import { readPluginConfig } from '../src/config-read';

describe('readPluginConfig', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'tuanzi-cfg-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('config.json 不存在 → 默认配置(REQ-019:autoWake 缺省 true)', async () => {
    expect(await readPluginConfig(dir)).toEqual(DEFAULT_TUANZI_CONFIG);
    expect((await readPluginConfig(dir)).autoWake).toBe(true);
  });
  it('合法配置透传 repoPath / autoWake', async () => {
    await writeFile(
      join(dir, 'config.json'),
      JSON.stringify({ brain: 'independent', repoPath: '/x/tuanzi', autoWake: false }),
      'utf8',
    );
    const c = await readPluginConfig(dir);
    expect(c.repoPath).toBe('/x/tuanzi');
    expect(c.autoWake).toBe(false);
  });
  it('坏 JSON → 默认配置,绝不 throw(配置损坏不能挡住会话启动)', async () => {
    await writeFile(join(dir, 'config.json'), 'not json{', 'utf8');
    expect(await readPluginConfig(dir)).toEqual(DEFAULT_TUANZI_CONFIG);
  });
});
