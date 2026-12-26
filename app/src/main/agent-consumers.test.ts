// CORR-46 A9 — 트리 소비자(00-analysis 4절 표). 에이전트 workspace 는 `repos` 밖 새 조각에만 산다:
//   ① 볼 수 있는 pane(스트림 회수 안 함) ② 카드 밖 목록에 없음 ③ `tree.unregistered` 로 안 셈 ④ 보존 ⑤ `repos`·폰 목록에 없음
//   ⑥ 리소스 닫기 경로(`closeRouteOf`)는 에이전트 pane 을 모른다(그대로 소비자 — 리뷰 r1 R1-K)
//   ⑦⑧ 바인딩이 낡았거나 모를 때 잘못 붙지 않는다(리뷰 r2 R2-B) — 조각은 `index.ts` 가 부르는 `agentViewOf` 로 만든다.
// ①~④ 는 base(0835be30) 코드에서 실패한다. ⑤ 는 레포 카드 바인딩을 매칭에서 빼는 규칙(R1-C)의 변이로, ⑥ 은 그대로 소비자라 변이로 대조한다
// — 양성 대조 원자료는 corral-specs `raw/claude/` 쪽.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyAgentState } from '../shared/agent-state.js'
import { EMPTY_SESSION_DIGEST, type AgentHomeRow, type PaneRow, type WorkspaceRow } from '../shared/types.js'

const logged: Array<{ tag: string; data: Record<string, unknown> }> = []
vi.mock('./log.js', () => ({ log: (tag: string, data: Record<string, unknown>) => logged.push({ tag, data }) }))
vi.mock('./adapter/index.js', () => ({ readOpenWorkspaces: vi.fn() }))

const { cardlessGate, joinTree, viewablePaneIds } = await import('./tree.js')
const { agentViewOf } = await import('./agent-view.js')
const { keepRetention } = await import('./retention.js')
const { buildMobileList } = await import('./mobile/list.js')
const { liveLink } = await import('./mobile/list-fixture.js')
const { closeRouteOf } = await import('./resource-ipc.js')
import type { RepoSkeleton } from './tree.js'

const HOME = '/agents-root/default'
const REPO = '/repos/app'

function pane(input: { id: string; workspaceId: string; cwd: string }): PaneRow {
  return { paneId: input.id, tabId: `${input.workspaceId}:t1`, workspaceId: input.workspaceId, title: input.id, agent: 'claude',
    agentStatus: 'done', agentState: emptyAgentState(0), cwd: input.cwd, stableCwd: input.cwd, focused: false, digest: EMPTY_SESSION_DIGEST, agentSession: null }
}
function workspace(input: { id: string; cwd: string }): WorkspaceRow {
  return { workspaceId: input.id, label: input.id, number: 1, focused: false, agentStatus: 'done',
    tabs: [{ tabId: `${input.id}:t1`, workspaceId: input.id, label: '1', number: 1, order: 0, focused: false, agentStatus: 'done', digest: EMPTY_SESSION_DIGEST,
      panes: [pane({ id: `${input.id}:p1`, workspaceId: input.id, cwd: input.cwd })] }] }
}

/**
 * 등록 레포 하나(주 체크아웃, `binding` 열림 — 기본 w1) + 에이전트 workspace w7 + 미등록 workspace w9. `w1Cwd` 로 레포 workspace 의 pane 자리를 바꾼다.
 * 조각·id 는 `index.ts` 가 부르는 합성 함수(`agentViewOf`)로 만든다 — 골격 소켓 `skeletonSocket`(기본 지금 소켓과 같음).
 */
