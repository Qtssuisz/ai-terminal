import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { UI_THEME } from '@shared'
import { App } from './App'
import '@xterm/xterm/css/xterm.css'
import './styles.css'

/**
 * 主题色从 shared/theme.ts 灌进 CSS 变量，而不是在 CSS 里再抄一遍 —— 配色只有一处真相。
 */
function applyTheme(): void {
  const root = document.documentElement
  root.style.setProperty('--bg', UI_THEME.background)
  root.style.setProperty('--panel', UI_THEME.panel)
  root.style.setProperty('--fg', UI_THEME.foreground)
  root.style.setProperty('--muted', UI_THEME.muted)
  root.style.setProperty('--accent', UI_THEME.accent)
  root.style.setProperty('--border', UI_THEME.border)
  root.style.setProperty('--danger', UI_THEME.danger)
}

const container = document.getElementById('root')
if (!container) throw new Error('#root not found in index.html')

applyTheme()

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>
)
