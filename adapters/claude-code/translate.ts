import type { AgentRef, AgentStatus, EventDraft } from '@shared'
import type {
  SdkAssistantMessage,
  SdkContentBlock,
  SdkMessage,
  SdkResultMessage,
  SdkTaskNotification,
  SdkTaskProgress,
  SdkTaskStarted,
  SdkTaskUpdated,
  SdkTextBlock,
  SdkThinkingBlock,
  SdkToolResultBlock,
  SdkToolUseBlock,
  SdkUsage
} from './messages'

/**
 * 翻译层：Claude Agent SDK 消息流 → 归一化事件（PRD §6 铁律：消息流为主数据源）。
 *
 * 纯 + 有状态：维护归属映射（toolUseId→spawner、agentId→AgentRef、taskId→agentId），
 * 每条 SDK 消息翻成零或多条 EventDraft（`at` 由适配器盖）。permission/question 不在流里，
 * 由适配器经 canUseTool 桥接，用这里暴露的归属状态补 origin —— 故翻译层同时是归属的权威。
 *
 * 关键约定（M1-2 实测）：子 agent 的 agentId = 派生它的 Agent tool_use 的 id
 * （即其消息携带的 parent_tool_use_id）。为让 reducer 的派生树解析，Agent 调用同时产
 * tool.requested（记 toolUseOrigin[spawnId]=spawner）与 subagent.spawned；嵌套由同一
 * parent_tool_use_id 递归自洽。
 */

const MAIN_AGENT_ID = 'agent-main'
const MAIN_AGENT: AgentRef = { agentId: MAIN_AGENT_ID, name: 'orchestrator', isMain: true }

/** 各模型上下文窗口（算 context.updated 的分母）。默认 200k。 */
function contextWindow(model: string): number {
  if (/opus|sonnet|fable|mythos/i.test(model)) return 1_000_000
  return 200_000
}

/** task_updated / task_notification 的状态字符串 → 归一化 AgentStatus。 */
function mapTaskStatus(status: string | undefined): AgentStatus | undefined {
  switch (status) {
    case 'running':
    case 'in_progress':
      return 'running'
    case 'queued':
    case 'pending':
      return 'queued'
    case 'completed':
      return 'done'
    case 'failed':
    case 'error':
      return 'failed'
    default:
      return undefined
  }
}

/** 从 tool_result 的 content 里抽出人读文本。 */
function extractResultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((b) => (b && typeof b === 'object' && 'text' in b ? String((b as { text?: string }).text ?? '') : ''))
      .join('')
  }
  return ''
}

function isText(b: SdkContentBlock): b is SdkTextBlock {
  return b.type === 'text'
}
function isThinking(b: SdkContentBlock): b is SdkThinkingBlock {
  return b.type === 'thinking'
}
function isToolUse(b: SdkContentBlock): b is SdkToolUseBlock {
  return b.type === 'tool_use'
}
function isToolResult(b: SdkContentBlock): b is SdkToolResultBlock {
  return b.type === 'tool_result'
}

/** 供适配器补 permission origin 用的归属结果。 */
export interface Attribution {
  /** 发起该工具调用的 agent（子 agent 或主 agent）。 */
  origin: AgentRef
  /** 该工具调用消息的 parent_tool_use_id（可能为 null）。 */
  parentToolUseId: string | null
}

export class ClaudeStreamTranslator {
  private sessionStarted = false
  private sessionModel = 'claude-opus-4-8'
  /** toolUseId → 发起它的 agentId（= reducer 的 toolUseOrigin 镜像，供 permission 归属）。 */
  private readonly toolUseOrigin = new Map<string, string>()
  /** agentId → AgentRef（主 + 各子 agent）。 */
  private readonly agentRefs = new Map<string, AgentRef>([[MAIN_AGENT_ID, MAIN_AGENT]])
  /** taskId → agentId（= 派生 tool_use id）；task_updated 只带 task_id，靠它回指。 */
  private readonly taskToAgent = new Map<string, string>()
  /** 已 finished 的子 agent，避免重复。 */
  private readonly finished = new Set<string>()
  /** 最近一次 result 文本 —— 供 sessionResult() 收尾（背景子 agent 会产多条 result）。 */
  private lastResult: { text: string; isError: boolean } | undefined

