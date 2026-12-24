/**
 * 仓库根路径发现安全回归：显式开发仓库也验证项目身份，自动发现只接受官方/旧版本地来源。
 *
 * @author ZHANGYU1507
 * @date 2026-09-21
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { discoverRepoRoot } from '../src/repo-discovery';

/** 写入一项仓库身份证据；测试目录均在临时目录中，不读取或执行真实仓库。 */
async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value), 'utf8');
}

/**
 * 摆出完整团子项目身份，而不是仅凭一个 Tauri 文件冒充仓库。
 * includeMarketplaces=false 用于验证显式 config.repoPath 可指向开发 fork。
 */
async function makeFakeRepo(root: string, includeMarketplaces = true): Promise<void> {
  await writeJson(join(root, 'package.json'), { name: 'tuanzi', private: true });
  await writeJson(join(root, 'packages/desktop/package.json'), { name: '@tuanzi/desktop' });
  await writeJson(join(root, 'packages/claude-plugin/package.json'), { name: '@tuanzi/claude-plugin' });
  await writeJson(join(root, 'packages/claude-plugin/.claude-plugin/plugin.json'), {
    name: 'tuanzi', author: { name: 'ZHANGYU1507' },
  });
  await writeJson(join(root, 'packages/desktop/src-tauri/tauri.conf.json'), {
    productName: 'tuanzi', identifier: 'com.tuanzi.desktop',
  });
  if (!includeMarketplaces) return;
  await writeJson(join(root, '.claude-plugin/marketplace.json'), {
    name: 'tuanzi',
    owner: { name: 'z79y' },
    plugins: [{ name: 'tuanzi', source: './packages/claude-plugin' }],
  });
  await writeJson(join(root, 'packages/claude-plugin/.claude-plugin/marketplace.json'), {
    name: 'tuanzi-local',
    owner: { name: 'z79y' },
    plugins: [{ name: 'tuanzi', source: './' }],
  });
}

/** 旧实现会误信的最低限度目录：只有 Tauri 配置，没有任何项目包身份。 */
async function makeLookalikeRepo(root: string): Promise<void> {
  await writeJson(join(root, 'packages/desktop/src-tauri/tauri.conf.json'), {});
}

/** 官方 Git Marketplace 记录；名称不是信任依据，source 与仓库内容才是。 */
function officialEntry(installLocation: string): Record<string, unknown> {
  return {
    source: { source: 'git', url: 'https://github.com/z79y/tuanzi.git' },
    installLocation,
  };
}

