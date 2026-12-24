---
id: 003
title: 关机指令卡死电脑(macOS 协作式关机被挂起的 App 拦停)
first_visit: 2026-09-30
last_visit: 2026-09-30
tags: [快捷指令, F6, shutdown, osascript, System Events, macOS 关机序列, pmset]
commits: [3a16c15]
version: 1.1.0
generated_at: 2026-10-16T17:03:02+08:00
---

## 症状

2026-09-30 用户点了团子菜单「⚡ 快捷 → 关机 ⏻」(两段确认后执行),电脑卡死在半关机状态,只能强制关机。chat-log 里连一句关机台词都没留下——系统开始拆桌面环境时,写入已来不及落盘。

## 病因

1. **macOS 协作式关机天生可被拦停**:`osascript tell System Events to shut down` 不是按电源键,而是挨个请 App 退出;任一 App 挂住(终端跑着进程弹确认框 / tauri dev 的子进程树),整个关机序列僵死在半路 = 用户看到的「卡死」。
2. **实现无保护**:run_shortcut 的 osascript 无超时、无 TCC 自动化授权预检;序列一旦启动,失败台词也没有机会写(chat-log 零记录)。
3. **设计层面**:桌面宠物没有干净的无 sudo 关机 API。二次确认防的是误触,防不了系统行为本身。用户在 REQ-001 讨论前(9-29)就说过「关机先不用开展」,请回来时低估了这条系统风险。

## 检验报告

**检验一:事发时的台词序列**
- 检查:`tail ~/.tuanzi/chat-log.jsonl`
- 结果:最后一行停在 14:59 的锁屏应答,关机 ack/确认台词零记录
- 结论:关机序列启动后写盘通道随桌面环境一起被拆,佐证「系统级卡死」而非应用层 bug

**检验二:锁屏对照组**
- 检查:chat-log 里两次「好嘞,锁屏啦!」(pmset displaysleepnow)均无失败台词
- 结论:pmset 通路健康;卡死特属于 System Events 关机序列

**检验三:无 sudo 关机 API 调研**
- 检查:CGSession(macOS 26 已移除)/ pmset sleepnow·displaysleepnow(仅睡眠)/ shutdown 需 sudo / System Events shut down(协作式,本案元凶)
- 结论:macOS 没有「应用可直接调用的、不可被拦停的真关机」

## 关键检查点

- [ ] 指令白名单(SHORTCUT_ACTIONS)只放「可恢复/无害」动作;不可恢复的系统级动作一律不进
- [ ] pmset sleepnow/displaysleepnow 可恢复(按键唤醒);System Events 的 shut down/restart 不许回来
- [ ] 新增系统级指令前先问:「这个操作被系统半路拦下时,用户看到的是什么?」
- [ ] 用户对「先不用开展」的功能重启时,重估当初被搁置的风险原因

**相关病例:**
- [004 思考期打开记录菜单导致桌面端主线程死锁](004-thinking-history-menu-deadlock.md) — 同属 macOS 桌面通路卡死;003 是系统协作式关机被拦停,004 是应用主线程互斥锁死锁

## 治疗方案

用户裁决:**下架关机/重启,换成「睡眠」**(`pmset sleepnow`,可恢复、不会被卡死)。
团子敢哄电脑睡觉,不敢按电源键——人格上成立。

1. core shortcuts.ts:shutdown/restart 移除,sleep 加入;HIGH_RISK_ACTIONS/isConfirmText 二次确认链路整体拆除(YAGNI)
2. Rust run_shortcut:删 osascript 两支,加 `"sleep" => pmset sleepnow`;契约测试经 RUST_SHORTCUT_ACTIONS 自动跟随
3. 菜单 ⚡:关机/重启两段确认项换成「睡眠 😴」;armedMenuItem 拆除
4. main.ts:pendingShortcut 确认流、CLI 高危拒办分支拆除
5. 台词:应答加「哄电脑睡觉啦……晚安!」;删确认/拒办两句
6. 「关机」「重启」文本落空当聊天(matchShortcut 不再命中,测试锁死)

门禁:prebuild 全绿(276 例)+ cargo check。

## 就诊历史

### 2026-09-30 首次发现即下架
- 用户点关机后电脑卡死,强制关机后回报;取证(chat-log 零关机台词)+ 系统调研确诊
- 用户裁决下架关机/重启换睡眠;当日实施,门禁全绿
- commit: 3a16c15
