// 받은 함의 화면 쪽 (LIFE-853) — 열림·방금 연 줄을 쥐고, 분류(`shared/inbox.ts`)·화면 판정(`inbox-model.ts`)을 잇는다.
// 이동은 기존 `revealPane`(사이드바·팔레트·MRU 와 같은 길), 확인·되돌리기는 안 읽음 장부(`useUnread`)의 함수다 — 새 이동 경로·IPC 없음.
import { useCallback, useMemo, useState } from 'react'
import { inboxRows, type InboxRow } from '../../../shared/inbox.js'
import { livePaneIdsOf } from '../../../shared/sidebar-agents.js'
import type { AppState } from '../../../shared/types.js'
import { clickPlan, inboxView, markAllTargets, type InboxViewRow } from '../inbox-model.js'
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

export function useInbox(input: {
  state: AppState | null
  unread: UnreadLedger
  revealPane: (paneId: string) => void
  activateWorktree: (target: { repoRoot: string; worktreePath: string }) => void
}): Inbox {
  const { state, unread, revealPane, activateWorktree } = input
  const [open, setOpenState] = useState(false)
  const [opened, setOpened] = useState<InboxRow | null>(null)
  const classified = useMemo(() => (state === null ? [] : inboxRows({ state, unread: unread.entries })), [state, unread.entries])
  const live = useMemo(() => livePaneIdsOf(state?.repos ?? []), [state])
  const known = useMemo(() => new Set([...live, ...(state?.retainedAgents ?? []).map((row) => row.paneId)]), [live, state])
  const rows = useMemo(() => inboxView({ rows: classified, opened, known }), [classified, opened, known])

  // 닫으면 방금 연 줄도 지운다(C4 표).
  const setOpen = useCallback((next: boolean) => {
    setOpenState(next)
    if (!next) setOpened(null)
  }, [])
  const pick = useCallback(
    (row: InboxRow) => {
      const worktreePaths = new Set((state?.repos ?? []).flatMap((repo) => repo.worktrees.map((worktree) => worktree.path)))
      const plan = clickPlan({ row, livePaneIds: live, worktreePaths })
      setOpened(row)
      if (plan.acknowledge !== null) unread.acknowledgePane(plan.acknowledge)
      if (plan.kind === 'reveal') revealPane(plan.paneId)
      else if (plan.kind === 'activate') activateWorktree({ repoRoot: plan.repoRoot, worktreePath: plan.worktreePath })
    },
    [state, live, unread, revealPane, activateWorktree],
  )
  const markAllRead = useCallback(() => {
    for (const paneId of markAllTargets(rows)) unread.acknowledgePane(paneId)
  }, [rows, unread])
  const markUnread = useCallback(
    (row: InboxRow) => {
      unread.markPaneUnread({ paneId: row.paneId, worktreePath: row.worktreePath, at: row.at })
      setOpened(null)
    },
    [unread],
  )
  return { open, rows, count: classified.length, setOpen, pick, markAllRead, markUnread }
}
