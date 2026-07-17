import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

/** `@shared` 直指类型索引 —— 契约只从这一个入口进，不深链子模块（见 shared/index.ts）。 */
const shared = resolve(__dirname, 'shared/index.ts')
const adapters = resolve(__dirname, 'adapters')

export default defineConfig(({ mode }) => ({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: { '@shared': shared, '@adapters': adapters }
    },
    build: {
      outDir: 'out/main',
      lib: { entry: resolve(__dirname, 'main/index.ts') },
      rollupOptions: { output: { entryFileNames: 'index.js' } }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: { '@shared': shared }
    },
    build: {
      outDir: 'out/preload',
      lib: { entry: resolve(__dirname, 'main/preload.ts') },
      rollupOptions: { output: { entryFileNames: 'index.js' } }
    }
  },
  renderer: {
    root: resolve(__dirname, 'renderer'),
    plugins: [react()],
    resolve: {
      alias: { '@shared': shared, '@': resolve(__dirname, 'renderer/src') }
    },
    define: {
      /**
       * mock 剧本的点火器只在非生产构建里存在（M1 接上真实 CLI 后整体删除）。
       * 不用 `import.meta.env.DEV`：electron-vite 构建时把 NODE_ENV 钉成 production，
       * 那个标志在 `--mode development` 下也是 false，E2E 构建就找不到触发器了。
       */
      __MOCK_TRIGGER__: JSON.stringify(mode !== 'production')
    },
    build: {
      outDir: 'out/renderer',
      rollupOptions: { input: resolve(__dirname, 'renderer/index.html') }
    }
  }
}))
