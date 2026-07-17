/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SessionConversation } from './SessionConversation'
import { initialState, type SessionState } from './session/state'
import type { SessionHandle } from './session/useSession'

/**
 * 会话对话面板组件测（M2-2）：多轮渲染 + 输入/中断交互 + 中断vs错误的视觉区分。
 * 用受控的 SessionHandle 直接摆出各状态（轮进行中、中断轮、错误轮），确定性、无 quota。
 */

afterEach(cleanup)

function handle(
  over: Omit<Partial<SessionHandle>, 'state'> & { state?: Partial<SessionState> } = {}
): SessionHandle {
  return {
    state: { ...initialState, ...over.state },
    running: over.running ?? false,
    turnRunning: over.turnRunning ?? false,
    userMessages: over.userMessages ?? [],
    start: over.start ?? vi.fn(),
    sendInput: over.sendInput ?? vi.fn(),
    interrupt: over.interrupt ?? vi.fn(),
    respondPermission: over.respondPermission ?? vi.fn(),
    answerQuestion: over.answerQuestion ?? vi.fn()
  }
}

describe('SessionConversation', () => {
  it('空态提示；输入 Enter 发送调用 sendInput', () => {
    const sendInput = vi.fn()
    render(<SessionConversation session={handle({ sendInput })} />)
    expect(screen.getByText(/输入一条消息/)).toBeTruthy()

    const box = screen.getByPlaceholderText(/发消息给 Claude/) as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: '你好' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(sendInput).toHaveBeenCalledWith('你好')
  })

  it('多轮：用户消息与 agent 轮按序配对渲染', () => {
    render(
      <SessionConversation
        session={handle({
          running: true,
          userMessages: ['问1', '问2'],
          state: {
            turns: [
              { text: '答1', isError: false, interrupted: false },
              { text: '答2', isError: false, interrupted: false }
            ]
          }
        })}
      />
    )
    expect(screen.getByText('问1')).toBeTruthy()
    expect(screen.getByText('答1')).toBeTruthy()
    expect(screen.getByText('问2')).toBeTruthy()
    expect(screen.getByText('答2')).toBeTruthy()
  })

  it('中断轮标「已中断」、data-state=interrupted（不当错误）；真错误 data-state=error', () => {
    const { container } = render(
      <SessionConversation
        session={handle({
          running: true,
          userMessages: ['中断的', '出错的'],
          state: {
            turns: [
              { text: '', isError: true, interrupted: true },
              { text: '炸了', isError: true, interrupted: false }
            ]
          }
        })}
      />
    )
    expect(screen.getByText('已中断')).toBeTruthy()
    const interrupted = container.querySelector('.conv-agent[data-state="interrupted"]')
    const errored = container.querySelector('.conv-agent[data-state="error"]')
    expect(interrupted).toBeTruthy()
    expect(errored).toBeTruthy()
    // 关键：中断轮不是 error 态
    expect(interrupted?.getAttribute('data-state')).not.toBe('error')
  })

  it('轮进行中：显示中断按钮，点击调用 interrupt；输入框占位变「进行中」', () => {
    const interrupt = vi.fn()
    render(
      <SessionConversation
        session={handle({ running: true, turnRunning: true, userMessages: ['问'], interrupt })}
      />
    )
    const btn = screen.getByRole('button', { name: /中断/ })
    fireEvent.click(btn)
    expect(interrupt).toHaveBeenCalled()
    expect(screen.getByPlaceholderText(/本轮进行中/)).toBeTruthy()
  })

  it('轮进行中时 Enter 不发送（防打断当前轮）', () => {
    const sendInput = vi.fn()
    render(
      <SessionConversation
        session={handle({ running: true, turnRunning: true, userMessages: ['问'], sendInput })}
      />
    )
    const box = screen.getByPlaceholderText(/本轮进行中/) as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: '追问' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(sendInput).not.toHaveBeenCalled()
  })
})
