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

test('权限卡片：照 §8.2 真实例还原，归属到发起的子 agent', async () => {
  await runScriptUntilPermission(['PR #3'])

  const permission = page.locator('.perm-card[aria-label="Bash command"]')
  await expect(permission).toBeVisible()

  // 四段：标题 + 归属 / 命令 / 描述 / 触发原因。
  await expect(permission.locator('.perm-title')).toHaveText('Bash command')
  await expect(permission.locator('.perm-origin')).toHaveText(/from the async-ws-pr3 agent/)
  await expect(permission.locator('.perm-cmd')).toHaveText(
    'git checkout main && git pull --ff-only'
  )
  await expect(permission.locator('.perm-desc')).toHaveText('Checkout main and pull')
  await expect(permission.locator('.perm-reason')).toHaveText(
    /Ask rule Bash\(git checkout \*\) overrides auto mode/
  )

  // 四个选项：允许一次 / 总是允许 / 编辑 / 拒绝。
  await expect(permission.locator('.perm-option')).toHaveCount(4)
})

test('权限卡片非模态：弹出时 teams 面板仍能打开（M0-7 的存在理由）', async () => {
  // 从头点火，此时 teams 还没开。
  await page.locator('.mock-trigger').click()

  const question = page.locator('.overlay[aria-label="补测范围"]')
  await question.locator('.question-option', { hasText: 'PR #3' }).click()
  await question.locator('.overlay-option').click()

  // 权限卡片出现。
  const permission = page.locator('.perm-card[aria-label="Bash command"]')
  await expect(permission).toBeVisible()

  // 关键：卡片在场时，teams 开关不被遮挡、能点开 —— 模态 backdrop 会挡住它。
  await page.locator('.teams-toggle').click()
  await expect(page.locator('.teams')).toBeVisible()

  // 面板与卡片同屏并存，都可见。
  await expect(permission).toBeVisible()
  await expect(page.locator('.lane', { hasText: 'async-ws-pr3' })).toBeVisible()
})

test('拒绝 → 该子 agent 走失败分支，lane 变失败态', async () => {
  await runScriptUntilPermission(['PR #3'])

  const permission = page.locator('.perm-card[aria-label="Bash command"]')
  await permission.locator('.perm-option[data-decision="deny"]').click()
  await expect(permission).toBeHidden()

  await page.locator('.teams-toggle').click()
  const lane = page.locator('.lane', { hasText: 'async-ws-pr3' })
  await expect(lane.locator('.lane-status')).toHaveText('失败')
  await expect(lane.locator('.lane-summary')).toBeVisible()
})

test('放行 → 同一个子 agent 走完成分支', async () => {
  await runScriptUntilPermission(['PR #3'])

  const permission = page.locator('.perm-card[aria-label="Bash command"]')
  await permission.locator('.perm-option[data-decision="allow_once"]').click()
  await expect(permission).toBeHidden()

  await page.locator('.teams-toggle').click()
  const lane = page.locator('.lane', { hasText: 'async-ws-pr3' })
  await expect(lane.locator('.lane-status')).toHaveText('完成')
})

test('一个 agent 卡在等用户时，后台 agent 不受阻塞（PRD §3 核心场景）', async () => {
  await runScriptUntilPermission(['PR #3', 'PR #5'])

  // 权限卡片还在（没人应答）。非模态，所以这次可以在卡片在场时才开面板。
  await expect(page.locator('.perm-card[aria-label="Bash command"]')).toBeVisible()
  await page.locator('.teams-toggle').click()
  await expect(page.locator('.teams')).toBeVisible()

  // 后台那个不受权限卡片阻塞，已经自己跑起来了。
  const background = page.locator('.lane', { hasText: 'async-ws-pr5' })
  await expect(background.locator('.lane-status')).toHaveText('后台')
  await expect(background.locator('.bar-fill')).toBeVisible()
})
