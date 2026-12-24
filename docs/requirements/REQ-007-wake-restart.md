# REQ-007 唤醒双模式(ensure 幂等 / restart 杀旧起新)

## 1. 背景

桌面端靠 `npm run dev`(tauri dev)拉起,进程树是 npm → tauri dev → vite + cargo → app 二进制。代码更新后(尤其 Rust 侧或 HMR 覆盖不到的场景),老进程还在跑旧逻辑——REQ-006 验收时就遇到「桌面端在跑旧代码」的问题。原 wake 只有幂等语义(已在跑什么都不做),没有「换一只新团子」的通路。

## 2. 裁决记录(用户原话 = 验收口径)

2026-10-14 用户原话:

- 「是不是还需要加一个东西 当唤醒团子时 应该先检查一下当前的进程是否有团子 如果有杀死老的进程 打开新的进程」

设计澄清(关键裁决):wake 有两个调用方——SessionStart hook(每次开会话都跑)与 `/tuanzi` skill(每次必调)。「凡唤醒必杀旧起新」会让每次开会话团子都闪死重启,不可接受。用户拍板:

- **双模式**:SessionStart / 日常 /tuanzi 保持幂等(`ensure`);新增「重启团子」语义(`restart`)才杀旧树起新

(「老了才杀」的自动侦测方案因信号不可靠被否,不作;vite HMR 本来就覆盖前端改动)

## 3. 确认的方案

### 3.1 双模式语义

```
wakeDesktop(repoPath, deps, mode)
  ├─ ensure(默认,现状):在跑 → already 不动;没跑 → 拉起 spawned
  └─ restart:仓库可解析 → 杀旧树 → 拉起
        ├─ 之前在跑 → restarted
        └─ 之前没跑 → spawned(仍清残余:旧 vite 不死透,1420 strictPort 起不来)
```

- **killTree 抛错 → failed 不拉起**:杀不掉旧的就别双开(双宠物比没团子更糟)
- 仓库不可解析 → no-repo,不杀不拉

### 3.2 杀树实现(总预算 ~2.5s,不无限等)

1. `desktop.json` 读 app pid → SIGTERM → 1.5s 轮询等退 → 不死补 SIGKILL(tauri dev 见 app 死会跟着收摊)
2. `pkill -f "<repoRoot>/node_modules/.bin/"` 清 tauri/vite 残余——**全路径 pattern,误伤不到别的项目与 MCP server**;500ms pgrep 确认不死补 -9
3. 轮询确认后 detached spawn `npm run dev`(仍 fire-and-forget,绝不等编译)

### 3.3 通路接线

- `tuanzi_wake` MCP 工具加可选入参 `restart?: boolean`(默认 false);结果文案加 `restarted` 档
- `/tuanzi` skill 合同:日常叫醒幂等不变;**用户说「重启团子/刷新团子/换新版」或桌面代码刚更新时**才 `restart: true`
- SessionStart hook 不动(永远 ensure)

## 4. 验收清单

- [x] wakeDesktop 双模式 + 5 条新测试(顺序断言先杀后拉 / 没跑清残余 / no-repo 不杀不拉 / kill 抛错不双开 / ensure 不杀回归)
- [x] MCP `tuanzi_wake` 加 restart 入参,文案有 restarted 档
- [x] SKILL.md 合同更新(幂等默认 + restart 触发词)
- [x] `npm run prebuild` 全绿
- [ ] 实跑:代码更新后 `restart: true` 一次,确认老进程死透、新团子上桌
