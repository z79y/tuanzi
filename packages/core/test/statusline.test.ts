/**
 * formatStatusLine 单测:CLI 状态栏文案格式化
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { describe, it, expect } from 'vitest';
import { newPet } from '../src/types';
import { formatStatusLine } from '../src/statusline';

const base = { ...newPet('团子', 0), level: 3 };

describe('formatStatusLine', () => {
  it('常态:mood 72 ≥ 60 开心脸 + 等级 + 三心 + 饱食读数', () => {
    expect(formatStatusLine({ ...base, satiety: 64, mood: 72, health: 100 }))
      .toBe('(´ω`)～ 团子 Lv.3 ♥♥♥ 🍙64');
  });
  it('心情高:开心脸', () => {
    expect(formatStatusLine({ ...base, mood: 90 })).toContain('(´ω`)～');
  });
  it('开心阈值与 desktop 对齐:mood 60 即笑脸', () => {
    expect(formatStatusLine({ ...newPet('x', 0), mood: 60 })).toContain('(´ω`)');
    expect(formatStatusLine({ ...newPet('x', 0), mood: 59 })).toContain('(・-・)');
  });
  it('心情低:哭脸', () => {
    expect(formatStatusLine({ ...base, mood: 10 })).toContain('(;_;)～');
  });
  it('生病(health<50):难受脸 + 心数减少', () => {
    expect(formatStatusLine({ ...base, health: 40 })).toContain('(>_<)～');
    expect(formatStatusLine({ ...base, health: 40 })).toContain('♥♥');
  });
  it('0 血:0 心,不虚报一颗', () => {
    const line = formatStatusLine({ ...base, health: 0 });
    expect(line).not.toContain('♥');
    expect(line).toBe('(>_<)～ 团子 Lv.3 🍙100');
  });
  it('饿扁:只显示饿扁文案', () => {
    expect(formatStatusLine({ ...base, gone: true })).toBe('(×_×)～ 团子饿扁了…戳它喂口饭');
  });
});
