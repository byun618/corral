// 받은 함 (LIFE-853) — C2 안 읽음과 한 규칙 · C3 모두 읽음 · C4 누르면 이동(상태 표) · C5 닫힌 pane · C6ⓑ 라벨 · 「요청 없이 상태가 오갔다」 장면.
// 상태 묶음 → `observationsOf` → `ingest`(사이드바와 같은 장부) → `inboxRows` → `inboxView` 를 그대로 밟는다 — 화면이 하는 순서다.
import { describe, expect, it } from 'vitest'
import { inboxRows, type InboxRow } from '../../shared/inbox.js'
import { inboxState, NOW, pane, repo, retained, unreadOf as entriesOf, workerLineage, worktree } from '../../shared/inbox.fixture.js'
import type { AgentStatus, PaneRow, RepoRow } from '../../shared/types.js'
import { observationsOf } from './hooks/useUnread.js'
import { clickPlan, inboxButtonLabel, inboxPanelAnchor, inboxSnapshot, inboxStep, INBOX_UI, markAllTargets, type InboxCommand, type InboxUi, type InboxViewRow } from './inbox-model.js'
import { acknowledgeInput, acknowledgePane, acknowledgeWatched, EMPTY_UNREAD, ingest, markPaneUnread, markRead, type UnreadModel, type Watched } from './unread.js'

const A = '/fx/repo/.wt/a'
const B = '/fx/repo/.wt/b'

/** 이력이 있는 pane — `steps` 는 오래된 것부터 [상태, 진입 시각], 마지막이 지금 상태. */
function timeline(id: string, agent: string | null, steps: Array<[AgentStatus, number]>, spec: Parameters<typeof pane>[2] = {}): PaneRow {
  const ordered = steps.map(([status, observedAt]) => ({ status, observedAt, observedVia: 'event' as const }))
  const now = ordered[ordered.length - 1]
  if (now === undefined) throw new Error('빈 이력')
  return pane(id, agent, { ...spec, agentStatus: now.status, agentState: { observedAt: now.observedAt, history: ordered.slice(0, -1).reverse(), ...spec.agentState } })
}

type World = { repos: RepoRow[]; retainedPanes?: Parameters<typeof inboxState>[0]['retained']; lineage?: Parameters<typeof inboxState>[0]['lineage'] }

function stateOf(world: World): ReturnType<typeof inboxState> {
  return inboxState({ repos: world.repos, retained: world.retainedPanes, lineage: world.lineage })
}

/** 화면이 상태 묶음 하나를 받는 순서 — 장부 갱신(보고 있음 자동 확인 포함). */
function feed(model: UnreadModel, world: World, watched: Watched = null): UnreadModel {
  const state = stateOf(world)
  return ingest(model, {
    panes: observationsOf({ repos: state.repos, integrations: state.integrations }),
    retainedPaneIds: new Set(state.retainedAgents.map((row) => row.paneId)),
    repos: state.repos.map((row) => ({ root: row.root, error: false, worktreePaths: row.worktrees.map((tree) => tree.path) })),
    activeWorktree: A,
    attentive: watched !== null,
    watched,
  })
}

const rowsOf = (model: UnreadModel, world: World): InboxRow[] => inboxRows({ state: stateOf(world), unread: model.panes })
const doneSet = (rows: readonly InboxRow[]): string[] => rows.filter((row) => row.kind === 'done').map((row) => row.paneId).sort()
const two = (a: PaneRow[], b: PaneRow[] = []): RepoRow[] => [repo([worktree({ path: A, branch: 'a', panes: a }), worktree({ path: B, branch: 'b', panes: b })])]

