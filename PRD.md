# AI Terminal — 产品需求文档 (PRD)

| 项 | 内容 |
|---|---|
| 工作名 | AI Terminal |
| 版本 | v0.20 |
| 日期 | 2026-07-16 |
| 状态 | 草案 · 待评审 |
| PM | Claude（本会话） |
| 负责人/开发 | Harry |
| 目标平台 | macOS 优先，后续跨平台 |

> 更新约定：本文件为唯一活文档，定期整体更新覆盖，不留历史版本。日常任务变更以"派单"下发，不修改本文档。

---

## 1. 背景与问题

Agentic 编码 CLI（Claude Code、Codex 等）目前有两种界面形态，都有明显短板：

- **纯终端（含 Ghostty 换肤）**：终端模拟器只收到"在某行某列画某字符"的字节流，拿不到语义事件。所以它只能换肤（颜色/字体/窗口），**无法**把权限请求、提问、多 agent 状态变成原生 UI。想从画好的字符里反推语义 = 屏幕抓取，脆且不可靠。
- **IDE 插件（如 VS Code 的 Claude Code 面板）**：能渲染原生 diff/权限/plan，但它把整个会话压成**一条线性对话时间线**，子 agent 只是折叠的工具块，没有多 agent 看板、派生树、按 agent 归属的提问。官方文档也承认其后台任务可见性弱于 CLI。

**机会**：Agent SDK / 结构化输出里其实带着做好这些 UI 所需的全部数据（`parent_tool_use_id` 归属、`Agent` 工具的 `subagent_type`、`agentId`、后台并行、`SendMessage` agent 间通信、`canUseTool` 权限回调、`AskUserQuestion`）。谁把这些渲染成 **teams-first** 的界面，谁就补上了现有工具最弱的一环。

---

## 2. 产品愿景与定位

**一句话**：一个内嵌真终端的桌面应用——普通命令照常在终端里跑，一旦运行编码 agent，就以结构化模式驱动它，并渲染原生的富 UI（权限弹窗、agent teams 泳道、子 agent 提问归位、diff 审阅）。

**定位**：不是"给终端换肤"，也不是"又一个线性对话面板"，而是**以多 agent 协作可视化为核心**的终端。一套 UI 通过适配器层同时支持 Claude Code 与（二期）Codex。

**边界原则**：
- 富 UI 只在"结构化模式"下渲染；交互式 TUI 一律走普通终端透传，不做屏幕抓取。
- 不处理鉴权：只拉起用户本机**已登录**的 CLI，其登录态自理。

---

## 3. 目标用户与场景

- **重度使用编码 agent 的开发者**：经常同时跑多个（子）agent，需要清楚"谁在做什么、谁卡住了、谁在问我"。
- **在 Claude Code 与 Codex 间切换的人**：想要一致的操作与视觉体验，不必学两套界面。

核心场景：一次任务被拆给多个并行子 agent，其中一个后台子 agent 需要用户回答一个多选问题——用户能**一眼分辨是哪个 agent 在问**，回答后该 agent 继续、其余不受阻塞。

---

## 4. 目标与非目标

**目标（本产品要做到）**
1. 是一个可用的真终端（内嵌 PTY，能跑任意 shell 命令）。
2. 运行 Claude Code 时，把权限请求、提问、子 agent 状态渲染成原生 UI。
3. **Teams-first**：多 agent 并行泳道 + 派生树 + 按 agent 归属的提问/权限。
4. 架构上为多后端设计：归一化事件模型 + 每后端一个适配器；二期接入 Codex 只写适配器、不改 UI。

**非目标（明确不做）**
- **不实现、不嵌入、不中介任何认证**。要求用户自行用官方 `claude` CLI 完成登录（`/login`，订阅账号）；AI Terminal 仅托管并运行该二进制，登录完全由 CLI 自理。核心原则："我们是终端，不是认证代理"。
- 不做云端/远程执行、不做团队协作服务端。
- 不对交互式 TUI 做屏幕抓取以"猜"语义。
- 不自研终端渲染引擎或 LLM。
- 初版不追求跨平台与签名分发（macOS 本地开发优先）。

---

## 5. 核心概念与术语

- **后端 (Backend)**：一个受支持的 agent CLI（`claude-code`、`codex`）。
- **适配器 (Adapter)**：把某后端的结构化输出翻译成归一化事件、并把用户操作翻译回该后端的模块。
- **归一化事件 (Normalized Event)**：与后端无关的内部事件，UI 只认它。
- **会话 (Session)**：一次 agent 运行；可含主 agent 与多个子 agent。
- **Lane（泳道）**：UI 中代表一个 agent（含子 agent）的追踪条，带状态/进度。

