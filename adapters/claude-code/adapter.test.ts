import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { NormalizedEvent } from '@shared'
import { ClaudeCodeAdapter, type CanUseTool, type PermissionResult, type QueryFn } from './adapter'
import type { SdkMessage } from './messages'

/**
 * 适配器单测：注入 mock query（回放真实 fixture + 触发 canUseTool），
 * 验证事件产出、canUseTool→权限事件桥（含 M1-2 归属）、准否路由、生命周期——全程不碰真实 SDK。
 */

const here = dirname(fileURLToPath(import.meta.url))
const fixture: SdkMessage[] = readFileSync(join(here, '__fixtures__/two-subagents.jsonl'), 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l) as SdkMessage)

/** 收集适配器发出的全部事件。 */
function collect(adapter: ClaudeCodeAdapter): NormalizedEvent[] {
  const events: NormalizedEvent[] = []
  adapter.onEvent((e) => events.push(e))
  return events
}

const typesOf = (events: NormalizedEvent[]) => events.map((e) => e.type)

describe('ClaudeCodeAdapter · 回放真实 fixture', () => {
  it('翻译整条流为归一化事件，收尾发一次 session.result', async () => {
    const events: NormalizedEvent[] = []
    const query: QueryFn = () => (async function* () {
      for (const msg of fixture) yield msg
    })()

    const adapter = new ClaudeCodeAdapter({ prompt: 'go', query, now: () => 0 })
    adapter.onEvent((e) => events.push(e))
    adapter.start()
    await tick(20)

    const seen = new Set(typesOf(events))
    expect(seen.has('session.started')).toBe(true)
    expect(seen.has('subagent.spawned')).toBe(true)
    expect(seen.has('subagent.finished')).toBe(true)
    expect(seen.has('tool.requested')).toBe(true)
    expect(seen.has('context.updated')).toBe(true)
    // 背景子 agent 令 result 出现多次，但 session.result 只发一次
    expect(events.filter((e) => e.type === 'session.result')).toHaveLength(1)

    adapter.stop()
  })
})

describe('ClaudeCodeAdapter · canUseTool 桥 + 归属 + 准否路由', () => {
  /** 造一个会先派子 agent、再让子 agent 触发一次 Write 权限的 mock query。 */
  function queryWithPermission(onPermission: (r: PermissionResult) => void): QueryFn {
    return ({ options }) => (async function* () {
      // 主 agent 派子 agent（记录 spawn，翻译层据此建归属）
      yield { type: 'system', subtype: 'init', session_id: 's', cwd: '/tmp', model: 'claude-opus-4-8' } as SdkMessage
      yield {
        type: 'assistant',
        parent_tool_use_id: null,
        message: { role: 'assistant', content: [{ type: 'tool_use', id: 'spawn-1', name: 'Agent', input: { subagent_type: 'async-ws-pr3' } }] }
      } as SdkMessage
      // 子 agent 内出现 Write 的 tool_use（parent = spawn-1），翻译层记 toolUseOrigin[w1]=spawn-1
      yield {
        type: 'assistant',
        parent_tool_use_id: 'spawn-1',
        message: { role: 'assistant', content: [{ type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: '/tmp/x', content: 'hi' } }] }
      } as SdkMessage
      // 触发 canUseTool（M1-2：tool_use 已先于权限到达）
      const canUse: CanUseTool = options.canUseTool
      const result = await canUse('Write', { file_path: '/tmp/x', content: 'hi' }, {
        toolUseID: 'w1',
        title: 'Write file',
        decisionReason: 'Write 需要授权'
      })
      onPermission(result)
      yield { type: 'result', subtype: 'success', is_error: false, result: '完成', usage: { output_tokens: 5 } } as SdkMessage
    })()
  }

  it('Write 权限请求归位到发起子 agent，带 §8.2 四段字段', async () => {
    const events: NormalizedEvent[] = []
    const adapter = new ClaudeCodeAdapter({ prompt: 'go', query: queryWithPermission(() => {}), now: () => 0 })
    adapter.onEvent((e) => events.push(e))
    adapter.start()
    await tick(10)

    const perm = events.find((e) => e.type === 'tool.permission_required') as
      | Extract<NormalizedEvent, { type: 'tool.permission_required' }>
      | undefined
    expect(perm).toBeDefined()
    expect(perm?.toolName).toBe('Write')
    expect(perm?.title).toBe('Write file')
    expect(perm?.reason).toBe('Write 需要授权')
    expect(perm?.dangerous).toBe(true) // Write 属危险
    // 归位：M1-2 主路径，toolUseID=w1 → 流中 parent=spawn-1 → subagent async-ws-pr3
    expect(perm?.origin.name).toBe('async-ws-pr3')
    expect(perm?.origin.isMain).toBe(false)
    expect(perm?.options.map((o) => o.decision)).toEqual(['allow_once', 'allow_always', 'edit', 'deny'])

    adapter.stop()
  })

  it('permission.respond deny → canUseTool 收到 behavior:deny', async () => {
    let received: PermissionResult | undefined
    const adapter = new ClaudeCodeAdapter({
      prompt: 'go',
      query: queryWithPermission((r) => { received = r }),
      now: () => 0
    })
    const events = collect(adapter)
    adapter.start()
    await tick(10)

    const perm = events.find((e) => e.type === 'tool.permission_required') as
      | Extract<NormalizedEvent, { type: 'tool.permission_required' }>
    adapter.send({ type: 'permission.respond', toolUseId: perm.toolUseId, optionId: 'deny', decision: 'deny' })
    await tick(10)

    expect(received).toEqual({ behavior: 'deny', message: expect.any(String) })
    adapter.stop()
  })

  it('permission.respond allow_once → canUseTool 收到 behavior:allow', async () => {
    let received: PermissionResult | undefined
    const adapter = new ClaudeCodeAdapter({
      prompt: 'go',
      query: queryWithPermission((r) => { received = r }),
      now: () => 0
    })
    const events = collect(adapter)
    adapter.start()
    await tick(10)
    const perm = events.find((e) => e.type === 'tool.permission_required') as
      | Extract<NormalizedEvent, { type: 'tool.permission_required' }>
    adapter.send({ type: 'permission.respond', toolUseId: perm.toolUseId, optionId: 'allow-once', decision: 'allow_once' })
    await tick(10)

    expect(received?.behavior).toBe('allow')
    adapter.stop()
  })
})