describe('C2ⓐ 끝남 집합 = 장부 panes − 워커 − 나를 기다림 − working (열거 픽스처 12건)', () => {
  const q = (id: string): PaneRow => pane(id, 'claude', { agentStatus: 'blocked', agentState: { blockedReason: 'question' } })
  const l = (id: string): PaneRow => pane(id, 'claude', { agentStatus: 'blocked', agentState: { blockedReason: 'login' } })
  const w = (id: string): PaneRow => pane(id, 'claude', { agentStatus: 'working' })
  const i = (id: string, agent: string | null = 'claude'): PaneRow => pane(id, agent, { agentStatus: 'idle' })
  const d = (id: string): PaneRow => pane(id, 'codex', { agentStatus: 'done' })
  const cases: { name: string; world: World; unread: string[]; workers?: string[] }[] = [
    { name: '빈 장부', world: { repos: two([i('a'), d('b')]) }, unread: [] },
    { name: 'idle 하나', world: { repos: two([i('a')]) }, unread: ['a'] },
    { name: 'done·idle 섞임, 두 worktree', world: { repos: two([i('a'), d('b')], [i('c')]) }, unread: ['a', 'b', 'c'] },
    { name: '질문 대기가 장부에도 있음', world: { repos: two([q('a'), i('b')]) }, unread: ['a', 'b'] },
    { name: '로그인 막힘이 장부에도 있음', world: { repos: two([l('a')], [i('b')]) }, unread: ['a', 'b'] },
    { name: 'working 이 장부에 있음(새 턴 시작)', world: { repos: two([w('a'), i('b')]) }, unread: ['a', 'b'] },
    { name: '워커 idle 이 장부에 있음', world: { repos: two([i('a'), i('b')]), lineage: workerLineage(['a']) }, unread: ['a', 'b'], workers: ['a'] },
    { name: '워커 질문 대기', world: { repos: two([q('a'), i('b')]), lineage: workerLineage(['a']) }, unread: ['b'], workers: ['a'] },
    { name: '계보 unavailable', world: { repos: two([i('a'), i('b')]), lineage: { state: 'unavailable', reason: 'unobserved' } }, unread: ['a', 'b'] },
    { name: '보존 행 안 읽음', world: { repos: two([i('a')]), retainedPanes: [retained('r', { cwd: B, at: NOW - 10 })] }, unread: ['a', 'r'] },
    { name: '셸 pane 안 읽음', world: { repos: two([i('s', null), i('a')]) }, unread: ['s'] },
    { name: '전부 섞임', world: { repos: two([q('a'), w('b'), i('c'), d('e')], [l('f'), i('g', null)]), lineage: workerLineage(['e']), retainedPanes: [retained('r', { cwd: A, at: NOW - 10 })] }, unread: ['a', 'b', 'c', 'e', 'f', 'g', 'r'], workers: ['e'] },
  ]
  for (const item of cases) {
    it(item.name, () => {
      const unread = entriesOf(Object.fromEntries(item.unread.map((id, index) => [id, NOW - index])))
      const rows = inboxRows({ state: stateOf(item.world), unread })
      const all = item.world.repos.flatMap((row) => row.worktrees.flatMap((tree) => (tree.workspace?.tabs ?? []).flatMap((tab) => tab.panes)))
      const status = new Map(all.map((row) => [row.paneId, row.agentStatus]))
      // 기대값은 입력(상태·계보)에서만 계산한다 — 분류 결과를 다시 쓰지 않는다(r1 L). 픽스처의 막힘은 전부 에이전트 pane 이라 나를 기다림 = blocked.
      const workers = new Set(item.workers ?? [])
      const expected = item.unread.filter((id) => !workers.has(id) && status.get(id) !== 'working' && status.get(id) !== 'blocked').sort()
      expect(doneSet(rows)).toEqual(expected)
      const waitingExpected = all.filter((row) => row.agentStatus === 'blocked' && !workers.has(row.paneId)).map((row) => row.paneId).sort()
      expect(rows.filter((row) => row.kind === 'waiting').map((row) => row.paneId).sort()).toEqual(waitingExpected)
    })
  }
  it('열거 픽스처 수 ≥ 10', () => expect(cases.length).toBeGreaterThanOrEqual(10))
})

