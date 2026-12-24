# 团子全量自动验收

> 目的：用一个入口运行仓库内所有自动化检查，并清楚区分「已自动验证」与「必须真机验收」。

## 一键运行

```bash
npm run test:all
```

脚本位置：`scripts/acceptance.mjs`。可在任意当前目录调用，命令统一在仓库根目录执行。

如需把报告写到其他位置：

```bash
TUANZI_ACCEPTANCE_DIR=/tmp/tuanzi-acceptance npm run test:all
```

## 执行步骤

| 步骤 | 命令 | 覆盖内容 |
|------|------|----------|
| 验收器自测 | `node --test --test-force-exit scripts/acceptance.test.mjs` | 摘要、失败结果、真实命令失败路径、本地 / CI 检查边界、Markdown 报告和耗时格式 |
| 类型检查 | `npm run typecheck` | core / desktop / claude-plugin TypeScript |
| 全仓测试 | `npm test` | 所有 Vitest、集成、契约、存储、视图及打包后 MCP/Hook 冒烟；插件测试前置构建会同步 dist |
| 桌面构建 | `npm run build -w @tuanzi/desktop` | 全部 HTML 入口与最终 Vite 生产产物 |
| Rust 格式 | `cargo fmt --manifest-path packages/desktop/src-tauri/Cargo.toml -- --check` | 既有 Rust 源码全部符合 rustfmt，不自动改文件 |
| Rust Clippy | `cargo clippy --manifest-path packages/desktop/src-tauri/Cargo.toml --all-targets -- -D warnings` | 所有 Rust target 零警告 |
| Rust 测试 | `cargo test --manifest-path packages/desktop/src-tauri/Cargo.toml` | 原生命令、路径边界、OAuth、钥匙串桥接与原子写 |
| npm 全依赖审计 | `npm audit --audit-level=high` | 生产或开发依赖出现 high / critical 漏洞时失败 |
| 插件严格校验 | `claude plugin validate --strict .` | Marketplace / 插件发布结构与元数据 |

任一检查失败后，脚本仍会继续执行剩余检查；全部结束后，只要有一个失败步骤就以非零退出码退出。单步超过 15 分钟会收到 `SIGTERM`，并记为失败。验收器自测包含真实子进程，使用 Node 官方的 `--test-force-exit` 在断言完成后结束 runner，避免其覆盖写请求阻塞退出；失败断言仍返回非零状态。

## 本地与 CI 边界

本地开发与验收使用 Node.js 20 或 22 LTS（仓库 `.nvmrc` 为 20）；Vitest 4 不把 Node.js 23 列为受支持运行时。CI 固定使用 Node.js 20。

macOS GitHub Actions 工作流位于 `.github/workflows/ci.yml`，在 main 推送、Pull Request 和手动触发时执行：

1. 使用 Node.js 20 与 stable Rust，安装 Claude Code CLI 后运行 `npm ci` 和完整 `npm run test:all`。
2. 插件测试自动重建随仓库提交的 `dist` 后，立即执行 `git diff --exit-code`；任何已跟踪文件差异都会使 CI 失败，防止源码与提交产物不一致。
3. 将 `cargo fmt --check`、Clippy `-D warnings`、`npm audit --audit-level=high` 再列为独立步骤，便于在 Actions 页面直接定位失败类别。
4. 通过 `cargo install cargo-audit --locked` 明确安装审计工具，再在 `packages/desktop/src-tauri` 执行 `cargo audit`。安装或审计失败都会使 CI 失败。
5. 最后执行真实 `npm run build` release 构建。当前 `bundle.active=false`，只验证源码可构建 release 二进制，不生成或分发安装包。

本地默认 `test:all` 已包含 rustfmt、Clippy 和 npm 全依赖审计；缺少对应工具、审计发现达到阈值的漏洞或命令返回非零都会明确记为失败，没有静默跳过。`cargo audit` 是 **CI 专属额外门禁**，不属于本机默认安装前提，因此不放进本地步骤；这不是对失败项的跳过。若开发者本机已安装 `cargo-audit`，可在 `packages/desktop/src-tauri` 另行主动运行同一命令。