describe('ClaudeCodeAdapter · AskUserQuestion 桥', () => {
  it('AskUserQuestion → question.asked（仅主 agent）；question.answer → behavior:allow', async () => {
    let answered: PermissionResult | undefined
    const query: QueryFn = ({ options }) => (async function* () {
      yield { type: 'system', subtype: 'init', session_id: 's', cwd: '/tmp', model: 'claude-opus-4-8' } as SdkMessage
      answered = await options.canUseTool('AskUserQuestion', {
        questions: [{ header: '补测范围', question: '先补哪些？', multiSelect: true, options: [{ label: 'PR#3' }, { label: 'PR#5' }] }]
      }, {})
      yield { type: 'result', subtype: 'success', is_error: false, result: 'done', usage: { output_tokens: 3 } } as SdkMessage
    })()

    const adapter = new ClaudeCodeAdapter({ prompt: 'go', query, now: () => 0 })
    const events = collect(adapter)
    adapter.start()
    await tick(10)

    const q = events.find((e) => e.type === 'question.asked') as Extract<NormalizedEvent, { type: 'question.asked' }>
    expect(q).toBeDefined()
    expect(q.agentId).toBe('agent-main')
    expect(q.multiSelect).toBe(true)
    expect(q.options.map((o) => o.label)).toEqual(['PR#3', 'PR#5'])

    adapter.send({ type: 'question.answer', questionId: q.questionId, selection: ['PR#3', 'PR#5'] })
    await tick(10)
    // M1-5 真跑钉死：应答经 updatedInput.answers（question 文本→选中 label，多选逗号分隔）。
    expect(answered?.behavior).toBe('allow')
    const updatedInput = (answered as { updatedInput?: Record<string, unknown> }).updatedInput
    expect((updatedInput?.answers as Record<string, string>)?.['先补哪些？']).toBe('PR#3, PR#5')
    adapter.stop()
  })

  it('permission allow 不带 updatedInput（省略即用原 input，防清空）', async () => {
    let received: PermissionResult | undefined
    const query: QueryFn = ({ options }) => (async function* () {
      yield { type: 'system', subtype: 'init', session_id: 's', cwd: '/tmp', model: 'claude-opus-4-8' } as SdkMessage
      received = await options.canUseTool('Bash', { command: 'ls' }, { toolUseID: 'b1', title: 'Bash' })
      yield { type: 'result', subtype: 'success', is_error: false, result: 'x', usage: { output_tokens: 1 } } as SdkMessage
    })()
    const adapter = new ClaudeCodeAdapter({ prompt: 'go', query, now: () => 0 })
    const events = collect(adapter)
    adapter.start()
    await tick(10)
    const perm = events.find((e) => e.type === 'tool.permission_required') as
      | Extract<NormalizedEvent, { type: 'tool.permission_required' }>
    adapter.send({ type: 'permission.respond', toolUseId: perm.toolUseId, optionId: 'allow-once', decision: 'allow_once' })
    await tick(10)
    // 关键：allow 不含 updatedInput（否则会清空 { command:'ls' }）
    expect(received).toEqual({ behavior: 'allow' })
    adapter.stop()
  })
})

