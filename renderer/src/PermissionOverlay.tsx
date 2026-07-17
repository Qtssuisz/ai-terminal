import { useEffect, useRef } from 'react'
import type { PermissionOption, ToolPermissionRequiredEvent } from '@shared'

/**
 * 权限浮层（PRD §8.2）。照平台真实提示还原四段：
 *   `Bash command · from the async-ws-pr3 agent`   ← 标题 + 发起 agent
 *   `git checkout main && git pull --ff-only`      ← 命令
 *   `Checkout main and pull`                       ← 描述
 *   `Ask rule Bash(git checkout *) overrides…`     ← 触发原因
 * 非 Bash 类工具（Write/Edit）没有命令/描述，只显示工具名，改动本身走 diff（M3）。
 */
export function PermissionOverlay({
  request,
  onRespond
}: {
  request: ToolPermissionRequiredEvent
  onRespond: (option: PermissionOption) => void
}): JSX.Element {
  const firstOptionRef = useRef<HTMLButtonElement>(null)

  // 浮层一出就把焦点收进来：用户正等着做决定，不该还要先点一下。
  useEffect(() => {
    firstOptionRef.current?.focus()
  }, [request.toolUseId])

  return (
    <div className="overlay-backdrop">
      {/* 不给 backdrop 点击关闭：权限请求必须显式表态，误点关掉会让 agent 无限等。 */}
      <div className="overlay" role="dialog" aria-modal="true" aria-label={request.title}>
        <div className="overlay-head">
          <span className="overlay-title">{request.title}</span>
          <span className="overlay-sep">·</span>
          <span className="overlay-origin">
            from the <strong>{request.origin.name}</strong> agent
          </span>
          {request.dangerous && <span className="danger-tag">危险操作</span>}
        </div>

        {request.command ? (
          <pre className="overlay-cmd" data-dangerous={request.dangerous}>
            {request.command}
          </pre>
        ) : (
          <div className="overlay-tool">工具：{request.toolName}</div>
        )}

        {request.description && <div className="overlay-desc">{request.description}</div>}
        {request.reason && <div className="overlay-reason">{request.reason}</div>}

        <div className="overlay-options">
          {request.options.map((option, index) => (
            <button
              key={option.id}
              ref={index === 0 ? firstOptionRef : undefined}
              className="overlay-option"
              data-decision={option.decision}
              title={option.hint}
              onClick={() => onRespond(option)}
            >
              {option.label}
              {option.hint && <em>{option.hint}</em>}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
