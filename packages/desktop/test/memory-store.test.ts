/**
 * REQ-014 桌面共同回忆存储测试：单写者原子写、损坏副本保留与启动降级。
 * @author Claude
 * @date 2026-11-18
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryJournal, serializeMemoryJournal } from '@tuanzi/core';

const fs = vi.hoisted(() => ({
  readTextFile: vi.fn(), writeTextFile: vi.fn(async () => {}), rename: vi.fn(async () => {}),
  mkdir: vi.fn(async () => {}),
}));

vi.mock('@tauri-apps/plugin-fs', () => ({ ...fs, BaseDirectory: { Home: 0 } }));

import { readMemoryJournal, writeMemoryJournal } from '../src/memory-store';

const T0 = new Date(2026, 10, 18, 12, 0, 0).getTime();

describe('REQ-014 memories.json 桌面单写者存储', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    Object.assign(new Error('missing'), { code: 'ENOENT' }),
    'No such file or directory (os error 2)',
  ])('明确文件不存在时只按 bornAt 初始化真实孵化回忆：%s', async (missingError) => {
    fs.readTextFile.mockRejectedValueOnce(missingError);

    const result = await readMemoryJournal(T0 - 40 * 86400000, T0);

    expect(result.corrupted).toBe(false);
    expect(result.writeAllowed).toBe(true);
    expect(result.journal.memories).toHaveLength(1);
    expect(result.journal.memories[0]?.kind).toBe('hatch');
    expect(fs.rename).not.toHaveBeenCalled();
  });

  it('损坏文件保留带时间戳副本，返回可写空新账和明确状态，不触碰 state.json', async () => {
    fs.readTextFile.mockResolvedValueOnce('{broken');

    const result = await readMemoryJournal(T0 - 1000, T0);

    expect(result.corrupted).toBe(true);
    expect(result.writeAllowed).toBe(true);
    expect(result.journal.memories.map((m) => m.kind)).toEqual(['hatch']);
    expect(fs.rename).toHaveBeenCalledWith(
      '.tuanzi/memories.json', `.tuanzi/memories.broken.${T0}.json`,
      { oldPathBaseDir: 0, newPathBaseDir: 0 },
    );
    expect(fs.rename).not.toHaveBeenCalledWith(
      '.tuanzi/state.json', expect.any(String), expect.anything(),
    );
  });

  it('合法 journal 完整读回；当前个体缺少孵化回忆时仅按 bornAt 补该条', async () => {
    const saved = createMemoryJournal(T0 - 1000, T0);
    fs.readTextFile.mockResolvedValueOnce(serializeMemoryJournal(saved));

    const same = await readMemoryJournal(T0 - 1000, T0 + 1);
    expect(same.journal).toEqual(saved);
    expect(same.corrupted).toBe(false);
    expect(same.writeAllowed).toBe(true);

    fs.readTextFile.mockResolvedValueOnce(serializeMemoryJournal(saved));
    const reborn = await readMemoryJournal(T0 + 5000, T0 + 1);
    expect(reborn.journal.memories.map((m) => m.kind)).toEqual(['hatch', 'hatch']);
    expect(reborn.journal.memories[1]?.occurredAt).toBe(T0 + 5000);
  });

  it('部分失败重载可关闭孵化修复，不在内存里补出磁盘没有的条目', async () => {
    const saved = createMemoryJournal(T0 - 1000, T0);
    fs.readTextFile.mockResolvedValueOnce(serializeMemoryJournal(saved));

    const result = await readMemoryJournal(T0 + 5000, T0 + 6000, false);

    expect(result.journal).toEqual(saved);
    expect(fs.writeTextFile).not.toHaveBeenCalled();
  });

  it('权限或 I/O 读取失败不得冒充 ENOENT，启动末尾的新空账必须被写保护', async () => {
    fs.readTextFile.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }));

    const result = await readMemoryJournal(T0 - 1000, T0);

    expect(result.corrupted).toBe(false);
    expect(result.writeAllowed).toBe(false);
    expect(fs.rename).not.toHaveBeenCalled();
    await expect(writeMemoryJournal(result.journal, { writeAllowed: result.writeAllowed }))
      .rejects.toThrow('read-only');
    expect(fs.writeTextFile).not.toHaveBeenCalled();
  });

  it('plugin-fs 字符串权限错误也不能被模糊识别成文件不存在', async () => {
    fs.readTextFile.mockRejectedValueOnce('Permission denied (os error 13)');

    const result = await readMemoryJournal(T0 - 1000, T0);

    expect(result.writeAllowed).toBe(false);
    expect(result.corrupted).toBe(false);
  });

  it('损坏隔离 rename 失败时保留原文件并禁止新空账覆盖', async () => {
    fs.readTextFile.mockResolvedValueOnce('{broken');
    fs.rename.mockRejectedValueOnce(new Error('read-only filesystem'));

    const result = await readMemoryJournal(T0 - 1000, T0);

    expect(result.corrupted).toBe(true);
    expect(result.writeAllowed).toBe(false);
    await expect(writeMemoryJournal(result.journal, { writeAllowed: result.writeAllowed }))
      .rejects.toThrow('read-only');
    expect(fs.writeTextFile).not.toHaveBeenCalled();
    expect(fs.rename).toHaveBeenCalledTimes(1);
  });

  it('可注入存储端口返回读取失败时同样降级为只读，不挡调用方获得内存快照', async () => {
    const ports = {
      readTextFile: vi.fn().mockRejectedValue(Object.assign(new Error('io'), { code: 'EIO' })),
      writeTextFile: vi.fn(async () => {}),
      rename: vi.fn(async () => {}),
      mkdir: vi.fn(async () => {}),
    };

    const result = await readMemoryJournal(T0, T0, true, ports);

    expect(result.journal.memories[0]?.kind).toBe('hatch');
    expect(result.writeAllowed).toBe(false);
    expect(ports.rename).not.toHaveBeenCalled();
  });

  it('写入使用固定 tmp + rename 原子替换，内容先过 core 严格校验', async () => {
    const journal = createMemoryJournal(T0, T0);

    await writeMemoryJournal(journal);

    expect(fs.mkdir).toHaveBeenCalledWith('.tuanzi', { baseDir: 0, recursive: true });
    expect(fs.writeTextFile).toHaveBeenCalledWith(
      '.tuanzi/memories.json.tmp', serializeMemoryJournal(journal), { baseDir: 0 },
    );
    expect(fs.rename).toHaveBeenCalledWith(
      '.tuanzi/memories.json.tmp', '.tuanzi/memories.json',
      { oldPathBaseDir: 0, newPathBaseDir: 0 },
    );
  });
});
