# M1-4 · 接入应用 + 会话/进程生命周期

| 项 | 内容 |
|---|---|
| 单 | M1-4 · app 在 mock↔real 间切换，稳妥管理真进程 |
| 日期 | 2026-07-17 |
| 结论 | 真 Claude Code 后端已接入应用、驱动三块 UI；单发会话干净终止、无僵尸；M1-2 归属在真适配器实跑成立 |

---

## 1. 适配器工厂（mock↔real）

`main/session.ts` 的 `createAdapter(options)`：**默认真实 Claude Code**；`backend: 'mock'` 走脚本 mock（dev/测试不烧 quota）。`session:start` IPC 扩展为带 `{ backend?, prompt?, cwd? }`。dev 触发器：`▶ 跑 mock 剧本`（显式 `backend:'mock'`，E2E 走它）与 `▶ 真跑 Claude`（`backend:'claude-code'` + prompt）。

## 2. 单发会话模型（真跑逼出的关键决策）

首次真跑用**流式输入**驱动，结果 **query() 一直等下一条输入、单轮任务永不终止**（180s 超时、无 `session.result`）。改为**单发模式**：`start()` 发首轮 prompt 后即关闭输入流 → query() 跑完该轮即结束 → `session.result` 落地，与 mock 终态行为一致。多轮 `input.send` 归 §11 后续（当前惰性无效）。

> 这是"让真实数据当裁判"的又一例：流式输入本是照文档的合理选择，真跑才暴露它不终止。

## 3. 进程生命周期

- `stop()` → abort 传给 query 的 AbortController → SDK 终止 claude 子进程。
- 窗口关闭 `stopSession(windowId)`；应用退出 `stopAllSessions()`（`before-quit` 兜底，防僵尸）。
- 重开会话先 `stopSession` 再建新的，不叠。
- **实测无僵尸**：适配器级与应用级真跑后，`claude` 进程数均回到基线、无新增残留。

## 4. 真跑验证（两级，最小 quota）

**适配器级**（node + esbuild bundle 驱真 `ClaudeCodeAdapter` + 真 SDK）：
- 事件序列完整：`session.started ×1 / tool.requested ×4（2 Agent + 2 Bash）/ subagent.spawned ×2 / subagent.status ×4 / tool.result ×4 / subagent.finished ×2 / agent.text / context.updated / session.result ×1`，`isError:false`，真实终态文本。
- **归属实跑成立**：让子 agent 触发 Write 权限 → `tool.permission_required` 的 `origin={ name:'general-purpose', isMain:false }`（M1-2 主路径在真适配器验穿）。
- `permission.setMode` no-op 不炸；`permission.respond` deny 端到端。

**应用级**（Playwright 驱真实后端）：点 `▶ 真跑 Claude` → teams 面板出 `["orchestrator","general-purpose","general-purpose"]`，真实 `task_progress` 标签（"Running Echo the letter A · Bash"）、真实 agent 文本、活跃角标——**真 Claude Code 驱动三块 UI**，截图留档（未入库）。

## 5. @shared 接缝回归（堵"两侧各自自认符合契约却分叉"的缝）

`renderer/src/session/adapter-seam.test.ts`：喂**翻译层对真实录制流的真实输出**（`__fixtures__/claude-adapter-events.json`，由 `translate.ts` 生成）进真 reducer，断言建出正确派生树。归属树是命根，专门守卫；fixture 随翻译层变化需重生成。

## 6. README「待真跑核对」清单收口

| 项 | 状态 |
|---|---|
| 后台子 agent 归属 | ✅ 真跑成立（2 子 agent 均后台，`task_started/notification` 归位正确） |
| 进程 setMode 支持度 | ✅ 现为 no-op、不炸；真实 mid-session 改模式 SDK 支持待后续需要时再确认 |
| 未声明字段 `toolUseID` 契约 | ✅ 真跑回调确带 `toolUseID`（归属靠它成立）；版本已钉 `^0.3.212` |
| AskUserQuestion 应答 `updatedInput` 形状 | ⏳ 未触发（echo/write 任务里 agent 未调 AskUserQuestion，难强制）——路由已通，形状留 M1-5 真遇到提问时核对 |
| 嵌套子 agent（孙 agent）归属 | ⏳ 未单独触发；机制为同一 `parent_tool_use_id` 递归，留 M1-5 |
| thinking 默认 | ✅ 不传 `summarized`、不展示思考（PM 定，省 token/噪音） |

## 7. 验证汇总

- 56 单测（+3 接缝回归）+ 10 E2E（mock 路径不受工厂改动影响）全绿；typecheck 干净。
- 真跑：适配器级 + 应用级各一次最小会话，均干净终止、无僵尸。

M1-4 完成。M1-5 端到端验收（含 AskUserQuestion 应答形状、嵌套归属真遇到时钉死）。