describe('C2ⓑ~ⓓ 장부 규칙이 받은 함에도 그대로', () => {
  it('ⓑ 기동 반짝임(unknown → working → idle + 발화 없음)은 받은 함에도 안 선다 — 양성 대조: 발화가 있으면 선다', () => {
    const flash = (prompt: string | null): World => ({
      repos: two([timeline('c', 'claude', [['unknown', 100], ['working', 200], ['idle', 300]], { agentSession: { kind: 'id', agent: 'claude', source: 'herdr', id: 's1' }, digest: { firstPrompt: prompt, lastPrompt: prompt, activity: { state: 'none' } } })]),
    })
    const start: World = { repos: two([timeline('c', 'claude', [['unknown', 100]], { agentSession: { kind: 'id', agent: 'claude', source: 'herdr', id: 's1' }, digest: { activity: { state: 'none' } } })]) }
    const first = feed(EMPTY_UNREAD, start)
    expect(rowsOf(feed(first, flash(null)), flash(null))).toEqual([])
    expect(doneSet(rowsOf(feed(first, flash('일 해 줘')), flash('일 해 줘')))).toEqual(['c'])
  })
  it('ⓒ 보고 있던 pane 의 완료는 안 선다 — 보고 있지 않은 pane 은 선다', () => {
    const start: World = { repos: two([timeline('v', 'claude', [['working', 100]]), timeline('o', 'claude', [['working', 100]])]) }
    const end: World = { repos: two([timeline('v', 'claude', [['working', 100], ['idle', 300]]), timeline('o', 'claude', [['working', 100], ['idle', 300]])]) }
    const model = feed(feed(EMPTY_UNREAD, start, { paneId: 'v', since: 50 }), end, { paneId: 'v', since: 50 })
    expect(doneSet(rowsOf(model, end))).toEqual(['o'])
  })
  it('ⓓ 재시작 뒤 처음 보는 done 은 사이드바와 같이 선다(벨 없음 그대로)', () => {
    const world: World = { repos: two([pane('d', 'claude', { agentStatus: 'done' }), pane('i', 'claude', { agentStatus: 'idle' })]) }
    const model = feed(EMPTY_UNREAD, world)
    expect(doneSet(rowsOf(model, world))).toEqual(['d'])
    expect([...model.panes.keys()]).toEqual(['d'])
    expect([...model.worktrees]).toEqual([])
  })
})

/** 장부 하나에 pane 안 읽음을 직접 넣는다 — 확인·모두 읽음 시험의 출발점. */
function ledger(entries: Record<string, string>, bells: string[] = []): UnreadModel {
  return { ...EMPTY_UNREAD, initialized: true, panes: new Map(Object.entries(entries).map(([paneId, worktreePath], index) => [paneId, { worktreePath, at: NOW - index }])), worktrees: new Set(bells) }
}
const uiOf = (opened: InboxRow | null): InboxUi => ({ open: true, opened: opened === null ? null : { paneId: opened.paneId, kind: opened.kind, at: opened.at } })
const snap = (model: UnreadModel, world: World, opened: InboxRow | null = null): ReturnType<typeof inboxSnapshot> => inboxSnapshot({ state: stateOf(world), unread: model.panes, ui: uiOf(opened) })
const view = (model: UnreadModel, world: World, opened: InboxRow | null = null): InboxViewRow[] => snap(model, world, opened).rows
const markAll = (model: UnreadModel, rows: readonly InboxViewRow[]): UnreadModel => markAllTargets(rows).reduce(acknowledgePane, model)

describe('C3 모두 읽음', () => {
  const world: World = {
    repos: two([pane('a1', 'claude', { agentStatus: 'idle' }), pane('a2', 'claude', { agentStatus: 'blocked', agentState: { blockedReason: 'question' } }), pane('wk', 'claude', { agentStatus: 'idle' })], [pane('b1', 'claude', { agentStatus: 'idle' })]),
    lineage: workerLineage(['wk']),
  }
  it('ⓐ 끝남 줄 전부 확인 — 굵기 꺼짐, 남은 안 읽음 없는 worktree 벨 꺼짐, 워커 pane 안 읽음은 그대로(그 worktree 벨도 남는다)', () => {
    const model = markAll(ledger({ a1: A, wk: A, b1: B }, [A, B]), view(ledger({ a1: A, wk: A, b1: B }, [A, B]), world))
    expect([...model.panes.keys()]).toEqual(['wk'])
    expect([...model.worktrees]).toEqual([A])
  })
  it('ⓐ markRead 와 같은 결과 — 워커가 없는 worktree', () => {
    const start = ledger({ b1: B }, [B])
    expect(markAll(start, view(start, world))).toEqual(markRead(start, B))
  })
  it('ⓑ 나를 기다림 줄은 그대로 남는다', () => {
    const start = ledger({ a1: A, b1: B, a2: A })
    const after = markAll(start, view(start, world))
    expect(view(after, world).map((item) => [item.row.paneId, item.row.kind])).toEqual([['a2', 'waiting']])
  })
  it('ⓒ 끝남 줄이 0 이면 대상 0(비활성)', () => {
    expect(markAllTargets(view(ledger({}), world))).toEqual([])
    expect(markAllTargets(view(ledger({ wk: A }), world))).toEqual([])
  })
})

