# M2-0 · 多轮会话 spike 结论

| 项 | 内容 |
|---|---|
| 单 | M2-0 · 多轮会话 spike（摸清 SDK 多轮语义 + 定地基） |
| 日期 | 2026-07-17 |
| SDK | `@anthropic-ai/claude-agent-sdk@0.3.212` |
| 地基决策 | **长驻流式输入**（一会话一 query，输入流常开、逐轮喂）；`resume` 作为「重开历史会话」的后续能力 |

---

## 1. 四个问题，真跑证据

### Q1 · `resume` 语义 —— **真续接上下文，session_id 不变**
turn1 立暗号 4242 → turn2 `resume: <turn1 sessionId>` 问同一事实 → **答出 4242**（`contextCarried: true`）。`resume` 加载历史会话（文档所言属实）；resumed 会话的 `session_id` 与 turn1 **相同**（非新开；除非 `forkSession:true`）。每个 resumed turn = 一次独立、自终止的 `query()` 调用。

### Q2 · 长驻流式的轮边界信号 —— **`result` 消息 = 轮边界**
同一 `query()` 内：喂 turn1 → 见 `result`（"记住了"）→ session **未关**、喂 turn2 → 见 `result`（"777"，答出 turn1 上下文）。**轮边界信号就是 `result` 消息**；全程 `session_id` 一致。
**M1-4 单轮为何永久挂起**由此解释：流式输入下 `query()` 处理完一轮后**等下一条输入**，M1-4 喂完首轮就没再喂、也没关流 → 永久等待。多轮下每见一个 `result` 就喂下一条，故不挂。

### Q3 · `session.result` 的含义 —— **每轮一个、非会话终态**
两种模型下都是**每轮一个 `result`**。流式：result 每轮出、session 继续（**不是终态**）。resume：每次 query 调用的 result 对该调用是终态，但会话经 resume 继续。
**直接影响 §6/§7**：`session.result` 应理解为「本轮完成」，不是「会话结束」。会话结束 = 用户关闭（stop）或输入流关闭。

### Q4 · 中断 —— **`query.interrupt()` 中断当前轮、会话存活**
`query()` 返回的是 `AsyncGenerator & { interrupt(), setPermissionMode(), setModel() }`。跑一个长轮，3s 后 `q.interrupt()` → 解析出回执 `{still_queued:[]}`；被中断轮产出 `result{ subtype:'error_during_execution', is_error:true }`；随后**喂新一轮，会话存活**（答"在"）。
**注意**：被中断轮的 result 是 `is_error:true` —— UI 须区分「用户中断」与「真错误」，不能都标红。

---

## 2. 地基决策：长驻流式输入（primary）

两条都真跑可行。选**长驻流式输入**作主交互模型：

| 维度 | 长驻流式（选） | resume 逐轮 |
|---|---|---|
| 上下文 | 内存中，无每轮重载 | 每轮从磁盘历史重载（随历史增长变慢） |
| 中断 | 活的 Query 对象 `interrupt()` 现成 | 轮内可中断；轮间无活 query |
| **翻译层归属状态** | **一个 translator 实例贯穿整会话，toolUseOrigin/派生树自然累积** | 每轮新 query → 新 translator 会丢历史树；复用则要处理 resume 是否重放历史 |
| 进程 | 长驻一进程/会话 | 每轮进程起落 |
| 权限/canUseTool | 流式模式正是其设计所在 | 同样可用 |
| 磁盘持久/重启续接 | 无（SDK 仍落盘，但活会话在内存） | 天然（落 `~/.claude/projects/`） |

**决定性理由**：交互终端是**活会话**——一个进程、内存上下文、活的 `interrupt()`、teams 归属状态连续累积。这正是长驻流式的形状。`resume` 更适合「关了应用、回头重开历史会话」——**作为后续能力**分层加（SDK 本就落盘，重开时 `query({ resume: sessionId })` 即可），不占主地基。选流式不排斥日后加 resume。

## 3. §6 单发铁律要改（交 PM 更 PRD）

M1-4 的「单发模式」是被 SDK 行为逼出的权宜，M2 起改为**长驻流式会话**：

- `start()` 开输入流并**常开**（不再发完首轮就关）；`input.send` 喂后续轮。
- **`session.result` 语义变更**：从「会话终态」改为「**本轮完成**」（turn complete）。会话结束 = 用户 stop / 关输入流。§7 事件模型可能需要区分「轮完成」与「会话结束」（新增 `turn.completed` 或给 `session.result` 加 `final?` 标记——留 M2-1 定）。
- 保留 Query 对象引用：`session.interrupt` 控制消息 → `q.interrupt()`（当前适配器把 Query 当纯 iterable、丢了方法，M2-1 要改）。
- 被中断轮 `is_error:true` → UI 区分中断 vs 错误。

## 4. 对 M2-1 / M2-2 的直接输入

**M2-1（会话/进程改造）**：
- 适配器改长驻流式：撤销 `start()` 里的 `closeInput()`；`input.send` 真喂轮；`stop()` 关流 + abort。
- 保留 Query ref，`session.interrupt` → `q.interrupt()`（不再等同 stop）。
- 一个 translator 实例贯穿会话（已是现状，天然满足）。
- `session.result` → 轮完成语义；会话真结束另发信号。

**M2-2（UI 多轮）**：
- 输入框（发后续轮）、多轮历史展示。
- `session.result` 不再置会话终态；改为「本轮完成」，teams/上下文继续。
- 中断按钮 → `session.interrupt`；被中断轮以「已中断」而非「失败」呈现。

## 5. 复现

```bash
cd scratchpad/auth-spike
node mt-resume.mjs      # Q1：resume 续接上下文（答出 4242）
node mt-stream.mjs      # Q2/Q3：流式轮边界=result、每轮一个、同 session
node mt-interrupt.mjs   # Q4：interrupt() 中断当前轮、会话存活
```

harness 在 scratchpad、隔离不入库；探针为记数字/sleep 的最小任务，最小 quota。

## 6. 待 PM 回填 PRD

- §6：单发 → **长驻流式会话**（输入流常开、逐轮喂、`session.result`=本轮完成）。
- §7：`session.result` 语义 = 轮完成；会话结束单独信号（`turn.completed` vs `session.result.final?` 留 M2-1 定）。
- §11：会话中中断 = `query.interrupt()`（会话存活）；`setPermissionMode` 可经 Query 对象真生效（M1-4 的 no-op 可升级，留 M2-1）。
- 后续：`resume` 作「重开历史会话」能力（SDK 落盘 `~/.claude/projects/`）。
