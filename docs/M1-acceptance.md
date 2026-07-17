# M1 闭环验收报告

| 项 | 内容 |
|---|---|
| 里程碑 | M1 · Claude Code 真适配器（真跑多子 agent，权限/提问/归属正确） |
| 验收日期 | 2026-07-17 |
| 结论 | **通过** · 真 Claude Code 驱动三块 UI，权限四段+归属、提问、teams 派生树/状态/上下文均正确；非 bare 订阅登录、无鉴权硬编码 |

---

## 1. PRD §15 指标（M1 项）逐条

**「真实多子 agent 任务中，权限/提问/归属零错配」** —— ✅

应用级真跑（Playwright 驱真实后端，一次会话）截图为证：
- **teams**：`orchestrator（主·协调中）` + 2 个真实 `general-purpose` 子 agent；一个 `等待用户`（"Writing /tmp/demo.txt · Write"）、一个 `运行中`（"Running Echo hi · Bash"）——真实 `task_progress` 标签。角标 `1 等你`。模型 `claude-opus-4-8`，context 5%。
- **权限**：非模态卡片 `Write request · from the general-purpose agent`（**归属到发起子 agent**）、危险操作高亮、`/tmp/demo.txt`、四选项。与 teams 面板同屏并存（M0-7 非模态设计，真后端下成立）。
- **提问**：AskUserQuestion 真触发（歧义脚手架任务自然发问），应答经 `updatedInput.answers` 回填、agent 按所选继续（§4 实测）。

## 2. 两个 M1-4 遗留尾巴，M1-5 主动设计任务钉死

| 尾巴 | 手法 | 结果 |
|---|---|---|
| **AskUserQuestion 应答形状** | 造歧义任务（技术栈未定）让主 agent 自然发问 | 钉死：应答 = `updatedInput.answers`（`question 文本 → 选中 label`，多选逗号分隔）。SDK `sdk-tools.d.ts` 的 `AskUserQuestionInput.answers` 佐证 + 真跑确认 agent 按所选继续。修了适配器（原 `_answers` 字段错误）。 |
| **嵌套子 agent 归属** | 造"层层往下派"任务 | 证实 Claude Code **允许嵌套**：主→child(spawnC)→grandchild(parent=spawnC)。归属递归自洽（`toolUseOrigin[spawnG]=spawnC`→child），单测锁死。 |

**顺带修的真 bug**：`allow_once/allow_always` 原返回 `{behavior:'allow', updatedInput:{}}` 会**清空工具入参**；`PermissionResult.updatedInput` 可选，改为省略（`{behavior:'allow'}`）。M1-4 只 deny 过、没暴露；M1-5 查 SDK 类型时发现。

## 3. 进程/生命周期（真跑实测）

- 单发会话干净终止、`session.result` 落地、`isError:false`。
- **无僵尸**：适配器级 + 应用级真跑后 `claude` 进程数均回基线、无残留。
- 权限 deny 端到端：拒绝后 `/tmp/demo.txt` 未创建（零副作用）。

## 4. 零鉴权硬编码、非 bare 订阅登录

- 全程不设 `ANTHROPIC_API_KEY`/`ANTHROPIC_AUTH_TOKEN`；SDK `apiKeySource:"none"`（M1-1）。
- 不传 `--bare`；`query()` 走订阅 OAuth（keychain）。代码无任何 key/token 字面量。

## 5. 测试与真跑汇总

- **58 单测**（M1-5 +2：嵌套归属、allow 不带 updatedInput）+ **10 E2E**（mock 路径不受真跑改动影响）全绿；typecheck 干净。
- **接缝回归**：翻译层真实输出 → 真 reducer 建对树（M1-4）。
- **真跑**（M1-5 共 4 次，均最小任务）：AskUserQuestion 触发 + 应答确认 + 嵌套触发 + 应用级三 UI 验收。

## 6. M1 全景

| 单 | 交付 | 关键 |
|---|---|---|
| M1-1 | Auth spike | SDK 免 key 订阅登录可行（`apiKeySource:none`）→ 通道定 SDK |
| M1-2 | 归属 spike | `canUseTool.toolUseID`→流 `parent_tool_use_id`→`Agent` 派生 `subagent_type`；发现回调不带 agent 标识、改走流关联 |
| M1-3 | 真适配器 | 翻译层（真实 fixture 钉死映射）+ BackendAdapter，与 mock 同接口 |
| M1-4 | 接入应用 | mock↔real 工厂、单发会话、进程生命周期；真跑逼出单发决策 |
| M1-5 | 验收 | 三 UI 真跑正确；AskUserQuestion 应答形状 + 嵌套归属钉死 |

M1 闭环：真 Claude Code 驱动的 teams-first 终端跑通了——从"能不能给终端换肤"到"真多 agent teams-first 终端"。

## 7. 留待后续（非 M1 阻塞）

- 多轮会话（`input.send`/`resume` 续接）：单发模式的后续里程碑，设计选项待定（PRD §6）。
- `permission.setMode` mid-session 真实生效：现为 no-op、不炸；真需要时确认 SDK 支持。
- M2+：派生树/SendMessage 消息流增强、diff 审阅、Codex 适配器。
