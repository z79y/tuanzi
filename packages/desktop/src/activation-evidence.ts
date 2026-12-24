/**
 * REQ-013 ~/.tuanzi/activation-evidence.json 桌面单写者证据。
 * 只记录当前个体新到达的真实编码反馈；不读取 daily-stats 回填，不让坏文件或写失败阻断状态机。
 * @author Claude
 * @date 2026-11-18
 */
import { BaseDirectory, mkdir, readTextFile, rename, writeTextFile } from '@tauri-apps/plugin-fs';
import type { PetEvent } from '@tuanzi/core';
import { isExplicitFileMissingError } from './memory-store';
import { RENAME_OPTS } from './tauri-store';

const DIR = '.tuanzi';
const EVIDENCE = `${DIR}/activation-evidence.json`;
const OPTS = { baseDir: BaseDirectory.Home };

/** 插件只读的固定证据 schema；activatedAt 缺省表示当前个体尚无真实编码反馈。 */
export interface ActivationEvidence {
  version: 1;
  /** 证据所属个体的真实 bornAt(ms epoch)，重新孵化后旧 owner 自动失效。 */
  ownerBornAt: number;
  /** 首次有效新事件的源时间(ms epoch)，不是桌面消费时间或日报时间。 */
  activatedAt?: number;
}

/** 可注入文件系统端口；测试无需触碰真实 ~/.tuanzi。 */
export interface ActivationEvidenceStoragePorts {
  readTextFile: typeof readTextFile;
  writeTextFile: typeof writeTextFile;
  rename: typeof rename;
  mkdir: typeof mkdir;
}

const DEFAULT_PORTS: ActivationEvidenceStoragePorts = { readTextFile, writeTextFile, rename, mkdir };

/** 启动读取结果；initialize 仅限明确缺失或合法但 owner 不匹配，坏文件绝不允许初始化覆盖。 */
export interface ActivationEvidenceLoadResult {
  evidence: ActivationEvidence;
  /** false=原文件读取或解析状态不明，禁止用内存空证据覆盖。 */
  writeAllowed: boolean;
  /** true=明确缺失或合法前代 owner，可在启动时写入当前个体空证据。 */
  initialize: boolean;
}

/** 原子写选项；读取/解析失败时必须传 writeAllowed=false。 */
export interface ActivationEvidenceWriteOptions {
  writeAllowed?: boolean;
  ports?: ActivationEvidenceStoragePorts;
}

/** 构造当前个体的未激活证据。 */
function blankEvidence(ownerBornAt: number): ActivationEvidence {
  return { version: 1, ownerBornAt };
}

/** 校验非负有限时间戳。 */
function evidenceTime(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error('Invalid activation evidence time.');
  }
  return value;
}

/**
 * 严格解析固定 schema，拒绝未来字段和坏时间，避免桌面与插件对证据含义产生分叉。
 * @param text 证据 JSON 全文
 * @returns 通过白名单校验的新对象
 * @throws Error JSON 损坏、版本不符、字段缺失/多余或时间非法时抛出
 */
export function parseActivationEvidence(text: string): ActivationEvidence {
  const value: unknown = JSON.parse(text);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Invalid activation evidence root.');
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (record.version !== 1 || keys.some((key) => !['version', 'ownerBornAt', 'activatedAt'].includes(key))) {
    throw new Error('Invalid activation evidence schema.');
  }
  const evidence: ActivationEvidence = {
    version: 1,
    ownerBornAt: evidenceTime(record.ownerBornAt),
    ...(record.activatedAt === undefined ? {} : { activatedAt: evidenceTime(record.activatedAt) }),
  };
  return evidence;
}

/** 序列化前重走严格校验，保证落盘只有固定三个字段。 */
function serializeActivationEvidence(evidence: ActivationEvidence): string {
  return JSON.stringify(parseActivationEvidence(JSON.stringify(evidence)), null, 2);
}

/**
 * 启动读取证据；明确不存在或合法前代证据可初始化当前 owner，其他失败一律只读降级。
 * @param ownerBornAt 当前 state.bornAt(ms epoch)
 * @param ports 可替换文件系统端口
 * @returns 内存证据、写许可与是否应初始化落盘；不向后回填日报，也不向调用方抛出读取异常
 */
export async function readActivationEvidence(
  ownerBornAt: number,
  ports: ActivationEvidenceStoragePorts = DEFAULT_PORTS,
): Promise<ActivationEvidenceLoadResult> {
  let raw: string;
  try {
    raw = await ports.readTextFile(EVIDENCE, OPTS);
  } catch (error) {
    if (isExplicitFileMissingError(error)) {
      return { evidence: blankEvidence(ownerBornAt), writeAllowed: true, initialize: true };
    }
    console.warn('[tuanzi] activation evidence read failed; keep original read-only', error);
    return { evidence: blankEvidence(ownerBornAt), writeAllowed: false, initialize: false };
  }
  try {
    const saved = parseActivationEvidence(raw);
    if (saved.ownerBornAt !== ownerBornAt) {
      return { evidence: blankEvidence(ownerBornAt), writeAllowed: true, initialize: true };
    }
    return { evidence: saved, writeAllowed: true, initialize: false };
  } catch (error) {
    console.warn('[tuanzi] activation evidence is invalid; keep original read-only', error);
    return { evidence: blankEvidence(ownerBornAt), writeAllowed: false, initialize: false };
  }
}

