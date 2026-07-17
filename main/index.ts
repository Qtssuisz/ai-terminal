import { join } from 'node:path'
import { app, BrowserWindow, shell } from 'electron'
import { UI_THEME } from '@shared'
import { registerIpcHandlers } from './ipc'
import { registerSessionHandlers, stopAllSessions, stopSession } from './session'
import { killAllTerminals, killTerminalsForWindow, registerTerminalHandlers } from './terminal'

/** dev 下由 electron-vite 注入；生产为 undefined，走本地文件。 */
const rendererUrl = process.env['ELECTRON_RENDERER_URL']

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 720,
    minHeight: 480,
    show: false,
    // macOS 优先（PRD §4）：交通灯内嵌，标题栏留给后续的 tab 条。
    titleBarStyle: 'hiddenInset',
    // 与终端同底色，避免加载时白闪。
    backgroundColor: UI_THEME.background,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // node-pty（M0-4）要在 preload 里 require 原生模块，沙箱得关。
      sandbox: false
    }
  })

  // 首帧就绪再显示，避免空白窗口一闪。
  window.once('ready-to-show', () => window.show())

  // 窗口关掉就把它名下的资源都收掉：会话的定时器会吊住进程，PTY 会留下孤儿 shell。
  // 先取出 id：`closed` 触发时窗口已销毁，届时再读属性会抛。
  const windowId = window.id
  window.once('closed', () => {
    stopSession(windowId)
    killTerminalsForWindow(windowId)
  })

  // 外链走系统浏览器，不在应用内开新窗。
  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (rendererUrl) {
    void window.loadURL(rendererUrl)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return window
}

void app.whenReady().then(() => {
  registerIpcHandlers()
  registerSessionHandlers()
  registerTerminalHandlers()
  createWindow()

  // macOS：点 dock 图标且无窗口时重开一个。
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  // macOS 惯例是留在 dock；本项目首版仅 macOS，但保留跨平台的正确行为。
  if (process.platform !== 'darwin') app.quit()
})

// 退出前兜底：走到这里说明窗口的 `closed` 可能没轮上（如直接 Cmd+Q）。
// 会话也一并停，避免真实 claude 子进程成僵尸。
app.on('before-quit', () => {
  stopAllSessions()
  killAllTerminals()
})
