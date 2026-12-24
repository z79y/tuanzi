# 团子(tuanzi)

桌面宠物:Tauri 2 + Three.js 透明悬浮窗是本体,Claude Code 插件是感官,`packages/core` 纯 TS 状态机是大脑与数值中枢。状态在 `~/.tuanzi/`(删掉 state.json = 重新孵化)。

## 仓库结构

- `packages/core` — 状态机 / 数值契约 / 文案库 / PetBrain 大脑接口;纯 TS 同构(零 DOM/node 依赖,node 专用走 `@tuanzi/core/node` 子路径)
- `packages/desktop` — Tauri 桌面端:主窗(团子 80×80)+ 气泡/聊天/设置/足迹(原 history)四个静态子窗(事件总线通信);`src-tauri` 承接环境变量、CLI/Shell、系统快捷操作、GitHub 授权与钥匙串等原生边界
- `packages/claude-plugin` — Claude Code 插件:SessionStart/UserPromptSubmit/PostToolUse/PostToolUseFailure/Stop/SessionEnd hooks + statusLine + MCP(tuanzi_wake/feed/play/status)+ `/tuanzi` skill;首次唤醒经自包含 bootstrap 自动准备 Rust/npm 环境并等桌面心跳

## 常用命令

```bash
npm run dev         # 起桌面端(首次 Rust 编译几分钟)
npm test            # 全仓 vitest(-w @tuanzi/<pkg> 跑单包)
npm run test:all    # 一键全量验收(含构建/Rust/插件校验;报告见 artifacts/acceptance)
npm run test:visual # macOS 真实窗口视觉 E2E(隔离 HOME;截图见 artifacts/visual-e2e)
npm run typecheck   # 全仓类型检查
npm run build       # 打包:prebuild 门禁(typecheck + 全量测试)不过则不产出
```

## 红线(改代码前必读)

1. **文案唯一来源** `core/src/lines.ts`;**数值契约唯一来源** `core/src/types.ts` 的 `DEFAULT_CONFIG`(对应设计文档 `docs/superpowers/specs/2026-09-18-tuanzi-design.md` §4,代码注释里的「spec §x」指它)
2. `state.json` 单写者 = 桌面端(原子写 tmp+rename,损坏转世);插件侧只读
3. `events.jsonl` / `chat-log.jsonl` 遵守单行 <4KB 的 append 原子契约;chat-log 多条写入必须单次调用且经 `logChain` 串行排队(乱序病例见 `.problems/001`)
4. 喊「团子」扳机 R6:宁可漏不可错——技术词黑名单在 `cli-brain.ts` 的 `isAddressingPet`
5. 嵌套大脑调用带 `TUANZI_BRAIN_CALL=1` 防自激回声;Rust 侧 `run_claude_code` 参数与 core `CLAUDE_CODE_ARGS` 由 `rust-args-contract.test.ts` 锁死同步
6. `read_env` 只放行 `TUANZI_` 前缀环境变量;LLM API key 只存 `env:变量名` 引用,真值永不落盘
7. 大脑三实现:模板(离线兜底)/ 独立(OpenAI 兼容)/ claude-code(本机 CLI,`timeoutMs=0` 不限时)。reaction/打招呼走 `withFallback` 降级;**chat 问答走裸 `chatBrain`**,失败明说(`chatFailLine`,原因进记录窗)
8. 窗口尺寸三处硬编码同步(conf.json / html / main.ts 常量),改尺寸一起改;新窗记得三处注册:tauri.conf.json windows + capabilities windows + vite.config.ts input

## 测试约定

- 纯函数 seam 优先:副作用(fs/窗口/子进程/网络)注入或隔离,逻辑抽纯函数进测试
- TDD:改行为先写红测试;门禁即 `npm run prebuild`(typecheck + 全量测试)

## 运行时文件(`~/.tuanzi/`)

| 文件 | 写者 | 用途 |
|------|------|------|
| `state.json` | 桌面端 | 宠物状态(三维/等级/XP) |
| `config.json` | 桌面端(设置窗) | 大脑选择 / LLM 配置 / 皮肤 / autoWake / vacationMode / shortcuts.apps(F6 App 白名单) / actions(双击轮换与测试动作绑定) |
| `events.jsonl` | 插件 hooks / MCP | 感官事件(桌面消费) |
| `shortcuts.jsonl` | 插件 hooks | F6 CLI 快捷指令请求(桌面排干执行;与状态机事件分文件) |
| `chat-log.jsonl` | 桌面端 | 台词记录(kind: chat 喂记忆 / bubble 只进记录窗) |
| `memos.json` | 桌面端 | F5 备忘录(单写者;损坏置空重开) |
| `daily-stats.json` | 桌面端 | F4 今日统计(隔夜即废) |
| `memories.json` | 桌面端 | 共同回忆 / 持久化周账 / 同行图鉴(单写者;损坏隔离备份,不影响 state 或启动) |
| `activation.json` | 插件 wake / MCP | 首次 ready、一次性引导与旧版日报基线(不写 state;新版 activated 优先读桌面证据) |
| `activation-evidence.json` | 桌面端 | 当前个体首次真实编码反馈(单写者;`ownerBornAt` 防前代串档,插件只读) |
| `sessions/<id>.json` | 插件 hooks | F2 会话心跳(lastActiveAt);SessionEnd 删档,SessionStart 扫 24h 僵硬档 |
| `desktop.json` | 桌面端 | 心跳(插件探测「团子是否在桌上」) |
| `wake.lock` | 插件 wake | REQ-019 多终端拉起互斥(spawn→首次心跳空窗防双开;TTL 10 分钟,restart 可强制接管) |
| `bootstrap.json` | 插件 bootstrap | 首次唤醒环境准备进度(原子写;插件 wake / skill 只读) |
| `bootstrap.log` | 插件 bootstrap / wake | rustup、npm 与桌面编译输出;失败排查入口 |
| `bootstrap.lock` | 插件 wake | 首次准备任务 PID 锁,防并发重复安装;死 PID 下次自动清理 |
| `bubble.json` | 桌面端 | 气泡窗显示内容(fs 轮询通路) |

## 聊天窗拦截顺序(改顺序前想一想)

`handleChatSubmit` 的直通链:F6 高危确认 → F6 快捷指令 → F3 专注进/退 → F5 备忘录(记/背/忘)→ 共同回忆 / 每周小结 → F2 终端计数 → F4 日报 → shell → 大脑。命中即返回不进大脑;拿不准的一律落给大脑(R6)。新增直通规则插在备忘录之后、大脑之前,并在这条注释里登记。

## 病例库

`.problems/` 是病历本：排查问题先翻 `INDEX.md`。

## 需求单

`docs/requirements/` 是需求本:先看 `INDEX.md` 总览;动手任何 REQ 前先读对应单子的「裁决记录」段落(用户原话即验收口径)。

## 提交

Conventional Commits,中文描述,如 `feat(chat): …` / `fix(desktop): …` / `docs(problems): …`。
