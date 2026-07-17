/**
 * Claude Agent SDK 消息的最小结构类型（只声明翻译层消费的字段，基于 M1-1/M1-2 实测录制的真实形状）。
 * 不直接依赖 SDK 的重型类型：翻译层因此可用录制 fixture 纯测，且对"我们实际依赖哪些字段"保持诚实。
 * 未声明字段（如 canUseTool opts.toolUseID）的契约测试见 §12 告诫，另在适配器侧钉。
 */

/** content block（Anthropic 消息体内）。 */
export interface SdkTextBlock {
  type: 'text'
  text: string
}
export interface SdkThinkingBlock {
  type: 'thinking'
  thinking: string
}
export interface SdkToolUseBlock {
  type: 'tool_use'
  id: string
  name: string
  input?: Record<string, unknown>
}
export interface SdkToolResultBlock {
  type: 'tool_result'
  tool_use_id: string
  content: unknown
  is_error?: boolean
}
export type SdkContentBlock = SdkTextBlock | SdkThinkingBlock | SdkToolUseBlock | SdkToolResultBlock | { type: string }

/** token 用量（result 与 assistant 都带）。 */
export interface SdkUsage {
  input_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
  output_tokens?: number
}

export interface SdkInitMessage {
  type: 'system'
  subtype: 'init'
  session_id: string
  cwd: string
  model: string
  permissionMode?: string
}

export interface SdkAssistantMessage {
  type: 'assistant'
  /** 子 agent 归属边：为 null 即主 agent（M1-2 钉死）。 */
  parent_tool_use_id: string | null
  message: {
    id?: string
    role: 'assistant'
    content: SdkContentBlock[]
    usage?: SdkUsage
  }
}

export interface SdkUserMessage {
  type: 'user'
  parent_tool_use_id: string | null
  message: {
    role: 'user'
    content: SdkContentBlock[]
  }
}

export interface SdkResultMessage {
  type: 'result'
  subtype: string
  is_error: boolean
  result: string
  session_id?: string
  usage?: SdkUsage
}

/** 子 agent 生命周期（system 子类型），字段取自实测录制。 */
export interface SdkTaskStarted {
  type: 'system'
  subtype: 'task_started'
  task_id: string
  tool_use_id: string
  subagent_type?: string
  description?: string
}
export interface SdkTaskProgress {
  type: 'system'
  subtype: 'task_progress'
  task_id: string
  tool_use_id: string
  description?: string
  last_tool_name?: string
  usage?: { total_tokens?: number; tool_uses?: number; duration_ms?: number }
}
export interface SdkTaskUpdated {
  type: 'system'
  subtype: 'task_updated'
  task_id: string
  patch?: { status?: string; end_time?: number }
}
export interface SdkTaskNotification {
  type: 'system'
  subtype: 'task_notification'
  task_id: string
  tool_use_id?: string
  status: string
  summary?: string
}
/** 其余 system 子类型（background_tasks_changed 等）—— 翻译层不产事件，仅占位。 */
export interface SdkOtherSystem {
  type: 'system'
  subtype: string
}

export type SdkMessage =
  | SdkInitMessage
  | SdkAssistantMessage
  | SdkUserMessage
  | SdkResultMessage
  | SdkTaskStarted
  | SdkTaskProgress
  | SdkTaskUpdated
  | SdkTaskNotification
  | SdkOtherSystem
  | { type: string; subtype?: string }
