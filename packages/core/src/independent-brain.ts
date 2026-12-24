/**
 * IndependentBrain:桌面自由聊天的独立大脑,调 OpenAI 兼容端点(用户自付,spec §5)
 * 失败/超时/空回复一律抛给 withFallback 降级 TemplateBrain,自身不影响桌面(spec §6)
 * @author ZHANGYU1507
 * @date 2026-09-19
 */
import { PetBrain, SpeechContext } from './brain';
import { buildPersonaPrompt } from './cli-brain';

export interface IndependentBrainOptions {
  baseURL: string;
  model: string;
  /** null = 未配置 key(ollama 等本地端点可以不要 key) */
  apiKey: string | null;
  /** 超时 ms,默认 INDEPENDENT_TIMEOUT_MS */
  timeoutMs?: number;
}

/** 独立大脑默认超时(desktop 聊天超时兜底以此为准,两处不许漂移) */
export const INDEPENDENT_TIMEOUT_MS = 8_000;

export class IndependentBrain implements PetBrain {
  readonly id = 'independent' as const;

  constructor(
    private readonly opts: IndependentBrainOptions,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async react(context: SpeechContext): Promise<string> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.opts.timeoutMs ?? INDEPENDENT_TIMEOUT_MS);
    try {
      const userText =
        context.trigger.kind === 'chat' ? context.trigger.text
        : context.trigger.kind === 'greeting' ? '(开场,对用户打个招呼)'
        : `(发生了「${context.trigger.reaction}」这件事,说一句话回应)`;
      // 聊天记忆走 messages 结构化历史(不用 formatHistorySuffix 文本后缀,两路互斥防重复):
      // system 持人格+状态,history 按时间序拼 user/assistant 对,当前句殿后
      const historyMsgs = (context.history ?? []).map((t) => ({
        role: t.role === 'user' ? ('user' as const) : ('assistant' as const),
        content: t.text,
      }));
      const resp = await this.fetchFn(
        `${this.opts.baseURL.replace(/\/+$/, '')}/chat/completions`,
        {
          method: 'POST',
          signal: ctrl.signal,
          headers: {
            'content-type': 'application/json',
            ...(this.opts.apiKey ? { authorization: `Bearer ${this.opts.apiKey}` } : {}),
          },
          body: JSON.stringify({
            model: this.opts.model,
            messages: [
              { role: 'system', content: buildPersonaPrompt(context) },
              ...historyMsgs,
              { role: 'user', content: userText },
            ],
            max_tokens: 120,
          }),
        },
      );
      if (!resp.ok) throw new Error(`llm http ${resp.status}`);
      const data = (await resp.json()) as { choices?: { message?: { content?: string } }[] };
      const text = data.choices?.[0]?.message?.content?.trim();
      if (!text) throw new Error('llm empty reply');
      return text;
    } finally {
      clearTimeout(timer);
    }
  }
}
