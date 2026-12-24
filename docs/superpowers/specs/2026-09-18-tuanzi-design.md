# 🍡 Tuanzi(团子)设计文档

> **一句话**:一只住在开发者电脑里的 3D 史莱姆宠物——桌面悬浮窗是它的身体,Claude Code 插件是它的感官,你写代码它长大。
>
> 仓库:https://github.com/z79y/tuanzi · 日期:2026-09-18 · 状态:待评审

---

## 1. 项目定位

| 项 | 内容 |
|----|------|
| 产品形态 | **3D 桌面宠是本体**,CLI 插件是传感器 |
| 核心体验 | 事件反应(感知编码活动)+ 人格化对话(会说话的伙伴) |
| 目标用户 | 开发者(你自己首发),首发平台 Claude Code,Codex 留适配口 |
| 吉祥物 | 团子(史莱姆),进化链:水滴 → 团子 → 巨兽 |

**为什么是史莱姆**:3D 团子可纯代码生成(球体 + 顶点果冻形变 + 程序贴脸),不需要美术资源;进化形态全是参数化几何体,换参数即进化。

## 2. 需求决策汇总(已与用户确认)

| 维度 | 决策 |
|------|------|
| 核心体验 | 事件反应型 + 人格化伙伴(两者都要) |
| 宠物大脑 | `PetBrain` 抽象层,三实现可切换:模板兜底 / 借壳 CLI 模型 / 独立 API key |
| 3D 定位 | 3D 是本体,先做 3D;CLI 插件降级为无状态传感器 |
| 首发 CLI | Claude Code(机制最全:SessionStart/statusLine/Stop hooks + plugin 体系) |
| 养成机制 | 电子鸡(衰减/生病/出走/可复活)+ 成长型(XP/升级/进化)双轴 |
| 惩罚节奏 | 完全不理:1 天蔫 → 3 天饿扁 → 5 天病倒 → 7 天出走(可复活) |
| 技术栈 | Tauri 2 + Three.js + 全 TypeScript monorepo;文件总线通信,无 daemon |
| 命名 | 仓库 `tuanzi`,宠物名「团子」;🍡 放 description/README(仓库名不支持 emoji) |
| 形象系统 | `PetSkin` 皮肤抽象(§5.5),M1 默认 `BlobSkin`;Live2D/VRM/像素风留作皮肤包 |

## 3. 架构

### 3.1 Monorepo 结构(npm workspace)

```
tuanzi/
├─ packages/
│  ├─ core/            # 纯 TS,零依赖:状态机 + 事件契约 + PetBrain 抽象 + 文案库
│  ├─ desktop/         # Tauri 2 app:Three.js 渲染 + 窗口管理 + 事件消费(唯一状态写者)
│  └─ claude-plugin/   # Claude Code 插件:hooks + statusline + MCP server + /pet skill
└─ package.json
```

器官比喻:core 是大脑(规则),desktop 是身体(看得见的团子),claude-plugin 是感官(把终端里的事告诉团子)。

### 3.2 文件总线(跨进程通信的唯一方式)

```
┌──────────────────────────────────────┐
│ desktop app (本体,唯一写 state.json)  │
│  ├─ 3D 团子渲染 (Three.js)            │
│  ├─ 核心状态机 (core 包)              │── state.json      (唯一事实源)
│  └─ 事件消费者                        │── statusline.txt  (预渲染状态行)
└─────────────▲────────────────────────┘
              │ events.jsonl (append-only 事件队列)
┌─────────────┴────────────────────────┐
│ claude-plugin (无状态传感器)          │
│  hooks: 编码事件 → 追加到队列          │
│  statusline: 读预渲染状态行            │
│  MCP/skill: 喂食/查看 → 追加事件       │
└──────────────────────────────────────┘
```

**设计原则**:

1. **单写者**:只有 desktop 能写 `state.json`;plugin 只追加 `events.jsonl`、只读 state。无锁、无并发冲突。
2. **append-only 事件队列**:单行 JSON(<4KB)的 append 在 POSIX 上原子,hook 写入永不阻塞。
3. **惰性结算**:状态不跑定时器。每次读取时按 `now - lastSettledAt` 结算时间衰减——desktop 没开时时间照样流逝,打开一次性结算(饿 8 小时 → 病了)。无需任何后台进程。
4. **原子写 state**:写临时文件 + rename,读者永远不会读到半个文件。
5. **预渲染 statusline**:desktop 每次状态变更后渲染 `statusline.txt`;CLI statusline 命令只是 `cat`,零延迟。
6. **离线攒事件**:desktop 没开时事件堆在队列里,下次启动补消费(白捡剧情:宠物醒来发现你昨晚加班写了 500 行)。