/**
 * 原子写当前证据；调用方必须用桌面串行链排队，写失败不得反噬状态机事件。
 * @param evidence 待持久化证据
 * @param options 写许可与可替换文件系统端口
 * @returns 写入完成后无返回值
 * @throws 写保护、校验或文件系统失败时抛出，由主窗记录并降级
 */
export async function writeActivationEvidence(
  evidence: ActivationEvidence,
  options: ActivationEvidenceWriteOptions = {},
): Promise<void> {
  if (options.writeAllowed === false) {
    throw new Error('Activation evidence is read-only because the original file could not be read.');
  }
  const ports = options.ports ?? DEFAULT_PORTS;
  await ports.mkdir(DIR, { ...OPTS, recursive: true });
  await ports.writeTextFile(`${EVIDENCE}.tmp`, serializeActivationEvidence(evidence), OPTS);
  await ports.rename(`${EVIDENCE}.tmp`, EVIDENCE, RENAME_OPTS);
}

/**
 * 激活证据串行写入器：写失败保留 dirty，后续事件或重试节拍可补写同一首次时间。
 * 读许可由主窗重读后刷新；read-only 时只记录最新快照，不调用写端口。
 */
export class ActivationEvidenceWriter {
  private dirty = false;
  private latest: ActivationEvidence;
  private chain: Promise<void> = Promise.resolve();

  /**
   * @param initial 启动读取或内存降级得到的当前证据
   * @param writeAllowed 当前是否允许写盘，后续可由 setWriteAllowed 刷新
   * @param write 实际原子写函数，由主窗注入
   * @param onError 写失败日志端口；失败只报告，不向状态机抛出
   */
  constructor(
    initial: ActivationEvidence,
    private writeAllowed: boolean,
    private readonly write: (snapshot: ActivationEvidence) => Promise<void>,
    private readonly onError: (error: unknown) => void = () => {},
  ) {
    this.latest = initial;
  }

  /** @returns true=存在尚未确认落盘的最新快照，后续事件或节拍需要重试。 */
  get pending(): boolean {
    return this.dirty;
  }

  /**
   * 刷新启动后的真实写许可；false 不清理 dirty，避免磁盘恢复后丢失补写机会。
   * @param allowed 最近一次读取得到的写许可
   * @returns 无返回值
   */
  setWriteAllowed(allowed: boolean): void {
    this.writeAllowed = allowed;
  }

  /**
   * 接受磁盘上已确认的当前个体事实，不额外写盘。
   * @param snapshot 合法读取的当前 owner 证据
   * @returns 无返回值
   */
  accept(snapshot: ActivationEvidence): void {
    this.latest = snapshot;
    this.dirty = false;
  }

  /**
   * 发布最新内存快照并串行尝试写盘；失败保留 dirty，旧快照成功不能清掉新快照的 dirty。
   * @param snapshot 当前内存证据
   * @returns 本次写入尝试已结束；写失败经 onError 报告后仍 resolve，不阻断事件通路
   */
  publish(snapshot: ActivationEvidence): Promise<void> {
    this.latest = snapshot;
    this.dirty = true;
    if (!this.writeAllowed) return Promise.resolve();
    const run = this.chain.then(() => this.write(snapshot));
    const settled = run.then(
      () => {
        if (this.latest === snapshot) this.dirty = false;
      },
      (error: unknown) => {
        this.onError(error);
      },
    );
    this.chain = settled;
    return settled;
  }

  /**
   * 在许可恢复或后续事件/节拍到来时补写最新 dirty 快照。
   * @returns 补写尝试结束；无 dirty 或仍 read-only 时立即结束且零写入
   */
  retry(): Promise<void> {
    if (!this.dirty || !this.writeAllowed) return Promise.resolve();
    return this.publish(this.latest);
  }
}

/**
 * 将 applyAndReact 中的新源事件归并为首次激活证据。
 * owner 不匹配时先得到当前个体空证据；重放、非有效事件与出生前事件均不写 activatedAt。
 *
 * @param current 上次内存证据
 * @param ownerBornAt 当前个体 bornAt(ms epoch)
 * @param event 已通过主窗出生下界的源事件
 * @param occurredAt 源事件时间(ms epoch)
 * @param newSourceEvent journal 稳定键是否首次到达；重放必须为 false
 * @returns 有变化时返回新证据，否则保留原引用；首个 activatedAt 一旦写入永不改票
 */
export function reduceActivationEvidence(
  current: ActivationEvidence,
  ownerBornAt: number,
  event: PetEvent,
  occurredAt: number,
  newSourceEvent: boolean,
): ActivationEvidence {
  const owned = current.ownerBornAt === ownerBornAt ? current : blankEvidence(ownerBornAt);
  if (owned.activatedAt !== undefined || !newSourceEvent || !Number.isFinite(occurredAt) || occurredAt < ownerBornAt) {
    return owned;
  }
  const qualifying = event.type === 'code_written'
    ? event.lines > 0
    : event.type === 'command_result' && event.ok && event.kind === 'build_test';
  return qualifying ? { ...owned, activatedAt: occurredAt } : owned;
}
