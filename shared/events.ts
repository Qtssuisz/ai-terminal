/**
 * 归一化事件：后端 → UI。PRD §7。
 * UI 只认这套事件，不感知后端差异；每个后端一个适配器负责翻译。
 * 设计原则：按能力超集设计，缺字段优雅降级（PRD §7 末）。
 */

import type {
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

/** 所有归一化事件的公共字段。 */
export interface NormalizedEventBase {
  /** 事件发生时刻（epoch ms）；mock 适配器按它排剧本时间线，UI 按它排序。 */
  at: number
}

// ── 会话 ────────────────────────────────────────────────────────────────

/** 会话开始：一次 agent 运行的起点，UI 据此建主 agent lane。 */
export interface SessionStartedEvent extends NormalizedEventBase {
  type: 'session.started'
  sessionId: SessionId
  backend: BackendKind
  cwd: string
  model: string
  /** 主 agent 的引用；后续事件的归属都以它为根。 */
  mainAgent: AgentRef
}

/**
 * 本轮完成（多轮会话，M2-0 定案）。长驻流式下 SDK 每轮产一个 `result` → 映射到此，**非会话终态**：
 * agent 各归 idle/done，但会话继续、可接下一轮输入。与 `session.result`（会话真结束）区分。
 */
export interface TurnCompletedEvent extends NormalizedEventBase {
  type: 'turn.completed'
  /** 本轮的最终文本（主 agent 的 result 文本）。 */
  text: string
  /** 本轮是否出错。 */
  isError: boolean
  /** 是否为用户中断所致 —— UI 据此以「已中断」而非「失败」呈现（M2-0 Q4：中断轮 is_error 也为真）。 */
  interrupted: boolean
}

/**
 * 会话结束：整会话的终态。长驻流式下 = 用户 stop / 关闭输入流后、query 迭代结束时发一次。
 * （M1 单发语境下每轮即会话，故当时它兼作轮完成；M2 起轮完成走 `turn.completed`。）
 */
export interface SessionResultEvent extends NormalizedEventBase {
  type: 'session.result'
  sessionId: SessionId
  result: string
  isError: boolean
}

// ── agent 输出 ──────────────────────────────────────────────────────────

/** agent 输出文本（带归属）。 */
export interface AgentTextEvent extends NormalizedEventBase {
  type: 'agent.text'
  agentId: AgentId
  text: string
  parentToolUseId: ParentToolUseId
}

/** 扩展思考块；UI 折叠展示，与正文视觉区分。 */
export interface AgentThinkingEvent extends NormalizedEventBase {
  type: 'agent.thinking'
  agentId: AgentId
  text: string
  parentToolUseId: ParentToolUseId
}

/** agent 间消息（SendMessage）；teams 面板据此画消息流（PRD §8.3）。 */
export interface AgentMessageEvent extends NormalizedEventBase {
  type: 'agent.message'
  fromAgentId: AgentId
  toAgentId: AgentId
  text: string
}

// ── 工具与权限 ──────────────────────────────────────────────────────────

/** agent 请求用某工具（不需授权，或授权已被规则短路）。 */
export interface ToolRequestedEvent extends NormalizedEventBase {
  type: 'tool.requested'
  toolUseId: ToolUseId
  agentId: AgentId
  /** 工具名，如 `Bash`、`Edit`。 */
  name: string
  input: unknown
  parentToolUseId: ParentToolUseId
}

/** 工具结果；靠 `toolUseId` 与 `tool.requested` 配对。 */
export interface ToolResultEvent extends NormalizedEventBase {
  type: 'tool.result'
  toolUseId: ToolUseId
  result: string
  isError: boolean
}

/**
 * 一个权限选项 —— 权限浮层上的一颗按钮。
 * 选项由后端给，UI 不硬编码：复杂场景四选一，简单场景退化 Yes/No（PRD §8.2）。
 */
export interface PermissionOption {
  /** 选项标识；回传 `permission.respond` 时带上。 */
  id: string
  /** 按钮文案，如 `Yes, allow once`。 */
  label: string
  /** 该选项对应的语义决策。 */
  decision: PermissionDecision
  /** 补充说明，如 `Won't ask again for git checkout in this project`。 */
  hint?: string
}

/** 权限决策的语义值（PRD §7 控制消息表）。 */
export type PermissionDecision =
  /** 只放行这一次。 */
  | 'allow_once'
  /** 记住规则，后续同类不再问。 */
  | 'allow_always'
  /** 改参数后放行 —— 回传时必须带 `updatedInput`。 */
  | 'edit'
  /** 拒绝。 */
  | 'deny'

/**
 * 需用户授权：权限浮层的数据源，照 PRD §8.2 真实例还原。
 * 真实例四段 —— `Bash command · from the async-ws-pr3 agent` / 命令 / 描述 / 触发原因。
 */
export interface ToolPermissionRequiredEvent extends NormalizedEventBase {
  type: 'tool.permission_required'
  toolUseId: ToolUseId
  /** 工具名，如 `Bash`、`Write`。 */
  toolName: string
  /** 浮层标题，如 `Bash command`。 */
  title: string
  /**
   * 发起 agent —— 渲染成 `from the {name} agent`。
   * 子 agent 的权限请求能明确归位，这是本期已确认可行的能力（PRD §8.4）。
   */
  origin: AgentRef
  /** 工具原始入参；`edit` 决策在它基础上改。 */
  input: unknown
  /** 待执行命令，如 `git checkout main && git pull --ff-only`；非 Bash 类工具（Write/Edit）置空，改与 `diff.proposed` 配对呈现。 */
  command?: string
  /** 人读描述，如 `Checkout main and pull`；非 Bash 类工具置空，同上。 */
  description?: string
  /** 触发原因，如 `Ask rule Bash(git checkout *) overrides auto mode for this command.`；后端给不出时缺省。 */
  reason?: string
  /** 危险操作高亮（PRD §8.2）。必填 —— 逼适配器对每次授权显式表态，避免漏标默认成安全。 */
  dangerous: boolean
  /** 可选项；至少一项。 */
  options: PermissionOption[]
  parentToolUseId: ParentToolUseId
}

// ── 子 agent ────────────────────────────────────────────────────────────

/** 派生子 agent；`parentToolUseId` 给出派生树的边（PRD §8.3）。 */
export interface SubagentSpawnedEvent extends NormalizedEventBase {
  type: 'subagent.spawned'
  agentId: AgentId
  /** agent 类型名，即 lane 上显示的名字（Claude Code 的 `subagent_type`）。 */
  subagentType: string
  /** 派生它的那次 Agent 工具调用 —— 派生树靠它连边。 */
  parentToolUseId: ParentToolUseId
  /** 是否后台并行跑。 */
  background: boolean
}

/** 子 agent 状态/进度；lane 的实时刷新靠它（本期 teams-first 的主要价值，PRD §8.4）。 */
export interface SubagentStatusEvent extends NormalizedEventBase {
  type: 'subagent.status'
  agentId: AgentId
  status: AgentStatus
  progress?: AgentProgress
}

/** 子 agent 完成，带一句总结。 */
export interface SubagentFinishedEvent extends NormalizedEventBase {
  type: 'subagent.finished'
  agentId: AgentId
  summary: string
  isError: boolean
}

// ── 提问 ────────────────────────────────────────────────────────────────

/** 提问的一个选项（AskUserQuestion 的 option 形状）。 */
export interface QuestionOption {
  /** 选项文案；`question.answer` 的 selection 回传的就是它。 */
  label: string
  /** 选项说明/取舍。 */
  description?: string
}

/**
 * 提问（带归属）。
 * 本期受平台约束，AskUserQuestion 仅主 agent 可用，故 `agentId` 恒为主 agent（PRD §8.4）。
 */
export interface QuestionAskedEvent extends NormalizedEventBase {
  type: 'question.asked'
  questionId: QuestionId
  /** 提问的 agent；本期恒为主 agent。 */
  agentId: AgentId
  /** 短标签，如 `开工范围`。 */
  header?: string
  question: string
  options: QuestionOption[]
  /** 是否多选。 */
  multiSelect: boolean
}

// ── 审阅与状态 ──────────────────────────────────────────────────────────

/** 文件改动预览；UI 并排 diff 呈现（PRD §8.5）。 */
export interface DiffProposedEvent extends NormalizedEventBase {
  type: 'diff.proposed'
  toolUseId: ToolUseId
  path: string
  /** unified diff 文本。 */
  patch: string
}

/** 上下文占用；底部状态栏用（PRD §8.6）。 */
export interface ContextUpdatedEvent extends NormalizedEventBase {
  type: 'context.updated'
  usedTokens: number
  maxTokens: number
  /** 0–100，等于 usedTokens/maxTokens*100；由适配器算好，UI 不重算。 */
  pct: number
}

// ── 索引 ────────────────────────────────────────────────────────────────

/** 全部归一化事件的判别式 union；`type` 为判别字段。 */
export type NormalizedEvent =
  | SessionStartedEvent
  | AgentTextEvent
  | AgentThinkingEvent
  | ToolRequestedEvent
  | ToolPermissionRequiredEvent
  | ToolResultEvent
  | SubagentSpawnedEvent
  | SubagentStatusEvent
  | SubagentFinishedEvent
  | QuestionAskedEvent
  | DiffProposedEvent
  | AgentMessageEvent
  | ContextUpdatedEvent
  | TurnCompletedEvent
  | SessionResultEvent

/** 事件 type 字面量的 union。 */
export type NormalizedEventType = NormalizedEvent['type']

/**
 * 去掉 `at` 的事件草稿 —— 时间戳由产出方在发出时统一盖。
 * 必须写成条件类型才能在 union 上分发；直接 `Omit<NormalizedEvent, 'at'>`
 * 会把判别式压平成一个大对象，`type` 就不再收窄字段了。
 */
export type EventDraft<T = NormalizedEvent> = T extends NormalizedEvent ? Omit<T, 'at'> : never

/** type → 事件对象 的映射；`EventOf<'question.asked'>` 取具体类型。 */
export type NormalizedEventMap = {
  [K in NormalizedEventType]: Extract<NormalizedEvent, { type: K }>
}

/** 按 type 取事件类型的便捷别名。 */
export type EventOf<K extends NormalizedEventType> = NormalizedEventMap[K]

/** 收窄到某个具体事件类型的守卫。 */
export function isEvent<K extends NormalizedEventType>(
  event: NormalizedEvent,
  type: K
): event is EventOf<K> {
  return event.type === type
}
