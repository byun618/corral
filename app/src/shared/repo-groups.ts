// 레포 그룹 (CORR-58) — 프로필 안에서 레포를 이름 있는 묶음 하나로 모은다. 순수 함수 한 곳(판정·조작·사이드바 배치).
//
// 모델: 그룹 목록(만든 순서, 그룹마다 속한 프로필 id) · 레포 root → 그룹 id · 접은 그룹 id. 저장은 ui-prefs 의 세 칸
// (`repoGroupList`·`repoGroupMembers`·`collapsedRepoGroups`) — 보기 상태라 `repos.json`·`settings.json`·`corral-local.sqlite` 에 쓰지 않고,
// 수동 순서(`manualRepoOrder` 등)·레포 접힘(`collapsedRepos`)도 쓰지 않는다(폰이 그 칸들을 읽는다 — G9).
//
// 불변식 Q: ① 레포는 그룹 0~1개(소속이 레포 쪽 키 하나라 구조로 선다) ② 멤버는 모두 그 그룹의 프로필에 **기록된** 귀속을 가진 레포다
// ③ 빈 그룹은 없다 ④ 같은 프로필 안 그룹 이름은 대소문자 무시 서로 다르다. 프로필 쪽 변화(레포 옮기기·프로필 삭제·GUI 제거·등록에서 사라짐)는
// 귀속 기록을 바꾸므로 `reconcileRepoGroups` 하나가 그 결과로 Q 를 다시 세운다 — 프로필 조작이 어느 길로 일어나도 같은 규칙이다.
//
// CORR-60 — 그룹은 개인 에이전트도 담는다. 에이전트 소속은 레포 소속과 다른 칸(`repoGroupAgents` — 에이전트 id → 그룹 id)이고, 그 판정 재료는
// 에이전트 → 프로필 지정(`userProfileAgents` — `shared/user-profile-agents.ts`)이다. Q 의 확장: ② 에이전트 멤버는 그 그룹의 프로필에 **지정된**
// 에이전트다(「모든 프로필」 에이전트는 멤버가 될 수 없다) ③ 빈 그룹 판정은 레포 멤버 + 에이전트 멤버. 지정 변경·프로필 삭제·그룹 삭제가 어느 길로
// 와도 `reconcileRepoGroups`·`reconcileRepoGroupAgents` 두 함수(같은 판정 `validAgentMembers`)가 소속을 다시 세운다. 에이전트 재료를 주지 않는
// 호출은 base(레포만)와 결과가 같다.
import { isRecord } from './json.js'
import type { SidebarSection } from './sidebar-sections.js'
import type { UserProfileStore } from './user-profiles.js'
import type { UserProfileAgents } from './user-profile-agents.js'

export type RepoGroup = { id: string; profileId: string; name: string }

export type RepoGroupStore = {
  /** 만든 순서. */
  groups: RepoGroup[]
  /** 레포 root → 그룹 id. 묶이지 않은 레포는 키가 없다. */
  members: Record<string, string>
  /** 접은 그룹 id. */
  collapsed: string[]
}

/** ui-prefs 의 그룹 칸 — main 은 모양만 지키고 뜻(불변식 Q)은 렌더러가 `reconcileRepoGroups` 로 세운다. */
export type RepoGroupPrefs = {
  repoGroupList: RepoGroup[]
  repoGroupMembers: Record<string, string>
  collapsedRepoGroups: string[]
}

export const REPO_GROUP_NAME_MAX = 40
export const EMPTY_REPO_GROUPS: RepoGroupStore = { groups: [], members: {}, collapsed: [] }

/** CORR-60 — 그룹 에이전트 멤버: 에이전트 id → 그룹 id. 묶이지 않은 에이전트는 키가 없다. */
export type RepoGroupAgents = Record<string, string>

/** ui-prefs 의 에이전트 소속 칸 — 옛 파일엔 없다(없으면 소속 0, 파일에도 쓰지 않는다). 그룹 칸 셋(`RepoGroupPrefs`)과 따로 쓴다. */
export type RepoGroupAgentPrefs = { repoGroupAgents: RepoGroupAgents }

