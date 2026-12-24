/**
 * 会话活动心跳与活跃计数(F2):sessions 目录即真相——
 * SessionStart 建档、PostToolUse/Stop 刷新 lastActiveAt、SessionEnd 删档、SessionStart 顺手扫僵硬。
 * 测试用显式 dir 隔离(不碰真实 ~/.tuanzi),与 wake.test.ts 同款依赖注入。
 * @author ZHANGYU1507
 * @date 2026-09-30
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, writeFile, rm, readFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { touchSession, countActiveSessions, sweepStaleSessions } from '../src/hook-kit';

const MIN = 60_000;
const T0 = Date.UTC(2026, 8, 30, 12, 0, 0);

describe('touchSession(F2 活动心跳)', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'tuanzi-sessions-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('已有档:刷新 lastActiveAt 且保留 startedAt(SessionEnd 算时长靠它)', async () => {
    await writeFile(join(dir, 'a.json'), JSON.stringify({ sessionId: 'a', startedAt: T0 }), 'utf8');
    await touchSession('a', T0 + 5 * MIN, dir);
    const v = JSON.parse(await readFile(join(dir, 'a.json'), 'utf8')) as { startedAt?: number; lastActiveAt?: number };
    expect(v.startedAt).toBe(T0);
    expect(v.lastActiveAt).toBe(T0 + 5 * MIN);
  });

  it('无档也补建(Stop 无 SessionStart 的残缺会话);无 sessionId 静默跳过', async () => {
    await touchSession('b', T0, dir);
    const v = JSON.parse(await readFile(join(dir, 'b.json'), 'utf8')) as { lastActiveAt?: number };
    expect(v.lastActiveAt).toBe(T0);
    await touchSession(undefined, T0, dir); // 不抛
  });

  it('嵌套大脑会话即使带 sessionId 也不建档,防止自激心跳污染活跃终端数', async () => {
    const previous = process.env.TUANZI_BRAIN_CALL;
    process.env.TUANZI_BRAIN_CALL = '1';
    try {
      await touchSession('nested-brain', T0, dir);
      await expect(access(join(dir, 'nested-brain.json'))).rejects.toThrow();
    } finally {
      if (previous === undefined) delete process.env.TUANZI_BRAIN_CALL;
      else process.env.TUANZI_BRAIN_CALL = previous;
    }
  });

  it('目录是文件(写入必失败):静默不抛(心跳是锦上添花)', async () => {
    const fileAsDir = join(dir, 'notdir');
    await writeFile(fileAsDir, 'x', 'utf8');
    await touchSession('c', T0, fileAsDir); // ENOTDIR 静默
  });
});

describe('countActiveSessions(F2 活跃计数:窗口内才算)', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'tuanzi-sessions-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('优先 lastActiveAt,回落 startedAt;窗外不算;坏文件跳过;非 json 跳过', async () => {
    await writeFile(join(dir, 'a.json'), JSON.stringify({ startedAt: T0 - 90 * MIN, lastActiveAt: T0 - 5 * MIN }), 'utf8');
    await writeFile(join(dir, 'b.json'), JSON.stringify({ startedAt: T0 - 10 * MIN }), 'utf8'); // 旧格式无 lastActiveAt
    await writeFile(join(dir, 'c.json'), JSON.stringify({ startedAt: T0 - 90 * MIN, lastActiveAt: T0 - 40 * MIN }), 'utf8'); // 僵硬
    await writeFile(join(dir, 'd.json'), 'not json{', 'utf8');
    await writeFile(join(dir, 'note.txt'), 'hello', 'utf8');
    expect(await countActiveSessions(30 * MIN, T0, dir)).toBe(2);
  });

  it('目录不存在 → 0(从没开过会话)', async () => {
    expect(await countActiveSessions(30 * MIN, T0, join(dir, 'nope'))).toBe(0);
  });
});

describe('sweepStaleSessions(僵硬清理:超龄无活动 = 进程早死)', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'tuanzi-sessions-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('删超龄档留活跃档,返回清理数;目录不存在返回 0', async () => {
    await writeFile(join(dir, 'old.json'), JSON.stringify({ startedAt: T0 - 30 * 60 * MIN }), 'utf8'); // 30h 前
    await writeFile(join(dir, 'fresh.json'), JSON.stringify({ startedAt: T0 - 2 * 60 * MIN, lastActiveAt: T0 - MIN }), 'utf8');
    const removed = await sweepStaleSessions(24 * 60 * MIN, T0, dir);
    expect(removed).toBe(1);
    await expect(access(join(dir, 'old.json'))).rejects.toThrow();
    await expect(access(join(dir, 'fresh.json'))).resolves.toBeUndefined();
    expect(await sweepStaleSessions(24 * 60 * MIN, T0, join(dir, 'nope'))).toBe(0);
  });
});
