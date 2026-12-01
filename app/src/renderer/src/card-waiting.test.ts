// 기다리는 카드 판정·접힌 상위 전파 (LIFE-868) — 01-criteria 「C1 상태 표」 모든 행(카드 판정 = 같은 상태의 받은 함 waiting 줄 유무)과
// 「C3 표」 모든 행. 경로·제목은 가짜다(받은 함 시험 픽스처).
import { describe, expect, it } from 'vitest'
import { recordAgentTransition, emptyAgentState } from '../../shared/agent-state.js'
import { inboxRows } from '../../shared/inbox.js'
import { inboxState, NOW, pane, repo, retained, workerLineage, worktree } from '../../shared/inbox.fixture.js'
import type { BlockedReason, OrchestrationLineage, PaneRow, WorktreeRow } from '../../shared/types.js'
import { hiddenWaitingCounts, waitingWorktrees } from './card-waiting.js'
import { lineageGraph, nestSectionItems, type SortItem } from './sidebar-sections.js'

const WT = '/fx/repo/.wt/a'
const QUESTION = [{ question: '어느 안?', header: '안', options: [], multiSelect: false }]

const blocked = (id: string, reason: BlockedReason, spec: Parameters<typeof pane>[2] = {}): PaneRow =>
  pane(id, 'claude', { agentStatus: 'blocked', ...spec, agentState: { blockedReason: reason, observedAt: NOW - 1000, ...spec.agentState } })

type Scene = { panes: PaneRow[]; lineage?: OrchestrationLineage; retainedRows?: ReturnType<typeof retained>[]; unread?: string[] }

/** 한 장면 — 카드 판정과 같은 상태의 받은 함 waiting 줄 유무를 함께 낸다. */
function judge(scene: Scene): { card: boolean; inbox: boolean } {
  const state = inboxState({ repos: [repo([worktree({ path: WT, branch: 'a', panes: scene.panes })])], lineage: scene.lineage, retained: scene.retainedRows })
  const unread = new Set(scene.unread ?? [])
  const card = waitingWorktrees({ state, unreadPanes: unread }).has(WT)
  const inbox = inboxRows({ state, unread: new Map([...unread].map((paneId) => [paneId, { at: NOW - 1 }])) }).some((row) => row.kind === 'waiting' && row.worktreePath === WT)
  return { card, inbox }
}

/** A′ 장면 — 질문 뒤 상태 발행을 전이 기록으로 밟는다(LIFE-867 C3ⓔ 시험과 같은 방식). */
function askedThen(steps: { agent: string | null; agentStatus: PaneRow['agentStatus']; at: number }[]): PaneRow {
  const askedAt = NOW - 10_000
  let previousStatus: PaneRow['agentStatus'] | null = null
  let state = emptyAgentState(askedAt - 5_000)
  let last: { agent: string | null; agentStatus: PaneRow['agentStatus'] } = { agent: 'claude', agentStatus: 'idle' }
  for (const step of steps) {
    state = recordAgentTransition({ previousStatus, previousState: state, nextStatus: step.agentStatus, blockedReason: null, observedAt: step.at, observedVia: 'event' })
    previousStatus = step.agentStatus
    last = step
  }
  return pane('p', last.agent, { agentStatus: last.agentStatus, agentState: state, digest: { pendingQuestions: QUESTION, pendingQuestionsAt: askedAt, lastActivityAt: askedAt } })
}

const ASKED = NOW - 10_000
const SUBAGENT = { state: 'known' as const, tasks: [], taskOverflow: 0, subagents: [{ id: 's', name: '조사', description: null, agentType: null, background: false, startedAt: NOW - 5, status: 'running' as const }], subagentOverflow: 0 }

