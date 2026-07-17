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
    environment: 'node',
    include: ['**/*.test.ts']
  }
})
