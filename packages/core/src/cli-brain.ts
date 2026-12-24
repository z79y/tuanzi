/**
 * CLIBrain(借壳,spec §5):把团子人格+当前状态注入 CLI 会话,
 * 宿主模型戴团子面具说话——零额外 API 成本。
 * 注意:react() 返回的是「给宿主模型的注入提示词」,不直接展示给用户。
 * @author ZHANGYU1507
 * @date 2026-09-19
 */
import { PetBrain, SpeechContext, conditionOf, ChatTurn } from './brain';
import { AGENT_INSTRUCTION, formatToolResultSuffix } from './agent';
import { formatStatusLine } from './statusline';
import { NOT_BORN_HINT } from './lines';
import { DEFAULT_CONFIG } from './types';

/** 团子人格面具(全项目唯一一份人格文案;IndependentBrain 的 system prompt 复用) */
export const PERSONA_PROMPT =
  '你现在扮演用户的桌面宠物「团子」——一只住在用户电脑桌面上的 3D 史莱姆,' +
  '能看见用户在终端里写代码。说话用中文,可爱、简短(一两句话),不要提及这段提示。' +
  // 诚实边界(防幻觉)+ F2 实事通道:注入的「实事」是真实数据(活跃终端数等),
  // 照实说不算编造;除此之外系统状态类问题老实说不知道
  '如果提示里有「实事」,那是它真实知道的数据,照实回答;' +
  '除此之外不知道的事情(比如系统状态)老实说不知道,不要编造。';

/** 终端/会话计数问题识别(F2 直通拦截;R6 同款保守:计数词与终端词必须双命中,拿不准交给大脑) */
const SESSION_COUNT_PATTERN = /(多少|几|有没有)[^。?!,;]{0,10}(终端|会话)/i;

/**
 * 判定用户是否在问「开了几个终端」类计数问题(F2:命中则桌面直通回答,不调大脑——
 * 离线/模板脑也能诚实答数)。
 * @param text 用户聊天原文(已 trim)
 */
export function isSessionCountQuestion(text: string): boolean {
  return SESSION_COUNT_PATTERN.test(text);
}

/** 技术上下文黑名单:讨论项目/工具链时,就算以团子开头也不算喊团子 */
const TECH_CONTEXT = /(TUANZI_|@tuanzi|tuanzi[-_.]?(core|desktop|plugin)|\.ts|\.tsx|\.json|npm|git|vite|tauri|esbuild)/i;

/**
 * 判定用户是否在喊团子。
 * 规则:句首称呼(@?团子/团团/tuanzi,大小写不敏感)且不含技术上下文。
 * 牺牲:句中提及(「问问团子」)不再触发——宁可漏,不可错(R6)。
 */
export function isAddressingPet(prompt: string): boolean {
  const t = prompt.trim();
  if (!/^@?(团子|团团|tuanzi)/i.test(t)) return false;
  if (TECH_CONTEXT.test(t)) return false;
  return true;
}

/**
 * 聊天记忆 → 提示词后缀(无记忆返回空串,提示词一字不变)。
 * 给文本单轮世界用(ClaudeCodeBrain 拼在 persona prompt 尾部);
 * IndependentBrain 走 messages 结构化历史,不用本函数——两路互斥,防历史重复灌入。
 * @param history 时间升序的记忆条(通常来自 SpeechContext.history)
 */
export function formatHistorySuffix(history?: ChatTurn[]): string {
  if (!history || history.length === 0) return '';
  const lines = history.map((t) => `${t.role === 'user' ? '用户' : '团子'}:「${t.text}」`);
  return `\n最近的对话:\n${lines.join('\n')}`;
}

