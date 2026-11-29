// 받은 함 (LIFE-853) — 사이드바 머리의 벨 + 수(Q4 (a)), 누르면 그 아래 팝오버 목록. 접힌 떠 있는 머리에서도 같은 버튼이다.
// 레이아웃 기준은 orca Activity 받은 함(행 = 종류 배지·아이콘·제목·worktree·사유/결과·시각, 머리의 「모두 읽음」, 빈 화면)이고
// 그리는 것은 `useInbox` 가 준 줄뿐이다 — 이 파일은 에이전트 상태를 읽지 않는다(C1).
// 줄 꼬리(할 일 배지·사유·시각)는 줄지 않는 칸, 제목·worktree 이름만 줄인다(learnings ui).
// 팝오버는 머리 밖(body)으로 그린다 — 머리가 `overflow: hidden` 이다(`ResourceSegment` 와 같은 길).
// 닫힘: 벨 다시 누름 · Escape(포커스가 패널 안이거나 body 일 때) · 바깥 누름 · 호스트가 inert 가 됨. 패널 안 포커스에서 닫으면 벨로 돌아간다.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { elapsedAgoLabel } from '../../../shared/session-activity.js'
import { AGENT_ICON } from '../../../shared/session-glyphs.js'
import type { Inbox } from '../hooks/useInbox.js'
import { useNowTick } from '../hooks/useNowTick.js'
import { INBOX_CLOSED, INBOX_EMPTY, INBOX_LABEL, INBOX_MARK_ALL, INBOX_RESULT_LABEL, INBOX_TODO, INBOX_WAIT_LABEL, inboxButtonLabel, inboxPanelAnchor, markAllTargets, type InboxViewRow } from '../inbox-model.js'
import { UNREAD_ACTION_LABEL } from '../unread.js'
import { AgentIcon } from './AgentIcon.js'
import './inbox.css'

function BellGlyph(): React.JSX.Element {
  return (
    <svg className="inbox-button-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10.268 21a2 2 0 0 0 3.464 0" />
      <path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326" />
    </svg>
  )
}

// ⌘B 로 머리가 바뀌어 버튼이 새로 마운트될 때, 앞 패널 안에 포커스가 있었으면 새 패널로 넘긴다(r3 Y).
// 앞 버튼이 내려갈 때(패널 DOM 이 빠지기 전) 세우고 새 버튼이 마운트에서 읽고 지운다. 터미널 포커스면 넘길 것이 없다(r2 R 그대로).
let panelFocusHandoff = false

export function InboxButton({ inbox }: { inbox: Inbox }): React.JSX.Element {
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const [anchor, setAnchor] = useState<{ top: number; left: number } | null>(null)
  const { open, setOpen } = inbox

  const close = useCallback(
    (input: { restoreFocus: boolean }) => {
      const inside = panelRef.current?.contains(document.activeElement) === true || document.activeElement === document.body
      setOpen(false)
      if (input.restoreFocus && inside) buttonRef.current?.focus()
    },
    [setOpen],
  )

  // 자리 — 벨 아래, 창 안으로 자른다. 창 크기가 바뀌면 다시 잡는다(r1 I).
  useLayoutEffect(() => {
    if (!open) return
    const place = (): void => {
      const rect = buttonRef.current?.getBoundingClientRect()
      if (rect !== undefined) setAnchor(inboxPanelAnchor({ button: rect, viewport: { width: window.innerWidth } }))
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open])

  // 열리면 패널로 포커스 — 키보드로 연 사람이 그대로 줄을 고른다. **open 이 false → true 로 바뀐 렌더에서만** 세운다(r2 R):
  // 패널이 열린 채 이 버튼이 새로 마운트되면(⌘B 로 펼침·접힘 머리가 바뀜) 터미널 포커스를 가져가지 않는다. 자리를 다시 잡을 때도 안 가져간다.
  const focusOnOpen = useRef(false)
  const wasOpen = useRef(open)
  useEffect(() => {
    if (open && !wasOpen.current) focusOnOpen.current = true
    if (!open) focusOnOpen.current = false
    wasOpen.current = open
  }, [open])
  useLayoutEffect(
    () => () => {
      panelFocusHandoff = panelRef.current?.contains(document.activeElement) === true
    },
    [],
  )
  useEffect(() => {
    if (panelFocusHandoff && open) focusOnOpen.current = true
    panelFocusHandoff = false
    // 마운트 때 한 번만 — 그 뒤 open 전이는 위 효과가 본다.
  }, [])
  useEffect(() => {
    if (!focusOnOpen.current || anchor === null) return
    focusOnOpen.current = false
    panelRef.current?.focus()
  }, [anchor])

  // 포커스가 있던 줄이 요청 없이 빠지면(포커스가 body 로 떨어짐) 이웃 줄로, 없으면 패널로(r1 O — `ResourceSegment` 와 같은 규칙).
  const focusedRow = useRef<number | null>(null)
  useEffect(() => {
    if (!open || focusedRow.current === null || document.activeElement !== document.body) return
    const lines = panelRef.current?.querySelectorAll<HTMLButtonElement>('.inbox-row-main') ?? []
    const next = lines[Math.min(focusedRow.current, lines.length - 1)]
    if (next !== undefined) next.focus()
    else panelRef.current?.focus()
  }, [open, inbox.rows])

  useEffect(() => {
    if (!open) return
    // 포커스가 body 로 떨어진 Escape 는 창에서 받는다. 다른 곳(터미널·팔레트)의 Escape 는 건드리지 않는다.
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.isComposing) return
      if (document.activeElement !== null && document.activeElement !== document.body) return
      event.preventDefault()
      close({ restoreFocus: true })
    }
    const onDown = (event: MouseEvent): void => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (panelRef.current?.contains(target) === true || buttonRef.current?.contains(target) === true) return
      close({ restoreFocus: false })
    }
    // 팔레트·빠른 열기가 머리를 inert 로 덮으면 닫는다 — 포커스는 그 UI 가 가져간다.
    const check = (): void => {
      if (buttonRef.current?.closest('[inert]') != null) close({ restoreFocus: false })
    }
    const observer = new MutationObserver(check)
    observer.observe(document.body, { attributes: true, attributeFilter: ['inert'], subtree: true })
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('mousedown', onDown, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('mousedown', onDown, true)
    }
  }, [open, close])

  const label = inboxButtonLabel(inbox.count)
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`inbox-button${open ? ' is-open' : ''}`}
        data-inbox-button=""
        data-inbox-count={inbox.count}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={label}
        onClick={() => (open ? close({ restoreFocus: true }) : setOpen(true))}
      >
        <BellGlyph />
        {inbox.count === 0 ? null : <span className="inbox-button-count" data-inbox-badge="">{inbox.count > 99 ? '99+' : inbox.count}</span>}
      </button>
      {open && anchor !== null
        ? createPortal(
            <div
              ref={panelRef}
              className="inbox-panel"
              data-inbox-panel=""
              role="dialog"
              aria-label={INBOX_LABEL}
              tabIndex={-1}
              style={{ top: anchor.top, left: anchor.left }}
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
                event.preventDefault()
                event.stopPropagation()
                close({ restoreFocus: true })
              }}
            >
              <div className="inbox-panel-head">
                <span className="inbox-panel-title">{INBOX_LABEL}</span>
                <button type="button" className="inbox-mark-all" data-inbox-mark-all="" disabled={markAllTargets(inbox.rows).length === 0} onClick={inbox.markAllRead}>
                  {INBOX_MARK_ALL}
                </button>
              </div>
              {inbox.rows.length === 0 ? (
                <div className="inbox-empty" data-inbox-empty="">{INBOX_EMPTY}</div>
              ) : (
                <InboxList inbox={inbox} onFocusRow={(index) => (focusedRow.current = index)} />
              )}
            </div>,
            document.body,
          )
        : null}
    </>
  )
}

