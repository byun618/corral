// CORR-50 C3 — 새 대화 행 튐. 탭 `order` 는 **그 workspace 안 자리**다(스냅샷·재동기·`tab_moved`·낱개 `tab_created` 가 같은 척도).
//
// 결함 모양(base): 스냅샷·재동기는 세션 전체 탭 배열 인덱스를, 낱개 `tab_created` 는 herdr `number`(고정 번호)를 `order` 로 썼다.
// 에이전트 workspace 가 세션 탭 배열 뒤쪽이면 기존 탭은 큰 수, 새 탭은 작은 `number` 라 새 대화 행이 맨 앞 「대화 1」 로 나왔다가
// 다음 재동기에 끝 「대화 N」 으로 옮겨 갔다(00-analysis F3 — 묶음 기록기 3회).

import { describe, expect, it } from 'vitest'
import { WorkspaceStore } from './store.js'
import { noteTargets } from '../../../shared/diff-notes.js'
import { fixtureWorktree } from '../../mobile/list-fixture.js'

type Tab = { id: string; ws: string; number: number }

/** 세션 스냅샷 — 탭 배열은 workspace 를 이어 붙인 세션 전체 순서(herdr `session.snapshot`). */
function snapshot(input: { tabs: Tab[] }): unknown {
  const workspaces = [...new Set(input.tabs.map((tab) => tab.ws))]
  return {
    workspaces: workspaces.map((id, index) => ({ workspace_id: id, label: id, number: index + 1 })),
    tabs: input.tabs.map((tab) => ({ tab_id: tab.id, workspace_id: tab.ws, label: String(tab.number), number: tab.number })),
    panes: input.tabs.map((tab) => ({ pane_id: tab.id.replace(':t', ':p'), tab_id: tab.id, workspace_id: tab.ws, agent: 'claude', agent_status: 'idle' })),
  }
}

const REPO: Tab[] = [
  { id: 'w1:t1', ws: 'w1', number: 1 },
  { id: 'w1:t2', ws: 'w1', number: 2 },
  { id: 'w1:t3', ws: 'w1', number: 3 },
  { id: 'w1:t4', ws: 'w1', number: 4 },
]
const AGENT: Tab[] = [
  { id: 'w7:t1', ws: 'w7', number: 1 },
  { id: 'w7:t2', ws: 'w7', number: 2 },
]

function created(store: WorkspaceStore, tab: Tab): void {
  store.applyEvent({ event: 'tab_created', data: { tab_id: tab.id, workspace_id: tab.ws, label: String(tab.number), number: tab.number } })
  store.applyEvent({ event: 'pane_created', data: { pane: { pane_id: tab.id.replace(':t', ':p'), tab_id: tab.id, workspace_id: tab.ws, agent: 'claude', agent_status: 'idle' } } })
}

/** 대화 행 순서 = 에이전트 workspace 탭을 `order` 로 정렬한 것(렌더러 `chatRows` 와 같은 정렬). 이름 「대화 N」 은 이 자리 번호다(`chatTitle`). */
const agentRows = (store: WorkspaceStore) =>
  [...(store.rows().find((row) => row.workspaceId === 'w7')?.tabs ?? [])].sort((a, b) => a.order - b.order).map((tab, index) => `${tab.tabId} 대화 ${index + 1}`)
const repoTabs = (store: WorkspaceStore) => [...(store.rows().find((row) => row.workspaceId === 'w1')?.tabs ?? [])].sort((a, b) => a.order - b.order).map((tab) => tab.tabId)

describe('C3 S-N1 — 새 대화 행은 처음 나타날 때부터 최종 자리·최종 이름이다', () => {
  it('S-N1 — 에이전트 workspace 가 세션 탭 배열 뒤쪽일 때 낱개 tab_created 의 새 탭이 끝에 「대화 3」 으로 나타난다(재동기 뒤에도 같다)', () => {
    const store = new WorkspaceStore()
    store.applySnapshot(snapshot({ tabs: [...REPO, ...AGENT] }))
    expect(agentRows(store)).toEqual(['w7:t1 대화 1', 'w7:t2 대화 2'])

    const fresh = { id: 'w7:t3', ws: 'w7', number: 3 }
    created(store, fresh)
    // 처음 나타난 상태 — base 에서는 ['w7:t3 대화 1', 'w7:t1 대화 2', 'w7:t2 대화 3'] 였다.
    expect(agentRows(store)).toEqual(['w7:t1 대화 1', 'w7:t2 대화 2', 'w7:t3 대화 3'])

    // 뒤이은 재동기(요청 없이 상태가 오감) — 행 순서·이름 무변화.
    store.reconcile(snapshot({ tabs: [...REPO, ...AGENT, fresh] }), Date.now())
    expect(agentRows(store)).toEqual(['w7:t1 대화 1', 'w7:t2 대화 2', 'w7:t3 대화 3'])
  })

  it('S-N1 — 빠르게 만든 두 탭의 tab_created 가 뒤집혀 와도 생성 순서(number)대로 끝에 붙는다', () => {
    const store = new WorkspaceStore()
    store.applySnapshot(snapshot({ tabs: [...REPO, ...AGENT] }))
    created(store, { id: 'w7:t4', ws: 'w7', number: 4 })
    created(store, { id: 'w7:t3', ws: 'w7', number: 3 })
    expect(agentRows(store)).toEqual(['w7:t1 대화 1', 'w7:t2 대화 2', 'w7:t3 대화 3', 'w7:t4 대화 4'])
  })
})

