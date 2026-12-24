---
id: 008
title: 测试成功与失败都没有可见反应
first_visit: 2026-11-19
last_visit: 2026-11-20
tags: [command_result, PostToolUseFailure, 去重, happy, sad, 气泡延迟, 视觉E2E]
commits: []
version: 1.0.0
generated_at: 2026-11-19T18:20:00+08:00
---

## 症状

用户分别运行成功与失败测试后反馈：「团子没反应 成功失败都没看到反应」。状态中曾出现成功 XP，但本体反馈短促；失败反应则未出现。

## 病因

三层问题叠加，不能只修其中一层（2026-11-20 复诊新增第 4 层）：

1. **成功/失败共用去重键**：`command_result` 的一分钟窗口把随后发生的另一结果吞掉；失败后成功或成功后失败都没有 reaction。
2. **失败工具不走 PostToolUse**：当前 Claude Code 将失败工具发送到 `PostToolUseFailure`，插件只注册 `PostToolUse`，因此失败 Bash 根本没有进入事件总线。若仅复用入口而不看 `hook_event_name`，缺失的 `tool_response` 又会被缺省成退出码 0。
3. **表现层太弱且依赖异步台词**：成功 happy 只有约半秒的一跳；sad 没有本体动画，气泡还要等大脑异步返回，状态变化不等于用户能看见。
4. **普通 Bash 成功占用构建测试去重**：无奖励、无动画的普通成功也写 `command_result` 时间；随后 60 秒内的构建测试成功被去重，XP 与动作一起被吞。

## 检验报告

- 核心回归先红：成功后 1 秒失败无 sad，失败后 1 秒成功无 happy；happy 首次落地后没有第二跳。
- 真实失败命令后无 `command_result_failed`；本机 CLI 明确列出 `PostToolUseFailure = Run after tool fails`。
- 插件三层回归先红：失败事件名被误判 ok=true、hooks.json 未注册失败事件、dist 冒烟同样误判。
- 真实窗口 PNG 验收不读动作日志：成功测量主体中心向上位移，失败测量主体高度收缩。

## 治疗方案

1. `EventDedupKey` 增加 `command_result_failed`，成功与失败分别去重；连续同类结果仍受一分钟防刷。
2. hooks.json 注册 `PostToolUseFailure: Bash`，复用 post-tool-use 入口；payload 按 `hook_event_name` 强制失败，绝不缺省成成功。
3. happy 落地后自动续第二跳；sad 新增 1.6 秒本地垂头、闭眼、轻压动作，不等气泡文案。
4. 已安装本地目录插件由 CLI 确认：修改在下一会话或 `/reload-plugins` 后生效，当前会话不重载钩子表。
5. 真实视觉 E2E 同时覆盖成功上跳与失败垂头；测试使用隔离 HOME，只结束测试 PID。
6. 普通 Bash 成功在进入去重前直接零副作用返回，不再占用 `command_result`；新增「普通成功后 1 秒跑测试仍 +3 XP 且 happy」红绿回归。
7. 视觉 E2E 的隔离配置固定默认成功连跳 / 失败垂头，避免真实用户的自定义动作绑定让默认场景误报；真实配置不改。

## 关键检查点

- [x] 成功/失败交叉不互吞，连续失败仍去重
- [x] PostToolUseFailure 无 tool_response 也产生 ok=false
- [x] 成功两跳、失败垂头均有场景测试与真实窗口像素证据
- [x] 全仓验收 6/6 通过；视觉报告见 artifacts/visual-e2e

## 就诊历史

### 2026-11-19 首次发现即分层修复

- 先修去重与两跳，真实演示发现失败仍未入总线，继续定位到缺失失败钩子。
- 失败事件结算后又发现 sad 无本地动作，补即时动画与截图像素断言，避免以状态变化冒充用户可见。
- 同期 REQ-018 将成功/失败动作改为用户可配置绑定，默认仍保持开心连跳 / 垂头丧气。

### 2026-11-20 复诊：普通命令占用去重 + 自定义动作污染视觉断言

- 用户连续运行成功用例仍看不到动作；状态证明测试事件已结算，完整真实连拍也抓到了自定义「吐泡泡」，不能把短动画漏看误判为事件未发出。
- 新红测试确认：普通 Bash 成功后 1 秒跑构建测试，XP 仍为 0；根因是普通成功也写成功去重时间。修复为普通成功零副作用直接返回，红测试转绿。
- 视觉脚本复制真实 `config.json` 后仍按默认动作断言，自定义 `testSuccess=bubble` 导致假 FAIL；隔离副本固定默认绑定后，真实视觉 E2E 恢复 PASS。
- 验证：全仓 `npm run prebuild` 通过（664 项），`npm run test:visual` 通过；报告 `artifacts/visual-e2e/1795147686106/report.md`，泡泡截图证据 `artifacts/visual-e2e/1795146876998/build-after-29.png`。
