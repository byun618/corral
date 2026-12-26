// 레포 그룹 상태 (CORR-58) — 판정은 `shared/repo-groups.ts`(순수), 이 훅은 쥐고·저장하고·프로필 저장과 맞춘다.
//
// 도착 순서 (learnings concurrency 「서로 다른 IPC 채널의 도착 순서에 기대지 않는다」): 그룹 칸과 프로필 칸 중 어느 쪽이 먼저 서도 결과가 같다 —
// 화면에 쓰는 값(`store`)은 늘 「둘 다 읽은 뒤 `reconcileRepoGroups`」 이고, 하나라도 없으면 그룹 0 이다. 정리된 값은 효과가 저장에 되쓴다.
// 프로필 조작(레포 옮기기·프로필 삭제·GUI 제거·등록에서 사라짐)은 귀속 기록을 바꾸므로 같은 정리가 소속을 지운다 — 경로마다 따로 막지 않는다.
// 읽기 전에는 조작이 저장을 쓰지 않는다(거절). 쓸 수 있는 것은 그룹 칸·프로필 칸을 **둘 다 읽기 성공**했을 때뿐이다 — 하나라도 실패면 그 세션은
// 그룹 0(`store` null — App 이 그룹 메뉴·헤더를 넘기지 않는다)이고 그룹 칸을 파일에 쓰지 않는다. 한쪽만 실패한 프로필 저장(메모리 「기본」)으로
// 정리해 그룹 칸을 비워 쓰는 길을 훅 안에서 막는다.
// CORR-60 — 에이전트 소속(`repoGroupAgents`)도 여기서 쥔다. 판정 재료인 에이전트 지정(`agentOwners` — `useUserProfileAgents`)을 받으면 정리(Q 확장)가
// 지정 변경·프로필 삭제·그룹 삭제 어느 길이든 `reconcileRepoGroups`·`reconcileRepoGroupAgents` 한 쌍으로 다시 선다. 지정을 아직 못 읽었으면(null) 그룹 0 —
// 지정 없이 정리해 에이전트 소속을 지워 쓰는 길을 막는다. 에이전트 소속 쓰기는 그룹 칸과 따로(`{ repoGroupAgents }`), 바뀐 것이 있을 때만이다(A1④).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { UserProfileStore } from '../../../shared/user-profiles.js'
import type { UserProfileAgents } from '../../../shared/user-profile-agents.js'
import {
  createRepoGroup,
  defaultRepoGroupName,
  deleteRepoGroup,
  moveAgentToRepoGroup,
  moveToRepoGroup,
  NO_REPO_GROUP_AGENTS,
  readRepoGroupAgents,
  readRepoGroupStore,
  reconcileRepoGroupAgents,
  reconcileRepoGroups,
  removeAgentFromRepoGroup,
  removeFromRepoGroup,
  renameRepoGroup,
  repoGroupStoreToPrefs,
  setRepoGroupCollapsed,
  type RepoGroupAgentChange,
  type RepoGroupAgentPrefs,
  type RepoGroupAgents,
  type RepoGroupChange,
  type RepoGroupPrefs,
  type RepoGroupState,
  type RepoGroupStore,
} from '../../../shared/repo-groups.js'

export type RepoGroups = {
  /** 불변식 Q 가 선 모델 — 그룹 칸과 프로필 저장을 둘 다 읽기 전·둘 중 하나라도 읽기 실패면 null(그룹 0). */
  store: RepoGroupStore | null
  /** 정리된 에이전트 소속(CORR-60) — `store` 가 null 이면 빈 값. */
  agentMembers: RepoGroupAgents
  /** 첫 getUiPrefs 의 값(그룹 칸·에이전트 소속 칸만 본다, 읽기 실패면 null)과 같은 읽기로 프로필 칸을 읽었나(`useUserProfiles.hydrate` 에 null 이 아닌 값을 줬나). */
  hydrate: (input: { groups: Partial<RepoGroupPrefs & RepoGroupAgentPrefs> | null; profilesRead: boolean }) => void
  /**
   * 「새 그룹으로」 기본 이름 — 이 레포가 빠진 뒤 남는 그룹(에이전트 멤버가 살리는 그룹 포함)과 겹치지 않는 이름(CORR-60 R2-claude-2 — 에이전트 소속은 훅 안에서만 고른다).
   * 읽기 전이면 null.
   */
  defaultName: (input: { root: string; repoName: string; profileId: string }) => string | null
  /** 「새 그룹으로」 — 그 레포 하나를 멤버로 한 새 그룹(거절이면 이유 — 이름 입력이 그대로 남는다). */
  create: (input: { root: string; repoName: string; name: string }) => RepoGroupChange
  moveTo: (input: { root: string; groupId: string }) => void
  removeFrom: (root: string) => void
  rename: (input: { id: string; name: string }) => RepoGroupChange
  remove: (id: string) => void
  setCollapsed: (input: { id: string; collapsed: boolean }) => void
  /** GUI 제거 — 소속을 지운다(같은 root 재추가는 묶이지 않은 레포). */
  forgetRepo: (root: string) => void
  /** 에이전트 「그룹으로 옮기기」(CORR-60 D6) — 거절이면 이유. */
  moveAgentTo: (input: { agentId: string; groupId: string }) => RepoGroupAgentChange
  /** 에이전트 「그룹에서 빼기」·보관 성공 뒤 정리(D9). */
  removeAgentFrom: (agentId: string) => void
}