describe('r1 F9 — 닫힘 뒤 희소해진 order 에서도 새 탭은 끝에 붙는다', () => {
  it('가운데 대화를 닫아 order 가 [0, 2] 가 된 뒤 낱개 tab_created — 새 탭이 끝 「대화 3」, 재동기 뒤에도 같다', () => {
    const store = new WorkspaceStore()
    const first = { id: 'w7:t1', ws: 'w7', number: 1 }
    const third = { id: 'w7:t3', ws: 'w7', number: 3 }
    store.applySnapshot(snapshot({ tabs: [...REPO, ...AGENT, third] }))
    store.applyEvent({ event: 'tab_closed', data: { tab_id: 'w7:t2', workspace_id: 'w7' } })
    expect(store.rows().find((row) => row.workspaceId === 'w7')?.tabs.map((tab) => tab.order)).toEqual([0, 2])
    const fresh = { id: 'w7:t4', ws: 'w7', number: 4 }
    created(store, fresh)
    expect(agentRows(store)).toEqual(['w7:t1 대화 1', 'w7:t3 대화 2', 'w7:t4 대화 3'])
    store.reconcile(snapshot({ tabs: [...REPO, first, third, fresh] }), Date.now())
    expect(agentRows(store)).toEqual(['w7:t1 대화 1', 'w7:t3 대화 2', 'w7:t4 대화 3'])
  })
})

describe('C3 S-N2 — 요청 없는 재동기·tab_moved·다른 workspace 탭 생성이 대화 행 순서·이름을 바꾸지 않는다', () => {
  it('S-N2 — 다른 workspace 의 tab_created 는 대화 행을 안 건드린다', () => {
    const store = new WorkspaceStore()
    store.applySnapshot(snapshot({ tabs: [...REPO, ...AGENT] }))
    created(store, { id: 'w1:t5', ws: 'w1', number: 5 })
    expect(agentRows(store)).toEqual(['w7:t1 대화 1', 'w7:t2 대화 2'])
  })

  it('S-N2 — 다른 workspace 의 tab_moved 는 대화 행을 안 건드리고, 에이전트 workspace 의 tab_moved(사용자 이동)는 그 순서를 따른다', () => {
    const store = new WorkspaceStore()
    store.applySnapshot(snapshot({ tabs: [...REPO, ...AGENT] }))
    created(store, { id: 'w7:t3', ws: 'w7', number: 3 })
    store.applyEvent({ event: 'tab_moved', data: { tab_id: 'w1:t3', workspace_id: 'w1', insert_index: 0, tabs: [
      { tab_id: 'w1:t3', workspace_id: 'w1', label: '1', number: 3 },
      { tab_id: 'w1:t1', workspace_id: 'w1', label: '2', number: 1 },
      { tab_id: 'w1:t2', workspace_id: 'w1', label: '3', number: 2 },
      { tab_id: 'w1:t4', workspace_id: 'w1', label: '4', number: 4 },
    ] } })
    expect(agentRows(store)).toEqual(['w7:t1 대화 1', 'w7:t2 대화 2', 'w7:t3 대화 3'])
    store.applyEvent({ event: 'tab_moved', data: { tab_id: 'w7:t3', workspace_id: 'w7', insert_index: 0, tabs: [
      { tab_id: 'w7:t3', workspace_id: 'w7', label: '1', number: 3 },
      { tab_id: 'w7:t1', workspace_id: 'w7', label: '2', number: 1 },
      { tab_id: 'w7:t2', workspace_id: 'w7', label: '3', number: 2 },
    ] } })
    expect(agentRows(store)).toEqual(['w7:t3 대화 1', 'w7:t1 대화 2', 'w7:t2 대화 3'])
    // 이동 뒤 재동기도 같은 자리(스냅샷의 workspace 안 순서).
    store.reconcile(snapshot({ tabs: [...REPO, { id: 'w7:t3', ws: 'w7', number: 3 }, ...AGENT] }), Date.now())
    expect(agentRows(store)).toEqual(['w7:t3 대화 1', 'w7:t1 대화 2', 'w7:t2 대화 3'])
  })
})

describe('C3③ — `order` 를 workspace 안 자리로 맞춰도 레포 쪽 소비자 결과는 그대로다', () => {
  it('store 의 workspace 탭 정렬(rows)·diff-notes noteTargets 순서가 herdr 목록 순서 그대로다 — 레포 workspace 가 세션 배열 뒤쪽이어도', () => {
    const store = new WorkspaceStore()
    // 레포 workspace 가 뒤쪽(인덱스 2..5) — base 척도에서도 상대 순서는 같았다.
    store.applySnapshot(snapshot({ tabs: [...AGENT, ...REPO] }))
    expect(repoTabs(store)).toEqual(['w1:t1', 'w1:t2', 'w1:t3', 'w1:t4'])
    expect(store.rows().find((row) => row.workspaceId === 'w1')?.tabs.map((tab) => tab.tabId)).toEqual(['w1:t1', 'w1:t2', 'w1:t3', 'w1:t4'])
    created(store, { id: 'w1:t5', ws: 'w1', number: 5 })
    expect(repoTabs(store)).toEqual(['w1:t1', 'w1:t2', 'w1:t3', 'w1:t4', 'w1:t5'])
    const workspace = store.rows().find((row) => row.workspaceId === 'w1') ?? null
    const worktree = { ...fixtureWorktree({ path: '/Users/Shared/c50t/repo', branch: 'main', repoName: 'repo', panes: null }), openWorkspaceId: 'w1', workspace }
    expect(noteTargets(worktree).map((target) => target.paneId)).toEqual(['w1:p1', 'w1:p2', 'w1:p3', 'w1:p4', 'w1:p5'])
  })
})
