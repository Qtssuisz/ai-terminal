import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { EventDraft, NormalizedEvent } from '@shared'
import { ClaudeStreamTranslator } from './translate'
import type { SdkAssistantMessage, SdkMessage, SdkToolUseBlock } from './messages'

/**
 * 翻译层单测：用 M1-2 录制的真实 SDK 流（两个并行子 agent + 各跑一条 echo）作 fixture，
 * 钉死每类事件映射。产出的事件形状（subagent.spawned 的 parentToolUseId=agentId、
 * Agent 派生的 tool.requested agentId=main）正是 M0-5 reducer buildTree 消费的契约，
 * 故「现有 UI 直接消费」由 @shared 契约保证（reducer 侧由 M0-5 单测证），端到端在 M1-5 真跑确认。
 */

const here = dirname(fileURLToPath(import.meta.url))
const fixture: SdkMessage[] = readFileSync(join(here, '__fixtures__/two-subagents.jsonl'), 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l) as SdkMessage)

/** 跑完整 fixture，收集全部 EventDraft（含收尾的 session.result）。 */
function runFixture(): EventDraft[] {
  const t = new ClaudeStreamTranslator()
  const events: EventDraft[] = []
  for (const msg of fixture) events.push(...t.translate(msg))
  const result = t.sessionResult()
  if (result) events.push(result)
  return events
}

const draftsOf = (events: EventDraft[], type: string): EventDraft[] => events.filter((e) => (e as { type: string }).type === type)

describe('ClaudeStreamTranslator · 真实 fixture', () => {
  const events = runFixture()

  it('首个 init → 唯一一条 session.started，带 mainAgent 与 model', () => {
    const started = draftsOf(events, 'session.started')
    expect(started).toHaveLength(1)
    const e = started[0] as Extract<NormalizedEvent, { type: 'session.started' }>
    expect(e.backend).toBe('claude-code')
    expect(e.model).toBe('claude-opus-4-8')
    expect(e.mainAgent).toMatchObject({ agentId: 'agent-main', isMain: true })
    expect(e.cwd).toContain('auth-spike')
  })

  it('主 agent 的 text 归到 agent-main；空 thinking 不产事件', () => {
    const mainTexts = (draftsOf(events, 'agent.text') as Array<Extract<NormalizedEvent, { type: 'agent.text' }>>)
      .filter((e) => e.agentId === 'agent-main')
    expect(mainTexts.length).toBeGreaterThanOrEqual(1)

    // Opus 4.8 默认 thinking.display='omitted' → thinking 块文本为空，翻译层不产 agent.thinking。
    // 若要展示思考，适配器需传 thinking display='summarized'（M1-4 决定）。本 fixture 里 thinking 为空。
    expect(draftsOf(events, 'agent.thinking')).toHaveLength(0)
  })

  it('两个 Agent 派生 → tool.requested(agentId=main) + subagent.spawned(agentId=派生id)', () => {
    const spawned = draftsOf(events, 'subagent.spawned') as Array<Extract<NormalizedEvent, { type: 'subagent.spawned' }>>
    expect(spawned).toHaveLength(2)
    for (const s of spawned) {
      expect(s.subagentType).toBe('general-purpose')
      // agentId = 派生 tool_use id；parentToolUseId 自指（reducer 经 toolUseOrigin 解析 spawner）
      expect(s.parentToolUseId).toBe(s.agentId)
    }
    // 派生调用本身记为 tool.requested，发起者是主 agent
    const agentReq = (draftsOf(events, 'tool.requested') as Array<Extract<NormalizedEvent, { type: 'tool.requested' }>>)
      .filter((e) => e.name === 'Agent')
    expect(agentReq).toHaveLength(2)
    expect(agentReq.every((e) => e.agentId === 'agent-main')).toBe(true)
  })

  it('子 agent 内的 Bash 归到该子 agent（parentToolUseId = 其派生 id）', () => {
    const bash = (draftsOf(events, 'tool.requested') as Array<Extract<NormalizedEvent, { type: 'tool.requested' }>>)
      .filter((e) => e.name === 'Bash')
    expect(bash).toHaveLength(2)
    // 每条 Bash 的发起 agentId 应是某个 subagent.spawned 的 agentId，且 parentToolUseId 相同
    const subIds = new Set(
      (draftsOf(events, 'subagent.spawned') as Array<{ agentId: string }>).map((s) => s.agentId)
    )
    for (const b of bash) {
      expect(subIds.has(b.agentId)).toBe(true)
      expect(b.parentToolUseId).toBe(b.agentId)
    }
  })

  it('子 agent 生命周期：task_started→running、task_progress→带 label、task_notification→finished', () => {
    const status = draftsOf(events, 'subagent.status') as Array<Extract<NormalizedEvent, { type: 'subagent.status' }>>
    expect(status.some((s) => s.status === 'running')).toBe(true)
    expect(status.some((s) => s.progress?.label)).toBe(true)

    const finished = draftsOf(events, 'subagent.finished') as Array<Extract<NormalizedEvent, { type: 'subagent.finished' }>>
    expect(finished.length).toBeGreaterThanOrEqual(1)
    expect(finished.every((f) => f.isError === false)).toBe(true)
  })

  it('tool.result 从 user 消息映射', () => {
    expect(draftsOf(events, 'tool.result').length).toBeGreaterThanOrEqual(2)
  })

  it('多条 result → context.updated 多次；session.result 只在收尾产一次', () => {
    expect(draftsOf(events, 'context.updated').length).toBeGreaterThanOrEqual(1)
    const done = draftsOf(events, 'session.result') as Array<Extract<NormalizedEvent, { type: 'session.result' }>>
    expect(done).toHaveLength(1)
    expect(done[0]?.isError).toBe(false)
    expect(done[0]?.result).toContain('子 agent')
  })

  it('归属查询：给 Bash 的 toolUseId 能定位到发起子 agent（canUseTool 桥要用）', () => {
    const t = new ClaudeStreamTranslator()
    let firstBashId: string | undefined
    for (const msg of fixture) {
      t.translate(msg)
      if (msg.type === 'assistant') {
        for (const b of (msg as SdkAssistantMessage).message.content) {
          if (b.type === 'tool_use') {
            const tu = b as SdkToolUseBlock
            if (tu.name === 'Bash' && !firstBashId) firstBashId = tu.id
          }
        }
      }
    }
    expect(firstBashId).toBeDefined()
    const attr = t.attribute(firstBashId as string)
    expect(attr).toBeDefined()
    expect(attr?.origin.isMain).toBe(false)
    expect(attr?.origin.name).toBe('general-purpose')
  })
})

