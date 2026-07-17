import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  // 跑前必 build：裸 `npx playwright test` 也走它，杜绝陈旧 out/ 包溜进验证（M1-5 教训）。
  globalSetup: './e2e/global-setup.ts',
  // Electron 应用是单实例的，并行跑会互相抢窗口焦点。
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  /**
   * 薄兜底：只防真实 OS/infra 层面的偶发启动失败。
   * 曾经的整套连跑 flaky 根因是 useSession 的订阅 ref 守卫在 StrictMode 下丢监听器
   * （已修，见该文件注释）；修复后 retries=0 裸跑连续 3 轮 10/10。
   * 保留 1 次仅作防御 —— 产品 bug 是确定性的、retry 不掉。
   */
  retries: 1,
  reporter: [['list']],
  // CI 上不许有 test.only 漏进来。
  forbidOnly: Boolean(process.env['CI'])
})