/** 에이전트 멤버 판정 재료 — 소속과 지정(에이전트 → 프로필). */
export type RepoGroupAgentInput = { members: RepoGroupAgents; owners: UserProfileAgents }
/** 에이전트를 다루지 않는 자리(CORR-58 레포만 — 시험·옛 호출)가 **명시해** 넘기는 빈 재료. 이것을 넘기면 에이전트만 있는 그룹은 남지 않는다. */
export const NO_REPO_GROUP_AGENTS: RepoGroupAgentInput = { members: {}, owners: {} }
/**
 * 그룹 칸 + 에이전트 소속 한 묶음(CORR-60 R2-claude-1) — 훅이 쥐고 레포 조작에 펼쳐 넘긴다(`createRepoGroup({ ...groups, … })`).
 * 조작 함수의 `store`·`agentMembers` 칸과 같은 모양이라, 훅 안 호출처가 에이전트 소속을 따로 고르지 않는다.
 */
export type RepoGroupState = { store: RepoGroupStore; agentMembers: RepoGroupAgents }

/** 에이전트 소속 읽기 — 문자열 → 문자열만(레포 소속과 같은 모양). */
export function readRepoGroupAgents(value: unknown): RepoGroupAgents {
  return readRepoGroupMembers(value)
}

/** Q② 확장 — 있는 그룹(`profileOf` — 그룹 id → 프로필 id)을 가리키고 그 그룹의 프로필에 지정된 에이전트의 소속만 남긴다. */
function validAgentMembers(input: { agents: RepoGroupAgentInput; profileOf: ReadonlyMap<string, string> }): RepoGroupAgents {
  const out: RepoGroupAgents = {}
  for (const [agentId, groupId] of Object.entries(input.agents.members)) {
    const profileId = input.profileOf.get(groupId)
    if (profileId !== undefined && input.agents.owners[agentId] === profileId) out[agentId] = groupId
  }
  return out
}

/** 그룹 목록 읽기 — 모양이 틀린 칸·빈 id·빈 이름·같은 id 는 버린다(손상된 칸이 다른 칸까지 깨뜨리지 않게). */
export function readRepoGroups(value: unknown): RepoGroup[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const out: RepoGroup[] = []
  for (const item of value) {
    if (!isRecord(item)) continue
    const id = item['id']
    const profileId = item['profileId']
    const name = item['name']
    if (typeof id !== 'string' || id.length === 0 || seen.has(id)) continue
    if (typeof profileId !== 'string' || profileId.length === 0) continue
    if (typeof name !== 'string' || name.trim().length === 0) continue
    seen.add(id)
    out.push({ id, profileId, name })
  }
  return out
}

/** 소속 읽기 — 문자열 → 문자열만. */
export function readRepoGroupMembers(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {}
  const out: Record<string, string> = {}
  for (const [root, group] of Object.entries(value)) if (root.length > 0 && typeof group === 'string' && group.length > 0) out[root] = group
  return out
}

/** 접은 그룹 읽기 — 문자열만, 겹침 없이. */
export function readCollapsedRepoGroups(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((item): item is string => typeof item === 'string' && item.length > 0))]
}

/** 저장값 → 모양만 선 모델(불변식은 아직 — 프로필 저장을 읽은 뒤 `reconcileRepoGroups`). 칸이 없으면 그룹 0. */
export function readRepoGroupStore(prefs: Partial<RepoGroupPrefs> | null): RepoGroupStore {
  if (prefs === null) return EMPTY_REPO_GROUPS
  return { groups: readRepoGroups(prefs.repoGroupList), members: readRepoGroupMembers(prefs.repoGroupMembers), collapsed: readCollapsedRepoGroups(prefs.collapsedRepoGroups) }
}

export function repoGroupStoreToPrefs(store: RepoGroupStore): RepoGroupPrefs {
  return { repoGroupList: store.groups.map((group) => ({ ...group })), repoGroupMembers: { ...store.members }, collapsedRepoGroups: [...store.collapsed] }
}

