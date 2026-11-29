// 받은 함 분류 (LIFE-853) — 01-criteria 「C1 상태 표」 의 모든 행 · 정렬 · 줄 재료(C7ⓐ 의 제목 = 사이드바 행 제목).
import { describe, expect, it } from 'vitest'
import { inboxRows, workerPaneIds, type InboxRow } from './inbox.js'
import { inboxState, NOW, pane, repo, retained, unreadOf, workerLineage, worktree } from './inbox.fixture.js'
import { emptyAgentState, recordAgentTransition } from './agent-state.js'
import { buildAgentRows } from './sidebar-agents.js'
import type { BlockedReason, PaneRow } from './types.js'

const WT = '/fx/repo/.wt/a'

function classify(panes: PaneRow[], input: { unread?: Record<string, number>; lineage?: Parameters<typeof inboxState>[0]['lineage'] } = {}): InboxRow[] {
  return inboxRows({ state: inboxState({ repos: [repo([worktree({ path: WT, branch: 'a', panes })])], lineage: input.lineage }), unread: unreadOf(input.unread ?? {}) })
}

const blocked = (id: string, reason: BlockedReason, spec: Parameters<typeof pane>[2] = {}): PaneRow =>
  pane(id, 'claude', { agentStatus: 'blocked', ...spec, agentState: { blockedReason: reason, observedAt: NOW - 1000, ...spec.agentState } })

