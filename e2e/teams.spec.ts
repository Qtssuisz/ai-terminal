import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launchApp } from './launch'

/**
 * teams / 权限 / 提问三块 UI 的验收（M0-5），由 mock 剧本驱动。
 * 每条用例重开一次应用：剧本只能从头播，两条分支要各走一遍。
 */

let app: ElectronApplication
let page: Page

test.beforeEach(async () => {
  const launched = await launchApp()
  app = launched.app
  page = launched.page
})

test.afterEach(async () => {
  await app.close()
})

/** 点火并回答提问，把剧本推进到派完子 agent。 */
async function runScriptUntilPermission(picks: string[]): Promise<void> {
  await page.locator('.mock-trigger').click()

  const question = page.locator('.overlay[aria-label="补测范围"]')
  await expect(question).toBeVisible()
  await expect(question.locator('.question-option')).toHaveCount(4)

  for (const pick of picks) {
    await question.locator('.question-option', { hasText: pick }).click()
  }
  await question.locator('.overlay-option').click()
  await expect(question).toBeHidden()
}

test('提问浮层：多选、未选时不能提交、提交后浮层立刻关掉', async () => {
  await page.locator('.mock-trigger').click()

  const question = page.locator('.overlay[aria-label="补测范围"]')
  await expect(question).toBeVisible()

  // 一个都没选等于没回答，不该让它提交。
  await expect(question.locator('.overlay-option')).toBeDisabled()

  await question.locator('.question-option', { hasText: 'PR #3' }).click()
  await question.locator('.question-option', { hasText: 'PR #5' }).click()
  await expect(question.locator('.overlay-option')).toHaveText(/2 项/)

  await question.locator('.overlay-option').click()
  await expect(question).toBeHidden()
})

test('teams 面板：按需唤出、角标提示、派生树把子 agent 挂在主 agent 下', async () => {
  // 默认不常驻（PRD §14 决策 5）。
  await expect(page.locator('.teams')).toHaveCount(0)

  await runScriptUntilPermission(['PR #3', 'PR #5'])

  // 有 agent 活跃时角标提示。
  await expect(page.locator('.teams-toggle .badge')).toBeVisible()

  await page.locator('.teams-toggle').click()
  await expect(page.locator('.teams')).toBeVisible()

  // 主 agent + 两个子 agent。
  await expect(page.locator('.lane')).toHaveCount(3)
  await expect(page.locator('.lane-name')).toContainText([
    'orchestrator',
    'async-ws-pr3',
    'async-ws-pr5'
  ])

  // 派生树：子 agent 比主 agent 缩进更深。
  const mainIndent = await page.locator('.lane').first().evaluate((el) => el.style.paddingLeft)
  const childIndent = await page.locator('.lane').nth(1).evaluate((el) => el.style.paddingLeft)
  expect(parseInt(childIndent, 10)).toBeGreaterThan(parseInt(mainIndent, 10))

  // agent 间消息流（SendMessage）。
  await expect(page.locator('.msg-text').first()).toBeVisible()
})

test('权限浮层：照 §8.2 真实例还原，归属到发起的子 agent', async () => {
  await runScriptUntilPermission(['PR #3'])

  const permission = page.locator('.overlay[aria-label="Bash command"]')
  await expect(permission).toBeVisible()

  // 四段：标题 + 归属 / 命令 / 描述 / 触发原因。
  await expect(permission.locator('.overlay-title')).toHaveText('Bash command')
  await expect(permission.locator('.overlay-origin')).toHaveText(/from the async-ws-pr3 agent/)
  await expect(permission.locator('.overlay-cmd')).toHaveText(
    'git checkout main && git pull --ff-only'
  )
  await expect(permission.locator('.overlay-desc')).toHaveText('Checkout main and pull')
  await expect(permission.locator('.overlay-reason')).toHaveText(
    /Ask rule Bash\(git checkout \*\) overrides auto mode/
  )

  // 四个选项：允许一次 / 总是允许 / 编辑 / 拒绝。
  await expect(permission.locator('.overlay-option')).toHaveCount(4)
})

test('拒绝 → 该子 agent 走失败分支，lane 变失败态', async () => {
  await runScriptUntilPermission(['PR #3'])

  const permission = page.locator('.overlay[aria-label="Bash command"]')
  await permission.locator('.overlay-option[data-decision="deny"]').click()
  await expect(permission).toBeHidden()

  await page.locator('.teams-toggle').click()
  const lane = page.locator('.lane', { hasText: 'async-ws-pr3' })
  await expect(lane.locator('.lane-status')).toHaveText('失败')
  await expect(lane.locator('.lane-summary')).toBeVisible()
})

test('放行 → 同一个子 agent 走完成分支', async () => {
  await runScriptUntilPermission(['PR #3'])

  const permission = page.locator('.overlay[aria-label="Bash command"]')
  await permission.locator('.overlay-option[data-decision="allow_once"]').click()
  await expect(permission).toBeHidden()

  await page.locator('.teams-toggle').click()
  const lane = page.locator('.lane', { hasText: 'async-ws-pr3' })
  await expect(lane.locator('.lane-status')).toHaveText('完成')
})

test('一个 agent 卡在等用户时，后台 agent 不受阻塞（PRD §3 核心场景）', async () => {
  // 先把面板开着再跑剧本。
  // 注意：权限浮层是模态的，backdrop 会挡住 teams 开关 —— 浮层弹出后就开不了面板了。
  // 已开着的面板能透过半透明 backdrop 看见，所以这条模拟的是「用户盯着面板等」的流程。
  await page.locator('.teams-toggle').click()
  await expect(page.locator('.teams')).toBeVisible()

  await runScriptUntilPermission(['PR #3', 'PR #5'])

  // 权限浮层还开着（没人应答），后台那个已经自己跑起来了。
  await expect(page.locator('.overlay[aria-label="Bash command"]')).toBeVisible()

  const background = page.locator('.lane', { hasText: 'async-ws-pr5' })
  await expect(background.locator('.lane-status')).toHaveText('后台')
  await expect(background.locator('.bar-fill')).toBeVisible()
})
