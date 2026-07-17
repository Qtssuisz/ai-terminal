# M2-2 · UI 多轮（对话面板）

| 项 | 内容 |
|---|---|
| 单 | M2-2 · UI 多轮（把长驻流式地基接到界面） |
| 日期 | 2026-07-17 |
| 结论 | 会话对话面板落地：多轮输入框/历史/中断按钮 + 中断vs错误视觉区分；真跑多轮对话上下文经 UI 续接（888 召回） |

---

## 1. 交付

- **`SessionConversation`**（新组件）：对话记录（用户气泡 + agent 轮，按序配对）+ 输入框（Enter 发送、Shift+Enter 换行）+ 中断按钮（轮进行中时）。
- **`useSession`** 增：`sendInput`（起会话/喂后续轮）、`interrupt`（中断当前轮）、`turnRunning`（轮进行中 → 控中断按钮与输入可用态）、`userMessages`（对话记录）。
- **`App`**：会话对话面板（左，`会话` 切换、会话一起自动唤出），与终端（中）、teams（右）并列。
- 输入框空态即可起真实会话（首轮 prompt → `startSession`）；有会话则 `input.send` 喂后续轮。

## 2. 视觉区分（M2-0 Q4 / M2-1 契约落到像素）

`conv-agent` 的 `data-state`：
- `interrupted`（`turn.interrupted`）→ 标「已中断」、中性灰边，**不标红**。
- `error`（`isError` 且非中断）→ 红边、「出错」标签。
- `done` → 正常。
- `running`（未完成轮）→ 流式文本 + 跳动「…」。

绝不把用户中断当失败标红 —— 这是 M2-0 Q4 副产物（中断轮 `isError` 亦真）在 UI 层的兑现。

## 3. 验证

**组件测（5，jsdom + @testing-library/react）** —— 确定性、无 quota，锁死 UI 逻辑：
- 空态提示 + Enter 发送调 `sendInput`；多轮用户/agent 配对渲染；
- **中断轮 `data-state=interrupted`（非 error）、真错误 `data-state=error`**；
- 轮进行中显示中断按钮、点击调 `interrupt`、输入占位变「进行中」、Enter 不发送（防打断当前轮）。

**真跑多轮（Playwright 驱真实后端）** —— M2 验收视觉：
- 输入"记住 888"→"记住了。"→ 追问"刚才的数字?"→ **"888"**（上下文经 UI 多轮续接，`CONTEXT_CARRIED=true`）。截图留档（未入库）。
- 会话结束无僵尸。

**为何组件测而非 mock E2E**：mock 是脚本时间线、不产 `turn.completed`、不建模输入驱动的可中断轮；弯成对话后端是深坑。对话面板是「给定 SessionHandle 的纯渲染」，组件测能确定性摆出每个状态（轮进行中/中断轮/错误轮），正是对的粒度。真跑一次补端到端 + 视觉。

## 4. 顺带

- `scrollTo` 可选链：jsdom 未实现该方法，防御式 `?.scrollTo?.()`（真实浏览器无影响）。
- vitest include 加 `**/*.test.tsx`；组件测文件头 `// @vitest-environment jsdom` 单独切环境（默认仍 node）。

## 5. 验证汇总

- 68 单测（+5 组件测）+ 10 E2E（mock 路径不受面板改动影响）全绿；typecheck 干净。
- 真跑：多轮对话上下文经 UI 续接、无僵尸。

## 6. 遗留（非 M2 阻塞）

- lane 轮间「待命」态细化、对话面板与 teams 的布局在窄窗下的取舍。
- `resume`（重开历史会话）后续能力。
- 多问题 AskUserQuestion（>1）合并。
