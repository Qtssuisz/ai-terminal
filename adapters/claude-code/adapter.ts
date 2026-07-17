import type {
  BackendKind,
  ControlMessage,
  EventDraft,
  NormalizedEvent,
  PermissionOption,
  QuestionOption
} from '@shared'
import type { BackendAdapter } from '../types'
import type { SdkMessage } from './messages'
import { ClaudeStreamTranslator } from './translate'

/**
 * Claude Code 真适配器（M1-3）。把 Agent SDK 的 query() 流翻成归一化事件、把控制消息翻回 SDK，
 * 与 mock 实现同一 BackendAdapter 接口——现有 UI 直接消费（PRD §6 铁律：消息流为主数据源，
 * canUseTool 仅当权限决策通道）。非 bare、订阅登录（M1-1）；归属经翻译层（M1-2）。
 *
 * query 依赖注入：默认用真实 SDK，测试注入 mock —— 翻译/路由/生命周期全可单测，无需真调用。
 */

/** canUseTool 的返回（M1-2 实测 behavior 形）。updatedInput 可选：省略即用原 input（M1-5 钉死）。 */
export type PermissionResult =
  | { behavior: 'allow'; updatedInput?: Record<string, unknown> }
  | { behavior: 'deny'; message: string }

/** canUseTool 第三参数：SDK 运行时实有字段（含未声明的 toolUseID/agentID，见 §12 告诫）。 */
export interface CanUseToolContext {
  signal?: AbortSignal
  toolUseID?: string
  agentID?: string
  title?: string
  decisionReason?: string
  blockedPath?: string
  description?: string
}

export type CanUseTool = (
  toolName: string,
  input: Record<string, unknown>,
  ctx: CanUseToolContext
) => Promise<PermissionResult>

/** 注入的 query 形状（真实 SDK query 的最小子集）。 */
export interface QueryArgs {
  prompt: AsyncIterable<SdkUserInput>
  options: {
    canUseTool: CanUseTool
    permissionMode?: string
    cwd?: string
    abortController?: AbortController
    [k: string]: unknown
  }
}
export interface SdkUserInput {
  type: 'user'
  parent_tool_use_id: null
  message: { role: 'user'; content: string }
}
/** query() 返回的 Query 对象：异步可迭代 + 控制方法（多轮的中断/改模式靠它，M2-0 定案）。 */
export interface QueryHandle extends AsyncIterable<SdkMessage> {
  interrupt?(): Promise<unknown>
  setPermissionMode?(mode: string): Promise<void>
}
export type QueryFn = (args: QueryArgs) => QueryHandle

export interface ClaudeCodeAdapterOptions {
  /** 首轮 prompt。 */
  prompt: string
  /** 注入 query（默认真实 SDK）。 */
  query?: QueryFn
  cwd?: string
  permissionMode?: string
  now?: () => number
  onError?: (error: unknown) => void
}

/** 标准四选项（简单场景 UI 可退化 Yes/No）；decision → canUseTool behavior 的映射在 send() 里。 */
function standardPermissionOptions(): PermissionOption[] {
  return [
    { id: 'allow-once', label: 'Yes, allow once', decision: 'allow_once' },
    { id: 'allow-always', label: 'Yes, allow always', decision: 'allow_always' },
    { id: 'edit', label: 'Edit', decision: 'edit' },
    { id: 'deny', label: 'No, tell agent what to do differently', decision: 'deny' }
  ]
}

/** 危险判定：被拦路径、或写/删类工具。 */
function isDangerous(toolName: string, ctx: CanUseToolContext): boolean {
  if (ctx.blockedPath) return true
  return /^(Write|Edit|NotebookEdit)$/.test(toolName)
}

export class ClaudeCodeAdapter implements BackendAdapter {
  readonly backend: BackendKind = 'claude-code'

  private readonly listeners = new Set<(event: NormalizedEvent) => void>()
  private readonly translator = new ClaudeStreamTranslator()
  private readonly options: ClaudeCodeAdapterOptions
  private readonly now: () => number
  private readonly controller = new AbortController()

  /** 待应答的权限：toolUseId → resolve(canUseTool 的返回)。 */
  private readonly pendingPermissions = new Map<string, (r: PermissionResult) => void>()
  /** 待应答的提问：questionId → resolve。 */
  private readonly pendingQuestions = new Map<string, (r: PermissionResult) => void>()
  /** 提问的原始输入，供应答时构造 updatedInput。 */
  private readonly questionInputs = new Map<string, Record<string, unknown>>()

  /** 流式输入队列（input.send 用）。 */
  private inputResolvers: Array<(v: IteratorResult<SdkUserInput>) => void> = []
  private inputBuffer: SdkUserInput[] = []
  private inputClosed = false

  private started = false
  private questionSeq = 0
  private resulted = false
  /** query() 返回的 Query 对象；多轮 interrupt/setPermissionMode 靠它。 */
  private queryHandle: QueryHandle | undefined

