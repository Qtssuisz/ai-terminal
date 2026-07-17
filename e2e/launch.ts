import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'

// 流式/真后端测试要等稳定态，别等中间态 —— 用这些护栏（见 helpers.ts 的教训注释）。
export { waitForStable, waitForTurns } from './helpers'

/**
 * 启动被测应用。
 * 跑的是 `npm run build:e2e` 产出的非生产构建 —— 那份里 mock 剧本触发器还在
 * （生产构建会把它整体剔除，见 electron.vite.config.ts 的 __MOCK_TRIGGER__）。
 */
export async function launchApp(): Promise<{ app: ElectronApplication; page: Page }> {
  // ELECTRON_RUN_AS_NODE 若从外层 shell（VSCode/Cursor 的集成终端）漏进来，
  // electron 会退化成纯 node、根本不开窗口。这里显式剔掉，同 dev 脚本。
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || key === 'ELECTRON_RUN_AS_NODE') continue
    env[key] = value
  }

  const app = await electron.launch({ args: ['.'], cwd: process.cwd(), env })
  const page = await app.firstWindow()
  await page.waitForSelector('.shell')
  return { app, page }
}

/** 终端当前渲染出来的全部文本。xterm 走 DOM 渲染器，所以这里读到的是真文本（PRD §8.1 NFR）。 */
export async function terminalText(page: Page): Promise<string> {
  return page.locator('.term-host[data-active="true"] .xterm-rows').innerText()
}

/** 在活跃终端里敲一条命令。 */
export async function typeCommand(page: Page, command: string): Promise<void> {
  await page.locator('.term-host[data-active="true"]').click()
  await page.keyboard.type(`${command}\n`)
}
