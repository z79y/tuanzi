/**
 * TemplateBrain:离线兜底大脑,从 core 文案库按状态分档抽台词(spec §5)
 * @author ZHANGYU1507
 * @date 2026-09-19
 */
import { PetBrain, SpeechContext, conditionOf } from './brain';
import { CHAT_LINES, GREETING_LINES, REACTION_LINES } from './lines';

export class TemplateBrain implements PetBrain {
  readonly id = 'template' as const;

  /** @param pick 随机源 [0,1);测试给确定性值,生产默认 Math.random */
  constructor(private readonly pick: () => number = Math.random) {}

  react(context: SpeechContext): Promise<string> {
    const tier = conditionOf(context.state);
    const { trigger } = context;
    const pool =
      trigger.kind === 'reaction' ? REACTION_LINES[trigger.reaction][tier]
      : trigger.kind === 'greeting' ? GREETING_LINES[tier]
      : CHAT_LINES[tier];
    const i = Math.max(0, Math.min(pool.length - 1, Math.floor(this.pick() * pool.length)));
    return Promise.resolve(pool[i]!);
  }
}
