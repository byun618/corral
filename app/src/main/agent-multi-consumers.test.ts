// CORR-56 M6·M8 — 트리 소비자가 **둘째 에이전트**(기본이 아닌 B)의 workspace·pane 도 에이전트 것으로 본다:
//   ① 볼 수 있는 pane(스트림 회수 안 함) ② 카드 밖 목록에 없음 ③ `tree.unregistered` 로 안 셈 ④ 보존(B 집 표기가 보존 정책에 실림) ⑤ `repos` 에 없음
//   M8 — 어느 에이전트(기본·B)의 workspace 도 폰 목록에 안 나오고 목록 생성이 예외 없이 돈다.
// ①~⑤ 는 「집 하나만 싣는」 변이(조각·보존 표기를 목록 첫 에이전트만)에서 실패한다 — 양성 대조 원자료는 corral-specs `CORR-56-multi-agent/raw/claude/`.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyAgentState } from '../shared/agent-state.js'
import { EMPTY_SESSION_DIGEST, type AgentHomeRow, type PaneRow, type WorkspaceRow } from '../shared/types.js'
import type { AgentEntry } from './agent-home.js'

const logged: Array<{ tag: string; data: Record<string, unknown> }> = []
vi.mock('./log.js', () => ({ log: (tag: string, data: Record<string, unknown>) => logged.push({ tag, data }) }))
vi.mock('./adapter/index.js', () => ({ readOpenWorkspaces: vi.fn() }))

const { cardlessGate, joinTree, viewablePaneIds } = await import('./tree.js')
const { agentViewOf, allAgentHomeSpellings } = await import('./agent-view.js')
const { keepRetention } = await import('./retention.js')
const { buildMobileList } = await import('./mobile/list.js')
const { liveLink } = await import('./mobile/list-fixture.js')
import type { RepoSkeleton } from './tree.js'

const ROOT = '/agents-root'
const HOME_A = `${ROOT}/default`
const HOME_B = `${ROOT}/work-notes`
const REPO = '/repos/app'

const AGENTS: AgentEntry[] = [
  { agentId: 'default', name: null, home: HOME_A, tool: { kind: 'ok', tool: 'claude' } },
  { agentId: 'work-notes', name: 'Work Notes', home: HOME_B, tool: { kind: 'ok', tool: 'claude' } },
]

function pane(input: { id: string; workspaceId: string; cwd: string }): PaneRow {
  return { paneId: input.id, tabId: `${input.workspaceId}:t1`, workspaceId: input.workspaceId, title: input.id, agent: 'claude',
    agentStatus: 'done', agentState: emptyAgentState(0), cwd: input.cwd, stableCwd: input.cwd, focused: false, digest: EMPTY_SESSION_DIGEST, agentSession: null }
}
function workspace(input: { id: string; cwd: string }): WorkspaceRow {
  return { workspaceId: input.id, label: input.id, number: 1, focused: false, agentStatus: 'done',
    tabs: [{ tabId: `${input.id}:t1`, workspaceId: input.id, label: '1', number: 1, order: 0, focused: false, agentStatus: 'done', digest: EMPTY_SESSION_DIGEST,
      panes: [pane({ id: `${input.id}:p1`, workspaceId: input.id, cwd: input.cwd })] }] }
}

/** 레포 하나(열림 `binding` — 기본 w1) + 기본 에이전트 workspace w7 + B workspace w8 + 미등록 w9. */
function world(input: { binding?: string } = {}): { skeleton: RepoSkeleton[]; rows: WorkspaceRow[]; agentHomes: AgentHomeRow[]; agentIds: Set<string> } {
  const skeleton: RepoSkeleton[] = [{
    root: REPO, name: 'app', error: null, gitError: null, openError: null,
    worktrees: [{ path: REPO, branch: 'main', head: 'abc', isLinked: false, openWorkspaceId: input.binding ?? 'w1',
      gitStatus: { branch: 'main', upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, dirty: false, error: null } }],
  }]
  const rows = [workspace({ id: 'w1', cwd: REPO }), workspace({ id: 'w7', cwd: HOME_A }), workspace({ id: 'w8', cwd: HOME_B }), workspace({ id: 'w9', cwd: '/elsewhere' })]
  const view = agentViewOf({ agents: AGENTS, workspaces: rows, skeleton, skeletonSocket: '/s', socketPath: '/s' })
  return { skeleton, rows, agentHomes: view.agentHomes, agentIds: view.agentWorkspaceIds }
}