  /** 消息里的 agent 归属：parent 为 null 即主 agent，否则子 agent（其 agentId = parent）。 */
  private agentIdOf(parentToolUseId: string | null): string {
    return parentToolUseId === null ? MAIN_AGENT_ID : parentToolUseId
  }

  /** 供适配器的 canUseTool 桥：按 toolUseId 归位到发起 agent（M1-2 主路径）。 */
  attribute(toolUseId: string): Attribution | undefined {
    const originId = this.toolUseOrigin.get(toolUseId)
    if (originId === undefined) return undefined
    const origin = this.agentRefs.get(originId) ?? { agentId: originId, name: originId, isMain: false }
    // 该工具调用挂在发起 agent 上；发起 agent 若是子 agent，其自身 agentId 即那次 Agent 派生的 tool_use id。
    const parentToolUseId = origin.isMain ? null : origin.agentId
    return { origin, parentToolUseId }
  }

  /** 会话真结束（用户 stop / 关流后 query 迭代结束）时，适配器调一次 → session.result 终态。 */
  sessionResult(): EventDraft | undefined {
    if (!this.lastResult) return undefined
    return {
      type: 'session.result',
      sessionId: this.currentSessionId ?? 'claude-session',
      result: this.lastResult.text,
      isError: this.lastResult.isError
    } as EventDraft
  }

  /** 适配器在调 q.interrupt() 时置位；下一条 result（= 被中断轮）的 turn.completed 标 interrupted。 */
  markInterrupt(): void {
    this.interruptPending = true
  }

  private currentSessionId: string | undefined
  private interruptPending = false

  /** 翻译一条 SDK 消息为零或多条归一化事件草稿。 */
  translate(msg: SdkMessage): EventDraft[] {
    switch (msg.type) {
      case 'system':
        return this.translateSystem(msg as unknown as { subtype?: string } & Record<string, unknown>)
      case 'assistant':
        return this.translateAssistant(msg as SdkAssistantMessage)
      case 'user':
        return this.translateUser(msg as Extract<SdkMessage, { type: 'user' }>)
      case 'result':
        return this.translateResult(msg as SdkResultMessage)
      default:
        // rate_limit_event 等：归一化模型无对应，静默跳过。
        return []
    }
  }

  private translateSystem(msg: { subtype?: string } & Record<string, unknown>): EventDraft[] {
    switch (msg.subtype) {
      case 'init': {
        // 子 agent 会话也发 init；只有首个 init 是会话开始。
        if (this.sessionStarted) return []
        this.sessionStarted = true
        this.currentSessionId = String(msg['session_id'] ?? 'claude-session')
        this.sessionModel = String(msg['model'] ?? this.sessionModel)
        return [
          {
            type: 'session.started',
            sessionId: this.currentSessionId,
            backend: 'claude-code',
            cwd: String(msg['cwd'] ?? ''),
            model: this.sessionModel,
            mainAgent: MAIN_AGENT
          } as EventDraft
        ]
      }
      case 'task_started': {
        const t = msg as unknown as SdkTaskStarted
        this.taskToAgent.set(t.task_id, t.tool_use_id)
        if (t.subagent_type) {
          this.agentRefs.set(t.tool_use_id, { agentId: t.tool_use_id, name: t.subagent_type, isMain: false })
        }
        return [{ type: 'subagent.status', agentId: t.tool_use_id, status: 'running' } as EventDraft]
      }
      case 'task_progress': {
        const t = msg as unknown as SdkTaskProgress
        this.taskToAgent.set(t.task_id, t.tool_use_id)
        const label = t.last_tool_name ? `${t.description ?? ''} · ${t.last_tool_name}`.trim() : t.description
        return [
          {
            type: 'subagent.status',
            agentId: t.tool_use_id,
            status: 'running',
            progress: label ? { label } : undefined
          } as EventDraft
        ]
      }
      case 'task_updated': {
        const t = msg as unknown as SdkTaskUpdated
        const agentId = this.taskToAgent.get(t.task_id)
        const status = mapTaskStatus(t.patch?.status)
        if (!agentId || !status) return []
        // 'completed' 交给 task_notification（带 summary）产 finished；这里只推非终态。
        if (status === 'done' || status === 'failed') return []
        return [{ type: 'subagent.status', agentId, status } as EventDraft]
      }
      case 'task_notification': {
        const t = msg as unknown as SdkTaskNotification
        const agentId = t.tool_use_id ?? this.taskToAgent.get(t.task_id)
        if (!agentId || this.finished.has(agentId)) return []
        this.finished.add(agentId)
        return [
          {
            type: 'subagent.finished',
            agentId,
            summary: t.summary ?? '',
            isError: t.status !== 'completed'
          } as EventDraft
        ]
      }
      default:
        // background_tasks_changed 等：不产事件。
        return []
    }
  }