**数据目录**:`~/.tuanzi/`

```
~/.tuanzi/
├─ state.json        # 宠物状态(唯一事实源)
├─ events.jsonl      # 事件队列(append-only)
├─ statusline.txt    # 预渲染的 CLI 状态行
└─ config.json       # 用户配置(大脑选择、API key 引用、皮肤)
```

### 3.3 组件职责

**`core`(纯 TS,零依赖,测试密度最高)**
- `PetState` 类型 + 状态机:饱食度/心情/健康/XP/等级/进化阶段
- `settle(state, now)`:惰性结算衰减
- `applyEvent(state, event) → { state, reactions }`:事件 → 状态变化 + 反应(动画指令/文案)
- 进化表、防刷节流规则、全部文案模板
- `PetBrain` 接口:`react(context) → speech`;三实现 `TemplateBrain` / `CLIBrain` / `IndependentBrain`
- 文件协议定义:`state.json` schema + 事件类型(两个包之间唯一的契约)
- **所有数值集中在一个 config 文件**,调平衡只改一处

**`desktop`(Tauri 2 + Three.js)**
- 窗口:透明、无边框、置顶、可拖拽、空闲区域点击穿透
- 渲染:所有「状态 → 画面」通路必须经 `PetSkin` 皮肤抽象(见 §5.5),M1 默认实现 `BlobSkin`(球体 + 顶点果冻形变 shader + 程序贴脸);待机动画(呼吸缩放、眨眼、偶尔蹦一下)
- 消费 `events.jsonl` → 驱动动画/表情/气泡;定期惰性结算衰减
- 交互:点击抚摸、右键菜单(喂食/状态/设置)、气泡对话框
- 进化时播形变过渡动画(水滴→团子→巨兽)
- 每次状态变更后预渲染 `statusline.txt`

**`claude-plugin`(Claude Code plugin,无状态)**
- `SessionStart` hook:追加 `session_start` 事件;读 state 注入宠物状态+人格(Claude 戴团子面具开场)
- `PostToolUse` hook:命令失败(exit≠0)→ `command_result{ok:false}`;Edit/Write → `code_written{lines}`(估算行数);一分钟节流
- `Stop` hook:追加 `turn_end`,输出宠物点评
- `SessionEnd` hook:追加 `session_end`(结算在线时长)
- statusline:`cat ~/.tuanzi/statusline.txt`;fallback:文件不存在时读 state.json 惰性结算渲染一行;再不行显示「团子还没出生」
- MCP server(stdio):`tuanzi_feed` / `tuanzi_play` / `tuanzi_status` → 追加事件 + 读状态
- skill:`/tuanzi` 命令(查看状态/互动)

## 4. 状态机规则(数值策划)

### 4.1 四维属性(0–100)

| 属性 | 作用 | 涨 | 掉 |
|------|------|-----|-----|
| 🍙 饱食度 satiety | 饿太久会病 | 喂食 +30(每天前 3 次有效) | 每小时 -1 |
| 😊 心情 mood | 影响表情和台词 | 抚摸 +3(每分钟限 1 次)/ 聊天 +10(每小时限 1 次)/ 有效编码 +1 / 构建或测试成功 +3 | 每小时 -1;命令报错 -2 |
| ❤️ 健康 health | 归零出走 | 饱食和心情都 >50 时每小时 +2 | 饱食或心情归零后每小时 -2 |
| ✨ XP | 升级进化 | 编码事件(见 4.2) | 只涨不掉;健康 <50 时冻结 |

旋转动作吐槽由 `spinSpeechCooldownMs=60_000` 限制为每分钟最多一句,动作本身照常播放;双击附带的抚摸保留数值与冷却,但静音其 reaction 台词,避免与动作吐槽叠加(2026-11-25 用户「太频繁了」降噪裁决)。

### 4.2 XP 来源(编码活动 = 猫粮)

| 事件 | XP |
|------|-----|
| `session_start`(每天首次) | +5 |
| `code_written`(Edit/Write 后按变更文件新增行数估算) | 每 10 行 +1,单次上限 +5 |
| `command_result{ok:true}`(构建/测试类命令,初版按命令关键词粗匹配:test/build/gradle/make/npm run 等) | +3 |
| `turn_end` | +1 |
| 连续工作 2 小时后正常 `session_end` | +10「听话奖」 |