beforeEach(() => {
  logged.length = 0
})

describe('M6 트리 소비자 — 둘째 에이전트', () => {
  it('조각 — A·B 행이 각자의 workspace, agentWorkspaceIds 는 합집합', () => {
    const { agentHomes, agentIds } = world()
    expect(agentHomes.map((row) => [row.agentId, row.workspace?.workspaceId ?? null])).toEqual([['default', 'w7'], ['work-notes', 'w8']])
    expect([...agentIds].sort()).toEqual(['w7', 'w8'])
  })

  it('① B 의 pane 은 볼 수 있는 pane 이다(스트림 회수 안 함)', () => {
    const { skeleton, rows, agentHomes, agentIds } = world()
    const ids = viewablePaneIds({ repos: joinTree(skeleton, rows, {}, { agentWorkspaceIds: agentIds }).repos, agentHomes })
    expect(ids.has('w8:p1')).toBe(true)
    expect(ids.has('w9:p1')).toBe(false)
  })

  it('② B 의 workspace 는 카드 밖 목록에 없다', () => {
    const { skeleton, rows, agentIds } = world()
    const gate = cardlessGate({
      socketPath: '/s', skeleton, skeletonSocket: '/s', skeletonStartedAt: 100, linkPhase: 'live', ownSession: true,
      workspaces: rows, firstSeenAt: new Map(rows.map((row) => [row.workspaceId, 50])), agentWorkspaceIds: agentIds,
    })
    expect(gate?.rows.map((row) => row.workspaceId)).toEqual(['w9'])
  })

  it('③ B 의 workspace 로 tree.unregistered 가 찍히지 않는다', () => {
    const { skeleton, rows, agentIds } = world()
    joinTree(skeleton, rows, {}, { agentWorkspaceIds: agentIds })
    expect(logged.filter((item) => item.tag === 'tree.unregistered').map((item) => item.data)).toEqual([{ count: 1, ids: ['w9'] }])
  })

  it('④ B 의 pane 은 보존된다 — 보존 정책에 B 집 표기가 실린다', () => {
    const { rows } = world()
    const cardless = rows.filter((row) => row.workspaceId !== 'w1')
    const common = { cardless, homes: ['/home-of-user'], isDirectory: () => false, isDeadSlot: () => false, agentHomes: allAgentHomeSpellings(AGENTS) }
    expect(keepRetention({ ...common, workspaceId: 'w8', cwd: HOME_B })).toBe(true)
    expect(keepRetention({ ...common, workspaceId: 'w8', cwd: '/tmp', stableCwd: `${HOME_B}/memory` })).toBe(true)
    expect(keepRetention({ ...common, workspaceId: 'w7', cwd: HOME_A })).toBe(true)
    expect(keepRetention({ ...common, workspaceId: 'w9', cwd: '/elsewhere' })).toBe(false)
  })

  it('⑤ B 의 workspace 는 repos 에 없다 — 낡은 바인딩이 herdr 가 다시 쓴 id(w8 = B 집)를 가리켜도', () => {
    const { skeleton, rows, agentHomes, agentIds } = world({ binding: 'w8' })
    expect(agentHomes[1]?.workspace?.workspaceId).toBe('w8')
    const repos = joinTree(skeleton, rows, {}, { agentWorkspaceIds: agentIds }).repos
    expect(repos.flatMap((repo) => repo.worktrees.flatMap((worktree) => (worktree.workspace === null ? [] : [worktree.workspace.workspaceId])))).toEqual([])
  })
})

describe('M8 폰', () => {
  it('어느 에이전트(기본·B)의 workspace 도 폰 목록에 안 나오고 목록 생성이 예외 없이 돈다', () => {
    const { skeleton, rows, agentIds } = world()
    const listOf = (input: { rows: readonly WorkspaceRow[] }) => buildMobileList({
      state: { repos: joinTree(skeleton, input.rows, {}, { agentWorkspaceIds: agentIds }).repos, retainedAgents: [], orchestrationLineage: { state: 'ready', entries: [] }, integrations: [], home: '/home-of-user', link: liveLink() },
      prefs: null,
    })
    const withAgents = listOf({ rows })
    expect(withAgents.available).toBe(true)
    expect(JSON.stringify(withAgents)).not.toContain('w8')
    expect(JSON.stringify(withAgents)).not.toContain('w7')
    expect(withAgents).toEqual(listOf({ rows: rows.filter((row) => row.workspaceId !== 'w7' && row.workspaceId !== 'w8') }))
  })
})
