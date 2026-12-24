/**
 * REQ-013 首次激活观察器：复用桌面心跳、事件队列与桌面统计，插件只持久化最小引导事实。
 * activation.json 不是第二套环境准备状态源；ready 仍由 desktop.json 判定，准备进度仍只认 bootstrap.json。
 *
 * @author Claude
 * @date 2026-11-18
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  freshDailyStats, parseEventLine, toPetEvent, utcDay, type DailyStats,
} from '@tuanzi/core';
import { readBootstrapStatus } from './bootstrap-status';
import { isDesktopRunning } from './wake';

/** 首次激活的即时观察结果；activated 是历史事实，ready 是当前心跳事实。 */
export interface ActivationObservation {
  /** 当前桌面心跳与进程均存活。 */
  ready: boolean;
  /** ready 后至少一个真实编码事件已由桌面统计确认；互动与普通命令不计。 */
  activated: boolean;
  /** 有效编码事件已进入 events.jsonl，但尚无桌面消费证据。 */
  eventPending: boolean;
  /** 本次调用首次创建引导记录，调用方仅此时展示三条轻引导。 */
  guide: boolean;
}

export interface ObserveActivationOptions {
  tuanziDir: string;
  /** 当前时间，Unix epoch 毫秒；测试注入以覆盖跨天基线。 */
  now?: number;
  /** 仅唤醒入口允许创建并展示一次性引导，状态查询只读观察。 */
  showGuide?: boolean;
}

interface CodingBaseline {
  /** UTC 日 YYYY-MM-DD，与 daily-stats.json 的隔夜即废口径一致。 */
  day: string;
  codeLines: number;
  buildTestOk: number;
}

interface ActivationRecord {
  version: 1;
  /** 首次桌面 ready 时间，Unix epoch 毫秒。 */
  readyAt: number;
  /** 三条 CLI 引导首次展示时间，Unix epoch 毫秒。 */
  guideShownAt: number;
  /** 引导展示时的桌面统计；此前历史事件绝不倒算成本次激活。 */
  baseline: CodingBaseline;
  /** 首次桌面消费证据出现时间，Unix epoch 毫秒；未激活时缺省。 */
  activatedAt?: number;
}

/** 桌面统计快照；readable=false 时只能保持旧基线，不能把读失败当成真实零值。 */
interface CodingStatsSnapshot {
  stats: DailyStats;
  readable: boolean;
  /** 明确 ENOENT：新宠物尚未产生日报时可建零基线；其他读取失败不算缺失。 */
  missing: boolean;
}

/** 桌面首次反馈证据；文件存在但损坏或属于前代宠物时，保守停止日报猜测。 */
interface ActivationEvidenceSnapshot {
  present: boolean;
  /** 结构合法；读取失败或损坏时不得改写插件已有激活历史。 */
  valid: boolean;
  ownerMatches: boolean;
  activatedAt?: number;
}

const ACTIVATION_FILE = 'activation.json';

/** 校验本地引导记录；损坏记录按不存在处理，下一次唤醒可安全重建。 */
async function readRecord(tuanziDir: string): Promise<ActivationRecord | null> {
  try {
    const value = JSON.parse(await readFile(join(tuanziDir, ACTIVATION_FILE), 'utf8')) as Partial<ActivationRecord>;
    const baseline = value.baseline as Partial<CodingBaseline> | undefined;
    if (
      value.version !== 1 || typeof value.readyAt !== 'number' || typeof value.guideShownAt !== 'number' ||
      !baseline || typeof baseline.day !== 'string' ||
      typeof baseline.codeLines !== 'number' || typeof baseline.buildTestOk !== 'number' ||
      (value.activatedAt !== undefined && typeof value.activatedAt !== 'number')
    ) return null;
    return value as ActivationRecord;
  } catch {
    return null;
  }
}

/** 原子替换引导记录，状态查询不会读到半份 JSON。 */
async function writeRecord(tuanziDir: string, record: ActivationRecord): Promise<void> {
  await mkdir(tuanziDir, { recursive: true });
  const path = join(tuanziDir, ACTIVATION_FILE);
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(record), 'utf8');
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

/** 读取桌面今日统计；隔夜按桌面契约归零，缺失/损坏则标记不可读并保留旧基线。 */
async function readCodingStats(tuanziDir: string, now: number): Promise<CodingStatsSnapshot> {
  const empty = freshDailyStats(utcDay(now));
  try {
    const value = JSON.parse(await readFile(join(tuanziDir, 'daily-stats.json'), 'utf8')) as Partial<DailyStats>;
    if (value.day !== empty.day) return { stats: empty, readable: true, missing: false };
    const { codeLines, buildTestOk } = value;
    if (
      typeof codeLines !== 'number' || !Number.isFinite(codeLines) || codeLines < 0 ||
      typeof buildTestOk !== 'number' || !Number.isFinite(buildTestOk) || buildTestOk < 0
    ) return { stats: empty, readable: false, missing: false };
    return { stats: { ...empty, codeLines, buildTestOk }, readable: true, missing: false };
  } catch (error) {
    return { stats: empty, readable: false, missing: (error as NodeJS.ErrnoException).code === 'ENOENT' };
  }
}

