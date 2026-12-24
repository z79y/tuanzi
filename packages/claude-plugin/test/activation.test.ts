/**
 * REQ-013 首次激活观察：一次性引导、真实编码事件消费证据与桌面离线区分。
 *
 * @author Claude
 * @date 2026-11-18
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { utcDay } from '@tuanzi/core';
import { observeActivation } from '../src/activation';

const NOW = Date.UTC(2026, 10, 18, 12, 0, 0);
const DEAD_PID = 99_999_999;
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tuanzi-activation-'));
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

/** 写入桌面心跳；当前进程模拟在线，超范围 PID 模拟离线。 */
async function writeDesktop(pid = process.pid, startedAt = NOW - 1_000): Promise<void> {
  await writeFile(join(dir, 'desktop.json'), JSON.stringify({ pid, startedAt }), 'utf8');
}

/** 写入桌面端今日统计，模拟 rename-drain 后已经完成的真实记账。 */
async function writeStats(codeLines: number, buildTestOk: number, now = NOW): Promise<void> {
  await writeFile(join(dir, 'daily-stats.json'), JSON.stringify({
    day: utcDay(now), codeLines, buildTestOk, commandFail: 0, sessions: 0,
  }), 'utf8');
}

/** 追加一条协议事件，模拟插件传感器已写、桌面尚未排干的队列。 */
async function appendEvent(value: Record<string, unknown>): Promise<void> {
  await appendFile(join(dir, 'events.jsonl'), `${JSON.stringify(value)}\n`, 'utf8');
}

