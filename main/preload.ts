import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import {
  IPC,
  type ControlMessage,
  type NormalizedEvent,
  type RendererApi,
  type TerminalDataPayload,
  type TerminalExitPayload,
  type TerminalId,
  type TerminalSpawnOptions
} from '@shared'

/**
 * 唯一的主↔渲染桥。渲染进程拿不到 ipcRenderer，只能用这张 API 面。
 * contextIsolation 开着，所以必须经 contextBridge 显式暴露。
 */
const api: RendererApi = {
  ping: () => ipcRenderer.invoke(IPC.ping),

  onSessionEvent: (listener: (event: NormalizedEvent) => void) => {
    const handler = (_e: IpcRendererEvent, event: NormalizedEvent) => listener(event)
    ipcRenderer.on(IPC.sessionEvent, handler)
    return () => ipcRenderer.off(IPC.sessionEvent, handler)
  },

  startSession: (options) => ipcRenderer.invoke(IPC.sessionStart, options),

  sendControl: (message: ControlMessage) => ipcRenderer.send(IPC.sessionControl, message),

  terminal: {
    create: (options: TerminalSpawnOptions): Promise<TerminalId> =>
      ipcRenderer.invoke(IPC.terminalCreate, options),

    write: (id: TerminalId, data: string) => ipcRenderer.send(IPC.terminalInput, id, data),

    resize: (id: TerminalId, cols: number, rows: number) =>
      ipcRenderer.send(IPC.terminalResize, { id, cols, rows }),

    close: (id: TerminalId) => ipcRenderer.send(IPC.terminalClose, id),

    onData: (listener: (payload: TerminalDataPayload) => void) => {
      const handler = (_e: IpcRendererEvent, payload: TerminalDataPayload) => listener(payload)
      ipcRenderer.on(IPC.terminalData, handler)
      return () => ipcRenderer.off(IPC.terminalData, handler)
    },

    onExit: (listener: (payload: TerminalExitPayload) => void) => {
      const handler = (_e: IpcRendererEvent, payload: TerminalExitPayload) => listener(payload)
      ipcRenderer.on(IPC.terminalExit, handler)
      return () => ipcRenderer.off(IPC.terminalExit, handler)
    }
  }
}

contextBridge.exposeInMainWorld('api', api)
