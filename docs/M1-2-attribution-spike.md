# M1-2 · 子 agent 权限归属 spike 结论

| 项 | 内容 |
|---|---|
| 单 | M1-2 · 子 agent 权限归属字段 spike |
| 日期 | 2026-07-17 |
| SDK | `@anthropic-ai/claude-agent-sdk@0.3.212` |
| 方向（M1-1 已锁） | 关联而非直取 |
| 结论 | 归位链钉死：**callback `toolUseID` → 流中该 tool_use 的消息 `parent_tool_use_id` → 派生它的 `Agent` tool_use → `subagent_type`**。时机安全（tool_use 先于权限回调到达）。 |

---

## 1. 归位链（钉死，5 次探针一致）

```
canUseTool(toolName, input, opts)
        │ opts.toolUseID  ← 本次待授权工具调用的 tool_use id（join key）
        ▼
流中找到该 tool_use 所在的 assistant 消息
        │ message.parent_tool_use_id   ← 子 agent 归属边
        ▼
该 id 恰等于派生此子 agent 的 Agent tool_use 的 id
        │ Agent tool_use.input.subagent_type   ← 子 agent 名
        ▼
归位完成
```

实测对照（write-values 探针）：

| 字段 | 值 | 含义 |
|---|---|---|
| `canUseTool` opts.`toolUseID` | `toolu_01AJgw…` | 待授权的 Write 调用 |
| 该 Write 消息的 `parent_tool_use_id` | `toolu_01H5SU…` | 归属边 |
| 主 agent 消息里的 `Agent` tool_use id | `toolu_01H5SU…` | **相等** ✅ |
| 该 `Agent` tool_use 的 `subagent_type` | `general-purpose` | 子 agent 名 |

- 派生子 agent 的工具名是 **`Agent`**（不是 `Task`）；其 `input.subagent_type` 即名字。
- 连 **tool_result / user 消息也带 `parent_tool_use_id`**，归属贯穿子 agent 的整段上下文。

## 2. 关联时机（安全）

deny 探针实测：Write 的 tool_use 出现在流里（seq 7）**早于** `canUseTool` 触发（seq 8）。
即**权限回调触发时，对应 tool_use 及其 `parent_tool_use_id` 已在流里**——适配器在收到权限请求时已完成归位，无需等待。据此设计：适配器以流为准维护 `toolUseId → parentToolUseId → subagentType` 映射，`canUseTool` 只做「决策 + 补 UI 字段」。

## 3. 并发（已验）

parallel-2 探针：主 agent 同批派 2 个子 agent，两条 Bash 的 `parent_tool_use_id` 分别等于各自 `Agent` 派生 id（`toolu_01BkFN…` / `toolu_01Aidz…`），**互不串扰、可分别归位**。

## 4. 重要发现：canUseTool 会被「安全工具自动放行」短路

5 次探针里，`Task` 与 `Bash echo` **从不触发** `canUseTool`（被判定安全、自动放行直接执行）；只有 `Write` 这类必审工具才触发回调。印证 PRD §12 的短路风险。

**对 M1-3 的含义**：`canUseTool` 只覆盖「真正需要授权」的请求——权限浮层本就该只对这些弹。但 teams 面板要显示**全部**子 agent 活动（含自动放行的工具），故适配器必须**以消息流为主数据源**，`canUseTool` 仅作权限决策通道。二者解耦：流负责归属与可见性，回调负责准否。

## 5. 文档 vs 运行时的偏差（诚实记录）

M1-1 据官方文档得出「`canUseTool` 不带发起子 agent 标识」。**运行时实测推翻了这一点**：回调第三参数 `opts` 的实际字段比 SDK `.d.ts` 声明的多——

```
.d.ts 声明: signal, suggestions, blockedPath, decisionReason, title, displayName
运行时实有: …上述 + description, toolUseID, agentID, requestId
```

即运行时**确有 `agentID`**（一个 16-hex 不透明 agent 实例 id，如 `a8ddabcf0b6a4d465`）。但它不是 `toolu_` id、也不直接给 `subagent_type`，需另建 `agentID → agent` 查找表。故：

- **主路径用 §1 的 `toolUseID`→流关联**（字段有文档、自包含、稳）。
- `agentID` 作**旁证**，不作主依据（未文档化、可能变）。

## 6. 对 M1-3 的直接输入

`canUseTool` opts 现成可映射到我们 §8.2 的 `tool.permission_required` 字段：

| 归一化事件字段（§8.2 / v0.10） | SDK 来源 |
|---|---|
| `title` | opts.`title`（平台渲染好的整句） |
| `reason`（触发原因） | opts.`decisionReason` |
| `toolName` / `command` | `toolName` / `input.command` |
| `origin`（发起 agent） | 由 §1 归位链得 `subagentType` |
| `dangerous` | 结合 opts.`blockedPath` 与工具类型判定 |
| `parentToolUseId` | 该 tool_use 消息的 `parent_tool_use_id` |
| **返回形状** | `{ behavior: 'allow', updatedInput }` / `{ behavior: 'deny', message }` —— **本探针实测有效**，M1-1 遗留的形状歧义就此钉死为 `behavior` 形 |

驱动前提：`canUseTool` 要触发，须以 **streaming 输入**或标准调用驱动、且工具非「安全自动放行」类；探针证实 `Write` 稳定触发、`echo`/`Task` 不触发。

## 7. 边界：已验 / 待验

| 边界 | 状态 |
|---|---|
| 并发多权限请求分别归位 | ✅ 已验（§3） |
| 关联时机（tool_use 先于回调） | ✅ 已验（§2） |
| 后台子 agent | ⏳ 未单独验；机制上后台 agent 的消息同样带 `parent_tool_use_id`（探针里见 `background_tasks_changed`/`task_notification` 生命周期信号），归位链应一致，M1-3 落地时随真实事件确认 |
| 嵌套子 agent（孙 agent） | ⏳ 未单独验；机制自然递归（孙的消息 parent = 子的 `Agent` 派生 id，该 id 自身又挂在子的消息上、parent = 主的派生 id），M1-3 落地时确认 |

后台/嵌套未烧额外 quota 单验——归位链是同一个 `parent_tool_use_id` 递归,机制上自洽,留 M1-3 用真实多层任务确认。

## 8. 复现

```bash
cd scratchpad/auth-spike && npm i @anthropic-ai/claude-agent-sdk@latest
env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN node attribution.mjs   # 并发 2 子 agent，流归属
env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN node write-values.mjs  # 强制 Write 触发 canUseTool，取 toolUseID/agentID 值
```

harness 在 scratchpad，隔离不入库；探针一律 echo/deny，零到可忽略副作用（Write 全 deny，未落盘）。

## 9. 待 PM 回填 PRD

- §8.4 / §11：子 agent 权限归位机制**钉死**为「`canUseTool` opts.`toolUseID` → 流中 `parent_tool_use_id` → `Agent` 派生 `subagent_type`」；适配器以**消息流为主数据源**、`canUseTool` 仅作决策+补 UI 字段。
- §11：`canUseTool` 返回形状定为 `{ behavior:'allow'|'deny', updatedInput?/message? }`（M1-1 遗留歧义已实测钉死）。
- §12：SDK 权限回调被「安全工具自动放行」短路已实测证实——对策不是靠回调看全貌，而是 teams 归属/可见性走消息流，回调只管准否。
- 备注：运行时 `canUseTool` opts 含未文档化的 `agentID`/`toolUseID`/`requestId`；主用 `toolUseID`，`agentID` 旁证。