describe('C1 상태 표 — 카드 판정 = 받은 함 waiting 줄 유무', () => {
  const rows: { scene: string; input: Scene; waiting: boolean }[] = [
    { scene: 'claude 질문 대기(blocked + question)', input: { panes: [blocked('p', 'question')] }, waiting: true },
    { scene: '권한 대기(blocked + permission)', input: { panes: [blocked('p', 'permission')] }, waiting: true },
    { scene: 'blocked + unknown + 대기 질문 있음', input: { panes: [blocked('p', 'unknown', { digest: { pendingQuestions: QUESTION } })] }, waiting: true },
    {
      scene: 'done + 대기 질문 + 질문 낸 에이전트 살아 있음(A′)',
      input: { panes: [askedThen([{ agent: 'claude', agentStatus: 'working', at: ASKED - 1_000 }, { agent: 'claude', agentStatus: 'blocked', at: ASKED + 100 }, { agent: 'claude', agentStatus: 'done', at: ASKED + 5_000 }])] },
      waiting: true,
    },
    {
      scene: 'idle + 대기 질문 + 질문 낸 에이전트 살아 있음(A′)',
      input: { panes: [askedThen([{ agent: 'claude', agentStatus: 'working', at: ASKED - 1_000 }, { agent: 'claude', agentStatus: 'idle', at: ASKED + 100 }])] },
      waiting: true,
    },
    {
      scene: 'done + 대기 질문 + 질문 시각 뒤 unknown 이력(질문 낸 에이전트 사라짐)',
      input: {
        panes: [
          askedThen([
            { agent: 'claude', agentStatus: 'working', at: ASKED - 1_000 },
            { agent: 'claude', agentStatus: 'blocked', at: ASKED + 100 },
            { agent: null, agentStatus: 'unknown', at: ASKED + 5_000 },
            { agent: 'claude', agentStatus: 'done', at: ASKED + 8_000 },
          ]),
        ],
      },
      waiting: false,
    },
    { scene: 'blocked + login', input: { panes: [blocked('p', 'login')] }, waiting: true },
    { scene: 'blocked + trust', input: { panes: [blocked('p', 'trust')] }, waiting: true },
    { scene: 'blocked + update', input: { panes: [blocked('p', 'update')] }, waiting: true },
    { scene: 'blocked + 그 밖(unknown, 질문 없음)', input: { panes: [blocked('p', 'unknown')] }, waiting: true },
    { scene: '코디가 띄운 워커 pane 의 질문 대기(계보 ready)', input: { panes: [blocked('p', 'question')], lineage: workerLineage(['p']) }, waiting: false },
    { scene: '같은 장면, 계보 unavailable', input: { panes: [blocked('p', 'question')], lineage: { state: 'unavailable', reason: 'no_backend' } }, waiting: true },
    { scene: '보고 이름 shell 인 pane 의 막힘', input: { panes: [pane('p', 'shell', { agentStatus: 'blocked', agentState: { blockedReason: 'question' } })] }, waiting: false },
    { scene: '서브에이전트 행만 돌고 부모는 idle', input: { panes: [pane('p', 'claude', { agentStatus: 'idle', digest: { lifecycle: SUBAGENT } })] }, waiting: false },
    { scene: 'working', input: { panes: [pane('p', 'claude', { agentStatus: 'working' })] }, waiting: false },
    { scene: 'done(대기 질문 없음, 안 읽음)', input: { panes: [pane('p', 'claude', { agentStatus: 'done' })], unread: ['p'] }, waiting: false },
    { scene: 'idle', input: { panes: [pane('p', 'claude', { agentStatus: 'idle' })] }, waiting: false },
    { scene: 'unknown', input: { panes: [pane('p', 'claude', { agentStatus: 'unknown' })] }, waiting: false },
    { scene: '닫힌 탭 보존 행만 있음(안 읽음)', input: { panes: [], retainedRows: [retained('r1', { cwd: WT, at: NOW - 9000 })], unread: ['r1'] }, waiting: false },
    { scene: '한 worktree 에 기다림 pane 1 + 작업 중 pane 1', input: { panes: [blocked('q', 'question'), pane('w', 'claude', { agentStatus: 'working' })] }, waiting: true },
    { scene: '질문 대기 + 그 pane 이 안 읽음 장부에도 있음', input: { panes: [blocked('p', 'question')], unread: ['p'] }, waiting: true },
  ]
  for (const row of rows)
    it(`${row.scene} → ${row.waiting ? '기다림' : '아님'}`, () => {
      expect(judge(row.input)).toEqual({ card: row.waiting, inbox: row.waiting })
    })

  it('서브에이전트만 질문 대기인 장면 — 서브에이전트 행은 받은 함 줄이 아니다(부모 pane 이 기다리지 않으면 카드도 아님)', () => {
    // 서브에이전트 행은 부모 pane 의 지문에서 나온다 — 부모가 working 이면 그 행이 무엇이든 받은 함 줄이 없다.
    expect(judge({ panes: [pane('p', 'claude', { agentStatus: 'working', digest: { lifecycle: SUBAGENT } })] })).toEqual({ card: false, inbox: false })
  })
  it('여러 worktree — 줄이 있는 worktree 만', () => {
    const state = inboxState({
      repos: [repo([worktree({ path: '/fx/repo/.wt/a', branch: 'a', panes: [blocked('a', 'question')] }), worktree({ path: '/fx/repo/.wt/b', branch: 'b', panes: [pane('b', 'claude', { agentStatus: 'working' })] }), worktree({ path: '/fx/repo/.wt/c', branch: 'c', panes: null })])],
    })
    expect([...waitingWorktrees({ state, unreadPanes: new Set() })]).toEqual(['/fx/repo/.wt/a'])
  })
})

