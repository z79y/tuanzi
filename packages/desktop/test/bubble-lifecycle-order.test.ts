/**
 * 气泡切换顺序契约(源码级回归):新气泡身份必须先于窗口 show 安装,失败要能恢复旧身份
 * @author ZHANGYU1507
 * @date 2026-10-19
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

describe('showBubble 换泡顺序(病例审查回归)', () => {
  it('activeBubble 在 place/show 的 await 之前安装;catch 分支可恢复进入时的旧身份', () => {
    const src = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    const resolveAt = src.indexOf('bw = await resolveBubbleWindow()');
    const assignAt = src.indexOf('activeBubble = { ts, kind, window: bw }');
    const placeAt = src.indexOf('await placeBubble(bw);');
    const restoreAt = src.indexOf('activeBubble = previousBubble');

    expect(resolveAt).toBeGreaterThan(-1);
    expect(assignAt).toBeGreaterThan(resolveAt);
    expect(assignAt).toBeLessThan(placeAt);
    expect(restoreAt).toBeGreaterThan(assignAt);
  });
});
