/**
 * 终端外壳的契约（PRD §6 第 1 层、§8.1）。
 * PTY 只能活在主进程（原生模块 + 子进程），渲染进程经这套消息隔着 IPC 操作它。
 */

/** 一个终端 tab / PTY 的 ID。 */
export type TerminalId = string

/** 开一个 PTY 的参数。 */
export interface TerminalSpawnOptions {
  /** 初始列数；由 xterm 量出来后传进来，避免 PTY 一开始就按错误宽度换行。 */
  cols: number
  /** 初始行数。 */
  rows: number
  /** 工作目录；缺省用用户家目录。 */
  cwd?: string
}

/** PTY 吐出的一段输出。 */
export interface TerminalDataPayload {
  id: TerminalId
  /** 原始字节流（含 ANSI 转义序列），原样交给 xterm。 */
  data: string
}

/** PTY 退出。 */
export interface TerminalExitPayload {
  id: TerminalId
  exitCode: number
  /** 被信号杀掉时的信号量。 */
  signal?: number
}

/** 终端尺寸变化。 */
export interface TerminalResizePayload {
  id: TerminalId
  cols: number
  rows: number
}

/** 渲染进程侧的终端 API 面（挂在 `window.api.terminal`）。 */
export interface TerminalApi {
  /** 开一个 PTY，拿到它的 id。 */
  create(options: TerminalSpawnOptions): Promise<TerminalId>
  /** 把用户键入送进 PTY。 */
  write(id: TerminalId, data: string): void
  /** 告诉 PTY 新尺寸，否则 vim/top 这类全屏程序会画错。 */
  resize(id: TerminalId, cols: number, rows: number): void
  /** 关掉 PTY（关 tab / 关窗口）。 */
  close(id: TerminalId): void
  /** 订阅 PTY 输出；返回退订函数。 */
  onData(listener: (payload: TerminalDataPayload) => void): () => void
  /** 订阅 PTY 退出；返回退订函数。 */
  onExit(listener: (payload: TerminalExitPayload) => void): () => void
}
