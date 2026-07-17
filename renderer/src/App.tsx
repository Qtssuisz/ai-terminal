import { useState } from 'react'
import { PermissionOverlay } from './PermissionOverlay'
import { QuestionOverlay } from './QuestionOverlay'
import { TeamsPanel } from './TeamsPanel'
import { TerminalTabs } from './TerminalTabs'
import { activeCount, waitingCount } from './session/state'
import { useSession } from './session/useSession'

/**
 * 应用外壳，PRD §2 终态：
 *   终端为底（普通命令照常跑）+ teams 面板按需唤出 + 权限/提问为模态浮层。
 *
 * 没有真实 CLI 之前，剧本需要有人点火 —— 故保留一个 dev-only 的 mock 触发器；
 * M1 接上 Claude Code 适配器后，会话由「终端里跑起 agent」触发，触发器随之删除。
 */
export function App(): JSX.Element {
  const session = useSession()
  const [teamsOpen, setTeamsOpen] = useState(false)

  const active = activeCount(session.state)
  const waiting = waitingCount(session.state)

  return (
    <div className="shell">
      {/* hiddenInset 标题栏：左侧给交通灯让位，整条可拖拽窗口。 */}
      <div className="titlebar">
        <span className="title-name">AI Terminal</span>

        <div className="titlebar-right">
          {__MOCK_TRIGGER__ && (
            <button
              className="mock-trigger"
              onClick={session.start}
              // 剧本只能从头播；跑起来后再点会重开一个会话，容易看花眼。
              disabled={session.running && !session.state.result}
            >
              {session.running ? '剧本进行中' : '▶ 跑 mock 剧本'}
            </button>
          )}

          <button
            className="teams-toggle"
            data-open={teamsOpen}
            aria-label="Agent Teams"
            onClick={() => setTeamsOpen((open) => !open)}
          >
            Teams
            {/* 有 agent 活跃时角标提示；有人等我时角标变色 —— 「谁在等我」是核心问题（PRD §15）。 */}
            {active > 0 && (
              <span className="badge" data-waiting={waiting > 0}>
                {waiting > 0 ? `${waiting} 等你` : active}
              </span>
            )}
          </button>
        </div>
      </div>

      <div className="workbench">
        {/* 终端是底座，始终挂载：teams 面板开合不该打断正在跑的命令。 */}
        <div className="workbench-main">
          <TerminalTabs />
        </div>
        {teamsOpen && <TeamsPanel state={session.state} />}
      </div>

      {/* 浮层是模态的：同一时刻最多一个，权限优先于提问 —— 权限卡着某个 agent 不能动。 */}
      {session.state.pendingPermission ? (
        <PermissionOverlay
          request={session.state.pendingPermission}
          onRespond={session.respondPermission}
        />
      ) : (
        session.state.pendingQuestion && (
          <QuestionOverlay
            question={session.state.pendingQuestion}
            askedBy={
              session.state.lanes[session.state.pendingQuestion.agentId]?.ref.name ??
              session.state.pendingQuestion.agentId
            }
            onAnswer={session.answerQuestion}
          />
        )
      )}
    </div>
  )
}
