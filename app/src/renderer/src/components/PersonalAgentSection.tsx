// 사이드바 개인 에이전트 섹션 (CORR-47 C1·C4·C7·C9 · CORR-56 여러 에이전트) — 레포 섹션과 따로 머리가 있는 자리.
// 섹션 머리(「개인 에이전트」 + 만들기 단추) → 에이전트마다: 에이전트 행(이름·실행 도구·보관 단추 — 기본은 없음) → 그 에이전트의 대화 행(탭마다, herdr 탭 순서)
// → 그 에이전트의 끝난 대화(보존 행) → 그 에이전트의 「새 대화」 단추.
// 만들기는 섹션 안 입력 줄이다(Electron 렌더러는 `window.prompt` 를 지원하지 않는다 — D6). 보관은 확인 창을 거친다(D4·M5⑧).
// 이름은 설정 › 에이전트 화면(`AgentsSection`)과 겹치지 않게 `PersonalAgentSection` 이다.
// CORR-60 — 에이전트 블록은 「개인 에이전트」 섹션 또는 레포 그룹 줄(Sidebar) 둘 중 한 곳에 그려진다. 두 자리가 같은 블록 목록(`AgentBlockList` —
// 전체 목록 순서의 보존 행 나누기·같은 입력)을 쓰고, 보관 확인 창은 한 곳(`useAgentArchive` — App 이 쥐면 그것, 아니면 섹션 안)에서만 뜬다.
// 에이전트 행 ⋯(`AgentRowMenu`)은 프로필 지정·그룹 옮기기 — 레포 ⋯ 처럼 쉬는 화면에서는 폭·불투명도 0 이다(A6⑥).

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AgentHomeRow, ArchiveAgentResult, CreateAgentResult, RetainedAgentRow } from '../../../shared/types.js'
import { AGENT_DOT_LABEL } from '../../../shared/agent-dot.js'
import { agentDisplayName, DEFAULT_AGENT_ID } from '../../../shared/agent-name.js'
import { agentRetainedRows, agentToolNotice, archiveRejectionNotice, chatRows, createRejectionNotice, MANAGE_FAILED_NOTICE, type ChatRow } from '../personal-agent.js'
import { inBlockedGrace } from '../agent-talk.js'
import { useGraceClock } from '../hooks/useGraceClock.js'
import { AgentStateDot, EllipsisIcon, PlusIcon } from './AgentStateDot.js'
import { AgentRowMenu, type AgentRowMenuModel } from './AgentRowMenu.js'
import './personal-agent.css'

/** 섹션 머리 (C7 — 맨 「에이전트」 는 Claude·Codex 세션을 가리키는 기존 낱말과 부딪친다). */
export const PERSONAL_AGENT_TITLE = '개인 에이전트'
export const NEW_CHAT_LABEL = '새 대화'
/** 대화 행 닫기 단추 이름 (CORR-50 C1·C8 — 「대화」 를 넣어 보존 행 「끝난 대화 걷기」 와 가른다). */
export const CLOSE_CHAT_LABEL = '대화 닫기'
/** 만들기 단추 이름 (CORR-56). 머리 글자는 그대로 두고(아이콘 단추) 이름으로만 말한다. */
export const CREATE_AGENT_LABEL = '에이전트 만들기'
export const ARCHIVE_AGENT_LABEL = '에이전트 보관'
/** 보관 확인 창의 되돌리는 법 (M5⑧·F9) — 폴더 이름을 id 로 바꿔 집 루트에 되돌려야 한다(보관 폴더 이름은 `<id>-<시각>`). */
export function archiveRestoreHint(agentId: string): string {
  return `되돌리려면 보관 폴더(.archive)의 그 폴더를 「${agentId}」 이름으로 바꿔 에이전트 폴더(집 루트)에 되돌려 놓으면 다시 나온다`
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
    case 'unsafe_home':
      return '폴더 확인 필요'
  }
}