---

## 6. 架构总览

三层，自下而上：

**第 1 层 · 终端外壳**
xterm.js 渲染 + node-pty 起 PTY。承载普通 shell 使用；agent 会话作为"区块"嵌入其中。参照 Wave Terminal 的 command-block 模型。

**第 2 层 · 后端适配器**
每个后端一个适配器：
- Claude Code：**Agent SDK（TS）`query()`** 驱动。**铁律：消息流为主数据源**（管归属与可见性——`parent_tool_use_id` 关联子 agent）；`canUseTool` 仅当权限决策通道（会被"安全工具自动放行"短路，Task/Bash echo 不触发，故不可作可见性来源）。`AskUserQuestion` 经 `canUseTool` → 提问事件（仅主 agent）。
- Codex（二期）：用其 **App Server / `exec` JSON** 驱动，映射到同一套事件。

**第 3 层 · 归一化事件模型 + UI**
适配器产出归一化事件，UI（React）据此渲染。UI 不感知后端差异。

数据流：`用户操作 → UI → 控制消息 → 适配器 → CLI`；`CLI → 适配器 → 归一化事件 → UI`。

IPC 契约通道（shared 层）：`session:start`（渲染进程订阅完再请求开跑，避免开场事件丢失）、`session:event`（后端→UI 事件）、`session:control`（UI→后端控制消息）。契约模块 `shared/ipc.ts`、`shared/terminal.ts`、`shared/theme.ts`（主题单一真相），统一从 `@shared` 单入口导出。

会话模型（M2-0 定案 · 长驻流式输入）：`start()` 开输入流并**常开**；`input.send` 喂后续轮；**轮边界信号 = `result` 消息**（每见一个 result 即本轮完成，可喂下一条）；会话结束 = 用户 stop / 关流。一个 translator 实例贯穿整个会话——归属/派生树状态自然累积（这是选长驻流式而非 resume-逐轮的决定性理由：逐轮新 query 会丢失前轮的树）。`resume`（SDK 落盘 `~/.claude/projects/`）真续接上下文、`session_id` 不变，留作**后续能力**（关应用后重开历史会话），不占主地基。（此前 M1 的单发模式为 SDK 行为所迫的权宜，M2-0 已取代。）

---

## 7. 归一化事件模型（草案）

后端 → UI 的事件（字段为草案，随实现细化）：

| 事件 | 关键字段 | 说明 |
|---|---|---|
| `session.started` | `sessionId, backend, cwd, model, mainAgent(AgentRef)` | 会话开始 |
| `agent.text` | `agentId, text, parentToolUseId?` | agent 输出文本（带归属） |
| `agent.thinking` | `agentId, text, parentToolUseId?` | 扩展思考块 |
| `tool.requested` | `agentId, toolUseId, name, input, parentToolUseId?` | agent 请求用某工具 |
| `tool.permission_required` | `toolUseId, toolName, origin(AgentRef), title, command?, description?, reason?, dangerous, options[]` | 需用户授权（字段见 §8.2；非 Bash 工具 command/description 可空，与 diff.proposed 配对） |
| `tool.result` | `toolUseId, result, isError` | 工具结果 |
| `subagent.spawned` | `agentId, subagentType, parentToolUseId, background` | 派生子 agent |
| `subagent.status` | `agentId, status(AgentStatus), progress?` | 子 agent 状态/进度 |
| `subagent.finished` | `agentId, summary, isError` | 子 agent 完成/失败 |
| `question.asked` | `questionId, agentId, question, options[], multiSelect` | 提问（带归属） |
| `diff.proposed` | `toolUseId, path, patch` | 文件改动预览 |
| `agent.message` | `fromAgentId, toAgentId, text` | agent 间消息（SendMessage） |
| `context.updated` | `usedTokens, maxTokens, pct` | 上下文占用 |
| `turn.completed` | `text, isError, interrupted` | 本轮完成（多轮；`interrupted` 分离中断与失败） |
| `session.result` | `result, isError` | 会话结束（仅真结束一次） |

UI → 后端的控制消息：

| 消息 | 字段 |
|---|---|
| `permission.respond` | 判别 union：allow_once / allow_always / deny 支仅带 `toolUseId`；edit 支须带 `toolUseId + updatedInput`（类型强制） |
| `question.answer` | `questionId, selection` |
| `input.send` | `text` |
| `permission.setMode` | `mode(default/plan/acceptEdits/…)` |
| `session.interrupt` | `sessionId` |

