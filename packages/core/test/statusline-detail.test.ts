/**
 * formatStatusDetail:MCP/skill 用的多字段状态文案
 * @author ZHANGYU1507
 * @date 2026-09-19
 */
import { describe, it, expect } from 'vitest';
import { newPet } from '../src/types';
import { formatStatusDetail } from '../src/statusline';

it('含状态行 + 四维明细 + 等级 XP', () => {
  const s = { ...newPet('团子', 0), satiety: 64, mood: 72, xp: 87 };
  const line = formatStatusDetail(s);
  expect(line).toContain('团子');
  expect(line).toContain('🍙64');
  expect(line).toContain('😊72');
  expect(line).toContain('❤️100');
  expect(line).toContain('Lv.0');
  expect(line).toContain('XP.87');
});
