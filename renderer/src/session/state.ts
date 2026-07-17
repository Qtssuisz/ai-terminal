import type {
  AgentId,
  AgentProgress,
  AgentRef,
  AgentStatus,
  NormalizedEvent,
  ParentToolUseId,
  QuestionAskedEvent,
  ToolPermissionRequiredEvent,
  ToolUseId
} from '@shared'

/**
 * 把归一化事件流折叠成 UI 状态。
 * teams 面板、派生树、两个浮层全从这里出来 —— 组件只读状态、不解析事件。
 * 纯函数，不碰 IPC，所以能完整测试。
 */

/** teams 面板上的一条 lane（PRD §8.3）。 */
export interface AgentLane {
  ref: AgentRef
  status: AgentStatus
  progress?: AgentProgress
  /** 派生它的那次工具调用；主 agent 为 null。 */
  parentToolUseId: ParentToolUseId
  /** 后台并行跑。 */
  background: boolean
  /** 该 agent 最近说的一句，lane 上给一行摘要。 */
  lastText?: string
  /** 完成后的总结。 */
  summary?: string
  /** 是否以失败告终。 */
  failed: boolean
}

/** agent 间消息（SendMessage），teams 面板画消息流用。 */
export interface AgentMessage {
  at: number
  fromAgentId: AgentId
  toAgentId: AgentId
  text: string
}

export interface SessionMeta {
  sessionId: string
  backend: string
  model: string
  cwd: string
}

export interface SessionState {
  meta?: SessionMeta
  /** agentId → lane。 */
  lanes: Record<AgentId, AgentLane>
  /** lane 的稳定顺序：按首次出现排，避免面板跳动。 */
  order: AgentId[]
  /**
   * toolUseId → 发起该工具调用的 agentId。
   * 派生树靠它连边：子 agent 的 parentToolUseId 是某次 Agent 工具调用，
   * 而那次调用的发起者就是父 agent（PRD §8.3）。
   */
  toolUseOrigin: Record<ToolUseId, AgentId>
  messages: AgentMessage[]
  context?: { usedTokens: number; maxTokens: number; pct: number }
  /**
   * 待应答的权限请求，可多条并存（PRD §8.2 v0.10：非模态堆叠）。
   * 按到达顺序排；多 agent 并发时各自的请求互不阻塞，用户逐一处置。
   */
  pendingPermissions: ToolPermissionRequiredEvent[]
  /** 当前待应答的提问；提问仅主 agent、单个，保持聚焦式（PRD §8.4）。 */
  pendingQuestion?: QuestionAskedEvent
  /** 逐轮完成记录（多轮，M2-0/M2-1）；每条 turn.completed 追加一条。会话不因此终止。 */
  turns: TurnRecord[]
  /** 会话终态（用户 stop / 关流后）。区别于 `turns`（每轮完成）。 */
  result?: { text: string; isError: boolean }
}

/** 一轮完成的记录。`interrupted` 用于 UI 以「已中断」而非「失败」呈现（M2-0 Q4）。 */
export interface TurnRecord {
  text: string
  isError: boolean
  interrupted: boolean
}

export const initialState: SessionState = {
  lanes: {},
  order: [],
  toolUseOrigin: {},
  messages: [],
  pendingPermissions: [],
  turns: []
}

export type SessionAction =
  /** 收到一条后端事件。 */
  | { kind: 'event'; event: NormalizedEvent }
  /** 用户应答了某条权限卡片 —— 按 toolUseId 从堆叠里摘掉，不等后端回声。 */
  | { kind: 'permission.resolved'; toolUseId: ToolUseId }
  /** 用户应答了提问浮层。 */
  | { kind: 'question.resolved' }

/** 视为「还在干活」的状态；teams 角标数的就是这些（PRD §8.3）。 */
const ACTIVE_STATUSES: ReadonlySet<AgentStatus> = new Set<AgentStatus>([
  'coordinating',
  'running',
  'waiting_user',
  'queued',
  'background'
])

export function isActive(lane: AgentLane): boolean {
  return ACTIVE_STATUSES.has(lane.status)
}

/** 活跃 agent 数，用于按需唤出面板时的角标提示。 */
export function activeCount(state: SessionState): number {
  return state.order.filter((id) => {
    const lane = state.lanes[id]
    return lane ? isActive(lane) : false
  }).length
}

/** 等着用户的 agent 数 —— 「谁在等我」是本产品的核心问题（PRD §15）。 */
export function waitingCount(state: SessionState): number {
  return state.order.filter((id) => state.lanes[id]?.status === 'waiting_user').length
}

/** 一条 lane 的父 agent；拿不到则为 undefined（根）。 */
export function parentOf(state: SessionState, lane: AgentLane): AgentId | undefined {
  if (lane.parentToolUseId === null) return undefined
  return state.toolUseOrigin[lane.parentToolUseId]
}

/** 派生树的一个节点。 */
export interface TreeNode {
  lane: AgentLane
  depth: number
}

/**
 * 把 lanes 摊平成带缩进深度的列表，供面板直接渲染。
 * 拿不到父 id 的 lane 退化为根（PRD §7：某后端拿不到 parentToolUseId 时按会话分组）。
 */
