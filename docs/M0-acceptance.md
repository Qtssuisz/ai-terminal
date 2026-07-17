# M0 闭环验收报告

| 项 | 内容 |
|---|---|
| 里程碑 | M0 骨架（真终端 + mock 驱动的权限/提问/teams 三件套） |
| 验收日期 | 2026-07-17 |
| 验收 commit | `ccf1fe3`（main） |
| 执行 | Claude（本会话） |
| 结论 | **通过** · 零真实 CLI、零鉴权依赖 |

---

## 1. PRD §15 成功指标逐条对照

### 指标一 · 假数据下，三类 UI（权限/提问/teams）可完整渲染与交互 —— ✅

由 mock 适配器（`adapters/mock`）按剧本播放归一化事件驱动，三类 UI 均完整渲染，且交互能回传控制消息并改变剧本走向。

| UI | 渲染 | 交互回传 | E2E 覆盖 |
|---|---|---|---|
| 权限（非模态堆叠卡片） | §8.2 四段全还原：`Bash command · from the async-ws-pr3 agent` / 命令 / 描述 / 触发原因 | 允许一次·总是·编辑·拒绝 → `permission.respond`，准否走不同剧本分支 | `权限卡片：§8.2 真实例还原` / `拒绝→失败态` / `放行→完成` |
| 提问（聚焦式浮层） | AskUserQuestion 多选，未选禁止提交 | 选择 → `question.answer`，决定派几个子 agent | `提问浮层：多选、未选禁提交、提交即关` |
| teams 面板 | 按需唤出、派生树缩进、lane 状态色、SendMessage 消息流、上下文条 | 唤出/收起；角标随活跃/等待变化 | `teams 面板：按需唤出、角标、派生树` |

### 指标二 · 多 agent 并行时，用户能在 3 秒内判断"谁在做什么、谁在等我" —— ✅

这条是本产品的存在理由，M0-7 专门为它推翻了「模态权限浮层」的初始设计：

- **"谁在做什么"**：teams 面板每个 agent 一条 lane，实时显示状态（协调中/运行中/等待用户/排队/后台/完成/失败）与进度；派生树把子 agent 缩进挂在主 agent 下。
- **"谁在等我"**：标题栏 Teams 角标在有 agent 活跃时提示计数，有人等你授权时变强调色并显示「N 等你」。
- **关键**：权限请求改为**非模态堆叠卡片**，可与 teams 面板同屏并存——用户能一边看"谁在等我"一边决定先批谁。模态设计下 backdrop 会挡住面板，恰好废掉这条指标；E2E 用例 `权限卡片非模态：弹出时 teams 面板仍能打开` 就是这条的可执行断言。
- **并发不阻塞**：一个 agent 卡在等用户授权时，后台 agent 照常推进（E2E `一个 agent 卡在等用户时，后台 agent 不受阻塞`，对应 PRD §3 核心场景）。

> 注：「3 秒」是体验目标，M0 用 mock 剧本验证了信息的**可得性与结构**（状态、归属、并发可视）；真实多 agent 负载下的主观时延待 M1 接真实 CLI 后回归。

---

## 2. 零真实 CLI、零鉴权 —— ✅

- 全程由 `adapters/mock` 播放脚本化事件驱动，不 spawn 任何 `claude`/`codex` 二进制。
- 不读 keychain、不设 `ANTHROPIC_API_KEY`、不涉及任何 OAuth/登录路径。
- 终端外壳（`node-pty`）起的是用户本机登录 shell，与鉴权无关。
- mock 触发器由编译期标志 `__MOCK_TRIGGER__` 门控，**生产构建中被完全 tree-shake 剔除**（验收中 `grep -c "跑 mock 剧本" 生产包 == 0`）。

---

## 3. 测试计数与覆盖

最终验收（commit `ccf1fe3`，main）：

| 层 | 计数 | 说明 |
|---|---|---|
| 单元 + 集成（vitest） | **37 passed** | 见下方分解 |
| 端到端（Playwright，真实 Electron + PTY + DOM） | **10 passed** | retries=0 裸跑连续 3 轮 10/10 |
| PTY 冒烟（Electron ABI 往返） | **passed** | 写入命令 → shell 执行 → 输出带回 |

**单测分解（37）**

- `renderer/src/session/state.test.ts`（13）—— 事件流折叠成 UI 状态的 reducer：派生树、成环保护、归属降级、lane 状态、权限堆叠并存/去重、活跃计数、会话重置。
- `adapters/mock/script.test.ts`（11）—— 剧本两分支、事件种类覆盖、中断语义、控制消息去向。
- `main/terminal.test.ts`（8）—— PTY 接线、窗口归属校验、尺寸钳制、退出清理。
- `main/session.test.ts`（5）—— 主进程会话接线，session:start/event/control 三通道。

**E2E 覆盖清单（10）**

- 终端（3）：敲命令执行并回显 · 多 tab 开关与焦点移交 · 窗口 resize 传到 PTY（`tput cols` 变化）。
- teams（1）：按需唤出 · 角标 · 派生树缩进 · 消息流。
- 权限（4）：§8.2 四段还原 · **非模态：弹出时 teams 仍能打开** · 拒绝走失败分支 · 放行走完成分支。
- 提问（1）：多选 · 未选禁提交 · 提交即关。
- §3 核心场景（1）：一个 agent 等用户时后台不受阻塞。

---

## 4. 验收过程中发现并修复的真 bug

**`useSession` 订阅在 StrictMode 下丢监听器**（commit `5c2f514`）

整套 E2E 连跑偶发失败、隔离跑却稳定。定性排查确认：不是产品逻辑错（隔离 3/3、逻辑有确定性单测），不是跨用例污染（每条 E2E 独立主进程），而是 `useSession` 用 ref 守卫防重复订阅——但 StrictMode（dev/e2e 构建开启）的 effect 执行序是 mount→cleanup→mount，守卫导致第二次 mount 提前返回、既不重订也不留 cleanup，最终一个监听器都不剩、剧本事件全丢。

修复：去掉 ref 守卫，让 cleanup 各管各的。修后 retries=0 裸跑连续 3 轮 10/10（修前约 4 轮挂 2 轮）。Playwright 保留 retries=1 仅作 OS/infra 层薄兜底，不用于掩盖此 bug。

> 教训记录：这个 flaky 一度被误诊为「Electron 启动时序抖动」并配了 retries=2。正确做法是先定性、找到确定性根因、修掉，再用证据（retries=0 多轮裸跑）证明，而非用 retry 刷绿。

---

## 5. 复现方式

```bash
npm install            # postinstall 会 electron-rebuild node-pty
npm test               # 37 单元/集成
npm run test:e2e       # 10 端到端（会先 build:e2e）
npm run test:pty       # PTY 往返冒烟
npm run dev            # 手动把玩：标题栏「▶ 跑 mock 剧本」点火
```

M0 闭环。下一步 M1 前置：auth spike（SDK 免 key 能否走订阅登录）+ 确认子 agent 权限归属取值字段。
