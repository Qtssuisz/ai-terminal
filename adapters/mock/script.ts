import type { AgentRef } from '@shared'
import type { MockScript, ScriptContext } from './runtime'

/**
 * 演示剧本：「给 async-ws 的几个 PR 补回归测试」。
 *
 * 覆盖 M0-3 要求的全部事件：主 agent 文本 + 多选提问、带归属与触发原因的子 agent 权限请求、
 * 多个子 agent 的派生与进度、agent 间消息、上下文占用。
 *
 * 两处分支由控制消息驱动：
 *  1. `question.answer` 的选择决定派哪几个子 agent；
 *  2. `permission.respond` 的准否决定首个子 agent 是跑完还是失败早退。
 *
 * agent 名与权限文案照 PRD §8.2 真实例还原，M0-5 照此渲染即与平台一致。
 */

const SESSION_ID = 'mock-session-1'
const MAIN_AGENT: AgentRef = { agentId: 'agent-main', name: 'orchestrator', isMain: true }

/** 可派的活儿；`label` 即多选项文案，`question.answer` 按 label 回传。 */
const PULL_REQUESTS = [
  { label: 'PR #3 · 重连退避', agentName: 'async-ws-pr3', focus: '指数退避的边界与抖动' },
  { label: 'PR #5 · 心跳超时', agentName: 'async-ws-pr5', focus: '心跳丢失后的状态机迁移' },
  { label: 'PR #7 · 背压丢帧', agentName: 'async-ws-pr7', focus: '队列满时的丢帧策略' },
  { label: 'PR #9 · 关闭握手', agentName: 'async-ws-pr9', focus: '半关闭与超时兜底' }
] as const

type PullRequest = (typeof PULL_REQUESTS)[number]

interface Worker {
  ref: AgentRef
  pr: PullRequest
  /** 派生它的那次 Agent 工具调用 —— 派生树的边。 */
  parentToolUseId: string
}

export const demoScript: MockScript = async (ctx: ScriptContext) => {
  await openSession(ctx)
  const picked = await pickPullRequests(ctx)
  const workers = await spawnWorkers(ctx, picked)
  await runWorkers(ctx, workers)
  await closeSession(ctx, workers)
}

// ── 开场 ────────────────────────────────────────────────────────────────

async function openSession(ctx: ScriptContext): Promise<void> {
  ctx.emit({
    type: 'session.started',
    sessionId: SESSION_ID,
    backend: 'mock',
    cwd: '/Users/harry/code/async-ws',
    model: 'claude-opus-4-8',
    mainAgent: MAIN_AGENT
  })

  await ctx.wait(400)
  ctx.emit({
    type: 'agent.text',
    agentId: MAIN_AGENT.agentId,
    parentToolUseId: null,
    text: '我先看了 async-ws 最近的几个 PR，回归测试确实薄。打算每个 PR 派一个子 agent 并行补。'
  })

  await ctx.wait(600)
  ctx.emit({
    type: 'agent.thinking',
    agentId: MAIN_AGENT.agentId,
    parentToolUseId: null,
    text: '四个 PR 互不相干，可以并行；但它们共用一个 worktree，先让某个 agent 把 main 同步到最新再分头跑。'
  })

  await ctx.wait(500)
  ctx.emit({ type: 'context.updated', usedTokens: 12_400, maxTokens: 200_000, pct: 6 })
}

// ── 分支 1：提问决定派谁 ────────────────────────────────────────────────

async function pickPullRequests(ctx: ScriptContext): Promise<readonly PullRequest[]> {
  await ctx.wait(500)
  const answer = await ctx.askQuestion({
    questionId: 'q-scope',
    // 本期提问一律走主 agent（PRD §8.4：AskUserQuestion 不支持子 agent）。
    agentId: MAIN_AGENT.agentId,
    header: '补测范围',
    question: '这几个 PR 都缺回归测试，先补哪些？可多选。',
    multiSelect: true,
    options: PULL_REQUESTS.map((pr) => ({ label: pr.label, description: pr.focus }))
  })

  const picked = PULL_REQUESTS.filter((pr) => answer.selection.includes(pr.label))
  // 用户一个没选时兜底派第一个，剧本才有得演。
  const effective = picked.length > 0 ? picked : [PULL_REQUESTS[0]]

  await ctx.wait(400)
  ctx.emit({
    type: 'agent.text',
    agentId: MAIN_AGENT.agentId,
    parentToolUseId: null,
    text: `好，这轮补 ${effective.length} 个：${effective.map((pr) => pr.label).join('、')}。我拆给子 agent 并行跑。`
  })

  return effective
}

