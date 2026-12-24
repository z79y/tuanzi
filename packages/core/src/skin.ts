/**
 * PetSkin 皮肤抽象(spec §5.5):状态机只输出语义指令,皮肤自行翻译动画
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { PetState, Reaction, EvolutionStage } from './types';
import type { CompanionRewardId } from './companion';

/** PetSkin 可选语义外观；只传已解锁稳定 ID，不把存档或计数泄露给皮肤。 */
export interface PetAppearance {
  rewardIds: readonly CompanionRewardId[];
}

/**
 * 任何形象(团子/Live2D/VRM/像素风)都实现本接口。
 * M1 硬约束:desktop 内所有「状态 → 画面」通路必须走这里,不许绕过。
 */
export interface PetSkin {
  /** 皮肤标识,对应 ~/.tuanzi/skins/<id>/ */
  readonly id: string;
  /** 支持的进化阶段 */
  readonly stages: EvolutionStage[];
  /** 状态与已解锁外观 → 画面(表情/体型/颜色/参数化印记) */
  render(state: PetState, appearance?: PetAppearance): void;
  /** 反应指令 → 动画(一次性动作,如跳跃/吃东西) */
  play(reaction: Reaction): void;
}

/** 皮肤资源包清单:~/.tuanzi/skins/<id>/manifest.json */
export interface SkinManifest {
  id: string;
  stages: EvolutionStage[];
  /** 反应指令 → 动画资源名;缺省的指令皮肤可不实现(静默跳过) */
  reactions: Partial<Record<Reaction, string>>;
}

const STAGE_ORDER: EvolutionStage[] = ['droplet', 'dango', 'beast'];

/**
 * 皮肤不支持目标阶段时的兜底:
 * 优先向下取「不超过 target 的最高支持形态」;全都比 target 高则取其最低形态。
 * @param stages 皮肤声明支持的阶段(顺序无关)
 * @param target 状态机要求的目标阶段
 */
export function resolveStage(
  stages: readonly EvolutionStage[],
  target: EvolutionStage,
): EvolutionStage {
  const t = STAGE_ORDER.indexOf(target);
  const sorted = [...stages].sort(
    (a, b) => STAGE_ORDER.indexOf(a) - STAGE_ORDER.indexOf(b),
  );
  let best: EvolutionStage | undefined;
  for (const s of sorted) {
    if (STAGE_ORDER.indexOf(s) <= t) best = s;
  }
  return best ?? sorted[0]!;
}
