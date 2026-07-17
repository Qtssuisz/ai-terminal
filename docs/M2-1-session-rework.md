# M2-1 · 会话/进程改造（单发 → 长驻流式）

| 项 | 内容 |
|---|---|
| 单 | M2-1 · 会话/进程改造（落地 M2-0 长驻流式地基） |
| 日期 | 2026-07-17 |
| 结论 | 适配器改长驻流式多轮；`turn.completed`（本轮完成）与 `session.result`（会话终态）分离；中断/改模式经 Query 对象真生效；真跑多轮+中断验穿、无僵尸 |

---

## 1. 契约：`turn.completed` 事件（PM 定案 Option A）

「本轮完成 vs 会话结束」用**独立事件** `turn.completed`，不给 `session.result` 加 `final?` 标记。
理由：加标记则每个消费者都得记得查 `final`，漏一次就把中途轮当会话结束（静默 bug）；独立事件让两种后果（输入框继续待命 vs 会话关闭）显式，正是 §7 超集扩展的用法。

`turn.completed { text, isError, interrupted }`——`interrupted` 让 UI 以「已中断」而非「失败」呈现（M2-0 Q4：中断轮 `is_error` 也为真）。

## 2. 长驻流式改造

- **适配器**：`start()` 发首轮 prompt、输入流**常开**（撤销 M1-4 的 `closeInput()`）；`input.send` 真喂后续轮；`stop()` 关流 + abort。
- **翻译层**：SDK 每轮一个 `result` → `turn.completed`（**非会话终态**）；`sessionResult()` 仅在会话真结束时发 `session.result`。
- **保留 Query 对象引用**：`query()` 返回 `AsyncGenerator & { interrupt(), setPermissionMode() }`；M1-4 只当纯 iterable、丢了方法——现补回。
  - `session.interrupt` → `q.interrupt()` + `translator.markInterrupt()`（**不再 stop**，会话存活）。
  - `permission.setMode` → `q.setPermissionMode(mode)`（M1-4 的 no-op 升级为真生效）。
- **reducer**：`turn.completed` 追加到 `state.turns`、**不置会话终态**；`session.result` 才置 `state.result`。
- **`session.result` 只发一次**：自然结束（输入流关闭）或 `stop` 触发，取先者（`resulted` 守卫防重复）。

## 3. 真跑验证（适配器级，一次会话 3 轮 + 中断）

| 项 | 结果 |
|---|---|
| 轮边界 | turn1"记住了" → `turn.completed` → 喂 turn2 → turn2 完成，共 3 轮 |
| **上下文经适配器续接** | turn1 立 555、turn2 召回 → **答出 555**（长驻流式内存上下文，`contextCarried:true`） |
| **中断区分** | turn3 长任务 3s 后 `session.interrupt` → 该轮 `turn.completed{ isError:true, interrupted:true }`（`turn3Interrupted:true`），**会话未死** |
| 进程 | stop 后 `claude` 进程回基线、**无僵尸** |

## 4. 真跑逼出的 bug

**中断/错误轮的 `msg.result` 为 `undefined`** → `turn.completed.text` 曾为 undefined，下游 `.slice` 崩。翻译层改 `text = msg.result ?? ''`（text 必为 string）。单测只喂空串照不到 undefined，真跑逼出；已在翻译层兜底。

## 5. 对 M2-2 的输入

- UI 输入框：发 `input.send` 喂后续轮；`session.running` 期间可发（不再单发禁用）。
- 多轮历史：`state.turns` 逐轮渲染；`interrupted` 的轮以「已中断」呈现、不标红。
- `session.result` 不再每轮出——它是会话终态；轮完成看 `turn.completed`/`state.turns`。
- 中断按钮 → `session.interrupt`（中断当前轮、会话存活）。
- lane 状态在轮间的呈现（本轮完成后主 agent 回「待命」）——M2-2 视觉细化。

## 6. 验证汇总

- 63 单测（+5：适配器多轮 3、翻译 turn.completed 1、reducer turn.completed 1）+ 10 E2E（mock 路径不受影响）全绿；typecheck 干净。
- 真跑：适配器级 3 轮 + 中断，轮边界/续接/中断区分/无僵尸均验。

## 7. 遗留（非 M2-1 阻塞）

- `resume`（重开历史会话）：SDK 落盘 `~/.claude/projects/`，后续能力。
- 多问题 AskUserQuestion（>1 question）：现取首个，多问题合并留后续。