// ── 派生子 agent ────────────────────────────────────────────────────────

async function spawnWorkers(
  ctx: ScriptContext,
  picked: readonly PullRequest[]
): Promise<Worker[]> {
  const workers: Worker[] = []

  for (const [index, pr] of picked.entries()) {
    const parentToolUseId = `tool-spawn-${index + 1}`
    const worker: Worker = {
      ref: { agentId: `agent-${pr.agentName}`, name: pr.agentName, isMain: false },
      pr,
      parentToolUseId
    }
    workers.push(worker)

    await ctx.wait(350)
    // 主 agent 调 Agent 工具派活 —— 这次调用的 id 就是派生树上的边。
    ctx.emit({
      type: 'tool.requested',
      toolUseId: parentToolUseId,
      agentId: MAIN_AGENT.agentId,
      name: 'Agent',
      input: { subagent_type: pr.agentName, prompt: `给 ${pr.label} 补回归测试：${pr.focus}` },
      parentToolUseId: null
    })

    ctx.emit({
      type: 'subagent.spawned',
      agentId: worker.ref.agentId,
      subagentType: pr.agentName,
      parentToolUseId,
      // 第一个前台跑（它要先同步 main），其余后台并行。
      background: index > 0
    })

    ctx.emit({
      type: 'subagent.status',
      agentId: worker.ref.agentId,
      status: index === 0 ? 'running' : 'queued'
    })
  }

  await ctx.wait(300)
  ctx.emit({
    type: 'subagent.status',
    agentId: MAIN_AGENT.agentId,
    status: 'coordinating',
    progress: { label: `已派出 ${workers.length} 个 agent` }
  })

  return workers
}

// ── 分支 2：权限准否决定首个子 agent 的结局 ─────────────────────────────

async function runWorkers(ctx: ScriptContext, workers: Worker[]): Promise<void> {
  const [lead, ...rest] = workers
  if (!lead) return

  // 后台的几个先自顾自跑起来，证明「一个 agent 卡在等用户，其余不受阻塞」（PRD §3）。
  for (const worker of rest) {
    await ctx.wait(250)
    ctx.emit({ type: 'subagent.status', agentId: worker.ref.agentId, status: 'background' })
    ctx.emit({
      type: 'subagent.status',
      agentId: worker.ref.agentId,
      status: 'background',
      progress: { pct: 20, label: '读 PR diff' }
    })
  }

  await ctx.wait(400)
  ctx.emit({
    type: 'agent.message',
    fromAgentId: lead.ref.agentId,
    toAgentId: MAIN_AGENT.agentId,
    text: 'worktree 落后 main 十几个提交，我先同步再补测，免得测试跑在旧代码上。'
  })

  await ctx.wait(500)
  ctx.emit({ type: 'subagent.status', agentId: lead.ref.agentId, status: 'waiting_user' })

  const decision = await ctx.requestPermission({
    toolUseId: 'tool-git-checkout',
    toolName: 'Bash',
    title: 'Bash command',
    // 权限请求能明确归位到子 agent（PRD §8.4）；UI 渲染成 `from the async-ws-pr3 agent`。
    origin: lead.ref,
    input: { command: 'git checkout main && git pull --ff-only' },
    command: 'git checkout main && git pull --ff-only',
    description: 'Checkout main and pull',
    reason: `Ask rule Bash(git checkout *) overrides auto mode for this command.`,
    dangerous: false,
    parentToolUseId: lead.parentToolUseId,
    options: [
      { id: 'allow-once', label: 'Yes, allow once', decision: 'allow_once' },
      {
        id: 'allow-always',
        label: 'Yes, allow all git checkout commands',
        decision: 'allow_always',
        hint: '本项目内不再询问 git checkout'
      },
      { id: 'edit', label: 'Edit command', decision: 'edit' },
      { id: 'deny', label: 'No, tell agent what to do differently', decision: 'deny' }
    ]
  })

  if (decision.decision === 'deny') {
    await denyBranch(ctx, lead)
  } else {
    await allowBranch(ctx, lead)
  }

  await finishBackgroundWorkers(ctx, rest)
}