  private translateAssistant(msg: SdkAssistantMessage): EventDraft[] {
    const events: EventDraft[] = []
    const parent = msg.parent_tool_use_id
    const agentId = this.agentIdOf(parent)

    for (const block of msg.message.content) {
      if (isText(block)) {
        if (block.text) events.push({ type: 'agent.text', agentId, text: block.text, parentToolUseId: parent } as EventDraft)
      } else if (isThinking(block)) {
        if (block.thinking)
          events.push({ type: 'agent.thinking', agentId, text: block.thinking, parentToolUseId: parent } as EventDraft)
      } else if (isToolUse(block)) {
        // 发起该工具调用的是当前消息的 agent。
        this.toolUseOrigin.set(block.id, agentId)

        // SendMessage → agent 间消息（非 fixture 实测，尽力映射）。
        if (block.name === 'SendMessage' && block.input) {
          const input = block.input as { to?: string; message?: string; summary?: string }
          events.push({
            type: 'agent.message',
            fromAgentId: agentId,
            toAgentId: String(input.to ?? ''),
            text: String(input.message ?? input.summary ?? '')
          } as EventDraft)
          continue
        }

        // 所有工具调用都产 tool.requested（记 toolUseOrigin，派生树/权限归属都要）。
        events.push({
          type: 'tool.requested',
          toolUseId: block.id,
          agentId,
          name: block.name,
          input: block.input ?? {},
          parentToolUseId: parent
        } as EventDraft)

        // Agent/Task → 额外产 subagent.spawned；子 agent 的 agentId = 本次派生 tool_use 的 id。
        if (block.name === 'Agent' || block.name === 'Task') {
          const subagentType = String((block.input as { subagent_type?: string })?.subagent_type ?? 'subagent')
          this.agentRefs.set(block.id, { agentId: block.id, name: subagentType, isMain: false })
          events.push({
            type: 'subagent.spawned',
            agentId: block.id,
            subagentType,
            // parentToolUseId = 自身 id：reducer 经 toolUseOrigin[自身]=spawner 解析派生树。
            parentToolUseId: block.id,
            background: true
          } as EventDraft)
        }
      }
    }
    return events
  }

  private translateUser(msg: { type: 'user'; message: { content: SdkContentBlock[] } }): EventDraft[] {
    const events: EventDraft[] = []
    for (const block of msg.message.content) {
      if (isToolResult(block)) {
        events.push({
          type: 'tool.result',
          toolUseId: block.tool_use_id,
          result: extractResultText(block.content),
          isError: block.is_error ?? false
        } as EventDraft)
      }
    }
    return events
  }

  private translateResult(msg: SdkResultMessage): EventDraft[] {
    // 长驻流式下每轮一个 result → turn.completed（本轮完成，非会话终态，M2-0 定案）。
    // text 兜 ''：中断/错误轮的 msg.result 可能为 undefined（M2-1 真跑实测），下游 text 必为 string。
    const text = msg.result ?? ''
    this.lastResult = { text, isError: msg.is_error }
    const events: EventDraft[] = []
    const context = this.contextFrom(msg.usage)
    if (context) events.push(context)
    const interrupted = this.interruptPending
    this.interruptPending = false
    events.push({ type: 'turn.completed', text, isError: msg.is_error, interrupted } as EventDraft)
    return events
  }

  private contextFrom(usage: SdkUsage | undefined): EventDraft | undefined {
    if (!usage) return undefined
    const used =
      (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0)
    if (used <= 0) return undefined
    const max = contextWindow(this.sessionModel)
    return {
      type: 'context.updated',
      usedTokens: used,
      maxTokens: max,
      pct: Math.min(100, Math.round((used / max) * 100))
    } as EventDraft
  }
}