**防刷**:喂食每天前 3 次有效;抚摸/聊天有冷却;同类事件一分钟内只算一次;XP 事件去重。有效编码指新增行数足够获得 XP(默认 ≥10 行);健康低只冻结 XP,不阻止有效编码或跑绿测试恢复心情。
离线积压(如 desktop 关机期间攒的事件)按事件各自时间戳回放结算,防刷窗口锚定事件时间而非消费时间。

### 4.2.1 活跃终端与闲置自动退出

- 活跃终端沿用 `activeSessionWindowMs = 1_800_000`(30 分钟)窗口;正常 `SessionEnd` 立即删档,崩溃/僵死会话靠窗口自然失效。
- `autoExitIdleMs = 3_600_000`(60 分钟),`config.json.autoExitEnabled` 默认 `true`。
- 只有「活跃终端数连续为 0」与「无真实互动」分别满 60 分钟,且进程启动也满 60 分钟时才退出;任一条件单独成立都不够。
- 真实互动包括喂食、抚摸、复活、聊天、原生手势、菜单/设置/确认操作;编码事件、自动动画、全局光标轮询不刷新互动锚。
- 会话目录不存在是确定的 0;权限/I/O 异常是未知,清零连续无会话计时且绝不退出。专注、思考、待确认 shell、捏压中 veto。
- 新启动与重新开启开关都给予完整宽限期;退出走正常 Tauri `app.exit`,统一清理 `desktop.json`。

### 4.2.2 定时备忘提醒

- `memoReminderLeadMs = 300_000`(5 分钟):带 `remindAt` 的备忘从到期前 5 分钟进入 Claude 状态栏;未成功播报的到期备忘继续显示「已到期」。
- `memos.json` 条目扩展可选 `remindAt`(到期时间,ms epoch)与 `remindedAt`(桌面气泡实际展示时间,ms epoch);旧存档缺省这两个字段仍可恢复。
- 桌面端沿用 5 秒事件轮询检查到期备忘;只有气泡实际显示成功才写 `remindedAt`,免打扰期间不标记,防止提醒被静默吞掉。

### 4.3 时间线剧本(完全不理它)

第 1 天:有点蔫(表情变化)→ 第 3 天:饿扁了(视觉缩水,健康开始掉)→ 第 5 天:病倒(XP 冻结)→ 第 7 天:留下纸条「我去找吃的了」出走。

**出走/复活**:`gone=true`,桌面只剩纸条;点纸条「叫它回来」→ 全属性重置 50,XP/等级保留,`leaveCount+1`。

### 4.4 进化链

| 阶段 | 等级 | 形态 |
|------|------|------|
| 水滴 droplet | Lv.0–4 | 小水球,只有眼睛 |
| 团子 dango | Lv.5–14 | 长出脸和弹性质感 |
| 巨兽 beast | Lv.15+ | 大只、长角、发光 |

升级所需 XP = `level × 20`。参考节奏:正常写一天代码 ≈ 50–60 XP → 约 4 天进化成团子,一个多月养成巨兽。

### 4.5 文件协议(契约)

`events.jsonl` 每行一个 JSON:

```json
{"type":"session_start","ts":1758000000000,"meta":{}}
{"type":"code_written","ts":1758000000000,"meta":{"lines":42}}
{"type":"command_result","ts":1758000000000,"meta":{"ok":false,"cmd":"gradle test"}}
{"type":"feed","ts":1758000000000,"meta":{"source":"desktop"}}
{"type":"pet_click","ts":1758000000000,"meta":{}}
{"type":"chat","ts":1758000000000,"meta":{"text":"今天写得动吗"}}
{"type":"turn_end","ts":1758000000000,"meta":{}}
{"type":"session_end","ts":1758000000000,"meta":{"durationMin":120}}
```

`state.json`:

```json
{
  "name": "团子",
  "stage": "dango",
  "level": 3,
  "xp": 87,
  "satiety": 64,
  "mood": 72,
  "health": 100,
  "gone": false,
  "leaveCount": 0,
  "bornAt": 1758000000000,
  "lastSettledAt": 1758000000000,
  "lastFedDay": "2026-09-18",
  "fedCountToday": 1
}
```

## 5. PetBrain(人格化对话)

| 实现 | 场景 | 成本 |
|------|------|------|
| `TemplateBrain` | 事件反应、气泡台词;离线兜底 | 零 |
| `CLIBrain`(借壳) | CLI 会话内:hook 注入宠物状态+人格,Claude 以团子口吻说话 | 零增量(走现有订阅) |
| `IndependentBrain` | 桌面自由聊天;用户自配 API key(或本地 ollama) | 用户自付 |

**边界说明**:借壳只在 CLI 会话内成立;桌面端自由聊天需 `IndependentBrain`。失败时自动降级到 `TemplateBrain`,不报错。