function world(input: { w1Cwd?: string; binding?: string; skeletonSocket?: string | null } = {}): { skeleton: RepoSkeleton[]; rows: WorkspaceRow[]; agentHomes: AgentHomeRow[]; agentIds: Set<string> } {
  const skeleton: RepoSkeleton[] = [{
    root: REPO, name: 'app', error: null, gitError: null, openError: null,
    worktrees: [{ path: REPO, branch: 'main', head: 'abc', isLinked: false, openWorkspaceId: input.binding ?? 'w1',
      gitStatus: { branch: 'main', upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, dirty: false, error: null } }],
  }]
  const rows = [workspace({ id: 'w1', cwd: input.w1Cwd ?? REPO }), workspace({ id: 'w7', cwd: HOME }), workspace({ id: 'w9', cwd: '/elsewhere' })]
  const view = agentViewOf({ agents: [{ agentId: 'default', name: null, home: HOME, tool: { kind: 'ok', tool: 'claude' } }], workspaces: rows, skeleton,
    skeletonSocket: input.skeletonSocket === undefined ? '/s' : input.skeletonSocket, socketPath: '/s' })
  return { skeleton, rows, agentHomes: view.agentHomes, agentIds: view.agentWorkspaceIds }
}

beforeEach(() => {
  logged.length = 0
})