describe('ClaudeCodeAdapter · 生命周期', () => {
  it('stop() 打断挂起的权限：canUseTool 收到 deny，且不再发事件', async () => {
    let received: PermissionResult | undefined
    const query: QueryFn = ({ options }) => (async function* () {
      yield { type: 'system', subtype: 'init', session_id: 's', cwd: '/tmp', model: 'claude-opus-4-8' } as SdkMessage
      received = await options.canUseTool('Write', { file_path: '/x' }, { toolUseID: 'w', title: 'Write' })
      yield { type: 'result', subtype: 'success', is_error: false, result: 'x', usage: { output_tokens: 1 } } as SdkMessage
    })()

    const adapter = new ClaudeCodeAdapter({ prompt: 'go', query, now: () => 0 })
    const events = collect(adapter)
    adapter.start()
    await tick(10)
    expect(events.some((e) => e.type === 'tool.permission_required')).toBe(true)

    const before = events.length
    adapter.stop()
    await tick(10)
    expect(received).toEqual({ behavior: 'deny', message: expect.any(String) })
    // stop 后不再新增事件
    expect(events.length).toBe(before)
  })
})

/** 让微任务/宏任务队列排空。 */
describe('ClaudeCodeAdapter · 长驻流式多轮（M2-1）', () => {
  interface Spy {
    interruptCalls: number
    setModeCalls: string[]
  }

  /** mock query：消费输入流，每喂一条 → 一个 assistant + 一个 result（模拟一轮）。带 interrupt/setPermissionMode。 */
  function multiTurnQuery(spy: Spy): QueryFn {
    return ({ prompt }) => {
      const gen = (async function* () {
        yield { type: 'system', subtype: 'init', session_id: 's', cwd: '/tmp', model: 'claude-opus-4-8' } as SdkMessage
        for await (const user of prompt) {
          const text = (user as { message: { content: string } }).message.content
          yield {
            type: 'assistant',
            parent_tool_use_id: null,
            message: { role: 'assistant', content: [{ type: 'text', text: `回应:${text}` }] }
          } as SdkMessage
          yield {
            type: 'result',
            subtype: 'success',
            is_error: false,
            result: `轮结果:${text}`,
            usage: { output_tokens: 3 }
          } as SdkMessage
        }
      })()
      return Object.assign(gen, {
        interrupt: async () => {
          spy.interruptCalls++
          return {}
        },
        setPermissionMode: async (m: string) => {
          spy.setModeCalls.push(m)
        }
      })
    }
  }

  it('每轮 result → turn.completed（非终态）；input.send 喂下一轮；stop 后一次 session.result', async () => {
    const spy: Spy = { interruptCalls: 0, setModeCalls: [] }
    const adapter = new ClaudeCodeAdapter({ prompt: '第一轮', query: multiTurnQuery(spy), now: () => 0 })
    const events = collect(adapter)
    adapter.start()
    await tick(10)

    // 第一轮完成
    let turns = events.filter((e) => e.type === 'turn.completed') as Array<Extract<NormalizedEvent, { type: 'turn.completed' }>>
    expect(turns).toHaveLength(1)
    expect(turns[0]?.text).toBe('轮结果:第一轮')
    expect(turns[0]?.interrupted).toBe(false)
    // 会话未终态：还没有 session.result
    expect(events.some((e) => e.type === 'session.result')).toBe(false)

    // 喂第二轮
    adapter.send({ type: 'input.send', text: '第二轮' })
    await tick(10)
    turns = events.filter((e) => e.type === 'turn.completed') as Array<Extract<NormalizedEvent, { type: 'turn.completed' }>>
    expect(turns).toHaveLength(2)
    expect(turns[1]?.text).toBe('轮结果:第二轮')

    // stop → 会话终态 session.result 发一次（stop 前、清 listeners 前）
    adapter.stop()
    await tick(10)
    const done = events.filter((e) => e.type === 'session.result')
    expect(done).toHaveLength(1)
  })

  it('session.interrupt → q.interrupt() 且下一轮 turn.completed 标 interrupted（非 stop）', async () => {
    const spy: Spy = { interruptCalls: 0, setModeCalls: [] }
    const adapter = new ClaudeCodeAdapter({ prompt: '长轮', query: multiTurnQuery(spy), now: () => 0 })
    const events = collect(adapter)
    adapter.start()
    await tick(10) // 第一轮完成（interrupted:false）

    // 中断：不 stop，会话存活
    adapter.send({ type: 'session.interrupt', sessionId: 's' })
    expect(spy.interruptCalls).toBe(1)

    // 喂下一轮 → 其 turn.completed 应标 interrupted（markInterrupt 置位）
    adapter.send({ type: 'input.send', text: '被中断轮' })
    await tick(10)
    const turns = events.filter((e) => e.type === 'turn.completed') as Array<Extract<NormalizedEvent, { type: 'turn.completed' }>>
    const last = turns[turns.length - 1]
    expect(last?.interrupted).toBe(true)

    adapter.stop()
  })

  it('permission.setMode → q.setPermissionMode 真调用（不再 no-op）', async () => {
    const spy: Spy = { interruptCalls: 0, setModeCalls: [] }
    const adapter = new ClaudeCodeAdapter({ prompt: 'x', query: multiTurnQuery(spy), now: () => 0 })
    collect(adapter)
    adapter.start()
    await tick(10)
    adapter.send({ type: 'permission.setMode', mode: 'acceptEdits' })
    await tick(5)
    expect(spy.setModeCalls).toEqual(['acceptEdits'])
    adapter.stop()
  })
})

function tick(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}