describe('C1 상태 표 — 줄이 서는가', () => {
  it('blocked + question → 나를 기다림(질문)', () => {
    expect(classify([blocked('p', 'question')])).toMatchObject([{ kind: 'waiting', wait: 'question', paneId: 'p' }])
  })
  it('blocked + permission → 나를 기다림(권한)', () => {
    expect(classify([blocked('p', 'permission')])).toMatchObject([{ kind: 'waiting', wait: 'permission' }])
  })
  it('blocked + unknown + 대기 질문 있음 → 나를 기다림(질문) — agentDot 과 같은 보강', () => {
    const row = blocked('p', 'unknown', { digest: { pendingQuestions: [{ question: '어느 안?', header: '안', options: [], multiSelect: false }] } })
    expect(classify([row])).toMatchObject([{ kind: 'waiting', wait: 'question' }])
  })
  it('blocked + login / trust / update / unknown(질문 없음) → 나를 기다림(로그인·그 밖) — Q1 (b)', () => {
    expect(classify([blocked('a', 'login')])).toMatchObject([{ kind: 'waiting', wait: 'login' }])
    expect(classify([blocked('b', 'trust')])).toMatchObject([{ kind: 'waiting', wait: 'trust' }])
    expect(classify([blocked('c', 'update')])).toMatchObject([{ kind: 'waiting', wait: 'update' }])
    expect(classify([blocked('d', 'unknown')])).toMatchObject([{ kind: 'waiting', wait: 'other' }])
  })
  it('나를 기다림 + 안 읽음 집합에도 있음 → 나를 기다림 한 줄만', () => {
    const rows = classify([blocked('p', 'question'), blocked('q', 'login')], { unread: { p: NOW - 5000, q: NOW - 4000 } })
    expect(rows.map((row) => [row.paneId, row.kind])).toEqual([
      ['p', 'waiting'],
      ['q', 'waiting'],
    ])
  })
  it('working·idle·unknown, 안 읽음 아님 → 없음', () => {
    expect(classify([pane('w', 'claude', { agentStatus: 'working' }), pane('i', 'claude', { agentStatus: 'idle' }), pane('u', 'claude', { agentStatus: 'unknown' }), pane('d', 'claude', { agentStatus: 'done' })])).toEqual([])
  })
  it('idle/done + 안 읽음 + 결과 completed / failed / interrupted / 없음 → 끝남(결과 각각, 없음은 완료)', () => {
    const rows = classify(
      [
        pane('c', 'claude', { agentStatus: 'idle', digest: { turnOutcome: { outcome: 'completed' } } }),
        pane('f', 'claude', { agentStatus: 'done', digest: { turnOutcome: { outcome: 'failed', error: 'x' } } }),
        pane('i', 'claude', { agentStatus: 'idle', digest: { turnOutcome: { outcome: 'interrupted', reason: null } } }),
        pane('n', 'codex', { agentStatus: 'done' }),
      ],
      { unread: { c: NOW - 4000, f: NOW - 3000, i: NOW - 2000, n: NOW - 1000 } },
    )
    expect(rows.map((row) => (row.kind === 'done' ? [row.paneId, row.result, row.closed] : null))).toEqual([
      ['n', 'completed', false],
      ['i', 'interrupted', false],
      ['f', 'failed', false],
      ['c', 'completed', false],
    ])
  })
  it('working + 안 읽음(새 턴이 이미 시작됨) → 없음 — 장부는 입력 그대로(분류가 바꾸지 않는다)', () => {
    const unread = unreadOf({ w: NOW - 1000 })
    const rows = inboxRows({ state: inboxState({ repos: [repo([worktree({ path: WT, branch: 'a', panes: [pane('w', 'claude', { agentStatus: 'working' })] })])] }), unread })
    expect(rows).toEqual([])
    expect([...unread.keys()]).toEqual(['w'])
  })
  it('워커 pane(계보 ready) — 어느 상태든 없음', () => {
    const panes = [blocked('wq', 'question'), blocked('wl', 'login'), pane('wd', 'claude', { agentStatus: 'idle' }), pane('ww', 'claude', { agentStatus: 'working' }), pane('me', 'claude', { agentStatus: 'idle' })]
    const rows = classify(panes, { unread: { wq: 1, wd: 2, me: 3 }, lineage: workerLineage(['wq', 'wl', 'wd', 'ww']) })
    expect(rows.map((row) => row.paneId)).toEqual(['me'])
  })
  it('계보 unavailable — 계보 없는 pane 과 같다(Q6 (a))', () => {
    const panes = [blocked('wq', 'question'), pane('wd', 'claude', { agentStatus: 'idle' })]
    const unavailable = classify(panes, { unread: { wd: 2 }, lineage: { state: 'unavailable', reason: 'no_backend' } })
    const none = classify(panes, { unread: { wd: 2 } })
    expect(unavailable).toEqual(none)
    expect(unavailable.map((row) => row.paneId)).toEqual(['wq', 'wd'])
  })
  it('보존 행(닫힌 탭) + 안 읽음 → 끝남(닫힘) · 보존 행 + 안 읽음 아님 → 없음', () => {
    const state = inboxState({ repos: [repo([worktree({ path: WT, branch: 'a', panes: [] })])], retained: [retained('r1', { cwd: WT, at: NOW - 9000 }), retained('r2', { cwd: WT, at: NOW - 8000 })] })
    const rows = inboxRows({ state, unread: unreadOf({ r1: NOW - 9000 }) })
    expect(rows).toMatchObject([{ kind: 'done', key: 'retained:r1', paneId: 'r1', closed: true, worktreePath: WT }])
  })
  it('셸 pane(에이전트 없음) + 안 읽음 → 끝남 · 안 읽음 아니면 없음', () => {
    const rows = classify([pane('s', null, { agentStatus: 'idle', title: 'zsh' }), pane('t', null, { agentStatus: 'idle' })], { unread: { s: NOW - 100 } })
    expect(rows).toMatchObject([{ kind: 'done', paneId: 's', agent: null, result: 'completed', closed: false }])
  })
  it('(r1 A) 보고로 에이전트 이름이 shell 인 pane 의 막힘 → 없음 — 안 읽음이 있어도 막힘 동안은 없음, 끝나면 끝남', () => {
    const sh = (reason: BlockedReason): PaneRow => pane(`s-${reason}`, 'shell', { agentStatus: 'blocked', agentState: { blockedReason: reason } })
    expect(classify([sh('question'), sh('permission'), sh('login'), sh('unknown')])).toEqual([])
    expect(classify([sh('question')], { unread: { 's-question': NOW - 1 } })).toEqual([])
    // 양성 대조 — 같은 막힘이 에이전트 pane 이면 선다.
    expect(classify([blocked('a', 'question')]).map((row) => row.kind)).toEqual(['waiting'])
  })
  it('(r1 N) 워커인 셸 pane(에이전트 없음) + 안 읽음 → 없음', () => {
    const rows = classify([pane('ws', null, { agentStatus: 'idle' }), pane('s', null, { agentStatus: 'idle' })], { unread: { ws: NOW - 2, s: NOW - 1 }, lineage: workerLineage(['ws']) })
    expect(rows.map((row) => row.paneId)).toEqual(['s'])
  })
  it('report-agent 로 붙은 셸 pane(에이전트 이름 있음) + 안 읽음 → 끝남', () => {
    expect(classify([pane('s', 'shell', { agentStatus: 'idle' })], { unread: { s: NOW - 100 } })).toMatchObject([{ kind: 'done', paneId: 's', agent: 'shell' }])
  })
})

