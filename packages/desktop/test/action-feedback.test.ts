/**
 * REQ-018 测试事件到自定义动作的绑定测试；数值 reaction 与表现层动作保持分离。
 * @author Claude
 * @date 2026-11-19
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_ACTION_CONFIG } from '@tuanzi/core';
import { actionForReaction } from '../src/action-feedback';

const custom = { ...DEFAULT_ACTION_CONFIG, testSuccess: 'dance' as const, testFailure: 'bubble' as const };

describe('actionForReaction', () => {
  it('构建/测试成功的 happy 使用成功动作，失败的 sad 使用失败动作', () => {
    expect(actionForReaction({ type: 'command_result', ok: true, kind: 'build_test' }, 'happy', custom)).toBe('dance');
    expect(actionForReaction({ type: 'command_result', ok: false }, 'sad', custom)).toBe('bubble');
  });

  it('普通命令成功、写代码 happy 与升级/进化等附加反应不占用绑定', () => {
    expect(actionForReaction({ type: 'command_result', ok: true }, 'happy', custom)).toBeNull();
    expect(actionForReaction({ type: 'code_written', lines: 30 }, 'happy', custom)).toBeNull();
    expect(actionForReaction({ type: 'command_result', ok: true, kind: 'build_test' }, 'levelup', custom)).toBeNull();
    expect(actionForReaction({ type: 'command_result', ok: false }, 'evolve', custom)).toBeNull();
  });
});
