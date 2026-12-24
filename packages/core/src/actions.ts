/**
 * REQ-018 动作库契约：配置归一化、排序与双击动作选择。
 * 只处理表现层偏好，不参与宠物状态、XP 或心情结算。
 * @author Claude
 * @date 2026-11-19
 */

/** 全部动作 ID；设置选项、排序与皮肤分发共用此顺序来源。 */
export const PET_ACTION_IDS = [
  'spin', 'backflip', 'happy', 'sad', 'wiggle',
  'bow', 'dance', 'shy', 'sneeze', 'bubble',
] as const;

export type PetActionId = typeof PET_ACTION_IDS[number];
export type DoubleClickMode = 'sequence' | 'random';

/**
 * 判断本次旋转是否应显示吐槽;动作本体不受台词冷却影响。
 * @param lastShownAt 上次旋转吐槽时间(ms epoch);当前进程尚未说过传 null
 * @param now 本次动作时间(ms epoch)
 * @param cooldownMs 台词冷却时长(ms)
 * @returns 首次或距上次已满冷却时返回 true,时钟回拨与冷却期内返回 false
 */
export function shouldShowSpinLine(lastShownAt: number | null, now: number, cooldownMs: number): boolean {
  return lastShownAt === null || now - lastShownAt >= cooldownMs;
}

/** config.json 的 actions 子树；顺序保留全部动作，不提供隐藏动作开关。 */
export interface ActionPlaygroundConfig {
  doubleClickMode: DoubleClickMode;
  doubleClickOrder: PetActionId[];
  testSuccess: PetActionId;
  testFailure: PetActionId;
}

/** 默认偏好：双击顺序轮换，测试成功连跳、失败垂头。 */
export const DEFAULT_ACTION_CONFIG: ActionPlaygroundConfig = {
  doubleClickMode: 'sequence',
  doubleClickOrder: [...PET_ACTION_IDS],
  testSuccess: 'happy',
  testFailure: 'sad',
};

/** 判断未知配置值是否为受支持动作。 */
export function isPetActionId(value: unknown): value is PetActionId {
  return typeof value === 'string' && (PET_ACTION_IDS as readonly string[]).includes(value);
}

/**
 * 归一化动作顺序：先去重并剔除未知 ID，再按默认顺序补齐缺失项。
 * @param value 来自 config.json 的未知值
 * @returns 含且仅含全部动作的新数组
 */
export function normalizeActionOrder(value: unknown): PetActionId[] {
  const input = Array.isArray(value) ? value : [];
  const chosen = input.filter(isPetActionId);
  const unique = [...new Set(chosen)];
  return [...unique, ...PET_ACTION_IDS.filter((id) => !unique.includes(id))];
}

/**
 * 读取旧版或损坏的 actions 配置，任何非法字段只回退自身，不影响其他偏好。
 * @param value config.json 中的 actions 原始值
 * @returns 可直接运行与保存的完整配置
 */
export function normalizeActionConfig(value: unknown): ActionPlaygroundConfig {
  const raw = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
  return {
    doubleClickMode: raw.doubleClickMode === 'random' ? 'random' : 'sequence',
    doubleClickOrder: normalizeActionOrder(raw.doubleClickOrder),
    testSuccess: isPetActionId(raw.testSuccess) ? raw.testSuccess : DEFAULT_ACTION_CONFIG.testSuccess,
    testFailure: isPetActionId(raw.testFailure) ? raw.testFailure : DEFAULT_ACTION_CONFIG.testFailure,
  };
}

/**
 * 生成一次不可变排序操作。
 *
 * @param order 当前动作顺序
 * @param id 要移动的动作
 * @param direction -1 上移，1 下移
 * @returns 排序后的新数组；越界或未知 ID 时返回等值副本
 */
export function moveAction(
  order: readonly PetActionId[],
  id: PetActionId,
  direction: -1 | 1,
): PetActionId[] {
  const from = order.indexOf(id);
  const to = from + direction;
  const next = [...order];
  if (from < 0 || to < 0 || to >= order.length) return next;
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}

/**
 * 拖拽排序：把 source 放到 target 前；target=null 表示移动到末尾。
 * @param order 当前动作顺序
 * @param source 被拖动动作
 * @param target 插入位置后的动作，null 为末尾
 * @returns 新顺序；未知 ID 或自拖自放返回等值副本
 */
export function moveActionBefore(
  order: readonly PetActionId[],
  source: PetActionId,
  target: PetActionId | null,
): PetActionId[] {
  if (source === target || !order.includes(source)) return [...order];
  const next = order.filter((id) => id !== source);
  const index = target === null ? next.length : next.indexOf(target);
  if (index < 0) return [...order];
  next.splice(index, 0, source);
  return next;
}

/**
 * 选择下一次双击动作。顺序模式循环，随机模式排除上次动作；单项库除外。
 *
 * @param config 已归一化的动作偏好
 * @param lastAction 本次桌面运行中的上一动作；启动时传 null
 * @param rng 0(含)～1(不含) 随机源，测试注入确定值
 * @returns 本次要播放的动作
 */
export function nextDoubleClickAction(
  config: ActionPlaygroundConfig,
  lastAction: PetActionId | null,
  rng: () => number = Math.random,
): PetActionId {
  const order = config.doubleClickOrder.length > 0 ? config.doubleClickOrder : DEFAULT_ACTION_CONFIG.doubleClickOrder;
  if (config.doubleClickMode === 'sequence') {
    const index = lastAction === null ? -1 : order.indexOf(lastAction);
    return order[(index + 1) % order.length]!;
  }
  const candidates = order.filter((id) => id !== lastAction);
  const pool = candidates.length > 0 ? candidates : order;
  const sampled = rng();
  const unit = Number.isFinite(sampled) ? Math.min(0.999999999, Math.max(0, sampled)) : 0;
  return pool[Math.floor(unit * pool.length)]!;
}