describe('C4 누르면 이동 — 상태 표', () => {
  const world: World = { repos: two([pane('a1', 'claude', { agentStatus: 'idle' }), pane('a2', 'claude', { agentStatus: 'idle' }), pane('q', 'claude', { agentStatus: 'blocked', agentState: { blockedReason: 'permission' } })], [pane('b1', 'claude', { agentStatus: 'idle' })]) }
  const live = new Set(['a1', 'a2', 'q', 'b1'])
  const paths = new Set([A, B])
  const find = (rows: readonly InboxViewRow[], paneId: string): InboxRow => {
    const found = rows.find((item) => item.row.paneId === paneId)
    if (found === undefined) throw new Error(`줄 없음: ${paneId}`)
    return found.row
  }
  it('ⓐ 끝남 줄 누름 → revealPane 으로 그 pane · ⓑ 그 pane 만 확인(같은 worktree 의 다른 안 읽음은 남는다, 벨도 남는다)', () => {
    const start = ledger({ a1: A, a2: A, b1: B }, [A, B])
    const row = find(view(start, world), 'a1')
    const plan = clickPlan({ row, livePaneIds: live, worktreePaths: paths })
    expect(plan).toEqual({ kind: 'reveal', paneId: 'a1', acknowledge: 'a1' })
    const after = acknowledgePane(start, 'a1')
    expect([...after.panes.keys()].sort()).toEqual(['a2', 'b1'])
    expect([...after.worktrees].sort()).toEqual([A, B])
    // 마지막 안 읽음이 확인되면 그 worktree 벨도 꺼진다(보고 있음 자동 확인과 같은 규칙).
    expect([...acknowledgePane(after, 'a2').worktrees]).toEqual([B])
  })
  it('나를 기다림 줄 누름 → 이동, 확인할 것 없음(줄은 상태가 지운다)', () => {
    const start = ledger({ q: A })
    const row = find(view(start, world), 'q')
    expect(clickPlan({ row, livePaneIds: live, worktreePaths: paths })).toEqual({ kind: 'reveal', paneId: 'q', acknowledge: null })
    expect(view(start, world, row).map((item) => [item.row.paneId, item.current, item.read])).toEqual([['q', true, false]])
  })
  it('ⓒ 방금 연 끝남 줄은 확인된 뒤에도 읽음 표시로 남는다 → 「안 읽음으로 표시」 로 다시 안 읽음(굵기·벨)', () => {
    const start = ledger({ a1: A, b1: B }, [A, B])
    const row = find(view(start, world), 'a1')
    const read = acknowledgePane(start, 'a1')
    // 끝남 무리의 제 시각 자리(a1 이 b1 보다 최신)에 읽음 표시로. 나를 기다림(q)은 늘 위.
    expect(view(read, world, row).map((item) => [item.row.paneId, item.read])).toEqual([
      ['q', false],
      ['a1', true],
      ['b1', false],
    ])
    expect([...read.worktrees]).toEqual([B])
    const back = markPaneUnread(read, { paneId: 'a1', worktreePath: A, at: row.at, now: NOW + 10 })
    expect(back.panes.get('a1')).toEqual({ worktreePath: A, at: row.at, markedAt: NOW + 10 })
    expect([...back.worktrees].sort()).toEqual([A, B])
    // 되돌린 뒤 방금 연 줄 표시는 지운다(opened = null) — 보통 안 읽음 줄.
    expect(view(back, world, null).map((item) => [item.row.paneId, item.read])).toEqual([
      ['q', false],
      ['a1', false],
      ['b1', false],
    ])
  })
  it('「안 읽음으로 표시」 한 pane 을 보고 있는 중이면 그 보기로는 확인되지 않는다 — 떠났다 다시 보거나 입력하면 확인된다', () => {
    const watched = { paneId: 'a1', since: NOW + 5 }
    const back = markPaneUnread(ledger({}), { paneId: 'a1', worktreePath: A, at: NOW - 100, now: NOW + 10 })
    // 같은 보기로 상태 묶음이 여러 번 와도(요청 없이) 남는다.
    const kept = feed(feed(back, world, watched), world, watched)
    expect([...kept.panes.keys()]).toEqual(['a1'])
    expect([...kept.worktrees]).toEqual([A])
    // 다른 pane 으로 갔다가 돌아온 새 보기 — 확인된다.
    expect([...acknowledgeWatched(kept, { paneId: 'a1', since: NOW + 20 }).panes.keys()]).toEqual([])
    expect([...acknowledgeInput(kept, { paneId: 'a1', worktreePath: A }).panes.keys()]).toEqual([])
  })
  it('다른 줄을 엶 · 받은 함을 닫음 → 앞의 방금 연 줄이 빠진다', () => {
    const start = ledger({ a1: A, b1: B })
    const first = find(view(start, world), 'a1')
    const afterFirst = acknowledgePane(start, 'a1')
    const second = find(view(afterFirst, world, first), 'b1')
    const afterSecond = acknowledgePane(afterFirst, 'b1')
    expect(view(afterSecond, world, second).map((item) => [item.row.paneId, item.read])).toEqual([
      ['q', false],
      ['b1', true],
    ])
    expect(view(afterSecond, world, null).map((item) => item.row.paneId)).toEqual(['q'])
  })
  it('누른 순간 그 pane 이 이미 없다 → 없는 pane 으로 가지 않고 그 worktree 만 활성화', () => {
    const row = find(view(ledger({ a1: A }), world), 'a1')
    expect(clickPlan({ row, livePaneIds: new Set(), worktreePaths: paths })).toEqual({ kind: 'activate', repoRoot: '/fx/repo', worktreePath: A, acknowledge: 'a1' })
  })
})

