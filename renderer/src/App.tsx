import { useEffect, useState } from 'react'
import { DevEventConsole } from './DevEventConsole'
import { TerminalTabs } from './TerminalTabs'

/** M0-1 的 IPC 往返自检，常驻标题栏；桥断了一眼能看见。 */
function PingBadge(): JSX.Element {
  const [status, setStatus] = useState('…')

  useEffect(() => {
    const sentAt = Date.now()
    window.api
      .ping()
      .then((pong) =>
        setStatus(`${pong.reply} ${Date.now() - sentAt}ms · electron ${pong.versions.electron}`)
      )
      .catch((error: unknown) => {
        console.error('[ipc] ping failed', error)
        setStatus(error instanceof Error ? `ipc 断了：${error.message}` : 'ipc 断了')
      })
  }, [])

  return <span className="ping-badge">{status}</span>
}

type View = 'terminal' | 'events'

/**
 * M0-3 的事件控制台与 M0-4 的终端外壳在这里并存，靠标题栏切换。
 *
 * 这是 M0-5 之前的过渡形态：PRD §2 的终态是「终端为底，agent 会话作为区块嵌入」，
 * 不是两个平级视图。M0-5 落 teams / 权限 / 提问三块 UI 时会把这个切换器一并去掉。
 */
export function App(): JSX.Element {
  const [view, setView] = useState<View>('terminal')

  return (
    <div className="shell">
      {/* hiddenInset 标题栏：左侧给交通灯让位，整条可拖拽窗口。 */}
      <div className="titlebar">
        <div className="view-switch">
          <button data-active={view === 'terminal'} onClick={() => setView('terminal')}>
            终端
          </button>
          <button data-active={view === 'events'} onClick={() => setView('events')}>
            mock 事件流
          </button>
        </div>
        <span className="title-name">AI Terminal</span>
        <PingBadge />
      </div>

      {/* 两块都保持挂载、靠 CSS 显隐：卸载终端会丢掉 xterm 的滚动缓冲，
          卸载事件控制台会丢掉已播过的剧本事件 —— PTY 与剧本都活在主进程，不会跟着重来。 */}
      <div className="view" data-active={view === 'terminal'}>
        <TerminalTabs />
      </div>
      <div className="view" data-active={view === 'events'}>
        <DevEventConsole />
      </div>
    </div>
  )
}