  constructor(options: ClaudeCodeAdapterOptions) {
    this.options = options
    this.now = options.now ?? Date.now
  }

  onEvent(listener: (event: NormalizedEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  start(): void {
    if (this.started || this.controller.signal.aborted) return
    this.started = true
    // 长驻流式（M2-0 定案）：发首轮 prompt，输入流**常开**，等 input.send 喂后续轮。
    // 会话不自终止（这正是 M1-4 单轮"挂起"的机制，多轮下是特性）；结束 = stop() 关流。
    this.pushInput(this.options.prompt)
    void this.run()
  }

  send(message: ControlMessage): void {
    switch (message.type) {
      case 'permission.respond': {
        const resolve = this.pendingPermissions.get(message.toolUseId)
        if (!resolve) return
        this.pendingPermissions.delete(message.toolUseId)
        if (message.decision === 'deny') {
          resolve({ behavior: 'deny', message: '用户拒绝' })
        } else if (message.decision === 'edit') {
          resolve({ behavior: 'allow', updatedInput: message.updatedInput as Record<string, unknown> })
        } else {
          // allow_once / allow_always：behavior allow，**不带 updatedInput** —— 省略即用原 input；
          // 传 {} 会把工具入参清空（PermissionResult.updatedInput 可选，M1-5 实测坑）。
          resolve({ behavior: 'allow' })
        }
        return
      }
      case 'question.answer': {
        const resolve = this.pendingQuestions.get(message.questionId)
        if (!resolve) return
        this.pendingQuestions.delete(message.questionId)
        const input = this.questionInputs.get(message.questionId) ?? {}
        this.questionInputs.delete(message.questionId)
        // AskUserQuestion 应答（M1-5 真跑钉死）：updatedInput.answers 映射「question 文本 → 选中 label」，
        // 多选逗号分隔。question.asked 映射的是首个 question，故按其文本回填。
        const questions = Array.isArray((input as { questions?: unknown }).questions)
          ? ((input as { questions: Array<{ question?: string }> }).questions)
          : []
        const questionText = questions[0]?.question ?? ''
        resolve({
          behavior: 'allow',
          updatedInput: { ...input, answers: { [questionText]: message.selection.join(', ') } }
        })
        return
      }
      case 'input.send':
        // 长驻流式：喂后续轮（M2-0 定案）。
        this.pushInput(message.text)
        return
      case 'permission.setMode':
        // 经 Query 对象真生效（M2-0：Query 带 setPermissionMode；M1-4 的 no-op 升级）。
        void this.queryHandle?.setPermissionMode?.(message.mode)
        return
      case 'session.interrupt':
        // 中断当前轮、**会话存活**（M2-0 Q4）——不是 stop()。标记 → 下一条 turn.completed 记 interrupted。
        this.translator.markInterrupt()
        void this.queryHandle?.interrupt?.()
        return
      default: {
        const exhaustive: never = message
        return exhaustive
      }
    }
  }

  stop(): void {
    if (this.controller.signal.aborted) return
    // 会话终态：stop 前（未 abort、监听器还在）发一次 session.result（跑过至少一轮才有）。
    // 长驻流式下 query 不会自然结束，故会话终态由 stop 触发（M2-1）。
    this.emitSessionResultOnce()
    this.controller.abort()
    this.closeInput()
    // 悬着的权限/提问一律拒绝，避免 query 永久挂起。
    for (const resolve of this.pendingPermissions.values()) resolve({ behavior: 'deny', message: '会话已停止' })
    for (const resolve of this.pendingQuestions.values()) resolve({ behavior: 'deny', message: '会话已停止' })
    this.pendingPermissions.clear()
    this.pendingQuestions.clear()
    this.questionInputs.clear()
    this.listeners.clear()
  }

  // ── 内部 ────────────────────────────────────────────────────────────

  private emit(draft: EventDraft): void {
    if (this.controller.signal.aborted) return
    const event = { ...draft, at: this.now() } as NormalizedEvent
    for (const listener of this.listeners) listener(event)
  }

  /** 会话终态只发一次（自然结束或 stop 触发，取先者）。 */
  private emitSessionResultOnce(): void {
    if (this.resulted) return
    const result = this.translator.sessionResult()
    if (!result) return
    this.resulted = true
    this.emit(result)
  }

  private async run(): Promise<void> {
    const query = this.options.query ?? (await this.loadRealQuery())
    try {
      // 保留 Query 对象引用：多轮的 interrupt()/setPermissionMode() 靠它（M2-0）。
      this.queryHandle = query({
        prompt: this.inputStream(),
        options: {
          canUseTool: (toolName, input, ctx) => this.bridgeCanUseTool(toolName, input, ctx),
          permissionMode: this.options.permissionMode ?? 'default',
          cwd: this.options.cwd,
          abortController: this.controller
        }
      })
      for await (const msg of this.queryHandle) {
        if (this.controller.signal.aborted) break
        for (const draft of this.translator.translate(msg)) this.emit(draft)
      }
      // query 自然结束（输入流关闭）→ 会话终态。
      this.emitSessionResultOnce()
    } catch (error) {
      if (this.controller.signal.aborted) return
      const handle = this.options.onError ?? ((e: unknown) => console.error('[claude-code] query failed', e))
      handle(error)
    } finally {
      this.closeInput()
    }
  }

  /** 懒加载真实 SDK query（测试注入时不会走到这里）。 */
  private async loadRealQuery(): Promise<QueryFn> {
    const mod = (await import('@anthropic-ai/claude-agent-sdk')) as { query: unknown }
    return mod.query as QueryFn
  }

  /** canUseTool 桥：真工具 → tool.permission_required；AskUserQuestion → question.asked。 */
  private bridgeCanUseTool(
    toolName: string,
    input: Record<string, unknown>,
    ctx: CanUseToolContext
  ): Promise<PermissionResult> {
    if (this.controller.signal.aborted) return Promise.resolve({ behavior: 'deny', message: '会话已停止' })

    if (toolName === 'AskUserQuestion') {
      return this.bridgeQuestion(input)
    }

    // 归属：M1-2 主路径——用 canUseTool 的 toolUseID 关联翻译层已见的流。
    const toolUseId = ctx.toolUseID ?? `perm-${this.questionSeq++}`
    const attr = this.translator.attribute(toolUseId)
    const origin = attr?.origin ?? { agentId: 'agent-main', name: 'orchestrator', isMain: true }
    const command = typeof input['command'] === 'string' ? (input['command'] as string) : undefined
    const description =
      typeof input['description'] === 'string' ? (input['description'] as string) : ctx.description

    this.emit({
      type: 'tool.permission_required',
      toolUseId,
      toolName,
      title: ctx.title ?? `${toolName} request`,
      origin,
      input,
      command,
      description,
      reason: ctx.decisionReason,
      dangerous: isDangerous(toolName, ctx),
      options: standardPermissionOptions(),
      parentToolUseId: attr?.parentToolUseId ?? null
    } as EventDraft)

    return new Promise<PermissionResult>((resolve) => {
      this.pendingPermissions.set(toolUseId, resolve)
    })
  }

  private bridgeQuestion(input: Record<string, unknown>): Promise<PermissionResult> {
    // AskUserQuestion 仅主 agent（§8.4）。取第一个 question 映射（多问题本期取首个）。
    const questions = Array.isArray(input['questions'])
      ? (input['questions'] as Array<Record<string, unknown>>)
      : []
    const first = questions[0] ?? {}
    const questionId = `q-${this.questionSeq++}`
    const options: QuestionOption[] = Array.isArray(first['options'])
      ? (first['options'] as Array<Record<string, unknown>>).map((o) => ({
          label: String(o['label'] ?? ''),
          description: typeof o['description'] === 'string' ? (o['description'] as string) : undefined
        }))
      : []

    this.questionInputs.set(questionId, input)
    this.emit({
      type: 'question.asked',
      questionId,
      agentId: 'agent-main',
      header: typeof first['header'] === 'string' ? (first['header'] as string) : undefined,
      question: String(first['question'] ?? ''),
      options,
      multiSelect: Boolean(first['multiSelect'])
    } as EventDraft)

    return new Promise<PermissionResult>((resolve) => {
      this.pendingQuestions.set(questionId, resolve)
    })
  }

  // ── 流式输入 ────────────────────────────────────────────────────────

  private pushInput(text: string): void {
    if (this.inputClosed) return // 单发模式关闭后不再接受输入（多轮归 §11）。
    const item: SdkUserInput = { type: 'user', parent_tool_use_id: null, message: { role: 'user', content: text } }
    const waiting = this.inputResolvers.shift()
    if (waiting) waiting({ value: item, done: false })
    else this.inputBuffer.push(item)
  }

  private closeInput(): void {
    if (this.inputClosed) return
    this.inputClosed = true
    for (const resolve of this.inputResolvers) resolve({ value: undefined as never, done: true })
    this.inputResolvers = []
  }

  /** query() 消费的流式输入：先放缓冲里的，再等新的；stop/结束时关闭。 */
  private inputStream(): AsyncIterable<SdkUserInput> {
    const self = this
    return {
      [Symbol.asyncIterator](): AsyncIterator<SdkUserInput> {
        return {
          next(): Promise<IteratorResult<SdkUserInput>> {
            const buffered = self.inputBuffer.shift()
            if (buffered) return Promise.resolve({ value: buffered, done: false })
            if (self.inputClosed) return Promise.resolve({ value: undefined as never, done: true })
            return new Promise((resolve) => self.inputResolvers.push(resolve))
          }
        }
      }
    }
  }
}