> 设计原则：**按能力超集设计，优雅降级**。某后端拿不到 `parentToolUseId` 时，归属退化为"按会话分组"而非"按 agent 精确归位"。
>
> v0.7 已应用（M0-2 实测收紧）：事件同时带 `agentId`（稳定，→ lane）与 `parentToolUseId`（→ 派生树），适配器负责由后者映射前者；`session.started` 增 `mainAgent`；`tool.permission_required` 展开为 §8.2 字段；`permission.respond` 拆判别 union；`AgentStatus` 含 `failed`、`subagent.finished` 增 `isError`。
>
> v0.13（M1-3 实测）：`session.result` 为终态、迭代结束只发一次（真实流中背景子 agent 各产一条 `result`，中间的仅更 `context.updated`）；`subagent.spawned.agentId` = 派生它的 `Agent` tool_use id。
>
> v0.17（M2-0 · 多轮）：SDK 的 `result` 消息为**每轮一个**（M1 单发下恰=会话终态，v0.13 在该语境仍成立）。
>
> v0.18（M2-1 定案）：规范化层——**独立 `turn.completed { text, isError, interrupted }` 事件**表达本轮完成（选此而非 `result.final?` 标记：标记漏查即静默把中途轮当会话结束）；`session.result` 仅会话真结束发一次（stop/关流，`resulted` 守卫防重）。`interrupted` 分离"用户中断"与"失败"（中断轮 `isError` 亦真）；中断/错误轮 SDK `result` 为 `undefined`（非空串）→ `text` 默认 `''`。控制消息：`session.interrupt`→`q.interrupt()`（会话存活）、`permission.setMode`→`q.setPermissionMode()`（真生效）。

---

## 8. 功能需求

**8.1 终端外壳**
- 内嵌真 PTY，支持任意 shell 命令、多 tab。
- 复用 Claude 暖色主题（`shared/theme.ts` 为单一真相，取自 `MarkdownToPDF/ghostty-config`，含 ANSI 16 色）。
- **NFR（M0-4 落实）**：xterm scrollback 上限 10 万行（xterm 逐行预分配内存，勿照搬 ghostty 的 1e8）；PTY 操作校验窗口归属（terminal id 为渲染进程不可信输入，禁跨窗口操作，有专测）；向子进程剔除 `ELECTRON_*` 环境变量；xterm 保持 DOM 渲染器（不启用 canvas/webgl），使 `.xterm-rows` 保留真实文本以便 E2E 断言，勿为性能擅自切换。

**8.2 权限请求 UI**
- 收到 `tool.permission_required` 时以**非模态、可与 teams 面板并存的堆叠式卡片**呈现（不用全屏模态 backdrop——多 agent 并发下需边看 teams 边决定先批谁，见 §3/§15/§8.4）；多个待决请求堆叠可见，需应答（非自动消失的 toast）。展示工具名 + 命令/参数（危险操作高亮）。
- **展示发起 agent 与触发原因**（照平台真实提示还原）。真实例：
  - `Bash command · from the async-ws-pr3 agent`（← 发起 agent）
  - `git checkout main && git pull --ff-only …`（← 命令）+ `Checkout main and pull`（← 描述）
  - `Ask rule Bash(git checkout *) overrides auto mode for this command.`（← 触发原因）
- 选项：允许一次 / 总是允许 / 编辑 / 拒绝 → 回 `permission.respond`（简单场景可退化为 Yes/No）。
- 支持切换权限模式（default/plan/acceptEdits）。
- 数据来源（M1-2 实测）：权限事件字段直接来自 `canUseTool` 的 opts——`title`→title、`decisionReason`→reason、`blockedPath`/危险判定→dangerous；发起 agent 由归位链得出（§8.4）。
- 区分：**权限请求非模态**（多 agent 并发）；**提问浮层**（§8.4，仅主 agent、单个）可保持聚焦式。
- 设计沿革：v0.10 由"模态浮层"改为非模态——E2E 暴露模态 backdrop 会挡住 teams 面板，与 §3/§15"一眼看清谁在等我"冲突。

