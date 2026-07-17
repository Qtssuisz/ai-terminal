import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  NormalizedEvent,
  PermissionOption,
  QuestionAskedEvent,
  ToolPermissionRequiredEvent
} from '@shared'

/**
 * M0-3 的临时验证界面：原样列出归一化事件，并对提问/权限给出最朴素的应答控件。
 * 它只为证明「UI 订阅后能走完剧本、控制消息能改变走向」而存在。
 * M0-5 会用 teams 泳道 + 权限浮层 + 提问浮层替掉整个文件 —— 故这里刻意不做视觉。
 */

/** 一行事件摘要；穷尽 union，新增事件类型时编译期报错。 */
function summarize(event: NormalizedEvent): string {
  switch (event.type) {
    case 'session.started':
      return `${event.backend} · ${event.model} · ${event.cwd} · main=${event.mainAgent.name}`
    case 'agent.text':
      return `${event.agentId}: ${event.text}`
    case 'agent.thinking':
      return `${event.agentId} (thinking): ${event.text}`
    case 'agent.message':
      return `${event.fromAgentId} → ${event.toAgentId}: ${event.text}`
    case 'tool.requested':
      return `${event.agentId} 调 ${event.name} (${event.toolUseId})`
    case 'tool.permission_required':
      return `${event.title} · from the ${event.origin.name} agent · ${event.command ?? event.toolName}`
    case 'tool.result':
      return `${event.toolUseId} → ${event.isError ? '失败' : '成功'}: ${event.result}`
    case 'subagent.spawned':
      return `派生 ${event.subagentType}${event.background ? '（后台）' : ''} ← ${event.parentToolUseId ?? 'main'}`
    case 'subagent.status': {
      const progress = event.progress
      const detail = progress ? ` · ${progress.pct ?? '—'}% ${progress.label ?? ''}` : ''
      return `${event.agentId} → ${event.status}${detail}`
    }
    case 'subagent.finished':
      return `${event.agentId} 结束${event.isError ? '（失败）' : ''}: ${event.summary}`
    case 'question.asked':
      return `提问 ${event.agentId}: ${event.question}`
    case 'diff.proposed':
      return `diff ${event.path}`
    case 'context.updated':
      return `context ${event.usedTokens}/${event.maxTokens} (${event.pct}%)`
    case 'session.result':
      return `会话结束${event.isError ? '（失败）' : ''}: ${event.result}`
    default: {
      const exhaustive: never = event
      return exhaustive
    }
  }
}

function PermissionCard({
  event,
  onRespond
}: {
  event: ToolPermissionRequiredEvent
  onRespond: (option: PermissionOption) => void
}): JSX.Element {
  return (
    <div className="card" data-kind="permission">
      {/* 照 PRD §8.2 真实例的四段：标题+归属 / 命令 / 描述 / 触发原因 */}
      <div className="card-title">
        {event.title} · <span className="from">from the {event.origin.name} agent</span>
      </div>
      {event.command && <pre className="cmd">{event.command}</pre>}
      {event.description && <div className="desc">{event.description}</div>}
      {event.reason && <div className="reason">{event.reason}</div>}
      <div className="options">
        {event.options.map((option) => (
          <button key={option.id} onClick={() => onRespond(option)} title={option.hint}>
            {option.label}
          </button>
        ))}
      </div>
    </div>
  )
}

function QuestionCard({
  event,
  onAnswer
}: {
  event: QuestionAskedEvent
  onAnswer: (selection: string[]) => void
}): JSX.Element {
  const [picked, setPicked] = useState<string[]>([])

  const toggle = (label: string): void => {
    setPicked((prev) => {
      if (prev.includes(label)) return prev.filter((item) => item !== label)
      // 单选题选新的就顶掉旧的。
      return event.multiSelect ? [...prev, label] : [label]
    })
  }

  return (
    <div className="card" data-kind="question">
      <div className="card-title">
        {event.header ?? '提问'} · <span className="from">{event.agentId}</span>
      </div>
      <div className="desc">{event.question}</div>
      <div className="options-column">
        {event.options.map((option) => (
          <label key={option.label} className="option-row">
            <input
              type={event.multiSelect ? 'checkbox' : 'radio'}
              checked={picked.includes(option.label)}
              onChange={() => toggle(option.label)}
            />
            <span>
              {option.label}
              {option.description && <em> — {option.description}</em>}
            </span>
          </label>
        ))}
      </div>
      <div className="options">
        <button onClick={() => onAnswer(picked)}>提交（{picked.length} 项）</button>
      </div>
    </div>
  )
}