/** 블록 하나를 그리는 입력 — 섹션과 그룹 줄이 같은 것을 쓴다(CORR-60). */
export type AgentBlockInput = {
  /** `AppState.agentHomes` 전체(거르지 않은 목록) — 보존 행 나누기는 이 순서로 한다(한 행은 앞 에이전트 하나에만 — 거르기 전후 같게). */
  agents: readonly AgentHomeRow[] | undefined
  /** 보존 행 전부(`AppState.retainedAgents`) — 에이전트마다 `agentRetainedRows` 로 나눈다(한 행은 앞 에이전트 하나에만). */
  retained: readonly RetainedAgentRow[]
  /** 에이전트 화면에서 보는 대화 — 레포 화면이면 null. */
  activeTabId: string | null
  /** 「새 대화」 여는 중인 에이전트 — 그동안 「새 대화」 단추는 모두 잠긴다(한 번에 하나). */
  openingAgentId: string | null
  onEnter: (tabId: string) => void
  /** 대화 닫기(✕ — CORR-50 C1). 행 클릭(들어가기)과 따로다. */
  onClose: (tabId: string) => void
  onNewChat: (agentId: string) => void
  onDismissRetained: (paneId: string) => void
  /** 보관 단추 — 확인 창을 띄운다(`useAgentArchive().request`). */
  onRequestArchive: (agent: AgentHomeRow) => void
  /** 에이전트 행 ⋯ (CORR-60) — 없으면 단추 없음(base). */
  menuOf?: (agent: AgentHomeRow) => AgentRowMenuModel | undefined
  /** 시험이 시계를 꽂는다(T3 유예). */
  now?: () => number
}

/** 보관 확인 창 상태 (D4·M5⑧) — 창은 이 상태를 쥔 한 곳에서만 뜬다(CORR-60 — 섹션·그룹 줄 어느 블록의 보관 단추든 여기로). */
export function useAgentArchive(input: { onArchive: (agentId: string) => Promise<ArchiveAgentResult> }): { request: (agent: AgentHomeRow) => void; dialog: React.ReactNode } {
  const [archiving, setArchiving] = useState<{ agent: AgentHomeRow; notice: string | null; busy: boolean } | null>(null)
  const onArchiveRef = useRef(input.onArchive)
  onArchiveRef.current = input.onArchive
  const request = useCallback((agent: AgentHomeRow) => setArchiving({ agent, notice: null, busy: false }), [])
  const cancel = useCallback(() => setArchiving((current) => (current !== null && current.busy ? current : null)), [])

  const confirmArchive = (): void => {
    if (archiving === null || archiving.busy) return
    const agent = archiving.agent
    setArchiving({ agent, notice: null, busy: true })
    void onArchiveRef.current(agent.agentId)
      .then((result) => {
        switch (result.kind) {
          case 'archived':
            setArchiving(null)
            return
          case 'rejected':
            setArchiving((current) => (current === null ? null : { ...current, notice: archiveRejectionNotice(result), busy: false }))
            return
        }
      })
      .catch(() => setArchiving((current) => (current === null ? null : { ...current, notice: MANAGE_FAILED_NOTICE, busy: false })))
  }

  const dialog =
    archiving === null
      ? null
      : createPortal(
          <ArchiveConfirm
            agent={archiving.agent}
            notice={archiving.notice}
            busy={archiving.busy}
            onConfirm={confirmArchive}
            // 보관 요청 중에는 닫지 않는다 — 닫으면 뒤따라 오는 거절 사유가 보일 자리가 없다(R1-11).
            onCancel={cancel}
          />,
          document.body,
        )
  return { request, dialog }
}

/**
 * 에이전트 블록 목록 — `ids` 의 에이전트를 그 순서로 그린다(CORR-60 — 섹션·그룹 줄 공용). 보존 행은 전체 목록 순서로 나눈 뒤 고른다.
 * 막힘 유예 시계는 그리는 블록의 대화 행만 본다.
 */
export function AgentBlockList({ input, ids }: { input: AgentBlockInput; ids: readonly string[] }): React.JSX.Element {
  const agents = input.agents ?? []
  const now = input.now ?? Date.now
  const byId = new Map(agents.map((agent) => [agent.agentId, agent]))
  const drawn = ids.flatMap((agentId) => {
    const agent = byId.get(agentId)
    return agent === undefined ? [] : [agent]
  })
  const rowsOf = new Map(drawn.map((agent) => [agent.agentId, chatRows(agent.workspace)]))
  useGraceClock({ ends: [...rowsOf.values()].flat().map((row) => row.grace?.until ?? null), now })
  const at = now()
  // 보존 행 나누기 — 전체 목록 순서(앞 에이전트 우선). 그리지 않는 에이전트 몫도 먼저 떼어 둔다(숨은 앞 에이전트 몫이 뒤로 옮겨 붙지 않게).
  const shown = new Set<string>()
  const retainedOf = new Map<string, RetainedAgentRow[]>()
  for (const agent of agents) {
    const rows = agentRetainedRows({ agent, retained: input.retained }).filter((row) => !shown.has(row.paneId))
    for (const row of rows) shown.add(row.paneId)
    retainedOf.set(agent.agentId, rows)
  }
  return (
    <>
      {drawn.map((agent) => (
        <AgentBlock
          key={agent.agentId}
          agent={agent}
          rows={rowsOf.get(agent.agentId) ?? []}
          retained={retainedOf.get(agent.agentId) ?? []}
          at={at}
          activeTabId={input.activeTabId}
          openingAgentId={input.openingAgentId}
          onEnter={input.onEnter}
          onClose={input.onClose}
          onNewChat={input.onNewChat}
          onDismissRetained={input.onDismissRetained}
          onArchive={() => input.onRequestArchive(agent)}
          menu={input.menuOf?.(agent)}
        />
      ))}
    </>
  )
}