**8.3 Agent Teams 追踪（核心差异化）**
- 右侧 teams 面板：每个 agent（含子 agent）一条 lane，含头像/名字/状态/进度。**按需唤出，非默认常驻**（有 agent 活跃时可提示/角标）。
- 状态（AgentStatus）：协调中 / 运行中 / 等待用户 / 完成 / 排队 / 后台 / **失败**。
- **派生树**：展示 orchestrator → 子 agent → 孙 agent 的层级（`parentToolUseId`）。
- **agent 间消息流**：可视化 `SendMessage`。

**8.4 提问与来源归位**
- **当前范围（已定）**：所有提问（AskUserQuestion）统一走**主 agent**。子 agent 需要用户决策时，由主 agent 代为提出——弹出多选浮层正常应答。本期不做子 agent 提问的结构化归属（受平台约束：AskUserQuestion 不支持子 agent）。
- 提问应答形状（M1-5 实测）：经 `canUseTool` 的 `updatedInput.answers` 回传——键为 question 文本、值为选中 option 的 `label`（多选逗号分隔）；未答时 tool_result 为 "did not answer"。
- **子 agent 状态展示（本期重点）**：提问虽走主 agent，UI 仍在 teams 面板实时显示各子 agent 的状态 / 进度 / 输出（见 §8.3）。这是本期 teams-first 的主要价值。
- **权限请求归位（M1-2 已钉死）**：归位链——`canUseTool` 的 `toolUseID` → 流中该 tool_use 消息 → 其 `parent_tool_use_id` = 派生该子 agent 的 `Agent` tool_use 的 id → 该 tool_use 的 `input.subagent_type` 即子 agent 名。`tool_result` 亦带 `parent_tool_use_id`，归属贯穿子 agent 整段上下文。并发（各自 parent 不串扰）与时机（tool_use 早于权限回调到达、无需等待）均已实测。回调另带未声明的 `agentID`（不透明实例 id，需查找表）作旁证，主路径不依赖它。后台/嵌套为同一 `parent_tool_use_id` 递归，**已确认**（M1-5 嵌套真跑：主→child→grandchild 递归对上）。拿不到降级为按会话分组（§7）。
- **Backlog（后续再议，先记录）**：主 agent 代问时其文本常含子 agent 名字（非结构化）；后续可尝试从主 agent 文本推断"实际是哪个子 agent 需要此决策"，做软性来源标注。本期不实现。

**8.5 Diff / 审阅**
- `diff.proposed` 以并排 diff 呈现，可接受/拒绝/改后接受。

**8.6 状态与上下文**
- 底部状态栏：模型 / git 分支 / context 占用 / 活跃 agent 数。

**8.7 多轮对话面板（M2）**
- 对话记录（用户气泡 + agent 轮配对）、输入框（Enter 发送 / Shift+Enter 换行）、轮进行中出现中断按钮。空态起会话、有会话喂后续轮（`input.send`）。
- **视觉区分（硬性规则）**：用户中断（`interrupted:true`）标"已中断"、中性灰、**绝不标红**；真错误（`isError` 且非中断）才红。来源 M2-0 Q4。

---

## 9. 里程碑与范围切分

| 里程碑 | 范围 | 验收 |
|---|---|---|
| **M0 骨架** | 真终端 + 归一化事件模型 + mock 适配器 + 三类 UI | ✅ 完成（v0.10，commit 687d9fc） |
| **M1 Claude Code 适配器** | Agent SDK 驱动；权限/提问/归属；含 teams-first 可视化（派生树/lane/归属） | ✅ 完成（真跑多子 agent 验穿，§8.4 归属钉死；原"M2 Teams-first UI"已并入此处） |
| **M2 多轮对话会话** | M2-0 spike（长驻流式定案）→ M2-1 会话/进程改造 → M2-2 UI 多轮 | ✅ 完成（真跑多轮续接/中断正确；地基落 §6，v0.18） |
| **M3 审阅与外观** | §8.5 diff 审阅、SendMessage 真数据验证、thinking 展示、状态栏 | diff 可接受/拒绝；SendMessage 真数据下正确 |
| **M4 Codex 适配器** | App Server / `exec` JSON → 同一事件模型；后端切换 | 同一 UI 跑通 Codex，事件映射正确 |

**当前阶段**：M0/M1/M2 完成。下一段先做 **M4 Codex**（架构的首次外部审计，先于 M3 打磨——隐藏耦合越早暴露越便宜），以 **M4-0 Codex 事件 schema spike** 开头（沿用 spike-先行、真跑当裁判）。spike 大概率会逼出归一化模型/接口需调整处，那正是外部审计的价值。

---

## 10. 技术栈

