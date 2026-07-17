import type { AgentStatus } from '@shared'
import { buildTree, type AgentLane, type SessionState } from './session/state'

/**
 * teams 面板（PRD §8.3）：每个 agent 一条 lane，含名字/状态/进度/派生树，
 * 外加 agent 间消息流。按需唤出，非默认常驻（PRD §14 决策 5）。
 */

const STATUS_TEXT: Record<AgentStatus, string> = {
  coordinating: '协调中',
  running: '运行中',
  waiting_user: '等待用户',
  queued: '排队',
  background: '后台',
  done: '完成',
  failed: '失败'
}

function Lane({ lane, depth }: { lane: AgentLane; depth: number }): JSX.Element {
  const progress = lane.progress
  return (
    <div className="lane" data-status={lane.status} style={{ paddingLeft: `${12 + depth * 16}px` }}>
      {/* 缩进即派生层级；深度靠 parentToolUseId 连出来的树算。 */}
      {depth > 0 && <span className="lane-branch" aria-hidden="true" />}

      <div className="lane-head">
        <span className="lane-name">{lane.ref.name}</span>
        {lane.ref.isMain && <span className="lane-tag">主</span>}
        {lane.background && <span className="lane-tag">后台</span>}
        <span className="lane-status" data-status={lane.status}>
          {STATUS_TEXT[lane.status]}
        </span>
      </div>

      {progress && (
        <div className="lane-progress">
          {/* 给不出 pct 时退化为无限条，而不是假装 0%。 */}
          <div className="bar" data-indeterminate={progress.pct === undefined}>
            <div className="bar-fill" style={progress.pct !== undefined ? { width: `${progress.pct}%` } : undefined} />
          </div>
          {progress.label && <span className="lane-progress-label">{progress.label}</span>}
        </div>
      )}

      {lane.summary && <div className="lane-summary" data-failed={lane.failed}>{lane.summary}</div>}
      {!lane.summary && lane.lastText && <div className="lane-text">{lane.lastText}</div>}
    </div>
  )
}

export function TeamsPanel({ state }: { state: SessionState }): JSX.Element {
  const tree = buildTree(state)

  return (
    <aside className="teams">
      <div className="teams-head">
        <span>Agent Teams</span>
        {state.meta && <span className="teams-model">{state.meta.model}</span>}
      </div>

      <div className="teams-body">
        {tree.length === 0 && <div className="teams-empty">还没有 agent 在跑。</div>}
        {tree.map((node) => (
          <Lane key={node.lane.ref.agentId} lane={node.lane} depth={node.depth} />
        ))}

        {state.messages.length > 0 && (
          <div className="msgs">
            <div className="msgs-head">agent 间消息</div>
            {state.messages.map((message, index) => (
              <div className="msg" key={`${message.at}-${index}`}>
                <div className="msg-route">
                  {name(state, message.fromAgentId)} <span className="arrow">→</span>{' '}
                  {name(state, message.toAgentId)}
                </div>
                <div className="msg-text">{message.text}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {state.context && (
        <div className="teams-foot">
          <div className="ctx-bar">
            <div className="ctx-fill" style={{ width: `${state.context.pct}%` }} />
          </div>
          <span>
            context {state.context.pct}% · {state.context.usedTokens.toLocaleString()}/
            {state.context.maxTokens.toLocaleString()}
          </span>
        </div>
      )}
    </aside>
  )
}

/** agent 的展示名；lane 还没建时退回 id，别显示成空白。 */
function name(state: SessionState, agentId: string): string {
  return state.lanes[agentId]?.ref.name ?? agentId
}