export function PersonalAgentSection({
  agents: given,
  retained,
  activeTabId,
  openingAgentId,
  onEnter,
  onClose,
  onNewChat,
  onDismissRetained,
  onCreate,
  onArchive,
  now = Date.now,
  sectionIds,
  menuOf,
  onRequestArchive,
}: {
  /** `AppState.agentHomes` — 기본 먼저(CORR-56 M1④). 비었거나 없으면(조각 전 상태 — `primaryAgent` 와 같은 결) 섹션을 그리지 않는다. */
  agents: readonly AgentHomeRow[] | undefined
  /** 보존 행 전부(`AppState.retainedAgents`) — 에이전트마다 `agentRetainedRows` 로 나눈다(한 행은 앞 에이전트 하나에만). */
  retained: readonly RetainedAgentRow[]
  /** 에이전트 화면에서 보는 대화 — 레포 화면이면 null. */
  activeTabId: string | null
  /** 「새 대화」 여는 중인 에이전트 — 그동안 「새 대화」 단추는 모두 잠긴다(한 번에 하나). */
  openingAgentId: string | null
  onEnter: (tabId: string) => void
  /** 대화 닫기(✕ — CORR-50 C1). 행 클릭(들어가기)과 따로다. */
  onClose: (tabId: string) => void
  onNewChat: (agentId: string) => void
  onDismissRetained: (paneId: string) => void
  /** 만들기 IPC(CORR-56) — 결과로 입력 줄을 닫거나 안내를 보인다. */
  onCreate: (name: string) => Promise<CreateAgentResult>
  /** 보관 IPC(CORR-56) — 확인 창의 「보관」 뒤에만 부른다. `onRequestArchive` 를 주면 쓰지 않는다(창이 거기서 뜬다). */
  onArchive: (agentId: string) => Promise<ArchiveAgentResult>
  /** 시험이 시계를 꽂는다(T3 유예). */
  now?: () => number
  /** 섹션에 그릴 에이전트 id(CORR-60 — 보이는 에이전트 중 그려지는 그룹 밖, 목록 순서). 없으면 전부(base). */
  sectionIds?: readonly string[]
  /** 에이전트 행 ⋯ (CORR-60). */
  menuOf?: (agent: AgentHomeRow) => AgentRowMenuModel | undefined
  /** 보관 확인 창을 밖(App)이 쥘 때 — 그룹 줄 블록과 같은 창(CORR-60). 없으면 섹션 안에서 띄운다(base). */
  onRequestArchive?: (agent: AgentHomeRow) => void
}): React.JSX.Element | null {
  const agents = given ?? []
  const ownArchive = useAgentArchive({ onArchive })
  const [creating, setCreating] = useState<{ name: string; notice: string | null; busy: boolean } | null>(null)
  const createInput = useRef<HTMLInputElement | null>(null)
  // 요청 중엔 입력 줄이 disabled 라 포커스를 잃는다 — 거절로 풀리면(입력 줄이 남아 있으면) 포커스를 돌린다(F15 · R3-03).
  const createBusy = creating?.busy ?? null
  const wasCreateBusy = useRef(false)
  useEffect(() => {
    if (wasCreateBusy.current && createBusy === false) createInput.current?.focus()
    wasCreateBusy.current = createBusy === true
  }, [createBusy])
  if (agents.length === 0) return null
  const blockInput: AgentBlockInput = { agents, retained, activeTabId, openingAgentId, onEnter, onClose, onNewChat, onDismissRetained, onRequestArchive: onRequestArchive ?? ownArchive.request, menuOf, now }

  const submitCreate = (): void => {
    if (creating === null || creating.busy) return
    const name = creating.name
    setCreating({ name, notice: null, busy: true })
    void onCreate(name)
      .then((result) => {
        switch (result.kind) {
          case 'created':
            setCreating(null)
            return
          case 'rejected':
            setCreating((current) => (current === null ? null : { ...current, notice: createRejectionNotice(result), busy: false }))
            return
        }
      })
      .catch(() => setCreating((current) => (current === null ? null : { ...current, notice: MANAGE_FAILED_NOTICE, busy: false })))
  }

  return (
    <div className="personal-agent-section" data-personal-agent-section="">
      <div className="repos-header personal-agent-header" data-personal-agent-header="">
        <span className="repos-header-label" data-sidebar-section-title="">
          {PERSONAL_AGENT_TITLE}
        </span>
        <button
          type="button"
          className="personal-agent-icon-button personal-agent-create-open"
          data-agent-create-open=""
          aria-label={CREATE_AGENT_LABEL}
          title={CREATE_AGENT_LABEL}
          aria-expanded={creating !== null}
          onClick={() => {
            if (creating === null) setCreating({ name: '', notice: null, busy: false })
            requestAnimationFrame(() => createInput.current?.focus())
          }}
        >
          <PlusIcon className="personal-agent-new-icon" />
        </button>
      </div>
      {creating === null ? null : (
        <div className="personal-agent-create" data-agent-create="">
          <input
            ref={createInput}
            className="personal-agent-create-input"
            data-agent-create-input=""
            aria-label="새 에이전트 이름"
            placeholder="새 에이전트 이름 — Enter 로 만들기, Esc 로 취소"
            value={creating.name}
            disabled={creating.busy}
            autoFocus
            onChange={(event) => {
              const name = event.currentTarget.value
              setCreating((current) => (current === null ? null : { ...current, name }))
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                event.stopPropagation()
                submitCreate()
              } else if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                // IME 조합 중 Esc 는 조합 취소다 — 입력 줄을 닫지 않는다(F9).
                event.preventDefault()
                event.stopPropagation()
                setCreating(null)
              }
            }}
          />
          {creating.notice === null ? null : (
            <div className="personal-agent-notice" data-agent-create-notice="" role="alert">
              {creating.notice}
            </div>
          )}
        </div>
      )}
      <AgentBlockList input={blockInput} ids={sectionIds ?? agents.map((agent) => agent.agentId)} />
      {onRequestArchive === undefined ? ownArchive.dialog : null}
    </div>
  )
}