export type RepoGroupNameCheck = { kind: 'ok'; name: string } | { kind: 'rejected'; reason: string }

/** 이름 검증 — 앞뒤 공백 뗀 뒤 1..40자 · 제어 문자 없음 · 같은 프로필 안 다른 그룹과 같은 이름(대소문자 무시) 없음(프로필 이름 규칙과 같은 결). */
export function checkRepoGroupName(input: { groups: readonly RepoGroup[]; profileId: string; name: string; exceptId?: string }): RepoGroupNameCheck {
  const name = input.name.trim()
  if (name.length === 0) return { kind: 'rejected', reason: '이름을 입력하세요' }
  if ([...name].length > REPO_GROUP_NAME_MAX) return { kind: 'rejected', reason: `이름은 ${REPO_GROUP_NAME_MAX}자 이하로 입력하세요` }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return { kind: 'rejected', reason: '이름에 제어 문자를 쓸 수 없습니다' }
  const lower = name.toLowerCase()
  if (input.groups.some((group) => group.profileId === input.profileId && group.id !== input.exceptId && group.name.trim().toLowerCase() === lower))
    return { kind: 'rejected', reason: '같은 이름의 그룹이 이미 있습니다' }
  return { kind: 'ok', name }
}

/**
 * 불변식 Q 세우기 — 프로필 저장(`profiles`)과 맞춘다. 버리는 것: 없는 프로필의 그룹 · 이름이 규칙에 어긋나는 그룹 · 같은 프로필 안 이름이 겹치는
 * 뒤쪽 그룹 · 없는 그룹을 가리키는 소속 · 레포의 기록된 귀속이 그룹의 프로필과 다른 소속(옮겨짐·지워짐·등록에서 사라짐) · 멤버 0 그룹 · 없는 그룹의 접힘.
 * 바뀐 것이 없으면 같은 객체.
 */
export function reconcileRepoGroups(input: { store: RepoGroupStore; profiles: UserProfileStore; agents: RepoGroupAgentInput }): RepoGroupStore {
  const { store, profiles } = input
  const profileIds = new Set(profiles.profiles.map((profile) => profile.id))
  const named: RepoGroup[] = []
  for (const group of store.groups) {
    if (!profileIds.has(group.profileId)) continue
    const check = checkRepoGroupName({ groups: named, profileId: group.profileId, name: group.name })
    if (check.kind === 'ok') named.push(group)
  }
  const profileOf = new Map(named.map((group) => [group.id, group.profileId]))
  const members: Record<string, string> = {}
  for (const [root, groupId] of Object.entries(store.members)) {
    const profileId = profileOf.get(groupId)
    if (profileId !== undefined && profiles.repoOwners[root] === profileId) members[root] = groupId
  }
  // CORR-60 — 에이전트 멤버(Q② 확장을 지키는 것만)도 그룹을 살린다(Q③ 확장).
  // `agents` 는 필수(R1-grok-1 부류) — 빠뜨리면 에이전트만 남은 그룹이 조용히 지워진다. 에이전트를 모르는 자리는 `NO_REPO_GROUP_AGENTS` 를 명시해 넘긴다.
  const agentMembers = validAgentMembers({ agents: input.agents, profileOf })
  const used = new Set([...Object.values(members), ...Object.values(agentMembers)])
  const groups = named.filter((group) => used.has(group.id))
  const live = new Set(groups.map((group) => group.id))
  const collapsed = store.collapsed.filter((id) => live.has(id))
  const next = { groups, members, collapsed }
  return JSON.stringify(next) === JSON.stringify(store) ? store : next
}

/**
 * 에이전트 소속 세우기 (CORR-60) — `store` 는 같은 재료로 정리한 그룹(`reconcileRepoGroups` 결과). 없는 그룹·그 그룹의 프로필과 지정이 다른
 * (지정 바뀜·「모든 프로필」·프로필 지워짐) 소속을 버린다. 바뀐 것이 없으면 같은 객체.
 */
