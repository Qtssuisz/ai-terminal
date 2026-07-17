/// <reference types="vite/client" />

import type { RendererApi } from '@shared'

declare global {
  interface Window {
    /** preload 经 contextBridge 暴露的唯一主进程通路。 */
    api: RendererApi
  }
}

export {}
