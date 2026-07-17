import { describe, expect, it } from 'vitest'
import type { AgentRef, EventDraft, NormalizedEvent } from '@shared'
import {
  activeCount,
  buildTree,
  initialState,
  sessionReducer,
  waitingCount,
  type SessionState
} from './state'

/**
 * 事件流折叠成 UI 状态的规则。teams 面板与两个浮层全靠它，
 * 所以派生树、状态归位、浮层开关都在这里钉死。
 */

const MAIN: AgentRef = { agentId: 'agent-main', name: 'orchestrator', isMain: true }

const fold = (events: EventDraft[]): SessionState =>
  events.reduce<SessionState>(
    (state, draft) =>
      sessionReducer(state, { kind: 'event', event: { ...draft, at: 0 } as NormalizedEvent }),
    initialState
  )

const started = {
  type: 'session.started' as const,
  sessionId: 's1',
  backend: 'mock' as const,
  cwd: '/tmp',
  model: 'claude-opus-4-8',
  mainAgent: MAIN
}

describe('派生树', () => {
  it('子 agent 挂到发起那次 Agent 调用的 agent 底下', () => {
    const state = fold([
      started,
      // 主 agent 调 Agent 工具派活，这次调用的 id 就是树上的边。
      {
        type: 'tool.requested',
        toolUseId: 'tool-1',
        agentId: 'agent-main',
        name: 'Agent',
        input: {},
        parentToolUseId: null
      },
      {
        type: 'subagent.spawned',
        agentId: 'agent-a',
        subagentType: 'worker-a',
        parentToolUseId: 'tool-1',
        background: false
      }
    ])

    const tree = buildTree(state)
    expect(tree.map((node) => [node.lane.ref.name, node.depth])).toEqual([
      ['orchestrator', 0],
      ['worker-a', 1]
    ])
  })

  it('孙 agent 再深一层', () => {
    const state = fold([
      started,
      { type: 'tool.requested', toolUseId: 't1', agentId: 'agent-main', name: 'Agent', input: {}, parentToolUseId: null },
      { type: 'subagent.spawned', agentId: 'agent-a', subagentType: 'worker-a', parentToolUseId: 't1', background: false },
      { type: 'tool.requested', toolUseId: 't2', agentId: 'agent-a', name: 'Agent', input: {}, parentToolUseId: null },
      { type: 'subagent.spawned', agentId: 'agent-b', subagentType: 'worker-b', parentToolUseId: 't2', background: true }
    ])

    expect(buildTree(state).map((node) => [node.lane.ref.name, node.depth])).toEqual([
      ['orchestrator', 0],
      ['worker-a', 1],
      ['worker-b', 2]
    ])
  })

  it('拿不到父 id 时退化为根，而不是把 lane 藏起来（PRD §7 优雅降级）', () => {
    const state = fold([
      started,
      // 没有对应的 tool.requested —— 后端给不出归属。
      {
        type: 'subagent.spawned',
        agentId: 'agent-x',
        subagentType: 'orphan',
        parentToolUseId: 'unknown-tool',
        background: false
      }
    ])

    const tree = buildTree(state)
    expect(tree).toHaveLength(2)
    expect(tree.map((node) => [node.lane.ref.name, node.depth])).toEqual([
      ['orchestrator', 0],
      ['orphan', 0]
    ])
  })

  it('父子成环也不死循环 —— 归属来自后端，不能假设它是棵树', () => {
    const state = fold([
      started,
      { type: 'tool.requested', toolUseId: 't-a', agentId: 'agent-a', name: 'Agent', input: {}, parentToolUseId: null },
      { type: 'tool.requested', toolUseId: 't-b', agentId: 'agent-b', name: 'Agent', input: {}, parentToolUseId: null },
      // a 说自己由 b 派生，b 说自己由 a 派生。
      { type: 'subagent.spawned', agentId: 'agent-a', subagentType: 'a', parentToolUseId: 't-b', background: false },
      { type: 'subagent.spawned', agentId: 'agent-b', subagentType: 'b', parentToolUseId: 't-a', background: false }
    ])

    const tree = buildTree(state)
    // 不挂死、不重复；成环的两个至少都还在。
    expect(tree.length).toBeGreaterThanOrEqual(1)
    expect(new Set(tree.map((node) => node.lane.ref.agentId)).size).toBe(tree.length)
  })
})