describe('REQ-013 首次激活观察', () => {
  it('首次 ready 只发一次三条引导；重复唤醒、喂食与普通命令不激活', async () => {
    await writeDesktop();
    const first = await observeActivation({ tuanziDir: dir, now: NOW, showGuide: true });
    expect(first).toMatchObject({ ready: true, activated: false, eventPending: false, guide: true });

    const second = await observeActivation({ tuanziDir: dir, now: NOW + 1, showGuide: true });
    expect(second.guide).toBe(false);
    await appendEvent({ type: 'feed', ts: NOW + 2, meta: { source: 'mcp' } });
    await appendEvent({ type: 'command_result', ts: NOW + 3, meta: { ok: true } });
    const third = await observeActivation({ tuanziDir: dir, now: NOW + 4, showGuide: true });
    expect(third).toMatchObject({ ready: true, activated: false, eventPending: false, guide: false });
  });

  it('有效编码事件先入队为待反馈，桌面记账后才 activated 且跨统计重置保持', async () => {
    await writeDesktop();
    await observeActivation({ tuanziDir: dir, now: NOW, showGuide: true });
    await appendEvent({ type: 'code_written', ts: NOW + 1, meta: { lines: 8 } });

    const pending = await observeActivation({ tuanziDir: dir, now: NOW + 2, showGuide: true });
    expect(pending).toMatchObject({ ready: true, activated: false, eventPending: true });

    // 桌面排干后 events.jsonl 消失，daily-stats.json 出现新增编码行数。
    await rm(join(dir, 'events.jsonl'));
    await writeStats(8, 0);
    const activated = await observeActivation({ tuanziDir: dir, now: NOW + 3, showGuide: true });
    expect(activated).toMatchObject({ ready: true, activated: true, eventPending: false, guide: false });

    await writeStats(0, 0);
    const later = await observeActivation({ tuanziDir: dir, now: NOW + 4, showGuide: true });
    expect(later.activated).toBe(true);
    const record = JSON.parse(await readFile(join(dir, 'activation.json'), 'utf8')) as { activatedAt?: number };
    expect(record.activatedAt).toBe(NOW + 3);
  });

  it('成功构建测试可激活，普通状态查询与失败命令不算', async () => {
    await writeDesktop();
    await observeActivation({ tuanziDir: dir, now: NOW, showGuide: true });
    await appendEvent({ type: 'command_result', ts: NOW + 1, meta: { ok: false } });
    expect((await observeActivation({ tuanziDir: dir, now: NOW + 2 })).activated).toBe(false);

    await writeStats(0, 1);
    expect((await observeActivation({ tuanziDir: dir, now: NOW + 3 })).activated).toBe(true);
  });

  it('桌面离线但编码事件已入队时，明确保留待消费事实而不误报激活', async () => {
    await writeDesktop();
    await observeActivation({ tuanziDir: dir, now: NOW, showGuide: true });
    await writeDesktop(DEAD_PID);
    await appendEvent({ type: 'command_result', ts: NOW + 1, meta: { ok: true, kind: 'build_test' } });

    const observed = await observeActivation({ tuanziDir: dir, now: NOW + 2, showGuide: true });
    expect(observed).toMatchObject({ ready: false, activated: false, eventPending: true, guide: false });
  });

  it('首次引导前的历史统计只作基线，不把老用户误记为本次激活', async () => {
    await writeStats(100, 2);
    await writeDesktop();
    const first = await observeActivation({ tuanziDir: dir, now: NOW, showGuide: true });
    expect(first.activated).toBe(false);
    expect((await observeActivation({ tuanziDir: dir, now: NOW + 1 })).activated).toBe(false);

    await writeStats(101, 2);
    expect((await observeActivation({ tuanziDir: dir, now: NOW + 2 })).activated).toBe(true);
  });

  it('未激活时跨天重建统计基线，次日首个真实事件仍可完成观察', async () => {
    await writeDesktop();
    await observeActivation({ tuanziDir: dir, now: NOW, showGuide: true });
    const nextDay = NOW + 24 * 3_600_000;
    expect((await observeActivation({ tuanziDir: dir, now: nextDay })).activated).toBe(false);

    await writeStats(8, 0, nextDay);
    expect((await observeActivation({ tuanziDir: dir, now: nextDay + 1 })).activated).toBe(true);
  });

  it('新生团子在首次查询前已结算编码事件时，引导与 activated 同拍到达', async () => {
    await writeDesktop(process.pid, NOW - 1_000);
    await writeFile(join(dir, 'state.json'), JSON.stringify({ bornAt: NOW - 500 }), 'utf8');
    await writeStats(8, 0);
    const observed = await observeActivation({ tuanziDir: dir, now: NOW, showGuide: true });
    expect(observed).toMatchObject({ ready: true, activated: true, guide: true });
  });

  it('activation.json 无法持久化时观察降级但不阻塞唤醒', async () => {
    await writeDesktop();
    await mkdir(join(dir, 'activation.json'));
    const observed = await observeActivation({ tuanziDir: dir, now: NOW, showGuide: true });
    expect(observed).toMatchObject({ ready: true, activated: false, guide: false });
  });

  it('桌面尚未 ready 时不展示引导，也不凭事件队列直接激活', async () => {
    await appendEvent({ type: 'code_written', ts: NOW, meta: { lines: 20 } });
    const observed = await observeActivation({ tuanziDir: dir, now: NOW, showGuide: true });
    expect(observed).toMatchObject({ ready: false, activated: false, eventPending: true, guide: false });
    await expect(readFile(join(dir, 'activation.json'), 'utf8')).rejects.toThrow();
  });

  it('旧 bootstrap 不会把既有宠物和当日旧统计误判成本次首启激活', async () => {
    const old = Date.UTC(2026, 10, 1, 0, 0, 0);
    await writeFile(join(dir, 'bootstrap.json'), JSON.stringify({
      version: 1, pid: 123, repoRoot: '/repo', phase: 'ready', message: 'ready',
      startedAt: old, updatedAt: old + 1_000,
    }), 'utf8');
    await writeFile(join(dir, 'state.json'), JSON.stringify({ bornAt: old + 2_000 }), 'utf8');
    await writeDesktop(process.pid, NOW - 1_000);
    await writeStats(100, 2);

    const observed = await observeActivation({ tuanziDir: dir, now: NOW, showGuide: true });
    expect(observed).toMatchObject({ ready: true, activated: false, guide: true });
  });

  it('跨天后首个编码事件先于当天首次查询落账，也能激活', async () => {
    await writeDesktop();
    await observeActivation({ tuanziDir: dir, now: NOW, showGuide: true });
    const nextDay = NOW + 24 * 3_600_000;
    await writeStats(8, 0, nextDay);

    const observed = await observeActivation({ tuanziDir: dir, now: nextDay + 1 });
    expect(observed.activated).toBe(true);
  });

  it('同日统计文件重建归零后，新会计数不会被旧高基线吞掉', async () => {
    await writeDesktop();
    await writeStats(100, 0);
    await observeActivation({ tuanziDir: dir, now: NOW, showGuide: true });
    await rm(join(dir, 'daily-stats.json'));
    expect((await observeActivation({ tuanziDir: dir, now: NOW + 1 })).activated).toBe(false);

    await writeStats(8, 0);
    expect((await observeActivation({ tuanziDir: dir, now: NOW + 2 })).activated).toBe(true);
  });

  it('rename-drain 中的有效编码事件仍报告为等待消费', async () => {
    await writeDesktop();
    await observeActivation({ tuanziDir: dir, now: NOW, showGuide: true });
    await appendFile(join(dir, 'events.drain.jsonl'), `${JSON.stringify({
      type: 'code_written', ts: NOW + 1, meta: { lines: 8 },
    })}\n`, 'utf8');

    const observed = await observeActivation({ tuanziDir: dir, now: NOW + 2 });
    expect(observed).toMatchObject({ activated: false, eventPending: true });
  });

  it('既有宠物首次统计不可读时不落零基线，恢复后也不假激活', async () => {
    await writeDesktop();
    await writeFile(join(dir, 'state.json'), JSON.stringify({ bornAt: NOW - 100_000 }), 'utf8');
    await mkdir(join(dir, 'daily-stats.json'));
    const unreadable = await observeActivation({ tuanziDir: dir, now: NOW, showGuide: true });
    expect(unreadable.guide).toBe(false);
    await expect(readFile(join(dir, 'activation.json'), 'utf8')).rejects.toThrow();

    await rm(join(dir, 'daily-stats.json'), { recursive: true });
    await writeStats(100, 0);
    const recovered = await observeActivation({ tuanziDir: dir, now: NOW + 1, showGuide: true });
    expect(recovered).toMatchObject({ activated: false, guide: true });
  });

  it('新生宠物首启后重启，桌面证据仍能确认重启前的真实反馈', async () => {
    const bornAt = NOW - 10_000;
    await writeDesktop(process.pid, NOW - 1_000);
    await writeFile(join(dir, 'state.json'), JSON.stringify({ bornAt }), 'utf8');
    await writeStats(8, 0);
    await writeFile(join(dir, 'activation-evidence.json'), JSON.stringify({
      version: 1, ownerBornAt: bornAt, activatedAt: NOW - 5_000,
    }), 'utf8');

    const observed = await observeActivation({ tuanziDir: dir, now: NOW, showGuide: true });
    expect(observed).toMatchObject({ ready: true, activated: true, guide: true });
  });

  it('当前个体的桌面证据尚未激活时，不再用旧日报猜测', async () => {
    const bornAt = NOW - 500;
    await writeDesktop(process.pid, NOW - 1_000);
    await writeFile(join(dir, 'state.json'), JSON.stringify({ bornAt }), 'utf8');
    await writeStats(100, 0);
    await writeFile(join(dir, 'activation-evidence.json'), JSON.stringify({
      version: 1, ownerBornAt: bornAt,
    }), 'utf8');

    const observed = await observeActivation({ tuanziDir: dir, now: NOW, showGuide: true });
    expect(observed.activated).toBe(false);
  });

  it('重新孵化后证据暂缺，旧插件记录不得让新宠物继承激活', async () => {
    const oldBornAt = NOW - 100_000;
    await writeDesktop(process.pid, NOW - 110_000);
    await writeFile(join(dir, 'state.json'), JSON.stringify({ bornAt: oldBornAt }), 'utf8');
    await observeActivation({ tuanziDir: dir, now: NOW - 90_000, showGuide: true });
    await writeStats(8, 0);
    expect((await observeActivation({ tuanziDir: dir, now: NOW - 80_000 })).activated).toBe(true);

    await writeFile(join(dir, 'state.json'), JSON.stringify({ bornAt: NOW - 500 }), 'utf8');
    const observed = await observeActivation({ tuanziDir: dir, now: NOW });
    expect(observed.activated).toBe(false);
  });

  it('state.json 读取失败时保留已有激活历史，不反向删除记录', async () => {
    const bornAt = NOW - 10_000;
    await writeDesktop(process.pid, NOW - 1_000);
    await writeFile(join(dir, 'state.json'), JSON.stringify({ bornAt }), 'utf8');
    await writeFile(join(dir, 'activation-evidence.json'), JSON.stringify({
      version: 1, ownerBornAt: bornAt, activatedAt: NOW - 5_000,
    }), 'utf8');
    expect((await observeActivation({ tuanziDir: dir, now: NOW, showGuide: true })).activated).toBe(true);

    await rm(join(dir, 'state.json'));
    await mkdir(join(dir, 'state.json'));
    const observed = await observeActivation({ tuanziDir: dir, now: NOW + 1 });
    expect(observed.activated).toBe(true);
    const record = JSON.parse(await readFile(join(dir, 'activation.json'), 'utf8')) as { activatedAt?: number };
    expect(record.activatedAt).toBe(NOW - 5_000);
  });
});
