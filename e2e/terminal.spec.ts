import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launchApp, terminalText, typeCommand } from './launch'

/** 终端外壳的验收（M0-4）：敲命令、看输出、开关多 tab、窗口尺寸变化时自适应。 */

let app: ElectronApplication
let page: Page

test.beforeAll(async () => {
  const launched = await launchApp()
  app = launched.app
  page = launched.page
})

test.afterAll(async () => {
  await app.close()
})

test('敲命令能执行、输出能看见', async () => {
  await expect(page.locator('.term-host[data-active="true"]')).toBeVisible()

  await typeCommand(page, 'echo E2E_TERMINAL_OK')

  // 命令本身会被 echo 一次，出现两次才说明 shell 真的执行了它。
  await expect
    .poll(async () => (await terminalText(page)).split('E2E_TERMINAL_OK').length - 1, {
      message: '等 shell 回显命令结果'
    })
    .toBeGreaterThanOrEqual(2)
})

test('开一个新 tab，关掉它，焦点回到剩下那个', async () => {
  await expect(page.locator('.tab')).toHaveCount(1)

  await page.locator('.tab-add').click()
  await expect(page.locator('.tab')).toHaveCount(2)
  await expect(page.locator('.tab[data-active="true"]')).toHaveText(/终端 2/)

  // 新 tab 是独立的 PTY —— 在它里面敲的东西不该出现在原 tab。
  await typeCommand(page, 'echo E2E_SECOND_TAB')
  await expect
    .poll(async () => (await terminalText(page)).includes('E2E_SECOND_TAB'))
    .toBe(true)

  await page.locator('.tab[data-active="true"] .tab-close').click()
  await expect(page.locator('.tab')).toHaveCount(1)
  await expect(page.locator('.tab[data-active="true"]')).toHaveText(/终端 1/)

  // 切回来时原 tab 的滚动缓冲还在（非活跃 tab 保持挂载，不卸载）。
  await expect
    .poll(async () => (await terminalText(page)).includes('E2E_TERMINAL_OK'))
    .toBe(true)
})

test('窗口变宽后 PTY 也拿到新列数 —— 不只是 xterm 自己重排', async () => {
  /**
   * 每次量用一个唯一标记，不能只找「最后一个纯数字行」——
   * 上一次量留下的数字会立刻满足轮询条件，读到的是旧值（初版就栽在这）。
   */
  const measure = async (marker: string): Promise<number> => {
    await typeCommand(page, `echo ${marker}=$(tput cols)`)
    const pattern = new RegExp(`${marker}=(\\d+)`)
    await expect
      .poll(async () => pattern.test(await terminalText(page)), {
        message: `等 ${marker} 的结果回显`
      })
      .toBe(true)
    const match = (await terminalText(page)).match(pattern)
    return Number(match?.[1])
  }

  const setWidth = async (width: number): Promise<void> => {
    await app.evaluate(async ({ BrowserWindow }, w) => {
      BrowserWindow.getAllWindows()[0]?.setSize(w, 700)
    }, width)
    // ResizeObserver → fit() → IPC → PTY.resize 是异步链，给它落地的时间。
    await page.waitForTimeout(600)
  }

  await setWidth(900)
  const narrow = await measure('COLS_NARROW')

  await setWidth(1400)
  const wide = await measure('COLS_WIDE')

  // 关键：列数是 shell 里的 tput 报的，说明 resize 一路传到了 PTY，
  // 而不只是 xterm 在前端重排了字符。
  expect(wide).toBeGreaterThan(narrow)
})
