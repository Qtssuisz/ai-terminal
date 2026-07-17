import { ipcMain } from 'electron'
import { IPC, type ControlMessage, type PongPayload } from '@shared'

/**
 * 注册主进程侧的 IPC handler。
 * M0-1 只有 ping/pong 自检；M0-3 的 mock 适配器接进来后，
 * `session:control` 转交适配器，适配器产出的事件经 `session:event` 推回渲染进程。
 */
export function registerIpcHandlers(): void {
  ipcMain.handle(IPC.ping, (): PongPayload => {
    const payload: PongPayload = {
      reply: 'pong',
      at: Date.now(),
      versions: {
        electron: process.versions.electron ?? 'unknown',
        node: process.versions.node,
        chrome: process.versions.chrome ?? 'unknown'
      }
    }
    console.log('[ipc] ping → pong', payload.at)
    return payload
  })

  ipcMain.on(IPC.sessionControl, (_event, message: ControlMessage) => {
    // M0-3 接入 mock 适配器后，这里转交适配器推进剧本。
    console.log('[ipc] control ←', message.type, message)
  })
}
