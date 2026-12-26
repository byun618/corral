// CORR-60 개인 에이전트 → 프로필 지정·그룹 에이전트 멤버 — 순수 함수(`shared/user-profile-agents.ts` · `shared/repo-groups.ts` 에이전트 확장).
// A2(지정 판정·A-P·무작위 조작 열·점검기 양성 대조) · A4 순수 부분(그룹으로 옮기기·빼기·Q 확장) · A5 배치 규칙(D3·D4). 경로·이름은 지어낸 값.
import { describe, expect, it } from 'vitest'
import {
  agentCountOf,
  agentInvariantHolds,
  agentOwnerOf,
  assignAgent,
  forgetAgent,
  isAgentShown,
  moveAgents,
  readUserProfileAgents,
  type UserProfileAgents,
} from './user-profile-agents.js'
import {
  AGENT_NOT_ASSIGNED_REASON,
  arrangeRepoGroups,
  createRepoGroup,
  deleteRepoGroup,
  moveAgentToRepoGroup,
  moveToRepoGroup,
  placeSidebarAgents,
  reconcileRepoGroupAgents,
  reconcileRepoGroups,
  removeAgentFromRepoGroup,
  removeFromRepoGroup,
  renameRepoGroup,
  repoGroupInvariantHolds,
  setRepoGroupCollapsed,
  EMPTY_REPO_GROUPS,
  NO_REPO_GROUP_AGENTS,
  type RepoGroupAgents,
  type RepoGroupStore,
} from './repo-groups.js'
import { claimRepos, createProfile, deleteProfile, forgetRepo, isRepoVisible, moveRepo, normalizeUserProfiles, renameProfile, switchProfile, type UserProfileStore } from './user-profiles.js'
import type { SidebarSection } from './sidebar-sections.js'

const PROFILES: UserProfileStore = normalizeUserProfiles({
  prefs: { userProfiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }], activeUserProfileId: 'work', userProfileRepos: { '/repo/a': 'work', '/repo/b': 'work', '/repo/c': 'work', '/repo/h': 'home' } },
  newId: () => 'never',
})
const asActive = (store: UserProfileStore, id: string): UserProfileStore => ({ ...store, activeId: id })

describe('지정 판정 (A2 ①~④ · D10)', () => {
  const agents: UserProfileAgents = { x: 'home', y: 'work', z: 'gone' }
  it('① 지정 없음 → 모든 프로필에서 보인다', () => {
    for (const id of ['home', 'work']) expect(isAgentShown({ store: asActive(PROFILES, id), agents, agentId: 'default' })).toBe(true)
  })
  it('② 지정 → 그 프로필에서만', () => {
    expect(isAgentShown({ store: asActive(PROFILES, 'home'), agents, agentId: 'x' })).toBe(true)
    expect(isAgentShown({ store: asActive(PROFILES, 'work'), agents, agentId: 'x' })).toBe(false)
    expect(isAgentShown({ store: asActive(PROFILES, 'work'), agents, agentId: 'y' })).toBe(true)
    expect(isAgentShown({ store: asActive(PROFILES, 'home'), agents, agentId: 'y' })).toBe(false)
  })
  it('③ 없는 프로필 지정 → 모든 프로필(fail-open)', () => {
    expect(agentOwnerOf({ store: PROFILES, agents, agentId: 'z' })).toBeNull()
    for (const id of ['home', 'work']) expect(isAgentShown({ store: asActive(PROFILES, id), agents, agentId: 'z' })).toBe(true)
  })
  it('저장을 읽기 전(store null) 에는 모두 보인다(hydrate 틈 — 제약 7)', () => {
    expect(isAgentShown({ store: null, agents, agentId: 'x' })).toBe(true)
  })
  it('④ 지정 바꾸기·「모든 프로필」 로 되돌리기 · 같은 값이면 같은 객체 · 없는 프로필은 거절(변화 0)', () => {
    const one = assignAgent({ store: PROFILES, agents: {}, agentId: 'x', to: 'home' })
    expect(one).toEqual({ x: 'home' })
    const two = assignAgent({ store: PROFILES, agents: one, agentId: 'x', to: 'work' })
    expect(two).toEqual({ x: 'work' })
    expect(assignAgent({ store: PROFILES, agents: two, agentId: 'x', to: 'work' })).toBe(two)
    expect(assignAgent({ store: PROFILES, agents: two, agentId: 'x', to: null })).toEqual({})
    expect(assignAgent({ store: PROFILES, agents: two, agentId: 'x', to: 'gone' })).toBe(two)
  })
  it('읽기 — 문자열 → 문자열 줄만 남긴다', () => {
    expect(readUserProfileAgents({ x: 'home', y: 3, '': 'work', z: '' })).toEqual({ x: 'home' })
    expect(readUserProfileAgents(null)).toEqual({})
    expect(readUserProfileAgents(['x'])).toEqual({})
  })
})

