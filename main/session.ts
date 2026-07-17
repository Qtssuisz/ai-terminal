import { homedir } from 'node:os'
import { BrowserWindow, ipcMain } from 'electron'
import { IPC, type ControlMessage, type SessionStartOptions } from '@shared'
import { MockAdapter, demoScript } from '@adapters/mock'
import { ClaudeCodeAdapter } from '@adapters/claude-code'
import type { BackendAdapter } from '@adapters/types'

/**
 * 会话接线：一个窗口一个适配器实例。
 * main 只认 `BackendAdapter` 接口 —— mock 与真实 Claude Code 适配器同接口，切换只在工厂里。
 */
const sessions = new Map<number, BackendAdapter>()

/**
 * 适配器工厂：默认真实 Claude Code；`backend: 'mock'` 走脚本 mock（dev/测试不烧 quota，PRD §9）。
 * 真实后端非 bare、订阅登录（M1-1）；prompt 由渲染进程给。
 */
function createAdapter(options: SessionStartOptions | undefined): BackendAdapter {
  if (options?.backend === 'mock') {
    return new MockAdapter({ script: demoScript })
  }
  return new ClaudeCodeAdapter({
    prompt: options?.prompt ?? '你好，请简短自我介绍一句。',
    cwd: options?.cwd ?? homedir()
  })
}

export function registerSessionHandlers(): void {
  ipcMain.handle(IPC.sessionStart, (event, options: SessionStartOptions | undefined) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) return

    // 重开（HMR 重载、StrictMode 双 mount、用户重跑）就换新会话，旧的连带其进程一起停掉。
    stopSession(window.id)

    const adapter = createAdapter(options)
    sessions.set(window.id, adapter)

    adapter.onEvent((normalized) => {
      // 窗口可能在会话跑一半时关掉。
      if (window.isDestroyed()) return
      window.webContents.send(IPC.sessionEvent, normalized)
    })

    adapter.start()
  })

  ipcMain.on(IPC.sessionControl, (event, message: ControlMessage) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) return
    sessions.get(window.id)?.send(message)
  })
}

/** 停掉某窗口的会话；窗口关闭 / 退出时必须调，否则 mock 的定时器或真实的 claude 子进程会残留。 */
export function stopSession(windowId: number): void {
  const existing = sessions.get(windowId)
  if (!existing) return
  existing.stop()
  sessions.delete(windowId)
}

/** 停掉全部会话；应用退出前调，兜底真实子进程不成僵尸。 */
export function stopAllSessions(): void {
  for (const adapter of sessions.values()) adapter.stop()
  sessions.clear()
}