describe('정렬·줄 재료', () => {
  it('나를 기다림이 위, 그 안과 끝남 안은 최신순', () => {
    const rows = classify(
      [
        blocked('q1', 'question', { agentState: { observedAt: NOW - 50 } }),
        pane('d1', 'claude', { agentStatus: 'idle' }),
        blocked('q2', 'permission', { agentState: { observedAt: NOW - 10 } }),
        pane('d2', 'claude', { agentStatus: 'idle' }),
      ],
      { unread: { d1: NOW - 1, d2: NOW - 2 } },
    )
    expect(rows.map((row) => row.paneId)).toEqual(['q2', 'q1', 'd1', 'd2'])
  })
  it('제목 = 사이드바 행 제목(buildAgentRows 의 full.label), worktree 이름·레포 루트·시각', () => {
    const panes = [pane('d', 'claude', { agentStatus: 'idle', digest: { providerTitle: '긴 작업 이름' } }), blocked('q', 'question', { agentState: { observedAt: NOW - 7 } })]
    const tree = worktree({ path: WT, branch: 'feature-a', panes })
    const rows = inboxRows({ state: inboxState({ repos: [repo([tree])] }), unread: unreadOf({ d: NOW - 3 }) })
    const sidebar = buildAgentRows({ tabs: tree.workspace?.tabs ?? [], retained: [], lineage: { state: 'ready', entries: [] }, livePaneIds: new Set(['d', 'q']), integrations: [], home: '/fx/home', unreadPanes: new Set(['d']) })
    const titles = new Map(sidebar.map((node) => [node.paneId, node.full.label]))
    for (const row of rows) expect(row.title).toBe(titles.get(row.paneId))
    expect(rows).toMatchObject([
      { paneId: 'q', at: NOW - 7, worktreeName: 'feature-a', repoRoot: '/fx/repo', agent: 'claude' },
      { paneId: 'd', at: NOW - 3, worktreeName: 'feature-a', repoRoot: '/fx/repo', agent: 'claude' },
    ])
  })
  it('같은 pane 의 보존 행이 다른 곳에 살아 있으면 live 줄 하나만', () => {
    const live = worktree({ path: '/fx/repo/.wt/b', branch: 'b', panes: [pane('r1', 'claude', { agentStatus: 'idle' })] })
    const state = inboxState({ repos: [repo([worktree({ path: WT, branch: 'a', panes: [] }), live])], retained: [retained('r1', { cwd: WT, at: NOW - 9000 })] })
    const rows = inboxRows({ state, unread: unreadOf({ r1: NOW - 9000 }) })
    expect(rows.map((row) => [row.key, row.kind === 'done' && row.closed])).toEqual([['r1', false]])
  })
  it('서브에이전트 행은 줄이 아니다', () => {
    const parent = pane('p', 'claude', {
      agentStatus: 'idle',
      digest: { lifecycle: { state: 'known', tasks: [], taskOverflow: 0, subagents: [{ id: 's', name: '조사', description: null, agentType: null, background: false, startedAt: NOW - 5, status: 'running' }], subagentOverflow: 0 } },
    })
    expect(classify([parent], { unread: { p: NOW - 1 } }).map((row) => row.key)).toEqual(['p'])
  })
})