// 줄 시각 — 30초 시계(r1 G — 사이드바 `SessionRow` 와 같은 꼴·같은 주기). 패널이 열린 동안만 마운트돼 그동안만 돈다(r3 AA).
function InboxList({ inbox, onFocusRow }: { inbox: Inbox; onFocusRow: (index: number) => void }): React.JSX.Element {
  const now = useNowTick()
  return (
    <ul className="inbox-list" data-inbox-list="">
      {inbox.rows.map((item, index) => (
        <InboxLine key={item.row.key} item={item} inbox={inbox} now={now} onFocus={() => onFocusRow(index)} />
      ))}
    </ul>
  )
}

function InboxLine({ item, inbox, now, onFocus }: { item: InboxViewRow; inbox: Inbox; now: number; onFocus: () => void }): React.JSX.Element {
  const { row } = item
  const time = elapsedAgoLabel({ at: row.at, now })
  const note = row.kind === 'waiting' ? INBOX_WAIT_LABEL[row.wait] : INBOX_RESULT_LABEL[row.result]
  const closed = row.kind === 'done' && row.closed
  const classes = ['inbox-row', `is-${row.kind}`, item.current ? 'is-current' : '', item.read ? 'is-read' : '', closed ? 'is-closed' : '']
  return (
    <li className={classes.filter((name) => name.length > 0).join(' ')} data-inbox-row={row.key} data-inbox-kind={row.kind} data-inbox-read={item.read ? 'true' : undefined}>
      <button type="button" className="inbox-row-main" onFocus={onFocus} onClick={() => inbox.pick(row)}>
        <span className="inbox-row-line1">
          <span className="inbox-row-icon">{row.agent === null ? null : <AgentIcon kind={row.agent} glyph={AGENT_ICON[row.agent].glyph} />}</span>
          <span className="inbox-row-title">{row.title}</span>
          <span className="inbox-row-tail">
            {row.kind === 'waiting' ? <span className="inbox-row-todo" data-inbox-todo="">{INBOX_TODO}</span> : null}
            <span className={`inbox-row-note${row.kind === 'done' ? ` is-${row.result}` : ''}`}>{note}</span>
            {time === null ? null : <span className="inbox-row-time">{time}</span>}
          </span>
        </span>
        <span className="inbox-row-line2">
          <span className="inbox-row-worktree">{row.worktreeName}</span>
          {closed ? <span className="inbox-row-closed">{INBOX_CLOSED}</span> : null}
        </span>
      </button>
      {item.read ? (
        <button type="button" className="inbox-row-unread" data-inbox-mark-unread="" onClick={() => inbox.markUnread(row)}>
          {UNREAD_ACTION_LABEL.unread}
        </button>
      ) : null}
    </li>
  )
}
