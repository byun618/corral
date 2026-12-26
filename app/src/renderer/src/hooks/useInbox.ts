// 받은 함의 화면 쪽 (LIFE-853) — 화면 상태(열림·방금 연 줄)를 쥐고, `inboxSnapshot` 을 그리고 `inboxStep` 의 명령을 실행한다.
// 전이는 `inbox-model.ts` 한 곳이다(r1 B). 이동은 기존 `revealPane`(사이드바·팔레트·MRU 와 같은 길), 확인·되돌리기는 안 읽음 장부(`useUnread`)의
// 함수다 — 새 이동 경로·IPC 없음.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { InboxInput, InboxRow } from '../../../shared/inbox.js'
import { livePaneIdsOf } from '../../../shared/sidebar-agents.js'
import { INBOX_UI, inboxSnapshot, inboxStep, type InboxAction, type InboxCommand, type InboxUi, type InboxViewRow } from '../inbox-model.js'
import type { UnreadLedger } from './useUnread.js'

export type Inbox = {
  open: boolean
  rows: InboxViewRow[]
  /** 여는 자리의 수 — 받은 함 줄 수(나를 기다림 + 끝남). 읽음 표시로 남긴 줄은 세지 않는다. */
  count: number
  setOpen: (open: boolean) => void
  pick: (row: InboxRow) => void
  markAllRead: () => void
  markUnread: (row: InboxRow) => void
}

/** CORR-57 E6 — `allCount` = 프로필과 무관한 전체 받은 함 줄 수(Dock 배지 — base 의 `count` 와 같은 값). 프로필 거르기가 없으면 `count` 와 같다. */
export type InboxWithTotal = Inbox & { allCount: number }

export function useInbox(input: {
  /** 분류가 읽는 칸 — `AppState` 를 그대로 넘긴다. */
  state: InboxInput['state'] | null
  unread: Pick<UnreadLedger, 'entries' | 'acknowledgePane' | 'markPaneUnread'>
  revealPane: (paneId: string) => void
  activateWorktree: (target: { repoRoot: string; worktreePath: string }) => void
  /**
   * CORR-57 E6 — 활성 프로필의 레포인가. 분류는 전체 state 로 하고(숨은 프로필 줄의 재료·방금 연 줄 판정이 그대로) 보이는 줄·수만 거른다. 없으면 전부.
   */
  isVisible?: (repoRoot: string) => boolean
}): InboxWithTotal {
  const { state, isVisible } = input
  const [ui, setUi] = useState<InboxUi>(INBOX_UI)
  const full = useMemo(() => (state === null ? { rows: [], count: 0, gone: ui.opened !== null } : inboxSnapshot({ state, unread: input.unread.entries, ui })), [state, input.unread.entries, ui])
  const snapshot = useMemo(() => {
    if (isVisible === undefined) return full
    const rows = full.rows.filter((item) => isVisible(item.row.repoRoot))
    return { rows, count: rows.filter((item) => !item.read).length, gone: full.gone }
  }, [full, isVisible])

  // 명령 실행 — 부를 때마다 최신 입력으로(누른 순간의 상태).
  const latest = useRef(input)
  latest.current = input
  const uiRef = useRef(ui)
  uiRef.current = ui
  const run = useCallback((commands: readonly InboxCommand[]) => {
    const { unread, revealPane, activateWorktree } = latest.current
    for (const command of commands) {
      switch (command.kind) {
        case 'acknowledge':
          unread.acknowledgePane(command.paneId)
          break
        case 'markUnread':
          unread.markPaneUnread({ paneId: command.paneId, worktreePath: command.worktreePath, at: command.at })
          break
        case 'reveal':
          revealPane(command.paneId)
          break
        case 'activate':
          activateWorktree({ repoRoot: command.repoRoot, worktreePath: command.worktreePath })
          break
      }
    }
  }, [])
  const dispatch = useCallback(
    (action: InboxAction) => {
      const next = inboxStep(uiRef.current, action)
      uiRef.current = next.ui
      setUi(next.ui)
      run(next.commands)
    },
    [run],
  )

  // 방금 연 줄이 이번 상태에 없다 — 요청 없이 그 갱신에서 표시를 비운다.
  useEffect(() => {
    if (snapshot.gone) dispatch({ kind: 'gone' })
  }, [snapshot.gone, dispatch])

  const rowsRef = useRef(snapshot.rows)
  rowsRef.current = snapshot.rows
  const setOpen = useCallback((open: boolean) => dispatch(open ? { kind: 'open' } : { kind: 'close' }), [dispatch])
  const pick = useCallback(
    (row: InboxRow) => {
      const repos = latest.current.state?.repos ?? []
      dispatch({ kind: 'pick', row, livePaneIds: livePaneIdsOf(repos), worktreePaths: new Set(repos.flatMap((repo) => repo.worktrees.map((worktree) => worktree.path))) })
    },
    [dispatch],
  )
  const markAllRead = useCallback(() => dispatch({ kind: 'markAll', view: rowsRef.current }), [dispatch])
  const markUnread = useCallback((row: InboxRow) => dispatch({ kind: 'markUnread', row }), [dispatch])
  return { open: ui.open, rows: snapshot.rows, count: snapshot.count, allCount: full.count, setOpen, pick, markAllRead, markUnread }
}
