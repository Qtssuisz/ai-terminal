import type { BackendKind, ControlMessage, NormalizedEvent } from '@shared'

/**
 * 适配器接口（PRD §6 第 2 层）。
 * 每个后端一个实现：把该后端的结构化输出翻译成归一化事件，把控制消息翻译回原生调用。
 * 上层（main 进程）只认这个接口，换后端不改上层。
 */
export interface BackendAdapter {
  /** 该适配器对应的后端。 */
  readonly backend: BackendKind

  /** 订阅归一化事件；返回退订函数。必须在 `start()` 前订阅，否则会漏掉开头的事件。 */
  onEvent(listener: (event: NormalizedEvent) => void): () => void

  /** 开跑。重复调用应为 no-op。 */
  start(): void

  /** 消费一条来自 UI 的控制消息。 */
  send(message: ControlMessage): void

  /** 停止并释放资源。必须可重入、可在任意时刻调用。 */
  stop(): void
}

/**
 * 去掉 `at` 的事件 —— 时间戳由适配器在发出时统一盖，剧本不自己写。
 * 条件类型是为了在 union 上分发，直接 `Omit<NormalizedEvent, 'at'>` 会把判别式压平。
 */
export type EventDraft<T = NormalizedEvent> = T extends NormalizedEvent ? Omit<T, 'at'> : never
