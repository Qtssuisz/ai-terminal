/**
 * 主 ↔ 渲染 的 IPC 契约。
 * 渲染进程不直接碰 ipcRenderer —— 只用 preload 经 contextBridge 暴露的 `window.api`。
 */

import type { ControlMessage } from './control'
import type { NormalizedEvent } from './events'
import type { BackendKind } from './primitives'
import type { TerminalApi } from './terminal'

/** 开会话的参数。省略 backend 即默认走真实 Claude Code（PRD §9→M1）。 */
export interface SessionStartOptions {
  /** 后端选择；`mock` 供 dev/测试不烧 quota，省略或 `claude-code` 走真实。 */
  backend?: BackendKind
  /** 真实后端的首轮 prompt（mock 忽略）。 */
  prompt?: string
  /** 会话工作目录（真实后端用）。 */
  cwd?: string
}

/** IPC 通道名；两侧都从这里取，避免字符串手写漂移。 */
export const IPC = {
  /** invoke/handle：连通性自检（M0-1）。 */
  ping: 'app:ping',
  /**
   * invoke/handle：渲染进程订阅完毕后请求开跑，主进程据此建会话。
   * 必须由渲染进程主动发起 —— 主进程自行开跑会抢在订阅之前，剧本开头的事件就丢了。
   */
  sessionStart: 'session:start',
  /** main → renderer 单向推送：一条归一化事件（M0-3 起由适配器喂）。 */
  sessionEvent: 'session:event',
  /** renderer → main 单向发送：一条控制消息（M0-3 起由适配器消费）。 */
  sessionControl: 'session:control',

  /** invoke/handle：开一个 PTY，返回 TerminalId。 */
  terminalCreate: 'terminal:create',
  /** renderer → main：把键入写进 PTY。 */
  terminalInput: 'terminal:input',
  /** renderer → main：PTY 尺寸变化。 */
  terminalResize: 'terminal:resize',
  /** renderer → main：关掉 PTY。 */
  terminalClose: 'terminal:close',
  /** main → renderer：PTY 的一段输出。 */
  terminalData: 'terminal:data',
  /** main → renderer：PTY 退出。 */
  terminalExit: 'terminal:exit'
} as const

/** ping 的应答载荷。 */
export interface PongPayload {
  /** 固定为 `pong`。 */
  reply: 'pong'
  /** 主进程收到时刻（epoch ms）；用来算往返耗时。 */
  at: number
  /** 主进程的 Electron / Node / Chrome 版本，顺带验证 preload 桥通了。 */
  versions: { electron: string; node: string; chrome: string }
}

/**
 * preload 经 contextBridge 暴露给渲染进程的 API 面。
 * 渲染进程侧的 `window.api` 类型由 renderer/src/env.d.ts 绑定到这里。
 */
export interface RendererApi {
  /** 往返自检：发一次 ping，拿主进程的 pong。 */
  ping(): Promise<PongPayload>
  /** 订阅归一化事件；返回退订函数。必须先订阅再 `startSession()`。 */
  onSessionEvent(listener: (event: NormalizedEvent) => void): () => void
  /** 请求主进程建会话并开跑；重复调用会丢弃旧会话、重开一个。省略 options 即默认真实后端。 */
  startSession(options?: SessionStartOptions): Promise<void>
  /** 发一条控制消息给后端适配器。 */
  sendControl(message: ControlMessage): void
  /** 终端外壳：开/写/改尺寸/关 PTY，以及订阅其输出（M0-4）。 */
  terminal: TerminalApi
}
