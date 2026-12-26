// CORR-58 레포 그룹 모델(`shared/repo-groups.ts`) — B2(조작과 불변식 Q)·B1④(깨진 저장)·배치(`arrangeRepoGroups`)·끌기 경계. 레포 경로는 지어낸 값.
import { describe, expect, it } from 'vitest'
import {
  arrangeRepoGroups,
  checkRepoGroupName,
  createRepoGroup,
  defaultRepoGroupName,
  deleteRepoGroup,
  EMPTY_REPO_GROUPS,
  expandRepoGroupDrop,
  limitRepoGroupDrop,
  moveToRepoGroup,
  NO_REPO_GROUP_AGENTS,
  readRepoGroupStore,
  reconcileRepoGroups,
  removeFromRepoGroup,
  renameRepoGroup,
  repoGroupInvariantHolds,
  repoGroupKey,
  rowCardPaths,
  setRepoGroupCollapsed,
  type RepoGroupChange,
  type RepoGroupStore,
} from './repo-groups.js'
import {
  claimRepos,
  createProfile,
  deleteProfile,
  forgetRepo,
  invariantHolds,
  moveRepo,
  normalizeUserProfiles,
  pruneRepos,
  renameProfile,
  switchProfile,
  type UserProfileStore,
} from './user-profiles.js'
import type { SidebarSection } from './sidebar-sections.js'

const ROOTS = ['/repo/a', '/repo/b', '/repo/c', '/repo/d']
const ok = (result: RepoGroupChange | { kind: 'ok'; store: UserProfileStore } | { kind: 'rejected'; reason: string }): never => {
  throw new Error(result.kind === 'rejected' ? `거절: ${result.reason}` : '형')
}
const groupsOk = (result: RepoGroupChange): RepoGroupStore => (result.kind === 'ok' ? result.store : ok(result))
const profilesOk = (result: { kind: 'ok'; store: UserProfileStore } | { kind: 'rejected'; reason: string }): UserProfileStore => (result.kind === 'ok' ? result.store : ok(result))

/** 「개인」(a·b·c)·「회사」(d), 「개인」 활성. */
function twoProfiles(): UserProfileStore {
  const base = claimRepos({ store: normalizeUserProfiles({ prefs: null, newId: () => 'home' }), roots: ['/repo/a', '/repo/b', '/repo/c'] })
  const renamed = profilesOk(renameProfile({ store: base, id: 'home', name: '개인' }))
  const withWork = profilesOk(createProfile({ store: renamed, name: '회사', id: 'work' }))
  return switchProfile({ store: claimRepos({ store: withWork, roots: ROOTS }), id: 'home' })
}
const nameOf = (root: string): string => root.split('/').at(-1) ?? root
const create = (input: { store: RepoGroupStore; profiles: UserProfileStore; root: string; id: string; name?: string }): RepoGroupStore =>
  groupsOk(createRepoGroup({ agentMembers: {}, ...input, repoName: nameOf(input.root) }))

