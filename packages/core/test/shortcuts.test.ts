/**
 * 快捷指令识别(F6):白名单枚举 + R6 同款保守(拿不准当聊天,绝不乱执行)。
 * 称呼前缀/请求语/语气词先归一,再精确匹配;高危 = shutdown/restart。
 * @author ZHANGYU1507
 * @date 2026-09-30
 */
import { describe, it, expect } from 'vitest';
import {
  matchShortcut, matchOpenAppTarget, parseShortcutLine,
} from '../src/shortcuts';

const APPS: Record<string, string> = { 微信: 'WeChat', 浏览器: 'Safari' };

describe('matchShortcut(白名单识别)', () => {
  it('锁屏各形态(称呼/请求语/语气词归一)', () => {
    expect(matchShortcut('锁屏')).toEqual({ action: 'lock_screen' });
    expect(matchShortcut('锁个屏')).toEqual({ action: 'lock_screen' });
    expect(matchShortcut('团子,帮我锁屏。')).toEqual({ action: 'lock_screen' });
    expect(matchShortcut('tuanzi 锁屏')).toEqual({ action: 'lock_screen' });
  });

  it('哄电脑睡觉(病例 003:关机/重启已下架,换成可恢复的睡眠)', () => {
    expect(matchShortcut('睡眠')).toEqual({ action: 'sleep' });
    expect(matchShortcut('睡觉')).toEqual({ action: 'sleep' });
    expect(matchShortcut('哄电脑睡觉')).toEqual({ action: 'sleep' });
    expect(matchShortcut('睡个觉')).toEqual({ action: 'sleep' });
  });

  it('关机/重启不再是指令(落空当聊天;协作式关机会被挂起的 App 卡死)', () => {
    expect(matchShortcut('关机')).toBeNull();
    expect(matchShortcut('重启')).toBeNull();
    expect(matchShortcut('关机吧')).toBeNull();
  });

  it('团子设置 / 足迹 / 系统设置(系统设置先于设置,防截胡)', () => {
    expect(matchShortcut('打开设置')).toEqual({ action: 'open_settings' });
    expect(matchShortcut('设置')).toEqual({ action: 'open_settings' });
    expect(matchShortcut('看看足迹')).toEqual({ action: 'open_history' });
    expect(matchShortcut('打开团子足迹')).toEqual({ action: 'open_history' });
    expect(matchShortcut('看看记录')).toEqual({ action: 'open_history' });
    expect(matchShortcut('打开聊天记录')).toEqual({ action: 'open_history' });
    expect(matchShortcut('打开系统设置')).toEqual({ action: 'open_system_settings' });
    expect(matchShortcut('系统偏好设置')).toEqual({ action: 'open_system_settings' });
  });

  it('打开 App:昵称精确命中 / 动词+昵称;没配白名单不认识', () => {
    expect(matchShortcut('微信', APPS)).toEqual({ action: 'open_app', appId: '微信', appName: 'WeChat' });
    expect(matchShortcut('打开微信', APPS)).toEqual({ action: 'open_app', appId: '微信', appName: 'WeChat' });
    expect(matchShortcut('打开微信')).toBeNull();
  });

  it('拿不准当聊天(R6):技术讨论/问句/闲聊/空串不命中', () => {
    expect(matchShortcut('锁屏是怎么实现的')).toBeNull();
    expect(matchShortcut('你会关机吗')).toBeNull();
    expect(matchShortcut('今天心情不好')).toBeNull();
    expect(matchShortcut('')).toBeNull();
  });
});

describe('matchOpenAppTarget(CLI 通路粗识别:提取目标,白名单校验归桌面)', () => {
  it('打开X 提取 X;光杆动词/超长目标不算', () => {
    expect(matchOpenAppTarget('打开微信')).toBe('微信');
    expect(matchOpenAppTarget('团子 启动终端')).toBe('终端');
    expect(matchOpenAppTarget('打开')).toBeNull();
    // 目标 >20 字不算(构造 21 字,不再手数)
    expect(matchOpenAppTarget(`打开${'长'.repeat(21)}`)).toBeNull();
    expect(matchOpenAppTarget(`打开${'微'.repeat(20)}`)).not.toBeNull(); // 恰好 20 字放行
  });
});

describe('parseShortcutLine(shortcuts.jsonl 行解析:白名单校验,脏行 null)', () => {
  it('合法行解析(含/不含 target)', () => {
    expect(parseShortcutLine(JSON.stringify({ type: 'shortcut_request', ts: 1, meta: { action: 'lock_screen' } })))
      .toEqual({ action: 'lock_screen', ts: 1, target: undefined });
    expect(parseShortcutLine(JSON.stringify({ type: 'shortcut_request', ts: 2, meta: { action: 'open_app', target: '微信' } })))
      .toEqual({ action: 'open_app', ts: 2, target: '微信' });
  });
  it('未知 action / 事件行 / 脏行 → null', () => {
    expect(parseShortcutLine(JSON.stringify({ type: 'shortcut_request', ts: 1, meta: { action: 'rm_rf' } }))).toBeNull();
    expect(parseShortcutLine(JSON.stringify({ type: 'feed', ts: 1 }))).toBeNull();
    expect(parseShortcutLine('烂掉了')).toBeNull();
  });
});
