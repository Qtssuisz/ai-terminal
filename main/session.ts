import { BrowserWindow, ipcMain } from 'electron'
import { IPC, type ControlMessage } from '@shared'
import { MockAdapter, demoScript } from '@adapters/mock'
import type { BackendAdapter } from '@adapters/types'

/**
 * 会话接线：一个窗口一个适配器实例。
 * main 只认 `BackendAdapter` 接口 —— M1 换成 Claude Code 适配器时，只改 `createAdapter()`。
 */
const sessions = new Map<number, BackendAdapter>()

/** M0 固定用 mock（不接真实 CLI、不碰鉴权，PRD §9）。 */
function createAdapter(): BackendAdapter {
  return new MockAdapter({ script: demoScript })
}

export function registerSessionHandlers(): void {
  ipcMain.handle(IPC.sessionStart, (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) return

    // 重开（HMR 重载、StrictMode 双 mount）就换新会话，旧的连带其定时器一起停掉。
    stopSession(window.id)

    const adapter = createAdapter()
    sessions.set(window.id, adapter)

    adapter.onEvent((normalized) => {
      // 窗口可能在剧本跑一半时关掉。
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

/** 停掉某窗口的会话；窗口关闭时必须调，否则剧本的定时器会把进程吊住。 */
export function stopSession(windowId: number): void {
  const existing = sessions.get(windowId)
  if (!existing) return
  existing.stop()
  sessions.delete(windowId)
}