export function reconcileRepoGroupAgents(input: { store: RepoGroupStore; agents: RepoGroupAgentInput }): RepoGroupAgents {
  const next = validAgentMembers({ agents: input.agents, profileOf: new Map(input.store.groups.map((group) => [group.id, group.profileId])) })
  return JSON.stringify(next) === JSON.stringify(input.agents.members) ? input.agents.members : next
}

export type RepoGroupChange = { kind: 'ok'; store: RepoGroupStore } | { kind: 'rejected'; reason: string }

/**
 * 소속을 바꾼 뒤 빈 그룹과 그 접힘을 지운다(Q③ — CORR-60 부터 에이전트 멤버도 센다). `agentMembers` 는 정리된 에이전트 소속.
 * ⚠ 필수 인자다(CORR-60 R1-grok-1) — 빠뜨리면 「에이전트 멤버 없음」 으로 읽혀 에이전트만 남은 그룹이 조용히 지워진다. 부르는 조작도 모두 필수로 받는다.
 */
function withMembers(input: { store: RepoGroupStore; members: Record<string, string>; groups?: RepoGroup[]; agentMembers: RepoGroupAgents }): RepoGroupStore {
  const used = new Set([...Object.values(input.members), ...Object.values(input.agentMembers)])
  const groups = (input.groups ?? input.store.groups).filter((group) => used.has(group.id))
  const live = new Set(groups.map((group) => group.id))
  return { groups, members: input.members, collapsed: input.store.collapsed.filter((id) => live.has(id)) }
}

/** 기본 이름 「<레포 이름> 그룹」 — 같은 프로필에 이미 있으면 「… 2」, 「… 3」 …. 40자를 넘으면 레포 이름 쪽을 자른다. */
export function defaultRepoGroupName(input: { groups: readonly RepoGroup[]; profileId: string; repoName: string }): string {
  // eslint-disable-next-line no-control-regex
  const repoName = input.repoName.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  for (let index = 1; ; index++) {
    const suffix = index === 1 ? ' 그룹' : ` 그룹 ${index}`
    const head = [...repoName].slice(0, REPO_GROUP_NAME_MAX - [...suffix].length).join('').trim()
    const name = `${head}${suffix}`.trim()
    if (checkRepoGroupName({ groups: input.groups, profileId: input.profileId, name }).kind === 'ok') return name
  }
}

/** 레포의 기록된 귀속 — 그룹 조작은 이것이 있을 때만(Q② 가 기록된 귀속으로 판정한다). */
function recordedOwner(input: { profiles: UserProfileStore; root: string }): string | null {
  const owner = input.profiles.repoOwners[input.root]
  return owner !== undefined && input.profiles.profiles.some((profile) => profile.id === owner) ? owner : null
}

const NO_OWNER = '이 레포의 프로필 귀속을 아직 기록하지 않았습니다'

/**
 * 「새 그룹으로」 — 그 레포 하나를 멤버로 한 새 그룹(레포의 프로필 안, 목록 끝). `name` 이 없으면 기본 이름. 다른 그룹에 있었으면 거기서 빠진다
 * (빈 그룹이 되면 없어진다).
 */
export function createRepoGroup(input: { store: RepoGroupStore; profiles: UserProfileStore; root: string; repoName: string; id: string; name?: string; agentMembers: RepoGroupAgents }): RepoGroupChange {
  const profileId = recordedOwner({ profiles: input.profiles, root: input.root })
  if (profileId === null) return { kind: 'rejected', reason: NO_OWNER }
  // 이름은 이 조작 뒤 남는 그룹과 견준다 — 이 레포가 유일한 멤버였던 옛 그룹은 곧 없어지므로 이름이 겹쳐도 된다.
  const left = removeFromRepoGroup({ store: input.store, root: input.root, agentMembers: input.agentMembers })
  const raw = input.name ?? defaultRepoGroupName({ groups: left.groups, profileId, repoName: input.repoName })
  const check = checkRepoGroupName({ groups: left.groups, profileId, name: raw })
  if (check.kind === 'rejected') return check
  const groups = [...left.groups, { id: input.id, profileId, name: check.name }]
  return { kind: 'ok', store: withMembers({ store: left, groups, members: { ...left.members, [input.root]: input.id }, agentMembers: input.agentMembers }) }
}

