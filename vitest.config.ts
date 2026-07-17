import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

/** 与 electron.vite.config.ts 保持同一套别名，测试才吃得到 `@shared`。 */
export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'shared/index.ts'),
      '@adapters': resolve(__dirname, 'adapters')
    }
  },
  test: {
    // 默认 node；组件测（.tsx）文件头用 `// @vitest-environment jsdom` 单独切。
    environment: 'node',
    include: ['**/*.test.ts', '**/*.test.tsx']
  }
})
