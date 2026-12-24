/**
 * 状态 → 表情参数的纯映射(BlobSkin 专用;可单测的核心)
 * M3 起含 stage 维度:水滴/团子/巨兽视觉差异(spec §4.4,终审建议#7)
 * @author ZHANGYU1507
 * @date 2026-09-19
 */
import { PetState, PetConfig, DEFAULT_CONFIG, EvolutionStage } from '@tuanzi/core';

/** 进化阶段的外形参数(换阶段 = 换参数,spec §1「进化形态全是参数化几何体」) */
export interface StageProfile {
  /** 基础体型倍率 */
  size: number;
  /** 是否有嘴(水滴只有眼睛,spec §4.4) */
  hasMouth: boolean;
  /** 是否有角(巨兽) */
  hasHorns: boolean;
  /** 自发光强度 0~1(巨兽发光) */
  emissive: number;
}

export const STAGE_PROFILES: Record<EvolutionStage, StageProfile> = {
  // NOTE: size 受 80×80 方窗视口约束(fov45/z=3.2 可见半高≈1.325)——
  // 体型×果冻1.04×呼吸1.03 超半高即被窗框裁成「方团子」,上限由 blob-skin 视口入镜测试锁死
  droplet: { size: 0.6, hasMouth: false, hasHorns: false, emissive: 0 },
  dango: { size: 1, hasMouth: true, hasHorns: false, emissive: 0 },
  beast: { size: 1.15, hasMouth: true, hasHorns: true, emissive: 0.5 },
};

export interface Expression {
  /** 眼睛睁开程度 0~1(病蔫时下垂) */
  eyeOpen: number;
  /** >0 微笑 / =0 平静 / <0 撇嘴 */
  mouthCurve: number;
  /** 体型缩放:饱食低 → 饿扁缩水 */
  squash: number;
  /** 体色:健康差 → 灰暗 */
  color: number;
  /** 饿扁程度 0~1(gone=1 趴成饼贴底;压扁/摊开的具体系数与 lerp 缓动由皮肤负责) */
  flat: number;
  /** 进化阶段外形(体型/五官/角/发光) */
  profile: StageProfile;
}

export function expressionFor(s: PetState, config: PetConfig = DEFAULT_CONFIG): Expression {
  const profile = STAGE_PROFILES[s.stage];
  // 饿扁趴着(用户预览定稿):本体不消失——压扁贴底/闭眼/撇嘴/灰蓝,体型仍随饱食缩(又瘦又瘪)
  if (s.gone) {
    return {
      eyeOpen: 0, mouthCurve: -0.5, squash: 0.7 + 0.3 * (s.satiety / 100),
      color: 0xb7c4cc, flat: 1, profile,
    };
  }
  const sick = s.health < 50;
  return {
    eyeOpen: sick ? 0.4 : s.mood < 30 ? 0.6 : 1,
    mouthCurve: s.mood >= config.moodHappyThreshold ? 0.6 : s.mood >= 30 ? 0 : -0.5,
    squash: 0.7 + 0.3 * (s.satiety / 100),
    color: sick ? 0xb7c4cc : 0x9ad1ff,
    flat: 0,
    profile,
  };
}
