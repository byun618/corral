// 가운데 개인 에이전트 대화 (CORR-47 C2·S7) — 고른 대화(에이전트 workspace 의 탭)의 터미널을 띄운다.
// 연결은 App 의 영역 선언에 `AGENT_GROUP_ID` 영역 하나로 실린다(레포 배치·`activeWorkspaceId` 와 무관). 이 상자가 그 영역의 격자 분모다.
// pane 이 하나면 레포 영역의 단일 pane 경로와 같은 DOM, 여럿이면 같은 `PaneLayout` 이다.
// CORR-51 — 머리 오른쪽 [대화 | 터미널] 전환. 기본은 대화(`AgentTalkView` — 그 pane 의 Claude 기록·입력창·카드), 터미널은 위 그대로.
// 모드는 대화(탭)마다 `talkStore` 에 남는다(S10). 포커스 신호(`focusToken` — CORR-50 `focusChat`)는 그 모드의 대상으로 간다.

import { useState, useSyncExternalStore } from 'react'
import type { TabRow, TerminalGroupState } from '../../../shared/types.js'
import { talkStore, type TalkMode } from '../agent-talk.js'
import { TerminalPane, keepTerminalFocus } from '../TerminalPane.js'
import { numbersOf } from '../pane-geometry.js'
import { AGENT_GROUP_ID, visiblePane } from '../personal-agent.js'
import type { CellSize } from '../term-metrics.js'
import { PaneLayout, type PaneResizeCommit, type PaneSeat } from './PaneLayout.js'
import { AgentTalkView } from './AgentTalkView.js'
import { PERSONAL_AGENT_TITLE } from './PersonalAgentSection.js'

const TALK_MODES: readonly TalkMode[] = ['chat', 'terminal']

export function AgentChatView({
  chat,
  title,
  agentName = null,
  home,
  userHome,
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
  /** 그 대화가 속한 에이전트의 화면 이름(CORR-56 M5⑤) — 모르면 섹션 이름 「개인 에이전트」. */
  agentName?: string | null
  /** 그 대화 집(신뢰 카드) — 모르면 null. */
  home: string | null
  /** 사용자 홈 — 집 경로를 `~` 로 줄인다. */
  userHome: string
  groupState: TerminalGroupState | null
  cell: CellSize
  boxRef: (element: HTMLDivElement | null) => void
  diagnostics: boolean
  focusable: boolean
  focusToken: number
  onResize: PaneResizeCommit
}): React.JSX.Element {
  const pane = chat === null ? null : visiblePane(chat)
  useSyncExternalStore(talkStore.subscribe, talkStore.getVersion)
  const mode: TalkMode = chat === null ? 'chat' : talkStore.modeOf(chat.tabId)
  // S10 — 포커스 신호는 지금 모드의 대상으로만: 대화면 입력창(잠금이면 카드), 터미널이면 xterm.
  // 전환하면 그 모드의 대상으로 포커스를 옮긴다 — App 의 포커스 신호에 이 화면의 전환 횟수를 더한다(둘 다 늘기만 한다).
  const [switches, setSwitches] = useState(0)
  const token = focusToken + switches
  const terminalFocusable = focusable && mode === 'terminal'
  const setMode = (next: TalkMode): void => {
    if (chat === null || talkStore.modeOf(chat.tabId) === next) return
    talkStore.setMode({ tabId: chat.tabId, mode: next })
    setSwitches((value) => value + 1)
  }
  const numbers = groupState === null ? new Map<string, number>() : numbersOf(groupState.panes)
  const seats: PaneSeat[] =
    groupState === null || chat === null || groupState.panes.length < 2
      ? []
      : groupState.panes.map((view) => ({ view, row: chat.panes.find((row) => row.paneId === view.paneId) ?? null, number: numbers.get(view.paneId) ?? 0 }))
  return (
    <div className="agent-chat-page" data-agent-chat-page="">
      <div className="agent-chat-drag-strip" />
      <div className="agent-chat-head" data-agent-chat-head="">
        <span className="agent-chat-kicker" data-agent-chat-agent="">
          {agentName ?? PERSONAL_AGENT_TITLE}
        </span>
        <span className="agent-chat-title" data-agent-chat-title="">
          {title ?? ''}
        </span>
        {chat === null || pane === null ? null : (
          <div className="agent-chat-modes" role="tablist" data-agent-chat-modes="">
            {TALK_MODES.map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={mode === value}
                className={`agent-chat-mode${mode === value ? ' is-active' : ''}`}
                data-agent-chat-mode={value}
                onClick={() => setMode(value)}
              >
                {value === 'chat' ? '대화' : '터미널'}
              </button>
            ))}
          </div>
        )}
      </div>
      {chat === null || pane === null ? (
        <div className="agent-chat-empty" data-agent-chat-empty="">
          보던 대화가 닫혔습니다 — 사이드바에서 대화를 고르거나 「새 대화」 로 시작하세요
        </div>
      ) : (
        <div className="agent-chat-body" data-agent-chat-body={mode}>
        {/* 터미널은 [대화] 모드에서도 숨긴 채 마운트한다 — 영역 선언·크기·포커스 동기가 base 그대로다(C7①). 대화 화면이 그 위를 덮는다. */}
        <div className="term-group" data-term-group={AGENT_GROUP_ID} data-pane-count={Math.max(1, seats.length)} inert={mode === 'chat'} aria-hidden={mode === 'chat'}>
          <div className="term-pane-stack" data-term-box={AGENT_GROUP_ID} ref={boxRef}>
            {seats.length === 0 ? (
              <div className="term-pane is-selected" data-term-pane-box={pane.paneId} style={{ inset: 0 }} onMouseDown={keepTerminalFocus}>
                <div className="term-pane-inner" style={{ inset: 0 }}>
                  <TerminalPane key={pane.paneId} paneId={pane.paneId} diagnostics={diagnostics} focusable={terminalFocusable} focusToken={terminalFocusable ? token : 0} announceFocus />
                </div>
              </div>
            ) : (
              <PaneLayout
                seats={seats}
                cell={cell}
                zoomedPaneId={groupState?.zoomedPaneId ?? null}
                selectedPaneId={pane.paneId}
                focusable={terminalFocusable}
                focusToken={terminalFocusable ? token : 0}
                diagnostics={diagnostics}
                onSelect={(paneId) => void window.corral.selectPane({ paneId })}
                onCommitResize={onResize}
              />
            )}
          </div>
        </div>
        {mode === 'chat' ? (
          <AgentTalkView key={pane.paneId} tabId={chat.tabId} pane={pane} home={home ?? ''} userHome={userHome} focusable={focusable} focusToken={token} onTerminal={() => setMode('terminal')} />
        ) : null}
        </div>
      )}
    </div>
  )
}
