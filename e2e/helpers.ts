import { expect, type Locator, type Page } from '@playwright/test'

/**
 * E2E 等待护栏 —— 把反复踩的坑（等中间态而非稳定态）固化成 helper。
 *
 * 三次教训同一个根因：断言的条件被**瞬态**也满足了 ——
 *   · 窗口 resize 时读「最后一个数字行」命中上一次的旧值；
 *   · 多轮对话 `toHaveCount(2)` 把还在跑的「…」占位也数成一轮，截图截在半途。
 * 通则：**等 UI 稳定态、别等中间态**。下面把它编码一次，以后调它，不靠记忆。
 */

/**
 * 等一个 locator 的文本**停止变化**（连续 `settleMs` 不变）后返回。
 * 用于「别在流式输出半途断言/截图」——等它真的静下来。
 */
export async function waitForStable(
  locator: Locator,
  { settleMs = 600, timeout = 90_000, pollMs = 150 }: { settleMs?: number; timeout?: number; pollMs?: number } = {}
): Promise<void> {
  const deadline = Date.now() + timeout
  let last: string | null = null
  let stableSince = 0
  for (;;) {
    const now = await locator.first().innerText().catch(() => '')
    if (now === last) {
      if (stableSince === 0) stableSince = Date.now()
      if (Date.now() - stableSince >= settleMs) return
    } else {
      last = now
      stableSince = 0
    }
    if (Date.now() > deadline) throw new Error(`waitForStable: 文本 ${settleMs}ms 内未稳定（timeout ${timeout}ms）`)
    await new Promise((r) => setTimeout(r, pollMs))
  }
}

/**
 * 等对话面板到达「恰好 n 个**已完成**轮」的稳定态：n 个 `.conv-agent` **且无** running 占位。
 * 专治「把还在跑的占位数成一轮」——断言的是完成态，不是中间态。
 */
export async function waitForTurns(page: Page, n: number, timeout = 90_000): Promise<void> {
  await expect(page.locator('.conv-agent[data-state="running"]')).toHaveCount(0, { timeout })
  await expect(page.locator('.conv-agent')).toHaveCount(n, { timeout })
}
