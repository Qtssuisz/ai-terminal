import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * PTY 接线的单元测试。
 *
 * node-pty 与 electron 都换成替身：真实 PTY 的往返由 `npm run test:pty` 在
 * Electron ABI 下验（scripts/pty-smoke.cjs），这里只验接线、归属校验与清理 ——
 * 而且 node-pty 是按 Electron ABI 编的，vitest 跑在普通 node 上根本加载不了它。
 */

interface FakePty {
  written: string[]
  resized: Array<{ cols: number; rows: number }>
  killed: boolean
  spawnArgs: { file: string; cols: number; rows: number; env: Record<string, string>; cwd: string }
  emitData: (data: string) => void
  emitExit: (exitCode: number) => void
}

const harness = vi.hoisted(() => ({
  handlers: new Map<string, (...args: never[]) => unknown>(),
  listeners: new Map<string, (...args: never[]) => unknown>(),
  spawned: [] as unknown[]
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: never[]) => unknown) => harness.handlers.set(channel, fn),
    on: (channel: string, fn: (...args: never[]) => unknown) => harness.listeners.set(channel, fn)
  },
  BrowserWindow: {
    fromWebContents: (sender: { window: unknown }) => sender.window
  }
}))

vi.mock('node-pty', () => ({
  spawn: (file: string, _args: string[], options: { cols: number; rows: number; env: Record<string, string>; cwd: string }) => {
    let onData: (data: string) => void = () => {}
    let onExit: (event: { exitCode: number; signal?: number }) => void = () => {}
    const fake: FakePty = {
      written: [],
      resized: [],
      killed: false,
      spawnArgs: { file, cols: options.cols, rows: options.rows, env: options.env, cwd: options.cwd },
      emitData: (data) => onData(data),
      emitExit: (exitCode) => onExit({ exitCode })
    }
    harness.spawned.push(fake)
    return {
      onData: (fn: (data: string) => void) => {
        onData = fn
      },
      onExit: (fn: (event: { exitCode: number; signal?: number }) => void) => {
        onExit = fn
      },
      write: (data: string) => fake.written.push(data),
      resize: (cols: number, rows: number) => fake.resized.push({ cols, rows }),
      kill: () => {
        fake.killed = true
      }
    }
  }
}))

const { IPC } = await import('@shared')
const { registerTerminalHandlers, killTerminalsForWindow, killAllTerminals } = await import('./terminal')

interface Sent {
  channel: string
  payload: unknown
}

let nextWindowId = 1

function makeWindow(sent: Sent[]) {
  const window = {
    id: nextWindowId++,
    isDestroyed: () => false,
    webContents: { send: (channel: string, payload: unknown) => sent.push({ channel, payload }) }
  }
  return { window, sender: { window } }
}

const create = (sender: unknown, cols = 80, rows = 24): string =>
  harness.handlers.get(IPC.terminalCreate)?.({ sender } as never, { cols, rows } as never) as string

const lastPty = (): FakePty => harness.spawned[harness.spawned.length - 1] as FakePty