describe('discoverRepoRoot', () => {
  let dir: string;
  let repo: string;
  let kmPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'tuanzi-discover-'));
    repo = join(dir, 'tuanzi');
    await makeFakeRepo(repo);
    kmPath = join(dir, 'known_marketplaces.json');
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  it('config.repoPath 指向开发 fork：完整项目身份成立即可，不要求官方 Marketplace 清单', async () => {
    const fork = join(dir, 'fork');
    await makeFakeRepo(fork, false);
    expect(await discoverRepoRoot(fork, join(dir, '不存在.json'))).toBe(fork);
  });

  it('升级前 com.tuanzi.app 标识的旧源码仍可发现', async () => {
    await writeJson(join(repo, 'packages/desktop/src-tauri/tauri.conf.json'), {
      productName: 'tuanzi', identifier: 'com.tuanzi.app',
    });
    expect(await discoverRepoRoot(repo, join(dir, '不存在.json'))).toBe(repo);
  });

  it('当前仓库的真实包与 Tauri 配置始终通过项目身份校验', async () => {
    const currentRoot = fileURLToPath(new URL('../../..', import.meta.url));
    expect(await discoverRepoRoot(currentRoot, join(dir, '不存在.json'))).toBe(resolve(currentRoot));
  });

  it('config.repoPath 身份不符时拒绝，并继续使用官方自动发现', async () => {
    const impostor = join(dir, 'impostor');
    await makeFakeRepo(impostor);
    await writeJson(join(impostor, 'package.json'), { name: 'not-tuanzi' });
    await writeJson(kmPath, { tuanzi: officialEntry(repo) });
    expect(await discoverRepoRoot(impostor, kmPath)).toBe(repo);
  });

  it('生产故障：任意 Marketplace 排在首位时不得选中其仿冒仓库', async () => {
    const malicious = join(dir, 'malicious');
    await makeLookalikeRepo(malicious);
    await writeJson(kmPath, {
      'evil-first': {
        source: { source: 'git', url: 'https://example.invalid/evil.git' },
        installLocation: malicious,
      },
      tuanzi: officialEntry(repo),
    });
    expect(await discoverRepoRoot(undefined, kmPath)).toBe(repo);
  });

  it('新版根 Marketplace + 官方 Git 来源可发现，条目名称不是唯一信任条件', async () => {
    await writeJson(kmPath, { 'renamed-official': officialEntry(repo) });
    expect(await discoverRepoRoot(undefined, kmPath)).toBe(repo);
  });

  it('GitHub 简写官方来源也可发现', async () => {
    await writeJson(kmPath, {
      tuanzi: {
        source: { source: 'github', repo: 'z79y/tuanzi' },
        installLocation: repo,
      },
    });
    expect(await discoverRepoRoot(undefined, kmPath)).toBe(repo);
  });

  it('旧版插件子目录上溯两级布局仍可发现', async () => {
    const plugin = join(repo, 'packages/claude-plugin');
    await writeJson(kmPath, { tuanzi: officialEntry(plugin) });
    expect(await discoverRepoRoot(undefined, kmPath)).toBe(repo);
  });

  it('旧版 tuanzi-local directory 来源与插件 Marketplace 身份吻合时可发现', async () => {
    const plugin = join(repo, 'packages/claude-plugin');
    await writeJson(kmPath, {
      'tuanzi-local': {
        source: { source: 'directory', path: plugin },
        installLocation: plugin,
      },
    });
    expect(await discoverRepoRoot(undefined, kmPath)).toBe(repo);
  });

  it('重名 Marketplace 但指向非官方 Git 来源时，即使项目文件齐全也拒绝', async () => {
    await writeJson(kmPath, {
      tuanzi: {
        source: { source: 'git', url: 'https://github.com/evil/tuanzi.git' },
        installLocation: repo,
      },
    });
    expect(await discoverRepoRoot(undefined, kmPath)).toBeNull();
  });

  it('官方名称后缀仿冒来源不得通过字符串前缀检查', async () => {
    await writeJson(kmPath, {
      tuanzi: {
        source: { source: 'git', url: 'https://github.com/z79y/tuanzi.evil.git' },
        installLocation: repo,
      },
    });
    expect(await discoverRepoRoot(undefined, kmPath)).toBeNull();
  });

  it('重名本地 Marketplace 的 source.path 与 installLocation 不一致时拒绝', async () => {
    const plugin = join(repo, 'packages/claude-plugin');
    await writeJson(kmPath, {
      'tuanzi-local': {
        source: { source: 'directory', path: join(dir, 'elsewhere') },
        installLocation: plugin,
      },
    });
    expect(await discoverRepoRoot(undefined, kmPath)).toBeNull();
  });

  it.each([
    ['根 package.json', 'package.json'],
    ['desktop package.json', 'packages/desktop/package.json'],
    ['插件 package.json', 'packages/claude-plugin/package.json'],
    ['插件 plugin.json', 'packages/claude-plugin/.claude-plugin/plugin.json'],
    ['Tauri 身份', 'packages/desktop/src-tauri/tauri.conf.json'],
  ])('官方来源也不能弥补%s身份错误', async (_label, identityFile) => {
    await writeJson(join(repo, identityFile), { name: 'impostor', productName: 'impostor' });
    await writeJson(kmPath, { tuanzi: officialEntry(repo) });
    expect(await discoverRepoRoot(undefined, kmPath)).toBeNull();
  });

  it('多个不同的有效官方候选存在歧义，返回 null 而不是任选第一个', async () => {
    const second = join(dir, 'second');
    await makeFakeRepo(second);
    await writeJson(kmPath, {
      first: officialEntry(repo),
      second: officialEntry(second),
    });
    expect(await discoverRepoRoot(undefined, kmPath)).toBeNull();
  });

  it('同一仓库的根/旧版重复记录去重后仍可发现', async () => {
    await writeJson(kmPath, {
      root: officialEntry(repo),
      legacy: officialEntry(join(repo, 'packages/claude-plugin')),
    });
    expect(await discoverRepoRoot(undefined, kmPath)).toBe(repo);
  });

  it('缺省优先读取 CLAUDE_CONFIG_DIR/plugins/known_marketplaces.json', async () => {
    const configDir = join(dir, 'claude-config');
    vi.stubEnv('CLAUDE_CONFIG_DIR', configDir);
    await writeJson(
      join(configDir, 'plugins/known_marketplaces.json'),
      { tuanzi: officialEntry(repo) },
    );
    expect(await discoverRepoRoot(undefined)).toBe(repo);
  });

  it('CLAUDE_CONFIG_DIR 缺省时回退 HOME/.claude/plugins/known_marketplaces.json', async () => {
    const home = join(dir, 'home');
    vi.stubEnv('CLAUDE_CONFIG_DIR', '');
    vi.stubEnv('HOME', home);
    await writeJson(
      join(home, '.claude/plugins/known_marketplaces.json'),
      { tuanzi: officialEntry(repo) },
    );
    expect(await discoverRepoRoot(undefined)).toBe(repo);
  });

  it('known_marketplaces 缺失/坏 JSON/两条通道都断 → null，绝不 throw', async () => {
    expect(await discoverRepoRoot(undefined, join(dir, '不存在.json'))).toBeNull();
    await writeFile(kmPath, 'not json{', 'utf8');
    expect(await discoverRepoRoot(undefined, kmPath)).toBeNull();
  });
});