describe('C3 표 — 접힌 상위가 가린 후손 중 기다리는 카드 수', () => {
  const card = (path: string, parentPath: string | null): SortItem => {
    const row: WorktreeRow = { ...worktree({ path, branch: path.slice(1), panes: null }), parentPath }
    return { repoRoot: '/r', repoName: 'r', worktree: row }
  }
  // 상위 /p — 자식 /c1 /c2 /c3, /c1 의 자식 /g1(깊이 2).
  const items = [card('/p', null), card('/c1', '/p'), card('/c2', '/p'), card('/c3', '/p'), card('/g1', '/c1')]
  const graph = lineageGraph([{ root: '/r', name: 'r', error: null, worktrees: items.map((item) => item.worktree) }])
  const counts = (input: { collapsed: string[]; waiting: string[]; items?: SortItem[] }): Record<string, number> =>
    Object.fromEntries(hiddenWaitingCounts({ items: input.items ?? items, graph, collapsed: new Set(input.collapsed), waiting: new Set(input.waiting) }))

  it('상위 접힘 · 직계 자식 3 중 기다림 1 → 「● 1 대기」', () => {
    expect(counts({ collapsed: ['/p'], waiting: ['/c2'] })).toEqual({ '/p': 1 })
  })
  it('상위 펼침 · 같은 상태 → 전파 없음', () => {
    expect(counts({ collapsed: [], waiting: ['/c2'] })).toEqual({})
  })
  it('상위 접힘 · 기다림 0 → 전파 없음', () => {
    expect(counts({ collapsed: ['/p'], waiting: [] })).toEqual({})
  })
  it('상위 접힘 · 손자(깊이 2) 기다림 1 · 자식 기다림 1 → 「● 2 대기」', () => {
    expect(counts({ collapsed: ['/p'], waiting: ['/g1', '/c3'] })).toEqual({ '/p': 2 })
  })
  it('중간 후손도 접혀 있음 · 상위 접힘 → 맨 위 보이는 접힌 조상이 전부 센다', () => {
    expect(counts({ collapsed: ['/p', '/c1'], waiting: ['/g1', '/c3'] })).toEqual({ '/p': 2 })
  })
  it('상위 펼침 · 자식 접힘 · 손자 기다림 1 → 자식에 「● 1 대기」, 상위는 없음', () => {
    expect(counts({ collapsed: ['/c1'], waiting: ['/g1'] })).toEqual({ '/c1': 1 })
  })
  it('상위 접힘 · 상위 자신 기다림 · 후손 기다림 0 → 전파 없음(자기 칠은 카드가)', () => {
    expect(counts({ collapsed: ['/p'], waiting: ['/p'] })).toEqual({})
  })
  it('상위 접힘 · 후손이 필터로 숨음(구획에 없음) → 셈에 넣지 않음', () => {
    expect(counts({ collapsed: ['/p'], waiting: ['/c2', '/g1'], items: items.filter((item) => item.worktree.path !== '/c2' && item.worktree.path !== '/c1') })).toEqual({})
  })
  it('셈의 대상 = nestSectionItems 가 접힘으로 그리지 않은 후손 그대로', () => {
    const collapsed = new Set(['/p'])
    const drawn = new Set(nestSectionItems({ items, collapsed, graph }).flatMap((unit) => [unit.root, ...unit.descendants].map((row) => row.item.worktree.path)))
    const hidden = items.map((item) => item.worktree.path).filter((path) => !drawn.has(path))
    expect(counts({ collapsed: ['/p'], waiting: items.map((item) => item.worktree.path) })).toEqual({ '/p': hidden.length })
  })
})
