/**
 * 事件入口:所有改变状态的动作都过 applyEvent,产出状态 + 反应指令
 * M1:feed/pet_click/revive 本地互动;M2:session_start/code_written/
 * command_result/turn_end/session_end 编码事件 → XP/心情,带分钟级防刷
 * M3:chat 对话事件(分钟级冷却 + 心情)
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import {
  PetState, PetConfig, DEFAULT_CONFIG, Reaction, clamp100, utcDay,
  withDefaults, EVENT_DEDUP_WINDOW_MS,
} from './types';
import { addXp } from './progress';

/** 全部事件集:本地互动事件 + hook 传感器喂入的编码事件 */
export type PetEvent =
  | { type: 'feed' }
  | { type: 'pet_click' }
  | { type: 'revive' }
  | { type: 'chat'; text: string }
  | { type: 'session_start' }
  | { type: 'code_written'; lines: number }
  | { type: 'command_result'; ok: boolean; kind?: 'build_test' }
  | { type: 'turn_end' }
  | { type: 'session_end'; durationMin: number };

export interface EventResult {
  state: PetState;
  reactions: Reaction[];
}

/** 事件来源：本地实时互动没有文件时间戳，排干事件必须使用 events.jsonl 的源时间。 */
export type PetEventSource = 'local' | 'events-jsonl';

/**
 * 判断事件能否进入当前个体的状态与回忆结算。
 * NOTE: 出生下界约束所有带文件源时间的事件；本地实时互动即使时钟回拨也不能被误伤。
 * XP、日报和 journal 必须在调用方共用此前置过滤，不能等 journal 去重后再补拦 XP。
 *
 * @param state 当前个体状态，提供真实 bornAt(ms epoch)
 * @param _event 待结算事件；所有文件事件使用同一下界，不再按类型开例外
 * @param occurredAt 本地当前时间或文件源事件时间(ms epoch)
 * @param source 事件来源
 * @returns false=出生前的任意文件事件，必须零副作用跳过；true=可进入 applyEvent
 */
export function shouldApplyPetEvent(
  state: PetState,
  _event: PetEvent,
  occurredAt: number,
  source: PetEventSource,
): boolean {
  return source === 'local' || occurredAt >= state.bornAt;
}

/**
 * 应用一个事件。
 * 防刷规则:喂食每 UTC 日前 feedDailyLimit 次有效;抚摸有 petCooldownMs 冷却;
 * 同类编码事件 EVENT_DEDUP_WINDOW_MS 内只算一次。
 * gone=true(出走)时除 revive 外全部无效。
 */
