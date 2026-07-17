import { useEffect, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { TERMINAL_FONT, TERMINAL_SCROLLBACK, TERMINAL_THEME, type TerminalId } from '@shared'

/**
 * 一个终端 tab 的渲染：xterm 负责画，主进程的 PTY 负责跑。
 *
 * 隐藏的 tab 仍然挂在 DOM 上（靠 CSS 隐藏），不卸载 ——
 * 卸载会连同 xterm 实例与滚动缓冲一起丢掉，切回来就是一片空白。
 */
export function TerminalView({
  id,
  active,
  onExit
}: {
  /** 已经建好的 PTY id；由 useTerminals 统一管理生命周期。 */
  id: TerminalId
  active: boolean
  onExit: (id: TerminalId) => void
}): JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal>()
  const fitRef = useRef<FitAddon>()

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const terminal = new Terminal({
      theme: TERMINAL_THEME,
      fontFamily: TERMINAL_FONT.family,
      fontSize: TERMINAL_FONT.size,
      scrollback: TERMINAL_SCROLLBACK,
      cursorBlink: true,
      cursorStyle: 'bar',
      allowProposedApi: true
    })
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.open(host)
    termRef.current = terminal
    fitRef.current = fit

    // 键入 → PTY
    const typed = terminal.onData((data) => window.api.terminal.write(id, data))

    // PTY 输出 → xterm；只认自己这一路的数据。
    const unsubscribeData = window.api.terminal.onData((payload) => {
      if (payload.id !== id) return
      terminal.write(payload.data)
    })

    const unsubscribeExit = window.api.terminal.onExit((payload) => {
      if (payload.id !== id) return
      onExit(id)
    })

    // 容器尺寸变了就重新量行列，并把新尺寸告诉 PTY，否则 vim/top 会画错。
    // 用 ResizeObserver 而非 window resize：tab 切换、面板伸缩也会改变容器大小。
    const observer = new ResizeObserver(() => {
      // 隐藏的 tab 尺寸为 0，量出来是 NaN；跳过。
      if (host.clientWidth === 0 || host.clientHeight === 0) return
      fit.fit()
      window.api.terminal.resize(id, terminal.cols, terminal.rows)
    })
    observer.observe(host)

    return () => {
      observer.disconnect()
      typed.dispose()
      unsubscribeData()
      unsubscribeExit()
      terminal.dispose()
    }
  }, [id, onExit])

  // 切回来时补一次 fit + 聚焦：隐藏期间容器是 0 尺寸，量不准。
  useEffect(() => {
    if (!active) return
    const host = hostRef.current
    const terminal = termRef.current
    const fit = fitRef.current
    if (!host || !terminal || !fit) return
    if (host.clientWidth === 0 || host.clientHeight === 0) return
    fit.fit()
    window.api.terminal.resize(id, terminal.cols, terminal.rows)
    terminal.focus()
  }, [active, id])

  return <div className="term-host" ref={hostRef} data-active={active} />
}
