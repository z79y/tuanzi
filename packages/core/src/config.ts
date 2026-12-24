/**
 * ~/.tuanzi/config.json 的 schema(spec §3.2:大脑选择、API key 引用、皮肤)
 * API key 只存「引用」不落盘明文:'env:VARNAME' 形式,由 desktop 经 Rust 读取
 * @author ZHANGYU1507
 * @date 2026-09-19
 */
import {
  ActionPlaygroundConfig, DEFAULT_ACTION_CONFIG, normalizeActionConfig,
} from './actions';

/** OpenAI 兼容端点配置(chat/completions) */
export interface LlmConfig {
  /** 如 https://api.openai.com/v1 或 http://localhost:11434/v1(ollama) */
  baseURL: string;
  model: string;
  /** key 引用:'env:VARNAME';缺省尝试 env:TUANZI_LLM_API_KEY;ollama 可不配 */
  apiKeyRef?: string;
}

/**
 * 大脑选择(REQ-004):auto = 开机按优先级链自动嗅探(缺省);
 * 其余三态为手动强制(旧配置显式值原样生效,不受 auto 缺省影响)
 */
export type BrainChoice = 'auto' | 'template' | 'independent' | 'claude-code';

/** GitHub 云存档的非敏感本机偏好；授权令牌永远不在此结构中。 */
export interface BackupPreferences {
  /** 高级选项：已有仓库 owner/repo；缺省 = 自动使用 tuanzi-backup 私有仓库。 */
  githubRepository?: string;
  /** 最近一次成功上传时间，ms epoch。 */
  lastGitHubBackupAt?: number;
}

export interface TuanziConfig {
  brain: BrainChoice;
  llm: LlmConfig | null;
  skin: string;
  /**
   * 仓库根目录绝对路径(插件唤醒桌面本体时的 cwd)。
   * 缺省时插件走 known_marketplaces.json 自动发现;显式配置优先于自动发现。
   */
  repoPath?: string;
  /** 是否允许 SessionStart hook 自动拉起桌面本体;缺省 true(REQ-019:安装插件即自动唤醒,设置窗可关闭) */
  autoWake: boolean;
  /**
   * shell 信任开关(团子跑腿执行终端命令):false(默认)= 条条确认(举着命令问);
   * true = 永久豁免直接跑。灭世命令(sudo/rm -rf 根 等)两种模式都不放行。
   */
  shellTrust: boolean;
  /** F1 久坐提醒开关(设置窗可控;缺省/坏值保持开启,不让旧配置静默失效) */
  boredomEnabled: boolean;
  /** 闲置自动退出开关:连续 60 分钟无活跃终端且无真实互动才退出;缺省/坏值保持开启 */
  autoExitEnabled: boolean;
  /** REQ-016 本机休假开关:暂停时间衰减与告警;不进入宠物存档,不豁免低健康 XP 冻结 */
  vacationMode: boolean;
  /** REQ-018 动作偏好：双击模式/顺序与测试成功、失败动作绑定。 */
  actions: ActionPlaygroundConfig;
  /** 云存档仓库与最近备份时间；不含令牌，也不进入备份存档。 */
  backup?: BackupPreferences;
  /** F6 快捷指令白名单(设置窗管理;apps = 昵称 → macOS 应用名) */
  shortcuts?: {
    /** 常用 App:昵称 → macOS 应用名(「打开微信」→ open -a WeChat) */
    apps?: Record<string, string>;
  };
}

export const DEFAULT_TUANZI_CONFIG: TuanziConfig = {
  brain: 'auto', // REQ-004:缺省自动嗅探,零配置上岗
  llm: null,
  skin: 'blob',
  autoWake: true,
  shellTrust: false,
  boredomEnabled: true,
  autoExitEnabled: true,
  vacationMode: false,
  actions: { ...DEFAULT_ACTION_CONFIG, doubleClickOrder: [...DEFAULT_ACTION_CONFIG.doubleClickOrder] },
};

/** 宽容解析:坏配置逐项回落默认,绝不 throw(spec §6:不能挡住用户干活) */
export function parseConfig(raw: unknown): TuanziConfig {
  if (typeof raw !== 'object' || raw === null) return DEFAULT_TUANZI_CONFIG;
  const c = raw as Record<string, unknown>;
  const brain: BrainChoice =
    c.brain === 'auto' || c.brain === 'independent' || c.brain === 'claude-code' || c.brain === 'template'
      ? c.brain
      : 'auto';
  const skin = typeof c.skin === 'string' && c.skin ? c.skin : 'blob';
  const repoPath = typeof c.repoPath === 'string' && c.repoPath ? c.repoPath : undefined;
  const autoWake = typeof c.autoWake === 'boolean' ? c.autoWake : true; // REQ-019 缺省保持开启,旧配置缺字段不静默失效
  const shellTrust = c.shellTrust === true; // 只有显式 true 才豁免(拼错/缺省都是条条确认)
  const boredomEnabled = typeof c.boredomEnabled === 'boolean' ? c.boredomEnabled : true; // F1 缺省保持开启
  const autoExitEnabled = typeof c.autoExitEnabled === 'boolean' ? c.autoExitEnabled : true;
  const vacationMode = typeof c.vacationMode === 'boolean' ? c.vacationMode : false;
  const actions = normalizeActionConfig(c.actions);
  let llm: LlmConfig | null = null;
  if (typeof c.llm === 'object' && c.llm !== null) {
    const l = c.llm as Record<string, unknown>;
    if (typeof l.baseURL === 'string' && typeof l.model === 'string') {
      llm = {
        baseURL: l.baseURL,
        model: l.model,
        apiKeyRef: typeof l.apiKeyRef === 'string' ? l.apiKeyRef : undefined,
      };
    }
  }
  // F6 快捷指令白名单:只收「字符串 → 字符串」的干净映射,坏项静默丢(宽容解析,绝不 throw)
  let shortcuts: TuanziConfig['shortcuts'];
  if (typeof c.shortcuts === 'object' && c.shortcuts !== null) {
    const rawApps = (c.shortcuts as Record<string, unknown>).apps;
    if (typeof rawApps === 'object' && rawApps !== null) {
      const apps: Record<string, string> = {};
      for (const [nick, name] of Object.entries(rawApps)) {
        if (typeof name === 'string' && nick.trim() && name.trim()) apps[nick] = name;
      }
      shortcuts = { apps };
    }
  }
  // 云存档只保留非敏感仓库元数据;Token 由桌面端钥匙串管理,永不经 config.json。
  let backup: TuanziConfig['backup'];
  if (typeof c.backup === 'object' && c.backup !== null) {
    const rawBackup = c.backup as Record<string, unknown>;
    const githubRepository =
      typeof rawBackup.githubRepository === 'string' && rawBackup.githubRepository.trim()
        ? rawBackup.githubRepository.trim()
        : undefined;
    const lastGitHubBackupAt =
      typeof rawBackup.lastGitHubBackupAt === 'number' &&
      Number.isFinite(rawBackup.lastGitHubBackupAt) && rawBackup.lastGitHubBackupAt >= 0
        ? rawBackup.lastGitHubBackupAt
        : undefined;
    if (githubRepository !== undefined || lastGitHubBackupAt !== undefined) {
      backup = { githubRepository, lastGitHubBackupAt };
    }
  }
  return {
    brain, llm, skin, repoPath, autoWake, shellTrust, boredomEnabled, autoExitEnabled, vacationMode, actions,
    ...(backup === undefined ? {} : { backup }), shortcuts,
  };
}
