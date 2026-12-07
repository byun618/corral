// 받은 함 화면 판정 (LIFE-853) — 분류(`shared/inbox.ts`) 출력 위에 「방금 연 줄」 과 누름·모두 읽음의 상태 전이만 얹는다. 순수 함수.
//
// 상태 규칙 (01-criteria 「C4 상태 표」 — coding.md 「무엇이 세우고 무엇만 지우나」):
//   · 줄 누름 → 방금 연 줄(pane + 종류)을 세운다. 「끝남」 이면 그 pane 만 확인한다(같은 worktree 의 다른 pane 은 그대로)
//   · 방금 연 「끝남」 줄은 확인돼 분류에서 빠져도 다른 줄을 열거나 받은 함을 닫을 때까지 **읽음 표시로** 남는다 — 거기서 「안 읽음으로 표시」.
//     남긴 줄은 누른 순간의 사본이 아니라 **지금 상태로 다시 그린다**(r1 C) — 보존되며 닫히면 닫힘 줄, 사라지거나 다시 돌기 시작하면 빠진다
//   · 방금 연 「나를 기다림」 줄은 남기지 않는다 — 그 줄은 상태(대기 풀림)가 지운다
//   · 방금 연 줄이 한 번 사라지면 표시를 비운다(`gone`) — 같은 pane 의 다음 줄에 옮겨 붙지 않는다
// 목록은 상태가 올 때마다 분류를 다시 그려 만든다 — 대기 풀림·pane 닫힘·새 완료가 요청 없이 그 갱신에서 반영된다.
// 훅(`useInbox`)은 `inboxSnapshot` 을 그리고 `inboxStep` 이 낸 명령을 그대로 실행할 뿐이다 — 전이는 여기서만 정한다(r1 B).
import { inboxOrder, inboxRows, type InboxInput, type InboxResult, type InboxRow, type InboxWait } from '../../shared/inbox.js'

export type InboxViewRow = {
  row: InboxRow
  /** 방금 연 줄. */
  current: boolean
  /** 확인돼 분류에서 빠졌지만 방금 연 줄이라 남긴 것 — 읽음 표시 + 「안 읽음으로 표시」. */
  read: boolean
}

/** 받은 함 화면 상태 — 열림과 방금 연 줄(pane · 종류 · 눌렀을 때의 줄 시각). */
export type InboxUi = { open: boolean; opened: { paneId: string; kind: InboxRow['kind']; at: number } | null }
export const INBOX_UI: InboxUi = { open: false, opened: null }

/**
 * 지금 그릴 목록·수. `gone` = 방금 연 줄이 이번 상태에 없다 — 훅이 `{ kind: 'gone' }` 으로 표시를 비운다.
 * 수 = 분류된 줄 수(나를 기다림 + 끝남) — 읽음 표시로 남긴 줄은 세지 않는다(C6ⓐ).
 */
export function inboxSnapshot(input: InboxInput & { ui: InboxUi }): { rows: InboxViewRow[]; count: number; gone: boolean } {
  const { ui } = input
  const classified = inboxRows({ state: input.state, unread: input.unread })
  const opened = ui.opened
  const view = classified.map((row) => ({ row, current: opened !== null && row.paneId === opened.paneId && row.kind === opened.kind, read: false }))
  const count = classified.length
  if (opened === null || view.some((item) => item.current)) return { rows: view, count, gone: false }
  if (opened.kind !== 'done') return { rows: view, count, gone: true }
  // 확인된 끝남 줄 — 그 pane 이 아직 안 읽음이라고 치고 지금 상태로 다시 분류한다(보존되면 닫힘 줄, 없거나 돌고 있으면 없음).
  const redrawn = inboxRows({ state: input.state, unread: new Map(input.unread).set(opened.paneId, { at: opened.at }) }).find((row) => row.paneId === opened.paneId && row.kind === 'done')
  if (redrawn === undefined) return { rows: view, count, gone: true }
  // 읽음 표시로 남긴 줄은 끝남 무리의 제 자리에 — 분류 정렬과 같은 키(시각 → key, r2 V).
  const at = view.findIndex((item) => item.row.kind === 'done' && inboxOrder(item.row, redrawn) > 0)
  const kept = { row: redrawn, current: true, read: true }
  return { rows: at < 0 ? [...view, kept] : [...view.slice(0, at), kept, ...view.slice(at)], count, gone: false }
}

/** 줄을 눌렀을 때 할 일 — 누른 순간의 상태로 정한다. 확인은 끝남 줄만(나를 기다림은 상태가 지운다 — r1 J). */
export type InboxClick =
  /** 그 pane 으로 이동 (`revealPane`). */
  | { kind: 'reveal'; paneId: string; acknowledge: string | null }
  /** 없는 pane — 그 worktree 만 활성화(살아 있으면). */
  | { kind: 'activate'; repoRoot: string; worktreePath: string; acknowledge: string | null }
  /** 없는 pane · worktree 도 없음 — 확인만. */
  | { kind: 'none'; acknowledge: string | null }

