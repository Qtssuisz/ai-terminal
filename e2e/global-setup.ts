import { execSync } from 'node:child_process'

/**
 * Playwright 全局 setup：跑测试前先 build:e2e 一次。
 *
 * 防的是 M1-5 踩过的坑——裸 `npx playwright test`（绕过 `npm run test:e2e` 的 build）
 * 会用陈旧的 out/ 包，导致对着旧代码验证、白跑一次真跑 quota。globalSetup 无论怎么调
 * 都先 build，陈旧包再没机会溜进验证。只跑一次（不是每个 test file）。
 */
export default function globalSetup(): void {
  execSync('npm run build:e2e', { stdio: 'inherit' })
}