// LIFE-867 — herdr 가 질문 대화상자를 done 으로 보고하는 「가짜 끝남」. 분류는 agentDot 을 따라올 뿐 새 분기가 없다.
describe('가짜 끝남 — done + 대기 질문 (LIFE-867 C2ⓑ·C4)', () => {
  const QUESTION = [{ question: '어느 안?', header: '안', options: [], multiSelect: false }]
  const asking = (spec: Parameters<typeof pane>[2] = {}): PaneRow => pane('p', 'claude', { agentStatus: 'done', digest: { pendingQuestions: QUESTION }, ...spec })

  it('done + 대기 질문 + 안 읽음 → 나를 기다림(질문) 한 줄, 같은 pane 의 끝남 0', () => {
    const rows = classify([asking()], { unread: { p: NOW - 1000 } })
    expect(rows).toMatchObject([{ kind: 'waiting', wait: 'question', paneId: 'p' }])
    expect(rows.filter((row) => row.kind === 'done')).toEqual([])
  })
  it('idle + 대기 질문(포커스 중, 장부 없음) → 나를 기다림(질문)', () => {
    expect(classify([asking({ agentStatus: 'idle', focused: true })])).toMatchObject([{ kind: 'waiting', wait: 'question' }])
  })
  // 상태 발행마다 같은 입력으로 받은 함 줄과 사이드바 행 점을 다시 그린다(coding.md — 요청 없이 상태가 오간 장면).
  const draw = (input: { agentStatus: PaneRow['agentStatus']; pendingQuestions: typeof QUESTION | null; unread: Record<string, number> }) => {
    const panes = [pane('p', 'claude', { agentStatus: input.agentStatus, digest: { pendingQuestions: input.pendingQuestions } })]
    const tree = worktree({ path: WT, branch: 'a', panes })
    const rows = inboxRows({ state: inboxState({ repos: [repo([tree])] }), unread: unreadOf(input.unread) })
    const sidebar = buildAgentRows({ tabs: tree.workspace?.tabs ?? [], retained: [], lineage: { state: 'ready', entries: [] }, livePaneIds: new Set(['p']), integrations: [], home: '/fx/home', unreadPanes: new Set(Object.keys(input.unread)) })
    return { rows: rows.map((row) => row.kind), dot: sidebar[0]?.dot }
  }
  it('C4 — herdr 는 done 에 머문 채 지문만 바뀐다: 질문 없음(끝남) → 질문 있음(나를 기다림) → 답해서 없음(끝남)', () => {
    const unread = { p: NOW - 1000 }
    const steps = [null, QUESTION, null].map((pendingQuestions) => draw({ agentStatus: 'done', pendingQuestions, unread }))
    expect(steps).toEqual([
      { rows: ['done'], dot: 'done' },
      { rows: ['waiting'], dot: 'waiting' },
      { rows: ['done'], dot: 'done' },
    ])
  })
  it('C4 — 질문이 떠 있는 동안 herdr 가 done → working(답함) → done: 나를 기다림 → 빠짐(판독이 늦어도) → 빠짐', () => {
    const steps = [
      { agentStatus: 'done' as const, pendingQuestions: QUESTION },
      { agentStatus: 'working' as const, pendingQuestions: QUESTION }, // 답한 직후 — 기록 판독(1.5s)이 아직 안 풀었다
      { agentStatus: 'working' as const, pendingQuestions: null },
      { agentStatus: 'done' as const, pendingQuestions: null },
    ].map((step) => draw({ ...step, unread: {} }))
    expect(steps).toEqual([
      { rows: ['waiting'], dot: 'waiting' },
      { rows: [], dot: 'working' },
      { rows: [], dot: 'working' },
      { rows: [], dot: 'idle' },
    ])
  })
})

