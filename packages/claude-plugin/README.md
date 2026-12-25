# @tuanzi/claude-plugin

团子的「感官」——Claude Code 插件,把你的编码活动喂给桌面团子。

## 安装(公开 Marketplace)

```bash
claude plugin marketplace add z79y/tuanzi
claude plugin install tuanzi@tuanzi
```

然后在 Claude Code 中运行 `/tuanzi`。不需要手动构建插件或启动桌面端。

### 首次唤醒

第一次 `/tuanzi` / `tuanzi_wake` 会后台执行:

1. 从 Marketplace 的完整 git 仓库定位桌面源码(也兼容旧版插件子目录布局)。
2. 检查 Rust 与项目依赖;缺 Rust 时通过官方 rustup 安装到当前用户目录,不使用 sudo。
3. 缺依赖时在仓库根执行 `npm install`。
4. 通过既有 `npm run dev` 编译并启动桌面端,确认桌面心跳后才标记 ready。

准备可能需要几分钟。重复唤醒不会启动多份安装任务;进度在 `~/.tuanzi/bootstrap.json`,命令输出与失败原因在 `~/.tuanzi/bootstrap.log`。Node ≥20 与 Git 分别是插件运行和 Marketplace 安装前提。

`tuanzi_wake` 会直接返回检查环境、准备 Rust、安装 npm 依赖、编译桌面端、等待桌面心跳等阶段,以及任务是否仍在后台运行。失败时保留 `failedPhase`、短原因、日志路径和重试提示;再次执行 `/tuanzi` 会复用原锁并跳过已成功的环境准备。

首次桌面心跳确认后,CLI 只展示一次三条轻引导。`~/.tuanzi/activation.json` 保存引导时间、当日编码统计基线与首次激活时间:`ready` 表示当前桌面心跳正常,`activated` 表示 ready 后的真实代码写入或成功构建/测试已被桌面消费。喂食、陪玩、普通命令、状态查询与重复唤醒均不计入;所有观察均留在本机,不上传远程统计。删除 `activation.json` 只会重置首次引导和激活观察,不影响宠物状态。

安装后默认自动唤醒（REQ-019）：SessionStart 会自动拉起桌面端；老终端后续的普通 prompt、工具调用与回合结束也会静默补唤醒，桌面退出后不必重开终端。多个 Claude 终端同时活动时由 `~/.tuanzi/wake.lock` 互斥，只有第一个终端真正拉起，其余 SessionStart 终端收到 `starting` 提示。可在设置窗「功能」页关闭「自动唤醒」，或在 `~/.tuanzi/config.json` 合并 `"autoWake": false` 恢复只手动 `/tuanzi` 唤醒。仅自定义源码位置时才需配置 `"repoPath": "<完整仓库根绝对路径>"`。

## 本地开发安装

```bash
npm run build --workspace @tuanzi/claude-plugin
claude plugin marketplace add <本仓库绝对路径>/packages/claude-plugin
claude plugin install tuanzi@tuanzi-local
```

若命令名有版本漂移,用 Claude Code 里的 `/plugin` 交互命令同等操作。

## 接入 statusline(可选)

**推荐:固定路径启动器(配一次,插件升级免改路径)。** 把 `scripts/statusline-launcher.mjs` 复制到固定位置:

```bash
mkdir -p ~/.claude/tuanzi
cp <插件安装目录>/scripts/statusline-launcher.mjs ~/.claude/tuanzi/statusline.mjs
```

启动器每次自动解析插件缓存里版本号最高的 `statusline.mjs` 执行。向 `~/.claude/settings.json` 顶层合并:

```json
"statusLine": { "type": "command", "command": "node \"$HOME/.claude/tuanzi/statusline.mjs\"" }
```

**或者直接指向插件安装目录**(简单,但路径含版本号,插件升级后需同步修改):

```json
"statusLine": { "type": "command", "command": "node <插件安装目录>/dist/statusline.mjs" }
```

底栏以 `✨ 活跃` 或 `💤 沉睡` 开头，分别表示桌面团子进程存活或未运行；它们不代表 Claude 模型或网络连接状态。`(>_<)` 等表情仍表示健康与心情，完整对照见[根 README 的状态栏说明](../../README.md#claude-状态栏怎么看)。

定时备忘由团子聊天窗或设置窗写入，插件只读 `memos.json`：到期前 5 分钟显示 `⏰ 15:00 喝水`；桌面尚未成功播报的到期事项显示 `⏰ 已到期 喝水`，桌面播报成功后删除该定时备忘并撤下状态栏提醒。

底栏会在团子状态后追加 `🧮 12.3K/1M 1.2%` 这样的 token 段:含义是**最近一次响应时的当前上下文输入 token(普通 input + cache write + cache read)/ 模型上下文窗口 / 已用百分比**,不是全 session 累计消耗。token 段按已用百分比变色：**<60% 绿色、60%–<80% 黄色、≥80% 红色**，不追加额外提示文字。旧版 Claude Code 没有 `context_window` 字段或首次响应前无数据时,自动省略 token 段。

## 功能

- hooks:SessionStart / PostToolUse / Stop / SessionEnd / UserPromptSubmit(喊「团子」触发人格注入)
- MCP 工具:`tuanzi_feed` / `tuanzi_play` / `tuanzi_status` / `tuanzi_wake`
- skill:`/tuanzi` 查看状态、喂食、陪玩、唤醒与首次环境准备

## 工作原理

hooks 只往 `~/.tuanzi/events.jsonl` 追加事件;桌面团子每 5s 排干消费。**插件绝不写 state.json 或 desktop.json。** 唤醒只负责准备源码运行环境并拉起进程;插件私有 `activation.json` 仅保存一次性引导与激活观察的最小事实,不是第二套环境准备状态源。

## 发布更新

`package.json` 与 `.claude-plugin/plugin.json` 的版本必须同步提升;随后重新构建 `dist`、运行全仓门禁和 `claude plugin validate --strict <仓库根>`,再推送 Marketplace 仓库。用户执行:

```bash
claude plugin update tuanzi@tuanzi
```
