# REQ-019 自动唤醒设置开关与多终端防双开

- 类型:新功能 + 可靠性加固
- 状态:已实施(待真机目检)
- 涉及:设置窗(窗D)功能页 / 插件 SessionStart 唤醒 / `~/.tuanzi/wake.lock`

## 背景

`autoWake` 配置早已存在,但只能手改 `~/.tuanzi/config.json`,设置窗没有入口;
且桌面从 `npm run dev` 拉起到写出 `desktop.json` 心跳存在空窗(几秒到几分钟),
空窗期内每个新开的 Claude 终端都会判定「桌面没在跑」而重复拉起,
可能双开桌面、破坏 `state.json` 桌面单写者红线。

## 裁决记录(用户原话即验收口径)

1. 「自动唤醒的设置应该在菜单的设置里可以开启关闭,如果设置自动唤醒了 需要注意同时打开多个claude终端的问题」
   → 设置窗必须有开关;多终端同时打开不得重复拉起桌面。
2. 「安装团子插件时默认自动唤醒」
   → `autoWake` 缺省改为 `true`;缺字段/坏值的旧配置同样按开启处理,不静默失效。
3. 「团子为什么才被唤醒 另一个终端一直在工作呀」「那补上这个功能吧」(2026-12-03)
   → 已建立会话的普通 prompt、PostToolUse/PostToolUseFailure、Stop 活动也必须补唤醒;
   桌面退出后老终端无需重开,继续工作即可重新拉起,且不得破坏多终端防双开与嵌套大脑自激闸。

## 方案

### 设置窗开关

- 功能页新增「自动唤醒」卡片(默认开启,hint 说明多终端只拉起一只)。
- 走既有 `config-patch` 链路:`FeatureConfigPatch.autoWake` → 主窗 `mergeFeatureConfigPatch` → `config.json`(桌面单写者)。
- `FeatureSnapshot` 新增 `autoWake.enabled`,勾选态只以主窗快照为准,差异渲染不回写未变字段。

### 多终端互斥(wake.lock)

- 新增 `~/.tuanzi/wake.lock`(插件 wake 单写):`{pid, startedAt, token, mode}`;`mode` 缺省按 ensure 兼容旧锁。
- `ensure` 在普通 spawn 分支(无需 bootstrap 时)必须先领锁:
  - 领锁失败 = 另一终端正在拉起 → 返回新结果 `starting`,不再 spawn;
  - 领锁后、spawn 前复核 ownership,被 restart 接管则放弃拉起。
- 同步 spawn 失败立即释放锁,允许下一终端重试;未交接的残留锁 TTL 10 分钟后可按 stale 回收。
- spawn 成功后由 `wake.lock.launcher` 记录 `{token,pid}`,把锁的活性锚交给长命 `npm run dev` 子进程:
  - 子进程仍活着时不受 TTL 限制,超长编译也不得双开;子进程消失且桌面无心跳时允许立即回收重试。
  - 未交接的新锁与旧版锁仍按 10 分钟 TTL 兜底;旁车 token 与当前锁不匹配时不得参与判活。
- `restart` 先取得唯一重启权再杀树:桌面已确认在跑时可原子接管旧 ensure;桌面未运行且另一个拉起仍活着时返回 `starting`。
  多个 restart 同时执行由锁模式与回收守卫保证只有一个赢家;杀树或 spawn 失败均释放本次锁。
- 显式 `/tuanzi` restart 对旧桌面保持强制重启;只有另一个进行中的启动需要让路,启动完成后可再次 restart。
- 原子领取与 stale 回收复用 bootstrap.lock 已验证的 wx + 回收守卫 + quarantine 模式。
- 设置页切换 `autoWake` 只控制后续 SessionStart 与老终端活动是否调用 wake,不直接清锁;活锁被错误清理反而会制造双开窗口。
- `WakeResult` 新增 `starting`;`WAKE_TOOL_LINES` 与 SessionStart 上下文(`WAKE_PEER_STARTING_HINT`)分别给出对应文案。

### 老终端活动补唤醒

- 新增 `activity-wake.ts`:真实会话活动后只读 `config.json`,`autoWake=true` 时复用 `wakeDesktop` 幂等拉起;所有失败静默,不阻塞原 hook。
- `UserPromptSubmit` 在「是否喊团子」判断前接入,普通 prompt 也算活动;`PostToolUse/PostToolUseFailure` 与 `Stop` 在刷新会话心跳后接入。
- 无 `session_id` 或 `TUANZI_BRAIN_CALL=1` 时不触发,避免残缺 hook 与嵌套大脑自激;唤醒过程不写 `state.json`、`desktop.json` 或配置。
- 活动入口不新增唤醒状态文件;进程身份核验、bootstrap 准备与 `wake.lock` 防双开全部沿用 `wakeDesktop` 单一实现。

### 默认开启

- `DEFAULT_TUANZI_CONFIG.autoWake = true`;`parseConfig` 缺省/坏值回落 `true`。
- 关闭途径:设置窗开关,或 config.json 显式 `"autoWake": false`。

## 验收

- [x] 设置窗功能页可开关自动唤醒,落盘 config.json 且不影响其他配置项(单测)。
- [x] 多终端并发 SessionStart:第一次 spawned,后续 starting,wake.log 只有一行 spawn 记录(单测 + bundle 冒烟)。
- [x] spawn 失败释放锁可重试;未交接的超龄/损坏锁可回收;已交接活锁超 TTL 仍防双开,死锁立即回收(单测)。
- [x] 两个独立进程同时 ensure / restart 均只有一个赢家;启动中 restart 让路,桌面在跑时 restart 可接管(单测)。
- [x] config.json 缺失时 autoWake 默认 true;显式 false 不拉起(bundle 冒烟)。
- [x] 老终端普通 prompt、PostToolUse、Stop 在桌面退出后均可补拉起;显式 false、无会话 ID、嵌套大脑不拉起(bundle 冒烟)。
- [ ] 真机目检:设置窗开关即时生效;同时开两个 Claude 终端只出现一只团子。
- [ ] 真机目检:桌面退出后不重启老终端,继续发 prompt / 跑工具可重新出现一只团子。

## 影响文件

- `packages/core/src/config.ts`(默认值)/ `lines.ts`(starting 文案与提示)
- `packages/claude-plugin/src/wake-lock.ts`(新增)/ `wake.ts` / `session-start.ts` / `activity-wake.ts`(活动补唤醒)
- `packages/claude-plugin/src/user-prompt-submit.ts` / `post-tool-use.ts` / `stop.ts`(真实活动入口)
- `packages/desktop/settings.html` / `src/settings-window.ts` / `settings-model.ts` / `settings-view.ts` / `window-bus.ts` / `main.ts`
- 测试:`wake.test.ts` / `wake-lock.test.ts`(新增)/ `bundle-smoke.test.ts` / `config-read.test.ts` / `settings-model.test.ts` / `settings-view.test.ts`
