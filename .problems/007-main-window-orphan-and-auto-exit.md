---
id: 007
title: 主窗消失留下孤儿进程与无人使用时持续驻留
first_visit: 2026-11-16
last_visit: 2026-11-16
tags: [主窗, 孤儿进程, CloseRequested, Destroyed, PID 判活, 自动退出, 活跃会话, 真实互动]
commits: []
version: 1.0.0
generated_at: 2026-11-16T18:00:00+08:00
---

## 症状

用户发现桌面看不到团子。旧桌面二进制 PID 31072 从 2026-11-10 起一直存活，`state.json` 最后结算停在 2026-11-11，插件在 2026-11-16 仍持续追加 `events.jsonl`，但桌面端不再消费。普通 `tuanzi_wake` 因 PID 存活返回 `already`，无法自愈。

## 病因

`tauri.conf.json` 同时创建 main 与默认隐藏的 bubble/chat/history/settings 五个窗口。渲染、状态结算和事件消费全部挂在 main WebView；main 消失而其他隐藏窗口仍存留时，Rust 进程不会自然退出，形成「后台 PID 活着，但团子和主循环都消失」的孤儿状态。

插件 `wake.ts` 只读取 `desktop.json` 并用 `kill(pid, 0)` 判活，没有窗口健康信号，因此把这种状态误判成「已经在桌上」。旧日志不能进一步证明 main 是手动关闭还是 WebView 异常销毁，但两条入口都必须由原生生命周期兜底。

### 自动退出相关的次生问题

1. 桌面读取 sessions 目录时把「目录不存在」与「权限/I/O 失败」都归为 `null`，会阻断自动退出。
2. 嵌套 claude-code 大脑虽在 SessionStart 跳过建档，但 Stop/PostToolUse 仍可经 `touchSession` 重建心跳，使团子自己的 AI 调用伪装成用户活跃终端。
3. UserPromptSubmit 在「没喊团子」早退前没有刷新会话活动，普通 prompt 不能及时证明终端仍活跃。

## 检验报告

**检验一:运行态证据**
- 旧 PID 存活与状态/事件停更同时成立，重启后状态立即结算并消费新事件。
- `main.ts` 的 60 秒结算与 5 秒事件排干都在主窗；`main.rs` 原实现只处理 `RunEvent::Exit`，没有主窗生命周期处理。

**检验二:原生 CloseRequested**
- 通过一次性调试调用直接执行 `appWindow.close()`，捕获 `main CloseRequested → ExitRequested`。
- 结果:进程退出，`desktop.json` 删除。调试代码已删除。

**检验三:原生 Destroyed**
- 通过一次性 Rust 探针对 main 执行原生 `destroy()`，捕获 `main Destroyed → ExitRequested`。
- 结果:进程退出，`desktop.json` 删除。探针已删除，没有向前端授予 `allow-destroy`。

**检验四:最终正式版本**
- 删除全部临时探针与日志后，普通 `tuanzi_wake` 拉起新进程，确认心跳存在、AX 窗口 `tuanzi` 存在且持续运行。
- 自动退出用模拟时间/会话读取测试覆盖，不实际等待 60 分钟。

## 治疗方案

1. `main.rs` 仅对 main 的 `CloseRequested` 先 `prevent_close()` 再 `app.exit(0)`；对 main 的 `Destroyed` 同样 `app.exit(0)`。子窗事件不杀应用，`RunEvent::Exit` 统一清理心跳。
2. 新增 `auto-exit.ts` 纯判定：活跃终端连续为 0、无真实互动、进程启动三个条件分别满 60 分钟才退出；专注/思考/待确认 shell/捏压 veto。
3. 真实互动与久坐活动分离：编码事件、自动动画和光标轮询不续命；喂食、抚摸、复活、聊天、原生手势、菜单/设置/确认操作才刷新互动锚。
4. 手动/自动退出共用幂等 `quitDesktop()`，走正常 Tauri 退出和心跳清理。
5. sessions 目录不存在算确定的 0，读取异常保持 `null` 并清零连续无会话计时；嵌套大脑禁止写心跳，普通 prompt 在宠物称呼判断前刷新用户会话。
6. `autoExitEnabled` 默认 true，设置面板可关闭；新启动和重新开启都有完整 60 分钟宽限期。

## 验证

- `npm run prebuild` 全绿:plugin 10 文件 67 例、core 28 文件 202 例、desktop 29 文件 164 例，共 433 例。
- `cargo test --manifest-path packages/desktop/src-tauri/Cargo.toml`:5 例全绿。
- Rust 生命周期源码契约测试锁定 CloseRequested、Destroyed、子窗不误退与心跳清理。
- 原生 close/destroy 均实际验证进程退出和心跳删除；最终清理版已恢复桌面窗口。

## 关键检查点

- [ ] 主窗消失后不得只剩隐藏子窗与活 PID;CloseRequested 和 Destroyed 都要有回归护栏。
- [ ] 不得把「无会话目录」与「读取失败」混为一谈;未知状态绝不自动退出。
- [ ] 编码事件、自动反应、嵌套大脑不得刷新真实互动或用户会话活跃。
- [ ] 自动退出必须走正常退出链路，不能强杀后遗留 `desktop.json`。
- [ ] 临时 destroy/close 探针验证后必须删除，不为烟测扩大生产 ACL。

## 就诊历史

### 2026-11-16 首次发现并完成根治与自动退出
- 先重启恢复桌面，再按运行态证据定位主窗孤儿进程。
- TDD 覆盖生命周期契约、自动退出边界、会话读取与嵌套大脑心跳。
- 原生 close/destroy 双路径烟测后清理探针，全量门禁通过，普通唤醒恢复正式版本。
