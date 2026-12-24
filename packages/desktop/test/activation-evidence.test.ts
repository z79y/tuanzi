/**
 * REQ-013 桌面激活证据测试：固定 schema、当前个体新事件、跨重启事实与失败写保护。
 * @author Claude
 * @date 2026-11-18
 */
import { readFileSync } from 'node:fs';
import { BaseDirectory } from '@tauri-apps/plugin-fs';
import { describe, expect, it, vi } from 'vitest';
import {
  readActivationEvidence,
  reduceActivationEvidence,
  writeActivationEvidence,
  ActivationEvidenceWriter,
  type ActivationEvidence,
  type ActivationEvidenceStoragePorts,
} from '../src/activation-evidence';

const BORN_AT = 1794992400000;
const PATH = '.tuanzi/activation-evidence.json';

/** 构造可注入存储端口；不存在日报端口，从 API 上防止激活证据回填 daily-stats。 */
function storage(readResult: () => Promise<string>): ActivationEvidenceStoragePorts {
  return {
    readTextFile: vi.fn(readResult),
    writeTextFile: vi.fn(async () => {}),
    rename: vi.fn(async () => {}),
    mkdir: vi.fn(async () => {}),
  };
}

function blank(ownerBornAt = BORN_AT): ActivationEvidence {
  return { version: 1, ownerBornAt };
}

describe('activation-evidence.json 桌面单写者存储', () => {
  it('明确 ENOENT 才初始化当前 owner，字段固定且绝不从日报回填 activatedAt', async () => {
    const ports = storage(async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); });

    const loaded = await readActivationEvidence(BORN_AT, ports);

    expect(loaded).toEqual({ evidence: blank(), writeAllowed: true, initialize: true });
    await writeActivationEvidence(loaded.evidence, { writeAllowed: loaded.writeAllowed, ports });
    expect(ports.writeTextFile).toHaveBeenCalledWith(
      `${PATH}.tmp`, JSON.stringify(blank(), null, 2), { baseDir: BaseDirectory.Home },
    );
    expect(ports.rename).toHaveBeenCalledWith(`${PATH}.tmp`, PATH, {
      oldPathBaseDir: BaseDirectory.Home, newPathBaseDir: BaseDirectory.Home,
    });
  });

  it('合法证据跨重启原样保留，不从零重建，也不覆盖首次 activatedAt', async () => {
    const saved = { ...blank(), activatedAt: BORN_AT + 1000 };
    const ports = storage(async () => JSON.stringify(saved));

    const loaded = await readActivationEvidence(BORN_AT, ports);
    const later = reduceActivationEvidence(
      loaded.evidence, BORN_AT, { type: 'code_written', lines: 20 }, BORN_AT + 2000, true,
    );

    expect(loaded).toEqual({ evidence: saved, writeAllowed: true, initialize: false });
    expect(later).toBe(loaded.evidence);
  });

  it('损坏或 EIO 读取失败时给内存降级快照，但禁止初始化新账覆盖旧证据', async () => {
    for (const readResult of [
      async () => '{broken',
      async () => { throw Object.assign(new Error('io'), { code: 'EIO' }); },
    ]) {
      const ports = storage(readResult);
      const loaded = await readActivationEvidence(BORN_AT, ports);

      expect(loaded.evidence).toEqual(blank());
      expect(loaded.writeAllowed).toBe(false);
      expect(loaded.initialize).toBe(false);
      await expect(writeActivationEvidence(loaded.evidence, {
        writeAllowed: loaded.writeAllowed, ports,
      })).rejects.toThrow('read-only');
      expect(ports.writeTextFile).not.toHaveBeenCalled();
    }
  });

  it('后续重读可刷新写许可；只有前代合法 owner 才初始化新 owner', async () => {
    let reads = 0;
    const ports = storage(async () => {
      reads += 1;
      if (reads === 1) throw Object.assign(new Error('io'), { code: 'EIO' });
      return JSON.stringify({ ...blank(BORN_AT - 1000), activatedAt: BORN_AT - 500 });
    });

    const failed = await readActivationEvidence(BORN_AT, ports);
    const recovered = await readActivationEvidence(BORN_AT, ports);

    expect(failed).toEqual({ evidence: blank(), writeAllowed: false, initialize: false });
    expect(recovered).toEqual({ evidence: blank(), writeAllowed: true, initialize: true });
  });
});

