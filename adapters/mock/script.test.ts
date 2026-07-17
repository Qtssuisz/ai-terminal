import { describe, expect, it } from 'vitest'
import type { NormalizedEvent, PermissionDecision } from '@shared'
import { MockAdapter, ScriptAborted, type MockScript } from './runtime'
import { demoScript } from './script'

/**
 * 剧本的两处分支由控制消息驱动，这里把它们钉死：
 * 提问的选择决定派几个子 agent；权限的准否决定首个子 agent 的结局。
 */

/** 即时 sleep，但在恢复时点检查中断 —— 否则 stop() 之后剧本还会继续跑。 */
const instantSleep = (_ms: number, signal: AbortSignal): Promise<void> =>
  Promise.resolve().then(() => {
    if (signal.aborted) throw new ScriptAborted()
  })

interface DriveOptions {
  /** 回给 `question.asked` 的选择。 */
  selection: string[]
  /** 回给 `tool.permission_required` 的决策。 */
  permission: Exclude<PermissionDecision, 'edit'>
}

/** 跑一遍剧本、自动应答，返回全部事件。剧本发出 `session.result` 即结束。 */
function drive(options: DriveOptions): Promise<NormalizedEvent[]> {
  return new Promise<NormalizedEvent[]>((resolve, reject) => {
    const events: NormalizedEvent[] = []
    const adapter = new MockAdapter({
      script: demoScript,
      sleep: instantSleep,
      now: () => 0,
      onScriptError: reject
    })

    adapter.onEvent((event) => {
      events.push(event)
      switch (event.type) {
        case 'question.asked':
          adapter.send({
            type: 'question.answer',
            questionId: event.questionId,
            selection: options.selection
          })
          return
        case 'tool.permission_required': {
          const option = event.options.find((candidate) => candidate.decision === options.permission)
          if (!option) {
            reject(new Error(`剧本没给 ${options.permission} 选项`))
            return
          }
          adapter.send({
            type: 'permission.respond',
            toolUseId: event.toolUseId,
            optionId: option.id,
            decision: options.permission
          })
          return
        }
        case 'session.result':
          resolve(events)
          return
        default:
          return
      }
    })

    adapter.start()
    setTimeout(() => reject(new Error('剧本没在 2s 内跑完')), 2000)
  })
}

const typesOf = (events: NormalizedEvent[]): string[] => events.map((event) => event.type)
const only = <K extends NormalizedEvent['type']>(
  events: NormalizedEvent[],
  type: K
): Extract<NormalizedEvent, { type: K }>[] =>
  events.filter((event): event is Extract<NormalizedEvent, { type: K }> => event.type === type)

const PR3 = 'PR #3 · 重连退避'
const PR5 = 'PR #5 · 心跳超时'

