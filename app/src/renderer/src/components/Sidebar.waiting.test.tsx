// @vitest-environment happy-dom
// 기다리는 카드 배선 (LIFE-868 C1·C3·C4) — 실제 Sidebar 를 띄워 카드 표지(`data-worktree-waiting`)·「● N 대기」·칩 aria-label 을 본다.
// C4: 같은 Sidebar 에 **새 상태로만** 다시 그린다(클릭·선택 없음) — 질문이 생기면 그 갱신에서 서고, 풀리면 그 갱신에서 사라진다.
// 경로·제목은 가짜다(받은 함 시험 픽스처).
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inboxRows } from '../../../shared/inbox.js'
import { inboxState, NOW, pane, repo, workerLineage, worktree } from '../../../shared/inbox.fixture.js'
import { DEFAULT_SIDEBAR_VIEW } from '../../../shared/sidebar-view.js'
import type { BlockedReason, OrchestrationLineage, PaneRow, WorktreeRow } from '../../../shared/types.js'
import { useManualOrder } from '../hooks/useManualOrder.js'
import type { UnreadView } from '../hooks/useUnread.js'
import type { LifecycleActions } from '../lifecycle-types.js'
import { Sidebar } from './Sidebar.js'

vi.mock('../hooks/useSidebarReorder.js', () => ({
  useSidebarReorder: () => ({ state: null, onRepoMouseDown() {}, onCardMouseDown() {}, onAllCardMouseDown() {} }),
}))

const noop = (): void => {}
const ACTIONS: LifecycleActions = {
  createRow: noop, reopenTab: noop, launchAgent: noop, closeTabs: noop, renameRow: noop, clearRowName: noop, closeWorktree: noop,
  openWorktree: noop, openCreateWorktree: noop, activateWorkspace: noop,
}
const ROOT = '/fx/repo'
const P = `${ROOT}/.wt/p`
const C1 = `${ROOT}/.wt/c1`
const C2 = `${ROOT}/.wt/c2`
const G1 = `${ROOT}/.wt/g1`

const blocked = (id: string, reason: BlockedReason = 'question'): PaneRow =>
  pane(id, 'claude', { agentStatus: 'blocked', agentState: { blockedReason: reason, observedAt: NOW - 1000 } })
const working = (id: string): PaneRow => pane(id, 'claude', { agentStatus: 'working' })

/** 카드 한 장 — 경로·상위·pane(한 pane 한 탭). */
function wt(input: { path: string; parent?: string | null; panes: PaneRow[] }): WorktreeRow {
  const branch = input.path.split('/').at(-1) ?? 'x'
  return { ...worktree({ path: input.path, branch, panes: input.panes }), parentPath: input.parent ?? null }
}

type Props = { rows: WorktreeRow[]; collapse?: string[]; lineage?: OrchestrationLineage; unread?: string[] }

function Harness(props: Props): React.JSX.Element {
  const repos = [repo(props.rows, ROOT)]
  const manual = useManualOrder({ repos, registry: { roots: [ROOT], generation: 1 } })
  const order = props.rows.map((row) => row.path)
  useEffect(() => manual.hydrate({ manualRepoOrder: [ROOT], manualWorktreeOrder: { [ROOT]: order }, manualFlatOrder: order }), [])
  const unread: UnreadView = { worktrees: new Set(), panes: new Set(props.unread ?? []), markRead: noop, markUnread: noop, toggle: noop }
  return (
    <Sidebar
      sidebarRef={{ current: null }}
      width={280}
      state={inboxState({ repos, lineage: props.lineage })}
      activeWorkspaceId={null}
      selectedPane={null}
      selectPane={noop}
      closePane={noop}
      actions={ACTIONS}
      manualOrder={manual.order}
      onReorder={noop}
      view={{ ...DEFAULT_SIDEBAR_VIEW, sortBy: 'manual', groupBy: 'repo' }}
      onChangeView={noop}
      onOpenSearch={noop}
      searchShortcut={null}
      isRepoCollapsed={() => false}
      toggleRepoCollapsed={noop}
      isGroupExpanded={() => false}
      toggleGroupExpanded={noop}
      onAddRepo={noop}
      onRemoveRepo={noop}
      onRefresh={noop}
      groupGlyphOf={() => null}
      onOpenShortcuts={noop}
      onOpenSettings={noop}
      lineageCollapse={{ values: new Set(props.collapse ?? []), loaded: true, toggle: noop, remove: noop }}
      cards={{
        pinned: new Set(),
        deleting: new Set(),
        altHeld: false,
        unread,
        togglePin: noop,
        setMeta: async () => null,
        openDetails: noop,
        requestDelete: noop,
        notify: noop,
        onHoverCard: noop,
        revealRequest: null,
        deleteShortcut: null,
      }}
    />
  )
}

let root: Root
let container: HTMLElement
const show = async (props: Props): Promise<void> => {
  await act(async () => root.render(<Harness {...props} />))
}
const surface = (path: string): Element | null => container.querySelector(`[data-worktree="${path}"] > [data-worktree-card-surface]`)
const waitingCards = (): string[] =>
  [...container.querySelectorAll('[data-worktree-card-surface][data-worktree-waiting]')].map((element) => element.closest('[data-worktree]')?.getAttribute('data-worktree') ?? '')
