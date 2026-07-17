# M1-1 · Auth spike 结论

| 项 | 内容 |
|---|---|
| 单 | M1-1 · Auth spike（定 Claude Code 适配通道） |
| 日期 | 2026-07-17 |
| 结论 | **走 SDK 路径** —— `@anthropic-ai/claude-agent-sdk` 的 `query()` 在不设 `ANTHROPIC_API_KEY` 时能用订阅登录跑通（非 bare） |
| SDK 版本 | `@anthropic-ai/claude-agent-sdk@0.3.212` |

---

## 1. 核心问题与决策规则

PRD §10 决策规则：验证 SDK `query()` 在**不设 `ANTHROPIC_API_KEY`** 时能否用订阅登录跑通。
能 → M1 用 SDK（快、`canUseTool` 齐全）；被迫要 key → Raw CLI + `--permission-prompt-tool`。

**结果：能。故走 SDK 路径。**

## 2. 环境前提（本机实测）

- `ANTHROPIC_API_KEY`、`ANTHROPIC_AUTH_TOKEN`、`ANTHROPIC_PROFILE` 均 **unset**；无 Bedrock/Vertex。
- 订阅登录存在：macOS keychain 有 `Claude Code-credentials` 条目，`~/.claude.json` 带 `oauthAccount`。
- 即「已 `/login` 订阅账号、无任何 key」——正是决策规则要测的条件。

## 3. 方法

最小只读探针（`scratchpad/auth-spike/probe.mjs`）：平凡 prompt、`allowedTools: []`、`canUseTool` 一律 deny、`maxTurns: 1`、60s 硬超时。运行前用 `env -u` 再确保 key 类变量为空。

## 4. 证据（探针输出）

```json
{
  "ok": true,
  "authEvidence": { "apiKeySource": "none", "envHadApiKey": false },
  "result": { "subtype": "success", "is_error": false, "result": "OKOK",
              "usage": { "input": 2, "output": 6 } },
  "timeline": [
    { "type": "system", "subtype": "init", "apiKeySource": "none",
      "model": "claude-opus-4-8", "permissionMode": "default" },
    { "type": "assistant" }, { "type": "rate_limit_event" },
    { "type": "result", "subtype": "success" }
  ]
}
```

关键：`system.init` 消息的 **`apiKeySource: "none"`** —— SDK 无任何 key 来源、纯订阅 OAuth 完成鉴权，且真实跑通模型返回结果。这是「免 key 订阅登录可行」的直接证据。

## 5. 最小可行调用

### SDK 路径（已选，实测通过）

```js
import { query } from '@anthropic-ai/claude-agent-sdk'
// 不设 ANTHROPIC_API_KEY / 不传 --bare → 落到订阅 OAuth（keychain）
for await (const message of query({
  prompt: '...',
  options: {
    permissionMode: 'default',              // 非 bare
    canUseTool: async (toolName, input) => {
      // 权限审批与 AskUserQuestion 都走这里
      return { behavior: 'allow', updatedInput: input } // 或 { behavior: 'deny', message }
    }
  }
})) {
  if (message.type === 'result') { /* message.result */ }
}
```

### Raw CLI 路径（未取，仅记形状备查）

`claude --input-format stream-json --output-format stream-json --permission-prompt-tool <mcp>`（自托管一个 MCP 权限工具应答准否；非 bare 以保订阅登录）。**未实测** —— SDK 既已可行，本期不走此路，形状仅留作 fallback 记录。

## 6. 顺带确认（doc 级，交 M1-2 / M1-3 收口）

- **`canUseTool` 同时处理权限与 `AskUserQuestion`**（官方 user-input 文档确认，`toolName === 'AskUserQuestion'` 判别）。**返回形状有文档歧义**：TS 参考页示 `{ allow: true }` 系，user-input 指南示 `{ behavior: 'allow', updatedInput }` 系——本探针拒绝一切工具、未触发回调，**未实测形状**，留 M1-3 接适配器时钉死（以 user-input 指南的 `behavior` 形为准起手）。
- **子 agent 权限归属：`canUseTool` 回调签名不带发起子 agent 标识**（官方文档确认）。需从消息流的 `parent_tool_use_id` 关联——这正是 **M1-2** 的核心待验点，doc 层面已预警：大概率要走「流中 `parent_tool_use_id` 关联 `subagent.spawned`」而非回调直取。§7 的「优雅降级为按会话分组」兜底仍有效。
- **非 bare**：SDK 默认即非 bare（不传 `--bare`）。文档仅说 bare 跳过 `CLAUDE_CODE_OAUTH_TOKEN`，未明说是否阻断订阅 OAuth；因我们不走 bare，此歧义不影响本期。

## 7. 复现

```bash
cd scratchpad/auth-spike && npm i @anthropic-ai/claude-agent-sdk@latest
env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN node probe.mjs
```

（harness 在 scratchpad，隔离、不入库；探针脚本内容见 §5 与本仓 docs。）

## 8. 待 PM 回填 PRD

- §10：M1 通道定为 **SDK**（免 key 订阅登录实测可行，证据如上）。
- §11：`canUseTool` 处理权限 + 提问确认；子 agent 归属**不经回调直取**，改由流中 `parent_tool_use_id` 关联（M1-2 实测钉死）。
- §12 风险：SDK 订阅登录「灰区」在**个人自用**下实测通过；第三方分发另议（不变）。