const NOT_LOADED_REASON = '그룹을 아직 읽지 못했습니다'
const NOT_LOADED: RepoGroupChange = { kind: 'rejected', reason: NOT_LOADED_REASON }
const newGroupId = (): string => crypto.randomUUID()

const NO_AGENT_MEMBERS: RepoGroupAgents = {}

/**
 * `agentOwners` (CORR-60) — 에이전트 지정. 주지 않으면(undefined) 에이전트 소속을 다루지 않는다(CORR-58 동작 그대로 — 레포만).
 * null 이면 아직 못 읽음 — 그동안 `store` 도 null(그룹 0)이다.
 */
export function useRepoGroups(input: { profiles: UserProfileStore | null; agentOwners?: UserProfileAgents | null }): RepoGroups {
  /** 읽은 그룹 칸(모양만) — 읽기 전 null. */
  const [raw, setRaw] = useState<RepoGroupStore | null>(null)
  /** 읽은 에이전트 소속 칸(모양만, CORR-60) — 읽기 전·칸 없음이면 빈 값. */
  const [rawAgents, setRawAgents] = useState<RepoGroupAgents>(NO_AGENT_MEMBERS)
  /** 두 칸 다 읽기 성공 — 이것이 거짓이면 화면도 그룹 0 이고 저장도 쓰지 않는다. */
  const [writable, setWritable] = useState(false)
  const owners = input.agentOwners
  const agentInput = useMemo(() => (owners === undefined || owners === null ? owners : { members: rawAgents, owners }), [owners, rawAgents])
  const store = useMemo(
    () =>
      raw === null || input.profiles === null || !writable || agentInput === null
        ? null
        : reconcileRepoGroups({ store: raw, profiles: input.profiles, agents: agentInput ?? NO_REPO_GROUP_AGENTS }),
    [raw, input.profiles, writable, agentInput],
  )
  const agentMembers = useMemo(() => (store === null || agentInput === null || agentInput === undefined ? NO_AGENT_MEMBERS : reconcileRepoGroupAgents({ store, agents: agentInput })), [store, agentInput])
  const storeRef = useRef(store)
  storeRef.current = store
  const agentMembersRef = useRef(agentMembers)
  agentMembersRef.current = agentMembers
  const ownersRef = useRef(owners)
  ownersRef.current = owners
  const profilesRef = useRef(input.profiles)
  profilesRef.current = input.profiles

  const save = useCallback((next: RepoGroupStore) => {
    setRaw(next)
    window.corral.setUiPrefs(repoGroupStoreToPrefs(next))
  }, [])
  const saveAgents = useCallback((next: RepoGroupAgents) => {
    setRawAgents(next)
    window.corral.setUiPrefs({ repoGroupAgents: next })
  }, [])

  // 정리(Q)가 바꾼 것이 있으면 저장에 되쓴다 — 같은 객체면 아무것도 안 한다.
  useEffect(() => {
    if (store !== null && store !== raw) save(store)
  }, [store, raw, save])
  // CORR-60 — 에이전트 소속도 같은 정리가 바꿨을 때만(지정 바뀜·프로필 삭제·그룹 삭제 — 경로마다 따로 막지 않는다).
  useEffect(() => {
    if (store !== null && agentInput !== null && agentInput !== undefined && agentMembers !== rawAgents) saveAgents(agentMembers)
  }, [store, agentInput, agentMembers, rawAgents, saveAgents])

  const hydrate = useCallback(({ groups, profilesRead }: { groups: Partial<RepoGroupPrefs & RepoGroupAgentPrefs> | null; profilesRead: boolean }) => {
    setWritable(groups !== null && profilesRead)
    setRaw(readRepoGroupStore(groups))
    setRawAgents(groups === null || groups.repoGroupAgents === undefined ? NO_AGENT_MEMBERS : readRepoGroupAgents(groups.repoGroupAgents))
  }, [])

  /** 지금 그룹 칸 + 지금 에이전트 소속 — 레포 조작·기본 이름이 에이전트 소속을 얻는 **유일한** 자리(R2-claude-1). 읽기 전이면 null. */
  const currentGroups = useCallback((): RepoGroupState | null => (storeRef.current === null ? null : { store: storeRef.current, agentMembers: agentMembersRef.current }), [])
  /**
   * 바뀐 모델을 세우고 저장한다 — 읽기 전이면 거절, 같은 객체면 아무것도 안 한다.
   * 변경 함수는 지금 그룹 칸과 지금 에이전트 소속을 **한 묶음**(`groups` — 순수 조작의 `store`·`agentMembers` 칸과 같은 모양)으로 받아 펼쳐 넘긴다 —
   * 조작마다 에이전트 소속을 따로 고르는 자리가 없다(CORR-60 R2-claude-1 — R1-grok-1 부류를 구조로 닫음, `commitAgents` 와 같은 결).
   */
  const commit = useCallback(
    (change: (groups: RepoGroupState, profiles: UserProfileStore) => RepoGroupChange): RepoGroupChange => {
      const groups = currentGroups()
      const profiles = profilesRef.current
      if (groups === null || profiles === null) return NOT_LOADED
      const current = groups.store
      const result = change(groups, profiles)
      if (result.kind === 'ok' && result.store !== current) {
        storeRef.current = result.store
        save(result.store)
      }
      return result
    },
    [currentGroups, save],
  )
  const ok = (next: RepoGroupStore): RepoGroupChange => ({ kind: 'ok', store: next })

  // 레포 조작도 에이전트 멤버를 센다(Q③ 확장 — 마지막 레포가 빠져도 에이전트 멤버가 있으면 그룹이 남는다). 묶음 `groups` 를 펼쳐 넘긴다(위 `commit`).
  const create = useCallback(
    ({ root, repoName, name }: { root: string; repoName: string; name: string }) => commit((groups, profiles) => createRepoGroup({ ...groups, profiles, root, repoName, id: newGroupId(), name })),
    [commit],
  )
  const moveTo = useCallback(({ root, groupId }: { root: string; groupId: string }) => void commit((groups, profiles) => moveToRepoGroup({ ...groups, profiles, root, groupId })), [commit])
  const removeFrom = useCallback((root: string) => void commit((groups) => ok(removeFromRepoGroup({ ...groups, root }))), [commit])
  const rename = useCallback(({ id, name }: { id: string; name: string }) => commit((groups) => renameRepoGroup({ store: groups.store, id, name })), [commit])
  const remove = useCallback((id: string) => void commit((groups) => ok(deleteRepoGroup({ ...groups, id }))), [commit])
  const setCollapsed = useCallback(({ id, collapsed }: { id: string; collapsed: boolean }) => void commit((groups) => ok(setRepoGroupCollapsed({ store: groups.store, id, collapsed }))), [commit])
  const defaultName = useCallback(({ root, repoName, profileId }: { root: string; repoName: string; profileId: string }): string | null => {
    const groups = currentGroups()
    if (groups === null) return null
    return defaultRepoGroupName({ groups: removeFromRepoGroup({ ...groups, root }).groups, profileId, repoName })
  }, [currentGroups])
  const forgetRepo = removeFrom

  /** 에이전트 조작 — 그룹 칸·에이전트 소속 칸을 바뀐 쪽만 쓴다. 읽기 전(지정 포함)이면 거절. */
  const commitAgents = useCallback(
    (change: (current: RepoGroupStore, members: RepoGroupAgents, owners: UserProfileAgents) => RepoGroupAgentChange): RepoGroupAgentChange => {
      const current = storeRef.current
      const members = agentMembersRef.current
      const agentOwners = ownersRef.current
      if (current === null || agentOwners === null || agentOwners === undefined) return { kind: 'rejected', reason: NOT_LOADED_REASON }
      const result = change(current, members, agentOwners)
      if (result.kind !== 'ok') return result
      if (result.store !== current) {
        storeRef.current = result.store
        save(result.store)
      }
      if (result.agentMembers !== members) {
        agentMembersRef.current = result.agentMembers
        saveAgents(result.agentMembers)
      }
      return result
    },
    [save, saveAgents],
  )
  const moveAgentTo = useCallback(
    ({ agentId, groupId }: { agentId: string; groupId: string }) => commitAgents((current, members, agentOwners) => moveAgentToRepoGroup({ store: current, agents: { members, owners: agentOwners }, agentId, groupId })),
    [commitAgents],
  )
  const removeAgentFrom = useCallback(
    (agentId: string) => void commitAgents((current, members) => ({ kind: 'ok', ...removeAgentFromRepoGroup({ store: current, agentMembers: members, agentId }) })),
    [commitAgents],
  )

  return useMemo(
    () => ({ store, agentMembers, hydrate, defaultName, create, moveTo, removeFrom, rename, remove, setCollapsed, forgetRepo, moveAgentTo, removeAgentFrom }),
    [store, agentMembers, hydrate, defaultName, create, moveTo, removeFrom, rename, remove, setCollapsed, forgetRepo, moveAgentTo, removeAgentFrom],
  )
}