function AgentBlock({
  agent,
  rows,
  retained,
  at,
  activeTabId,
  openingAgentId,
  onEnter,
  onClose,
  onNewChat,
  onDismissRetained,
  onArchive,
  menu,
}: {
  agent: AgentHomeRow
  rows: readonly ChatRow[]
  retained: readonly RetainedAgentRow[]
  at: number
  activeTabId: string | null
  openingAgentId: string | null
  onEnter: (tabId: string) => void
  onClose: (tabId: string) => void
  onNewChat: (agentId: string) => void
  onDismissRetained: (paneId: string) => void
  onArchive: () => void
  menu?: AgentRowMenuModel
}): React.JSX.Element {
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const closeMenu = useCallback(() => setMenuAt(null), [])
  // CORR-52 T3 — 막힘 유예 동안은 막히기 전 점(`grace.dot`), 지나면 공유 판정 그대로.
  const shown = rows.map((row): ChatRow => (row.grace !== null && inBlockedGrace({ end: row.grace.until, now: at }) ? { ...row, dot: row.grace.dot } : row))
  const notice = agentToolNotice(agent)
  const label = agentDisplayName(agent)
  const opening = openingAgentId === agent.agentId
  return (
    <div className="personal-agent-block" data-personal-agent={agent.agentId}>
      <div className={`personal-agent-row${menuAt === null ? '' : ' is-menu-open'}`} data-personal-agent-row={agent.agentId} title={agent.home === '' ? undefined : agent.home}>
        <span className="personal-agent-name">{label}</span>
        <span className="personal-agent-tool">{toolLabel(agent)}</span>
        {agent.agentId === DEFAULT_AGENT_ID ? null : (
          <button
            type="button"
            className="personal-agent-icon-button personal-agent-archive"
            data-agent-archive={agent.agentId}
            aria-label={`${ARCHIVE_AGENT_LABEL} — ${label}`}
            title={ARCHIVE_AGENT_LABEL}
            onClick={onArchive}
          >
            <ArchiveIcon />
          </button>
        )}
        {menu === undefined ? null : (
          <button
            type="button"
            className="personal-agent-icon-button personal-agent-menu-toggle"
            data-agent-menu-toggle={agent.agentId}
            aria-label={`에이전트 메뉴 — ${label}`}
            aria-haspopup="menu"
            aria-expanded={menuAt !== null}
            title="더보기"
            onClick={(event) => {
              if (menuAt !== null) {
                setMenuAt(null)
                return
              }
              // 왼쪽 클릭이라 창은 이미 앞이다 — 카드 우클릭 메뉴의 `activateWindow`(#14545) 는 부르지 않는다(지정·그룹 조작의 IPC 는 setUiPrefs 뿐 — A13).
              const rect = event.currentTarget.getBoundingClientRect()
              setMenuAt({ x: rect.left, y: rect.bottom + 2 })
            }}
          >
            <EllipsisIcon className="personal-agent-new-icon" />
          </button>
        )}
      </div>
      {menu === undefined || menuAt === null ? null : <AgentRowMenu agentId={agent.agentId} x={menuAt.x} y={menuAt.y} model={menu} onClose={closeMenu} />}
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
        data-agent-new-chat={agent.agentId}
        aria-label={NEW_CHAT_LABEL}
        aria-busy={opening}
        disabled={openingAgentId !== null}
        onClick={() => onNewChat(agent.agentId)}
      >
        <PlusIcon className="personal-agent-new-icon" />
        <span>{opening ? `${NEW_CHAT_LABEL} 여는 중…` : NEW_CHAT_LABEL}</span>
      </button>
    </div>
  )
}

