import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  // Electron 应用是单实例的，并行跑会互相抢窗口焦点。
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  // CI 上不许有 test.only 漏进来。
  forbidOnly: Boolean(process.env['CI'])
})
