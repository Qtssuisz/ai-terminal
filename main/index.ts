import { join } from 'node:path'
import { app, BrowserWindow, shell } from 'electron'
import { registerIpcHandlers } from './ipc'
import { registerSessionHandlers, stopSession } from './session'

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
    // 暖色底，避免加载时白闪；正式主题在 M0-4 接入。
    backgroundColor: '#1c1917',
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

  // 窗口关掉就停会话，否则剧本剩下的定时器会把进程吊住。
  // 先取出 id：`closed` 触发时窗口已销毁，届时再读属性会抛。
  const windowId = window.id
  window.once('closed', () => stopSession(windowId))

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
