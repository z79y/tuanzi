/**
 * statusLine 展示格式化:团子状态 + 当前上下文 token 用量(纯函数,无副作用)
 * @author ZHANGYU1507
 * @date 2026-11-09
 */

type JsonObject = Record<string, unknown>;

/** 只接受普通对象;null / 数组 / 原始值统一视为无数据 */
function asObject(value: unknown): JsonObject | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as JsonObject
    : null;
}

/** 读取非负有限数值;字段缺失或形状不符返回 null */
function nonNegativeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * 当前上下文输入 = 普通 input + cache write + cache read;output 不属于上下文输入。
 * 新版直接给 total_input_tokens,旧数据缺该字段时从 current_usage 三项回补。
 */
function contextInputTokens(context: JsonObject): number | null {
  const direct = nonNegativeNumber(context.total_input_tokens);
  if (direct !== null) return direct;
  const usage = asObject(context.current_usage);
  if (!usage) return null;
  const parts = [
    nonNegativeNumber(usage.input_tokens),
    nonNegativeNumber(usage.cache_creation_input_tokens),
    nonNegativeNumber(usage.cache_read_input_tokens),
  ].filter((value): value is number => value !== null);
  return parts.length > 0 ? parts.reduce((sum, value) => sum + value, 0) : null;
}

/**
 * 把 token 数压缩成终端短文本,如 12345 → 12.3K、1000000 → 1M。
 * @param value token 数;非法或负数按 0 展示
 * @returns 紧凑数值文本
 */
export function formatCompactTokens(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0';
  if (value < 1000) return `${Math.round(value)}`;
  const divisor = value >= 1_000_000 ? 1_000_000 : 1000;
  const suffix = value >= 1_000_000 ? 'M' : 'K';
  return `${(value / divisor).toFixed(1).replace(/\.0$/, '')}${suffix}`;
}

/** 百分比最多保留一位小数,避免状态栏被长尾小数撑满 */
function formatPercentage(value: number): string {
  return `${Math.round(value * 10) / 10}`;
}

/**
 * 按上下文占用率返回固定 RGB 前景色：<60% 纯绿，60%–<80% 纯黄，≥80% 纯红。
 * 使用 24-bit 色而非普通 ANSI 色码，避免终端主题把绿色映射成青色或暗色。
 * @param usedPercentage 已用百分比；未知时不着色，避免伪造风险等级
 * @returns ANSI truecolor 转义前缀，空字符串表示保持终端默认色
 */
function contextColor(usedPercentage: number | null): string {
  if (usedPercentage === null) return '';
  if (usedPercentage >= 80) return '\u001b[38;2;255;0;0m';
  if (usedPercentage >= 60) return '\u001b[38;2;255;255;0m';
  return '\u001b[38;2;0;255;0m';
}

/**
 * 生成完整状态行;token 段表示「最近一次响应时的当前上下文」,不是全 session 累计消耗。
 * @param baseStatus   桌面端预渲染的团子状态文本
 * @param payload      Claude Code statusLine stdin JSON
 * @param desktopAwake 桌面进程是否存活；未传入时保持旧版纯状态输出
 * @param memoReminder 已到展示窗口的备忘短提醒；缺省不占状态栏
 * @returns 单行状态栏;无 token 数据时保留唤醒标识、提醒与 baseStatus
 */
export function renderStatusLine(
  baseStatus: string, payload: JsonObject, desktopAwake?: boolean, memoReminder?: string,
): string {
  const base = baseStatus.trim();
  const wakeSegment = desktopAwake === undefined ? '' : desktopAwake ? '✨ 活跃' : '💤 沉睡';
  const reminderSegment = memoReminder?.trim() ?? '';
  const status = [wakeSegment, base].filter(Boolean).join(' · ');
  const context = asObject(payload.context_window);
  if (!context) return [status, reminderSegment].filter(Boolean).join(' · ');

  const inputTokens = contextInputTokens(context);
  const windowSize = nonNegativeNumber(context.context_window_size);
  const usedPercentage = nonNegativeNumber(context.used_percentage)
    ?? (inputTokens !== null && windowSize !== null && windowSize > 0
      ? inputTokens / windowSize * 100
      : null);
  if (inputTokens === null && usedPercentage === null) {
    return [status, reminderSegment].filter(Boolean).join(' · ');
  }

  let tokenSegment = '🧮';
  if (inputTokens !== null) {
    tokenSegment += ` ${formatCompactTokens(inputTokens)}`;
    if (windowSize !== null) tokenSegment += `/${formatCompactTokens(windowSize)}`;
  }
  if (usedPercentage !== null) tokenSegment += ` ${formatPercentage(usedPercentage)}%`;
  // NOTE: 只包裹 token 段并及时复位，避免颜色泄漏到备忘提醒或后续终端输出。
  const color = contextColor(usedPercentage);
  if (color) tokenSegment = `${color}${tokenSegment}\u001b[0m`;
  return [status, tokenSegment, reminderSegment].filter(Boolean).join(' · ');
}