/** 「그룹으로 옮기기」 — 같은 프로필의 다른 그룹으로. 옛 그룹에서 빠진다. */
export function moveToRepoGroup(input: { store: RepoGroupStore; profiles: UserProfileStore; root: string; groupId: string; agentMembers: RepoGroupAgents }): RepoGroupChange {
  const target = input.store.groups.find((group) => group.id === input.groupId)
  if (target === undefined) return { kind: 'rejected', reason: '없는 그룹입니다' }
  if (recordedOwner({ profiles: input.profiles, root: input.root }) !== target.profileId) return { kind: 'rejected', reason: '다른 프로필의 그룹입니다' }
  if (input.store.members[input.root] === input.groupId) return { kind: 'ok', store: input.store }
  return { kind: 'ok', store: withMembers({ store: input.store, members: { ...input.store.members, [input.root]: input.groupId }, agentMembers: input.agentMembers }) }
}

/** 「그룹에서 빼기」·GUI 제거 — 묶이지 않은 레포로. 소속이 없으면 같은 객체. */
export function removeFromRepoGroup(input: { store: RepoGroupStore; root: string; agentMembers: RepoGroupAgents }): RepoGroupStore {
  if (!(input.root in input.store.members)) return input.store
  const members = { ...input.store.members }
  delete members[input.root]
  return withMembers({ store: input.store, members, agentMembers: input.agentMembers })
}

/** 이름 바꾸기 — 소속·순서·접힘은 그대로. */
export function renameRepoGroup(input: { store: RepoGroupStore; id: string; name: string }): RepoGroupChange {
  const group = input.store.groups.find((item) => item.id === input.id)
  if (group === undefined) return { kind: 'rejected', reason: '없는 그룹입니다' }
  const check = checkRepoGroupName({ groups: input.store.groups, profileId: group.profileId, name: input.name, exceptId: input.id })
  if (check.kind === 'rejected') return check
  return { kind: 'ok', store: { ...input.store, groups: input.store.groups.map((item) => (item.id === input.id ? { ...item, name: check.name } : item)) } }
}

/**
 * 삭제 — 멤버는 묶이지 않은 레포(레포 등록·귀속·순서는 그대로). 그 그룹의 에이전트 멤버는 `reconcileRepoGroupAgents` 가 지운다(지정은 그대로).
 * `agentMembers` 는 지금 에이전트 소속 — **다른** 그룹의 에이전트 멤버가 그 그룹을 살린다(R1-grok-1). 없는 그룹이면 같은 객체.
 */
export function deleteRepoGroup(input: { store: RepoGroupStore; id: string; agentMembers: RepoGroupAgents }): RepoGroupStore {
  if (!input.store.groups.some((group) => group.id === input.id)) return input.store
  const members = Object.fromEntries(Object.entries(input.store.members).filter(([, groupId]) => groupId !== input.id))
  const agentMembers = Object.fromEntries(Object.entries(input.agentMembers).filter(([, groupId]) => groupId !== input.id))
  return withMembers({ store: input.store, members, groups: input.store.groups.filter((group) => group.id !== input.id), agentMembers })
}

/** 접기·펼치기 — 없는 그룹이면 같은 객체. 멤버 레포의 자기 접힘(`collapsedRepos`)은 건드리지 않는다. */
export function setRepoGroupCollapsed(input: { store: RepoGroupStore; id: string; collapsed: boolean }): RepoGroupStore {
  if (!input.store.groups.some((group) => group.id === input.id)) return input.store
  const has = input.store.collapsed.includes(input.id)
  if (has === input.collapsed) return input.store
  return { ...input.store, collapsed: input.collapsed ? [...input.store.collapsed, input.id] : input.store.collapsed.filter((id) => id !== input.id) }
}

