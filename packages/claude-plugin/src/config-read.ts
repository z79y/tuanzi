/**
 * 只读加载 ~/.tuanzi/config.json(跟随 state-read 的单写者原则:插件永不写配置)
 * @author ZHANGYU1507
 * @date 2026-09-21
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseConfig, DEFAULT_TUANZI_CONFIG, TuanziConfig } from '@tuanzi/core';
import { TUANZI_DIR } from './hook-kit';

/**
 * 读插件关心的配置项(repoPath / autoWake / brain 等)
 * @param tuanziDir 状态目录,缺省取 hook-kit 的 TUANZI_DIR(吃 TUANZI_HOME 环境变量)
 * @returns 宽容解析后的配置;文件缺失/损坏回落默认,绝不 throw
 */
export async function readPluginConfig(tuanziDir: string = TUANZI_DIR): Promise<TuanziConfig> {
  try {
    return parseConfig(JSON.parse(await readFile(join(tuanziDir, 'config.json'), 'utf8')));
  } catch {
    return DEFAULT_TUANZI_CONFIG;
  }
}