describe('프로필 삭제·보관·재등장 (A2 ⑤~⑦ · D8·D9)', () => {
  it('⑤ 프로필 삭제 → 그 프로필 지정 에이전트는 삭제 뒤 활성 프로필로, 다른 지정 그대로', () => {
    const three = createProfile({ store: PROFILES, name: '묶음', id: 'side' })
    if (three.kind !== 'ok') throw new Error('만들기 실패')
    const agents = { x: 'side', y: 'home', w: 'work' }
    // 활성(side)을 지운다 → 남은 첫 프로필(home)이 활성.
    const deleted = deleteProfile({ store: three.store, id: 'side' })
    if (deleted.kind !== 'ok') throw new Error('삭제 실패')
    expect(deleted.store.activeId).toBe('home')
    expect(moveAgents({ agents, from: 'side', to: deleted.store.activeId })).toEqual({ x: 'home', y: 'home', w: 'work' })
    // 활성이 아닌 프로필을 지우면 지금 활성으로.
    const other = deleteProfile({ store: asActive(three.store, 'work'), id: 'side' })
    if (other.kind !== 'ok') throw new Error('삭제 실패')
    expect(moveAgents({ agents, from: 'side', to: other.store.activeId })).toEqual({ x: 'work', y: 'home', w: 'work' })
    expect(moveAgents({ agents, from: 'none', to: 'home' })).toBe(agents)
  })
  it('⑥ 보관 성공 → 그 id 의 지정·소속을 지운다', () => {
    const store: RepoGroupStore = { groups: [{ id: 'g1', profileId: 'work', name: '묶음' }], members: { '/repo/a': 'g1' }, collapsed: [] }
    expect(forgetAgent({ agents: { x: 'work', y: 'home' }, agentId: 'x' })).toEqual({ y: 'home' })
    const left = removeAgentFromRepoGroup({ store, agentMembers: { x: 'g1' }, agentId: 'x' })
    expect(left.agentMembers).toEqual({})
    expect(left.store).toBe(store)
    const same = { y: 'home' }
    expect(forgetAgent({ agents: same, agentId: 'x' })).toBe(same)
  })
  it('⑦ 목록에서 빠졌다 다시 나타난 id → 지정·소속이 그대로 산다(차집합 정리 없음)', () => {
    const owners = { x: 'work' }
    const store: RepoGroupStore = { groups: [{ id: 'g1', profileId: 'work', name: '묶음' }], members: {}, collapsed: [] }
    const agentMembers: RepoGroupAgents = { x: 'g1' }
    // 목록이 비어도(첫 읽기 실패 — 기본 한 행) 정리는 목록을 보지 않는다.
    const reconciled = reconcileRepoGroups({ store, profiles: PROFILES, agents: { members: agentMembers, owners } })
    expect(reconciled).toBe(store)
    expect(reconcileRepoGroupAgents({ store: reconciled, agents: { members: agentMembers, owners } })).toBe(agentMembers)
    // 다시 나타난 뒤 — 그 그룹 줄에 그대로 실린다.
    const rows = arrangeRepoGroups({ sections: [repoSection('/repo/c')], store: reconciled, profileId: 'work', agents: { members: agentMembers, shown: ['default', 'x'] } })
    expect(rows.flatMap((row) => (row.kind === 'repo-group' ? [`${row.group.id}:${row.agents.join(',')}`] : []))).toEqual(['g1:x'])
    // 빠진 동안은 그 그룹이 그려지지 않는다(보이는 멤버 0) — 저장은 그대로.
    expect(arrangeRepoGroups({ sections: [repoSection('/repo/c')], store: reconciled, profileId: 'work', agents: { members: agentMembers, shown: ['default'] } }).some((row) => row.kind === 'repo-group')).toBe(false)
  })
  it('삭제 확인 수 — 지금 목록에 있는 그 프로필 지정만', () => {
    expect(agentCountOf({ agents: { x: 'home', y: 'home', gone: 'home', w: 'work' }, id: 'home', agentIds: ['default', 'x', 'y', 'w'] })).toBe(2)
    expect(agentCountOf({ agents: {}, id: 'home', agentIds: ['default'] })).toBe(0)
  })
})