export type RepoGroupAgentChange = { kind: 'ok'; store: RepoGroupStore; agentMembers: RepoGroupAgents } | { kind: 'rejected'; reason: string }

/** 「모든 프로필」 에이전트가 그룹에 못 들어가는 이유(A4③ — 메뉴에 그대로 보인다). */
export const AGENT_NOT_ASSIGNED_REASON = '그룹에 넣으려면 먼저 이 에이전트를 프로필 하나에 지정하세요'

/** 에이전트 「그룹으로 옮기기」 (CORR-60 D6) — 그 에이전트의 지정 프로필의 그룹으로. 옛 그룹에서 빠진다(빈 그룹이 되면 없어진다). */
export function moveAgentToRepoGroup(input: { store: RepoGroupStore; agents: RepoGroupAgentInput; agentId: string; groupId: string }): RepoGroupAgentChange {
  const target = input.store.groups.find((group) => group.id === input.groupId)
  if (target === undefined) return { kind: 'rejected', reason: '없는 그룹입니다' }
  const owner = input.agents.owners[input.agentId]
  if (owner === undefined) return { kind: 'rejected', reason: AGENT_NOT_ASSIGNED_REASON }
  if (owner !== target.profileId) return { kind: 'rejected', reason: '다른 프로필의 그룹입니다' }
  if (input.agents.members[input.agentId] === input.groupId) return { kind: 'ok', store: input.store, agentMembers: input.agents.members }
  const agentMembers = { ...input.agents.members, [input.agentId]: input.groupId }
  return { kind: 'ok', store: unchangedOr({ store: input.store, next: withMembers({ store: input.store, members: input.store.members, agentMembers }) }), agentMembers }
}

/** 에이전트 「그룹에서 빼기」 — 「개인 에이전트」 섹션으로. 소속이 없으면 같은 객체들. */
export function removeAgentFromRepoGroup(input: { store: RepoGroupStore; agentMembers: RepoGroupAgents; agentId: string }): { store: RepoGroupStore; agentMembers: RepoGroupAgents } {
  if (!(input.agentId in input.agentMembers)) return { store: input.store, agentMembers: input.agentMembers }
  const agentMembers = { ...input.agentMembers }
  delete agentMembers[input.agentId]
  return { store: unchangedOr({ store: input.store, next: withMembers({ store: input.store, members: input.store.members, agentMembers }) }), agentMembers }
}

/** 에이전트 조작이 그룹 칸을 바꾸지 않았으면 같은 객체 — 훅이 그룹 칸을 다시 쓰지 않게. */
function unchangedOr(input: { store: RepoGroupStore; next: RepoGroupStore }): RepoGroupStore {
  return JSON.stringify(input.next) === JSON.stringify(input.store) ? input.store : input.next
}

/** 불변식 Q 점검(시험·진단용) — `agents` 를 주면 에이전트 확장(Q②·Q③)까지 본다. */
export function repoGroupInvariantHolds(input: { store: RepoGroupStore; profiles: UserProfileStore; agents?: RepoGroupAgentInput }): boolean {
  const { store, profiles } = input
  const ids = new Set<string>()
  for (const group of store.groups) {
    if (ids.has(group.id) || !profiles.profiles.some((profile) => profile.id === group.profileId)) return false
    if (checkRepoGroupName({ groups: store.groups, profileId: group.profileId, name: group.name, exceptId: group.id }).kind !== 'ok') return false
    ids.add(group.id)
  }
  const used = new Set<string>()
  for (const [root, groupId] of Object.entries(store.members)) {
    const group = store.groups.find((item) => item.id === groupId)
    if (group === undefined || profiles.repoOwners[root] !== group.profileId) return false
    used.add(groupId)
  }
  for (const [agentId, groupId] of Object.entries(input.agents?.members ?? {})) {
    const group = store.groups.find((item) => item.id === groupId)
    if (group === undefined || input.agents?.owners[agentId] !== group.profileId) return false
    used.add(groupId)
  }
  return store.groups.every((group) => used.has(group.id)) && store.collapsed.every((id) => ids.has(id))
}

