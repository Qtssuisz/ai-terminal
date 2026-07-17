/**
 * 类型索引 —— 全项目契约的唯一入口。
 * main / renderer / adapters 一律 `import ... from '@shared'`，不深链子模块。
 */

// 基元：ID 别名、agent 归属、枚举
export type {
  AgentId,
  AgentProgress,
  AgentRef,
  AgentStatus,
  BackendKind,
  ParentToolUseId,
  QuestionId,
  SessionId,
  ToolUseId
} from './primitives'

// 归一化事件：后端 → UI
export type {
  AgentMessageEvent,
  AgentTextEvent,
  AgentThinkingEvent,
  ContextUpdatedEvent,
  DiffProposedEvent,
  EventDraft,
  EventOf,
  NormalizedEvent,
  NormalizedEventBase,
  NormalizedEventMap,
  NormalizedEventType,
  PermissionDecision,
  PermissionOption,
  QuestionAskedEvent,
  QuestionOption,
  SessionResultEvent,
  TurnCompletedEvent,
  SessionStartedEvent,
  SubagentFinishedEvent,
  SubagentSpawnedEvent,
  SubagentStatusEvent,
  ToolPermissionRequiredEvent,
  ToolRequestedEvent,
  ToolResultEvent
} from './events'
export { isEvent } from './events'

// 控制消息：UI → 后端
export type {
  ControlMessage,
  ControlMessageMap,
  ControlMessageType,
  ControlOf,
  InputSendMessage,
  PermissionMode,
  PermissionRespondMessage,
  PermissionSetModeMessage,
  QuestionAnswerMessage,
  SessionInterruptMessage
} from './control'
export { isControl } from './control'

// 终端外壳
export type {
  TerminalApi,
  TerminalDataPayload,
  TerminalExitPayload,
  TerminalId,
  TerminalResizePayload,
  TerminalSpawnOptions
} from './terminal'

// 主题（取自 MarkdownToPDF 的 Claude 暖色配色）
export { TERMINAL_FONT, TERMINAL_SCROLLBACK, TERMINAL_THEME, UI_THEME } from './theme'

// 主 ↔ 渲染 IPC 契约
export type { PongPayload, RendererApi, SessionStartOptions } from './ipc'
export { IPC } from './ipc'