describe('에이전트를 그룹에 (A4 순수 · Q 확장)', () => {
  const base: RepoGroupStore = {
    groups: [
      { id: 'g1', profileId: 'work', name: '묶음' },
      { id: 'g2', profileId: 'work', name: '사이드' },
      { id: 'gh', profileId: 'home', name: '개인 묶음' },
    ],
    members: { '/repo/a': 'g1', '/repo/b': 'g2', '/repo/h': 'gh' },
    collapsed: [],
  }
  const owners: UserProfileAgents = { x: 'work', y: 'work', p: 'home' }
  it('① 그룹으로 옮기기 → 지정 프로필의 그룹으로, 옛 그룹에서 빠짐', () => {
    const first = moveAgentToRepoGroup({ store: base, agents: { members: {}, owners }, agentId: 'x', groupId: 'g1' })
    if (first.kind !== 'ok') throw new Error(first.reason)
    expect(first.agentMembers).toEqual({ x: 'g1' })
    const second = moveAgentToRepoGroup({ store: first.store, agents: { members: first.agentMembers, owners }, agentId: 'x', groupId: 'g2' })
    if (second.kind !== 'ok') throw new Error(second.reason)
    expect(second.agentMembers).toEqual({ x: 'g2' })
    expect(repoGroupInvariantHolds({ store: second.store, profiles: PROFILES, agents: { members: second.agentMembers, owners } })).toBe(true)
  })
  it('다른 프로필의 그룹·없는 그룹은 거절', () => {
    expect(moveAgentToRepoGroup({ store: base, agents: { members: {}, owners }, agentId: 'x', groupId: 'gh' }).kind).toBe('rejected')
    expect(moveAgentToRepoGroup({ store: base, agents: { members: {}, owners }, agentId: 'x', groupId: 'nope' }).kind).toBe('rejected')
  })
  it('② 그룹에서 빼기 → 소속 없음', () => {
    const out = removeAgentFromRepoGroup({ store: base, agentMembers: { x: 'g1', y: 'g1' }, agentId: 'x' })
    expect(out.agentMembers).toEqual({ y: 'g1' })
  })
  it('③ 지정 없는 에이전트는 멤버가 될 수 없다 — 이유를 돌려주고 변화 0', () => {
    const result = moveAgentToRepoGroup({ store: base, agents: { members: {}, owners }, agentId: 'default', groupId: 'g1' })
    expect(result).toEqual({ kind: 'rejected', reason: AGENT_NOT_ASSIGNED_REASON })
  })
  it('④ 지정을 다른 프로필·「모든 프로필」 로 바꾸면 정리 한 곳이 소속을 지운다', () => {
    const members: RepoGroupAgents = { x: 'g1', y: 'g2' }
    for (const next of [assignAgent({ store: PROFILES, agents: owners, agentId: 'x', to: 'home' }), assignAgent({ store: PROFILES, agents: owners, agentId: 'x', to: null })]) {
      const store = reconcileRepoGroups({ store: base, profiles: PROFILES, agents: { members, owners: next } })
      expect(reconcileRepoGroupAgents({ store, agents: { members, owners: next } })).toEqual({ y: 'g2' })
    }
  })
  it('⑤ 그룹 삭제 → 에이전트 멤버는 섹션으로(소속 지움), 지정 그대로', () => {
    const members: RepoGroupAgents = { x: 'g1' }
    const deleted = deleteRepoGroup({ store: base, id: 'g1', agentMembers: members })
    const store = reconcileRepoGroups({ store: deleted, profiles: PROFILES, agents: { members, owners } })
    expect(reconcileRepoGroupAgents({ store, agents: { members, owners } })).toEqual({})
    expect(owners).toEqual({ x: 'work', y: 'work', p: 'home' })
  })
  it('⑤ R1-grok-1 — 레포 그룹 삭제 뒤 **다른** 에이전트만 그룹이 이름·접힘과 함께 남는다', () => {
    const onlyAgent: RepoGroupStore = { ...base, members: { '/repo/a': 'g1', '/repo/h': 'gh' }, collapsed: ['g2'] }
    const members: RepoGroupAgents = { y: 'g2' }
    expect(reconcileRepoGroups({ store: onlyAgent, profiles: PROFILES, agents: { members, owners } })).toBe(onlyAgent)
    const deleted = deleteRepoGroup({ store: onlyAgent, id: 'g1', agentMembers: members })
    expect(deleted.groups).toEqual([{ id: 'g2', profileId: 'work', name: '사이드' }, { id: 'gh', profileId: 'home', name: '개인 묶음' }])
    expect(deleted.collapsed).toEqual(['g2'])
    // 정리를 거쳐도 그대로(정리가 덮는 것이 아니라 조작 결과가 맞다).
    expect(reconcileRepoGroups({ store: deleted, profiles: PROFILES, agents: { members, owners } })).toBe(deleted)
    expect(reconcileRepoGroupAgents({ store: deleted, agents: { members, owners } })).toBe(members)
    // 지운 그룹 자신의 에이전트 멤버는 그 그룹을 살리지 못한다.
    expect(deleteRepoGroup({ store: onlyAgent, id: 'g2', agentMembers: members }).groups.map((group) => group.id)).toEqual(['g1', 'gh'])
  })
  it('⑥ 마지막 레포 멤버가 빠져도 에이전트 멤버가 있으면 남고, 에이전트도 0 이면 없어진다', () => {
    const kept = removeFromRepoGroup({ store: base, root: '/repo/a', agentMembers: { x: 'g1' } })
    expect(kept.groups.map((group) => group.id)).toContain('g1')
    // 같은 조작을 에이전트 재료 없이 하면 base 와 같다(레포만일 때 결과 불변 — A15③).
    expect(removeFromRepoGroup({ store: base, root: '/repo/a', agentMembers: {} }).groups.map((group) => group.id)).not.toContain('g1')
    const gone = removeAgentFromRepoGroup({ store: kept, agentMembers: { x: 'g1' }, agentId: 'x' })
    expect(gone.store.groups.map((group) => group.id)).not.toContain('g1')
    // 레포를 다른 그룹으로 옮겨도 같은 규칙.
    const moved = moveToRepoGroup({ store: base, profiles: PROFILES, root: '/repo/a', groupId: 'g2', agentMembers: { x: 'g1' } })
    if (moved.kind !== 'ok') throw new Error(moved.reason)
    expect(moved.store.groups.map((group) => group.id)).toContain('g1')
    // 「새 그룹으로」 도.
    const created = createRepoGroup({ store: base, profiles: PROFILES, root: '/repo/a', repoName: 'a', id: 'g9', agentMembers: { x: 'g1' } })
    if (created.kind !== 'ok') throw new Error(created.reason)
    expect(created.store.groups.map((group) => group.id)).toEqual(['g1', 'g2', 'gh', 'g9'])
  })
  it('⑥ 정리도 같은 규칙 — 레포 멤버 0 · 유효 에이전트 멤버 1 이면 그룹이 남는다', () => {
    const onlyAgent: RepoGroupStore = { ...base, members: { '/repo/b': 'g2', '/repo/h': 'gh' } }
    expect(reconcileRepoGroups({ store: onlyAgent, profiles: PROFILES, agents: { members: { x: 'g1' }, owners } })).toBe(onlyAgent)
    // 에이전트 재료가 없으면 base 정리(빈 그룹 지움).
    expect(reconcileRepoGroups({ store: onlyAgent, profiles: PROFILES, agents: NO_REPO_GROUP_AGENTS }).groups.map((group) => group.id)).toEqual(['g2', 'gh'])
    // 지정이 다른 멤버는 그룹을 살리지 못한다(Q② 확장).
    expect(reconcileRepoGroups({ store: onlyAgent, profiles: PROFILES, agents: { members: { p: 'g1' }, owners } }).groups.map((group) => group.id)).toEqual(['g2', 'gh'])
  })
  it('⑦ 프로필 삭제 → 그 프로필 그룹 없어짐 · 에이전트는 활성 프로필 지정 · 그룹 밖', () => {
    const members: RepoGroupAgents = { p: 'gh' }
    const deleted = deleteProfile({ store: asActive(PROFILES, 'work'), id: 'home' })
    if (deleted.kind !== 'ok') throw new Error('삭제 실패')
    const nextOwners = moveAgents({ agents: owners, from: 'home', to: deleted.store.activeId })
    expect(nextOwners.p).toBe('work')
    const store = reconcileRepoGroups({ store: base, profiles: deleted.store, agents: { members, owners: nextOwners } })
    expect(store.groups.map((group) => group.id)).not.toContain('gh')
    expect(reconcileRepoGroupAgents({ store, agents: { members, owners: nextOwners } })).toEqual({})
  })
  it('⑧ 그룹 이름 바꾸기·접기는 에이전트 소속을 바꾸지 않는다', () => {
    const members: RepoGroupAgents = { x: 'g1' }
    const renamed = renameRepoGroup({ store: base, id: 'g1', name: '새 이름' })
    if (renamed.kind !== 'ok') throw new Error(renamed.reason)
    const folded = setRepoGroupCollapsed({ store: renamed.store, id: 'g1', collapsed: true })
    const store = reconcileRepoGroups({ store: folded, profiles: PROFILES, agents: { members, owners } })
    expect(reconcileRepoGroupAgents({ store, agents: { members, owners } })).toBe(members)
  })
})

