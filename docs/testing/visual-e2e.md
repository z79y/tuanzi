# 团子真实桌面视觉 E2E

> 目标：测试看到的画面必须和用户实际看到的团子一致。动作日志只能辅助，不能作为视觉通过依据。

## 运行

```bash
npm run test:visual
```

首次或产品代码更新后，命令会先构建当前 release 桌面二进制。依赖和 Rust 已构建过、只想重复视觉场景时：

```bash
npm run test:visual -- --skip-build
```

## 它实际做了什么

1. 为本次测试创建独立临时 HOME 和 `~/.tuanzi`；只读复制真实状态作为初始数据，测试事件不会写回真实宠物。
2. 启动真实 `tuanzi-desktop` release 进程，通过临时 `desktop.json` 确认测试 PID。
3. 用 macOS System Events 按 PID 找到真实团子窗口，用 `screencapture` 截取用户屏幕上的实际画面。
4. 向临时 `events.jsonl` 注入一次构建成功事件，连续截取事件前后的真实窗口帧。
5. 直接解码 PNG，测量蓝色团子连通区域的中心位置变化，判断是否发生真实上跳。
6. 检查绿测印记已解锁的临时存档，验证最终画面仍不包含绿点。
7. 注入一次失败命令事件，测量真实主体高度收缩，确认立即播放垂头轻压动作，而不是只等待异步气泡。
8. 只结束本次测试 PID，保留截图与报告，再删除临时 HOME。

**没有用 `skin.play`、内部动作日志或单元测试结果代替真实画面。**

## 当前视觉场景

| 场景 | 通过依据 |
|------|----------|
| 构建成功 | 事件后真实蓝色主体的中心 Y 明显向上移动；阈值同时考虑事件前呼吸波动 |
| 绿测印记隐藏 | 临时图鉴确实存在 `green-test-mark` 解锁记录，但真实截图中的亮绿色印记像素为 0 |
| 失败命令 | 事件后真实蓝色主体高度明显收缩；单纯位移或呼吸不能冒充垂头动作 |

聊天窗、设置窗和其余自定义动作尚未逐项纳入真实视觉场景，不能用本入口宣称它们已经完成视觉验收。

## 证据与报告

每次运行生成独立目录：

```text
artifacts/visual-e2e/<timestamp>/
├── build-before-*.png       # 事件前基线帧
├── build-after-*.png        # 事件后连续真实帧
├── build-baseline.png       # 基线代表帧
├── build-jump-peak.png      # 测得的跳起峰值帧
├── green-test-mark-hidden.png
├── failure-before-*.png      # 失败事件前基线帧
├── failure-after-*.png       # 失败事件后连续真实帧
├── failure-baseline.png
├── failure-sad-peak.png
├── desktop.log
├── report.json
└── report.md
```

`report.md` 可直接打开查看截图证据；`report.json` 保存向上位移、失败收缩、基线波动、阈值和绿色像素数。任一视觉断言失败时命令返回非零退出码，截图仍保留供排查。

## 环境要求与边界

- 仅支持 macOS；
- 需要给当前终端 / Claude Code 提供「辅助功能」权限，供 System Events 获取窗口位置；
- 需要「屏幕录制」权限，供 `screencapture` 读取真实画面；
- 测试期间会出现一只额外的临时团子，持续约十几秒，结束后自动关闭；
- 蓝色主体识别要求窗口里没有识别错误的大面积蓝色背景；识别失败会报错而不是假报通过；
- 绿色检测针对亮绿色印记，暗色桌面背景不计入；
- 真实 GUI 场景不纳入默认 `npm run test:all`，也不放入无头 GitHub Actions CI：macOS runner 不会自动获得当前用户终端的「屏幕录制」与「辅助功能」授权，不能把权限缺失静默记成通过；必须在已授权的 macOS 桌面会话中单独运行并保留截图证据。

## 像素测试

```bash
node --test --test-force-exit scripts/visual-image.test.mjs
```

覆盖零依赖 PNG 解码、蓝色主体位置、真实上跳判定、失败高度收缩、呼吸/位移误报排除和绿色印记识别。`test:visual` 会先运行这些纯函数测试，再启动真实桌面。