// LIFE-867 C3ⓔ — m1-probe 순서(질문 대기 blocked → 그 claude 만 죽음: unknown·에이전트 없음 → 같은 pane 에서 --resume: idle).
// 기록 꼬리는 내내 그대로(답 없는 질문)다. 상태 발행마다 전이 기록(recordAgentTransition)을 밟아 다시 그린다 — 요청 없이 상태가 오간다.
describe('재개된 세션의 남은 질문 — 상태 발행마다 (LIFE-867 C3ⓔ)', () => {
  const QUESTION = [{ question: '어느 색?', header: null, options: [], multiSelect: false }]
  const ASKED_AT = NOW - 10_000
  type Step = { agent: string | null; agentStatus: PaneRow['agentStatus']; at: number }
  function replay(steps: Step[]): { rows: string[]; dot: string | undefined }[] {
    let previousStatus: PaneRow['agentStatus'] | null = null
    let state = emptyAgentState(ASKED_AT - 5_000)
    return steps.map((step) => {
      state = recordAgentTransition({ previousStatus, previousState: state, nextStatus: step.agentStatus, blockedReason: null, observedAt: step.at, observedVia: 'event' })
      previousStatus = step.agentStatus
      const panes = [pane('p', step.agent, { agentStatus: step.agentStatus, agentState: state, digest: { pendingQuestions: QUESTION, pendingQuestionsAt: ASKED_AT, lastActivityAt: ASKED_AT } })]
      const tree = worktree({ path: WT, branch: 'a', panes })
      const rows = inboxRows({ state: inboxState({ repos: [repo([tree])] }), unread: unreadOf({}) })
      const sidebar = buildAgentRows({ tabs: tree.workspace?.tabs ?? [], retained: [], lineage: { state: 'ready', entries: [] }, livePaneIds: new Set(['p']), integrations: [], home: '/fx/home', unreadPanes: new Set() })
      return { rows: rows.map((row) => row.kind), dot: sidebar[0]?.dot }
    })
  }
  it('blocked → unknown(에이전트 없음) → idle(재개): 나를 기다림 → 없음 → 없음(거짓 대기 0)', () => {
    expect(replay([
      { agent: 'claude', agentStatus: 'working', at: ASKED_AT - 1_000 },
      { agent: 'claude', agentStatus: 'blocked', at: ASKED_AT + 100 },
      { agent: null, agentStatus: 'unknown', at: ASKED_AT + 5_000 },
      { agent: 'claude', agentStatus: 'idle', at: ASKED_AT + 8_000 },
    ])).toEqual([
      { rows: [], dot: 'working' },
      { rows: ['waiting'], dot: 'waiting' },
      { rows: [], dot: undefined },
      { rows: [], dot: 'idle' },
    ])
  })
  it('정상 장면 — 대화상자가 떠 있는 채 blocked → done(좁은 폭, 프로세스 그대로): 나를 기다림 유지', () => {
    expect(replay([
      { agent: 'claude', agentStatus: 'working', at: ASKED_AT - 1_000 },
      { agent: 'claude', agentStatus: 'blocked', at: ASKED_AT + 100 },
      { agent: 'claude', agentStatus: 'done', at: ASKED_AT + 5_000 },
    ])).toEqual([
      { rows: [], dot: 'working' },
      { rows: ['waiting'], dot: 'waiting' },
      { rows: ['waiting'], dot: 'waiting' },
    ])
  })
})

describe('includeWorkers (LIFE-854 — 데스크톱 알림이 워커의 대기를 본다)', () => {
  it('기본은 워커를 뺀다(받은 함·폰 그대로), includeWorkers 면 워커 줄도 낸다 — 워커 집합은 workerPaneIds 하나', () => {
    const state = inboxState({ repos: [repo([worktree({ path: WT, branch: 'a', panes: [blocked('w', 'permission'), pane('d', 'claude', { agentStatus: 'idle' })] })])], lineage: workerLineage(['w', 'd']) })
    const unread = unreadOf({ d: NOW - 1000 })
    expect(inboxRows({ state, unread })).toEqual([])
    expect(inboxRows({ state, unread, includeWorkers: true }).map((row) => [row.kind, row.paneId])).toEqual([['waiting', 'w'], ['done', 'd']])
    expect([...workerPaneIds(state)]).toEqual(['w', 'd'])
    expect([...workerPaneIds({ orchestrationLineage: { state: 'unavailable', reason: 'unobserved' } })]).toEqual([])
  })
})
