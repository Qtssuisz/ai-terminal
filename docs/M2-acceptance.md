# M2 闭环验收报告

| 项 | 内容 |
|---|---|
| 里程碑 | M2 · 多轮对话会话（长驻流式地基 + 对话 UI） |
| 验收日期 | 2026-07-17 |
| 验收 commit | `5ed7dcd`（main） |
| 结论 | **通过** · AI Terminal 从「任务运行器」变成能日常用的多轮对话终端 |

---

## 1. §15 体验目标达成

**「从任务运行器变成日常可用的对话终端」** —— ✅

真跑证据：会话对话面板里发"记住 888、只回复记住了" → "记住了。" → 追问"刚才的数字?" → **"888"**（`CONTEXT_CARRIED=true`）。发问、应答、追问、上下文续接，全在 UI 里；终端在旁边不受影响。M1 只能"跑一个任务就结束"，M2 能持续对话——这是"demo 能跑"到"我愿意天天用"的那道坎。

## 2. 交付逐条

| 能力 | 落点 | 验证 |
|---|---|---|
| **多轮：发/答/追问/续接** | 长驻流式（输入流常开、`input.send` 喂轮）；`turn.completed` 每轮、`session.result` 仅终态 | 真跑 888 召回；适配器级 3 轮真跑上下文续接 |
| **中断 vs 错误区分** | `interrupted:true`→「已中断」中性灰、**绝不标红**；`isError` 非中断→红 | 组件测 `data-state` 断言；来源 M2-0 Q4 |
| **中断（会话存活）** | `session.interrupt`→`q.interrupt()`（非 stop）、`markInterrupt` 标本轮 | 适配器级真跑：turn3 中断、`interrupted:true`、会话续跑 |
| **对话 UI** | `SessionConversation`：记录/输入框/中断按钮 | 5 组件测（jsdom） |

## 3. 长驻流式地基（M2-0 spike 真跑定案）

四问真跑钉死 → 选**长驻流式输入**（非 resume-逐轮）：
- resume 真续接上下文、`session_id` 不变（留作「重开历史会话」后续能力）。
- 轮边界信号 = `result` 消息；M1-4 单轮挂起根因由此补全（喂完不喂也不关流）。
- `session.result` 每轮一个、非终态 → 规范化层拆为 `turn.completed`（本轮）与 `session.result`（终态）。
- `query.interrupt()` 中断当前轮、会话存活；中断轮 `is_error` 亦真 → UI 必须区分。
- **决定性理由**：一个 translator 实例贯穿会话，归属/派生树状态自然累积；resume-逐轮会丢前轮的树。

## 4. 真跑逼出的两个 bug（M1 方法延续）

- **中断/错误轮 `msg.result` 为 `undefined`**（非空串）→ `turn.completed.text` 崩；翻译层兜 `?? ''`。单测喂空串照不到，真跑逼出。
- （M2-0/1 另修）`updatedInput:{}` 清空工具入参（M1-5 遗留同类）已在权限路径修。

## 5. 测试与真跑

- **68 单测**（M2 累计 +10：turn.completed 契约/翻译/reducer、适配器多轮 3、对话组件 5）+ **10 E2E**（mock 路径全程不受多轮改动影响）全绿；typecheck 干净。
- **真跑**：M2-0 spike 3 次（resume/streaming/interrupt）、M2-1 适配器级 3 轮+中断、M2-2 真后端多轮对话——均最小任务、无僵尸。
- **护栏**：`waitForStable`/`waitForTurns` 固化「等稳定态非中间态」（三次同根坑，第四次杜绝）。

## 6. 验证策略记录

- **组件测 > mock 多轮 E2E**：mock 是脚本时间线、不产 `turn.completed`、不建模可中断轮，弯成对话后端是深坑；对话面板是「给定 SessionHandle 的纯渲染」，组件测能确定性摆出 running/中断/错误每态，真跑补端到端。与 M1-3「接缝测在对的粒度」同一判断。

## 7. M2 全景

| 单 | 交付 | 关键 |
|---|---|---|
| M2-0 | 多轮 spike | 四问真跑 → 地基定长驻流式（translator 状态连续是决定性理由） |
| M2-1 | 会话/进程改造 | `turn.completed`/`session.result` 分离、interrupt/setMode 真生效、单发→常开 |
| M2-2 | UI 多轮 | 对话面板、中断vs错误像素级区分、组件测 + 真跑 |

M2 闭环：多轮对话版 AI Terminal 跑通——从「能不能换肤」→ 真多 agent teams-first → 真 Claude Code 驱动 → 现在能日常多轮对话。

## 8. 留待后续（非 M2 阻塞）

- `resume`「重开历史会话」能力（SDK 落盘 `~/.claude/projects/`）。
- lane 轮间「待命」态细化、窄窗布局取舍、多问题 AskUserQuestion 合并。
- 下一段：M3（审阅外观：diff/SendMessage 真数据/thinking/状态栏）或 M4（Codex 适配器）。
