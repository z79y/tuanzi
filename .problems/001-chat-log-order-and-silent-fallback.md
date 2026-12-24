---
id: 001
title: 聊天记录乱序 + 答非所问(降级敷衍与间歇超时)
first_visit: 2026-09-29
last_visit: 2026-09-30
tags: [chat-log, append竞态, withFallback, 模板兜底, claude-code超时, PERSONA_PROMPT]
commits: [57094f5, b4a6fab, 091efbf]
version: 1.1.1
generated_at: 2026-09-30T12:20:00+08:00
---

## 症状

2026-09-29 18:03 用户发现:问团子「当前电脑有开了几个终端」,记录窗里回答(「唔唔,原来如此……」)显示在提问**之前**,且答非所问。chat-log.jsonl 中同 ts 的 pet 行写在 user 行之前。

## 病因

三层叠加:

1. **乱序**:记录窗改造时(commit 57094f5)把成对写从「单次 appendChatLog 写两行」拆成「逐行 fire-and-forget」,两次 append 并发竞态,文件顺序颠倒;appendRound 给两行同一个 ts 让乱序无从自查。
2. **答非所问 = 静默降级**:claude-code 大脑嵌套 `claude -p` 间歇性超时(预算 30s;嵌套会话继承完整插件/MCP,实测空打招呼 15.9s、input 10,944 tokens,真实提问叠加冷启动尖峰即越线),withFallback 静默落模板池,万能敷衍句被当成正常答案记入记录与记忆,用户无法分辨「答了」还是「挂了」。
3. **人格幻觉**:PERSONA_PROMPT 声称「能看见用户在终端里写代码」,但嵌套 CLI 禁了工具(--disallowedTools),无系统感知能力,被问系统状态必编造。

## 检验报告

**检验一:日志顺序与时间戳**
- 检查:`tail ~/.tuanzi/chat-log.jsonl`
- 结果:pet 行「唔唔,原来如此……」与 user 行「团子当前电脑有开了几个终端」同 ts(1790676206694),pet 在前
- 结论:appendRound 同 ts + 逐行 append 竞态,乱序确诊

**检验二:敷衍句来源**
- 检查:`grep 「唔唔,原来如此」 packages/core/src/lines.ts`
- 结果:命中 `CHAT_LINES.ok[0]`(lines.ts:77)模板池原文
- 结论:回话来自模板兜底 → primary(claude-code)已失败,静默降级确诊

**检验三:超时假设实测**
- 检查:用大脑原参数掐表跑 `claude -p --output-format json`
- 结果:16s(启动 ~3s + API 12.7s);`--bare` 复测 9.9s(input 609 tokens,成本 -87%)
- 结论:30s 预算余量过薄,间歇超时成立;嵌套会话继承完整插件/MCP 是重负

## 关键检查点

- [ ] logSpeech 多条写入必须单次 appendChatLog(单写调用保序),禁止逐行 fire-and-forget
- [ ] 所有 chat-log 写入经 logChain 串行排队(连发气泡的批量 append 也不许竞态)
- [ ] chat 问答路径用裸 chatBrain(失败明说);reaction/打招呼才走 withFallback
- [ ] PERSONA_PROMPT 含「不知道的事情老实说不知道,不要编造」边界
- [ ] run_claude_code 的 timeout_ms=0 语义为不限时(CLI 自身网络超时兜底)
- [ ] Rust 参数与 core CLAUDE_CODE_ARGS 保持同步(rust-args-contract.test.ts 锁死)

## 治疗方案

1. **保序拆 ts**:appendRound 改对象参数(user/pet 各自 ts);main.ts 提问记提交时刻、回话记到达时刻;成对两行合并单次 appendChatLog;EV_SPEECH 广播仍逐条
2. **降级透明**:rearmBrain 拆 brain(降级包,reaction 用)/ chatBrain(原生,chat 用);chat catch 走 chatFailLine(reason) 气泡 + 落盘,原因(超时/退出码/空输出)进记录窗
3. **人格诚实**:PERSONA_PROMPT 追加「不知道的事情(比如系统状态、开了几个终端)老实说不知道,不要编造」
4. **取消超时(用户裁决)**:Rust timeout_ms==0 分支不限时;桌面 `new ClaudeCodeBrain(runner, 0)`;claude-code 不再挂「开小差」兜底计时,完全按大模型返回节奏显示;真卡死时拖拽/退出仍可用,重启即解

测试:core lines.test.ts 新增 3 例、cli-brain 增 1 例;desktop chat-history 更新 3 例;prebuild 全绿(211 例)+ cargo check 过。

备选未采纳:`--bare` 最小模式(启动开销 -90%、tokens -94%)实测有效,但用户裁决取消超时优先;若未来仍嫌慢可再议 `--bare` 或 `--model haiku`(实测 haiku 收益仅 ~1.4s,网络往返主导)。

**相关病例:**
- [002 自动说话过于频繁 + 聊天期误导](002-auto-speech-flood-and-chat-mislead.md) — 同属说话通路质量线:001 治「说什么/怎么记」,002 治「什么时候说」

## 就诊历史

### 2026-09-29 首次发现(发病 18:03,日志时间戳)
- 用户在记录窗发现「回答在提问前」且答非所问
- 读日志 + grep 文案库 + 掐表实测,三层病因全部确诊

### 2026-09-30 修复
- A(保序拆 ts)/ B(降级透明带原因)/ C(人格诚实)/ D'(取消超时)四项落地
- commit: b4a6fab

### 2026-09-30 复诊(review 发现同类隐患)
- 代码审查发现:连发气泡的多次 logSpeech 单条 append 仍是同类竞态(气泡行可能互换顺序)
- logSpeech 改 logChain 串行排队(同 persistChain 模式),整个 append 竞态类问题闭环
- commit: 091efbf
