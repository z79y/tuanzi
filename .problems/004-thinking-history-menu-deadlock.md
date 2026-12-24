---
id: 004
title: 思考期打开记录菜单导致桌面端主线程死锁
first_visit: 2026-10-16
last_visit: 2026-10-16
tags: [卡死, 死锁, 原生菜单, setEnabled, setText, ResourceTable, Tauri, 思考期, 记录窗]
commits: [dad8492]
version: 1.0.1
generated_at: 2026-10-19T10:06:43+08:00
---

## 症状

2026-10-16 用户回报:团子思考中点击右键菜单「记录」后,桌面端整体卡死。进程仍在但宠物不再动画/消费事件,状态与状态行停止更新,只能杀掉旧桌面进程恢复。

## 病因

原生菜单仍处在 popup 事件循环时,思考结束路径调用 `setThinking(false)`,进而实时调用菜单项 `setEnabled`;该请求撞上菜单 IPC/ResourceTable 访问,主线程在 Tauri `ResourceTable` 互斥锁上永久等待。`setFocusing` 的 `setText` 属于同类「菜单打开期实时改原生菜单」风险。

触发组合:

1. 思考期菜单可被打开,且「记录」刻意不吃思考锁(查看记录是调试场景);
2. 思考结束时机不受用户控制,可能正好落在菜单打开/点击期间;
3. `setThinking` 实时调用 `setEnabled`,`setFocusing` 实时调用 `setText`,没有菜单生命周期闸门。

## 检验报告

**检验一:桌面进程与运行文件是否停摆**
- 检查:`ps` + `~/.tuanzi` 文件 mtime + `events.jsonl`
- 结果:旧进程 69155 仍存活;`state.json/statusline.txt` 停在 16:35:23,`chat-log/bubble` 停在 16:35:35;插件仍继续写入 16:37 以后的新事件
- 结论:插件活着,桌面端消费/渲染主通路停摆

**检验二:主线程卡在何处**
- 检查:对旧进程 69155 执行 `sample`
- 结果:主线程 1358 次采样均在 `__psynch_mutexwait`;调用链为菜单 popup 事件循环 → WebKit IPC → `menu::plugin::set_enabled` → `Webview::resources_table` → `ResourceTable mutex`
- 结论:不是渲染高负载,也不是 JS 死循环;是原生菜单状态修改引发的互斥锁死锁

**检验三:代码触发链**
- 检查:`interactions.ts` / `main.ts`
- 结果:`setThinking(false)` 会调用 `interactionUi.setThinking(false)`;后者对 feed/chat/status 实时 `setEnabled`;「记录」菜单项不吃思考锁,思考期可点
- 结论:用户给出的「思考中点记录」与采样死锁点完全吻合

**检验四:TDD 红绿**
- 检查:新增 `test/interactions.test.ts`
- 结果:修复前,菜单打开时调用 `setThinking` 会立即触发 `setEnabled`(红);`setFocusing` 会立即触发 `setText`(红);改为延迟应用后两例转绿
- 结论:测试能复现危险调用时机,并锁住修复行为

## 关键检查点

- [ ] 原生菜单 popup 打开期间,禁止实时 `setEnabled` / `setText` / 重建菜单项
- [ ] 菜单状态统一在「下次打开前」与「本次关闭后」应用,且只应用最新期望态
- [ ] 菜单应用期间保持 `menuOpen=true`,防用户立刻重开造成新的竞态
- [ ] 思考锁仍保留处理函数兜底:即使菜单视觉状态滞后,思考期被禁动作也不能执行
- [ ] 「记录」保持思考期可用,但不能为了修死锁把它一并锁掉

**相关病例:**
- [003 关机指令卡死电脑](003-shutdown-cooperative-freeze.md) — 同属 macOS 桌面通路卡死;003 是系统协作式关机被拦停,004 是应用主线程互斥锁死锁

## 治疗方案

在 `interactions.ts` 增加原生菜单生命周期闸门:

1. `setThinking` / `setFocusing` 只记录期望状态与 dirty 标记,不实时触碰原生菜单;
2. 下次 popup 前先把菜单同步到最新状态,再打开;
3. popup 关闭后,在允许再次打开前吸收打开期间积累的状态变化;
4. 若状态在应用期间继续变化,循环到最新期望态为止;
5. 处理函数中的 `interactionLocked` 早退继续作为最终兜底,视觉置灰不作为唯一防线。

验证:

- 新增 2 例菜单生命周期测试(打开期不实时改菜单,关闭后只应用最新态一次)
- `npm run prebuild` 全绿:60 + 195 + 62 = 317 例
- 运行中的桌面端已热加载 `src/interactions.ts`
- 旧死锁进程已通过 `tuanzi_wake(restart=true)` 替换,新进程恢复正常

## 就诊历史

### 2026-10-16 首次发现即定位即修复
- 用户报告「思考时点击记录,团子卡死」
- 进程/运行文件确认桌面端停摆,原生 sample 锁定 `menu::plugin::set_enabled` → `ResourceTable` 主线程死锁
- 先重启恢复桌面端,再按 TDD 增加菜单生命周期红测试,实施延迟应用修复并全量验证
- commit: dad8492