- 外壳：Electron + TypeScript
- 终端：xterm.js + node-pty
- UI：React
- Claude Code 适配器：`@anthropic-ai/claude-agent-sdk`
- Codex 适配器（二期）：Codex App Server / `codex exec` JSON
- E2E 测试：Playwright（Electron/CDP，驱动真实 DOM，无需辅助功能权限，可无头/CI）；computer-use 手点为兜底

选型理由：全程 TS 便于直接复用 Agent SDK；与 Wave Terminal / opcode / Vibe Kanban 等参照项目栈一致，便于借鉴。

**已决 · Electron（而非 Tauri）**：产品价值在于与 Agent SDK（TS）+ node-pty 的进程内深度实时集成；Electron 自带 Node，二者可在主进程原地运行，无需跨语言 IPC。Tauri 的小包体优势对自用工具无意义，其 Rust 后端反而迫使 SDK 走 sidecar、node-pty 换 Rust PTY，得不偿失。

**已决（v0.4 修订）· 两条可行路径，M1 前用一次 auth spike 定夺；适配器接口对两者一致**

已验证的交互机制：
- **SDK 路径**：`canUseTool` 回调**同时**处理权限审批与 AskUserQuestion（返回 allow / deny / 改输入 / 记住规则），最省事，需 streaming 输入模式。ToS 将 SDK 认证定位为 API key；订阅登录用于分发属灰区，个人自用大概率可用（非 bare 二进制读 keychain）。
- **Raw CLI 路径**：`--input-format stream-json --output-format stream-json` 维持长会话多轮输入；交互式权限用 `--permission-prompt-tool <mcp>`——自托管一个 MCP 权限工具，Claude 每次权限决策调它、返回准否（启动等其连接 ≤ `MCP_TIMEOUT` 30s）。**订阅登录有保障**（非 bare 读 OAuth/keychain），姿态最干净。代价：多一个本地 MCP 权限服务；且 **AskUserQuestion 在 raw CLI 下的应答路径不如 SDK 清晰**。

**决策规则**：M1 先做 auth spike——验证 SDK `query()` 在**不设 `ANTHROPIC_API_KEY`** 时能否用订阅登录跑通。能 → M1 用 SDK（快、canUseTool 齐全）；被迫要 API key → 用 Raw CLI + permission-prompt-tool。两条路对上层暴露同一套归一化事件与控制消息。

**已定（v0.11 · M1-1 实测）· SDK 路径**：不设 `ANTHROPIC_API_KEY`/`ANTHROPIC_AUTH_TOKEN` 时 `query()` 跑通，`system.init` 回 `apiKeySource: "none"` 且真实返回结果——纯订阅 OAuth 鉴权，免 key 成立。通道定为 **SDK**（`canUseTool` 同时处理权限与提问）。Raw CLI 不启用，仅留调用形状备查。附注：`canUseTool` 返回形状官方文档有歧义（`{allow:true}` 系 vs `{behavior:"allow",updatedInput}` 系），M1-3 实测钉死。

**注意**：`--bare` 跳过 OAuth 且未来可能成为 `-p` 默认；必须显式走非 bare 以保住订阅登录。

---

## 11. 后端适配对照

| 归一化事件/能力 | Claude Code | Codex |
|---|---|---|
| 驱动方式 | Agent SDK `query()`（非 bare，订阅登录；M1-1 实测 `apiKeySource:none`） | spawn 已安装 codex（exec / app-server JSON） |
| 权限 | `canUseTool` 回调 | approval modes / hooks |
| 提问 | `AskUserQuestion` 工具 | 待确认其等价事件 |
| 子 agent 归属 | 已钉死：`toolUseID`→流中 tool_use→`parent_tool_use_id`→`Agent` tool_use 的 `input.subagent_type`；并发/时机已验；回调另带未声明 `agentID` 作旁证 | **需确认**是否带父 id，否则降级 |
| agent 间消息 | `SendMessage` | 待确认 |
| 鉴权 | 已登录 claude 自理（非 bare 读 OAuth/keychain，订阅登录） | 已登录 codex 自理 |
| 权限（交互） | SDK `canUseTool`：allow 返回 `{behavior:'allow'}`（**省略 `updatedInput`**——传 `{}` 会清空工具入参）；deny 返回 `{behavior:'deny',message}`；opts `title`/`decisionReason`/`blockedPath` 直映 §8.2 | approval modes / hooks |
| 提问（AskUserQuestion） | 支持，但**仅主 agent**（子 agent 不可用）；SDK 经 `canUseTool` 应答 | 待确认 |

