import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

/** `@shared` 直指类型索引 —— 契约只从这一个入口进，不深链子模块（见 shared/index.ts）。 */
const shared = resolve(__dirname, 'shared/index.ts')
const adapters = resolve(__dirname, 'adapters')

export default defineConfig({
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
    build: {
      outDir: 'out/renderer',
      rollupOptions: { input: resolve(__dirname, 'renderer/index.html') }
    }
  }
})
