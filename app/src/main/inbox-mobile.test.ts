// 받은 함 「나를 기다림」 = 폰 「나를 기다리는 것」 (LIFE-853 C10 — 묶음 K1 한 판정). LIFE-855(C)가 이 시험을 그대로 쓴다.
// 폰 목록(`buildMobileList`)은 **부르기만** 한다 — `main/mobile/*` 는 바꾸지 않는다. `shared/` 시험은 main 을 import 할 수 없어(경계 R3) 여기 둔다.
import { describe, expect, it } from 'vitest'
import { inboxRows } from '../shared/inbox.js'
import type { OrchestrationLineage, PaneRow } from '../shared/types.js'
import { buildMobileList } from './mobile/list.js'
import { FIXTURE_NOW, fixturePane, fixtureWorktree, listFixture } from './mobile/list-fixture.js'
import type { ListState } from './mobile/list.js'

const NO_WORKERS: OrchestrationLineage = { state: 'ready', entries: [] }

function waitingPanes(state: ListState): string[] {
  return inboxRows({ state, unread: new Map() })
    .filter((row) => row.kind === 'waiting')
    .map((row) => row.paneId)
    .sort()
}

function mobileWaiting(state: ListState): string[] {
  const list = buildMobileList({ state, prefs: null, now: FIXTURE_NOW })
  return [...list.waiting].sort()
}

describe('C10 모바일과 한 판정 — 나를 기다림 pane 집합(워커 제외 전) = buildMobileList 의 waiting live pane 집합', () => {
  it('고정 상태 묶음(질문·권한·로그인·working·idle·done·unknown·셸·보존 행·워커 계보 섞임)', () => {
    const state = listFixture()
    // 워커 제외 전 = 계보에서 워커를 비운 같은 상태(폰 목록의 waiting 은 계보와 무관하다).
    expect(waitingPanes({ ...state, orchestrationLineage: NO_WORKERS })).toEqual(mobileWaiting(state))
    expect(mobileWaiting(state).length).toBeGreaterThanOrEqual(3)
  })
  it('그 밖 막힘(trust·update·unknown) · 질문 보강(unknown + 대기 질문) · 셸 pane · shell 종류 막힘(r1) 섞인 묶음', () => {
    const extra: PaneRow[] = [
      fixturePane('x1', 'claude', { agentStatus: 'blocked', agentState: { blockedReason: 'trust' } }),
      fixturePane('x2', 'codex', { agentStatus: 'blocked', agentState: { blockedReason: 'update' } }),
      fixturePane('x3', 'claude', { agentStatus: 'blocked', agentState: { blockedReason: 'unknown' } }),
      fixturePane('x4', 'claude', { agentStatus: 'blocked', agentState: { blockedReason: 'unknown' }, digest: { pendingQuestions: [{ question: '어느 쪽?', header: '쪽', options: [], multiSelect: false }] } }),
      fixturePane('x5', 'grok', { agentStatus: 'working' }),
      fixturePane('x6', 'claude', { agentStatus: 'idle' }),
      fixturePane('x7', null, { agentStatus: 'unknown' }),
      // r1 A — 보고로 에이전트 이름이 shell 인 pane 의 막힘: 폰은 shell 종류를 채널에서 뺀다 → 받은 함도 안 올린다.
      fixturePane('x8', 'shell', { agentStatus: 'blocked', agentState: { blockedReason: 'question' } }),
      fixturePane('x9', 'shell', { agentStatus: 'blocked', agentState: { blockedReason: 'login' } }),
    ]
    const base = listFixture()
    const [first, ...rest] = base.repos
    if (first === undefined) throw new Error('레포 없음')
    const state: ListState = {
      ...base,
      repos: [{ ...first, worktrees: [...first.worktrees, fixtureWorktree({ path: '/fx/corral/.wt/extra', branch: 'extra', repoName: 'corral', panes: extra })] }, ...rest],
      orchestrationLineage: NO_WORKERS,
    }
    expect(waitingPanes(state)).toEqual(mobileWaiting(state))
    expect(waitingPanes(state)).toEqual(expect.arrayContaining(['x1', 'x2', 'x3', 'x4']))
    expect(waitingPanes(state)).not.toContain('x8')
    expect(waitingPanes(state)).not.toContain('x9')
    expect(mobileWaiting(state)).not.toContain('x8')
  })
  it('워커 제외 뒤 — 받은 함은 폰 집합에서 워커 pane 만 뺀 것', () => {
    const state = listFixture()
    const workers = new Set(state.orchestrationLineage.state === 'ready' ? state.orchestrationLineage.entries.map((entry) => entry.paneId) : [])
    expect(waitingPanes(state)).toEqual(mobileWaiting(state).filter((paneId) => !workers.has(paneId)))
  })
})
