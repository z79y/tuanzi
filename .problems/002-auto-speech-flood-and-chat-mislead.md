---
id: 002
title: 自动说话过于频繁 + 聊天期事件气泡误导
first_visit: 2026-09-30
last_visit: 2026-11-20
tags: [自动说话, 气泡, 免打扰, reaction-speech, 说话仲裁, 阈值播报, greet日闸, 说话预算]
commits: [313ad9a]
version: 1.0.0
generated_at: 2026-09-30T12:20:00+08:00
---

## 症状

2026-09-30 用户反馈:团子自动说话有点频繁,自言自语停不下来;聊天(思考转圈)时它也会自动说话,用户把事件台词误当成聊天回答,真正的回答还可能被随后的事件气泡盖掉。

## 病因

五层叠加,全是结构性问题而非单点 bug:

1. **一事件一串话**:dispatchReactions 对事件的每个 reaction 各调一次大脑、各弹一个气泡;升级时 happy+levelup+evolve 三连 = 3 次 LLM 调用 + 3 个气泡 2s 互盖。
2. **session_start 豁免去重**(events.ts 注释「每次开会话都打招呼」):多终端用户一天被喊十几次。
3. **启动排干无合并**:桌面端离线时攒的事件,启动时全量回放,攒 N 个事件说 N 串话。
4. **去重按事件类型各自为政**(EVENT_DEDUP_WINDOW_MS 每类各 60s):写代码与命令失败交替时约 2 句/分。
5. **聊天期无免打扰**:思考锁只锁用户交互,事件气泡照弹;与聊天回话共用气泡窗(bubble.json 覆盖写 + 2s 计时重置)→ 误导 + 回答被盖。

放大器:插件 user 级安装(installed_plugins.json scope=user)+ 事件写全局唯一 `~/.tuanzi/events.jsonl`——**任何项目**的 Claude 会话都在喂团子,频率感知翻倍。

## 检验报告

**检验一:说话触发点全量盘点**
- 检查:通读 main.ts / reaction-speech.ts / events.ts / payload-map.ts / hooks.json
- 结果:自动说话 6 个事件源(session_start/code_written/command_result×2/turn_end/session_end)+ 启动排干;dispatchReactions 逐 reaction 调 brain
- 结论:「频繁」是结构性的,单点修不好,需重新设计说话时机

**检验二:插件作用域**
- 检查:installed_plugins.json(scope=user)、settings.json 启用位、hook-kit.ts 的 TUANZI_DIR
- 结果:全局启用 + 全局唯一事件文件
- 结论:感知范围 = 全项目全会话,需求单据此加重全局节流的必要性

**检验三:聊天期误导通路**
- 检查:main.ts 思考锁注释(「hooks 事件照常进状态机」)+ showBubble 覆盖写 + chat-window.ts 提交即隐藏
- 结果:误导主要发生在「思考转圈期」(聊天窗提交后即隐藏,可见期只是打字窗口)
- 结论:免打扰闸门 = 聊天窗可见 || 思考锁

## 关键检查点

- [ ] 编码事件说话白名单 = sad/levelup/evolve/greet(reaction-speech.ts AUTO_SPEAKING);成功欢呼 happy 不许开口
- [ ] 用户主动动作(feed/pet_click/revive)通常说话,不吃聊天免打扰与预算;2026-11-20 追加例外:害羞期只进记录窗
- [ ] greet 日闸锚「事件前」状态的 lastSessionDay(applyEvent 首日会改写,事后判不了)
- [ ] 一事件一句:SPEECH_PRIORITY = evolve > levelup > revive > sad > greet,大脑只调一次
- [ ] log-only(免打扰/预算压掉)也调大脑——记录窗要词;mute(白名单外/非首日 greet)才完全不调
- [ ] 阈值播报走 detectSettleCrossing:只报下行穿越、一次结算最多一档、leave 压过饥饿档
- [ ] 阈值 60/10、预算 10min 在 DEFAULT_CONFIG;台词在 lines.ts;说话仲裁全收 reaction-speech.ts
- [ ] 新增 config 字段必须同步 types.test.ts 的 DEFAULT_CONFIG 契约锁

## 治疗方案

按需求单 `docs/requirements/REQ-001`(用户裁决:自动说话定位从「情绪陪伴流」改为「工作流通知」,只在需要用户确认/介入时说;事件管线与 XP 数值不动,闭嘴≠白干):

1. **R0 成功欢呼删除**:话柄层白名单,core 数值契约零改动
2. **R1 greet 降档**:每日首次会话才打招呼(复用 lastSessionDay 日闸)
3. **R2 聊天免打扰**:chatBusy → log-only,台词进记录窗不补播
4. **R3 一事件一句**:优先级合并,LLM 调用合并为一次
5. **R4 说话预算 10min**:只约束 greet 与 60 分提醒;告警/里程碑豁免
6. **R5 阈值播报**:饱食下行穿越 60(提醒)/10(求救)+ 喂满 100 喊饱(覆盖进食台词、不调大脑)+ 饿扁 leave;上行静默,穿越只报一次

测试:core settle/lines/types +9 例,desktop reaction-speech 重写 14 例;`npm run prebuild` 全绿(230 例)。
增强项未做(REQ-001 §3.3):E1 启动排干合并、E2 记录窗「自言自语」标签。

**相关病例:**
- [001 聊天记录乱序 + 答非所问](001-chat-log-order-and-silent-fallback.md) — 同属说话通路质量线:001 治「说什么/怎么记」,002 治「什么时候说」

## 就诊历史

### 2026-09-30 首次发现即确诊即治疗
- 用户报「自动说话有点频繁 + 聊天时误导」;盘点全部说话触发点,五层病因确诊
- 需求单 REQ-001 立项,用户逐项裁决:成功欢呼全删、greet 每日首次、长会话欢呼删、阈值播报(下行 60/10 + 喂满 100)、聊天免打扰、一事件一句、10 分钟预算
- TDD 实施 R0–R5(先红 20 例后绿),prebuild 门禁全绿(230 例)
- commit: 313ad9a

### 2026-11-20 追加害羞禁言例外

- 用户裁决「害羞的时候不要说话」：害羞期的 reaction、饥饿/久坐/纪念自动旁路与捏晕吐槽均只进记录窗，不上气泡；原本 mute 的事件仍 mute。
- 用户明确请求的聊天回答、状态查询、设置结果与高危确认不经过害羞禁言，避免挡住必要操作。
- 悬停自身不再弹 HOVER_SHY_LINES；实现与验收口径见 REQ-009 追加裁决。
