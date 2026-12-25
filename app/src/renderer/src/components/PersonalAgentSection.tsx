// 사이드바 개인 에이전트 섹션 (CORR-47 C1·C4·C7·C9) — 레포 섹션과 따로 머리가 있는 자리.
// 에이전트 행 1개 → 대화 행(에이전트 workspace 의 탭마다, herdr 탭 순서) → 끝난 대화(보존 행) → 「새 대화」 단추.
// 이름은 설정 › 에이전트 화면(`AgentsSection`)과 겹치지 않게 `PersonalAgentSection` 이다.

import type { AgentHomeRow, RetainedAgentRow } from '../../../shared/types.js'
import { AGENT_DOT_LABEL } from '../../../shared/agent-dot.js'
import { agentToolNotice, chatRows, type ChatRow } from '../personal-agent.js'
import { inBlockedGrace } from '../agent-talk.js'
import { useGraceClock } from '../hooks/useGraceClock.js'
import { AgentStateDot, PlusIcon } from './AgentStateDot.js'
import './personal-agent.css'

/** 섹션 머리 (C7 — 맨 「에이전트」 는 Claude·Codex 세션을 가리키는 기존 낱말과 부딪친다). */
export const PERSONAL_AGENT_TITLE = '개인 에이전트'
export const NEW_CHAT_LABEL = '새 대화'
/** 대화 행 닫기 단추 이름 (CORR-50 C1·C8 — 「대화」 를 넣어 보존 행 「끝난 대화 걷기」 와 가른다). */
export const CLOSE_CHAT_LABEL = '대화 닫기'

/** 에이전트 행 이름 — 맨 「기본」 은 기존 칩(기본 worktree·기본 프리셋)과 글자가 같아 한정해 쓴다(C7). */
function agentLabel(agent: AgentHomeRow): string {
  return agent.agentId === 'default' ? '기본 개인 에이전트' : `개인 에이전트 ${agent.agentId}`
}

function toolLabel(agent: AgentHomeRow): string {
  switch (agent.tool.kind) {
    case 'ok':
      return agent.tool.tool
    case 'missing':
      return '첫 대화 때 준비'
    case 'unsupported':
      return '지원하지 않는 실행 도구'
    case 'broken':
      return 'agent.json 오류'
  }
}

export function PersonalAgentSection({
  agent,
  retained,
  activeTabId,
  opening,
  onEnter,
  onClose,
  onNewChat,
  onDismissRetained,
  now = Date.now,
}: {
  /** `agentHomes[0]` — null 이면 섹션을 그리지 않는다(에이전트 행이 없다). */
  agent: AgentHomeRow | null
  /** 에이전트 섹션에 붙는 보존 행(`agentRetainedRows`). */
  retained: readonly RetainedAgentRow[]
  /** 에이전트 화면에서 보는 대화 — 레포 화면이면 null. */
  activeTabId: string | null
  opening: boolean
  onEnter: (tabId: string) => void
  /** 대화 닫기(✕ — CORR-50 C1). 행 클릭(들어가기)과 따로다. */
  onClose: (tabId: string) => void
  onNewChat: () => void
  onDismissRetained: (paneId: string) => void
  /** 시험이 시계를 꽂는다(T3 유예). */
  now?: () => number
}): React.JSX.Element | null {
  const rows = agent === null ? [] : chatRows(agent.workspace)
  useGraceClock({ ends: rows.map((row) => row.grace?.until ?? null), now })
  if (agent === null) return null
  const at = now()
  // CORR-52 T3 — 막힘 유예 동안은 막히기 전 점(`grace.dot`), 지나면 공유 판정 그대로.
  const shown = rows.map((row): ChatRow => (row.grace !== null && inBlockedGrace({ end: row.grace.until, now: at }) ? { ...row, dot: row.grace.dot } : row))
  const notice = agentToolNotice(agent)
  return (
    <div className="personal-agent-section" data-personal-agent-section="">
      <div className="repos-header personal-agent-header" data-personal-agent-header="">
        <span className="repos-header-label" data-sidebar-section-title="">
          {PERSONAL_AGENT_TITLE}
        </span>
      </div>
      <div className="personal-agent-row" data-personal-agent-row={agent.agentId} title={agent.home === '' ? undefined : agent.home}>
        <span className="personal-agent-name">{agentLabel(agent)}</span>
        <span className="personal-agent-tool">{toolLabel(agent)}</span>
      </div>
      {notice === null ? null : (
        <div className="personal-agent-notice" data-personal-agent-notice={agent.tool.kind} role="note">
          {notice}
        </div>
      )}
      <div className="personal-agent-chats" data-personal-agent-chats="">
        {shown.length === 0 ? (
          <p className="personal-agent-empty" data-personal-agent-empty="">
            아직 대화가 없습니다 — 「{NEW_CHAT_LABEL}」 로 시작하세요
          </p>
        ) : (
          shown.map((row) => (
            // 행(들어가기)과 닫기는 형제 단추다 — 단추 안에 단추를 두지 않는다(닫기가 들어가기를 부르지 않게 — C1①).
            <div key={row.tabId} className="personal-agent-chat-item" data-agent-chat-item={row.tabId}>
              <button
                type="button"
                className={`session-row personal-agent-chat${row.tabId === activeTabId ? ' is-active' : ''}`}
                data-agent-chat-row={row.tabId}
                data-agent-chat-pane={row.paneId ?? ''}
                aria-current={row.tabId === activeTabId ? 'true' : undefined}
                onClick={() => onEnter(row.tabId)}
              >
                {row.dot === null ? <span className="personal-agent-dot-gap" /> : <AgentStateDot dot={row.dot} title={AGENT_DOT_LABEL[row.dot]} />}
                <span className="session-row-text session-row-title">{row.title}</span>
              </button>
              <button
                type="button"
                className="personal-agent-dismiss personal-agent-chat-close"
                data-agent-chat-close={row.tabId}
                aria-label={`${CLOSE_CHAT_LABEL} — ${row.title}`}
                title={CLOSE_CHAT_LABEL}
                onClick={() => onClose(row.tabId)}
              >
                ✕
              </button>
            </div>
          ))
        )}
        {retained.map((row) => (
          <div key={row.paneId} className="session-row is-inert personal-agent-retained" data-agent-retained-row={row.paneId}>
            <span className="personal-agent-retained-label">끝난 대화</span>
            <span className="session-row-text session-row-title">{row.title === '' ? (row.agent ?? 'claude') : row.title}</span>
            <button
              type="button"
              className="personal-agent-dismiss"
              data-agent-retained-dismiss={row.paneId}
              aria-label="끝난 대화 걷기"
              title="끝난 대화 걷기"
              onClick={() => onDismissRetained(row.paneId)}
            >
              ✕
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        className={`personal-agent-new${opening ? ' is-opening' : ''}`}
        data-agent-new-chat=""
        aria-label={NEW_CHAT_LABEL}
        aria-busy={opening}
        disabled={opening}
        onClick={onNewChat}
      >
        <PlusIcon className="personal-agent-new-icon" />
        <span>{opening ? `${NEW_CHAT_LABEL} 여는 중…` : NEW_CHAT_LABEL}</span>
      </button>
    </div>
  )
}