const tag = (path: string): string | null => container.querySelector(`[data-worktree="${path}"] > [data-worktree-card-surface] [data-lineage-waiting]`)?.textContent ?? null
const chipLabel = (path: string): string | null => container.querySelector(`[data-lineage-toggle="${path}"]`)?.getAttribute('aria-label') ?? null
/** 같은 상태에서 받은 함이 waiting 줄을 내는 worktree — 카드 표지와 대조한다(C1ⓐ). */
const inboxWaiting = (props: Props): string[] =>
  [...new Set(inboxRows({ state: inboxState({ repos: [repo(props.rows, ROOT)], lineage: props.lineage }), unread: new Map() }).flatMap((row) => (row.kind === 'waiting' ? [row.worktreePath] : [])))].sort()

beforeEach(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('corral', { setUiPrefs: () => Promise.resolve() })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe('C1 — 카드 표지는 받은 함 waiting 줄을 worktree 로 모은 것', () => {
  it('질문·로그인 대기 카드에만 표지, 작업 중·워커 질문 카드는 없음 — 받은 함 줄과 같은 집합', async () => {
    const props: Props = {
      rows: [wt({ path: P, panes: [blocked('a')] }), wt({ path: C1, panes: [blocked('b', 'login')] }), wt({ path: C2, panes: [working('c')] }), wt({ path: G1, panes: [blocked('w')] })],
      lineage: workerLineage(['w']),
    }
    await show(props)
    expect(waitingCards().sort()).toEqual([C1, P].sort())
    expect(waitingCards().sort()).toEqual(inboxWaiting(props))
  })
  it('기다리지 않는 카드 표면에는 표지 속성이 없다(옛 카드와 같은 속성 집합)', async () => {
    await show({ rows: [wt({ path: P, panes: [working('a')] })] })
    expect(surface(P)?.hasAttribute('data-worktree-waiting')).toBe(false)
  })
})

describe('C3 — 접힌 상위의 「● N 대기」·aria-label', () => {
  // P ─ C1 ─ G1, P ─ C2
  const tree = (input: { c1: PaneRow[]; c2: PaneRow[]; g1: PaneRow[]; p?: PaneRow[] }): WorktreeRow[] => [
    wt({ path: P, panes: input.p ?? [working('p')] }),
    wt({ path: C1, parent: P, panes: input.c1 }),
    wt({ path: C2, parent: P, panes: input.c2 }),
    wt({ path: G1, parent: C1, panes: input.g1 }),
  ]
  it('접힘 · 손자 기다림 1 + 자식 기다림 1 → 「2 대기」, aria-label 에 대기 수', async () => {
    await show({ rows: tree({ c1: [working('c1')], c2: [blocked('c2')], g1: [blocked('g1')] }), collapse: [P] })
    expect(tag(P)).toBe('2 대기')
    expect(chipLabel(P)).toBe('하위 워크트리 2개 펼치기 · 입력 대기 2개')
    // 후손 카드는 DOM 에 없다 — 표시는 상위 칩만.
    expect(container.querySelector(`[data-worktree="${C2}"]`)).toBeNull()
  })
  it('펼침 → 전파 없음, 후손 카드가 각자 표지', async () => {
    await show({ rows: tree({ c1: [working('c1')], c2: [blocked('c2')], g1: [blocked('g1')] }) })
    expect(tag(P)).toBeNull()
    expect(chipLabel(P)).toBe('하위 워크트리 2개 접기')
    expect(waitingCards().sort()).toEqual([C2, G1].sort())
  })
  it('상위 펼침 · 자식 접힘 · 손자 기다림 → 자식 칩에 「1 대기」, 상위 칩은 없음', async () => {
    await show({ rows: tree({ c1: [working('c1')], c2: [working('c2')], g1: [blocked('g1')] }), collapse: [C1] })
    expect(tag(C1)).toBe('1 대기')
    expect(tag(P)).toBeNull()
  })
  it('상위 자신만 기다림 · 접힘 → 상위 표지, 전파 없음', async () => {
    await show({ rows: tree({ p: [blocked('p')], c1: [working('c1')], c2: [working('c2')], g1: [working('g1')] }), collapse: [P] })
    expect(waitingCards()).toEqual([P])
    expect(tag(P)).toBeNull()
    expect(chipLabel(P)).toBe('하위 워크트리 2개 펼치기')
  })
})

describe('C4 — 요청 없이 상태 발행만으로 서고 사라진다', () => {
  it('같은 Sidebar 에 새 상태로만 다시 그린다: 작업 중 → 질문 대기 → 답함(작업 중)', async () => {
    const rows = (c2: PaneRow): WorktreeRow[] => [wt({ path: P, panes: [working('p')] }), wt({ path: C2, parent: P, panes: [c2] })]
    const steps: { cards: string[]; tag: string | null }[] = []
    for (const c2 of [working('c2'), blocked('c2'), working('c2')]) {
      await show({ rows: rows(c2), collapse: [P] })
      steps.push({ cards: waitingCards(), tag: tag(P) })
    }
    expect(steps).toEqual([
      { cards: [], tag: null },
      { cards: [], tag: '1 대기' },
      { cards: [], tag: null },
    ])
    // 펼친 채 같은 순서 — 카드 표지가 서고 사라진다.
    const open: string[][] = []
    for (const c2 of [working('c2'), blocked('c2'), pane('c2', 'claude', { agentStatus: 'idle' })]) {
      await show({ rows: rows(c2) })
      open.push(waitingCards())
    }
    expect(open).toEqual([[], [C2], []])
  })
})
