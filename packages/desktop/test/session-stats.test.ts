/**
 * 桌面端活跃会话取数测试:目录不存在是确定的 0,真实 I/O 异常必须保持未知。
 * 自动退出依赖这一区分,避免「从未开过会话」永不退出或「读取失败」被误杀。
 * @author ZHANGYU1507
 * @date 2026-11-16
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  exists: vi.fn(),
  readDir: vi.fn(),
  readTextFile: vi.fn(),
}));

vi.mock('@tauri-apps/plugin-fs', () => ({
  BaseDirectory: { Home: 'Home' },
  exists: mocks.exists,
  readDir: mocks.readDir,
  readTextFile: mocks.readTextFile,
}));

import { readActiveSessionCount } from '../src/session-stats';

describe('readActiveSessionCount 自动退出取数语义', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sessions 目录不存在 → 确定的 0,不再尝试 readDir', async () => {
    mocks.exists.mockResolvedValue(false);
    await expect(readActiveSessionCount(1_000)).resolves.toBe(0);
    expect(mocks.readDir).not.toHaveBeenCalled();
  });

  it('exists 检查失败 → null,不把未知伪装成 0', async () => {
    mocks.exists.mockRejectedValue(new Error('EPERM'));
    await expect(readActiveSessionCount(1_000)).resolves.toBeNull();
    expect(mocks.readDir).not.toHaveBeenCalled();
  });

  it('目录存在但 readDir 失败 → null', async () => {
    mocks.exists.mockResolvedValue(true);
    mocks.readDir.mockRejectedValue(new Error('EIO'));
    await expect(readActiveSessionCount(1_000)).resolves.toBeNull();
  });

  it('目录存在时沿用 lastActiveAt 优先和 30 分钟活跃窗口', async () => {
    const now = 1_800_001;
    mocks.exists.mockResolvedValue(true);
    mocks.readDir.mockResolvedValue([
      { name: 'active.json', isFile: true },
      { name: 'stale.json', isFile: true },
      { name: 'note.txt', isFile: true },
    ]);
    mocks.readTextFile.mockImplementation(async (path: string) => JSON.stringify(
      path.includes('active')
        ? { startedAt: 0, lastActiveAt: now }
        : { startedAt: 0 },
    ));
    await expect(readActiveSessionCount(now)).resolves.toBe(1);
  });
});