describe('C5 닫힌 pane', () => {
  const world: World = { repos: two([pane('a1', 'claude', { agentStatus: 'idle' })]), retainedPanes: [retained('r', { cwd: B, at: NOW - 50 })] }
  it('ⓐ 보존 행의 안 읽음 완료 → 끝남(닫힘) 줄', () => {
    expect(view(ledger({ r: B }), world).map((item) => [item.row.key, item.row.kind === 'done' && item.row.closed])).toEqual([['retained:r', true]])
  })
  it('ⓑ 닫힌 줄 누름 → pane 으로 가지 않는다 — 그 줄 확인 + 살아 있는 worktree 만 활성화 · worktree 도 없으면 확인만', () => {
    const row = view(ledger({ r: B }), world)[0]?.row
    if (row === undefined) throw new Error('줄 없음')
    expect(clickPlan({ row, livePaneIds: new Set(['a1']), worktreePaths: new Set([A, B]) })).toEqual({ kind: 'activate', repoRoot: '/fx/repo', worktreePath: B, acknowledge: 'r' })
    expect(clickPlan({ row, livePaneIds: new Set(['a1']), worktreePaths: new Set([A]) })).toEqual({ kind: 'none', acknowledge: 'r' })
  })
  it('ⓒ 받은 함을 연 채 대상 pane 이 닫히면(요청 없이) 그 갱신에서 닫힘 줄로 바뀐다', () => {
    const open: World = { repos: two([pane('a1', 'claude', { agentStatus: 'idle' })], [pane('x', 'claude', { agentStatus: 'idle' })]) }
    const closed: World = { repos: two([pane('a1', 'claude', { agentStatus: 'idle' })], []), retainedPanes: [retained('x', { cwd: B, at: NOW - 5 })] }
    const model = ledger({ x: B })
    expect(view(model, open).map((item) => item.row.key)).toEqual(['x'])
    const next = feed(model, closed)
    expect(view(next, closed).map((item) => [item.row.key, item.row.kind === 'done' && item.row.closed])).toEqual([['retained:x', true]])
  })
  it('ⓒ 보존되지 않고 닫히면 그 갱신에서 빠진다 — 방금 연 줄(읽음 표시)도', () => {
    const open: World = { repos: two([pane('a1', 'claude', { agentStatus: 'idle' })], [pane('x', 'claude', { agentStatus: 'idle' })]) }
    const gone: World = { repos: two([pane('a1', 'claude', { agentStatus: 'idle' })], []) }
    const row = view(ledger({ x: B }), open)[0]?.row ?? null
    const read = acknowledgePane(ledger({ x: B }), 'x')
    expect(view(read, open, row).map((item) => item.row.key)).toEqual(['x'])
    expect(view(feed(read, gone), gone, row)).toEqual([])
    expect(view(feed(ledger({ x: B }), gone), gone)).toEqual([])
  })
  it('ⓓ worktree 가 사라지면 그 줄도 빠진다(장부 정리 규칙 그대로)', () => {
    const before: World = { repos: two([pane('a1', 'claude', { agentStatus: 'idle' })], [pane('x', 'claude', { agentStatus: 'idle' })]) }
    const after: World = { repos: [repo([worktree({ path: A, branch: 'a', panes: [pane('a1', 'claude', { agentStatus: 'idle' })] })])] }
    const model = feed(ledger({ x: B }, [B]), before)
    expect(view(model, before).map((item) => item.row.paneId)).toEqual(['x'])
    const next = feed(model, after)
    expect(view(next, after)).toEqual([])
    expect([...next.worktrees]).toEqual([])
  })
})

