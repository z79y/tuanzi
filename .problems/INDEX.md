---
version: 1.5.0
generated_at: 2026-11-19T18:20:00+08:00
---

# 病例索引

| # | 病症 | 关键词 | 诊断概要 | 病例 |
|---|------|--------|----------|------|
| 001 | 聊天记录乱序 + 答非所问 | chat-log, append 竞态, withFallback, 模板兜底, claude-code 超时, PERSONA_PROMPT | 逐行 append 并发乱序 + 嵌套 CLI 间歇超时静默降级模板 + 人格越界编造 | [001-chat-log-order-and-silent-fallback.md](001-chat-log-order-and-silent-fallback.md) |
| 002 | 自动说话过于频繁 + 聊天期误导 | 自动说话, 气泡, 免打扰, reaction-speech, 说话仲裁, 阈值播报, greet 日闸, 说话预算 | 一事件多 reaction 连发 + greet 豁免去重 + 排干回放 + 分类去重各自为政 + 聊天期无免打扰;按 REQ-001 改工作流通知定位(R0–R5) | [002-auto-speech-flood-and-chat-mislead.md](002-auto-speech-flood-and-chat-mislead.md) |
| 003 | 关机指令卡死电脑 | 快捷指令, F6, shutdown, osascript, System Events, pmset, macOS 关机序列 | macOS 协作式关机被挂起的 App 拦停,半关机僵死;裁决:下架关机/重启换「睡眠」(pmset sleepnow) | [003-shutdown-cooperative-freeze.md](003-shutdown-cooperative-freeze.md) |
| 004 | 思考期打开记录菜单导致桌面端主线程死锁 | 卡死, 死锁, 原生菜单, setEnabled, setText, ResourceTable, 思考期, 记录窗 | 菜单打开期实时改原生菜单,撞上 popup IPC 后主线程卡在 Tauri ResourceTable 互斥锁;治疗:菜单状态延迟到打开前/关闭后应用 | [004-thinking-history-menu-deadlock.md](004-thinking-history-menu-deadlock.md) |
| 005 | 巨兽形态顶满视口被裁成「方团子」 | 巨兽, beast, STAGE_PROFILES, 视口裁剪, 相机, 80×80, 形态尺寸 | beast size 1.35 超 80×80 视口半高 1.325,圆球被方窗裁方;治疗:size 改 1.15,视口相容性由参数化测试锁死 | [005-beast-size-overflows-80px-viewport.md](005-beast-size-overflows-80px-viewport.md) |
| 006 | 语录弹层点击不可见 | capabilities, ACL, set-size, hidden, display:flex, 弹层裁切 | setSize 被 ACL 拒(缺 allow-set-size),弹层裁在 56px 窗外;hidden 又被 display:flex 压掉;治疗:chat 专属授 size 权限 + [hidden] 反压,契约测试锁死 | [006-quick-phrases-popup-invisible.md](006-quick-phrases-popup-invisible.md) |
| 007 | 主窗消失留下孤儿进程与无人使用时持续驻留 | 主窗, 孤儿进程, CloseRequested, Destroyed, PID 判活, 自动退出, 活跃会话, 真实互动 | main 消失但隐藏子窗保活,主循环停摆而 PID 判活误报健康;治疗:主窗两类事件退出全应用 + 60 分钟无活跃终端且无真实互动自动退出,异常与进行中操作 veto | [007-main-window-orphan-and-auto-exit.md](007-main-window-orphan-and-auto-exit.md) |
| 008 | 测试成功与失败都没有可见反应 | command_result, PostToolUseFailure, 去重, happy, sad, 气泡延迟, 视觉E2E | 成功失败共用去重 + 失败工具未注册独立钩子 + sad 无本地动画；复诊发现普通 Bash 成功也占构建测试去重，视觉脚本未隔离自定义动作绑定 | [008-command-result-reaction-invisible.md](008-command-result-reaction-invisible.md) |
