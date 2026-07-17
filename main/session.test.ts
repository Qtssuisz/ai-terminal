import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NormalizedEvent } from '@shared'

/**
 * 主进程接线的集成测试：跑真剧本，真走 `session:start` / `session:event` / `session:control`
 * 三条通道，证明「控制消息能从 UI 侧回到适配器并改变剧本走向」。
 *
 * electron 被替换成最小替身 —— 这里要验的是接线，不是 Electron 本身。
 */

const ipc = vi.hoisted(() => ({
  handlers: new Map<string, (...args: never[]) => unknown>(),
  listeners: new Map<string, (...args: never[]) => unknown>()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: never[]) => unknown) => ipc.handlers.set(channel, fn),
    on: (channel: string, fn: (...args: never[]) => unknown) => ipc.listeners.set(channel, fn)
  },
  BrowserWindow: {
    // 测试里 sender 直接挂着它所属的窗口替身。
    fromWebContents: (sender: { window: unknown }) => sender.window
  }
}))

const { IPC } = await import('@shared')
const { registerSessionHandlers, stopSession } = await import('./session')

interface FakeWindow {
  id: number
  isDestroyed: () => boolean
  webContents: { send: (channel: string, event: NormalizedEvent) => void }
}

let nextWindowId = 1

function makeWindow(received: NormalizedEvent[]): { window: FakeWindow; sender: unknown } {
  const window: FakeWindow = {
    id: nextWindowId++,
    isDestroyed: () => false,
    webContents: {
      send: (_channel, event) => received.push(event)
    }
  }
  return { window, sender: { window } }
}

/** 等某类事件出现；剧本用真实定时器，所以这里也真等。 */
function waitFor<K extends NormalizedEvent['type']>(
  events: NormalizedEvent[],
  type: K,
  timeoutMs = 8000
): Promise<Extract<NormalizedEvent, { type: K }>> {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs
    const poll = setInterval(() => {
      const found = events.find(
        (event): event is Extract<NormalizedEvent, { type: K }> => event.type === type
      )
      if (found) {
        clearInterval(poll)
        resolve(found)
        return
      }
      if (Date.now() > deadline) {
        clearInterval(poll)
        reject(new Error(`等不到 ${type}；已收到：${events.map((e) => e.type).join(', ')}`))
      }
    }, 10)
  })
}

describe('主进程会话接线', () => {
  beforeEach(() => {
    registerSessionHandlers()
  })

  it('session:start 建会话，事件经 session:event 推到窗口', async () => {
    const received: NormalizedEvent[] = []
    const { window, sender } = makeWindow(received)

    const start = ipc.handlers.get(IPC.sessionStart)
    expect(start).toBeDefined()
    await start?.({ sender } as never, { backend: 'mock' } as never)

    const started = await waitFor(received, 'session.started')
    expect(started.backend).toBe('mock')
    expect(started.mainAgent.isMain).toBe(true)

    stopSession(window.id)
  })

  it('question.answer 经 session:control 回到适配器，决定派几个子 agent', async () => {
    const received: NormalizedEvent[] = []
    const { window, sender } = makeWindow(received)

    await ipc.handlers.get(IPC.sessionStart)?.({ sender } as never, { backend: 'mock' } as never)
    const question = await waitFor(received, 'question.asked')

    // 只选一个 —— 派生数应随之为 1。
    const pick = question.options[1]
    expect(pick).toBeDefined()
    ipc.listeners.get(IPC.sessionControl)?.(
      { sender } as never,
      { type: 'question.answer', questionId: question.questionId, selection: [pick?.label ?? ''] } as never
    )

    await waitFor(received, 'subagent.spawned')
    // 再等一拍，确认没有第二个子 agent 冒出来。
    await new Promise((resolve) => setTimeout(resolve, 600))
    const spawned = received.filter((event) => event.type === 'subagent.spawned')
    expect(spawned).toHaveLength(1)

    stopSession(window.id)
  })

  it('permission.respond 经 session:control 回到适配器，拒绝时走失败分支', async () => {
    const received: NormalizedEvent[] = []
    const { window, sender } = makeWindow(received)

    await ipc.handlers.get(IPC.sessionStart)?.({ sender } as never, { backend: 'mock' } as never)

    const question = await waitFor(received, 'question.asked')
    ipc.listeners.get(IPC.sessionControl)?.(
      { sender } as never,
      {
        type: 'question.answer',
        questionId: question.questionId,
        selection: [question.options[0]?.label ?? '']
      } as never
    )

    const permission = await waitFor(received, 'tool.permission_required')
    expect(permission.origin.name).toBe('async-ws-pr3')

    const deny = permission.options.find((option) => option.decision === 'deny')
    ipc.listeners.get(IPC.sessionControl)?.(
      { sender } as never,
      {
        type: 'permission.respond',
        toolUseId: permission.toolUseId,
        optionId: deny?.id ?? '',
        decision: 'deny'
      } as never
    )

    const finished = await waitFor(received, 'subagent.finished')
    expect(finished.isError).toBe(true)

    stopSession(window.id)
  }, 15_000)

  it('重复 session:start 丢弃旧会话，不会两份剧本同时播', async () => {
    const received: NormalizedEvent[] = []
    const { window, sender } = makeWindow(received)

    await ipc.handlers.get(IPC.sessionStart)?.({ sender } as never, { backend: 'mock' } as never)
    await waitFor(received, 'session.started')
    await ipc.handlers.get(IPC.sessionStart)?.({ sender } as never, { backend: 'mock' } as never)

    // 旧会话被停掉后不该再吐事件；只有新会话在跑。
    await new Promise((resolve) => setTimeout(resolve, 1200))
    const thinking = received.filter((event) => event.type === 'agent.thinking')
    expect(thinking).toHaveLength(1)

    stopSession(window.id)
  })

  it('stopSession 后剧本不再往窗口推事件', async () => {
    const received: NormalizedEvent[] = []
    const { window, sender } = makeWindow(received)

    await ipc.handlers.get(IPC.sessionStart)?.({ sender } as never, { backend: 'mock' } as never)
    await waitFor(received, 'session.started')
    stopSession(window.id)

    const count = received.length
    await new Promise((resolve) => setTimeout(resolve, 800))
    expect(received).toHaveLength(count)
  })
})
