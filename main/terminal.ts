import { homedir } from 'node:os'
import { BrowserWindow, ipcMain } from 'electron'
import * as pty from 'node-pty'
import {
  IPC,
  type TerminalExitPayload,
  type TerminalId,
  type TerminalResizePayload,
  type TerminalSpawnOptions
} from '@shared'

/**
 * PTY 管理（PRD §6 第 1 层）。
 * PTY 只能活在主进程：node-pty 是原生模块，且要 fork 子进程。
 * 渲染进程只拿得到不透明的 TerminalId，碰不到进程句柄。
 */

interface Terminal {
  id: TerminalId
  process: pty.IPty
  /** 归属窗口；窗口没了就把 PTY 一起杀掉，不留孤儿进程。 */
  windowId: number
}

const terminals = new Map<TerminalId, Terminal>()
let nextTerminalId = 1

/** 用登录 shell：用户的 .zshrc / PATH 才会生效，否则跑起来的环境和他们平时的终端不一样。 */
function resolveShell(): { file: string; args: string[] } {
  const shell = process.env['SHELL'] ?? '/bin/zsh'
  // `-l` 走 login shell。macOS 的 Terminal.app 也是这么起的。
  return { file: shell, args: ['-l'] }
}

/**
 * 传给 PTY 的环境。
 * 必须剔掉 Electron 注入的几个变量：子进程继承了它们会以为自己跑在 Electron 里，
 * 尤其 ELECTRON_RUN_AS_NODE 会让用户在终端里敲的 electron/node 工具行为异常。
 */
function resolveEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue
    if (key === 'ELECTRON_RUN_AS_NODE') continue
    if (key.startsWith('ELECTRON_')) continue
    env[key] = value
  }
  // 让 ncurses 类程序知道我们支持 256 色 —— xterm.js 认这个。
  env['TERM'] = 'xterm-256color'
  env['COLORTERM'] = 'truecolor'
  return env
}

export function registerTerminalHandlers(): void {
  ipcMain.handle(IPC.terminalCreate, (event, options: TerminalSpawnOptions): TerminalId => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) throw new Error('terminal:create 来自一个已经没有窗口的 sender')

    const { file, args } = resolveShell()
    const id = `term-${nextTerminalId++}`

    const child = pty.spawn(file, args, {
      name: 'xterm-256color',
      // 尺寸由 xterm 量好再传进来；给个下限防止 0 列导致 PTY 行为异常。
      cols: Math.max(options.cols, 1),
      rows: Math.max(options.rows, 1),
      cwd: options.cwd ?? homedir(),
      env: resolveEnv()
    })

    const terminal: Terminal = { id, process: child, windowId: window.id }
    terminals.set(id, terminal)

    child.onData((data) => {
      if (window.isDestroyed()) return
      window.webContents.send(IPC.terminalData, { id, data })
    })

    child.onExit(({ exitCode, signal }) => {
      terminals.delete(id)
      if (window.isDestroyed()) return
      const payload: TerminalExitPayload = { id, exitCode, signal }
      window.webContents.send(IPC.terminalExit, payload)
    })

    return id
  })

  ipcMain.on(IPC.terminalInput, (event, id: TerminalId, data: string) => {
    const terminal = ownedTerminal(event.sender, id)
    terminal?.process.write(data)
  })

  ipcMain.on(IPC.terminalResize, (event, payload: TerminalResizePayload) => {
    const terminal = ownedTerminal(event.sender, payload.id)
    if (!terminal) return
    // resize 到 0 会让 PTY 里的程序算出负数宽度而画崩。
    terminal.process.resize(Math.max(payload.cols, 1), Math.max(payload.rows, 1))
  })

  ipcMain.on(IPC.terminalClose, (event, id: TerminalId) => {
    const terminal = ownedTerminal(event.sender, id)
    if (!terminal) return
    terminals.delete(id)
    terminal.process.kill()
  })
}

/**
 * 取该 sender 名下的终端。
 * 校验归属：渲染进程送来的 id 是不可信输入，不能让一个窗口操作另一个窗口的 PTY。
 */
function ownedTerminal(sender: Electron.WebContents, id: TerminalId): Terminal | undefined {
  const window = BrowserWindow.fromWebContents(sender)
  if (!window) return undefined
  const terminal = terminals.get(id)
  if (!terminal || terminal.windowId !== window.id) return undefined
  return terminal
}

/** 杀掉某窗口名下的全部 PTY；窗口关闭时必须调，否则 shell 进程会变孤儿。 */
export function killTerminalsForWindow(windowId: number): void {
  for (const terminal of [...terminals.values()]) {
    if (terminal.windowId !== windowId) continue
    terminals.delete(terminal.id)
    terminal.process.kill()
  }
}

/** 杀掉全部 PTY；应用退出前调。 */
export function killAllTerminals(): void {
  for (const terminal of [...terminals.values()]) {
    terminal.process.kill()
  }
  terminals.clear()
}
