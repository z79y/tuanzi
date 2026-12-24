# REQ-012 插件公开发布与首次唤醒自动准备环境

## 1. 裁决记录(用户原话 = 验收口径)

2026-11-17 用户原话:

- 「使用这个的一般的用户都是程序员……直接安装插件 第一次唤醒团子时检查环境 如果环境不行就自动安装 编译这种」——用户只安装 Claude Code 插件;首次 `/tuanzi` / `tuanzi_wake` 自动检查并准备桌面端运行环境,不要求手动启动桌面端。
- 「除了这个我想保持现状 其他的都接受」——保留 Tauri 桌面端与 `npm run dev` 运行架构,不制作独立桌面安装包;其余公开发布准备项接受。

2026-11-23 发布边界裁决:

- 桌面端继续从完整源码编译预览,不制作或分发 DMG 等独立安装包。`tauri.conf.json` 使用 `com.tuanzi.desktop` 作为标识,`bundle.active=false` 是这一分发选择的有意配置,不是遗漏。
- macOS CI 的确定方案为锁定依赖安装、全量验收、重建产物一致性检查、Rust 格式 / Clippy / 依赖审计、npm 全依赖审计与真实 release 构建;真实视觉 E2E 因屏幕录制和辅助功能权限仍留在本机桌面会话。

## 2. 确认方案

- 在仓库根目录提供公开 `.claude-plugin/marketplace.json`,插件源码仍位于 `packages/claude-plugin`。
- 插件 hooks / MCP / bootstrap 的 esbuild 产物随插件分发,用户不需要在插件目录手动构建。
- Marketplace 的 git 仓库包含完整 monorepo;首次唤醒从 `known_marketplaces.json` 找到仓库根,兼容旧版插件子目录与新版仓库根两种 `installLocation`。
- 缺 Rust 时通过官方 rustup 安装到当前用户目录(不 sudo);缺 npm 依赖时在仓库根执行 `npm install`;随后 detached 启动既有 `npm run dev`,由其完成 Rust 编译。
- 准备过程后台执行,状态写 `~/.tuanzi/bootstrap.json`,命令输出写 `~/.tuanzi/bootstrap.log`;锁文件防止重复安装。失败明说日志位置,不静默谎称已启动。
- Node 是插件运行前提,git 是 Marketplace 安装前提;不静默执行需要管理员权限的系统修改。

## 3. 验收清单

- [x] 用户只需添加 Marketplace、安装插件,然后 `/tuanzi`;无手动桌面启动步骤。
- [x] 首次唤醒自动补齐 Rust / npm 依赖并后台编译;重复唤醒不会并发启动多份准备任务。
- [x] 仓库根与旧插件子目录两种 Marketplace 布局都能发现桌面源码。
- [x] 准备状态、失败原因与日志可查询;既有 state.json 单写者约束不变。
- [x] `claude plugin validate --strict` 通过,发布产物自包含。
- [x] `npm run prebuild` 与 Rust 测试全绿。

## 4. 验证记录

2026-11-17:

- 隔离 HOME / CLAUDE_CONFIG_DIR 中真实执行根 Marketplace 添加与插件安装成功:`tuanzi@tuanzi` 0.5.0 enabled。
- 打包后的 `dist/bootstrap.mjs` 用假 cargo/npm/桌面心跳完成端到端验证:npm install → npm run dev → 心跳确认 → ready;未访问网络。
- 未在全新物理机执行真实 rustup 下载、npm 安装与 Rust 编译;这项留作公开发布后的干净机器手测。

## 5. 2026-11-23 整改与验证记录

- 安全边界已收紧:自动发现只接受官方来源或兼容的旧版本地来源,并校验完整项目身份;wake 使用正安全整数 PID、真实 `tuanzi-desktop` 进程身份和杀树失败关闭;仓库身份兼容旧 `com.tuanzi.app` 与当前 `com.tuanzi.desktop`。
- 首启与升级链路新增 lockfile/workspace manifests/Node major 安装指纹、命令超时、token 所有权锁和 stale 原子回收;锁 PID 更新失败会终止新任务而不是误报 `preparing`。
- MCP SDK 已升级为 `^1.32.2`,传递依赖及开发工具链同步修补;`npm audit --audit-level=high` 全量结果为 0。Rust 已升级 `url=2.5.9`、`tokio=1.53.3`、`yoke-derive=0.8.4`,RustSec 为 0 个漏洞,仅保留 `chrono`、`proc-macro-error` 与非 macOS GTK 链 `glib` 的 3 条上游警告,未配置忽略。
- Node.js 20 下 `npm run test:all` 9/9 步通过,共 824 个 Vitest 与 16 个 Rust 用例;`npm run test:visual` 通过,报告见 `artifacts/visual-e2e/1795428482052/report.md`;完整 `npm run build` release 构建通过。
- 在 `/tmp/tuanzi-clean-release.dMUYnS/repo` 不复用现有 `node_modules` 执行普通 `npm ci --ignore-scripts`,安装 159 个包且审计为 0;不重建 dist 的插件/MCP 冒烟 19/19 通过。这证明干净目录安装与当前分发产物可用,不等同于另一台干净物理机验收。
- 新增 macOS CI、全依赖审计、dist 一致性与 release 门禁尚未在 GitHub Actions 实际运行;干净物理机首启、真实 GitHub/钥匙串操作和外部开发者外测继续按 REQ-013 验收,不据本地结果提前宣称完成。
