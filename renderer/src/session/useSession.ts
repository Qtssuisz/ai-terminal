import { useCallback, useEffect, useReducer, useState } from 'react'
import type {
  ControlMessage,
  PermissionOption,
  SessionStartOptions,
  ToolPermissionRequiredEvent
} from '@shared'
import { initialState, sessionReducer, type SessionState } from './state'

/**
 * 把主进程的事件流接到 reducer 上，并把用户操作翻成控制消息发回去。
 * 组件只用这个 hook，不直接碰 window.api。
 */
export interface SessionHandle {
  state: SessionState
  /** 会话是否已开跑；dev-only 触发器据此决定文案。 */
  running: boolean
  /** 当前是否有一轮在跑（发出输入后、`turn.completed` 前）；控制中断按钮与输入框可用态。 */
  turnRunning: boolean
  /** 用户逐轮发出的消息（对话记录用；与 `state.turns` 按序配对）。 */
  userMessages: string[]
  /** 点火：请求主进程建会话。省略即默认真实后端；dev 触发器传 { backend:'mock' } 走脚本。 */
  start: (options?: SessionStartOptions) => void
  /** 发一轮后续输入（多轮，M2-2）。会话未起时用它起真实会话（首轮 prompt）。 */
  sendInput: (text: string) => void
  /** 中断当前轮（会话存活，M2-1/M2-2）。 */
  interrupt: () => void
  /** 应答某一张权限卡片（多张并存，故须指明是哪条请求）。 */
  respondPermission: (request: ToolPermissionRequiredEvent, option: PermissionOption) => void
  /** 应答提问浮层。 */
  answerQuestion: (selection: string[]) => void
}

export function useSession(): SessionHandle {
  const [state, dispatch] = useReducer(sessionReducer, initialState)
  const [running, setRunning] = useState(false)
  const [turnRunning, setTurnRunning] = useState(false)
  const [userMessages, setUserMessages] = useState<string[]>([])
  // 订阅要在 start 之前就位，否则剧本开头的事件会丢在路上。
  // 不加 ref 守卫：StrictMode 下 effect 会 mount→cleanup→mount，
  // 守卫会让第二次 mount 提前返回、既不重订也不留 cleanup，最终一个监听器都不剩、事件全丢。
  // 让 cleanup 各管各的即可 —— L1 订阅、L1 移除、L2 订阅，稳定后只剩 L2，不重复。
  useEffect(() => {
    return window.api.onSessionEvent((event) => {
      dispatch({ kind: 'event', event })
      // 轮跑完/会话结束 → 本轮结束，输入框重新可用。
      if (event.type === 'turn.completed' || event.type === 'session.result') setTurnRunning(false)
    })
  }, [])

  const send = useCallback((message: ControlMessage) => window.api.sendControl(message), [])

  const start = useCallback((options?: SessionStartOptions) => {
    setRunning(true)
    setTurnRunning(true)
    // 新会话：对话记录清零，首轮 prompt（若有）入记录。
    setUserMessages(options?.prompt ? [options.prompt] : [])
    window.api.startSession(options).catch((error: unknown) => {
      console.error('[session] start failed', error)
      setRunning(false)
      setTurnRunning(false)
    })
  }, [])

  const sendInput = useCallback(
    (text: string) => {
      const trimmed = text.trim()
      if (!trimmed) return
      setTurnRunning(true)
      if (!running) {
        // 会话未起：用输入起真实会话（首轮 prompt），对话记录清零起始。
        setRunning(true)
        setUserMessages([trimmed])
        window.api.startSession({ backend: 'claude-code', prompt: trimmed }).catch((error: unknown) => {
          console.error('[session] start failed', error)
          setRunning(false)
          setTurnRunning(false)
        })
        return
      }
      setUserMessages((prev) => [...prev, trimmed])
      window.api.sendControl({ type: 'input.send', text: trimmed })
    },
    [running]
  )

  const interrupt = useCallback(() => {
    // sessionId 由主进程按窗口路由，这里给占位即可。
    send({ type: 'session.interrupt', sessionId: state.meta?.sessionId ?? '' })
  }, [send, state.meta])

  const respondPermission = useCallback(
    (request: ToolPermissionRequiredEvent, option: PermissionOption) => {
      // 先摘卡片再发消息：等后端回声会让卡片多挂几百毫秒，手感像卡住。
      dispatch({ kind: 'permission.resolved', toolUseId: request.toolUseId })
      if (option.decision === 'edit') {
        // 本期不做参数编辑器（归 M3 的 diff/审阅）；原样回传以走通 edit 通路。
        send({
          type: 'permission.respond',
          toolUseId: request.toolUseId,
          optionId: option.id,
          decision: 'edit',
          updatedInput: request.input
        })
        return
      }
      send({
        type: 'permission.respond',
        toolUseId: request.toolUseId,
        optionId: option.id,
        decision: option.decision
      })
    },
    [send]
  )

  const answerQuestion = useCallback(
    (selection: string[]) => {
      const question = state.pendingQuestion
      if (!question) return
      dispatch({ kind: 'question.resolved' })
      send({ type: 'question.answer', questionId: question.questionId, selection })
    },
    [send, state.pendingQuestion]
  )

  return {
    state,
    running,
    turnRunning,
    userMessages,
    start,
    sendInput,
    interrupt,
    respondPermission,
    answerQuestion
  }
}