describe('배치 — 「한 번만 그린다」 (A5 규칙 · D3·D4)', () => {
  const store: RepoGroupStore = {
    groups: [
      { id: 'g1', profileId: 'work', name: '묶음' },
      { id: 'g2', profileId: 'work', name: '에이전트만' },
    ],
    members: { '/repo/b': 'g1' },
    collapsed: [],
  }
  const agentMembers: RepoGroupAgents = { x: 'g1', y: 'g2' }
  const shown = ['default', 'x', 'y', 'z', 'free']
  const sections = ['/repo/a', '/repo/b', '/repo/c'].map((root) => repoSection(root))
  const label = (rows: ReturnType<typeof arrangeRepoGroups>): string[] =>
    rows.map((row) => (row.kind === 'section' && row.section.kind === 'repo' ? row.section.repo.root : row.kind === 'repo-group' ? `${row.group.id}[${row.sections.map((section) => section.repo.root).join(',')}|${row.agents.join(',')}]` : row.section.kind))
  it('레포 멤버가 보이는 그룹은 첫 멤버 자리, 에이전트만 보이는 그룹은 끝(만든 순서)', () => {
    const rows = arrangeRepoGroups({ sections, store, profileId: 'work', agents: { members: agentMembers, shown } })
    expect(label(rows)).toEqual(['/repo/a', 'g1[/repo/b|x]', '/repo/c', 'g2[|y]'])
    const placed = placeSidebarAgents({ shown, drawnRows: rows })
    expect([...placed.inGroups].sort()).toEqual(['x', 'y'])
    expect(placed.section).toEqual(['default', 'z', 'free'])
  })
  it('레포 멤버가 필터로 안 보이면 그 그룹도 끝으로', () => {
    const rows = arrangeRepoGroups({ sections: sections.filter((section) => section.kind === 'repo' && section.repo.root !== '/repo/b'), store, profileId: 'work', agents: { members: agentMembers, shown } })
    expect(label(rows)).toEqual(['/repo/a', '/repo/c', 'g1[|x]', 'g2[|y]'])
  })
  it('그리지 않는 분기(빈 안내·필터 지우기) — 그룹 줄이 없으니 모두 섹션', () => {
    expect(placeSidebarAgents({ shown, drawnRows: [] }).section).toEqual(shown)
  })
  it('에이전트 재료를 주지 않으면(groupBy none 등) 그룹 줄에 에이전트 0 · 에이전트만 그룹 줄 없음', () => {
    const rows = arrangeRepoGroups({ sections, store, profileId: 'work' })
    expect(label(rows)).toEqual(['/repo/a', 'g1[/repo/b|]', '/repo/c'])
  })
  it('다른 프로필의 그룹·보이지 않는 에이전트는 싣지 않는다', () => {
    const rows = arrangeRepoGroups({ sections, store, profileId: 'home', agents: { members: agentMembers, shown } })
    expect(rows.some((row) => row.kind === 'repo-group')).toBe(false)
    const hidden = arrangeRepoGroups({ sections, store, profileId: 'work', agents: { members: agentMembers, shown: ['default'] } })
    expect(label(hidden)).toEqual(['/repo/a', 'g1[/repo/b|]', '/repo/c'])
  })
})