export function clickPlan(input: { row: InboxRow; livePaneIds: ReadonlySet<string>; worktreePaths: ReadonlySet<string> }): InboxClick {
  const { row } = input
  const acknowledge = row.kind === 'done' ? row.paneId : null
  if (input.livePaneIds.has(row.paneId) && !(row.kind === 'done' && row.closed)) return { kind: 'reveal', paneId: row.paneId, acknowledge }
  if (input.worktreePaths.has(row.worktreePath)) return { kind: 'activate', repoRoot: row.repoRoot, worktreePath: row.worktreePath, acknowledge }
  return { kind: 'none', acknowledge }
}

/** 모두 읽음이 확인할 pane — 누른 순간 목록의 「끝남」 줄(읽음 표시로 남긴 줄은 이미 확인됐다). 「나를 기다림」 은 건드리지 않는다. */
export function markAllTargets(view: readonly InboxViewRow[]): string[] {
  return view.filter((item) => item.row.kind === 'done' && !item.read).map((item) => item.row.paneId)
}

/** 훅이 실행할 일 — 장부 확인·되돌리기와 기존 이동 길. */
export type InboxCommand =
  | { kind: 'acknowledge'; paneId: string }
  | { kind: 'markUnread'; paneId: string; worktreePath: string; at: number }
  | { kind: 'reveal'; paneId: string }
  | { kind: 'activate'; repoRoot: string; worktreePath: string }

export type InboxAction =
  | { kind: 'open' }
  /** 받은 함을 닫음 — 방금 연 줄도 지운다. */
  | { kind: 'close' }
  | { kind: 'pick'; row: InboxRow; livePaneIds: ReadonlySet<string>; worktreePaths: ReadonlySet<string> }
  | { kind: 'markAll'; view: readonly InboxViewRow[] }
  | { kind: 'markUnread'; row: InboxRow }
  /** 방금 연 줄이 사라졌다(`inboxSnapshot().gone`). */
  | { kind: 'gone' }

/** C4 상태 표의 전이 한 곳 — 다음 화면 상태와 실행할 명령. */
export function inboxStep(ui: InboxUi, action: InboxAction): { ui: InboxUi; commands: InboxCommand[] } {
  switch (action.kind) {
    case 'open':
      return { ui: { ...ui, open: true }, commands: [] }
    case 'close':
      return { ui: INBOX_UI, commands: [] }
    case 'pick': {
      const { row } = action
      const plan = clickPlan(action)
      const commands: InboxCommand[] = plan.acknowledge === null ? [] : [{ kind: 'acknowledge', paneId: plan.acknowledge }]
      if (plan.kind === 'reveal') commands.push({ kind: 'reveal', paneId: plan.paneId })
      if (plan.kind === 'activate') commands.push({ kind: 'activate', repoRoot: plan.repoRoot, worktreePath: plan.worktreePath })
      return { ui: { ...ui, opened: { paneId: row.paneId, kind: row.kind, at: row.at } }, commands }
    }
    case 'markAll':
      return { ui, commands: markAllTargets(action.view).map((paneId) => ({ kind: 'acknowledge', paneId })) }
    case 'markUnread':
      return { ui: { ...ui, opened: null }, commands: [{ kind: 'markUnread', paneId: action.row.paneId, worktreePath: action.row.worktreePath, at: action.row.at }] }
    case 'gone':
      return { ui: { ...ui, opened: null }, commands: [] }
  }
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

/** 패널 폭(`inbox.css` `.inbox-panel` 과 같은 값) · 창 가장자리 여백. */
export const INBOX_PANEL_WIDTH = 380
const INBOX_PANEL_GUTTER = 8

/** 패널 자리 — 벨 아래, 왼쪽은 벨에 맞추되 창 안으로 자른다(좁은 창에선 폭이 `100vw - 16px` 로 준다). */
export function inboxPanelAnchor(input: { button: { bottom: number; left: number }; viewport: { width: number } }): { top: number; left: number } {
  const width = Math.min(INBOX_PANEL_WIDTH, input.viewport.width - 2 * INBOX_PANEL_GUTTER)
  const left = Math.max(INBOX_PANEL_GUTTER, Math.min(input.button.left, input.viewport.width - width - INBOX_PANEL_GUTTER))
  return { top: input.button.bottom + 4, left }
}

/** 여는 자리의 접근성 라벨 — 수 포함(C6ⓑ). */
export function inboxButtonLabel(count: number): string {
  return count === 0 ? INBOX_LABEL : `${INBOX_LABEL} ${count}건`
}
