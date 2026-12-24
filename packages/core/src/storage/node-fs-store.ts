/**
 * Node 文件系统实现(测试与未来 CLI 插件用;desktop 不许 import 本文件)
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { PetState, isPetState } from '../types';
import { StateStore } from './store';

export class NodeFsStore implements StateStore {
  constructor(private readonly dir: string) {}

  private get statePath(): string {
    return join(this.dir, 'state.json');
  }

  async loadState(): Promise<PetState | null> {
    let raw: string;
    try {
      raw = await readFile(this.statePath, 'utf8');
    } catch {
      return null; // 不存在
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      if (isPetState(parsed)) return parsed;
      throw new Error('schema mismatch');
    } catch {
      // NOTE: 损坏 → 备份后返回 null,由调用方重新孵化(转世)
      await rename(this.statePath, join(this.dir, `state.broken.${Date.now()}.json`)).catch(() => {});
      return null;
    }
  }

  async saveState(state: PetState): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const tmp = `${this.statePath}.tmp`;
    await writeFile(tmp, JSON.stringify(state, null, 2), 'utf8');
    await rename(tmp, this.statePath);
  }
}
