// CORR-46 A9 — 트리 소비자(00-analysis 4절 표). 에이전트 workspace 는 `repos` 밖 새 조각에만 산다:
//   ① 볼 수 있는 pane(스트림 회수 안 함) ② 카드 밖 목록에 없음 ③ `tree.unregistered` 로 안 셈 ④ 보존 ⑤ `repos`·폰 목록에 없음.
// 각 시험은 base(0835be30) 코드에서 실패한다 — 양성 대조 원자료는 corral-specs `raw/claude/` 쪽.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyAgentState } from '../shared/agent-state.js'
import { EMPTY_SESSION_DIGEST, type AgentHomeRow, type PaneRow, type WorkspaceRow } from '../shared/types.js'

const logged: Array<{ tag: string; data: Record<string, unknown> }> = []
vi.mock('./log.js', () => ({ log: (tag: string, data: Record<string, unknown>) => logged.push({ tag, data }) }))
vi.mock('./adapter/index.js', () => ({ readOpenWorkspaces: vi.fn() }))

const { cardlessGate, joinTree, viewablePaneIds } = await import('./tree.js')
const { agentHomeRowOf, agentWorkspaceIds } = await import('./agent-chat.js')
const { keepRetention } = await import('./retention.js')
const { buildMobileList } = await import('./mobile/list.js')
const { liveLink } = await import('./mobile/list-fixture.js')
import type { RepoSkeleton } from './tree.js'

const HOME = '/agents-root/default'
const REPO = '/repos/app'

function pane(input: { id: string; workspaceId: string; cwd: string }): PaneRow {
  return { paneId: input.id, tabId: `${input.workspaceId}:t1`, workspaceId: input.workspaceId, title: input.id, agent: 'claude',
    agentStatus: 'done', agentState: emptyAgentState(0), cwd: input.cwd, focused: false, digest: EMPTY_SESSION_DIGEST, agentSession: null }
}
function workspace(input: { id: string; cwd: string }): WorkspaceRow {
  return { workspaceId: input.id, label: input.id, number: 1, focused: false, agentStatus: 'done',
    tabs: [{ tabId: `${input.id}:t1`, workspaceId: input.id, label: '1', number: 1, order: 0, focused: false, agentStatus: 'done', digest: EMPTY_SESSION_DIGEST,
      panes: [pane({ id: `${input.id}:p1`, workspaceId: input.id, cwd: input.cwd })] }] }
}

/** 등록 레포 하나(주 체크아웃, w1 열림) + 에이전트 workspace w7 + 미등록 workspace w9. */
function world(input: { repoBinding?: string } = {}): { skeleton: RepoSkeleton[]; rows: WorkspaceRow[]; agentHomes: AgentHomeRow[]; agentIds: Set<string> } {
  const skeleton: RepoSkeleton[] = [{
    root: REPO, name: 'app', error: null, gitError: null, openError: null,
    worktrees: [{ path: REPO, branch: 'main', head: 'abc', isLinked: false, openWorkspaceId: input.repoBinding ?? 'w1',
      gitStatus: { branch: 'main', upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, dirty: false, error: null } }],
  }]
  const rows = [workspace({ id: 'w1', cwd: REPO }), workspace({ id: 'w7', cwd: HOME }), workspace({ id: 'w9', cwd: '/elsewhere' })]
  const agentHomes = [agentHomeRowOf({ agentId: 'default', home: HOME, homes: [HOME], tool: { kind: 'ok', tool: 'claude' }, workspaces: rows })]
  return { skeleton, rows, agentHomes, agentIds: agentWorkspaceIds(agentHomes) }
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
    expect(keepRetention({ ...common, workspaceId: 'w9', cwd: '/elsewhere' })).toBe(false) // 다른 주인 없는 pane 은 그대로
  })

  it('⑤ 에이전트 workspace 는 repos·폰 목록에 없다 — 낡은 골격 바인딩이 그 id 를 가리켜도', () => {
    // herdr 가 닫힌 레포 workspace 의 id(w7)를 에이전트 workspace 에 다시 줬는데 골격은 아직 레포에 w7 을 달고 있다.
    const { skeleton, rows, agentIds } = world({ repoBinding: 'w7' })
    const repos = joinTree(skeleton, rows, {}, { agentWorkspaceIds: agentIds }).repos
    const attached = repos.flatMap((repo) => repo.worktrees.flatMap((worktree) => (worktree.workspace === null ? [] : [worktree.workspace.workspaceId])))
    expect(attached).toEqual([])
    expect(repos[0]?.worktrees[0]?.openWorkspaceId).toBeNull()
    const listOf = (input: { rows: readonly WorkspaceRow[] }) => buildMobileList({
      state: { repos: joinTree(skeleton, input.rows, {}, { agentWorkspaceIds: agentIds }).repos, retainedAgents: [], orchestrationLineage: { state: 'ready', entries: [] }, integrations: [], home: '/home-of-user', link: liveLink() },
      prefs: null,
    })
    // 에이전트 workspace 가 있든 없든 폰 목록은 같다 — 레포 카드에 안 붙으니 폰 채널도 안 생긴다.
    const withAgent = listOf({ rows })
    expect(withAgent.available).toBe(true)
    expect(withAgent).toEqual(listOf({ rows: rows.filter((row) => row.workspaceId !== 'w7') }))
  })
})