/** 보관 단추 글리프 — 상자(보관함). 지우기로 읽히는 글리프(⌫·휴지통)를 쓰지 않는다 — 보관은 되돌릴 수 있다(R1-11). */
function ArchiveIcon(): React.JSX.Element {
  return (
    <svg className="personal-agent-new-icon" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="5" rx="1" />
      <path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9" />
      <path d="M10 13h4" />
    </svg>
  )
}

/** 보관 확인 창 (D4·M5⑧·F9) — 기존 확인 창 모양(`RemoveRepoConfirm`). 취소·✕·바깥·Esc 면 IPC 0회. 거절이면 창에 사유를 보이고 그대로 둔다. */
function ArchiveConfirm({
  agent,
  notice,
  busy,
  onConfirm,
  onCancel,
}: {
  agent: AgentHomeRow
  notice: string | null
  busy: boolean
  onConfirm: () => void
  onCancel: () => void
}): React.JSX.Element {
  // Esc 로 닫는다(F9) — 창이 떠 있는 동안만 문서에 단다. 다른 처리기(앱 단축키)로 새지 않게 여기서 멈춘다.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      onCancel()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [onCancel])
  return (
    <div className="modal-scrim" data-modal-scrim onClick={onCancel}>
      <div className="modal modal-confirm" data-agent-archive-confirm={agent.agentId} onClick={(event) => event.stopPropagation()}>
        <div className="modal-head modal-head-plain">
          <h2 className="modal-title">에이전트를 보관할까요?</h2>
          <button className="modal-close" data-agent-archive-close aria-label="닫기" onClick={onCancel}>
            ✕
          </button>
        </div>
        <div className="modal-body">
          <p className="modal-desc">
            <span className="confirm-name">{agentDisplayName(agent)}</span> — 사이드바에서 빠지고, 집 폴더는 지우지 않고 보관 폴더(<code>.archive</code>)로 옮깁니다. 기억 파일은 그대로 남습니다.
          </p>
          <p className="modal-meta-line" data-agent-archive-hint="">
            {archiveRestoreHint(agent.agentId)}
          </p>
        </div>
        {notice === null ? null : (
          <p className="modal-note" data-agent-archive-error="">
            {notice}
          </p>
        )}
        <div className="modal-footer">
          <button className="btn-ghost" data-agent-archive-cancel disabled={busy} onClick={onCancel}>
            취소
          </button>
          <button className="btn-danger" data-agent-archive-ok disabled={busy} onClick={onConfirm}>
            보관
          </button>
        </div>
      </div>
    </div>
  )
}
