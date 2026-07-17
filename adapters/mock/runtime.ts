import type {
  ControlMessage,
  NormalizedEvent,
  PermissionRespondMessage,
  QuestionAnswerMessage,
  QuestionId,
  ToolUseId
} from '@shared'
import type { BackendAdapter, EventDraft } from '../types'

/** 剧本被 `stop()` 打断时抛出的哨兵；由 MockAdapter 内部消化，不外泄给调用方。 */
export class ScriptAborted extends Error {
  constructor() {
    super('mock script aborted')
    this.name = 'ScriptAborted'
  }
}

/** 权限请求草稿：剧本给内容，`type`/`at` 由 runtime 补齐。 */
export type PermissionDraft = Omit<
  EventDraft<Extract<NormalizedEvent, { type: 'tool.permission_required' }>>,
  'type'
>

/** 提问草稿：同上。 */
export type QuestionDraft = Omit<
  EventDraft<Extract<NormalizedEvent, { type: 'question.asked' }>>,
  'type'
>

/**
 * 剧本能用的能力面。
 * 剧本写成 async 函数而非数据表 —— 本期要求「控制消息能改变后续事件走向」，
 * 用 `await` + `if` 表达分支，比自制跳转表可读且类型安全。
 */
export interface ScriptContext {
  /** 发一条归一化事件（时间戳由 runtime 盖）。 */
  emit(event: EventDraft): void
  /** 等一段时间；被 `stop()` 打断时抛 ScriptAborted。 */
  wait(ms: number): Promise<void>
  /** 发权限请求并等用户应答；被打断时抛 ScriptAborted。 */
  requestPermission(draft: PermissionDraft): Promise<PermissionRespondMessage>
  /** 发提问并等用户应答；被打断时抛 ScriptAborted。 */
  askQuestion(draft: QuestionDraft): Promise<QuestionAnswerMessage>
}

/** 一份剧本。 */
export type MockScript = (ctx: ScriptContext) => Promise<void>

export interface MockAdapterOptions {
  /** 要播放的剧本。 */
  script: MockScript
  /**
   * 时钟注入 —— 测试传即时 sleep 与固定 now，跑得快且确定。
   * 缺省用真实定时器与 `Date.now()`。
   */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  now?: () => number
  /** 剧本抛非 ScriptAborted 异常时的去处；缺省丢给 console.error。 */
  onScriptError?: (error: unknown) => void
}

/** 真实定时器版 sleep；`stop()` 时立刻拒绝，不留悬挂的 timer。 */
function realSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new ScriptAborted())
      return
    }
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new ScriptAborted())
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * mock 适配器：按剧本播放归一化事件驱动 UI，不接真实 CLI、不碰鉴权（PRD §9 M0）。
 * 它与 M1 的 Claude Code 适配器实现同一个 `BackendAdapter`，故 UI 与 main 的接线对两者一致。
 */
export class MockAdapter implements BackendAdapter {
  readonly backend = 'mock' as const

  private readonly listeners = new Set<(event: NormalizedEvent) => void>()
  private readonly pendingPermissions = new Map<ToolUseId, (m: PermissionRespondMessage) => void>()
  private readonly pendingQuestions = new Map<QuestionId, (m: QuestionAnswerMessage) => void>()
  private readonly controller = new AbortController()
  private readonly options: MockAdapterOptions
  private started = false

  constructor(options: MockAdapterOptions) {
    this.options = options
  }

  onEvent(listener: (event: NormalizedEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  start(): void {
    if (this.started || this.controller.signal.aborted) return
    this.started = true
    void this.run()
  }

  send(message: ControlMessage): void {
    switch (message.type) {
      case 'permission.respond': {
        // 剧本没在等这条（重复点击、或已被 stop 清空）时静默丢弃，不炸剧本。
        const resolve = this.pendingPermissions.get(message.toolUseId)
        if (!resolve) return
        this.pendingPermissions.delete(message.toolUseId)
        resolve(message)
        return
      }
      case 'question.answer': {
        const resolve = this.pendingQuestions.get(message.questionId)
        if (!resolve) return
        this.pendingQuestions.delete(message.questionId)
        resolve(message)
        return
      }
      case 'session.interrupt':
        this.stop()
        return
      case 'input.send':
      case 'permission.setMode':
        // mock 不建模自由输入与权限模式：本期剧本的分支只由权限/提问应答驱动。
        // 真实行为在 M1 的 Claude Code 适配器里落。
        return
      default: {
        // 新增控制消息类型时，这里编译期报错，逼适配器补上处理。
        const exhaustive: never = message
        return exhaustive
      }
    }
  }

  stop(): void {
    if (this.controller.signal.aborted) return
    this.controller.abort()
    // 悬着的 gate 永远不会再被应答，清掉以免持有闭包。
    this.pendingPermissions.clear()
    this.pendingQuestions.clear()
    this.listeners.clear()
  }

  private async run(): Promise<void> {
    try {
      await this.options.script(this.context())
    } catch (error) {
      if (error instanceof ScriptAborted) return
      const handle = this.options.onScriptError ?? ((e: unknown) => console.error('[mock] script failed', e))
      handle(error)
    }
  }

  private context(): ScriptContext {
    const signal = this.controller.signal
    const sleep = this.options.sleep ?? realSleep
    const now = this.options.now ?? Date.now

    const emit = (draft: EventDraft): void => {
      if (signal.aborted) return
      // 断言必要：展开 union 草稿再补 `at`，TS 无法自证结果仍属该 union 的某一支。
      const event = { ...draft, at: now() } as NormalizedEvent
      for (const listener of this.listeners) listener(event)
    }

    /** 发一条事件并等某个 key 被应答；被 stop() 打断时抛 ScriptAborted。 */
    const gate = <K, M>(key: K, pending: Map<K, (m: M) => void>, draft: EventDraft): Promise<M> =>
      new Promise<M>((resolve, reject) => {
        if (signal.aborted) {
          reject(new ScriptAborted())
          return
        }
        const onAbort = (): void => {
          pending.delete(key)
          reject(new ScriptAborted())
        }
        pending.set(key, (message: M) => {
          signal.removeEventListener('abort', onAbort)
          resolve(message)
        })
        signal.addEventListener('abort', onAbort, { once: true })
        emit(draft)
      })

    return {
      emit,
      wait: (ms: number) => sleep(ms, signal),
      requestPermission: (draft: PermissionDraft) =>
        gate(draft.toolUseId, this.pendingPermissions, {
          type: 'tool.permission_required',
          ...draft
        }),
      askQuestion: (draft: QuestionDraft) =>
        gate(draft.questionId, this.pendingQuestions, { type: 'question.asked', ...draft })
    }
  }
}
