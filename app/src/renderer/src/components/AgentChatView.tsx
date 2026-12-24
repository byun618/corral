// 가운데 개인 에이전트 대화 (CORR-47 C2·S7) — 고른 대화(에이전트 workspace 의 탭)의 터미널을 띄운다.
// 연결은 App 의 영역 선언에 `AGENT_GROUP_ID` 영역 하나로 실린다(레포 배치·`activeWorkspaceId` 와 무관). 이 상자가 그 영역의 격자 분모다.
// pane 이 하나면 레포 영역의 단일 pane 경로와 같은 DOM, 여럿이면 같은 `PaneLayout` 이다.

import type { TabRow, TerminalGroupState } from '../../../shared/types.js'
import { TerminalPane, keepTerminalFocus } from '../TerminalPane.js'
import { numbersOf } from '../pane-geometry.js'
import { AGENT_GROUP_ID, visiblePane } from '../personal-agent.js'
import type { CellSize } from '../term-metrics.js'
import { PaneLayout, type PaneResizeCommit, type PaneSeat } from './PaneLayout.js'
import { PERSONAL_AGENT_TITLE } from './PersonalAgentSection.js'

export function AgentChatView({
  chat,
  title,
  groupState,
  cell,
  boxRef,
  diagnostics,
  focusable,
  focusToken,
  onResize,
}: {
  /** 보는 대화 — 없으면(고르지 않음·사라짐) 빈 안내. */
  chat: TabRow | null
  title: string | null
  groupState: TerminalGroupState | null
  cell: CellSize
  boxRef: (element: HTMLDivElement | null) => void
  diagnostics: boolean
  focusable: boolean
  focusToken: number
  onResize: PaneResizeCommit
}): React.JSX.Element {
  const pane = chat === null ? null : visiblePane(chat)
  const numbers = groupState === null ? new Map<string, number>() : numbersOf(groupState.panes)
  const seats: PaneSeat[] =
    groupState === null || chat === null || groupState.panes.length < 2
      ? []
      : groupState.panes.map((view) => ({ view, row: chat.panes.find((row) => row.paneId === view.paneId) ?? null, number: numbers.get(view.paneId) ?? 0 }))
  return (
    <div className="agent-chat-page" data-agent-chat-page="">
      <div className="agent-chat-drag-strip" />
      <div className="agent-chat-head" data-agent-chat-head="">
        <span className="agent-chat-kicker">{PERSONAL_AGENT_TITLE}</span>
        <span className="agent-chat-title" data-agent-chat-title="">
          {title ?? ''}
        </span>
      </div>
      {chat === null || pane === null ? (
        <div className="agent-chat-empty" data-agent-chat-empty="">
          보던 대화가 닫혔습니다 — 사이드바에서 대화를 고르거나 「새 대화」 로 시작하세요
        </div>
      ) : (
        <div className="term-group" data-term-group={AGENT_GROUP_ID} data-pane-count={Math.max(1, seats.length)}>
          <div className="term-pane-stack" data-term-box={AGENT_GROUP_ID} ref={boxRef}>
            {seats.length === 0 ? (
              <div className="term-pane is-selected" data-term-pane-box={pane.paneId} style={{ inset: 0 }} onMouseDown={keepTerminalFocus}>
                <div className="term-pane-inner" style={{ inset: 0 }}>
                  <TerminalPane key={pane.paneId} paneId={pane.paneId} diagnostics={diagnostics} focusable={focusable} focusToken={focusable ? focusToken : 0} announceFocus />
                </div>
              </div>
            ) : (
              <PaneLayout
                seats={seats}
                cell={cell}
                zoomedPaneId={groupState?.zoomedPaneId ?? null}
                selectedPaneId={pane.paneId}
                focusable={focusable}
                focusToken={focusToken}
                diagnostics={diagnostics}
                onSelect={(paneId) => void window.corral.selectPane({ paneId })}
                onCommitResize={onResize}
              />
            )}
          </div>
        </div>
      )}
    </div>
  )
}