/** 读取桌面启动时间作为无 bootstrap 记录时的 ready 锚点。 */
async function readDesktopStartedAt(tuanziDir: string): Promise<number | null> {
  try {
    const value = JSON.parse(await readFile(join(tuanziDir, 'desktop.json'), 'utf8')) as { startedAt?: unknown };
    return typeof value.startedAt === 'number' ? value.startedAt : null;
  } catch {
    return null;
  }
}

/** 读取宠物出生时间；null=明确无 state，undefined=读取失败或字段未知，二者不得混用。 */
async function readBornAt(tuanziDir: string): Promise<number | null | undefined> {
  try {
    const value = JSON.parse(await readFile(join(tuanziDir, 'state.json'), 'utf8')) as { bornAt?: unknown };
    return typeof value.bornAt === 'number' && Number.isFinite(value.bornAt) ? value.bornAt : undefined;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : undefined;
  }
}

/** 读取桌面首次反馈证据；只有明确 ENOENT 才允许回退旧版日报差分。 */
async function readActivationEvidence(
  tuanziDir: string,
  bornAt: number | null | undefined,
): Promise<ActivationEvidenceSnapshot> {
  try {
    const value = JSON.parse(
      await readFile(join(tuanziDir, 'activation-evidence.json'), 'utf8'),
    ) as { version?: unknown; ownerBornAt?: unknown; activatedAt?: unknown };
    if (
      value.version !== 1 || typeof value.ownerBornAt !== 'number' || !Number.isFinite(value.ownerBornAt) ||
      (value.activatedAt !== undefined &&
        (typeof value.activatedAt !== 'number' || !Number.isFinite(value.activatedAt) || value.activatedAt < 0))
    ) return { present: true, valid: false, ownerMatches: false };
    return {
      present: true,
      valid: true,
      ownerMatches: typeof bornAt === 'number' && value.ownerBornAt === bornAt,
      ...(typeof value.activatedAt === 'number' ? { activatedAt: value.activatedAt } : {}),
    };
  } catch (error) {
    return {
      present: (error as NodeJS.ErrnoException).code !== 'ENOENT',
      valid: false,
      ownerMatches: false,
    };
  }
}

/** 只把代码写入与成功构建/测试视为有效编码；原队列与 rename-drain 队列都属于已收到。 */
async function hasPendingCodingEvent(tuanziDir: string, since: number): Promise<boolean> {
  for (const file of ['events.jsonl', 'events.drain.jsonl']) {
    try {
      const text = await readFile(join(tuanziDir, file), 'utf8');
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        const parsed = parseEventLine(line);
        const event = parsed && toPetEvent(parsed);
        if (!parsed || !event || parsed.ts < since) continue;
        if (event.type === 'code_written' && event.lines > 0) return true;
        if (event.type === 'command_result' && event.ok && event.kind === 'build_test') return true;
      }
    } catch {
      // 单个文件不存在或不可读不挡另一队列；两个队列都不可见时对外只报告“未观察到”。
    }
  }
  return false;
}

/** wx 创建一次性引导记录；并发唤醒只有创建成功者可以展示引导。 */
async function createGuideRecord(
  tuanziDir: string,
  record: ActivationRecord,
): Promise<{ record: ActivationRecord | null; created: boolean }> {
  await mkdir(tuanziDir, { recursive: true });
  try {
    await writeFile(join(tuanziDir, ACTIVATION_FILE), JSON.stringify(record), { flag: 'wx' });
    return { record, created: true };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const existing = await readRecord(tuanziDir);
    if (existing) return { record: existing, created: false };
    // 损坏文件不能永久挡住首次引导；原子替换仍保证读方看到完整 JSON。
    await writeRecord(tuanziDir, record);
    return { record, created: true };
  }
}

/**
 * 观察首次 ready 与 activated，并在真实桌面统计增加时持久化首次激活时间。
 * 统计文件由桌面单写，因此其增量比“插件已追加事件”更能代表事件已消费；
 * 本模块不写 state.json、desktop.json、daily-stats.json，也不伪造事件或反馈。
 *
 * @param options 状态目录、当前毫秒时间及是否允许展示一次性引导
 * @returns 当前 ready、历史 activated、待消费事件和本次是否展示引导
 * @throws 文件读写异常均降级为不展示/不持久化，不向唤醒入口外抛
 */