describe('요청 없이 상태가 오갔다 — 받은 함을 연 채 다음 조작 없이 목록이 바뀐다', () => {
  it('① 대기 풀림 ② pane 닫힘 ③ 새 완료(보고 있지 않은 pane)', () => {
    const t0: World = { repos: two([timeline('q', 'claude', [['blocked', 100]], { agentState: { blockedReason: 'question' } }), timeline('c', 'claude', [['working', 100]])], [timeline('n', 'claude', [['working', 100]])]) }
    let model = feed(feed(EMPTY_UNREAD, t0), t0)
    const opened = view(model, t0)[0]?.row ?? null
    expect(view(model, t0, opened).map((item) => [item.row.paneId, item.row.kind, item.current])).toEqual([['q', 'waiting', true]])
    // ① 질문에 답해 대기가 풀림(사람이 터미널에서 답했다 — 받은 함은 조작하지 않았다).
    const t1: World = { repos: two([timeline('q', 'claude', [['blocked', 100], ['working', 200]]), timeline('c', 'claude', [['working', 100]])], [timeline('n', 'claude', [['working', 100]])]) }
    model = feed(model, t1)
    expect(view(model, t1, opened)).toEqual([])
    // ③ 보고 있지 않은 pane 의 새 완료.
    const t2: World = { repos: two([timeline('q', 'claude', [['blocked', 100], ['working', 200]]), timeline('c', 'claude', [['working', 100], ['idle', 300]])], [timeline('n', 'claude', [['working', 100], ['idle', 310]])]) }
    model = feed(model, t2, { paneId: 'q', since: 50 })
    expect(view(model, t2, opened).map((item) => item.row.paneId)).toEqual(['n', 'c'])
    // ② pane 닫힘(보존 없이).
    const t3: World = { repos: two([timeline('q', 'claude', [['blocked', 100], ['working', 200]])], [timeline('n', 'claude', [['working', 100], ['idle', 310]])]) }
    model = feed(model, t3, { paneId: 'q', since: 50 })
    expect(view(model, t3, opened).map((item) => item.row.paneId)).toEqual(['n'])
  })
})

describe('C6ⓑ 여는 자리 접근성 라벨', () => {
  it('수를 담는다 — 0 이면 수 없음', () => {
    expect(inboxButtonLabel(0)).toBe('받은 함')
    expect(inboxButtonLabel(3)).toBe('받은 함 3건')
  })
})

