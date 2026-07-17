import { useEffect, useRef, useState } from 'react'
import type { SessionHandle } from './session/useSession'

/**
 * 会话对话视图（M2-2）：多轮对话的记录 + 输入框 + 中断按钮。
 * 长驻流式地基（M2-0/M2-1）接到 UI —— 用户逐轮发问、看历史、随时中断。
 *
 * 视觉区分（M2-0 Q4 / M2-1 契约）：`interrupted` 的轮标「已中断」（中性），
 * `isError` 且非中断才是真错误（红）。绝不把中断当失败标红。
 */
export function SessionConversation({ session }: { session: SessionHandle }): JSX.Element {
  const { state, turnRunning, userMessages } = session
  const [draft, setDraft] = useState('')
  const logRef = useRef<HTMLDivElement>(null)

  // 新内容滚到底。scrollTo 可选链：jsdom 等环境未实现该方法。
  useEffect(() => {
    logRef.current?.scrollTo?.({ top: logRef.current.scrollHeight })
  }, [state.turns.length, turnRunning, userMessages.length])

  const submit = (): void => {
    const text = draft.trim()
    if (!text || turnRunning) return
    session.sendInput(text)
    setDraft('')
  }

  // 主 agent 当前轮的流式文本（未完成轮）——lane 的 lastText。
  const mainLane = state.lanes['agent-main']
  const streamingText = turnRunning && state.turns.length < userMessages.length ? mainLane?.lastText : undefined

  return (
    <div className="conv">
      <div className="conv-log" ref={logRef}>
        {userMessages.length === 0 && !state.result && (
          <div className="conv-empty">输入一条消息，开一个 Claude Code 会话。</div>
        )}
        {userMessages.map((msg, i) => {
          const turn = state.turns[i]
          return (
            <div className="conv-exchange" key={i}>
              <div className="conv-user">{msg}</div>
              {turn ? (
                <div
                  className="conv-agent"
                  data-state={turn.interrupted ? 'interrupted' : turn.isError ? 'error' : 'done'}
                >
                  {turn.interrupted ? (
                    <span className="conv-tag">已中断</span>
                  ) : turn.isError ? (
                    <span className="conv-tag" data-error>
                      出错
                    </span>
                  ) : null}
                  {turn.text || (turn.interrupted ? '（本轮被中断）' : '')}
                </div>
              ) : (
                // 未完成轮：流式文本 + 跑动指示
                <div className="conv-agent" data-state="running">
                  {streamingText && i === userMessages.length - 1 ? streamingText : null}
                  <span className="conv-running">…</span>
                </div>
              )}
            </div>
          )
        })}
      </div>

      <div className="conv-input-row">
        <textarea
          className="conv-input"
          placeholder={turnRunning ? '本轮进行中…' : '发消息给 Claude（Enter 发送，Shift+Enter 换行）'}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submit()
            }
          }}
          rows={1}
        />
        {turnRunning ? (
          <button className="conv-interrupt" onClick={session.interrupt} title="中断当前轮（会话存活）">
            ■ 中断
          </button>
        ) : (
          <button className="conv-send" onClick={submit} disabled={!draft.trim()}>
            发送
          </button>
        )}
      </div>
    </div>
  )
}
