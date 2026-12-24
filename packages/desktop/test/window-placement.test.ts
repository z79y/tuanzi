/**
 * 桌面子窗屏幕边界适配回归：负坐标显示器、右/下边缘与超大窗口。
 * @author Claude
 * @date 2026-12-08
 */
import { describe, expect, it } from 'vitest';
import { clampToArea } from '../src/window-placement';

describe('桌面子窗屏幕边界适配', () => {
  it('保留左侧显示器的合法负坐标，不再强制跳到主屏原点', () => {
    const leftMonitor = { x: -2560, y: 0, width: 2560, height: 1440 };
    expect(clampToArea(
      { x: -400, y: 200 },
      { width: 280, height: 56 },
      leftMonitor,
    )).toEqual({ x: -400, y: 200 });
  });

  it('上方显示器的负 y 坐标同样保留', () => {
    const topMonitor = { x: 0, y: -1440, width: 2560, height: 1440 };
    expect(clampToArea(
      { x: 300, y: -600 },
      { width: 420, height: 560 },
      topMonitor,
    )).toEqual({ x: 300, y: -600 });
  });

  it('按窗口完整尺寸钳住右缘与下缘，覆盖气泡和语录展开场景', () => {
    const monitor = { x: 0, y: 0, width: 2560, height: 800 };
    expect(clampToArea(
      { x: 2500, y: 744 },
      { width: 300, height: 260 },
      monitor,
    )).toEqual({ x: 2260, y: 540 });
  });

  it('窗口大于显示器时锚定显示器起点，避免双轴钳位互相抵消', () => {
    const monitor = { x: -100, y: 50, width: 300, height: 400 };
    expect(clampToArea(
      { x: 500, y: 800 },
      { width: 420, height: 560 },
      monitor,
    )).toEqual({ x: -100, y: 50 });
  });
});
