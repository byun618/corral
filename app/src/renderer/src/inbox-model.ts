// 받은 함 화면 판정 (LIFE-853) — 분류(`shared/inbox.ts`) 출력 위에 「방금 연 줄」 과 누름·모두 읽음의 계획만 얹는다. 순수 함수.
//
// 상태 규칙 (01-criteria 「C4 상태 표」 — coding.md 「무엇이 세우고 무엇만 지우나」):
//   · 줄 누름 → 방금 연 줄을 세운다. 「끝남」 이면 그 pane 만 확인한다(같은 worktree 의 다른 pane 은 그대로)
//   · 방금 연 「끝남」 줄은 확인돼 분류에서 빠져도 다른 줄을 열거나 받은 함을 닫을 때까지 **읽음 표시로** 남는다 — 거기서 「안 읽음으로 표시」
//   · 방금 연 「나를 기다림」 줄은 남기지 않는다 — 그 줄은 상태(대기 풀림)가 지운다
//   · 방금 연 줄의 pane 이 사라지면(살아 있지도, 보존 행도 아니면) 그 갱신에서 빠진다 — 다음 조작을 기다리지 않는다
// 목록은 상태가 올 때마다 분류를 다시 그려 만든다 — 대기 풀림·pane 닫힘·새 완료가 요청 없이 그 갱신에서 반영된다.
import type { InboxResult, InboxRow, InboxWait } from '../../shared/inbox.js'

export type InboxViewRow = {
  row: InboxRow
  /** 방금 연 줄. */
  current: boolean
  /** 확인돼 분류에서 빠졌지만 방금 연 줄이라 남긴 것 — 읽음 표시 + 「안 읽음으로 표시」. */
  read: boolean
}

export function inboxView(input: { rows: readonly InboxRow[]; opened: InboxRow | null; known: ReadonlySet<string> }): InboxViewRow[] {
  const { rows, opened } = input
  const view = rows.map((row) => ({ row, current: opened !== null && row.key === opened.key, read: false }))
  if (opened === null || opened.kind !== 'done' || view.some((item) => item.current) || !input.known.has(opened.paneId)) return view
  // 읽음 표시로 남긴 줄은 끝남 무리의 제 시각 자리에.
  const at = view.findIndex((item) => item.row.kind === 'done' && item.row.at < opened.at)
  const kept = { row: opened, current: true, read: true }
  if (at < 0) return [...view, kept]
  return [...view.slice(0, at), kept, ...view.slice(at)]
}

/** 줄을 눌렀을 때 할 일 — 누른 순간의 상태로 정한다. */
export type InboxClick =
  /** 그 pane 으로 이동 (`revealPane`). */
  | { kind: 'reveal'; paneId: string; acknowledge: string | null }
  /** 없는 pane — 그 worktree 만 활성화(살아 있으면). */
  | { kind: 'activate'; repoRoot: string; worktreePath: string; acknowledge: string }
  /** 없는 pane · worktree 도 없음 — 확인만. */
  | { kind: 'none'; acknowledge: string }

export function clickPlan(input: { row: InboxRow; livePaneIds: ReadonlySet<string>; worktreePaths: ReadonlySet<string> }): InboxClick {
  const { row } = input
  const acknowledge = row.kind === 'done' ? row.paneId : null
  if (input.livePaneIds.has(row.paneId) && !(row.kind === 'done' && row.closed)) return { kind: 'reveal', paneId: row.paneId, acknowledge }
  if (input.worktreePaths.has(row.worktreePath)) return { kind: 'activate', repoRoot: row.repoRoot, worktreePath: row.worktreePath, acknowledge: row.paneId }
  return { kind: 'none', acknowledge: row.paneId }
}

/** 모두 읽음이 확인할 pane — 누른 순간 목록의 「끝남」 줄(읽음 표시로 남긴 줄은 이미 확인됐다). 「나를 기다림」 은 건드리지 않는다. */
export function markAllTargets(view: readonly InboxViewRow[]): string[] {
  return view.filter((item) => item.row.kind === 'done' && !item.read).map((item) => item.row.paneId)
}

export const INBOX_LABEL = '받은 함'
export const INBOX_EMPTY = '확인할 것이 없습니다'
export const INBOX_MARK_ALL = '모두 읽음'
export const INBOX_TODO = '할 일'
export const INBOX_CLOSED = '닫힌 탭'

export const INBOX_WAIT_LABEL: Record<InboxWait, string> = {
  question: '질문',
  permission: '권한 승인',
  login: '로그인 필요',
  trust: '신뢰 확인',
  update: '업데이트 확인',
  other: '막힘',
}

export const INBOX_RESULT_LABEL: Record<InboxResult, string> = {
  completed: '완료',
  failed: '실패',
  interrupted: '중단됨',
}

/** 여는 자리의 접근성 라벨 — 수 포함(C6ⓑ). */
export function inboxButtonLabel(count: number): string {
  return count === 0 ? INBOX_LABEL : `${INBOX_LABEL} ${count}건`
}
