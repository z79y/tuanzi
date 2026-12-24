/**
 * 桌面子窗逻辑像素定位：在包含负坐标的显示器区域内约束窗口完整可见。
 * 纯函数不依赖 Tauri，供主窗统一放置与聊天窗展开复用。
 * @author Claude
 * @date 2026-12-08
 */

/** 逻辑像素坐标；macOS 左侧或上方扩展屏可能为负数。 */
export interface LogicalPoint {
  /** 水平逻辑像素坐标 */
  x: number;
  /** 垂直逻辑像素坐标 */
  y: number;
}

/** 窗口或显示器的逻辑像素尺寸。 */
export interface LogicalSize {
  /** 宽度（逻辑像素） */
  width: number;
  /** 高度（逻辑像素） */
  height: number;
}

/** 显示器工作区，已排除菜单栏、程序坞或任务栏。 */
export interface LogicalArea extends LogicalPoint, LogicalSize {}

/**
 * 在单轴上约束窗口位置；窗口不短于屏幕时锚定起点，避免起终点反向钳位。
 * @param position 期望窗口起点（逻辑像素）
 * @param windowLength 窗口在该轴上的长度（逻辑像素）
 * @param areaStart 显示器区域起点（逻辑像素，可为负数）
 * @param areaLength 显示器区域长度（逻辑像素）
 * @returns 能最大化保留窗口可见面积的位置
 */
function clampAxis(position: number, windowLength: number, areaStart: number, areaLength: number): number {
  if (windowLength >= areaLength) return areaStart;
  return Math.min(Math.max(position, areaStart), areaStart + areaLength - windowLength);
}

/**
 * 将窗口约束进指定显示器区域；不得在结果上再与 0 取大，否则负坐标扩展屏会跳屏。
 * @param position 期望窗口左上角（逻辑像素）
 * @param size 窗口完整尺寸（逻辑像素）
 * @param area 当前显示器区域（逻辑像素）
 * @returns 与期望位置最接近且窗口完整可见的左上角
 */
export function clampToArea(position: LogicalPoint, size: LogicalSize, area: LogicalArea): LogicalPoint {
  return {
    x: clampAxis(position.x, size.width, area.x, area.width),
    y: clampAxis(position.y, size.height, area.y, area.height),
  };
}