describe('demoScript', () => {
  it('覆盖 M0-3 要求的全部事件种类', async () => {
    const events = await drive({ selection: [PR3, PR5], permission: 'allow_once' })
    const seen = new Set(typesOf(events))

    for (const required of [
      'session.started',
      'agent.text',
      'agent.thinking',
      'question.asked',
      'tool.requested',
      'tool.permission_required',
      'tool.result',
      'subagent.spawned',
      'subagent.status',
      'subagent.finished',
      'agent.message',
      'context.updated',
      'session.result'
    ]) {
      expect(seen, `缺事件：${required}`).toContain(required)
    }
  })

  it('提问的选择决定派几个子 agent', async () => {
    const two = await drive({ selection: [PR3, PR5], permission: 'allow_once' })
    expect(only(two, 'subagent.spawned').map((event) => event.subagentType)).toEqual([
      'async-ws-pr3',
      'async-ws-pr5'
    ])

    const one = await drive({ selection: [PR5], permission: 'allow_once' })
    expect(only(one, 'subagent.spawned').map((event) => event.subagentType)).toEqual([
      'async-ws-pr5'
    ])
  })

  it('一个都不选时兜底派一个，剧本仍走得完', async () => {
    const events = await drive({ selection: [], permission: 'allow_once' })
    expect(only(events, 'subagent.spawned')).toHaveLength(1)
    expect(only(events, 'session.result')[0]?.isError).toBe(false)
  })

  it('权限请求带 §8.2 的归属与触发原因，且挂在子 agent 上', async () => {
    const events = await drive({ selection: [PR3], permission: 'allow_once' })
    const request = only(events, 'tool.permission_required')[0]

    expect(request).toBeDefined()
    expect(request?.origin.name).toBe('async-ws-pr3')
    expect(request?.origin.isMain).toBe(false)
    expect(request?.title).toBe('Bash command')
    expect(request?.command).toBe('git checkout main && git pull --ff-only')
    expect(request?.description).toBe('Checkout main and pull')
    expect(request?.reason).toContain('Ask rule Bash(git checkout *)')
    // 派生树的边：权限请求挂在派生该子 agent 的那次 Agent 工具调用下。
    expect(request?.parentToolUseId).toBe('tool-spawn-1')
    expect(request?.options.map((option) => option.decision)).toEqual([
      'allow_once',
      'allow_always',
      'edit',
      'deny'
    ])
  })

  it('放行 → 首个子 agent 跑完，会话成功', async () => {
    const events = await drive({ selection: [PR3], permission: 'allow_once' })

    const result = only(events, 'tool.result').find((event) => event.toolUseId === 'tool-git-checkout')
    expect(result?.isError).toBe(false)

    const finished = only(events, 'subagent.finished')[0]
    expect(finished?.agentId).toBe('agent-async-ws-pr3')
    expect(finished?.isError).toBe(false)

    // 放行分支才有 diff 可审阅。
    expect(only(events, 'diff.proposed')).toHaveLength(1)
    expect(only(events, 'session.result')[0]?.isError).toBe(false)
  })

  it('拒绝 → 同一子 agent 走另一分支：失败早退，且不产出 diff', async () => {
    const events = await drive({ selection: [PR3], permission: 'deny' })

    const result = only(events, 'tool.result').find((event) => event.toolUseId === 'tool-git-checkout')
    expect(result?.isError).toBe(true)

    const finished = only(events, 'subagent.finished')[0]
    expect(finished?.agentId).toBe('agent-async-ws-pr3')
    expect(finished?.isError).toBe(true)

    expect(only(events, 'subagent.status').some((event) => event.status === 'failed')).toBe(true)
    expect(only(events, 'diff.proposed')).toHaveLength(0)
  })

  it('拒绝时后台子 agent 不受阻塞，照样跑完', async () => {
    const events = await drive({ selection: [PR3, PR5], permission: 'deny' })
    const finished = only(events, 'subagent.finished')

    expect(finished.find((event) => event.agentId === 'agent-async-ws-pr3')?.isError).toBe(true)
    expect(finished.find((event) => event.agentId === 'agent-async-ws-pr5')?.isError).toBe(false)
  })
})

describe('MockAdapter', () => {
  it('stop() 打断真实定时器，剧本不再推进', async () => {
    const marks: string[] = []
    const script: MockScript = async (ctx) => {
      marks.push('a')
      await ctx.wait(30)
      marks.push('b')
    }

    // 用真实 sleep：这条正是要验 realSleep 在 abort 时清掉 timer。
    const adapter = new MockAdapter({ script })
    adapter.start()
    adapter.stop()

    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(marks).toEqual(['a'])
  })

  it('stop() 会打断卡在提问上的剧本', async () => {
    const marks: string[] = []
    const script: MockScript = async (ctx) => {
      await ctx.askQuestion({
        questionId: 'q1',
        agentId: 'agent-main',
        question: '继续？',
        multiSelect: false,
        options: [{ label: '好' }]
      })
      marks.push('answered')
    }

    const adapter = new MockAdapter({ script, sleep: instantSleep })
    adapter.start()
    adapter.stop()

    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(marks).toEqual([])
  })

  it('应答一条剧本没在等的消息不会炸', async () => {
    const adapter = new MockAdapter({ script: async () => {}, sleep: instantSleep })
    adapter.start()

    expect(() =>
      adapter.send({
        type: 'permission.respond',
        toolUseId: 'nobody-waits-for-this',
        optionId: 'allow-once',
        decision: 'allow_once'
      })
    ).not.toThrow()
  })

  it('剧本抛错时经 onScriptError 上报，不静默吞掉', async () => {
    const failure = new Error('boom')
    const seen: unknown[] = []
    const adapter = new MockAdapter({
      script: async () => {
        throw failure
      },
      sleep: instantSleep,
      onScriptError: (error) => seen.push(error)
    })

    adapter.start()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(seen).toEqual([failure])
  })
})