describe('当前个体首次真实编码事件归并', () => {
  it('重放、零行代码、失败命令和普通互动都不算，新正行数代码记录源事件时间', () => {
    const initial = blank();

    expect(reduceActivationEvidence(
      initial, BORN_AT, { type: 'code_written', lines: 8 }, BORN_AT + 1, false,
    )).toBe(initial);
    expect(reduceActivationEvidence(
      initial, BORN_AT, { type: 'code_written', lines: 0 }, BORN_AT + 1, true,
    )).toBe(initial);
    expect(reduceActivationEvidence(
      initial, BORN_AT, { type: 'command_result', ok: false }, BORN_AT + 1, true,
    )).toBe(initial);
    expect(reduceActivationEvidence(
      initial, BORN_AT, { type: 'feed' }, BORN_AT + 1, true,
    )).toBe(initial);

    const activated = reduceActivationEvidence(
      initial, BORN_AT, { type: 'code_written', lines: 8 }, BORN_AT + 1, true,
    );
    expect(activated).toEqual({ ...blank(), activatedAt: BORN_AT + 1 });
  });

  it('成功 build_test 可激活；前代证据先失效，新个体出生前事件仍不得激活', () => {
    const old = { ...blank(), activatedAt: BORN_AT + 10 };
    const rebornAt = BORN_AT + 100_000;

    const reset = reduceActivationEvidence(old, rebornAt, { type: 'feed' }, rebornAt, true);
    expect(reset).toEqual(blank(rebornAt));
    const tooOld = reduceActivationEvidence(
      reset, rebornAt, { type: 'command_result', ok: true, kind: 'build_test' }, rebornAt - 1, true,
    );
    expect(tooOld).toBe(reset);
    const activated = reduceActivationEvidence(
      reset, rebornAt, { type: 'command_result', ok: true, kind: 'build_test' }, rebornAt, true,
    );
    expect(activated).toEqual({ ...blank(rebornAt), activatedAt: rebornAt });
  });

  it('首次 activatedAt 写盘 EIO 后保持 dirty，后续重试补写同一个首次时间', async () => {
    const write = vi.fn()
      .mockRejectedValueOnce(new Error('EIO'))
      .mockResolvedValueOnce(undefined);
    const writer = new ActivationEvidenceWriter(blank(), true, write);
    const activated = { ...blank(), activatedAt: BORN_AT + 123 };

    await writer.publish(activated);
    expect(writer.pending).toBe(true);
    expect(write).toHaveBeenCalledTimes(1);

    await writer.retry();
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls.map((call) => call[0])).toEqual([activated, activated]);
    expect(writer.pending).toBe(false);
  });

  it('读取失败期间只保留 dirty 不写信，刷新写许可后重试可恢复落盘', async () => {
    const write = vi.fn(async () => {});
    const writer = new ActivationEvidenceWriter(blank(), false, write);
    const activated = { ...blank(), activatedAt: BORN_AT + 456 };

    await writer.publish(activated);
    expect(writer.pending).toBe(true);
    expect(write).not.toHaveBeenCalled();

    writer.setWriteAllowed(true);
    await writer.retry();
    expect(write).toHaveBeenCalledWith(activated);
    expect(writer.pending).toBe(false);
  });

  it('主窗启动初始化与 applyAndReact 新事件接线使用桌面证据，不读取日报推断', () => {
    const source = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    const controller = readFileSync(new URL('../src/local-data-controller.ts', import.meta.url), 'utf8');

    expect(source).toContain('const activationLoad = await readActivationEvidence(state.bornAt);');
    expect(source).toContain('if (activationLoad.initialize) enqueueActivationEvidence();');
    expect(source).toContain('const newSourceEvent = !hasSeenMemoryEvent(memoryJournal, event, eventAt);');
    expect(source).toContain('const nextActivationEvidence = reduceActivationEvidence(');
    expect(source).toContain('activationEvidence, state.bornAt, event, eventAt, newSourceEvent,');
    expect(source).toContain('enqueueActivationEvidence();');
    expect(source).toContain('const activationEvidenceWriter = new ActivationEvidenceWriter(');
    expect(source.match(/activationEvidenceWriter\.pending \|\| !activationEvidenceWriteAllowed/g)?.length)
      .toBeGreaterThanOrEqual(2);
    const rehatchBody = controller.slice(controller.indexOf("if (outcome.state !== undefined) {"));
    expect(rehatchBody).toContain('await ports.refreshActivationEvidenceFromDisk();');
  });
});