## 5.5 皮肤抽象(PetSkin)

**原则**:状态机不认识任何形象,只输出语义化「反应指令」;皮肤负责把指令翻译成动画。形象可换,语义不变。

```
core:  状态机 → Reaction 指令(greet/happy/sad/eat/sleep/sick/levelup/leave/revive…)
                 │  ← 语义层:皮肤与规则解耦的关键
desktop: PetSkin 接口 ← 任何形象实现同一接口
           ├─ BlobSkin   (M1 默认,参数化团子,进化=换参数)
           ├─ Live2DSkin (未来,二次元形象)
           ├─ VrmSkin    (未来,3D 人形)
           └─ SpriteSkin (未来,像素风)
```

接口契约(示意):

```ts
interface PetSkin {
  readonly id: string;               // 皮肤标识
  readonly stages: EvolutionStage[]; // 支持的进化阶段
  render(state: PetState): void;     // 状态 → 画面(表情/体型/颜色)
  play(reaction: Reaction): void;    // 反应指令 → 动画
}
```

规则:

- **Reaction 是语义集**:人形皮肤没有「果冻形变」,就把 `happy` 映射成挥手——各皮肤在 `manifest.json` 里声明「反应指令 → 动画资源」映射 + 锚点/交互热区。
- **皮肤 = 资源包**:放 `~/.tuanzi/skins/<skin-id>/`;`config.json` 里 `skin: "blob"` 切换,运行时热切换。
- **进化阶段兼容**:皮肤声明支持的 stage 列表;遇到不支持的 stage,显示该皮肤的最高支持形态。
- **M1 硬约束**:只实现 `BlobSkin`,但 desktop 内所有「状态 → 画面」通路必须走 `PetSkin` 接口,不许绕过——这是「后期换形象不动状态机」的唯一保障。

## 6. 错误处理

核心原则:**宠物永远不能挡住用户干活**。

| 意外 | 应对 |
|------|------|
| desktop 未运行 | hooks 只追加事件、静默成功;statusline 走 fallback;事件开机后补消费 |
| hook 自身异常 | 捕获一切,exit 0,绝不阻塞终端 |
| state.json 损坏 | 备份为 `state.broken.<ts>.json` + 重新孵化(剧情化:「转世」) |
| 读写撞车 | 单写者 + 临时文件原子 rename |
| events.jsonl 膨胀 | 消费后截断,只留最近 1000 行 |
| hook 性能 | 单次预算 <100ms;高频事件一分钟节流 |
| IndependentBrain 调用失败 | 降级 TemplateBrain |

## 7. 测试策略

| 层 | 策略 |
|----|------|
| `core` | TDD 红绿循环;注入假时钟覆盖衰减/进化/防刷/出走复活;全项目测试密度最高 |
| 文件协议 | 契约测试:core 生成 fixture,desktop 与 plugin 各自验证解析一致 |
| `desktop` | 渲染 smoke test(不崩)+ `PetSkin` 接口契约测试(假皮肤收指令,验证映射)+ 手动清单(拖拽/透明窗/点击穿透/进化动画);数值逻辑全在 core,这里很薄 |
| `claude-plugin` | 模拟 stdin 喂 JSON 单测各 hook;最后开真实 Claude Code 会话手动验收 |

## 8. 里程碑

| 里程碑 | 内容 | 验收 |
|--------|------|------|
| **M1 会呼吸的团子** | Tauri 透明窗 + Three.js 团子 + 呼吸/眨眼动画 + core 状态机 + 惰性衰减 + 点击/喂食/右键菜单 | 不开 CLI 也能养,饿几天会病 |
| **M2 有感觉的团子** | claude-plugin hooks + events.jsonl 消费 + statusline | 打开 CLI 它打招呼,测试挂了它蔫 |
| **M3 会说话的团子** | PetBrain 三实现 + MCP server + /tuanzi skill + 人格注入 + 进化动画 | CLI 里借壳聊天;桌面聊天可配 key |
| **M4 发布** | dmg/exe 打包、plugin 上 marketplace、README + 动图 | 别人一键安装 |

## 9. 未来路线(非本次范围)

- Codex 适配:`notify` 程序 + MCP + AGENTS.md 人格 + shell wrapper 开场(无 statusline,体验弱一档)
- Gemini CLI extension
- 更多皮肤包(Live2D / VRM / 像素风,走 `PetSkin` 接口,不动状态机)
- 出走 3 次解锁隐藏剧情等彩蛋
- 移动端 widget(远距离看宠物)
