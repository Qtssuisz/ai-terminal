/**
 * Claude 暖色深色主题（PRD §8.1）。
 * 取值来自 `小工具/MarkdownToPDF/ghostty-config` —— 那份是已定稿的 Claude Code 暖色配色，
 * 这里原样搬过来，两处保持一致；要调色请连同那份一起改。
 */

/** 终端配色，字段名对齐 xterm.js 的 ITheme。 */
export const TERMINAL_THEME = {
  background: '#1E1B19',
  foreground: '#E8E1D8',
  cursor: '#D97757',
  cursorAccent: '#1E1B19',
  selectionBackground: '#3A322C',
  selectionForeground: '#F5EFE7',
  // ANSI 16 色：Claude Code 的高亮/diff 会用到。
  black: '#2A2622',
  red: '#E06C5E',
  green: '#8DA65B',
  yellow: '#D9A05B',
  blue: '#6E9CB0',
  magenta: '#C08497',
  cyan: '#79A6A0',
  white: '#D6CEC3',
  brightBlack: '#6B615A',
  brightRed: '#E8897C',
  brightGreen: '#A6BE75',
  brightYellow: '#E8BC7A',
  brightBlue: '#8FB4C6',
  brightMagenta: '#D3A0AF',
  brightCyan: '#97C0BA',
  brightWhite: '#F5EFE7'
} as const

/** 终端排版；同样对齐 ghostty-config。 */
export const TERMINAL_FONT = {
  family: '"SF Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
  size: 14,
  /** xterm 的内边距靠容器 padding 实现（对应 ghostty 的 window-padding-x/y）。 */
  paddingX: 14,
  paddingY: 10
} as const

/**
 * 回滚行数。ghostty 那份写的是 1e8，对 ghostty 无所谓，
 * 但 xterm 会按行预分配内存，照搬会吃掉几个 G —— 这里收到十万行。
 */
export const TERMINAL_SCROLLBACK = 100_000

/** 应用外壳（非终端区域）的配色，与终端同色系。 */
export const UI_THEME = {
  background: '#1E1B19',
  panel: '#232019',
  foreground: '#E8E1D8',
  muted: '#6B615A',
  accent: '#D97757',
  border: '#2A2622',
  danger: '#E06C5E'
} as const
