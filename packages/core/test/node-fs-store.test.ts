/**
 * NodeFsStore 单测:原子写、损坏备份与重新孵化
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NodeFsStore } from '../src/storage/node-fs-store';
import { newPet } from '../src/types';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'tuanzi-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('NodeFsStore', () => {
  it('首次:state.json 不存在 → null', async () => {
    expect(await new NodeFsStore(dir).loadState()).toBeNull();
  });

  it('保存后能读回(原子写)', async () => {
    const store = new NodeFsStore(dir);
    const p = newPet('团子', 1000);
    await store.saveState(p);
    expect(await store.loadState()).toEqual(p);
  });

  it('损坏的 state.json → 备份成 state.broken.* 并返回 null(转世语义)', async () => {
    await writeFile(join(dir, 'state.json'), '{烂掉了', 'utf8');
    const store = new NodeFsStore(dir);
    expect(await store.loadState()).toBeNull();
    const files = await readdir(dir);
    expect(files.some((f) => f.startsWith('state.broken.'))).toBe(true);
    expect(files.includes('state.json')).toBe(false);
  });

  it('结构不对(字段缺失)同样转世', async () => {
    await writeFile(join(dir, 'state.json'), '{"name":"x"}', 'utf8');
    expect(await new NodeFsStore(dir).loadState()).toBeNull();
  });
});
