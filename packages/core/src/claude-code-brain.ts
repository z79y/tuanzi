/**
 * ClaudeCodeBrain:桌面聊天经本机 Claude Code 官方 CLI(claude -p)回答——
 * 订阅的合法使用(官方客户端官方调用);不读、不碰、不打印任何凭证文件。
 * 进程执行层由构造注入:node 端 = execFile 实现(@tuanzi/core/node/claude-code),
 * 桌面端 = tauri run_claude_code 命令。本文件同构(零 node/DOM 依赖),进出 core 公共出口。
 * 失败(超时/非零退出/空输出/JSON 解析失败)一律 throw,交 withFallback 降级 TemplateBrain(spec §6)。
 * @author ZHANGYU1507
 * @date 2026-09-21
 */
import { PetBrain, SpeechContext } from './brain';
import { buildPersonaPrompt, formatHistorySuffix } from './cli-brain';
import { DEFAULT_CONFIG } from './types';

/**
 * 进程执行层抽象:prompt 经 stdin 喂给 claude(不走参数拼接,防注入),返回 stdout 原文。
 * 超时 kill / 非零退出必须由实现方 reject(本层不兜底)。
 */
export type ClaudeCodeRunner = (prompt: string, timeoutMs: number) => Promise<string>;

/**
 * 解析 `claude -p --output-format json` 的 stdout:取 `result` 字段为回复文本
 * (字段名以真机冒烟实测为准,见 task-fix-final-report 的结构记录)。
 * @param raw CLI stdout 原文
 * @returns 回复文本(trim 后)
 * @throws 坏 JSON(`not json`)/ result 缺失或空文本(`empty result`)——由 withFallback 接管降级
 */
export function parseClaudeCodeOutput(raw: string): string {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('claude-code output not json');
  }
  const text = (data as { result?: unknown }).result;
  if (typeof text !== 'string' || !text.trim()) throw new Error('claude-code empty result');
  return text.trim();
}

export class ClaudeCodeBrain implements PetBrain {
  readonly id = 'claude-code' as const;

  /**
   * @param run       进程执行层(注入,便于测试与双端复用)
   * @param timeoutMs 超时 ms;默认 DEFAULT_CONFIG.claudeCodeTimeoutMs(30s)
   */
  constructor(
    private readonly run: ClaudeCodeRunner,
    timeoutMs?: number,
  ) {
    this.timeoutMs = timeoutMs ?? DEFAULT_CONFIG.claudeCodeTimeoutMs;
  }

  private readonly timeoutMs: number;

  /**
   * 组 prompt(persona+状态+用户消息,复用 buildPersonaPrompt)→ 执行层跑 claude → 解析回话。
   * @param context 说话上下文(state 须已 settle)
   * @returns 团子回话文本
   * @throws 执行层拒绝(超时/非零/缺 CLI)或输出解析失败——调用方须接 withFallback 降级
   */
  async react(context: SpeechContext): Promise<string> {
    // 复用现有 persona 构造(人格+状态行+调性+用户消息 embed),不另写一套;
    // 聊天记忆以文本后缀拼在尾部(单轮文本世界没有 messages 结构,见 formatHistorySuffix 注释)
    const prompt = buildPersonaPrompt(context) + formatHistorySuffix(context.history);
    return parseClaudeCodeOutput(await this.run(prompt, this.timeoutMs));
  }
}
