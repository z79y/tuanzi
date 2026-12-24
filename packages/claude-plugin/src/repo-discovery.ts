/**
 * 仓库根路径发现：显式 config.repoPath 支持开发 fork，但仍须具备完整团子项目身份。
 * 自动发现只接受官方 Git 来源或来源路径一致的旧版本地 Marketplace，并验证根包、
 * 桌面包、插件包/清单与 Tauri 身份；多个不同有效候选一律失败关闭，不任选第一个。
 *
 * @author ZHANGYU1507
 * @date 2026-09-21
 */
import { readFile, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/** 官方 Marketplace 与旧版本地 Marketplace 的固定所有者。 */
const OFFICIAL_OWNER = 'z79y';
/** 官方 GitHub 仓库；比较前统一小写并去除末尾斜杠与 .git。 */
const OFFICIAL_REPOSITORY = 'z79y/tuanzi';

type JsonObject = Record<string, unknown>;
type SourceKind = 'official-git' | 'legacy-directory';

interface RepoCandidate {
  /** 保留用户/安装记录中的绝对路径，避免 macOS /var 与 /private/var 显示漂移。 */
  root: string;
  /** 真实路径仅用于候选去重，防止同一仓库的根/旧版记录被误判为歧义。 */
  canonical: string;
}

/**
 * 解析 JSON 对象；文件缺失、权限错误、坏 JSON、数组或标量都归一为 null。
 *
 * @param path 待读取的 JSON 文件
 * @returns JSON 对象；不可信或不可读时返回 null
 */
async function readJsonObject(path: string): Promise<JsonObject | null> {
  try {
    const value: unknown = JSON.parse(await readFile(path, 'utf8'));
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? value as JsonObject
      : null;
  } catch {
    return null;
  }
}

/**
 * 验证完整团子项目身份。显式开发 fork 不要求保留官方 Marketplace，但这些包身份不得变化。
 *
 * @param root 待验证的仓库根
 * @returns 根包、桌面包、插件包/清单及 Tauri 标识全部吻合时为 true
 */
async function hasTuanziProjectIdentity(root: string): Promise<boolean> {
  const [rootPackage, desktopPackage, pluginPackage, pluginManifest, tauriConfig] = await Promise.all([
    readJsonObject(join(root, 'package.json')),
    readJsonObject(join(root, 'packages/desktop/package.json')),
    readJsonObject(join(root, 'packages/claude-plugin/package.json')),
    readJsonObject(join(root, 'packages/claude-plugin/.claude-plugin/plugin.json')),
    readJsonObject(join(root, 'packages/desktop/src-tauri/tauri.conf.json')),
  ]);
  return rootPackage?.name === 'tuanzi'
    && desktopPackage?.name === '@tuanzi/desktop'
    && pluginPackage?.name === '@tuanzi/claude-plugin'
    && pluginManifest?.name === 'tuanzi'
    && tauriConfig?.productName === 'tuanzi'
    // 新版使用 com.tuanzi.desktop；旧版标识仍兼容，避免升级前已安装仓库无法唤醒。
    && (tauriConfig?.identifier === 'com.tuanzi.desktop' || tauriConfig?.identifier === 'com.tuanzi.app');
}

/**
 * 验证 Marketplace 清单确实声明指定插件来源，避免只凭目录或条目重名取得信任。
 *
 * @param manifest 已解析的 Marketplace 清单
 * @param marketplaceName 期望的 Marketplace 名称
 * @param pluginSource 期望的团子插件相对来源
 * @returns 名称、官方所有者和插件来源全部吻合时为 true
 */
function declaresOfficialTuanzi(
  manifest: JsonObject | null,
  marketplaceName: 'tuanzi' | 'tuanzi-local',
  pluginSource: 'packages/claude-plugin' | '.',
): boolean {
  if (manifest?.name !== marketplaceName) return false;
  const owner = manifest.owner as JsonObject | undefined;
  if (owner?.name !== OFFICIAL_OWNER || !Array.isArray(manifest.plugins)) return false;
  return manifest.plugins.some((value: unknown) => {
    const plugin = value as JsonObject | null;
    const source = (typeof plugin?.source === 'string'
      ? plugin.source.replace(/^\.\//, '').replace(/\/$/, '')
      : '') || '.';
    return plugin?.name === 'tuanzi' && source === pluginSource;
  });
}

/**
 * 规范化 Git URL 只用于精确比较，不做前缀/包含匹配，防止 tuanzi.evil 等仿冒来源。
 *
 * @param url known_marketplaces.json 中的 Git URL
 * @returns 规范化后的 URL
 */
function normalizeGitUrl(url: string): string {
  return url.trim().toLowerCase().replace(/\/+$/, '').replace(/\.git$/, '');
}

/**
 * 判定自动发现来源资格。目录来源仅兼容 REQ-012 旧版 tuanzi-local，开发 fork 应走显式配置。
 *
 * @param marketplaceName known_marketplaces.json 的条目名称
 * @param entry 单条 Marketplace 记录
 * @returns 官方 Git 或旧版本地来源；其他来源返回 null
 */
function trustedSourceKind(marketplaceName: string, entry: JsonObject): SourceKind | null {
  const source = entry.source as JsonObject | undefined;
  if (source?.source === 'github' && typeof source.repo === 'string'
    && source.repo.trim().toLowerCase().replace(/\.git$/, '') === OFFICIAL_REPOSITORY) {
    return 'official-git';
  }
  if (source?.source === 'git' && typeof source.url === 'string') {
    const url = normalizeGitUrl(source.url);
    if ([
      `https://github.com/${OFFICIAL_REPOSITORY}`,
      `ssh://git@github.com/${OFFICIAL_REPOSITORY}`,
      `git@github.com:${OFFICIAL_REPOSITORY}`,
    ].includes(url)) return 'official-git';
  }
  if (marketplaceName !== 'tuanzi-local' || source?.source !== 'directory') return null;
  const installLocation = entry.installLocation;
  if (typeof source.path !== 'string' || typeof installLocation !== 'string') return null;
  return resolve(source.path) === resolve(installLocation) ? 'legacy-directory' : null;
}

/**
 * 校验单个布局候选并生成去重身份。
 *
 * @param installLocation Marketplace 安装位置
 * @param layout 新版仓库根或旧版插件子目录上溯布局
 * @returns 项目与 Marketplace 身份均有效时返回候选，否则返回 null
 */
async function validateAutomaticCandidate(
  installLocation: string,
  layout: 'root' | 'legacy',
): Promise<RepoCandidate | null> {
  const root = layout === 'root' ? resolve(installLocation) : resolve(installLocation, '..', '..');
  if (layout === 'legacy' && resolve(installLocation) !== join(root, 'packages/claude-plugin')) return null;
  if (!await hasTuanziProjectIdentity(root)) return null;
  const marketplacePath = layout === 'root'
    ? join(root, '.claude-plugin/marketplace.json')
    : join(root, 'packages/claude-plugin/.claude-plugin/marketplace.json');
  const marketplace = await readJsonObject(marketplacePath);
  const ownsPlugin = layout === 'root'
    ? declaresOfficialTuanzi(marketplace, 'tuanzi', 'packages/claude-plugin')
    : declaresOfficialTuanzi(marketplace, 'tuanzi-local', '.');
  if (!ownsPlugin) return null;
  try {
    return { root, canonical: await realpath(root) };
  } catch {
    return null;
  }
}

/**
 * 校验显式 config.repoPath；此通道支持开发 fork，但不降低项目身份要求。
 *
 * @param configuredPath 用户配置的仓库根
 * @returns 完整项目身份有效时返回绝对路径，否则返回 null
 */
async function validateExplicitRepo(configuredPath: string): Promise<string | null> {
  const root = resolve(configuredPath);
  return await hasTuanziProjectIdentity(root) ? root : null;
}

/**
 * 计算 known_marketplaces.json 默认位置；CLAUDE_CONFIG_DIR 优先，缺省回退 ~/.claude。
 *
 * @returns 当前进程配置目录下的 Marketplace 记录路径
 */
function defaultKnownMarketplacesPath(): string {
  const configured = process.env.CLAUDE_CONFIG_DIR?.trim();
  return join(configured || join(homedir(), '.claude'), 'plugins', 'known_marketplaces.json');
}

/**
 * 解析仓库根路径。自动通道对恶意/重名来源与多候选均失败关闭，任何读取异常都不外溢。
 *
 * @param configRepoPath config.json 的 repoPath，可为 undefined
 * @param knownMarketplacesPath 测试或调用方指定的 Marketplace 记录路径
 * @returns 唯一且身份可信的仓库根绝对路径；无法确认时返回 null
 */
export async function discoverRepoRoot(
  configRepoPath: string | undefined,
  knownMarketplacesPath: string = defaultKnownMarketplacesPath(),
): Promise<string | null> {
  if (configRepoPath) {
    const explicit = await validateExplicitRepo(configRepoPath);
    if (explicit) return explicit;
  }
  try {
    const raw = await readJsonObject(knownMarketplacesPath);
    if (!raw) return null;
    const candidates = new Map<string, RepoCandidate>();
    for (const [marketplaceName, value] of Object.entries(raw)) {
      try {
        const entry = value as JsonObject | null;
        const installLocation = entry?.installLocation;
        if (typeof installLocation !== 'string' || !installLocation) continue;
        if (!trustedSourceKind(marketplaceName, entry)) continue;
        for (const layout of ['root', 'legacy'] as const) {
          const candidate = await validateAutomaticCandidate(installLocation, layout);
          if (candidate) candidates.set(candidate.canonical, candidate);
        }
      } catch {
        // 单条恶意/损坏记录不能阻断其他官方候选，也不能取得选择权。
      }
    }
    return candidates.size === 1 ? candidates.values().next().value!.root : null;
  } catch {
    return null;
  }
}
