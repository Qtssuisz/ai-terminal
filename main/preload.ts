import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type ControlMessage, type NormalizedEvent, type RendererApi } from '@shared'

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

  startSession: () => ipcRenderer.invoke(IPC.sessionStart),

  sendControl: (message: ControlMessage) => ipcRenderer.send(IPC.sessionControl, message)
}

contextBridge.exposeInMainWorld('api', api)
