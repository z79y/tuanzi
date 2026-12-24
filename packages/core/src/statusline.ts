/**
 * CLI 状态栏文案格式化(一行,desktop 预渲染写文件,CLI 只 cat)
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { PetState, PetConfig, DEFAULT_CONFIG } from './types';

/**
 * @param config 数值契约,开心阈值走 config.moodHappyThreshold(M1 终审 Minor#5:与 desktop 表情同源)
 * @returns 单行状态栏文案;心情/健康决定脸,健康每 34 点一颗心(0 血 0 心),饿扁时只有求助提示
 */
export function formatStatusLine(s: PetState, config: PetConfig = DEFAULT_CONFIG): string {
  if (s.gone) return `(×_×)～ ${s.name}饿扁了…戳它喂口饭`;
  const face =
    s.health < 50 ? '(>_<)～'
    : s.mood < 30 ? '(;_;)～'
    : s.mood >= config.moodHappyThreshold ? '(´ω`)～'
    : '(・-・)～';
  const hearts = Math.ceil(s.health / 34); // 0 血即 0 心,不虚报
  const heartStr = hearts > 0 ? ` ${'♥'.repeat(hearts)}` : '';
  return `${face} ${s.name} Lv.${s.level}${heartStr} 🍙${Math.round(s.satiety)}`;
}

/**
 * 桌面主动状态查询的三维与等级明细;休假标识只由调用方按需追加,不写进常驻 statusline。
 *
 * @param s 当前宠物状态
 * @param vacationMode 本机休假开关的真实生效值
 * @returns 三维、等级与可选「休假中」标识
 */
export function formatPetMetrics(s: PetState, vacationMode = false): string {
  const metrics = `🍙${Math.round(s.satiety)} 😊${Math.round(s.mood)} ❤️${Math.round(s.health)} Lv.${s.level}`;
  return vacationMode ? `${metrics} · 休假中` : metrics;
}

/** 多字段状态明细(MCP 工具/skill 汇报用;数值与 statusline 一致,只是更全) */
export function formatStatusDetail(s: PetState): string {
  return (
    `${formatStatusLine(s)} —— 🍙${Math.round(s.satiety)} 😊${Math.round(s.mood)}` +
    ` ❤️${Math.round(s.health)} Lv.${s.level} XP.${s.xp}`
  );
}
