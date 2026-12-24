---
id: 006
title: 快捷语录弹层点击不可见(capabilities 缺 set-size + hidden 被 display:flex 压掉)
first_visit: 2026-10-28
last_visit: 2026-10-28
tags: [capabilities, ACL, set-size, hidden, display-flex, 弹层裁切, 权限, chat 窗]
commits: [9745ef9]
version: 1.0.0
generated_at: 2026-10-28T11:10:00+08:00
---

## 症状

2026-10-28 用户回报:「点击闪电按钮 没有弹出选择框」。REQ-010 弹层逻辑单测全绿,真机点 ⚡ 毫无反应。

## 病因

双因叠加,主犯+帮凶:

**主犯:Tauri ACL 拒了 setSize。** 弹层可见性的前提是窗体向下长个(`win.setSize`),但 `capabilities/default.json` 只授了 `allow-set-position` 没授 `allow-set-size`。setSize 的 Promise 被权限系统拒绝(代码 catch 后进 console.warn,用户不可见),列表在 y=56px 以下渲染,窗口只有 56px 高 + `overflow:hidden` —— 弹层被裁在窗外,永远不可见。单测全绿是因为单测注入假 actions,根本没碰真 ACL。

**帮凶:`hidden` 属性被 `display:flex` 压掉。** `#phrase-list` 的 author 样式 `display:flex` 优先级高于 UA 的 `[hidden] { display:none }`,就算窗口长大了,列表也永远关不掉。

## 检验报告

**检验一:弹层逻辑复算**
- 检查:bindQuickPhrases 单测(5 例)全绿,点击链路(钮 → expand → setSize)代码无异常
- 结论:JS 逻辑无罪,嫌疑转向运行时环境

**检验二:窗口权限核查**
- 检查:`src-tauri/capabilities/default.json`
- 结果:permissions 有 `allow-set-position` 无 `allow-set-size` —— setSize 必被 ACL 拒
- 结论:主犯锁定;「弹层画了但窗口没长」与症状完全吻合

**检验三:hidden 语义核查**
- 检查:chat.html `#phrase-list` 样式
- 结果:author `display:flex` 压过 UA `[hidden]` —— 修复主犯后立刻会暴露的第二 bug
- 结论:帮凶锁定,一并治疗

## 关键检查点

- [ ] Tauri 2 窗口/文件系统 API 调用前,先核对 capabilities 是否按 label 授权;权限错误只在 webview console,无用户可见提示
- [ ] 最小权限:按 label 单独授(chat-resize.json 只授 chat),主窗「永不 resize」由权限兜底
- [ ] 用 hidden 属性控制显隐时,元素不得有 author display 规则,或补 `[hidden]{display:none}` 反压
- [ ] 「单测绿但真机不动」优先考虑运行时前提(权限/环境/协议),契约测试把前提锁死

**相关病例:**
- [004 思考期菜单死锁](004-thinking-history-menu-deadlock.md) — 同属「Tauri 平台层的坑」;004 是 IPC 互斥锁,006 是 ACL 权限

## 治疗方案

1. 新增 `src-tauri/capabilities/chat-resize.json`:仅 `chat` 窗授 `core:window:allow-set-size`(最小权限);
2. chat.html 补 `#phrase-list[hidden] { display:none }` 反压规则;
3. 新增契约测试 `chat-resize-capability.test.ts`:chat 有 set-size / main 没有 / chat.html 有反压规则——三个前提锁死。

验证:

- 契约测试红(2 例)→ 绿(3 例);prebuild 全绿(desktop 148 例)
- capabilities 编译期内嵌,需重启桌面端生效(tuanzi_wake restart)

## 就诊历史

### 2026-10-28 用户真机手测即发现
- 「点击闪电按钮 没有弹出选择框」
- 单测全绿 → 转向运行时前提 → capabilities 缺权 + hidden 语义双因锁定
- 最小权限修复 + 反压规则 + 契约测试锁死;重启后待用户复测
