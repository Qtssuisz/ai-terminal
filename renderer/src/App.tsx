import { useEffect, useState } from 'react'
import { DevEventConsole } from './DevEventConsole'

/** M0-1 的 IPC 往返自检，常驻标题栏；桥断了一眼能看见。 */
function PingBadge(): JSX.Element {
  const [status, setStatus] = useState('…')

  useEffect(() => {
    const sentAt = Date.now()
    window.api
      .ping()
      .then((pong) => setStatus(`${pong.reply} ${Date.now() - sentAt}ms · electron ${pong.versions.electron}`))
      .catch((error: unknown) => {
        console.error('[ipc] ping failed', error)
        setStatus(error instanceof Error ? `ipc 断了：${error.message}` : 'ipc 断了')
      })
  }, [])

  return <span className="ping-badge">{status}</span>
}

export function App(): JSX.Element {
  return (
    <div className="shell">
      <div className="titlebar">
        <span>AI Terminal</span>
        <PingBadge />
      </div>
      {/* M0-3 的临时验证界面；M0-5 用 teams / 权限 / 提问三块 UI 替掉。 */}
      <DevEventConsole />
    </div>
  )
}