真实视觉 E2E 需要 macOS 桌面会话以及「屏幕录制」「辅助功能」权限，不放入无头 CI，也不由全绿报告代为宣称通过；必须在授权的本机会话单独运行 `npm run test:visual`。

## 功能覆盖地图

下表指向主要自动化测试，不代表每行只有一个测试文件。

| 功能域 | 主要自动化覆盖 |
|--------|----------------|
| 安装、仓库发现、环境预检、首次编译唤醒 | `claude-plugin/test/{repo-discovery,preflight,bootstrap,wake,release-readiness}.test.ts` |
| ready / activated、跨天、重启、宠物所有权、CLI 报告 | `claude-plugin/test/{activation,wake-report,mcp-smoke}.test.ts` + `desktop/test/activation-evidence.test.ts` |
| 编码事件、XP、升级进化、喂食抚摸、出走复活 | `core/test/{events,events-coding,progress,lifecycle}.test.ts` |
| 惰性结算、饥饿健康、休假与时钟回拨 | `core/test/{settle,vacation-mode}.test.ts` |
| 日报、共同回忆、周报、同行成长 | `core/test/{daily-stats,memories,companion}.test.ts` + `desktop/test/{memory-store,history-memories,companion-view}.test.ts` |
| 聊天记忆、大脑选择、Agent、Shell 与代际失效 | `core/test/{brain-resolve,cli-brain,claude-code-brain,independent-brain,agent,shell}.test.ts` + `desktop/test/{chat-history,chat-generation,reaction-speech}.test.ts` |
| 专注、备忘录、终端统计、快捷指令 | `core/test/{focus,memos,session-stats,shortcuts,quick-phrases}.test.ts` + 对应 desktop 测试 |
| 3D 表情、捏压、拖拽、眼球、悬停、闲置动画 | `desktop/test/{blob-skin,interactions,squeeze,gaze,hover,idle-fidget,expression}.test.ts` |
| 气泡、免打扰、窗口跟随与生命周期 | `desktop/test/{bubble,bubble-lifecycle,bubble-player,bubble-window-controller,reaction-speech,auto-exit}.test.ts` |
| 事件排干、崩溃恢复、出生前事件过滤 | `core/test/events-coding.test.ts` + `desktop/test/{event-consumer,event-drain-recovery}.test.ts` |
| 本地/GitHub 存档、恢复与数据管理 | `core/test/backup.test.ts` + `desktop/test/{backup-model,backup-restore,backup-store,github-cloud,settings-backup,data-management,settings-data}.test.ts` |
| Rust / Webview 契约与发布配置 | `desktop/test/rust-*.test.ts` + `claude-plugin/test/{bundle-smoke,version-sync,release-readiness}.test.ts` + Rust 单元测试 |

## 报告与日志

默认输出到 `artifacts/acceptance/`（已被 `.gitignore` 排除）：

- `report.json`：机器可读结果，包含每步命令、退出码、信号、耗时和日志路径；
- `report.md`：可直接贴到 issue、PR 或验收记录中的 Markdown 报告；
- `<step-id>.log`：每一步的完整标准输出与错误输出。

报告只在全部步骤通过时写入 `"success": true`。命令不存在、非零退出码和终止信号均算失败，不会被静默跳过。

## 仍需人工验收

以下项目不能由当前脚本证明完成：

1. 干净物理机上的 rustup 下载、npm 安装、Rust 编译与首次唤醒；
2. 真实 Tauri 窗口、3D 动画、鼠标手势、跨重启、进程崩溃和闲置退出；
3. 真实 Claude Code 会话，以及独立模型 / ollama 的回答、延迟和降级；
4. macOS 钥匙串、GitHub Device Flow、私有仓库实际上传与下载；
5. 外部开发者首启漏斗，以及多天、多周的陪伴体验；
6. 已授权 macOS 桌面会话中的真实视觉 E2E 截图与像素断言。

因此，`npm run test:all` 的含义是「**运行当前仓库全部自动化验收**」，不是宣称真实世界的所有使用场景都已无需人工验证。

## 真实画面补充验证

macOS 桌面会话中可另行运行 `npm run test:visual`：它会启动隔离的真实 Tauri 进程，注入编码事件并直接分析用户窗口截图。详见 [真实桌面视觉 E2E](visual-e2e.md)。
