/**
 * 气泡载荷契约与解析(纯逻辑,零 DOM/tauri 依赖,可单测):
 * main.ts 写 ~/.tuanzi/bubble.json(原子写),窗B 轮询读;thinking=true 时渲染三点思考态(text 留空)
 * @author ZHANGYU1507
 * @date 2026-09-21
 */

/** 气泡按钮(REQ-006 确认气泡):id 交给事件总线回传主窗,label 是按钮文案 */
export interface BubbleAction {
  id: string;
  label: string;
}

/** main.ts 写入的气泡载荷;actions 缺省 = 纯文本气泡(无按钮) */
export interface BubblePayload {
  text: string;
  theme: { bg: string; border: string; text: string };
  ts: number;
  actions?: BubbleAction[];
}

/**
 * 构造气泡载荷:长文逐字保留(展示层负责两行滚动),actions 复制一份防调用方后续改数组。
 * @param text    完整气泡文本
 * @param theme   气泡配色
 * @param ts      气泡代际
 * @param actions 可选确认按钮
 * @returns 待原子写入 bubble.json 的载荷
 */
export function buildPayload(
  text: string,
  theme: BubblePayload['theme'],
  ts: number,
  actions?: BubbleAction[],
): BubblePayload {
  const payload: BubblePayload = { text, theme, ts };
  if (actions && actions.length > 0) payload.actions = actions.map((a) => ({ ...a }));
  return payload;
}

/**
 * 形状不符返回 null(轮询路径上坏数据一律跳过,下轮再来)。
 * actions 是可选增量:形状坏只丢 actions 保留气泡——确认气泡没了按钮还能打字「确定」,比整泡失踪强。
 * @param raw bubble.json 原文
 * @returns 合法载荷;坏 JSON/缺字段/类型不符 → null
 */
export function parsePayload(raw: string): BubblePayload | null {
  try {
    const v = JSON.parse(raw) as Partial<BubblePayload>;
    if (typeof v.ts !== 'number' || typeof v.text !== 'string') return null;
    const t = v.theme;
    if (!t || typeof t.bg !== 'string' || typeof t.border !== 'string' || typeof t.text !== 'string') return null;
    const p: BubblePayload = { text: v.text, theme: { bg: t.bg, border: t.border, text: t.text }, ts: v.ts };
    if (Array.isArray(v.actions)) {
      const actions = v.actions.filter(
        (a): a is BubbleAction => typeof a === 'object' && a !== null
          && typeof (a as BubbleAction).id === 'string' && typeof (a as BubbleAction).label === 'string',
      );
      if (actions.length > 0) p.actions = actions;
    }
    return p;
  } catch {
    return null;
  }
}
