# REQ-004 大脑自动嗅探与设置窗可视化

## 1. 背景

大脑配置在 `~/.tuanzi/config.json` 的 `brain` 字段(template / independent / claude-code),但设置窗只有一个「启用独立大脑」二态勾选框:勾 = independent,不勾 = template——**claude-code 在界面上不存在,且每次保存设置都会被覆盖回 template**(`settings-window.ts` 保存逻辑 `brain: independent ? 'independent' : 'template'`)。

2026-10-09 晚真实事故:用户在设置窗保存后,claude-code 大脑被悄悄切成 template,聊天退化为「我在听哦。」模板敷衍,用户误以为「token 过期」。

## 2. 裁决记录(用户原话 = 验收口径)

- 「我想要的效果是:假如我当前电脑配置了 claude,团子的大脑直接使用本地的 claude;如果我当前电脑配置了本地的 openai,就直接使用 openai 的配置」——**大脑零配置自动上岗,不手选**
- 「openai 我是假设,如果以后换了电脑,这个电脑使用的 openai,是不是也有类似 openai 的 CLI 呢」——已查证:**有,OpenAI 官方 Codex CLI(`codex exec` 对应 `claude -p`,凭证 CLI 自理)**,openai 分支按「CLI 系大脑」同套路预留
- 一期范围裁决:**只做 claude + 留 codex 接口**(本机未装 codex,现在实现无法真机验证)
- 可视化形态裁决:**修好设置窗**——设置窗从「让你选」变成「让你看见它自动选了谁 + 可手动强制」
- 「肯定要使用 claude-code」——同机多 CLI 时 claude 排第一优先级

## 3. 确认的方案

### 3.1 开机自动嗅探(按优先级)

```
1. claude CLI 可用?            → claude-code 大脑(本机现状)
2. codex CLI 可用?             → codex 大脑(一期只留接口/占位,不实装)
3. config.llm 填了 baseURL+模型? → independent 大脑(留给 ollama/公司网关等无 CLI 场景)
4. 都没有                       → template 大脑(离线兜底)
```

- 同机多 CLI 时按上面顺序,**claude 优先**(用户裁决)
- `brain` 字段新语义:`auto`(缺省)| `claude-code` | `independent` | `template`;`auto` = 每次启动按上链嗅探
- 嗅探用的 CLI 路径解析,**必须与执行用的路径解析(run_claude_code)是同一套**(见 §5 PATH 假设)

### 3.2 设置窗可视化(替换现有勾选框)

- **显示当前真实生效的大脑**:谁在用脑、依据是什么(如「自动嗅探:发现 claude CLI v2.1.228」/「手动指定」/「无可用大脑,模板兜底」)
- **手动强制**:可在 自动 / claude-code / independent / template 间指定;`auto` 为缺省
- independent 的 baseURL / 模型 / key 引用输入框保留(仅在选 independent 或 `auto` 落到 independent 时有意义)
- **保存不得覆盖用户没动过的配置项**(消灭勾选框吃掉 claude-code 的事故链)

### 3.3 一期边界

- **做**:自动嗅探链(claude + llm 配置 + template)、设置窗可视化与手动强制、保存不覆盖
- **做(接口预留)**:codex 大脑的嗅探位与大脑接口占位(不实现执行层)
- **不做**:codex 大脑实装(无真机)、ollama 端口探测、环境变量作为触发条件

## 4. 业务旅程

### 旅程 1:开机自动上岗(主流程)

用户启动桌面端(npm run dev)
  ↓
主窗读取 config.json,brain = auto
  ↓
按优先级链嗅探:发现 claude CLI → 装配 claude-code 大脑
  ↓
用户打开设置窗 → 看到「当前大脑:claude-code(自动嗅探)」及 CLI 版本/路径依据
  ↓
用户在聊天窗提问 → 得到真实 AI 回答

### 旅程 2:无 CLI 无配置的机器(兜底)

用户在一台没装 claude/codex、也没填过 llm 配置的电脑启动
  ↓
嗅探链落到第 4 级 → template 大脑
  ↓
设置窗明说「没找到可用大脑,模板兜底中」及缺什么(未检出 claude/codex CLI,未填 baseURL+模型)
  ↓
用户照提示装 CLI 或填配置,重启后自动上岗

### 旅程 3:手动强制 independent 但配置不全(被拒明说)

用户在设置窗手动选 independent,但没填 baseURL 或模型名 → 保存
  ↓
主窗拒绝静默回落:气泡/设置窗明说「independent 需要 baseURL + 模型名」
  ↓
  ├─[用户补齐]→ independent 上岗
  └─[用户改回 auto]→ 重新嗅探

## 5. 待验假设

- **假设**:桌面端进程能稳定解析到 nvm 安装的 claude 路径——macOS GUI 启动的应用 PATH 通常不含 nvm 目录;现桌面端经终端 `npm run dev` 启动(继承终端 PATH)所以能跑,但「嗅探解析」与「run_claude_code 执行解析」必须是同一套逻辑
  - **来源**:本机实测(claude 在 `~/.nvm/versions/node/v23.6.1/bin/`)+ macOS 常识
  - **状态**:⚠ 待验(建议方式:读 `src-tauri` run_claude_code 实现确认现有路径解析;实现时补一条「GUI PATH 下嗅探与执行一致」的测试)
- **假设**:`codex exec` 的 stdout/`--json` 输出格式适合作为大脑回话通道
  - **来源**:官方文档与社区 CI 实践(2026-10 检索)
  - **状态**:⚠ 待验(建议方式:未来换机装了 codex 后真机冒烟,再实装执行层;一期仅占位)

## 6. 验收标准

1. `brain: auto` 的机器上,装了 claude CLI → 聊天走 claude-code;设置窗显示「claude-code(自动)」及依据
2. 没装任何 CLI、config.llm 为空 → 模板脑;设置窗明说兜底原因
3. 设置窗任意保存(含只改 shell 信任开关)后,`config.json` 的 `brain` 不被改动——复现 2026-10-09 事故的反向用例
4. 手动强制各档后重启,生效大脑与设置窗显示一致;强制 independent 缺字段时明说拒绝,不静默回落
5. `npm run prebuild`(typecheck + 全量测试)通过

## 7. 技术约束

- `config.json` 单写者 = 桌面端;`brain: auto` 缺省,旧配置(显式三态之一)宽容解析不受影响
- API key 红线不变:`apiKeyRef` 只存 `env:` 引用,真值不落盘;`read_env` 只放行 `TUANZI_` 前缀
- Rust 侧 `run_claude_code` 参数与 core `CLAUDE_CODE_ARGS` 由 `rust-args-contract.test.ts` 锁死,改 CLI 调用一起改测试
- 设置窗尺寸三处硬编码同步(conf.json / settings.html / main.ts SETTINGS_WIN):加内容要加高就三处一起改
- 文案唯一来源 `core/src/lines.ts`:设置窗新文案(嗅探依据/兜底说明/拒绝提示)进 lines.ts

## 8. 注意事项

- 「显示当前生效的大脑」必须是**装配后的真实结果**,不是把 config.json 字段复读一遍——否则可视化本身就成了新的撒谎源
- 嗅探只在启动(与手动强制切换)时做一次,不要每次开设置窗都起子进程
- 手动强制切回 `auto` 后,按链重新嗅探,不记忆上次自动结果