describe('점검기 양성 대조 (A2 ⑨)', () => {
  const store = PROFILES
  const agents: UserProfileAgents = { x: 'work' }
  const ids = ['default', 'x']
  const right = (profileId: string): string[] => (profileId === 'work' ? ['default', 'x'] : ['default'])
  it('맞는 배치는 통과', () => {
    expect(agentInvariantHolds({ store, agents, agentIds: ids, drawn: right })).toBe(true)
  })
  it('A-P 위반 — 두 번 그림을 잡는다', () => {
    expect(agentInvariantHolds({ store, agents, agentIds: ids, drawn: (id) => [...right(id), 'default'] })).toBe(false)
  })
  it('A-P 위반 — 어디에도 없음을 잡는다', () => {
    expect(agentInvariantHolds({ store, agents, agentIds: ids, drawn: (id) => right(id).filter((agentId) => agentId !== 'x') })).toBe(false)
    expect(agentInvariantHolds({ store, agents, agentIds: ids, drawn: () => [] })).toBe(false)
  })
  it('A-P 위반 — 다른 프로필에 새어 나옴·목록에 없는 id 를 잡는다', () => {
    expect(agentInvariantHolds({ store, agents, agentIds: ids, drawn: () => ['default', 'x'] })).toBe(false)
    expect(agentInvariantHolds({ store, agents, agentIds: ids, drawn: (id) => [...right(id), 'ghost'] })).toBe(false)
  })
  const groups: RepoGroupStore = { groups: [{ id: 'g1', profileId: 'work', name: '묶음' }], members: { '/repo/a': 'g1' }, collapsed: [] }
  it('Q 확장 — 맞는 소속은 통과', () => {
    expect(repoGroupInvariantHolds({ store: groups, profiles: PROFILES, agents: { members: { x: 'g1' }, owners: { x: 'work' } } })).toBe(true)
  })
  it('Q② 위반 — 지정 없는 멤버를 잡는다', () => {
    expect(repoGroupInvariantHolds({ store: groups, profiles: PROFILES, agents: { members: { x: 'g1' }, owners: {} } })).toBe(false)
  })
  it('Q② 위반 — 다른 프로필 지정 멤버를 잡는다', () => {
    expect(repoGroupInvariantHolds({ store: groups, profiles: PROFILES, agents: { members: { x: 'g1' }, owners: { x: 'home' } } })).toBe(false)
  })
  it('Q③ 위반 — 레포·에이전트 멤버 0 그룹을 잡는다(에이전트 멤버가 있으면 통과)', () => {
    const empty: RepoGroupStore = { ...groups, members: {} }
    expect(repoGroupInvariantHolds({ store: empty, profiles: PROFILES, agents: { members: {}, owners: { x: 'work' } } })).toBe(false)
    expect(repoGroupInvariantHolds({ store: empty, profiles: PROFILES, agents: { members: { x: 'g1' }, owners: { x: 'work' } } })).toBe(true)
  })
})