// --- 사이드바 배치 --------------------------------------------------------------------------------------
//
// 구획 빌드(`buildSidebarSections` — 폰도 같은 함수)는 그대로 두고, 렌더러가 다 지은 구획(지연 `useSettledSections` 뒤)을 화면 줄로 묶기만 한다.
// 그룹은 **첫 멤버가 선 자리**에 헤더 + 멤버 레포(구획 순서 그대로)를 모은다 — 수동이면 `manualRepoOrder` 의 첫 멤버 자리, 최근이면 가장 최근
// 멤버의 자리(구획이 이미 최근순이다 — 같으면 수동 순서). 레포 구획이 없는 모드(groupBy none)·고정 구획은 그대로다.
// CORR-60 — `agents`(지금 보이는 에이전트·에이전트 소속)를 주면 그룹 줄에 그 그룹의 보이는 에이전트를 싣고, 레포 멤버가 하나도 안 그려지는
// 그룹은 보이는 에이전트가 있을 때 **줄 끝에 만든 순서로** 낸다(D4). 그룹이 그려지는 모드에서만 주는 것은 부르는 쪽 몫이다(D3 — Sidebar).

export type RepoSection = Extract<SidebarSection, { kind: 'repo' }>

export type SidebarRow =
  | { kind: 'section'; section: SidebarSection }
  /**
   * `sections` 는 지금 그려지는(필터 뒤) 멤버 레포 구획, `agents` 는 이 그룹에 그려지는 보이는 에이전트 id(CORR-60) — 둘 중 하나는 비지 않는다.
   * 접혀 있어도 원천 데이터로 남는다(카드 한 번 세기·에이전트 한 번 세기).
   */
  | { kind: 'repo-group'; group: RepoGroup; sections: RepoSection[]; collapsed: boolean; agents: string[] }

export function arrangeRepoGroups(input: { sections: readonly SidebarSection[]; store: RepoGroupStore; profileId: string; agents?: { members: RepoGroupAgents; shown: readonly string[] } }): SidebarRow[] {
  const { store } = input
  const shown = new Map(store.groups.filter((group) => group.profileId === input.profileId).map((group) => [group.id, group]))
  const groupOf = (section: SidebarSection): RepoGroup | null => (section.kind === 'repo' ? (shown.get(store.members[section.repo.root] ?? '') ?? null) : null)
  const membersOf = new Map<string, RepoSection[]>()
  for (const section of input.sections) {
    const group = groupOf(section)
    if (group !== null && section.kind === 'repo') membersOf.set(group.id, [...(membersOf.get(group.id) ?? []), section])
  }
  const agentsOf = (groupId: string): string[] => (input.agents === undefined ? [] : input.agents.shown.filter((agentId) => input.agents?.members[agentId] === groupId))
  const rows: SidebarRow[] = []
  const placed = new Set<string>()
  for (const section of input.sections) {
    const group = groupOf(section)
    if (group === null) {
      rows.push({ kind: 'section', section })
      continue
    }
    if (placed.has(group.id)) continue
    placed.add(group.id)
    rows.push({ kind: 'repo-group', group, sections: membersOf.get(group.id) ?? [], collapsed: store.collapsed.includes(group.id), agents: agentsOf(group.id) })
  }
  // CORR-60 D4 — 레포 멤버가 안 그려진 그룹은 보이는 에이전트가 있으면 끝에(만든 순서).
  for (const group of shown.values()) {
    if (placed.has(group.id)) continue
    const agents = agentsOf(group.id)
    if (agents.length > 0) rows.push({ kind: 'repo-group', group, sections: [], collapsed: store.collapsed.includes(group.id), agents })
  }
  return rows
}

/**
 * 「한 번만 그린다」 (CORR-60 D3) — `drawnRows` 는 **실제로 그리는** 줄(그룹 헤더가 그려지지 않는 분기 — 빈 안내·「필터 지우기」 — 면 빈 목록).
 * 그 줄의 그룹에 실린 에이전트는 그룹 안(접혀 있어도 — 그때는 헤더만), 나머지 보이는 에이전트는 「개인 에이전트」 섹션.
 */