describe('(r1 C) 방금 연 끝남 줄은 지금 상태로 다시 그린다', () => {
  const open: World = { repos: two([pane('a1', 'claude', { agentStatus: 'idle' })], [pane('x', 'claude', { agentStatus: 'idle', digest: { providerTitle: '처음 제목' } })]) }
  const opened = (): InboxRow => {
    const row = view(ledger({ x: B }), open)[0]?.row
    if (row === undefined) throw new Error('줄 없음')
    return row
  }
  it('누른 뒤 그 pane 이 보존되며 닫힘 → 같은 갱신에서 닫힘 줄(읽음 표시)', () => {
    const row = opened()
    const closed: World = { repos: two([pane('a1', 'claude', { agentStatus: 'idle' })], []), retainedPanes: [retained('x', { cwd: B, at: NOW - 5 })] }
    const read = feed(acknowledgePane(ledger({ x: B }), 'x'), closed)
    const shot = snap(read, closed, row)
    expect(shot.rows.map((item) => [item.row.key, item.row.kind === 'done' && item.row.closed, item.read, item.current])).toEqual([['retained:x', true, true, true]])
    expect(shot.gone).toBe(false)
  })
  it('제목이 바뀌면 남긴 줄도 지금 제목', () => {
    const row = opened()
    const renamed: World = { repos: two([pane('a1', 'claude', { agentStatus: 'idle' })], [pane('x', 'claude', { agentStatus: 'idle', digest: { providerTitle: '바뀐 제목' } })]) }
    expect(view(acknowledgePane(ledger({ x: B }), 'x'), renamed, row).map((item) => [item.row.title, item.read])).toEqual([['바뀐 제목', true]])
  })
  it('남긴 줄의 pane 이 다시 돌기 시작 → 빠지고 gone(표시를 비운다)', () => {
    const row = opened()
    const running: World = { repos: two([pane('a1', 'claude', { agentStatus: 'idle' })], [pane('x', 'claude', { agentStatus: 'working' })]) }
    const shot = snap(acknowledgePane(ledger({ x: B }), 'x'), running, row)
    expect(shot.rows).toEqual([])
    expect(shot.gone).toBe(true)
  })
  it('방금 연 나를 기다림 줄의 대기가 풀리면 gone — 비운 뒤 같은 pane 의 새 끝남 줄은 방금 연 줄이 아니다', () => {
    const waitWorld: World = { repos: two([pane('q', 'claude', { agentStatus: 'blocked', agentState: { blockedReason: 'question' } })]) }
    const row = view(ledger({}), waitWorld)[0]?.row ?? null
    const doneWorld: World = { repos: two([pane('q', 'claude', { agentStatus: 'idle' })]) }
    const after = snap(ledger({ q: A }), doneWorld, row)
    expect(after.gone).toBe(true)
    expect(after.rows.map((item) => item.current)).toEqual([false])
    const cleared = inboxStep(uiOf(row), { kind: 'gone' }).ui
    expect(cleared.opened).toBeNull()
    expect(inboxSnapshot({ state: stateOf(doneWorld), unread: ledger({ q: A }).panes, ui: cleared }).rows.map((item) => [item.row.paneId, item.current])).toEqual([['q', false]])
  })
})

describe('(r1 B) 전이 한 곳 inboxStep — 훅은 명령만 실행한다', () => {
  const world: World = { repos: two([pane('a1', 'claude', { agentStatus: 'idle' }), pane('q', 'claude', { agentStatus: 'blocked', agentState: { blockedReason: 'question' } })], [pane('b1', 'claude', { agentStatus: 'idle' })]) }
  const live = new Set(['a1', 'q', 'b1'])
  const paths = new Set([A, B])
  const rowOf = (paneId: string): InboxRow => {
    const row = view(ledger({ a1: A, b1: B }), world).find((item) => item.row.paneId === paneId)?.row
    if (row === undefined) throw new Error(paneId)
    return row
  }
  it('open · close — 닫으면 방금 연 줄도 지운다', () => {
    const opened = inboxStep(inboxStep(INBOX_UI, { kind: 'open' }).ui, { kind: 'pick', row: rowOf('a1'), livePaneIds: live, worktreePaths: paths }).ui
    expect(opened).toEqual({ open: true, opened: { paneId: 'a1', kind: 'done', at: rowOf('a1').at } })
    expect(inboxStep(opened, { kind: 'close' })).toEqual({ ui: { open: false, opened: null }, commands: [] })
  })
  it('끝남 줄 누름 → 확인 + 이동 명령, 방금 연 줄', () => {
    const step = inboxStep({ open: true, opened: null }, { kind: 'pick', row: rowOf('a1'), livePaneIds: live, worktreePaths: paths })
    expect(step.commands).toEqual<InboxCommand[]>([{ kind: 'acknowledge', paneId: 'a1' }, { kind: 'reveal', paneId: 'a1' }])
    expect(step.ui.opened?.paneId).toBe('a1')
  })
  it('(r1 J) 나를 기다림 줄 누름 — 어느 분기든 확인 명령 없음', () => {
    const row = rowOf('q')
    expect(inboxStep(INBOX_UI, { kind: 'pick', row, livePaneIds: live, worktreePaths: paths }).commands).toEqual([{ kind: 'reveal', paneId: 'q' }])
    expect(inboxStep(INBOX_UI, { kind: 'pick', row, livePaneIds: new Set(), worktreePaths: paths }).commands).toEqual([{ kind: 'activate', repoRoot: '/fx/repo', worktreePath: A }])
    expect(inboxStep(INBOX_UI, { kind: 'pick', row, livePaneIds: new Set(), worktreePaths: new Set() }).commands).toEqual([])
  })
  it('안 읽음으로 표시 → 되돌리기 명령(원래 시각) + 방금 연 줄 지움', () => {
    const row = rowOf('a1')
    const step = inboxStep({ open: true, opened: { paneId: 'a1', kind: 'done', at: row.at } }, { kind: 'markUnread', row })
    expect(step).toEqual({ ui: { open: true, opened: null }, commands: [{ kind: 'markUnread', paneId: 'a1', worktreePath: A, at: row.at }] })
  })
  it('모두 읽음 → 끝남 줄마다 확인 명령(나를 기다림·읽음 표시 줄 제외)', () => {
    const rows = view(acknowledgePane(ledger({ a1: A, b1: B }), 'a1'), world, rowOf('a1'))
    expect(inboxStep(INBOX_UI, { kind: 'markAll', view: rows }).commands).toEqual([{ kind: 'acknowledge', paneId: 'b1' }])
  })
  it('수 = 분류된 줄 수 — 읽음 표시로 남긴 줄은 세지 않는다', () => {
    const shot = snap(acknowledgePane(ledger({ a1: A, b1: B }), 'a1'), world, rowOf('a1'))
    expect(shot.rows.length).toBe(3)
    expect(shot.count).toBe(2)
  })
})