describe('A9 트리 소비자', () => {
  it('① 에이전트 pane 은 볼 수 있는 pane 이다 — 레포 트리 밖이어도 스트림 회수 대상이 아니다', () => {
    const { skeleton, rows, agentHomes, agentIds } = world()
    const repos = joinTree(skeleton, rows, {}, { agentWorkspaceIds: agentIds }).repos
    const ids = viewablePaneIds({ repos, agentHomes })
    expect(ids.has('w7:p1')).toBe(true)
    expect(ids.has('w1:p1')).toBe(true)
    expect(ids.has('w9:p1')).toBe(false) // 미등록 workspace 는 그대로 회수 대상
  })

  it('② 에이전트 workspace 는 카드 밖 목록에 없다 — 다른 미등록 workspace 는 그대로 있다', () => {
    const { skeleton, rows, agentIds } = world()
    const gate = cardlessGate({
      socketPath: '/s', skeleton, skeletonSocket: '/s', skeletonStartedAt: 100, linkPhase: 'live', ownSession: true,
      workspaces: rows, firstSeenAt: new Map(rows.map((row) => [row.workspaceId, 50])), agentWorkspaceIds: agentIds,
    })
    expect(gate?.rows.map((row) => row.workspaceId)).toEqual(['w9'])
  })

  it('③ 에이전트 workspace 로 tree.unregistered 가 찍히지 않는다 — 다른 미등록은 그대로 찍힌다', () => {
    const { skeleton, rows, agentIds } = world()
    joinTree(skeleton, rows, {}, { agentWorkspaceIds: agentIds })
    const unregistered = logged.filter((item) => item.tag === 'tree.unregistered')
    expect(unregistered.map((item) => item.data)).toEqual([{ count: 1, ids: ['w9'] }])
  })

  it('④ 에이전트 pane 은 보존된다 — 카드 밖으로 잡히고 집 폴더가 없어 보여도', () => {
    const { rows } = world()
    const cardless = rows.filter((row) => row.workspaceId !== 'w1') // base 의 카드 밖 판정 모양(에이전트 포함)
    const common = { cardless, homes: ['/home-of-user'], isDirectory: () => false, isDeadSlot: () => false, agentHomes: [HOME] }
    expect(keepRetention({ ...common, workspaceId: 'w7', cwd: HOME })).toBe(true)
    expect(keepRetention({ ...common, workspaceId: 'w7', cwd: `${HOME}/memory` })).toBe(true)
    // R2-C — 전경 cwd 만 집 밖(Bash 로 /tmp 명령)이어도 안정 cwd 가 집이면 보존
    expect(keepRetention({ ...common, workspaceId: 'w7', cwd: '/tmp', stableCwd: HOME })).toBe(true)
    expect(keepRetention({ ...common, workspaceId: 'w9', cwd: '/elsewhere' })).toBe(false) // 다른 주인 없는 pane 은 그대로
  })

  it('⑤ 에이전트 workspace 는 repos·폰 목록에 없고, 레포 카드의 workspace 는 pane 이 집 안이어도 에이전트로 안 간다', () => {
    // 레포 카드 workspace(w1)의 pane 이 집 안에 있어도(사용자가 cd) 레포 것이다 — 한 workspace 가 두 곳에 실리지 않는다.
    const { skeleton, rows, agentHomes, agentIds } = world({ w1Cwd: HOME })
    expect(agentHomes[0]?.workspace?.workspaceId).toBe('w7')
    const repos = joinTree(skeleton, rows, {}, { agentWorkspaceIds: agentIds }).repos
    const attached = repos.flatMap((repo) => repo.worktrees.flatMap((worktree) => (worktree.workspace === null ? [] : [worktree.workspace.workspaceId])))
    expect(attached).toEqual(['w1'])
    const listOf = (input: { rows: readonly WorkspaceRow[] }) => buildMobileList({
      state: { repos: joinTree(skeleton, input.rows, {}, { agentWorkspaceIds: agentIds }).repos, retainedAgents: [], orchestrationLineage: { state: 'ready', entries: [] }, integrations: [], home: '/home-of-user', link: liveLink() },
      prefs: null,
    })
    // 에이전트 workspace 가 있든 없든 폰 목록은 같다 — 레포 카드에 안 붙으니 폰 채널도 안 생긴다.
    const withAgent = listOf({ rows })
    expect(withAgent.available).toBe(true)
    expect(withAgent).toEqual(listOf({ rows: rows.filter((row) => row.workspaceId !== 'w7') }))
  })

  it('⑦ R2-B ⓑ — 낡은 골격 바인딩이 herdr 가 다시 쓴 id(w7 = 집 workspace)를 가리켜도 조각은 w7, 레포 카드에 안 붙는다', () => {
    const { skeleton, rows, agentHomes, agentIds } = world({ binding: 'w7' })
    expect(agentHomes[0]?.workspace?.workspaceId).toBe('w7')
    const repos = joinTree(skeleton, rows, {}, { agentWorkspaceIds: agentIds }).repos
    expect(repos.flatMap((repo) => repo.worktrees.flatMap((worktree) => (worktree.workspace === null ? [] : [worktree.workspace.workspaceId])))).toEqual([])
    expect(repos[0]?.worktrees[0]?.openWorkspaceId).toBeNull()
  })

  it('⑧ R2-B ⓐ — 골격이 지금 소켓의 것이 아니거나(세션 전환 직후) 아직 없으면 바인딩을 모르고, 레포 workspace 를 가져가지 않는다', () => {
    // 레포 w1 의 안정 cwd 도 집 — 바인딩을 모르면 강한 후보가 둘이라 고르지 않는다
    for (const skeletonSocket of ['/old.sock', null]) {
      const { agentHomes, agentIds } = world({ w1Cwd: HOME, skeletonSocket })
      expect(agentHomes[0]?.workspace, String(skeletonSocket)).toBeNull()
      expect([...agentIds]).toEqual([])
    }
    // 같은 상황에서 바인딩을 알면 바인딩 아닌 w7
    expect(world({ w1Cwd: HOME }).agentHomes[0]?.workspace?.workspaceId).toBe('w7')
    // 바인딩을 몰라도 집 workspace 가 하나뿐이면 고른다
    expect(world({ skeletonSocket: '/old.sock' }).agentHomes[0]?.workspace?.workspaceId).toBe('w7')
  })

  it('⑥ 리소스 닫기 경로는 에이전트 pane 을 모른다 — 경로 없음(missing), 레포 pane 은 그대로 찾는다', () => {
    const { skeleton, rows, agentIds } = world()
    const repos = joinTree(skeleton, rows, {}, { agentWorkspaceIds: agentIds }).repos
    expect(closeRouteOf({ state: { repos }, paneId: 'w7:p1' })).toEqual({ kind: 'missing' })
    expect(closeRouteOf({ state: { repos }, paneId: 'w1:p1' })).toMatchObject({ kind: 'tab', tabId: 'w1:t1' })
  })
})