describe('lane 状态', () => {
  it('权限请求把发起 agent 置为等待用户，并开浮层', () => {
    const origin: AgentRef = { agentId: 'agent-a', name: 'async-ws-pr3', isMain: false }
    const state = fold([
      started,
      {
        type: 'tool.permission_required',
        toolUseId: 'tool-x',
        toolName: 'Bash',
        title: 'Bash command',
        origin,
        input: {},
        command: 'git checkout main',
        dangerous: false,
        options: [{ id: 'ok', label: 'Yes', decision: 'allow_once' }],
        parentToolUseId: null
      }
    ])

    expect(state.pendingPermissions).toHaveLength(1)
    expect(state.pendingPermissions[0]?.origin.name).toBe('async-ws-pr3')
    expect(state.lanes['agent-a']?.status).toBe('waiting_user')
    expect(waitingCount(state)).toBe(1)
  })

  it('多 agent 的权限请求并存堆叠，各自独立应答（PRD §8.2 v0.10）', () => {
    const mkPermission = (agentId: string, name: string, toolUseId: string) =>
      ({
        type: 'tool.permission_required' as const,
        toolUseId,
        toolName: 'Bash',
        title: 'Bash command',
        origin: { agentId, name, isMain: false },
        input: {},
        command: 'git status',
        dangerous: false,
        options: [{ id: 'ok', label: 'Yes', decision: 'allow_once' as const }],
        parentToolUseId: null
      }) satisfies EventDraft

    let state = fold([
      started,
      mkPermission('agent-a', 'worker-a', 'tool-a'),
      mkPermission('agent-b', 'worker-b', 'tool-b')
    ])

    // 两条并存，按到达顺序。
    expect(state.pendingPermissions.map((request) => request.toolUseId)).toEqual([
      'tool-a',
      'tool-b'
    ])

    // 应答其中一条，另一条还在。
    state = sessionReducer(state, { kind: 'permission.resolved', toolUseId: 'tool-a' })
    expect(state.pendingPermissions.map((request) => request.toolUseId)).toEqual(['tool-b'])
  })

  it('同一 toolUseId 重复到达不叠两张，替换即可', () => {
    const permission = {
      type: 'tool.permission_required' as const,
      toolUseId: 'tool-x',
      toolName: 'Bash',
      title: 'Bash command',
      origin: { agentId: 'agent-a', name: 'worker-a', isMain: false },
      input: {},
      command: 'ls',
      dangerous: false,
      options: [{ id: 'ok', label: 'Yes', decision: 'allow_once' as const }],
      parentToolUseId: null
    } satisfies EventDraft

    const state = fold([started, permission, permission])
    expect(state.pendingPermissions).toHaveLength(1)
  })

  it('用户应答后浮层立刻关掉，不等后端回声', () => {
    const withOverlay = fold([
      started,
      {
        type: 'question.asked',
        questionId: 'q1',
        agentId: 'agent-main',
        question: '选哪个？',
        multiSelect: true,
        options: [{ label: 'A' }]
      }
    ])
    expect(withOverlay.pendingQuestion).toBeDefined()

    const resolved = sessionReducer(withOverlay, { kind: 'question.resolved' })
    expect(resolved.pendingQuestion).toBeUndefined()
  })

  it('finished 带 isError 时 lane 记为失败态而非完成', () => {
    const state = fold([
      started,
      { type: 'subagent.spawned', agentId: 'agent-a', subagentType: 'a', parentToolUseId: null, background: false },
      { type: 'subagent.status', agentId: 'agent-a', status: 'running', progress: { pct: 40 } },
      { type: 'subagent.finished', agentId: 'agent-a', summary: '同步被拒', isError: true }
    ])

    const lane = state.lanes['agent-a']
    expect(lane?.status).toBe('failed')
    expect(lane?.failed).toBe(true)
    expect(lane?.summary).toBe('同步被拒')
    // 结束了就别再挂着进度条。
    expect(lane?.progress).toBeUndefined()
  })

  it('活跃计数只数还在干活的，完成/失败的不算', () => {
    const state = fold([
      started,
      { type: 'subagent.spawned', agentId: 'a', subagentType: 'a', parentToolUseId: null, background: true },
      { type: 'subagent.status', agentId: 'a', status: 'background' },
      { type: 'subagent.spawned', agentId: 'b', subagentType: 'b', parentToolUseId: null, background: false },
      { type: 'subagent.finished', agentId: 'b', summary: '完事', isError: false }
    ])

    // 主 agent（coordinating）+ a（background）＝ 2；b 已完成不算。
    expect(activeCount(state)).toBe(2)
  })
})

describe('会话与消息', () => {
  it('新的 session.started 清空上一轮，剧本重跑不留残影', () => {
    const first = fold([
      started,
      { type: 'subagent.spawned', agentId: 'ghost', subagentType: 'ghost', parentToolUseId: null, background: false }
    ])
    expect(first.lanes['ghost']).toBeDefined()

    const second = sessionReducer(first, {
      kind: 'event',
      event: { ...started, sessionId: 's2', at: 1 } as NormalizedEvent
    })
    expect(second.lanes['ghost']).toBeUndefined()
    expect(second.meta?.sessionId).toBe('s2')
  })

  it('agent 间消息按序累积，并给收发双方建 lane', () => {
    const state = fold([
      started,
      { type: 'agent.message', fromAgentId: 'agent-a', toAgentId: 'agent-main', text: '先同步' },
      { type: 'agent.message', fromAgentId: 'agent-main', toAgentId: 'agent-a', text: '好' }
    ])

    expect(state.messages.map((message) => message.text)).toEqual(['先同步', '好'])
    expect(state.lanes['agent-a']).toBeDefined()
  })

  it('上下文占用直接取后端算好的 pct，UI 不重算', () => {
    const state = fold([started, { type: 'context.updated', usedTokens: 50, maxTokens: 200, pct: 25 }])
    expect(state.context).toEqual({ usedTokens: 50, maxTokens: 200, pct: 25 })
  })

  it('turn.completed 追加到 turns、不置会话终态；session.result 才置终态（M2-1）', () => {
    const mid = fold([
      started,
      { type: 'turn.completed', text: '轮1', isError: false, interrupted: false },
      { type: 'turn.completed', text: '', isError: true, interrupted: true }
    ])
    expect(mid.turns).toEqual([
      { text: '轮1', isError: false, interrupted: false },
      { text: '', isError: true, interrupted: true }
    ])
    // 关键：多轮完成后会话仍未终态
    expect(mid.result).toBeUndefined()

    // 会话真结束才置 result
    const ended = sessionReducer(mid, {
      kind: 'event',
      event: { type: 'session.result', sessionId: 's1', result: '会话结束', isError: false, at: 9 } as NormalizedEvent
    })
    expect(ended.result).toEqual({ text: '会话结束', isError: false })
  })
})