describe('PTY 接线', () => {
  beforeEach(() => {
    harness.spawned.length = 0
    registerTerminalHandlers()
  })

  it('create 起一个登录 shell，并把 PTY 输出推给窗口', () => {
    const sent: Sent[] = []
    const { window, sender } = makeWindow(sent)

    const id = create(sender)
    expect(id).toMatch(/^term-\d+$/)
    expect(lastPty().spawnArgs.file).toBe(process.env['SHELL'] ?? '/bin/zsh')

    lastPty().emitData('hello')
    expect(sent).toEqual([{ channel: IPC.terminalData, payload: { id, data: 'hello' } }])

    killTerminalsForWindow(window.id)
  })

  it('剔掉 ELECTRON_* 环境变量，避免子进程以为自己跑在 Electron 里', () => {
    const sent: Sent[] = []
    const { window, sender } = makeWindow(sent)

    create(sender)
    const env = lastPty().spawnArgs.env
    expect(env['ELECTRON_RUN_AS_NODE']).toBeUndefined()
    expect(Object.keys(env).some((key) => key.startsWith('ELECTRON_'))).toBe(false)
    expect(env['TERM']).toBe('xterm-256color')

    killTerminalsForWindow(window.id)
  })

  it('尺寸下限钳到 1：0 列会让 PTY 里的程序算出负宽度而画崩', () => {
    const sent: Sent[] = []
    const { window, sender } = makeWindow(sent)

    create(sender, 0, 0)
    expect(lastPty().spawnArgs.cols).toBe(1)
    expect(lastPty().spawnArgs.rows).toBe(1)

    killTerminalsForWindow(window.id)
  })

  it('input 写进对应 PTY，resize 同样钳到 1', () => {
    const sent: Sent[] = []
    const { window, sender } = makeWindow(sent)
    const id = create(sender)
    const child = lastPty()

    harness.listeners.get(IPC.terminalInput)?.({ sender } as never, id as never, 'ls\r' as never)
    expect(child.written).toEqual(['ls\r'])

    harness.listeners.get(IPC.terminalResize)?.({ sender } as never, { id, cols: 0, rows: 40 } as never)
    expect(child.resized).toEqual([{ cols: 1, rows: 40 }])

    killTerminalsForWindow(window.id)
  })

  it('一个窗口碰不到另一个窗口的 PTY —— id 是渲染进程送来的不可信输入', () => {
    const sentA: Sent[] = []
    const sentB: Sent[] = []
    const a = makeWindow(sentA)
    const b = makeWindow(sentB)

    const idA = create(a.sender)
    const ptyA = lastPty()
    create(b.sender)

    // B 拿着 A 的 id 来写 / 改尺寸 / 关闭，全都不该生效。
    harness.listeners.get(IPC.terminalInput)?.({ sender: b.sender } as never, idA as never, 'rm -rf /\r' as never)
    harness.listeners.get(IPC.terminalResize)?.({ sender: b.sender } as never, { id: idA, cols: 5, rows: 5 } as never)
    harness.listeners.get(IPC.terminalClose)?.({ sender: b.sender } as never, idA as never)

    expect(ptyA.written).toEqual([])
    expect(ptyA.resized).toEqual([])
    expect(ptyA.killed).toBe(false)

    killTerminalsForWindow(a.window.id)
    killTerminalsForWindow(b.window.id)
  })

  it('PTY 自己退出时通知窗口，并从表里摘掉', () => {
    const sent: Sent[] = []
    const { window, sender } = makeWindow(sent)
    const id = create(sender)
    const child = lastPty()

    child.emitExit(0)
    expect(sent.some((item) => item.channel === IPC.terminalExit)).toBe(true)

    // 已经退了的 PTY 再收到输入不该有动静。
    harness.listeners.get(IPC.terminalInput)?.({ sender } as never, id as never, 'x' as never)
    expect(child.written).toEqual([])

    killTerminalsForWindow(window.id)
  })

  it('关窗口只杀该窗口名下的 PTY，不误伤别的窗口', () => {
    const a = makeWindow([])
    const b = makeWindow([])

    create(a.sender)
    const ptyA = lastPty()
    create(b.sender)
    const ptyB = lastPty()

    killTerminalsForWindow(a.window.id)
    expect(ptyA.killed).toBe(true)
    expect(ptyB.killed).toBe(false)

    killTerminalsForWindow(b.window.id)
    expect(ptyB.killed).toBe(true)
  })

  it('killAllTerminals 兜底杀光，避免 Cmd+Q 留下孤儿 shell', () => {
    const a = makeWindow([])
    create(a.sender)
    const ptyA = lastPty()
    create(a.sender)
    const ptyB = lastPty()

    killAllTerminals()
    expect(ptyA.killed).toBe(true)
    expect(ptyB.killed).toBe(true)
  })
})
