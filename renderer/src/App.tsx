import { useCallback, useEffect, useState } from 'react'

/** ping 自检的结果；`pending` 期间禁用按钮，避免并发往返把状态搅乱。 */
type PingState =
  | { kind: 'idle' }
  | { kind: 'pending' }
  | { kind: 'ok'; roundTripMs: number; electron: string; node: string }
  | { kind: 'error'; message: string }

function describe(state: PingState): string {
  switch (state.kind) {
    case 'idle':
      return '未自检'
    case 'pending':
      return '…'
    case 'ok':
      return `pong · ${state.roundTripMs}ms · electron ${state.electron} · node ${state.node}`
    case 'error':
      return `失败：${state.message}`
  }
}

export function App(): JSX.Element {
  const [ping, setPing] = useState<PingState>({ kind: 'idle' })

  const runPing = useCallback(async () => {
    setPing({ kind: 'pending' })
    const sentAt = Date.now()
    try {
      const pong = await window.api.ping()
      const roundTripMs = Date.now() - sentAt
      console.log('[ipc] pong ←', pong, `${roundTripMs}ms`)
      setPing({
        kind: 'ok',
        roundTripMs,
        electron: pong.versions.electron,
        node: pong.versions.node
      })
    } catch (error) {
      // preload 桥没挂上、或主进程 handler 未注册时会走到这里。
      const message = error instanceof Error ? error.message : String(error)
      console.error('[ipc] ping failed', error)
      setPing({ kind: 'error', message })
    }
  }, [])

  // 启动即自检一次：M0-1 验收要求「IPC 往返有日志」。
  useEffect(() => {
    void runPing()
  }, [runPing])

  return (
    <div className="shell">
      <div className="titlebar">AI Terminal</div>
      <div className="body">
        <h1 className="title">AI Terminal</h1>
        <p className="hint">
          M0-1 空壳。终端外壳在 M0-4 接入，teams / 权限 / 提问三块 UI 在 M0-5 由 mock 剧本驱动。
        </p>
        <div className="ping-row">
          <button onClick={() => void runPing()} disabled={ping.kind === 'pending'}>
            IPC 自检
          </button>
          <span
            className="ping-status"
            data-state={ping.kind === 'error' ? 'error' : undefined}
          >
            {describe(ping)}
          </span>
        </div>
      </div>
    </div>
  )
}
