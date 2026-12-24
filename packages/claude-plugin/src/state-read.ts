/**
 * 只读加载宠物状态(插件永不写 state.json,单写者原则)
 * @author ZHANGYU1507
 * @date 2026-09-19
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isPetState, settle, withDefaults, PetState } from '@tuanzi/core';
import { TUANZI_DIR } from './hook-kit';

/** @returns 内存中惰性结算后的最新状态;文件不存在/损坏返回 null */
export async function readPetState(now: number): Promise<PetState | null> {
  try {
    const raw = await readFile(join(TUANZI_DIR, 'state.json'), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!isPetState(parsed)) return null;
    return settle(withDefaults(parsed), now);
  } catch {
    return null;
  }
}