/** 被拒分支：子 agent 拿不到同步，早退报错，主 agent 把结论回给用户。 */
async function denyBranch(ctx: ScriptContext, lead: Worker): Promise<void> {
  await ctx.wait(400)
  ctx.emit({
    type: 'tool.result',
    toolUseId: 'tool-git-checkout',
    result: 'Permission denied by user. The agent will try a different approach.',
    isError: true
  })

  await ctx.wait(500)
  ctx.emit({
    type: 'agent.message',
    fromAgentId: lead.ref.agentId,
    toAgentId: MAIN_AGENT.agentId,
    text: '同步被拒，我只能在落后的 worktree 上写测试——那样跑出来的结果不可信。先停在这儿。'
  })

  await ctx.wait(400)
  ctx.emit({ type: 'subagent.status', agentId: lead.ref.agentId, status: 'failed' })
  ctx.emit({
    type: 'subagent.finished',
    agentId: lead.ref.agentId,
    summary: `未补测：${lead.pr.label} 需要先把 worktree 同步到 main，同步被拒后无法继续。`,
    isError: true
  })

  await ctx.wait(400)
  ctx.emit({
    type: 'agent.text',
    agentId: MAIN_AGENT.agentId,
    parentToolUseId: null,
    text: `${lead.pr.agentName} 停了：它要 checkout main 才能跑测试，你拒了。要么允许它同步，要么我让它改成只读 diff 静态推断——但那样测不出真行为。`
  })
}

/** 放行分支：子 agent 同步后补完测试，正常收尾。 */
async function allowBranch(ctx: ScriptContext, lead: Worker): Promise<void> {
  await ctx.wait(400)
  ctx.emit({ type: 'subagent.status', agentId: lead.ref.agentId, status: 'running' })
  ctx.emit({
    type: 'tool.result',
    toolUseId: 'tool-git-checkout',
    result: "Switched to branch 'main'\nAlready up to date.",
    isError: false
  })

  const beats: ReadonlyArray<{ pct: number; label: string }> = [
    { pct: 35, label: '读 PR diff' },
    { pct: 60, label: '写退避边界用例' },
    { pct: 85, label: '跑 vitest' }
  ]
  for (const beat of beats) {
    await ctx.wait(600)
    ctx.emit({
      type: 'subagent.status',
      agentId: lead.ref.agentId,
      status: 'running',
      progress: beat
    })
  }

  await ctx.wait(500)
  ctx.emit({
    type: 'diff.proposed',
    toolUseId: 'tool-write-test',
    path: 'test/reconnect-backoff.test.ts',
    patch: [
      '--- a/test/reconnect-backoff.test.ts',
      '+++ b/test/reconnect-backoff.test.ts',
      '@@ -0,0 +1,6 @@',
      "+test('退避上限后不再增长', () => {",
      '+  const delays = Array.from({ length: 8 }, (_, i) => backoff(i))',
      '+  expect(Math.max(...delays)).toBe(30_000)',
      '+})'
    ].join('\n')
  })

  await ctx.wait(500)
  ctx.emit({ type: 'subagent.status', agentId: lead.ref.agentId, status: 'done' })
  ctx.emit({
    type: 'subagent.finished',
    agentId: lead.ref.agentId,
    summary: `${lead.pr.label} 补了 3 个用例，覆盖退避上限与抖动区间；vitest 全绿。`,
    isError: false
  })
}

/** 后台几个子 agent 收尾；它们全程没被前台的权限询问阻塞。 */
async function finishBackgroundWorkers(ctx: ScriptContext, rest: Worker[]): Promise<void> {
  for (const worker of rest) {
    await ctx.wait(450)
    ctx.emit({
      type: 'subagent.status',
      agentId: worker.ref.agentId,
      status: 'background',
      progress: { pct: 75, label: '跑 vitest' }
    })
  }

  for (const worker of rest) {
    await ctx.wait(400)
    ctx.emit({ type: 'subagent.status', agentId: worker.ref.agentId, status: 'done' })
    ctx.emit({
      type: 'subagent.finished',
      agentId: worker.ref.agentId,
      summary: `${worker.pr.label} 补测完成：${worker.pr.focus}。`,
      isError: false
    })
  }
}

// ── 收尾 ────────────────────────────────────────────────────────────────

async function closeSession(ctx: ScriptContext, workers: Worker[]): Promise<void> {
  await ctx.wait(400)
  ctx.emit({ type: 'context.updated', usedTokens: 48_900, maxTokens: 200_000, pct: 24 })

  await ctx.wait(300)
  ctx.emit({ type: 'subagent.status', agentId: MAIN_AGENT.agentId, status: 'done' })
  ctx.emit({
    type: 'session.result',
    sessionId: SESSION_ID,
    result: `${workers.length} 个 PR 的回归测试已处理完。`,
    isError: false
  })
}