export function applyEvent(
  state: PetState,
  event: PetEvent,
  now: number,
  config: PetConfig = DEFAULT_CONFIG,
): EventResult {
  const state0 = withDefaults(state); // M1 旧格式兼容,落地前统一补齐

  if (state0.gone) {
    if (event.type !== 'revive') return { state: state0, reactions: [] };
    const s: PetState = {
      ...state0,
      gone: false,
      leaveCount: state0.leaveCount + 1,
      satiety: config.reviveValue,
      mood: config.reviveValue,
      health: config.reviveValue,
      lastSettledAt: now, // 重置衰减锚点
    };
    return { state: s, reactions: ['revive'] };
  }

  if (event.type === 'feed' || event.type === 'pet_click' || event.type === 'chat') {
    // 走 switch(本地互动事件不去重,它们有自己的限次/冷却)
  } else if (event.type === 'session_start' || event.type === 'revive') {
    // session_start 豁免去重:greet 每次开会话都触发;其 XP 由 lastSessionDay 日闸把关,
    // 分钟级去重对它只会吞掉打招呼(防刷语义不变)
  } else if (event.type === 'command_result' && event.ok && event.kind !== 'build_test') {
    // 普通 Bash 成功无奖励也无动作，不能占用构建测试的成功去重窗口。
    return { state: state0, reactions: [] };
  } else {
    // 编码事件:分钟级防刷;失败使用独立键,不能与成功互相吞掉提醒或开心反馈。
    const dedupKey = event.type === 'command_result' && !event.ok ? 'command_result_failed' : event.type;
    const last = state0.eventDedup[dedupKey];
    if (last !== undefined && now - last < EVENT_DEDUP_WINDOW_MS) {
      return { state: state0, reactions: [] };
    }
  }

  switch (event.type) {
    case 'feed': {
      const day = utcDay(now);
      const s = { ...state0 };
      if (day !== s.lastFedDay) {
        s.lastFedDay = day;
        s.fedCountToday = 0;
      }
      if (s.fedCountToday >= config.feedDailyLimit) {
        return { state: state0, reactions: [] }; // 吃不下了
      }
      s.fedCountToday += 1;
      s.satiety = clamp100(s.satiety + config.feedSatiety);
      return { state: s, reactions: ['eat'] };
    }
    case 'pet_click': {
      if (now - state0.lastPetAt < config.petCooldownMs) {
        return { state: state0, reactions: [] };
      }
      const s: PetState = {
        ...state0,
        mood: clamp100(state0.mood + config.petMood),
        lastPetAt: now,
      };
      return { state: s, reactions: ['happy'] };
    }
    case 'revive':
      return { state: state0, reactions: [] }; // 没出走时叫它是无效的
    case 'chat': {
      if (now - state0.lastChatAt < config.chatCooldownMs) {
        return { state: state0, reactions: [] };
      }
      const s: PetState = {
        ...state0,
        mood: clamp100(state0.mood + config.chatMood),
        lastChatAt: now,
      };
      return { state: s, reactions: ['happy'] };
    }
    case 'session_start': {
      const day = utcDay(now);
      const firstToday = day !== state0.lastSessionDay;
      let s: PetState = { ...state0, eventDedup: { ...state0.eventDedup, session_start: now } };
      const reactions: Reaction[] = ['greet']; // 每次开会话都打招呼
      if (firstToday) {
        const r = addXp({ ...s, lastSessionDay: day }, config.xpSessionStartDaily);
        s = r.state;
        if (r.leveledUp) reactions.push('levelup');
        if (r.evolved) reactions.push('evolve');
      }
      return { state: s, reactions };
    }
    case 'code_written': {
      const xp = Math.min(config.xpCodeMaxPerEvent, Math.floor(event.lines / config.xpCodeLinesPer));
      if (xp <= 0) {
        return { state: { ...state0, eventDedup: { ...state0.eventDedup, code_written: now } }, reactions: [] };
      }
      const r = addXp(
        { ...state0, mood: clamp100(state0.mood + config.codeMood) },
        xp,
        config,
      );
      const reactions: Reaction[] = ['happy'];
      if (r.leveledUp) reactions.push('levelup');
      if (r.evolved) reactions.push('evolve');
      return {
        state: { ...r.state, eventDedup: { ...state0.eventDedup, code_written: now } },
        reactions,
      };
    }
    case 'command_result': {
      const dedupKey = event.ok ? 'command_result' : 'command_result_failed';
      const s: PetState = { ...state0, eventDedup: { ...state0.eventDedup, [dedupKey]: now } };
      if (!event.ok) {
        return { state: { ...s, mood: clamp100(s.mood - config.commandFailMoodCost) }, reactions: ['sad'] };
      }
      if (event.kind === 'build_test') {
        const r = addXp(
          { ...s, mood: clamp100(s.mood + config.buildTestMood) },
          config.xpBuildTest,
          config,
        );
        const reactions: Reaction[] = ['happy'];
        if (r.leveledUp) reactions.push('levelup');
        if (r.evolved) reactions.push('evolve');
        return { state: r.state, reactions };
      }
      return { state: s, reactions: [] };
    }
    case 'turn_end': {
      const r = addXp({ ...state0 }, config.xpTurnEnd);
      const reactions: Reaction[] = [];
      if (r.leveledUp) reactions.push('levelup');
      if (r.evolved) reactions.push('evolve');
      return {
        state: { ...r.state, eventDedup: { ...state0.eventDedup, turn_end: now } },
        reactions,
      };
    }
    case 'session_end': {
      const s: PetState = { ...state0, eventDedup: { ...state0.eventDedup, session_end: now } };
      if (event.durationMin >= config.sessionEndLongMin) {
        const r = addXp(s, config.xpSessionEndLong);
        const reactions: Reaction[] = ['happy'];
        if (r.leveledUp) reactions.push('levelup');
        if (r.evolved) reactions.push('evolve');
        return { state: r.state, reactions };
      }
      return { state: s, reactions: [] };
    }
  }
}