describe('무작위 조작 열 (A2 ⑧ — 시드 고정, 단계마다 A-P · Q 확장)', () => {
  type World = { profiles: UserProfileStore; owners: UserProfileAgents; groups: RepoGroupStore; agentMembers: RepoGroupAgents; agentIds: string[]; parked: string[]; roots: string[] }
  const ALL_ROOTS = ['/repo/a', '/repo/b', '/repo/c', '/repo/d', '/repo/e']
  function rng(seed: number): () => number {
    let value = seed >>> 0
    return () => {
      value = (value + 0x6d2b79f5) >>> 0
      let t = value
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }
  /** 훅이 하는 것과 같은 정리 — 귀속 기록(claim) → 그룹 정리 → 에이전트 소속 정리. */
  function settle(world: World): World {
    const profiles = claimRepos({ store: world.profiles, roots: world.roots })
    const agents = { members: world.agentMembers, owners: world.owners }
    const groups = reconcileRepoGroups({ store: world.groups, profiles, agents })
    return { ...world, profiles, groups, agentMembers: reconcileRepoGroupAgents({ store: groups, agents }) }
  }
  /** 프로필 `profileId` 를 활성으로 놓고 그린 에이전트(그룹 안 + 섹션). `mode` = 사이드바 모드·분기. */
  function drawn(world: World, profileId: string, mode: 'repo' | 'none' | 'filtered'): string[] {
    const profiles = asActive(world.profiles, profileId)
    const shown = world.agentIds.filter((agentId) => isAgentShown({ store: profiles, agents: world.owners, agentId }))
    const visibleRoots = world.roots.filter((root) => isRepoVisible({ store: profiles, root }))
    const sections: SidebarSection[] = mode === 'none' ? [{ kind: 'all', items: [] }] : visibleRoots.map((root) => repoSection(root))
    const rows = arrangeRepoGroups({ sections, store: world.groups, profileId, agents: mode === 'repo' ? { members: world.agentMembers, shown } : undefined })
    // 프로필에 레포 0 이면 빈 안내 분기, `filtered` 면 「필터 지우기」 분기 — 둘 다 그룹 줄을 그리지 않는다.
    const drawnRows = mode === 'filtered' || visibleRoots.length === 0 ? [] : rows
    const placed = placeSidebarAgents({ shown, drawnRows })
    return [...drawnRows.flatMap((row) => (row.kind === 'repo-group' ? row.agents : [])), ...placed.section]
  }
  const pick = <T,>(random: () => number, list: readonly T[]): T | undefined => list[Math.floor(random() * list.length)]

  it.each([1, 7, 60, 2026])('시드 %i — 500 단계', (seed) => {
    const random = rng(seed)
    let world: World = settle({ profiles: PROFILES, owners: {}, groups: EMPTY_REPO_GROUPS, agentMembers: {}, agentIds: ['default', 'x', 'y', 'z'], parked: [], roots: [...ALL_ROOTS] })
    // 새 id 순번 — world 밖에 둔다(객체 펼치기 순서에 따라 되돌아가지 않게).
    let counter = 0
    const done: Record<string, number> = {}
    let joined = 0
    let withAgentMembers = 0
    let preSettleChecks = 0
    const modes: ('repo' | 'none' | 'filtered')[] = ['repo', 'none', 'filtered']
    for (let step = 0; step < 500; step++) {
      const op = Math.floor(random() * 18)
      const id = (prefix: string): string => `${prefix}${++counter}`
      const profileIds = world.profiles.profiles.map((profile) => profile.id)
      const groupIds = world.groups.groups.map((group) => group.id)
      let name = ''
      // 그룹 조작이면 조작 직후·정리 전 단언을 건다(R1-grok-1 — 정리가 조작 함수 결함을 덮지 못하게). `expectedMembers` = 그 조작 뒤 맞는 에이전트 소속.
      let groupOp = false
      let expectedMembers: RepoGroupAgents | null = null
      switch (op) {
        case 0: {
          name = 'profile-create'
          const made = createProfile({ store: world.profiles, name: `프로필 ${counter + 1}`, id: id('p') })
          if (made.kind === 'ok') world = { ...world, profiles: made.store }
          break
        }
        case 1:
          name = 'profile-switch'
          world = { ...world, profiles: switchProfile({ store: world.profiles, id: pick(random, profileIds) ?? '' }) }
          break
        case 2: {
          name = 'profile-rename'
          const renamed = renameProfile({ store: world.profiles, id: pick(random, profileIds) ?? '', name: `이름 ${step}` })
          if (renamed.kind === 'ok') world = { ...world, profiles: renamed.store }
          break
        }
        case 3: {
          name = 'profile-delete'
          const target = pick(random, profileIds) ?? ''
          const deleted = deleteProfile({ store: world.profiles, id: target })
          if (deleted.kind === 'ok') world = { ...world, profiles: deleted.store, owners: moveAgents({ agents: world.owners, from: target, to: deleted.store.activeId }) }
          break
        }
        case 4:
        case 5:
          name = 'agent-assign'
          world = { ...world, owners: assignAgent({ store: world.profiles, agents: world.owners, agentId: pick(random, world.agentIds) ?? '', to: random() < 0.25 ? null : (pick(random, profileIds) ?? null) }) }
          break
        case 6:
        case 7:
        case 16: {
          name = 'agent-group-move'
          // 대개(80%)는 지정 프로필의 그룹을 고른다 — 나머지는 아무 그룹(거절 길).
          const agentId = pick(random, world.agentIds) ?? ''
          const fitting = world.groups.groups.filter((group) => group.profileId === world.owners[agentId]).map((group) => group.id)
          const groupId = (random() < 0.8 ? pick(random, fitting) : undefined) ?? pick(random, groupIds) ?? ''
          const moved = moveAgentToRepoGroup({ store: world.groups, agents: { members: world.agentMembers, owners: world.owners }, agentId, groupId })
          if (moved.kind === 'ok' && moved.agentMembers !== world.agentMembers) joined += 1
          if (moved.kind === 'ok') world = { ...world, groups: moved.store, agentMembers: moved.agentMembers }
          groupOp = true
          break
        }
        case 8: {
          name = 'agent-group-leave'
          const left = removeAgentFromRepoGroup({ store: world.groups, agentMembers: world.agentMembers, agentId: pick(random, world.agentIds) ?? '' })
          world = { ...world, groups: left.store, agentMembers: left.agentMembers }
          groupOp = true
          break
        }
        case 9: {
          name = 'group-delete'
          const target = pick(random, groupIds) ?? ''
          world = { ...world, groups: deleteRepoGroup({ store: world.groups, id: target, agentMembers: world.agentMembers }) }
          // 지운 그룹의 에이전트 소속만 정리가 지운다(삭제는 그룹 칸만 돌려준다).
          expectedMembers = Object.fromEntries(Object.entries(world.agentMembers).filter(([, groupId]) => groupId !== target))
          groupOp = true
          break
        }
        case 10: {
          name = 'repo-group-create'
          const root = pick(random, world.roots) ?? ''
          const made = createRepoGroup({ store: world.groups, profiles: world.profiles, root, repoName: root.slice(6), id: id('g'), agentMembers: world.agentMembers })
          if (made.kind === 'ok') world = { ...world, groups: made.store }
          groupOp = true
          break
        }
        case 11: {
          name = 'repo-group-move'
          const moved = moveToRepoGroup({ store: world.groups, profiles: world.profiles, root: pick(random, world.roots) ?? '', groupId: pick(random, groupIds) ?? '', agentMembers: world.agentMembers })
          if (moved.kind === 'ok') world = { ...world, groups: moved.store }
          groupOp = true
          break
        }
        case 12: {
          name = 'repo-move-profile'
          const moved = moveRepo({ store: world.profiles, root: pick(random, world.roots) ?? '', to: pick(random, profileIds) ?? '' })
          if (moved.kind === 'ok') world = { ...world, profiles: moved.store }
          break
        }
        case 13: {
          name = 'repo-remove-or-readd'
          const root = pick(random, ALL_ROOTS) ?? ''
          if (world.roots.includes(root) && world.roots.length > 1)
          {
            world = { ...world, roots: world.roots.filter((item) => item !== root), profiles: forgetRepo({ store: world.profiles, root }), groups: removeFromRepoGroup({ store: world.groups, root, agentMembers: world.agentMembers }) }
            groupOp = true
          }
          else if (!world.roots.includes(root)) world = { ...world, roots: [...world.roots, root] }
          break
        }
        case 14: {
          name = 'agent-archive'
          const agentId = pick(random, world.agentIds.filter((item) => item !== 'default'))
          if (agentId !== undefined) {
            const left = removeAgentFromRepoGroup({ store: world.groups, agentMembers: world.agentMembers, agentId })
            world = { ...world, agentIds: world.agentIds.filter((item) => item !== agentId), owners: forgetAgent({ agents: world.owners, agentId }), groups: left.store, agentMembers: left.agentMembers }
            groupOp = true
          }
          break
        }
        case 15: {
          // 목록에서 빠짐(집 읽기 실패 등 — 정리 없음) ↔ 다시 나타남.
          name = 'agent-park-or-return'
          const back = pick(random, world.parked)
          if (back !== undefined && random() < 0.5) world = { ...world, agentIds: [...world.agentIds, back], parked: world.parked.filter((item) => item !== back) }
          else {
            const gone = pick(random, world.agentIds.filter((item) => item !== 'default'))
            if (gone !== undefined) world = { ...world, agentIds: world.agentIds.filter((item) => item !== gone), parked: [...world.parked, gone] }
          }
          break
        }
        default:
          name = random() < 0.5 ? 'agent-new' : 'group-collapse'
          if (name === 'agent-new') world = { ...world, agentIds: [...world.agentIds, id('a')] }
          else world = { ...world, groups: setRepoGroupCollapsed({ store: world.groups, id: pick(random, groupIds) ?? '', collapsed: random() < 0.5 }) }
      }
      done[name] = (done[name] ?? 0) + 1
      const at = `seed ${seed} step ${step} (${name})`
      if (groupOp) {
        // 조작 직후·정리 전 — Q(확장)가 서 있고, 정리가 그룹 칸·에이전트 소속을 고칠 것이 없다(그룹 0 이 되는 등 정리가 덮어 주는 결함을 여기서 잡는다).
        const members = expectedMembers ?? world.agentMembers
        expect(repoGroupInvariantHolds({ store: world.groups, profiles: claimRepos({ store: world.profiles, roots: world.roots }), agents: { members, owners: world.owners } }), `${at} 정리 전 Q`).toBe(true)
        const settled = settle(world)
        expect(settled.groups, `${at} 정리할 그룹 없음`).toEqual(world.groups)
        expect(settled.agentMembers, `${at} 정리할 소속 없음`).toEqual(members)
        preSettleChecks += 1
      }
      world = settle(world)
      if (Object.keys(world.agentMembers).length > 0) withAgentMembers += 1
      expect(repoGroupInvariantHolds({ store: world.groups, profiles: world.profiles, agents: { members: world.agentMembers, owners: world.owners } }), at).toBe(true)
      for (const mode of modes)
        expect(agentInvariantHolds({ store: world.profiles, agents: world.owners, agentIds: world.agentIds, drawn: (profileId) => drawn(world, profileId, mode) }), `${at} ${mode}`).toBe(true)
    }
    // 조작 부류가 다 한 번 이상 돌았다(열이 한쪽으로 쏠려 검사가 비지 않게).
    expect(Object.keys(done).sort()).toEqual(
      ['agent-archive', 'agent-assign', 'agent-group-leave', 'agent-group-move', 'agent-new', 'agent-park-or-return', 'group-collapse', 'group-delete', 'profile-create', 'profile-delete', 'profile-rename', 'profile-switch', 'repo-group-create', 'repo-group-move', 'repo-move-profile', 'repo-remove-or-readd'].sort(),
    )
    // 에이전트가 실제로 그룹에 들어간 단계가 있다(Q 확장 검사가 빈 소속만 보지 않게) — 마지막 상태가 아니라 열 전체로.
    expect(joined).toBeGreaterThan(0)
    expect(withAgentMembers).toBeGreaterThan(15)
    expect(preSettleChecks).toBeGreaterThan(100)
    console.log(`seed ${seed}: joined ${joined} · steps with agent members ${withAgentMembers}/500`)
  })
})

function repoSection(root: string): SidebarSection {
  const name = root.slice(root.lastIndexOf('/') + 1)
  return {
    kind: 'repo',
    repo: { root, name, error: null, worktrees: [] },
    items: [
      {
        repoRoot: root,
        repoName: name,
        worktree: { path: `${root}/w1`, parentPath: null, branch: 'b', isLinked: true, head: null, repoName: name, openWorkspaceId: null, workspace: null, gitStatus: { branch: 'b', upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, dirty: false, error: null }, displayName: null, comment: null },
      },
    ],
  }
}