export function placeSidebarAgents(input: { shown: readonly string[]; drawnRows: readonly SidebarRow[] }): { inGroups: ReadonlySet<string>; section: string[] } {
  const inGroups = new Set(input.drawnRows.flatMap((row) => (row.kind === 'repo-group' ? row.agents : [])))
  return { inGroups, section: input.shown.filter((agentId) => !inGroups.has(agentId)) }
}

/** 줄의 카드 경로(원천 — 접힌 그룹의 카드도 센다). 카드 한 번 판정용. */
export function rowCardPaths(rows: readonly SidebarRow[]): string[] {
  return rows.flatMap((row) => {
    switch (row.kind) {
      case 'section':
        return row.section.items.map((item) => item.worktree.path)
      case 'repo-group':
        return row.sections.flatMap((section) => section.items.map((item) => item.worktree.path))
    }
  })
}

/** 그룹 헤더의 끌기 측정 키 — 레포 root(절대 경로)·`*pinned`·`*all` 과 겹치지 않는다. */
export const REPO_GROUP_KEY_PREFIX = '*repo-group:'

export function repoGroupKey(id: string): string {
  return `${REPO_GROUP_KEY_PREFIX}${id}`
}

/**
 * 레포 헤더 끌기의 놓일 자리 제한 — 드래그는 소속을 바꾸지 않는다. `keys` = 화면의 측정 키(그룹 헤더 키 포함, 끄는 레포 포함), `slot` = 그 경계 번호,
 * `groupOf(key)` = 그 키(레포 root 또는 그룹 헤더 키)의 그룹 id. 묶인 레포는 자기 그룹 헤더 뒤 ~ 마지막 멤버 뒤 사이로 자르고, 묶이지 않은 레포는
 * 그룹 덩어리(헤더 + 멤버) 안 경계면 더 가까운 덩어리 끝으로 민다(같으면 앞).
 */
export function limitRepoGroupDrop(input: { keys: readonly string[]; root: string; slot: number; groupOf: (key: string) => string | null }): number {
  const { keys, root, slot, groupOf } = input
  const own = groupOf(root)
  const runOf = (groupId: string): { start: number; end: number } => {
    const indexes = keys.flatMap((key, index) => (groupOf(key) === groupId ? [index] : []))
    return { start: indexes[0] ?? 0, end: (indexes.at(-1) ?? -1) + 1 }
  }
  if (own !== null) {
    const run = runOf(own)
    // 헤더 키가 덩어리 맨 앞이면 그 뒤부터 — 헤더 위로 나가지 않는다.
    const low = keys[run.start] === root ? run.start : run.start + 1
    return Math.min(Math.max(slot, low), run.end)
  }
  const before = keys.slice(0, slot).filter((key) => key !== root).at(-1)
  const after = keys.slice(slot).find((key) => key !== root)
  const beforeGroup = before === undefined ? null : groupOf(before)
  if (beforeGroup === null || after === undefined || groupOf(after) !== beforeGroup) return slot
  const run = runOf(beforeGroup)
  return slot - run.start <= run.end - slot ? run.start : run.end
}

/**
 * 레포 드롭 키를 저장용 레포 root 목록으로 편다 — 그룹 헤더 키는 접힌 그룹이면 그 멤버(화면에 행이 없다)로, 펼친 그룹이면 없음(멤버 행이 이미 있다).
 * `slot` 은 같은 경계를 새 목록 기준으로 옮긴다.
 */
export function expandRepoGroupDrop(input: { keys: readonly string[]; slot: number; hiddenMembersOf: (key: string) => readonly string[] | null }): { keys: string[]; slot: number } {
  const out: string[] = []
  let slot = 0
  input.keys.forEach((key, index) => {
    if (index === input.slot) slot = out.length
    const hidden = input.hiddenMembersOf(key)
    if (hidden === null) out.push(key)
    else out.push(...hidden)
  })
  if (input.slot >= input.keys.length) slot = out.length
  return { keys: out, slot }
}
