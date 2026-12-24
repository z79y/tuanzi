/**
 * 环境自检与依赖安装指纹：本地探测、失败安装识别及升级失效。
 * @author ZHANGYU1507
 * @date 2026-09-27
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  checkEnvironment, dependenciesInstalled, recordSuccessfulInstall,
} from '../src/preflight';

/** 假 fs:paths 集合里的路径才算存在。 */
const fakeExists = (paths: string[]) => (p: string) => paths.includes(p);

const ROOT = '/repo';
const PLUGIN = '/repo/packages/claude-plugin';
const DESKTOP = '/repo/packages/desktop';

describe('checkEnvironment', () => {
  it('desktop 源码与 cargo 可用但无成功安装 stamp 时仍要求修复安装', () => {
    const r = checkEnvironment({
      exists: fakeExists([
        `${DESKTOP}/package.json`, `${ROOT}/node_modules/.bin/vite`, `${ROOT}/node_modules/.bin/tauri`, '/usr/bin/cargo',
      ]),
      pathEnv: '/usr/bin',
      home: '/home/x',
      pluginRoot: PLUGIN,
    });
    expect(r).toEqual({ desktopDir: DESKTOP, cargo: true, depsInstalled: false });
  });

  it('cargo 不在 PATH 但在 ~/.cargo/bin 也算可用(rustup 默认装法)', () => {
    const r = checkEnvironment({
      exists: fakeExists([`${DESKTOP}/package.json`, `${ROOT}/node_modules`, '/home/x/.cargo/bin/cargo']),
      pathEnv: '/usr/bin',
      home: '/home/x',
      pluginRoot: PLUGIN,
    });
    expect(r.cargo).toBe(true);
  });

  it('cargo 两处都没有 → false', () => {
    const r = checkEnvironment({
      exists: fakeExists([`${DESKTOP}/package.json`, `${ROOT}/node_modules`]),
      pathEnv: '/usr/bin',
      home: '/home/x',
      pluginRoot: PLUGIN,
    });
    expect(r.cargo).toBe(false);
  });

  it('桌面兄弟目录不存在(独立分发)→ desktopDir null', () => {
    const r = checkEnvironment({
      exists: fakeExists(['/usr/bin/cargo']),
      pathEnv: '/usr/bin',
      home: '/home/x',
      pluginRoot: PLUGIN,
    });
    expect(r.desktopDir).toBeNull();
    expect(r.depsInstalled).toBe(false);
  });

  it('桌面在但依赖未装 → depsInstalled false', () => {
    const r = checkEnvironment({
      exists: fakeExists([`${DESKTOP}/package.json`, '/usr/bin/cargo']),
      pathEnv: '/usr/bin',
      home: '/home/x',
      pluginRoot: PLUGIN,
    });
    expect(r.desktopDir).toBe(DESKTOP);
    expect(r.depsInstalled).toBe(false);
  });

  it('只有空 node_modules 或安装半途退出时仍判未就绪，允许下次自动修复', () => {
    const r = checkEnvironment({
      exists: fakeExists([`${DESKTOP}/package.json`, `${ROOT}/node_modules`, '/usr/bin/cargo']),
      pathEnv: '/usr/bin', home: '/home/x', pluginRoot: PLUGIN,
    });
    expect(r.depsInstalled).toBe(false);
  });

  it('PATH 为空串不崩,cargo 仅看 ~/.cargo/bin', () => {
    const r = checkEnvironment({
      exists: fakeExists([`${DESKTOP}/package.json`, `${ROOT}/node_modules`]),
      pathEnv: '',
      home: '/home/x',
      pluginRoot: PLUGIN,
    });
    expect(r.cargo).toBe(false);
  });
});

describe('依赖安装指纹', () => {
  let dir: string;
  let repo: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'tuanzi-preflight-'));
    repo = join(dir, 'repo');
    await mkdir(join(repo, 'packages/desktop'), { recursive: true });
    await mkdir(join(repo, 'packages/core'), { recursive: true });
    await writeFile(join(repo, 'package.json'), JSON.stringify({
      private: true,
      workspaces: ['packages/*'],
    }));
    await writeFile(join(repo, 'package-lock.json'), JSON.stringify({
      lockfileVersion: 3,
      packages: {
        '': { name: 'tuanzi' },
        'packages/core': { version: '1.0.0' },
        'packages/desktop': { version: '1.0.0' },
      },
    }));
    await writeFile(join(repo, 'packages/core/package.json'), JSON.stringify({ name: '@tuanzi/core', version: '1.0.0' }));
    await writeFile(join(repo, 'packages/desktop/package.json'), JSON.stringify({ name: '@tuanzi/desktop', version: '1.0.0' }));
    await mkdir(join(repo, 'node_modules/.bin'), { recursive: true });
    await writeFile(join(repo, 'node_modules/.bin/vite'), '');
    await writeFile(join(repo, 'node_modules/.bin/tauri'), '');
  });

  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it('bin、成功 stamp 与当前指纹一致时才判就绪，stamp 记录最近成功时间', async () => {
    expect(dependenciesInstalled(existsSync, repo)).toBe(false);
    await recordSuccessfulInstall(repo, 1_234);
    expect(dependenciesInstalled(existsSync, repo)).toBe(true);
    const stamp = JSON.parse(await readFile(join(repo, 'node_modules/.tuanzi-install.json'), 'utf8')) as {
      installedAt: number;
      nodeMajor: string;
    };
    expect(stamp.installedAt).toBe(1_234);
    expect(stamp.nodeMajor).toBe(process.versions.node.split('.')[0]);

    const report = checkEnvironment({
      repoRoot: repo,
      exists: (path) => path === '/usr/bin/cargo' || existsSync(path),
      pathEnv: '/usr/bin',
      home: join(dir, 'home'),
    });
    expect(report.depsInstalled).toBe(true);
  });

  it('lockfile 变化使旧 stamp 失效', async () => {
    await recordSuccessfulInstall(repo);
    await writeFile(join(repo, 'package-lock.json'), JSON.stringify({
      lockfileVersion: 3,
      packages: { '': { name: 'tuanzi', dependencies: { changed: '2.0.0' } } },
    }));
    expect(dependenciesInstalled(existsSync, repo)).toBe(false);
  });

  it('workspace manifest 变化使旧 stamp 失效', async () => {
    await recordSuccessfulInstall(repo);
    await writeFile(join(repo, 'packages/desktop/package.json'), JSON.stringify({
      name: '@tuanzi/desktop', version: '1.0.0', dependencies: { three: 'new-version' },
    }));
    expect(dependenciesInstalled(existsSync, repo)).toBe(false);
  });

  it('Node major 升级使旧 stamp 失效', async () => {
    await recordSuccessfulInstall(repo);
    const current = Number(process.versions.node.split('.')[0]);
    expect(dependenciesInstalled(existsSync, repo, { nodeMajor: String(current + 1) })).toBe(false);
    expect(dependenciesInstalled(existsSync, repo, { nodeMajor: String(current) })).toBe(true);
  });
});