export function DevEventConsole(): JSX.Element {
  const [events, setEvents] = useState<NormalizedEvent[]>([])
  const [runId, setRunId] = useState(0)
  const logRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // 必须先订阅再开跑，否则剧本开头的事件会丢在路上。
    const unsubscribe = window.api.onSessionEvent((event) => {
      setEvents((prev) =>
        // 日志以「新会话开始」为界清空，而不是在 effect 里清 ——
        // start 是异步的，上一个会话的开场事件可能晚于 effect 到达（StrictMode 双 mount 即如此）。
        event.type === 'session.started' ? [event] : [...prev, event]
      )
    })
    window.api.startSession().catch((error: unknown) => {
      console.error('[session] start failed', error)
    })
    return unsubscribe
  }, [runId])

  // 新事件进来就滚到底。
  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight })
  }, [events])

  /** 最后一条未应答的权限请求；应答后 `tool.result` 到达即视为已消费。 */
  const pendingPermission = useMemo(() => {
    const request = findLast(events, isPermissionEvent)
    if (!request) return undefined
    const answered = events.some(
      (event) => event.type === 'tool.result' && event.toolUseId === request.toolUseId
    )
    return answered ? undefined : request
  }, [events])

  const pendingQuestion = useMemo(() => {
    const asked = findLast(events, isQuestionEvent)
    if (!asked) return undefined
    // 提问被应答后主 agent 会继续说话；用「问后是否又有主 agent 文本」判定已消费。
    const askedIndex = events.lastIndexOf(asked)
    const answered = events
      .slice(askedIndex + 1)
      .some((event) => event.type === 'agent.text' || event.type === 'tool.requested')
    return answered ? undefined : asked
  }, [events])

  const respond = useCallback((request: ToolPermissionRequiredEvent, option: PermissionOption) => {
    if (option.decision === 'edit') {
      // 本期不做参数编辑器；`edit` 必带 updatedInput，这里原样回传证明通路。
      window.api.sendControl({
        type: 'permission.respond',
        toolUseId: request.toolUseId,
        optionId: option.id,
        decision: 'edit',
        updatedInput: request.input
      })
      return
    }
    window.api.sendControl({
      type: 'permission.respond',
      toolUseId: request.toolUseId,
      optionId: option.id,
      decision: option.decision
    })
  }, [])

  return (
    <div className="console">
      <div className="console-head">
        <span>mock 剧本 · {events.length} 事件</span>
        <button onClick={() => setRunId((id) => id + 1)}>重跑剧本</button>
      </div>

      <div className="log" ref={logRef}>
        {events.map((event, index) => (
          <div className="log-row" key={`${event.at}-${index}`}>
            <span className="log-type">{event.type}</span>
            <span className="log-text">{summarize(event)}</span>
          </div>
        ))}
      </div>

      <div className="prompts">
        {pendingQuestion && (
          <QuestionCard
            event={pendingQuestion}
            onAnswer={(selection) =>
              window.api.sendControl({
                type: 'question.answer',
                questionId: pendingQuestion.questionId,
                selection
              })
            }
          />
        )}
        {pendingPermission && (
          <PermissionCard
            event={pendingPermission}
            onRespond={(option) => respond(pendingPermission, option)}
          />
        )}
      </div>
    </div>
  )
}

function isPermissionEvent(event: NormalizedEvent): event is ToolPermissionRequiredEvent {
  return event.type === 'tool.permission_required'
}

function isQuestionEvent(event: NormalizedEvent): event is QuestionAskedEvent {
  return event.type === 'question.asked'
}

/** Array.prototype.findLast 在当前 lib target 下不可用，手写一个。 */
function findLast<T, S extends T>(items: readonly T[], predicate: (item: T) => item is S): S | undefined {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]
    if (item !== undefined && predicate(item)) return item
  }
  return undefined
}
