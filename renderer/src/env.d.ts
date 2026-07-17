/// <reference types="vite/client" />

import type { RendererApi } from '@shared'

declare global {
  /** 编译期常量：非生产构建为 true，见 electron.vite.config.ts 的 define。 */
  const __MOCK_TRIGGER__: boolean

  interface Window {
    /** preload 经 contextBridge 暴露的唯一主进程通路。 */
    api: RendererApi
  }
}

export {}