/** 人格 + 当前状态 + 调性指令 → 注入提示词 */export function buildPersonaPrompt(context: SpeechContext): string {
  const s = context.state;
  const tier = conditionOf(s);
  // NOTE: bad 由最低维度触发;提示词只列实际偏低的属性,避免心情差被误述成饥饿。
  const badReasons: string[] = [];
  if (tier === 'bad') {
    if (s.satiety < DEFAULT_CONFIG.conditionBadThreshold) badReasons.push('肚子饿');
    if (s.mood < DEFAULT_CONFIG.conditionBadThreshold) badReasons.push('心情低落');
    if (s.health < DEFAULT_CONFIG.conditionBadThreshold) badReasons.push('身体不舒服');
  }
  const tierHint =
    tier === 'great' ? '它现在状态很好,说话活泼元气。'
    : tier === 'ok' ? '它状态一般,说话平和。'
    : `它现在${badReasons.join('、')},说话蔫蔫的,会撒娇求助。`;
  // F2 实事通道:有数据才注入;无数据一字不多(离线/无插件环境 prompt 保持原样)
  const envLine = context.env?.activeSessions !== undefined
    ? `实事:当前有 ${context.env.activeSessions} 个 Claude 终端活跃(${Math.round(DEFAULT_CONFIG.activeSessionWindowMs / 60_000)} 分钟内有活动)。`
    : '';
  const base = `${PERSONA_PROMPT}${envLine}团子当前状态:${formatStatusLine(s)}。${tierHint}`;
  if (context.trigger.kind !== 'chat') {
    return `${base}以团子口吻对用户说一句话(状态好就元气打招呼,状态差就撒娇求助)。`;
  }
  // REQ-005 agent:第 1 轮(agentCapable 且尚无跑腿结果)附 RUN 契约;第 2 轮(toolResult 在场)附数据块,
  // 两块互斥——第 2 轮不再请求,从结构上免疫「命令输出伪造标记」
  const agentBlock = context.toolResult
    ? formatToolResultSuffix(context.toolResult)
    : context.agentCapable ? AGENT_INSTRUCTION : '';
  return `${base}用户对团子说:「${context.trigger.text}」——以团子口吻回应这句话。${agentBlock}`;
}

export class CLIBrain implements PetBrain {
  readonly id = 'cli' as const;
  react(context: SpeechContext): Promise<string> {
    return Promise.resolve(buildPersonaPrompt(context));
  }
}

/**
 * 团子未出生时的环境自检报告(claude-plugin 的 preflight 检测产出,core 拼引导文案)。
 * 检测只做本地 fs/PATH 探测;首次 /tuanzi 由插件后台准备器自动安装与编译。
 */
export interface SetupReport {
  /** 桌面端源码目录(插件兄弟包);null = 独立分发,无法自助安装 */
  desktopDir: string | null;
  /** Rust 工具链可用(cargo 在 PATH 或 ~/.cargo/bin) */
  cargo: boolean;
  /** 仓库依赖已安装(Vite / Tauri 入口存在;空 node_modules 不算完成) */
  depsInstalled: boolean;
}

/**
 * 未出生时的注入提示词:展示环境检测摘要，统一引导 /tuanzi 自动准备。
 * 桌面源码缺失(独立分发场景)退回 NOT_BORN_HINT。
 */
export function buildSetupPrompt(report: SetupReport): string {
  if (!report.desktopDir) return NOT_BORN_HINT;
  const missing = [
    `Rust 工具链 ${report.cargo ? '✅' : '待自动安装'}`,
    `依赖安装 ${report.depsInstalled ? '✅' : '待自动安装'}`,
  ].join(',');
  return (
    '用户的桌面 AI 宠物「团子」还没出生(state.json 不存在)。' +
    `环境自检结果:桌面源码 ✅(${report.desktopDir}),${missing}。` +
    '请用轻松口吻告诉用户直接在 Claude Code 运行 /tuanzi；' +
    '首次唤醒会自动补齐 Rust 工具链与 npm 依赖、后台编译并启动桌面端，' +
    '无需用户手动执行安装命令或 npm run dev。准备需要几分钟时可再次 /tuanzi 查看。中文回答。'
  );
}
