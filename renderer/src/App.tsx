import { useEffect, useState } from 'react'
import { PermissionCards } from './PermissionCards'
import { QuestionOverlay } from './QuestionOverlay'
import { SessionConversation } from './SessionConversation'
import { TeamsPanel } from './TeamsPanel'
import { TerminalTabs } from './TerminalTabs'
import { activeCount, waitingCount } from './session/state'
import { useSession } from './session/useSession'

/**
 * 应用外壳，PRD §2 终态 + M2 多轮：
 *   终端为底 + 会话对话面板（多轮，按需/会话起自动唤出）+ teams 面板按需唤出 + 权限/提问浮层。
 */
export function App(): JSX.Element {
  const session = useSession()
  const [teamsOpen, setTeamsOpen] = useState(false)
  const [convOpen, setConvOpen] = useState(false)

  const active = activeCount(session.state)
  const waiting = waitingCount(session.state)

  // 会话一起，自动唤出对话面板（用户能看见 + 接着发轮）。
  useEffect(() => {
    if (session.running) setConvOpen(true)
  }, [session.running])

  return (
    <div className="shell">
      {/* hiddenInset 标题栏：左侧给交通灯让位，整条可拖拽窗口。 */}
      <div className="titlebar">
        <button
          className="conv-toggle"
          data-open={convOpen}
          aria-label="会话"
          onClick={() => setConvOpen((open) => !open)}
        >
          会话
        </button>
        <span className="title-name">AI Terminal</span>

        <div className="titlebar-right">
          {__MOCK_TRIGGER__ && (
            <>
              <button
                className="mock-trigger"
                onClick={() => session.start({ backend: 'mock' })}
                disabled={session.running && !session.state.result}
              >
                {session.running ? '会话进行中' : '▶ 跑 mock 剧本'}
              </button>
              <button
                className="real-trigger"
                onClick={() =>
                  session.start({
                    backend: 'claude-code',
                    prompt:
                      '并行派 2 个 general-purpose 子 agent。第一个：用 Write 在 /tmp 建文件 demo.txt（内容随意）。' +
                      '第二个：用 Bash 跑 `echo hi`。都跑完即停，你自己不动手。'
                  })
                }
                disabled={session.running && !session.state.result}
                title="真实 Claude Code 后端（订阅登录、烧 quota）"
              >
                ▶ 真跑 Claude
              </button>
            </>
          )}

          <button
            className="teams-toggle"
            data-open={teamsOpen}
            aria-label="Agent Teams"
            onClick={() => setTeamsOpen((open) => !open)}
          >
            Teams
            {active > 0 && (
              <span className="badge" data-waiting={waiting > 0}>
                {waiting > 0 ? `${waiting} 等你` : active}
              </span>
            )}
          </button>
        </div>
      </div>

      <div className="workbench">
        {/* 会话对话面板（左）：多轮输入/历史/中断。 */}
        {convOpen && (
          <div className="conv-panel">
            <SessionConversation session={session} />
          </div>
        )}
        {/* 终端是底座，始终挂载：面板开合不该打断正在跑的命令。 */}
        <div className="workbench-main">
          <TerminalTabs />
        </div>
        {teamsOpen && <TeamsPanel state={session.state} />}
      </div>

      {/* 权限卡片：非模态，浮在右下角，与面板并存。 */}
      <PermissionCards
        requests={session.state.pendingPermissions}
        onRespond={session.respondPermission}
      />

      {/* 提问：仍是聚焦式模态浮层（仅主 agent、单个）。 */}
      {session.state.pendingQuestion && (
        <QuestionOverlay
          question={session.state.pendingQuestion}
          askedBy={
            session.state.lanes[session.state.pendingQuestion.agentId]?.ref.name ??
            session.state.pendingQuestion.agentId
          }
          onAnswer={session.answerQuestion}
        />
      )}
    </div>
  )
}
