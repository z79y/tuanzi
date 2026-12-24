/**
 * REQ-004 大脑自动嗅探解析(纯函数,副作用在调用方):
 * auto 按优先级链 claude CLI > codex(一期占位) > LLM 配置 > template 落到具体大脑;
 * 手动指定原样透传(手动 claude-code 不查 probe——CLI 真缺失由 chat 路径 chatFailLine 明说,不在此撒谎)。
 * 每种结果都带 reason(嗅探依据),设置窗展示用——可视化的底线是「显示装配后的真实结果」。
 * @author ZHANGYU1507
 * @date 2026-10-10
 */
import { BrainChoice, LlmConfig } from './config';

/** 可装配的具体大脑(auto 已消解) */
export type ConcreteBrain = 'template' | 'independent' | 'claude-code';

/** CLI 嗅探结果(Rust detect_clis 命令喂入;与执行层同一 PATH 上下文,REQ-004 §5) */
export interface CliProbe {
  claude?: { version: string } | null;
  /** codex 一期占位:探测位保留,不参与解析(执行层未实装,探到也不许假装能用) */
  codex?: { version: string } | null;
}

export interface BrainResolution {
  brain: ConcreteBrain;
  /** 嗅探/指定依据(设置窗展示):手动指定 / 自动嗅探发现什么 / 兜底缺什么 */
  reason: string;
}

/** llm 配置是否齐(baseURL + 模型名都有才算;key 引用缺省走 env:TUANZI_LLM_API_KEY) */
function llmReady(llm: LlmConfig | null): boolean {
  return !!llm && !!llm.baseURL.trim() && !!llm.model.trim();
}

/**
 * 解析当前应装配的大脑。
 * @param choice config.brain(auto 或手动三态)
 * @param llm    config.llm(independent 分支的配置来源)
 * @param probe  CLI 嗅探结果(仅 auto 消费;启动时嗅探一次,不在每次调用重复起子进程)
 */
export function resolveBrain(choice: BrainChoice, llm: LlmConfig | null, probe: CliProbe): BrainResolution {
  if (choice === 'claude-code') return { brain: 'claude-code', reason: '手动指定' };
  if (choice === 'template') return { brain: 'template', reason: '手动指定' };
  if (choice === 'independent') {
    return llmReady(llm)
      ? { brain: 'independent', reason: '手动指定' }
      : { brain: 'template', reason: 'independent 缺 baseURL + 模型名,模板兜底中' };
  }
  // auto 嗅探链:claude 优先(用户裁决);codex 一期占位跳过;LLM 配置齐也可上岗
  if (probe.claude) {
    return { brain: 'claude-code', reason: `自动嗅探:发现 claude CLI ${probe.claude.version}` };
  }
  // NOTE(REQ-004 一期):codex 探到也跳过——执行层未实装,装上 codex 的机器将来在此接上
  if (llmReady(llm)) {
    return { brain: 'independent', reason: '自动嗅探:检测到 LLM 配置' };
  }
  return { brain: 'template', reason: '自动嗅探:未检出 claude/codex CLI 与 LLM 配置,模板兜底' };
}