describe('B2 그룹 조작과 불변식 Q', () => {
  const profiles = twoProfiles()

  it('B2① 「새 그룹으로」 — 그 레포 하나를 멤버로, 기본 이름 「<레포 이름> 그룹」, 같은 이름이 있으면 2·3', () => {
    let store = create({ store: EMPTY_REPO_GROUPS, profiles, root: '/repo/a', id: 'g1' })
    expect(store.groups).toEqual([{ id: 'g1', profileId: 'home', name: 'a 그룹' }])
    expect(store.members).toEqual({ '/repo/a': 'g1' })
    store = groupsOk(createRepoGroup({ agentMembers: {}, store, profiles, root: '/repo/b', repoName: 'a', id: 'g2' }))
    store = groupsOk(createRepoGroup({ agentMembers: {}, store, profiles, root: '/repo/c', repoName: 'A', id: 'g3' }))
    expect(store.groups.map((group) => group.name)).toEqual(['a 그룹', 'a 그룹 2', 'A 그룹 3'])
    // 다른 프로필은 같은 이름을 쓴다.
    store = groupsOk(createRepoGroup({ agentMembers: {}, store, profiles, root: '/repo/d', repoName: 'a', id: 'g4' }))
    expect(store.groups.find((group) => group.id === 'g4')?.name).toBe('a 그룹')
    expect(repoGroupInvariantHolds({ store, profiles })).toBe(true)
  })
  it('R1-claude-3 유일한 멤버인 레포의 「새 그룹으로」 — 곧 없어질 옛 그룹과 이름을 견주지 않는다(기본 이름이 같을 수 있고, 같은 이름 입력도 받는다)', () => {
    const old = create({ store: EMPTY_REPO_GROUPS, profiles, root: '/repo/a', id: 'g1' })
    expect(old.groups.map((group) => group.name)).toEqual(['a 그룹'])
    const byDefault = create({ store: old, profiles, root: '/repo/a', id: 'g2' })
    expect(byDefault.groups).toEqual([{ id: 'g2', profileId: 'home', name: 'a 그룹' }])
    expect(defaultRepoGroupName({ groups: removeFromRepoGroup({ agentMembers: {}, store: old, root: '/repo/a' }).groups, profileId: 'home', repoName: 'a' })).toBe('a 그룹')
    const typed = create({ store: old, profiles, root: '/repo/a', id: 'g3', name: 'A 그룹' })
    expect(typed.groups).toEqual([{ id: 'g3', profileId: 'home', name: 'A 그룹' }])
    expect(repoGroupInvariantHolds({ store: typed, profiles })).toBe(true)
    // 양성 대조 — 옛 그룹에 다른 멤버가 남으면 그 이름은 그대로 막힌다.
    const shared = groupsOk(moveToRepoGroup({ agentMembers: {}, store: old, profiles, root: '/repo/b', groupId: 'g1' }))
    expect(createRepoGroup({ agentMembers: {}, store: shared, profiles, root: '/repo/a', repoName: 'a', id: 'g4', name: 'a 그룹' })).toEqual({ kind: 'rejected', reason: '같은 이름의 그룹이 이미 있습니다' })
    expect(groupsOk(createRepoGroup({ agentMembers: {}, store: shared, profiles, root: '/repo/a', repoName: 'a', id: 'g5' })).groups.at(-1)?.name).toBe('a 그룹 2')
  })
  it('B2① 다른 그룹에 있던 레포를 「새 그룹으로」 — 옛 그룹에서 빠지고, 빈 그룹이 되면 없어진다', () => {
    let store = create({ store: EMPTY_REPO_GROUPS, profiles, root: '/repo/a', id: 'g1' })
    store = groupsOk(moveToRepoGroup({ agentMembers: {}, store: create({ store, profiles, root: '/repo/b', id: 'g2' }), profiles, root: '/repo/c', groupId: 'g1' }))
    store = create({ store, profiles, root: '/repo/b', id: 'g3' })
    expect(store.groups.map((group) => group.id)).toEqual(['g1', 'g3'])
    expect(store.members).toEqual({ '/repo/a': 'g1', '/repo/c': 'g1', '/repo/b': 'g3' })
  })
  it('B2① 긴 레포 이름은 40자에 맞춰 자른다', () => {
    const name = defaultRepoGroupName({ groups: [], profileId: 'home', repoName: 'x'.repeat(60) })
    expect([...name].length).toBe(40)
    expect(name.endsWith(' 그룹')).toBe(true)
  })
  it('B2② 「그룹으로 옮기기」 — 대상 그룹으로, 옛 그룹에서 빠짐(마지막 멤버면 옛 그룹 없어짐)', () => {
    let store = create({ store: create({ store: EMPTY_REPO_GROUPS, profiles, root: '/repo/a', id: 'g1' }), profiles, root: '/repo/b', id: 'g2' })
    store = groupsOk(moveToRepoGroup({ agentMembers: {}, store, profiles, root: '/repo/a', groupId: 'g2' }))
    expect(store.groups.map((group) => group.id)).toEqual(['g2'])
    expect(store.members).toEqual({ '/repo/a': 'g2', '/repo/b': 'g2' })
  })
  it('B2② 다른 프로필의 그룹·없는 그룹으로는 거절', () => {
    const store = create({ store: create({ store: EMPTY_REPO_GROUPS, profiles, root: '/repo/a', id: 'g1' }), profiles, root: '/repo/d', id: 'gw' })
    expect(moveToRepoGroup({ agentMembers: {}, store, profiles, root: '/repo/a', groupId: 'gw' }).kind).toBe('rejected')
    expect(moveToRepoGroup({ agentMembers: {}, store, profiles, root: '/repo/a', groupId: 'gone' }).kind).toBe('rejected')
  })
  it('B2③ 「그룹에서 빼기」 — 묶이지 않은 레포, 마지막 멤버면 그룹이 없어지고 그 접힘도 지운다', () => {
    let store = create({ store: EMPTY_REPO_GROUPS, profiles, root: '/repo/a', id: 'g1' })
    store = groupsOk(moveToRepoGroup({ agentMembers: {}, store, profiles, root: '/repo/b', groupId: 'g1' }))
    store = setRepoGroupCollapsed({ store, id: 'g1', collapsed: true })
    store = removeFromRepoGroup({ agentMembers: {}, store, root: '/repo/a' })
    expect(store).toEqual({ groups: [{ id: 'g1', profileId: 'home', name: 'a 그룹' }], members: { '/repo/b': 'g1' }, collapsed: ['g1'] })
    store = removeFromRepoGroup({ agentMembers: {}, store, root: '/repo/b' })
    expect(store).toEqual(EMPTY_REPO_GROUPS)
  })
  it('B2④ 이름 바꾸기 — 빈 이름·41자·제어 문자·같은 프로필 안 같은 이름(대소문자 무시)은 이유 있는 거절·변화 0, 다른 프로필의 같은 이름은 허용', () => {
    let store = create({ store: create({ store: EMPTY_REPO_GROUPS, profiles, root: '/repo/a', id: 'g1', name: '묶음' }), profiles, root: '/repo/b', id: 'g2', name: '사이드' })
    store = create({ store, profiles, root: '/repo/d', id: 'gw', name: '회사' })
    const before = JSON.stringify(store)
    for (const name of ['', '   ', 'x'.repeat(41), 'a\u0007b', '묶음', '  묶음  ']) {
      const result = renameRepoGroup({ store, id: 'g2', name })
      expect(result.kind, JSON.stringify(name)).toBe('rejected')
      if (result.kind === 'rejected') expect(result.reason.length).toBeGreaterThan(0)
    }
    expect(JSON.stringify(store)).toBe(before)
    // 대소문자 무시.
    const latin = create({ store, profiles, root: '/repo/c', id: 'g3', name: 'Side' })
    expect(renameRepoGroup({ store: latin, id: 'g1', name: 'SIDE' }).kind).toBe('rejected')
    // 다른 프로필의 같은 이름은 허용.
    expect(groupsOk(renameRepoGroup({ store, id: 'g1', name: '회사' })).groups.find((group) => group.id === 'g1')?.name).toBe('회사')
    // 앞뒤 공백은 뗀다 · 40자는 통과 · 자기 이름 그대로도 통과.
    expect(groupsOk(renameRepoGroup({ store, id: 'g1', name: '  개인 묶음  ' })).groups[0]?.name).toBe('개인 묶음')
    expect(renameRepoGroup({ store, id: 'g1', name: 'x'.repeat(40) }).kind).toBe('ok')
    expect(renameRepoGroup({ store, id: 'g1', name: '묶음' }).kind).toBe('ok')
    expect(renameRepoGroup({ store, id: 'gone', name: '새' }).kind).toBe('rejected')
  })
  it('B2⑤ 그룹 삭제 — 멤버는 묶이지 않은 레포, 레포 등록·귀속·순서 변화 0(프로필 저장은 손대지 않는다)', () => {
    let store = create({ store: EMPTY_REPO_GROUPS, profiles, root: '/repo/a', id: 'g1' })
    store = groupsOk(moveToRepoGroup({ agentMembers: {}, store, profiles, root: '/repo/b', groupId: 'g1' }))
    store = setRepoGroupCollapsed({ store, id: 'g1', collapsed: true })
    const profilesBefore = JSON.stringify(profiles)
    expect(deleteRepoGroup({ agentMembers: {}, store, id: 'g1' })).toEqual(EMPTY_REPO_GROUPS)
    expect(JSON.stringify(profiles)).toBe(profilesBefore)
    expect(deleteRepoGroup({ agentMembers: {}, store, id: 'gone' })).toBe(store)
  })
  it('B2⑥ 마지막 멤버가 빠지면 그룹이 없어진다 — 옮기기·빼기·프로필 옮기기·GUI 제거·prune 모든 경로', () => {
    const one = create({ store: EMPTY_REPO_GROUPS, profiles, root: '/repo/a', id: 'g1' })
    const other = create({ store: one, profiles, root: '/repo/b', id: 'g2' })
    expect(groupsOk(moveToRepoGroup({ agentMembers: {}, store: other, profiles, root: '/repo/a', groupId: 'g2' })).groups.map((group) => group.id)).toEqual(['g2'])
    expect(removeFromRepoGroup({ agentMembers: {}, store: one, root: '/repo/a' }).groups).toEqual([])
    expect(reconcileRepoGroups({ agents: NO_REPO_GROUP_AGENTS, store: one, profiles: profilesOk(moveRepo({ store: profiles, root: '/repo/a', to: 'work' })) }).groups).toEqual([])
    expect(reconcileRepoGroups({ agents: NO_REPO_GROUP_AGENTS, store: one, profiles: forgetRepo({ store: profiles, root: '/repo/a' }) }).groups).toEqual([])
    expect(reconcileRepoGroups({ agents: NO_REPO_GROUP_AGENTS, store: one, profiles: pruneRepos({ store: profiles, registered: ['/repo/b'] }) }).groups).toEqual([])
  })

  it('B2⑦ 무작위 조작 열(시드 고정, 400 단계) — 그룹 조작 직후(정리 전)·매 단계 정리 뒤 불변식 Q·P', () => {
    let seed = 0x5eed58
    const random = (): number => {
      seed |= 0
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const pick = <T,>(list: readonly T[]): T => {
      const item = list[Math.floor(random() * list.length)]
      if (item === undefined) throw new Error('빈 목록')
      return item
    }
    const pool = Array.from({ length: 8 }, (_, index) => `/repo/r${index}`)
    let roots: string[] = pool.slice(0, 5)
    let next = 0
    let people = claimRepos({ store: normalizeUserProfiles({ prefs: null, newId: () => `p${next++}` }), roots })
    let groups: RepoGroupStore = EMPTY_REPO_GROUPS
    const ops = ['group-new', 'group-move', 'group-leave', 'group-rename', 'group-delete', 'group-collapse', 'profile-new', 'profile-switch', 'profile-delete', 'repo-move', 'gui-remove', 'gui-add', 'pruned'] as const
    const counts: Record<string, number> = {}
    const accepted: Record<string, number> = {}
    for (let step = 0; step < 400; step++) {
      const op = pick(ops)
      counts[op] = (counts[op] ?? 0) + 1
      const before = groups
      const beforePeople = people
      switch (op) {
        case 'group-new':
          if (roots.length > 0) {
            const root = pick(roots)
            const result = createRepoGroup({ agentMembers: {}, store: groups, profiles: people, root, repoName: random() < 0.3 ? 'same' : nameOf(root), id: `g${next++}` })
            if (result.kind === 'ok') groups = result.store
          }
          break
        case 'group-move':
          if (roots.length > 0 && groups.groups.length > 0) {
            const result = moveToRepoGroup({ agentMembers: {}, store: groups, profiles: people, root: pick(roots), groupId: pick(groups.groups).id })
            if (result.kind === 'ok') groups = result.store
          }
          break
        case 'group-leave':
          if (roots.length > 0) groups = removeFromRepoGroup({ agentMembers: {}, store: groups, root: pick(roots) })
          break
        case 'group-rename':
          if (groups.groups.length > 0) {
            const result = renameRepoGroup({ store: groups, id: pick(groups.groups).id, name: pick(['묶음', '사이드', 'SIDE', 'side', '', 'x'.repeat(41)]) })
            if (result.kind === 'ok') groups = result.store
          }
          break
        case 'group-delete':
          if (groups.groups.length > 0) groups = deleteRepoGroup({ agentMembers: {}, store: groups, id: pick(groups.groups).id })
          break
        case 'group-collapse':
          if (groups.groups.length > 0) groups = setRepoGroupCollapsed({ store: groups, id: pick(groups.groups).id, collapsed: random() < 0.5 })
          break
        case 'profile-new': {
          const result = createProfile({ store: people, name: `프로필${next}`, id: `p${next++}` })
          if (result.kind === 'ok') people = result.store
          break
        }
        case 'profile-switch':
          people = switchProfile({ store: people, id: pick(people.profiles).id })
          break
        case 'profile-delete': {
          const result = deleteProfile({ store: people, id: pick(people.profiles).id })
          if (result.kind === 'ok') people = result.store
          break
        }
        case 'repo-move':
          if (roots.length > 0) {
            const result = moveRepo({ store: people, root: pick(roots), to: pick(people.profiles).id })
            if (result.kind === 'ok') people = result.store
          }
          break
        case 'gui-remove':
          if (roots.length > 0) {
            const root = pick(roots)
            roots = roots.filter((item) => item !== root)
            people = forgetRepo({ store: people, root })
            groups = removeFromRepoGroup({ agentMembers: {}, store: groups, root })
          }
          break
        case 'gui-add': {
          const candidates = pool.filter((root) => !roots.includes(root))
          if (candidates.length > 0) roots = [...roots, pick(candidates)]
          break
        }
        case 'pruned':
          // 앱 밖에서 등록이 사라짐 — 상태·등록 둘 다에서 빠진 root 의 귀속을 prune 이 지운다.
          if (roots.length > 0) {
            const root = pick(roots)
            roots = roots.filter((item) => item !== root)
            people = pruneRepos({ store: people, registered: roots })
          }
          break
      }
      // 그룹 조작은 스스로 Q 를 지킨다 — 정리(`reconcileRepoGroups`)에 기대지 않는다(보강 2, 리뷰 r1 R1-claude-1·R1-grok-1). 프로필 쪽 조작만 정리 몫.
      if (op.startsWith('group-')) expect(repoGroupInvariantHolds({ store: groups, profiles: people }), `단계 ${step} ${op} 정리 전 Q`).toBe(true)
      // 상태 도착 = 처음 본 레포 기록(훅과 같은 자리) → 그룹 훅의 정리.
      people = claimRepos({ store: people, roots })
      groups = reconcileRepoGroups({ agents: NO_REPO_GROUP_AGENTS, store: groups, profiles: people })
      if (groups !== before || people !== beforePeople) accepted[op] = (accepted[op] ?? 0) + 1
      expect(repoGroupInvariantHolds({ store: groups, profiles: people }), `단계 ${step} ${op} Q`).toBe(true)
      expect(invariantHolds({ store: people, roots }), `단계 ${step} ${op} P`).toBe(true)
    }
    // 조작 종류마다 실제로 상태를 바꾼 단계가 있다 — 「아무것도 안 해서 통과」 가 아니다.
    for (const op of ops) expect(accepted[op] ?? 0, op).toBeGreaterThan(0)
  })

  it.each([0x5eed58, 0xc0ff1e, 0x2a2a2a])('B2⑦ 그룹 조작 열(시드 %i, 프로필 둘 고정·파괴 연산 없음, 400 단계) — 조작 직후 Q·정리할 것 없음, 연산마다 실제 적용 ≥ 20, 거절 경로 각 ≥ 1 (R2-claude-1)', (seed0) => {
    let seed = seed0
    const random = (): number => {
      seed |= 0
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const pick = <T,>(list: readonly T[]): T => {
      const item = list[Math.floor(random() * list.length)]
      if (item === undefined) throw new Error('빈 목록')
      return item
    }
    // 「개인」(home): r0..r5 · 「회사」(work): r6..r9 — 귀속은 내내 그대로다(프로필 쪽 조작 없음). 그래서 정리는 할 일이 없어야 한다.
    const home = Array.from({ length: 6 }, (_, index) => `/repo/r${index}`)
    const work = Array.from({ length: 4 }, (_, index) => `/repo/r${index + 6}`)
    const people = switchProfile({ store: claimRepos({ store: profilesOk(createProfile({ store: claimRepos({ store: normalizeUserProfiles({ prefs: null, newId: () => 'home' }), roots: home }), name: '회사', id: 'work' })), roots: work }), id: 'home' })
    const roots = [...home, ...work]
    let groups: RepoGroupStore = EMPTY_REPO_GROUPS
    let next = 0
    const ops = ['group-new', 'group-move', 'group-leave', 'group-rename', 'group-delete', 'group-collapse'] as const
    const applied: Record<string, number> = {}
    const rejected: Record<string, number> = {}
    const take = (op: string, result: RepoGroupChange): void => {
      if (result.kind === 'rejected') {
        rejected[result.reason] = (rejected[result.reason] ?? 0) + 1
        return
      }
      if (result.store !== groups) applied[op] = (applied[op] ?? 0) + 1
      groups = result.store
    }
    const keep = (op: string, store: RepoGroupStore): void => take(op, { kind: 'ok', store })
    const NAMES = ['묶음', '사이드', 'SIDE', 'side', ' 묶음 ', '개인', '회사']
    for (let step = 0; step < 400; step++) {
      // 그룹이 없으면 새 그룹부터 — 다른 조작이 놓일 상태를 만든다.
      const op = groups.groups.length === 0 ? 'group-new' : pick(ops)
      switch (op) {
        case 'group-new':
          take(op, createRepoGroup({ agentMembers: {}, store: groups, profiles: people, root: pick(roots), repoName: pick(['a', 'b', 'same']), id: `g${next++}`, name: random() < 0.4 ? pick(NAMES) : undefined }))
          break
        case 'group-move':
          take(op, moveToRepoGroup({ agentMembers: {}, store: groups, profiles: people, root: pick(roots), groupId: pick(groups.groups).id }))
          break
        case 'group-leave':
          keep(op, removeFromRepoGroup({ agentMembers: {}, store: groups, root: pick(Object.keys(groups.members).length > 0 && random() < 0.7 ? Object.keys(groups.members) : roots) }))
          break
        case 'group-rename':
          take(op, renameRepoGroup({ store: groups, id: pick(groups.groups).id, name: random() < 0.15 ? `이름${next++}` : pick(NAMES) }))
          break
        case 'group-delete':
          if (random() < 0.5) keep(op, deleteRepoGroup({ agentMembers: {}, store: groups, id: pick(groups.groups).id }))
          break
        case 'group-collapse':
          keep(op, setRepoGroupCollapsed({ store: groups, id: pick(groups.groups).id, collapsed: random() < 0.5 }))
          break
      }
      expect(repoGroupInvariantHolds({ store: groups, profiles: people }), `단계 ${step} ${op} 조작 직후 Q`).toBe(true)
      expect(reconcileRepoGroups({ agents: NO_REPO_GROUP_AGENTS, store: groups, profiles: people }), `단계 ${step} ${op} 정리할 것 없음`).toBe(groups)
    }
    for (const op of ops) expect(applied[op] ?? 0, `${op} 실제 적용`).toBeGreaterThanOrEqual(20)
    expect(rejected['다른 프로필의 그룹입니다'] ?? 0, '거절 — 다른 프로필의 그룹').toBeGreaterThanOrEqual(1)
    expect(rejected['같은 이름의 그룹이 이미 있습니다'] ?? 0, '거절 — 같은 이름').toBeGreaterThanOrEqual(1)
  })
})

describe('B2⑦ 점검기 양성 대조 — 위반 종류마다 손으로 만든 깨진 저장에 false', () => {
  // 「개인」(home): a·b·c, 「회사」(work): d. 기준 저장(위반 없음)에서 한 군데씩만 깬다.
  const profiles = twoProfiles()
  const good: RepoGroupStore = {
    groups: [
      { id: 'g1', profileId: 'home', name: '묶음' },
      { id: 'gw', profileId: 'work', name: '묶음' },
    ],
    members: { '/repo/a': 'g1', '/repo/b': 'g1', '/repo/d': 'gw' },
    collapsed: ['g1'],
  }
  it('양성 대조의 기준 — 위반 없는 저장은 true', () => {
    expect(repoGroupInvariantHolds({ store: good, profiles })).toBe(true)
  })
  const broken: [string, RepoGroupStore][] = [
    ['그룹 id 중복', { ...good, groups: [...good.groups, { id: 'g1', profileId: 'home', name: '사이드' }] }],
    ['없는 프로필의 그룹', { ...good, groups: [...good.groups, { id: 'gx', profileId: 'gone', name: '사이드' }], members: { ...good.members, '/repo/c': 'gx' } }],
    ['멤버 0 그룹', { ...good, groups: [...good.groups, { id: 'g2', profileId: 'home', name: '사이드' }] }],
    ['귀속 어긋난 소속', { ...good, members: { ...good.members, '/repo/c': 'gw' } }],
    ['기록 없는 레포의 소속', { ...good, members: { ...good.members, '/repo/z': 'g1' } }],
    ['없는 그룹을 가리키는 소속', { ...good, members: { ...good.members, '/repo/c': 'gone' } }],
    ['같은 프로필 이름 중복(대소문자·공백 무시)', { ...good, groups: [...good.groups, { id: 'g2', profileId: 'home', name: ' 묶음 ' }], members: { ...good.members, '/repo/c': 'g2' } }],
    ['이름 규칙 위반(빈 이름)', { ...good, groups: good.groups.map((group) => (group.id === 'g1' ? { ...group, name: '  ' } : group)) }],
    ['없는 그룹의 접힘', { ...good, collapsed: [...good.collapsed, 'gone'] }],
  ]
  it.each(broken)('「%s」 → false', (_label, store) => {
    expect(repoGroupInvariantHolds({ store, profiles })).toBe(false)
  })
})

describe('B1④ 깨진 저장 — 예외 없이 뜨고 불변식 Q', () => {
  const profiles = twoProfiles()
  const cases: [string, unknown][] = [
    ['칸 타입 틀림', { repoGroupList: 'oops', repoGroupMembers: ['x'], collapsedRepoGroups: 7 }],
    ['같은 그룹 id 두 번', { repoGroupList: [{ id: 'g1', profileId: 'home', name: '묶음' }, { id: 'g1', profileId: 'home', name: '사이드' }], repoGroupMembers: { '/repo/a': 'g1' } }],
    ['빈 이름', { repoGroupList: [{ id: 'g1', profileId: 'home', name: '  ' }], repoGroupMembers: { '/repo/a': 'g1' } }],
    ['없는 프로필의 그룹', { repoGroupList: [{ id: 'g1', profileId: 'gone', name: '묶음' }], repoGroupMembers: { '/repo/a': 'g1' } }],
    ['없는 그룹을 가리키는 소속', { repoGroupList: [{ id: 'g1', profileId: 'home', name: '묶음' }], repoGroupMembers: { '/repo/a': 'g1', '/repo/b': 'gone' } }],
    ['그룹 프로필과 레포 귀속이 어긋난 소속', { repoGroupList: [{ id: 'g1', profileId: 'home', name: '묶음' }], repoGroupMembers: { '/repo/a': 'g1', '/repo/d': 'g1' } }],
    ['멤버 0 그룹', { repoGroupList: [{ id: 'g1', profileId: 'home', name: '묶음' }, { id: 'g2', profileId: 'home', name: '사이드' }], repoGroupMembers: { '/repo/a': 'g1' }, collapsedRepoGroups: ['g2', 'gone'] }],
    ['같은 프로필 안 이름 중복', { repoGroupList: [{ id: 'g1', profileId: 'home', name: '묶음' }, { id: 'g2', profileId: 'home', name: ' 묶음 ' }], repoGroupMembers: { '/repo/a': 'g1', '/repo/b': 'g2' } }],
    ['항목 모양 틀림', { repoGroupList: [null, 3, { id: 5, profileId: 'home', name: 'x' }, { id: 'g1', name: 'x' }, { id: 'g2', profileId: 'home', name: '묶음' }], repoGroupMembers: { '/repo/a': 5, '/repo/b': 'g2', '': 'g2' } }],
  ]
  it.each(cases)('「%s」', (_label, prefs) => {
    const read = readRepoGroupStore(isPrefs(prefs) ? prefs : null)
    const store = reconcileRepoGroups({ agents: NO_REPO_GROUP_AGENTS, store: read, profiles })
    expect(repoGroupInvariantHolds({ store, profiles })).toBe(true)
  })
  it('없는 그룹 칸은 그룹 0', () => {
    expect(readRepoGroupStore({})).toEqual(EMPTY_REPO_GROUPS)
    expect(readRepoGroupStore(null)).toEqual(EMPTY_REPO_GROUPS)
  })
  it('같은 프로필 안 이름 중복 — 뒤쪽 그룹을 버리고 그 멤버는 묶이지 않은 레포', () => {
    const read = readRepoGroupStore({ repoGroupList: [{ id: 'g1', profileId: 'home', name: '묶음' }, { id: 'g2', profileId: 'home', name: '묶음' }], repoGroupMembers: { '/repo/a': 'g1', '/repo/b': 'g2' } })
    expect(reconcileRepoGroups({ agents: NO_REPO_GROUP_AGENTS, store: read, profiles }).members).toEqual({ '/repo/a': 'g1' })
  })
  it('정리할 것이 없으면 같은 객체(저장 되쓰기 없음)', () => {
    const store = create({ store: EMPTY_REPO_GROUPS, profiles, root: '/repo/a', id: 'g1' })
    expect(reconcileRepoGroups({ agents: NO_REPO_GROUP_AGENTS, store, profiles })).toBe(store)
  })
})

function isPrefs(value: unknown): value is Parameters<typeof readRepoGroupStore>[0] & object {
  return typeof value === 'object' && value !== null
}

describe('B8③ 프로필 삭제 — 그 프로필의 그룹은 없어지고 옮겨진 레포는 묶이지 않은 레포', () => {
  it('지운 프로필의 그룹만 없어진다', () => {
    const profiles = twoProfiles()
    let store = create({ store: EMPTY_REPO_GROUPS, profiles, root: '/repo/a', id: 'gh', name: '묶음' })
    store = create({ store, profiles, root: '/repo/d', id: 'gw', name: '묶음' })
    const after = profilesOk(deleteProfile({ store: profiles, id: 'work' }))
    const next = reconcileRepoGroups({ agents: NO_REPO_GROUP_AGENTS, store, profiles: after })
    expect(next.groups.map((group) => group.id)).toEqual(['gh'])
    expect(next.members).toEqual({ '/repo/a': 'gh' })
    expect(after.repoOwners['/repo/d']).toBe('home')
  })
})

describe('이름 검사', () => {
  it('제어 문자·길이·중복', () => {
    expect(checkRepoGroupName({ groups: [], profileId: 'home', name: '묶음' })).toEqual({ kind: 'ok', name: '묶음' })
    expect(checkRepoGroupName({ groups: [{ id: 'g1', profileId: 'home', name: 'Side' }], profileId: 'home', name: 'side' }).kind).toBe('rejected')
    expect(checkRepoGroupName({ groups: [{ id: 'g1', profileId: 'work', name: 'Side' }], profileId: 'home', name: 'side' }).kind).toBe('ok')
  })
})

// --- 배치 --------------------------------------------------------------------------------------------------

const GIT = { branch: 'x', upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, dirty: false, error: null }
function repoSection(root: string, paths: string[]): SidebarSection {
  return {
    kind: 'repo',
    repo: { root, name: nameOf(root), error: null, worktrees: [] },
    items: paths.map((path) => ({
      repoRoot: root,
      repoName: nameOf(root),
      worktree: { path, parentPath: null, branch: 'b', isLinked: true, head: null, repoName: nameOf(root), openWorkspaceId: null, workspace: null, gitStatus: GIT, displayName: null, comment: null },
    })),
  }
}

describe('배치 — arrangeRepoGroups', () => {
  const store: RepoGroupStore = {
    groups: [
      { id: 'g1', profileId: 'home', name: '묶음' },
      { id: 'g2', profileId: 'home', name: '사이드' },
      { id: 'gw', profileId: 'work', name: '회사' },
    ],
    members: { '/repo/b': 'g1', '/repo/d': 'g1', '/repo/c': 'g2', '/repo/w': 'gw' },
    collapsed: ['g2'],
  }
  const sections = ['/repo/a', '/repo/b', '/repo/c', '/repo/d', '/repo/e'].map((root) => repoSection(root, [`${root}/w1`]))
  it('그룹은 첫 멤버 자리 · 멤버는 구획 순서 · 다른 프로필 그룹은 무시 · 카드 한 번', () => {
    const rows = arrangeRepoGroups({ sections, store, profileId: 'home' })
    expect(rows.map((row) => (row.kind === 'section' && row.section.kind === 'repo' ? row.section.repo.root : row.kind === 'repo-group' ? `${row.group.id}:${row.sections.map((section) => section.repo.root).join(',')}:${row.collapsed}` : '?'))).toEqual([
      '/repo/a',
      'g1:/repo/b,/repo/d:false',
      'g2:/repo/c:true',
      '/repo/e',
    ])
    expect(rowCardPaths(rows)).toEqual(['/repo/a/w1', '/repo/b/w1', '/repo/d/w1', '/repo/c/w1', '/repo/e/w1'])
    expect(new Set(rowCardPaths(rows)).size).toBe(sections.length)
  })
  it('그룹 0 이면 구획마다 한 줄(그대로)', () => {
    expect(arrangeRepoGroups({ sections, store: EMPTY_REPO_GROUPS, profileId: 'home' })).toEqual(sections.map((section) => ({ kind: 'section', section })))
  })
  it('레포 구획이 없는 모드(전체·고정)는 그대로', () => {
    const flat: SidebarSection[] = [{ kind: 'pinned', items: [] }, { kind: 'all', items: [] }]
    expect(arrangeRepoGroups({ sections: flat, store, profileId: 'home' })).toEqual(flat.map((section) => ({ kind: 'section', section })))
  })
})

describe('B10 끌기 경계 — limitRepoGroupDrop · expandRepoGroupDrop', () => {
  const G1 = repoGroupKey('g1')
  const groupOf = (key: string): string | null => ({ [G1]: 'g1', '/repo/b': 'g1', '/repo/c': 'g1' })[key] ?? null
  const keys = ['/repo/a', G1, '/repo/b', '/repo/c', '/repo/d']
  it('B10① 묶인 레포는 같은 그룹 멤버 사이로만(헤더 위·덩어리 밖은 잘린다)', () => {
    expect([0, 1, 2, 3, 4, 5].map((slot) => limitRepoGroupDrop({ keys, root: '/repo/c', slot, groupOf }))).toEqual([2, 2, 2, 3, 4, 4])
  })
  it('B10② 묶이지 않은 레포는 덩어리 안 경계에서 가까운 덩어리 끝으로', () => {
    expect([0, 1, 2, 3, 4, 5].map((slot) => limitRepoGroupDrop({ keys, root: '/repo/a', slot, groupOf }))).toEqual([0, 1, 1, 4, 4, 5])
    expect([0, 1, 2, 3, 4, 5].map((slot) => limitRepoGroupDrop({ keys, root: '/repo/d', slot, groupOf }))).toEqual([0, 1, 1, 4, 4, 5])
  })
  it('B10② 동률(덩어리 양 끝까지 거리가 같음 — 멤버 1개 그룹의 헤더·멤버 사이)이면 덩어리 앞으로 (R3-claude-1)', () => {
    // 그룹 앞쪽 묶이지 않은 a: 경계 2(헤더·b 사이)는 덩어리 [1,3) 의 양 끝에서 1 씩 — 앞(1).
    expect([0, 1, 2, 3].map((slot) => limitRepoGroupDrop({ keys: ['/repo/a', G1, '/repo/b'], root: '/repo/a', slot, groupOf }))).toEqual([0, 1, 1, 3])
    // 대칭 — 그룹 뒤쪽 묶이지 않은 c: 경계 1(헤더·b 사이)은 덩어리 [0,2) 의 양 끝에서 1 씩 — 앞(0).
    const solo = (key: string): string | null => ({ [G1]: 'g1', '/repo/b': 'g1' })[key] ?? null
    expect([0, 1, 2, 3].map((slot) => limitRepoGroupDrop({ keys: [G1, '/repo/b', '/repo/c'], root: '/repo/c', slot, groupOf: solo }))).toEqual([0, 0, 2, 3])
  })
  it('펼친 그룹 헤더 키는 없어지고, 접힌 그룹 헤더 키는 멤버로 펴진다 — 경계는 같은 자리', () => {
    expect(expandRepoGroupDrop({ keys, slot: 1, hiddenMembersOf: (key) => (key === G1 ? [] : null) })).toEqual({ keys: ['/repo/a', '/repo/b', '/repo/c', '/repo/d'], slot: 1 })
    expect(expandRepoGroupDrop({ keys: ['/repo/a', G1, '/repo/d'], slot: 2, hiddenMembersOf: (key) => (key === G1 ? ['/repo/b', '/repo/c'] : null) })).toEqual({ keys: ['/repo/a', '/repo/b', '/repo/c', '/repo/d'], slot: 3 })
    expect(expandRepoGroupDrop({ keys: ['/repo/a', G1], slot: 2, hiddenMembersOf: (key) => (key === G1 ? ['/repo/b'] : null) })).toEqual({ keys: ['/repo/a', '/repo/b'], slot: 2 })
  })
  it('B10⑥ 그룹이 없으면 그대로', () => {
    const plain = ['/repo/a', '/repo/b', '/repo/c']
    for (let slot = 0; slot <= plain.length; slot++) {
      expect(limitRepoGroupDrop({ keys: plain, root: '/repo/a', slot, groupOf: () => null })).toBe(slot)
      expect(expandRepoGroupDrop({ keys: plain, slot, hiddenMembersOf: () => null })).toEqual({ keys: plain, slot })
    }
  })
})
