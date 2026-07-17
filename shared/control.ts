/**
 * 控制消息：UI → 后端。PRD §7。
 * 用户操作经 UI 翻译成这套消息，再由适配器翻回各家 CLI 的原生调用。
 */

import type { PermissionDecision } from './events'
import type { QuestionId, SessionId, ToolUseId } from './primitives'

/** 权限模式（PRD §8.2 末）。 */
export type PermissionMode =
  /** 逐次询问。 */
  | 'default'
  /** 只出方案不落盘。 */
  | 'plan'
  /** 自动接受文件改动。 */
  | 'acceptEdits'
  /** 全部放行。 */
  | 'bypassPermissions'

/**
 * 应答权限浮层。
 * 拆成两支是为了让类型强制：`edit` 决策必须带 `updatedInput`，其余不得带。
 */
export type PermissionRespondMessage =
  | {
      type: 'permission.respond'
      /** 回指 `tool.permission_required` 的同名字段。 */
      toolUseId: ToolUseId
      /** 用户点的那颗按钮，回指 `PermissionOption.id`。 */
      optionId: string
      decision: Exclude<PermissionDecision, 'edit'>
    }
  | {
      type: 'permission.respond'
      toolUseId: ToolUseId
      optionId: string
      decision: 'edit'
      /** 用户改过的工具入参，替换原 `input` 后放行。 */
      updatedInput: unknown
    }

/** 应答提问浮层。 */
export interface QuestionAnswerMessage {
  type: 'question.answer'
  /** 回指 `question.asked` 的同名字段。 */
  questionId: QuestionId
  /** 选中项的 `label` 列表；单选时长度为 1。 */
  selection: string[]
}

/** 向 agent 发一段用户输入。 */
export interface InputSendMessage {
  type: 'input.send'
  text: string
}

/** 切换权限模式。 */
export interface PermissionSetModeMessage {
  type: 'permission.setMode'
  mode: PermissionMode
}

/** 打断会话。 */
export interface SessionInterruptMessage {
  type: 'session.interrupt'
  sessionId: SessionId
}

// ── 索引 ────────────────────────────────────────────────────────────────

/** 全部控制消息的判别式 union；`type` 为判别字段。 */
export type ControlMessage =
  | PermissionRespondMessage
  | QuestionAnswerMessage
  | InputSendMessage
  | PermissionSetModeMessage
  | SessionInterruptMessage

/** 控制消息 type 字面量的 union。 */
export type ControlMessageType = ControlMessage['type']

/** type → 消息对象 的映射。 */
export type ControlMessageMap = {
  [K in ControlMessageType]: Extract<ControlMessage, { type: K }>
}

/** 按 type 取控制消息类型的便捷别名。 */
export type ControlOf<K extends ControlMessageType> = ControlMessageMap[K]

/** 收窄到某个具体控制消息类型的守卫。 */
export function isControl<K extends ControlMessageType>(
  message: ControlMessage,
  type: K
): message is ControlOf<K> {
  return message.type === type
}
