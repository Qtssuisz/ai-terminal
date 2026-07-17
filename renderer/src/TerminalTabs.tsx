import { useCallback, useEffect, useRef, useState } from 'react'
import type { TerminalId } from '@shared'
import { TerminalView } from './TerminalView'

/** 新 PTY 的初始尺寸；xterm 挂载后第一次 fit 会立刻纠正成真实行列。 */
const INITIAL_COLS = 80
const INITIAL_ROWS = 24

interface Tab {
  id: TerminalId
  title: string
}

export function TerminalTabs(): JSX.Element {
  const [tabs, setTabs] = useState<Tab[]>([])
  const [activeId, setActiveId] = useState<TerminalId>()
  const [error, setError] = useState<string>()
  const nextTitle = useRef(1)
  const bootstrapped = useRef(false)

  const addTab = useCallback(async () => {
    try {
      const id = await window.api.terminal.create({ cols: INITIAL_COLS, rows: INITIAL_ROWS })
      const title = `终端 ${nextTitle.current++}`
      setTabs((prev) => [...prev, { id, title }])
      setActiveId(id)
      setError(undefined)
    } catch (cause) {
      // node-pty 没针对当前 Electron ABI 编译时会栽在这里，给出可行动的提示。
      const message = cause instanceof Error ? cause.message : String(cause)
      setError(`开终端失败：${message}`)
    }
  }, [])

  /** 从 tab 列表里摘掉一个，并把焦点交给邻居。 */
  const dropTab = useCallback((id: TerminalId) => {
    setTabs((prev) => {
      const index = prev.findIndex((tab) => tab.id === id)
      if (index === -1) return prev
      const next = prev.filter((tab) => tab.id !== id)
      setActiveId((current) => {
        if (current !== id) return current
        // 优先接右边那个，没有就接左边；全关了就没有活跃 tab。
        return (next[index] ?? next[index - 1])?.id
      })
      return next
    })
  }, [])

  /** 用户主动关：先杀 PTY 再摘 tab。 */
  const closeTab = useCallback(
    (id: TerminalId) => {
      window.api.terminal.close(id)
      dropTab(id)
    },
    [dropTab]
  )

  /** PTY 自己退了（用户敲了 exit）：只摘 tab，别再去 close 一个已经没了的 PTY。 */
  const handleExit = useCallback((id: TerminalId) => dropTab(id), [dropTab])

  // 启动开一个 tab。ref 守卫：StrictMode 会把 effect 跑两遍，否则会开出两个 shell。
  useEffect(() => {
    if (bootstrapped.current) return
    bootstrapped.current = true
    void addTab()
  }, [addTab])

  return (
    <div className="tabs">
      <div className="tabbar">
        {tabs.map((tab) => (
          <div
            key={tab.id}
            className="tab"
            data-active={tab.id === activeId}
            onClick={() => setActiveId(tab.id)}
          >
            <span>{tab.title}</span>
            <button
              className="tab-close"
              aria-label={`关闭 ${tab.title}`}
              onClick={(event) => {
                // 别让点关闭顺带把这个 tab 激活了。
                event.stopPropagation()
                closeTab(tab.id)
              }}
            >
              ×
            </button>
          </div>
        ))}
        <button className="tab-add" aria-label="新建终端" onClick={() => void addTab()}>
          +
        </button>
      </div>

      <div className="term-stack">
        {tabs.map((tab) => (
          // 全部保持挂载，靠 data-active 显隐：卸载会丢掉 xterm 的滚动缓冲。
          <TerminalView
            key={tab.id}
            id={tab.id}
            active={tab.id === activeId}
            onExit={handleExit}
          />
        ))}
        {tabs.length === 0 && !error && <div className="term-empty">没有终端，点 + 开一个。</div>}
        {error && <div className="term-error">{error}</div>}
      </div>
    </div>
  )
}
