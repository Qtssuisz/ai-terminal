import { ipcMain } from 'electron'
import { IPC, type PongPayload } from '@shared'

/**
 * 连通性自检。会话相关的 handler 在 `main/session.ts`。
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
}
