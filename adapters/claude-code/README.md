# Claude Code 真适配器（M1-3）

把 Claude Agent SDK 的 `query()` 流翻成归一化事件、把控制消息翻回 SDK，与 mock 实现**同一 `BackendAdapter` 接口**——现有 UI 直接消费。

## 结构

| 文件 | 职责 |
|---|---|
| `messages.ts` | SDK 消息的最小结构类型（只声明消费的字段，基于 M1-1/M1-2 实测录制的真实形状） |
| `translate.ts` | `ClaudeStreamTranslator`：SDK 消息流 → 归一化事件（纯、有状态维护归属映射） |
| `adapter.ts` | `ClaudeCodeAdapter`：`query()` + `canUseTool` 桥 + 控制消息路由，实现 `BackendAdapter` |
| `__fixtures__/two-subagents.jsonl` | M1-2 录制的真实 SDK 流（2 并行子 agent + 各跑一条 echo），单测 fixture |

## 关键设计（源自 spike）

- **铁律（PRD §6）**：消息流为归属与可见性的主数据源；`canUseTool` 仅当权限决策通道（会被"安全工具自动放行"短路）。
- **子 agent agentId = 派生它的 `Agent` tool_use 的 id**（= 其消息携带的 `parent_tool_use_id`，M1-2 钉死）。`Agent` 派生同时产 `tool.requested`（记 `toolUseOrigin[spawnId]=spawner`）与 `subagent.spawned`（`parentToolUseId` 自指），reducer 据此建派生树；嵌套由同一 `parent_tool_use_id` 递归自洽。
- **归属查询** `translator.attribute(toolUseId)`：适配器的 `canUseTool` 桥用 `opts.toolUseID` 关联到发起子 agent（M1-2 主路径）。
- **`session.result` 终态只发一次**：背景子 agent 会产多条 `result` 消息，故适配器在 `query` 迭代结束时收尾发一次，中间 `result` 只更新上下文占用。
- **子 agent 生命周期**：`task_started`→`subagent.status: running`、`task_progress`→带 label、`task_notification`→`subagent.finished`（`task_id`↔`tool_use_id` 由 `task_started` 建映射）。

## 构建过程中的实测决策

- **Opus 4.8 默认 `thinking.display='omitted'`**：thinking 块文本为空，翻译层不产 `agent.thinking`。若要展示思考，M1-4 让适配器传 `thinking display='summarized'`。
- **`canUseTool` 返回形状** `{ behavior:'allow', updatedInput }` / `{ behavior:'deny', message }`（M1-2 钉死）；`opts.title`/`decisionReason`/`blockedPath` 直映 §8.2 的 `title`/`reason`/`dangerous`。

## 验证

- 翻译层单测（10）：用真实 fixture 钉死每类事件映射 + 归属查询 + 合成消息覆盖 thinking/SendMessage。
- 适配器单测（6）：注入 mock query 回放真实流，验事件产出、`canUseTool`→权限事件桥（含 M1-2 归属）、准否路由、AskUserQuestion 桥、`stop()` 生命周期——全程不碰真实 SDK。
- 端到端「UI 直接消费」由 @shared 契约保证（翻译产出的事件形状正是 M0-5 reducer 消费的契约，reducer 侧 M0-5 已单测），M1-5 真跑确认。

## 留给 M1-4 / M1-5（诚实清单）

| 项 | 交给 |
|---|---|
| 接入应用、mock↔real 适配器切换、真进程生命周期 | M1-4 |
| `thinking display='summarized'` 决策（是否展示思考） | M1-4 |
| `permission.setMode` 会话中改模式的 SDK 支持度 | M1-4 |
| 未声明字段 `toolUseID` 的契约测试（§12：字段缺失即响铃）；已钉版本 `^0.3.212` | M1-4 |
| AskUserQuestion 应答的 `updatedInput` 精确形状（路由已通，形状待真跑核对） | M1-5 |
| 后台/嵌套归属、端到端三件套 UI | M1-5 真跑 |
