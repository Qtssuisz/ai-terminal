/**
 * 事件模型的公共基元：ID 别名、agent 归属、枚举。
 * 后端无关 —— 适配器负责把各家 CLI 的原生标识翻译成这里的形状。
 */

/** 一次会话的 ID（PRD §5「会话」）。 */
export type SessionId = string

/** 一个 agent（含主 agent 与子 agent）的 ID。 */
export type AgentId = string

/** 一次工具调用的 ID；权限应答靠它回指（Claude Code 的 tool_use_id）。 */
export type ToolUseId = string

/** 一次提问的 ID；问答应答靠它回指。 */
export type QuestionId = string

/** 受支持的后端（PRD §5「后端」）。`mock` 供 M0 驱动 UI，不接真实 CLI。 */
export type BackendKind = 'mock' | 'claude-code' | 'codex'

/**
 * 派生归属：子 agent 由哪次工具调用派生出来（Claude Code 的 `parent_tool_use_id`）。
 * 为 `null` 表示归属到主 agent —— 后端拿不到父 id 时按会话分组降级（PRD §7 设计原则）。
 */
export type ParentToolUseId = ToolUseId | null

/**
 * agent 引用：UI 展示「谁在做/谁在问」时的最小信息单元。
 * 权限浮层的 `from the async-ws-pr3 agent` 归属就靠它渲染（PRD §8.2）。
 */
export interface AgentRef {
  /** agent 稳定标识。 */
  agentId: AgentId
  /** 展示名；子 agent 取 `subagent_type`（如 `async-ws-pr3`），主 agent 由适配器给一个默认名。 */
  name: string
  /** 是否为主 agent（orchestrator）。 */
  isMain: boolean
}

/** agent lane 的状态（PRD §8.3）。 */
export type AgentStatus =
  /** 协调中：主 agent 正在拆解/派活。 */
  | 'coordinating'
  /** 运行中。 */
  | 'running'
  /** 等待用户：卡在权限或提问上。 */
  | 'waiting_user'
  /** 排队：已派生但未开跑。 */
  | 'queued'
  /** 后台：并行跑但不占前台注意力。 */
  | 'background'
  /** 完成。 */
  | 'done'
  /** 失败：区分于 `done`，lane 需要红色态。 */
  | 'failed'

/** lane 上的进度条；两个字段都可缺省 —— 后端给不出进度时 lane 只显示状态。 */
export interface AgentProgress {
  /** 0–100；给不出确定进度时省略，UI 退化为无限进度条。 */
  pct?: number
  /** 一行人读描述，如 `3/7 files migrated`。 */
  label?: string
}