describe('(r1 D) 되돌린 pane — 창 포커스만 잃었다 돌아오면 남고, 다른 pane 에 갔다 오면 확인', () => {
  it('선택 시각(selectedSince)이 되돌리기 전이면 새 보기(since)여도 남는다', () => {
    const back = markPaneUnread(ledger({}), { paneId: 'a1', worktreePath: A, at: NOW - 100, now: NOW + 10 })
    // 되돌릴 때 이미 a1 을 고르고 있었다(선택 NOW). 창을 잃었다 돌아와 since 만 새로 찍힘.
    const regained = acknowledgeWatched(back, { paneId: 'a1', since: NOW + 50, selectedSince: NOW })
    expect([...regained.panes.keys()]).toEqual(['a1'])
    expect([...regained.worktrees]).toEqual([A])
    // 다른 pane 에 갔다 돌아옴 — 선택 시각이 되돌린 뒤.
    expect([...acknowledgeWatched(regained, { paneId: 'a1', since: NOW + 60, selectedSince: NOW + 60 }).panes.keys()]).toEqual([])
  })
  it('되돌리지 않은 항목은 그대로 since 로 확인된다(보고 있음 판정 무변경)', () => {
    expect([...acknowledgeWatched(ledger({ a1: A }), { paneId: 'a1', since: NOW + 50, selectedSince: NOW - 1000 }).panes.keys()]).toEqual([])
  })
})

describe('(r1 I) 패널 자리 — 창 안으로 자른다', () => {
  it('넓은 창은 벨 왼쪽에 맞춘다 · 좁은 창·오른쪽 끝은 자른다', () => {
    expect(inboxPanelAnchor({ button: { bottom: 30, left: 120 }, viewport: { width: 1200 } })).toEqual({ top: 34, left: 120 })
    expect(inboxPanelAnchor({ button: { bottom: 30, left: 900 }, viewport: { width: 1000 } })).toEqual({ top: 34, left: 1000 - 380 - 8 })
    expect(inboxPanelAnchor({ button: { bottom: 30, left: 120 }, viewport: { width: 300 } })).toEqual({ top: 34, left: 8 })
  })
})

describe('(r2 V) 같은 시각의 끝남 줄 — 남긴 줄도 분류 정렬과 같은 키(시각 → key)', () => {
  it('둘 중 앞 줄을 눌러 확인해도 자리 그대로', () => {
    const world: World = { repos: two([pane('a', 'claude', { agentStatus: 'idle' }), pane('b', 'claude', { agentStatus: 'idle' }), pane('c', 'claude', { agentStatus: 'idle' })]) }
    const same = (): UnreadModel => ({ ...EMPTY_UNREAD, initialized: true, panes: new Map([['a', { worktreePath: A, at: NOW }], ['b', { worktreePath: A, at: NOW }], ['c', { worktreePath: A, at: NOW - 10 }]]) })
    const before = view(same(), world)
    expect(before.map((item) => item.row.paneId)).toEqual(['a', 'b', 'c'])
    const row = before[0]?.row ?? null
    const after = view(acknowledgePane(same(), 'a'), world, row)
    expect(after.map((item) => [item.row.paneId, item.read])).toEqual([
      ['a', true],
      ['b', false],
      ['c', false],
    ])
  })
})
