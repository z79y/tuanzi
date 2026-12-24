/**
 * config.json 读写 + API key 引用解析(原子写;坏配置回落默认)
 * @author ZHANGYU1507
 * @date 2026-09-19
 */
import { readTextFile, writeTextFile, rename, mkdir, BaseDirectory } from '@tauri-apps/plugin-fs';
import { invoke } from '@tauri-apps/api/core';
import {
  TuanziConfig, DEFAULT_TUANZI_CONFIG, parseConfig,
} from '@tuanzi/core';
import { RENAME_OPTS } from './tauri-store';

const DIR = '.tuanzi';
const CONFIG = `${DIR}/config.json`;
const OPTS = { baseDir: BaseDirectory.Home };

export async function loadConfig(): Promise<TuanziConfig> {
  try {
    const raw = await readTextFile(CONFIG, OPTS);
    return parseConfig(JSON.parse(raw));
  } catch {
    return DEFAULT_TUANZI_CONFIG; // 不存在/损坏都按默认,绝不挡用户
  }
}

export async function saveConfig(c: TuanziConfig): Promise<void> {
  await mkdir(DIR, { ...OPTS, recursive: true }); // 与 state.json 同目录,先保底存在
  const tmp = `${CONFIG}.tmp`;
  await writeTextFile(tmp, JSON.stringify(c, null, 2), OPTS);
  await rename(tmp, CONFIG, RENAME_OPTS);
}

/** 解析 apiKeyRef('env:NAME' → Rust 读环境变量);不认的形式/缺省 key 返回 null(降级兜底) */
export async function resolveApiKey(c: TuanziConfig): Promise<string | null> {
  const ref = c.llm?.apiKeyRef ?? 'env:TUANZI_LLM_API_KEY';
  if (!c.llm) return null; // 默认无配置路径:静默走模板回复,不留痕
  let key: string | null = null;
  if (ref.startsWith('env:')) {
    try {
      key = await invoke<string | null>('read_env', { name: ref.slice(4) });
    } catch {
      key = null; // Rust 侧读取失败同样按解析失败处理
    }
  }
  if (key === null) {
    console.warn('[tuanzi] apiKeyRef 配置了但解析不到 key,将使用模板回复:', ref);
  }
  return key;
}