export function buildTree(state: SessionState): TreeNode[] {
  const childrenOf = new Map<AgentId | undefined, AgentId[]>()
  for (const id of state.order) {
    const lane = state.lanes[id]
    if (!lane) continue
    const parent = parentOf(state, lane)
    // 父还没出现时也当根挂着，别把 lane 藏起来。
    const key = parent && state.lanes[parent] ? parent : undefined
    const bucket = childrenOf.get(key)
    if (bucket) bucket.push(id)
    else childrenOf.set(key, [id])
  }

  const nodes: TreeNode[] = []
  const seen = new Set<AgentId>()

  const walk = (parent: AgentId | undefined, depth: number): void => {
    for (const id of childrenOf.get(parent) ?? []) {
      const lane = state.lanes[id]
      // 环保护：父子关系来自后端，不能假设它一定是棵树。
      if (!lane || seen.has(id)) continue
      seen.add(id)
      nodes.push({ lane, depth })
      walk(id, depth + 1)
    }
  }
  walk(undefined, 0)

  return nodes
}

/** 取出（或补建）一条 lane —— 事件可能先于 spawned 到达。 */
function ensureLane(state: SessionState, agentId: AgentId, seed?: Partial<AgentLane>): SessionState {
  if (state.lanes[agentId]) return state
  const lane: AgentLane = {
    ref: { agentId, name: agentId, isMain: false },
    status: 'queued',
    parentToolUseId: null,
    background: false,
    failed: false,
    ...seed
  }
  return {
    ...state,
    lanes: { ...state.lanes, [agentId]: lane },
    order: [...state.order, agentId]
  }
}

function patchLane(state: SessionState, agentId: AgentId, patch: Partial<AgentLane>): SessionState {
  const seeded = ensureLane(state, agentId)
  const lane = seeded.lanes[agentId]
  if (!lane) return seeded
  return { ...seeded, lanes: { ...seeded.lanes, [agentId]: { ...lane, ...patch } } }
}

export function sessionReducer(state: SessionState, action: SessionAction): SessionState {
  if (action.kind === 'permission.resolved') {
    return {
      ...state,
      pendingPermissions: state.pendingPermissions.filter(
        (request) => request.toolUseId !== action.toolUseId
      )
    }
  }
  if (action.kind === 'question.resolved') return { ...state, pendingQuestion: undefined }

  const event = action.event
  switch (event.type) {
    case 'session.started': {
      // 新会话从头开始：剧本重跑时不能留着上一轮的 lane。
      const fresh: SessionState = {
        ...initialState,
        meta: {
          sessionId: event.sessionId,
          backend: event.backend,
          model: event.model,
          cwd: event.cwd
        }
      }
      return patchLane(fresh, event.mainAgent.agentId, {
        ref: event.mainAgent,
        status: 'coordinating'
      })
    }

    case 'agent.text':
      return patchLane(state, event.agentId, { lastText: event.text })

    case 'agent.thinking':
      // 思考块不占 lane 的摘要位 —— 它不是 agent 对用户说的话。
      return state

    case 'tool.requested':
      return {
        ...ensureLane(state, event.agentId),
        toolUseOrigin: { ...state.toolUseOrigin, [event.toolUseId]: event.agentId }
      }

    case 'tool.permission_required': {
      const withLane = patchLane(state, event.origin.agentId, {
        ref: event.origin,
        status: 'waiting_user'
      })
      // 追加到堆叠尾部；同一 toolUseId 重复到达时替换，不叠两张。
      const rest = withLane.pendingPermissions.filter(
        (request) => request.toolUseId !== event.toolUseId
      )
      return { ...withLane, pendingPermissions: [...rest, event] }
    }

    case 'tool.result':
      return state

    case 'subagent.spawned':
      return patchLane(state, event.agentId, {
        ref: { agentId: event.agentId, name: event.subagentType, isMain: false },
        parentToolUseId: event.parentToolUseId,
        background: event.background
      })

    case 'subagent.status':
      return patchLane(state, event.agentId, { status: event.status, progress: event.progress })

    case 'subagent.finished':
      return patchLane(state, event.agentId, {
        status: event.isError ? 'failed' : 'done',
        summary: event.summary,
        failed: event.isError,
        progress: undefined
      })

    case 'question.asked': {
      const withLane = patchLane(state, event.agentId, { status: 'waiting_user' })
      return { ...withLane, pendingQuestion: event }
    }

    case 'diff.proposed':
      // M0-5 不做 diff 审阅（PRD §8.5 归 M3）；事件先收着不炸。
      return state

    case 'agent.message':
      return {
        ...ensureLane(ensureLane(state, event.fromAgentId), event.toAgentId),
        messages: [
          ...state.messages,
          {
            at: event.at,
            fromAgentId: event.fromAgentId,
            toAgentId: event.toAgentId,
            text: event.text
          }
        ]
      }

    case 'context.updated':
      return {
        ...state,
        context: { usedTokens: event.usedTokens, maxTokens: event.maxTokens, pct: event.pct }
      }

    case 'turn.completed':
      // 本轮完成：追加记录，会话**不**置终态（长驻流式，可接下一轮）。
      return {
        ...state,
        turns: [...state.turns, { text: event.text, isError: event.isError, interrupted: event.interrupted }]
      }

    case 'session.result':
      return { ...state, result: { text: event.result, isError: event.isError } }

    default: {
      // 事件模型新增类型时，这里编译期报错，逼 UI 补上处理。
      const exhaustive: never = event
      return exhaustive
    }
  }
}
