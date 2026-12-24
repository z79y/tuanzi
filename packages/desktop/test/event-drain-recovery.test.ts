/**
 * events.jsonl 崩溃恢复测试：孤儿 drain 与新生产者事件均不丢失、不重复消费。
 * @author Claude
 * @date 2026-11-18
 */
import { describe, expect, it, vi } from 'vitest';
import { PetEvent, serializeEventLine, ShortcutLine } from '@tuanzi/core';
import { BaseDirectory } from '@tauri-apps/plugin-fs';
import { drainEvents, drainShortcuts, type EventConsumerFsPorts } from '../src/event-consumer';

const EVENTS = '.tuanzi/events.jsonl';
const DRAIN = '.tuanzi/events.drain.jsonl';
const SHORTCUTS = '.tuanzi/shortcuts.jsonl';
const SHORTCUTS_DRAIN = '.tuanzi/shortcuts.drain.jsonl';
const T0 = 1794992400000;

interface MemoryFs {
  files: Record<string, string>;
  ports: EventConsumerFsPorts;
}

/** 构造带真实 rename 覆盖语义的内存 plugin-fs；测试可在恢复钩子中模拟生产者 append。 */
function memoryFs(initial: Record<string, string>, onRemoveDrain?: () => void): MemoryFs {
  const files = { ...initial };
  const missing = (): Error => Object.assign(new Error('missing'), { code: 'ENOENT' });
  const ports: EventConsumerFsPorts = {
    exists: vi.fn(async (path) => files[String(path)] !== undefined),
    readTextFile: vi.fn(async (path) => {
      const text = files[String(path)];
      if (text === undefined) throw missing();
      return text;
    }),
    rename: vi.fn(async (oldPath, newPath) => {
      const text = files[String(oldPath)];
      if (text === undefined) throw missing();
      files[String(newPath)] = text;
      delete files[String(oldPath)];
    }),
    remove: vi.fn(async (path) => {
      const key = String(path);
      if (files[key] === undefined) throw missing();
      delete files[key];
      if (key === DRAIN || key === SHORTCUTS_DRAIN) onRemoveDrain?.();
    }),
  };
  return { files, ports };
}