export async function observeActivation(options: ObserveActivationOptions): Promise<ActivationObservation> {
  const now = options.now ?? Date.now();
  const ready = await isDesktopRunning(join(options.tuanziDir, 'desktop.json'));
  let record = await readRecord(options.tuanziDir);
  const bootstrap = await readBootstrapStatus(options.tuanziDir);
  const desktopStartedAt = await readDesktopStartedAt(options.tuanziDir);
  const bornAt = await readBornAt(options.tuanziDir);
  const evidence = await readActivationEvidence(options.tuanziDir, bornAt);
  const firstRunPet = typeof bornAt === 'number' && desktopStartedAt !== null && bornAt >= desktopStartedAt;
  const readyAt = record?.readyAt
    ?? (bootstrap?.phase === 'ready' ? bootstrap.updatedAt : desktopStartedAt)
    ?? now;
  const statsSnapshot = await readCodingStats(options.tuanziDir, now);
  const stats = statsSnapshot.stats;
  let guide = false;

  if (ready && options.showGuide && !record && (statsSnapshot.readable || statsSnapshot.missing)) {
    try {
      const created = await createGuideRecord(options.tuanziDir, {
        version: 1,
        readyAt,
        guideShownAt: now,
        // 新生团子的全部统计都发生在本轮首启，包含首次查询前已经完成的反馈；
        // 既有用户则以当前统计为基线，避免历史事件倒算成本次激活。
        baseline: firstRunPet
          ? { day: stats.day, codeLines: 0, buildTestOk: 0 }
          : { day: stats.day, codeLines: stats.codeLines, buildTestOk: stats.buildTestOk },
        ...(evidence.ownerMatches && evidence.activatedAt !== undefined
          ? { activatedAt: evidence.activatedAt }
          : {}),
      });
      record = created.record;
      guide = created.created;
    } catch {
      // 引导标记不可写不应拖垮唤醒；本次不宣称已持久化，也不伪造激活。
      record = null;
      guide = false;
    }
  }

  if (
    record && !evidence.present && typeof bornAt === 'number' &&
    record.activatedAt !== undefined && record.activatedAt < bornAt && statsSnapshot.readable
  ) {
    // 证据缺失的 rehatch 回退：激活时间早于当前出生时间必属前代，同时以当前统计重建基线。
    const nextRecord = {
      ...record,
      baseline: { day: stats.day, codeLines: stats.codeLines, buildTestOk: stats.buildTestOk },
    };
    delete nextRecord.activatedAt;
    record = nextRecord;
    await writeRecord(options.tuanziDir, record).catch(() => {});
  }

  if (record && bornAt !== undefined && evidence.present && evidence.valid) {
    const evidenceActivatedAt = evidence.ownerMatches ? evidence.activatedAt : undefined;
    if (record.activatedAt !== evidenceActivatedAt) {
      // 桌面证据是当前个体的唯一事实；前代证据不匹配时清除旧激活，损坏证据则不落写。
      const nextRecord = { ...record };
      if (evidenceActivatedAt === undefined) delete nextRecord.activatedAt;
      else nextRecord.activatedAt = evidenceActivatedAt;
      record = nextRecord;
      await writeRecord(options.tuanziDir, record).catch(() => {});
    }
  }

  if (record && record.activatedAt === undefined && !evidence.present && statsSnapshot.readable) {
    const dayChanged = record.baseline.day !== stats.day;
    const countersReset =
      stats.codeLines < record.baseline.codeLines || stats.buildTestOk < record.baseline.buildTestOk;
    let nextRecord = record;
    if (dayChanged || countersReset) {
      // 跨天与同日文件重建都会让计数归零：新账从零基线起算，正数属于重置后的真实事件。
      // 文件不可读已在上方排除，避免瞬时 EIO 先清零基线、下一拍再把旧统计误判为新增。
      nextRecord = {
        ...nextRecord,
        baseline: { day: stats.day, codeLines: 0, buildTestOk: 0 },
      };
    }
    if (stats.codeLines > nextRecord.baseline.codeLines || stats.buildTestOk > nextRecord.baseline.buildTestOk) {
      nextRecord = { ...nextRecord, activatedAt: now };
    }
    if (nextRecord !== record) {
      record = nextRecord;
      await writeRecord(options.tuanziDir, record).catch(() => {});
    }
  }

  const recordActivatedAt = record?.activatedAt;
  const recordActivated = recordActivatedAt !== undefined &&
    (typeof bornAt !== 'number' || recordActivatedAt >= bornAt);
  const activated = bornAt === undefined
    ? recordActivated // state 读取失败时只能保留历史，不能让 owner 未知反向清除它。
    : evidence.present
      ? evidence.valid && evidence.ownerMatches && evidence.activatedAt !== undefined
      : recordActivated;
  return {
    ready,
    activated,
    eventPending: !activated && await hasPendingCodingEvent(options.tuanziDir, readyAt),
    guide,
  };
}