describe('ClaudeStreamTranslator · 合成消息（fixture 未覆盖的映射）', () => {
  const init: SdkMessage = {
    type: 'system',
    subtype: 'init',
    session_id: 's',
    cwd: '/tmp',
    model: 'claude-opus-4-8'
  } as SdkMessage

  it('非空 thinking → agent.thinking（证明映射本身，与 display 无关）', () => {
    const t = new ClaudeStreamTranslator()
    t.translate(init)
    const out = t.translate({
      type: 'assistant',
      parent_tool_use_id: null,
      message: { role: 'assistant', content: [{ type: 'thinking', thinking: '先同步再补测' }] }
    } as SdkMessage)
    expect(out).toEqual([
      { type: 'agent.thinking', agentId: 'agent-main', text: '先同步再补测', parentToolUseId: null }
    ])
  })

  it('嵌套子 agent（孙 agent）：归属递归自洽（M1-5 真跑证实可发生）', () => {
    // 真实结构：主派生 child(spawnC)，child 再派生 grandchild(spawnG，其消息 parent=spawnC）
    const t = new ClaudeStreamTranslator()
    t.translate(init)
    // 主 agent 派生 child
    t.translate({
      type: 'assistant',
      parent_tool_use_id: null,
      message: { role: 'assistant', content: [{ type: 'tool_use', id: 'spawnC', name: 'Agent', input: { subagent_type: 'child' } }] }
    } as SdkMessage)
    // child 派生 grandchild（消息 parent = spawnC）
    const out = t.translate({
      type: 'assistant',
      parent_tool_use_id: 'spawnC',
      message: { role: 'assistant', content: [{ type: 'tool_use', id: 'spawnG', name: 'Agent', input: { subagent_type: 'grandchild' } }] }
    } as SdkMessage)

    // grandchild 的 Agent 调用记为 tool.requested，发起者 = child（agentId=spawnC）
    const req = out.find((e) => (e as { type: string }).type === 'tool.requested') as
      Extract<NormalizedEvent, { type: 'tool.requested' }>
    expect(req.agentId).toBe('spawnC')
    // grandchild 的 subagent.spawned：agentId=spawnG，parentToolUseId 自指 → reducer 经 toolUseOrigin[spawnG]=spawnC 解析到 child
    const spawned = out.find((e) => (e as { type: string }).type === 'subagent.spawned') as
      Extract<NormalizedEvent, { type: 'subagent.spawned' }>
    expect(spawned.agentId).toBe('spawnG')
    expect(spawned.parentToolUseId).toBe('spawnG')
    expect(spawned.subagentType).toBe('grandchild')
  })

  it('result 消息 → turn.completed（非 session.result）；markInterrupt 后标 interrupted', () => {
    const t = new ClaudeStreamTranslator()
    t.translate(init)
    // 普通一轮
    const out1 = t.translate({ type: 'result', subtype: 'success', is_error: false, result: '轮1', usage: { output_tokens: 2 } } as SdkMessage)
    const tc1 = out1.find((e) => (e as { type: string }).type === 'turn.completed') as Extract<NormalizedEvent, { type: 'turn.completed' }>
    expect(tc1).toMatchObject({ type: 'turn.completed', text: '轮1', isError: false, interrupted: false })
    // 该轮不产 session.result（终态另由 sessionResult() 在会话结束时发）
    expect(out1.some((e) => (e as { type: string }).type === 'session.result')).toBe(false)

    // 中断轮：markInterrupt 后，下一条 result 的 turn.completed 标 interrupted
    t.markInterrupt()
    const out2 = t.translate({ type: 'result', subtype: 'error_during_execution', is_error: true, result: '', usage: {} } as SdkMessage)
    const tc2 = out2.find((e) => (e as { type: string }).type === 'turn.completed') as Extract<NormalizedEvent, { type: 'turn.completed' }>
    expect(tc2.interrupted).toBe(true)

    // sessionResult() → 会话终态
    const done = t.sessionResult() as Extract<NormalizedEvent, { type: 'session.result' }>
    expect(done.type).toBe('session.result')
  })

  it('SendMessage 工具 → agent.message', () => {
    const t = new ClaudeStreamTranslator()
    t.translate(init)
    const out = t.translate({
      type: 'assistant',
      parent_tool_use_id: null,
      message: {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 'tu1', name: 'SendMessage', input: { to: 'agent-x', message: '先同步' } }
        ]
      }
    } as SdkMessage)
    expect(out).toContainEqual({ type: 'agent.message', fromAgentId: 'agent-main', toAgentId: 'agent-x', text: '先同步' })
  })
})

