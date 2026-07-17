import type { PermissionOption, ToolPermissionRequiredEvent } from '@shared'

/**
 * 权限请求卡片堆叠（PRD §8.2 v0.10：非模态，可与 teams 面板并存）。
 *
 * 为什么不是模态浮层：模态 backdrop 会盖住 teams 面板，而多 agent 并发时用户
 * 需要边看「谁在等我」边决定先批哪条（§3/§15）。模态天生串行阻塞，与 teams-first 相悖。
 * 故权限请求做成堆叠卡片：多条并存、各自独立应答、互不阻塞。
 *
 * 与提问的区别：提问仅主 agent、单个，仍是聚焦式浮层（QuestionOverlay）；
 * 权限可来自任意子 agent、可并发，所以走这里。
 */

/** 照 PRD §8.2 真实例还原一张卡片的四段。 */
function PermissionCard({
  request,
  onRespond
}: {
  request: ToolPermissionRequiredEvent
  onRespond: (request: ToolPermissionRequiredEvent, option: PermissionOption) => void
}): JSX.Element {
  return (
    <div className="perm-card" data-dangerous={request.dangerous} role="group" aria-label={request.title}>
      <div className="perm-head">
        <span className="perm-title">{request.title}</span>
        <span className="perm-sep">·</span>
        <span className="perm-origin">
          from the <strong>{request.origin.name}</strong> agent
        </span>
        {request.dangerous && <span className="danger-tag">危险操作</span>}
      </div>

      {request.command ? (
        <pre className="perm-cmd" data-dangerous={request.dangerous}>
          {request.command}
        </pre>
      ) : (
        <div className="perm-tool">工具：{request.toolName}</div>
      )}

      {request.description && <div className="perm-desc">{request.description}</div>}
      {request.reason && <div className="perm-reason">{request.reason}</div>}

      <div className="perm-options">
        {request.options.map((option) => (
          <button
            key={option.id}
            className="perm-option"
            data-decision={option.decision}
            title={option.hint}
            onClick={() => onRespond(request, option)}
          >
            {option.label}
            {option.hint && <em>{option.hint}</em>}
          </button>
        ))}
      </div>
    </div>
  )
}

export function PermissionCards({
  requests,
  onRespond
}: {
  /** 待应答的权限请求，按到达顺序；空数组时整块不渲染。 */
  requests: ToolPermissionRequiredEvent[]
  onRespond: (request: ToolPermissionRequiredEvent, option: PermissionOption) => void
}): JSX.Element | null {
  if (requests.length === 0) return null

  return (
    <div className="perm-stack" aria-live="polite">
      {requests.length > 1 && (
        <div className="perm-stack-count">{requests.length} 个 agent 在等你授权</div>
      )}
      {requests.map((request) => (
        <PermissionCard key={request.toolUseId} request={request} onRespond={onRespond} />
      ))}
    </div>
  )
}