> M4 前必须先核对 Codex App Server / exec 的事件 schema，确认归属与提问的可得性。

---

## 12. 风险与对策

| 风险 | 对策 |
|---|---|
| 两家 CLI 高速迭代，事件格式变动 | 变动收敛在适配器层；UI 与事件模型稳定 |
| Codex 结构化事件丰富度不及 Claude Code | 事件模型按超集设计，缺字段优雅降级 |
| "普通终端命令" 与 "agent 会话区块" 两态并存造成 UX 混乱 | M0 就设计好两态的视觉区隔与切换 |
| SDK 权限回调被 allow 规则/mode 短路，钩子收不到 | 参照权限评估顺序，必要处用 PreToolUse hook 兜底 |
| 依赖已停止维护的参照项目（Vibe Kanban） | 仅作学习/借鉴，不直接依赖其持续维护 |
| 订阅登录：个人自用清晰，但第三方分发"提供订阅登录"受 ToS 限制 | 采取"仅托管用户自有 CLI、不中介登录"姿态；大规模分发前与 Anthropic 确认，或改用 API key |
| 交互权限：SDK canUseTool 最省事但订阅登录属灰区；raw CLI 保登录但需自托管 MCP 权限工具 | M1 auth spike 定夺（见 §10）；适配器接口对两路一致 |
| **AskUserQuestion 不支持子 agent**（已验证）：多选提问只能来自主 agent | 提问归位仅对主 agent；子 agent 只归位权限/状态/输出，§8.4 已据此收敛 |
| 子 agent 权限请求归属 | **M1-2 已钉死**：`toolUseID`→流→`parent_tool_use_id`→`subagent_type`；并发/时机已验，后台/嵌套 M1-3 确认 |
| `canUseTool` 被"安全工具自动放行"短路（Task/Bash echo 不触发），只有必审工具触发 | 适配器以**消息流为主数据源**管归属与可见性，`canUseTool` 仅当准否通道——二者解耦 |
| 归位主路径依赖运行时存在但 `.d.ts` 未声明的 opts 字段（`toolUseID`） | 钉 SDK 版本（`@anthropic-ai/claude-agent-sdk@^0.3.212`）；契约测试（需真实 SDK，M1-4 落），字段缺失即响铃；备用按 `toolName+input+时序` 关联 |
| `--bare` 未来可能成 `-p` 默认，会跳过 OAuth 强制 API key | 显式以非 bare 运行；启动自检认证方式 |
| VSCode/Cursor 集成终端泄漏 `ELECTRON_RUN_AS_NODE=1`，令 electron 退化纯 Node、`require('electron')` 无 app | dev/start 脚本前置 `env -u ELECTRON_RUN_AS_NODE`（仅作用该进程）；跨平台写法 M1 补 |

---

## 13. 开源参照

- **Wave Terminal**（终端 + 应用区块外壳）— Apache-2.0
- **Vibe Kanban**（多 agent + 多后端编排；已转社区维护）— Apache-2.0
- **AgentAPI**（归一化事件模型形状；注意其为屏幕解析，实现改走 SDK）
- **opcode / claudecodeui**（权限/diff/会话面板参照）
- 官方 **claude-agent-sdk demos** / Codex SDK（干净的结构化驱动路径）

---

## 14. 决策记录（已确认）

1. **工作名**：沿用 **AI Terminal**。
2. **技术栈**：Electron + TypeScript + React + xterm.js + node-pty（Electron 而非 Tauri，理由见 §10）。
3. **平台**：首版仅 macOS，可接受。
4. **Claude Code 适配**：两条路径（SDK `canUseTool` / raw CLI + `--permission-prompt-tool`），M1 前用 auth spike 定夺（详见 §10）；适配器接口对两者一致，均以非 bare 运行以保订阅登录。
5. **Teams 面板**：**按需唤出**，非默认常驻。

6. **提问范围（本期）**：全部提问走主 agent；**子 agent 状态在 UI 实时展示为本期重点**；"从主 agent 文本推断子 agent 来源"列入 backlog，本期不做。

待办（非阻塞）：M4 前核对 Codex App Server / `exec` 事件 schema，确认子 agent 父 id 与提问事件的可得性，回填 §11。

---

## 15. 成功指标

- M0：假数据下，三类 UI（权限/提问/teams）可完整渲染与交互。
- M1：真实多子 agent 任务中，权限/提问/归属零错配。
- 体验目标：多 agent 并行时，用户能在 3 秒内判断"谁在做什么、谁在等我"。