describe('events.drain.jsonl 崩溃恢复', () => {
  it('只有孤儿 drain 时恢复消费并清理，第二次排干不重复', async () => {
    const fs = memoryFs({
      [DRAIN]: `${serializeEventLine({ type: 'code_written', lines: 12 }, T0)}\n`,
    });
    const got: PetEvent[] = [];

    await expect(drainEvents((event) => got.push(event), fs.ports)).resolves.toBe(1);
    await expect(drainEvents((event) => got.push(event), fs.ports)).resolves.toBe(0);

    expect(got).toEqual([{ type: 'code_written', lines: 12 }]);
    expect(fs.files[DRAIN]).toBeUndefined();
    expect(fs.files[EVENTS]).toBeUndefined();
  });

  it('drain 与新 events 并存时按旧到新消费，恢复期间生产者 append 也不丢失', async () => {
    let appended = false;
    const fs = memoryFs({
      [DRAIN]: `${serializeEventLine({ type: 'code_written', lines: 10 }, T0)}\n`,
      [EVENTS]: `${serializeEventLine({ type: 'code_written', lines: 20 }, T0 + 60_000)}\n`,
    }, () => {
      if (appended) return;
      appended = true;
      // 孤儿已读完、尚未 rename 新 events 时，生产者仍在原路径追加；本轮必须一并排干。
      fs.files[EVENTS] += `${serializeEventLine({ type: 'code_written', lines: 30 }, T0 + 120_000)}\n`;
    });
    const got: PetEvent[] = [];

    await expect(drainEvents((event) => got.push(event), fs.ports)).resolves.toBe(3);

    expect(got).toEqual([
      { type: 'code_written', lines: 10 },
      { type: 'code_written', lines: 20 },
      { type: 'code_written', lines: 30 },
    ]);
    expect(fs.files[DRAIN]).toBeUndefined();
    expect(fs.files[EVENTS]).toBeUndefined();
  });

  it('drain 读取失败且生产者已重建 events 时，不用还原 rename 覆盖新文件', async () => {
    const oldLine = `${serializeEventLine({ type: 'code_written', lines: 10 }, T0)}\n`;
    const newLine = `${serializeEventLine({ type: 'code_written', lines: 20 }, T0 + 60_000)}\n`;
    const fs = memoryFs({ [EVENTS]: oldLine });
    const read = fs.ports.readTextFile;
    let failed = false;
    fs.ports.readTextFile = vi.fn(async (path, options) => {
      if (String(path) === DRAIN && !failed) {
        failed = true;
        fs.files[EVENTS] = newLine;
        throw Object.assign(new Error('io'), { code: 'EIO' });
      }
      return read(path, options);
    });
    const got: PetEvent[] = [];

    await expect(drainEvents((event) => got.push(event), fs.ports)).resolves.toBe(0);
    expect(fs.files[DRAIN]).toBe(oldLine);
    expect(fs.files[EVENTS]).toBe(newLine);

    await expect(drainEvents((event) => got.push(event), fs.ports)).resolves.toBe(2);
    expect(got).toEqual([
      { type: 'code_written', lines: 10 },
      { type: 'code_written', lines: 20 },
    ]);
  });

  it('没有孤儿时维持正常 rename-drain，成功后两个路径都不残留', async () => {
    const fs = memoryFs({
      [EVENTS]: `${serializeEventLine({ type: 'turn_end' }, T0)}\n`,
    });
    const got: PetEvent[] = [];

    await expect(drainEvents((event) => got.push(event), fs.ports)).resolves.toBe(1);

    expect(got).toEqual([{ type: 'turn_end' }]);
    expect(fs.ports.rename).toHaveBeenCalledWith(EVENTS, DRAIN, {
      oldPathBaseDir: BaseDirectory.Home,
      newPathBaseDir: BaseDirectory.Home,
    });
    expect(fs.files[DRAIN]).toBeUndefined();
    expect(fs.files[EVENTS]).toBeUndefined();
  });
});

/** 生成一条合法 F6 快捷指令，ts 用于区分 A 遗留与 B 并发指令。 */
function shortcutLine(ts: number): string {
  return `${JSON.stringify({ type: 'shortcut_request', ts, meta: { action: 'lock_screen' } })}\n`;
}

describe('shortcuts.drain.jsonl 崩溃恢复', () => {
  it('A：只有遗留 shortcuts.drain 时恢复消费，第二次排干不重复', async () => {
    const fs = memoryFs({ [SHORTCUTS_DRAIN]: shortcutLine(T0) });
    const got: ShortcutLine[] = [];

    await expect(drainShortcuts((line) => got.push(line), fs.ports)).resolves.toBe(1);
    await expect(drainShortcuts((line) => got.push(line), fs.ports)).resolves.toBe(0);

    expect(got.map((line) => line.ts)).toEqual([T0]);
    expect(fs.files[SHORTCUTS_DRAIN]).toBeUndefined();
    expect(fs.files[SHORTCUTS]).toBeUndefined();
  });

  it('B：drain 与新 shortcuts 并存且恢复期间继续 append，按旧到新全部消费', async () => {
    let appended = false;
    const fs = memoryFs({
      [SHORTCUTS_DRAIN]: shortcutLine(T0),
      [SHORTCUTS]: shortcutLine(T0 + 1),
    }, () => {
      if (appended) return;
      appended = true;
      fs.files[SHORTCUTS] += shortcutLine(T0 + 2);
    });
    const got: ShortcutLine[] = [];

    await expect(drainShortcuts((line) => got.push(line), fs.ports)).resolves.toBe(3);

    expect(got.map((line) => line.ts)).toEqual([T0, T0 + 1, T0 + 2]);
    expect(fs.files[SHORTCUTS_DRAIN]).toBeUndefined();
    expect(fs.files[SHORTCUTS]).toBeUndefined();
  });
});
