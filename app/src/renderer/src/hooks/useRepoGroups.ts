// 레포 그룹 상태 (CORR-58) — 판정은 `shared/repo-groups.ts`(순수), 이 훅은 쥐고·저장하고·프로필 저장과 맞춘다.
//
// 도착 순서 (learnings concurrency 「서로 다른 IPC 채널의 도착 순서에 기대지 않는다」): 그룹 칸과 프로필 칸 중 어느 쪽이 먼저 서도 결과가 같다 —
// 화면에 쓰는 값(`store`)은 늘 「둘 다 읽은 뒤 `reconcileRepoGroups`」 이고, 하나라도 없으면 그룹 0 이다. 정리된 값은 효과가 저장에 되쓴다.
// 프로필 조작(레포 옮기기·프로필 삭제·GUI 제거·등록에서 사라짐)은 귀속 기록을 바꾸므로 같은 정리가 소속을 지운다 — 경로마다 따로 막지 않는다.
// 읽기 전에는 조작이 저장을 쓰지 않는다(거절). 쓸 수 있는 것은 그룹 칸·프로필 칸을 **둘 다 읽기 성공**했을 때뿐이다 — 하나라도 실패면 그 세션은
// 그룹 0(`store` null — App 이 그룹 메뉴·헤더를 넘기지 않는다)이고 그룹 칸을 파일에 쓰지 않는다. 한쪽만 실패한 프로필 저장(메모리 「기본」)으로
// 정리해 그룹 칸을 비워 쓰는 길을 훅 안에서 막는다.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { UserProfileStore } from '../../../shared/user-profiles.js'
import {
  createRepoGroup,
  deleteRepoGroup,
  moveToRepoGroup,
  readRepoGroupStore,
  reconcileRepoGroups,
  removeFromRepoGroup,
  renameRepoGroup,
  repoGroupStoreToPrefs,
  setRepoGroupCollapsed,
  type RepoGroupChange,
  type RepoGroupPrefs,
  type RepoGroupStore,
} from '../../../shared/repo-groups.js'

export type RepoGroups = {
  /** 불변식 Q 가 선 모델 — 그룹 칸과 프로필 저장을 둘 다 읽기 전·둘 중 하나라도 읽기 실패면 null(그룹 0). */
  store: RepoGroupStore | null
  /** 첫 getUiPrefs 의 값(그룹 칸만 본다, 읽기 실패면 null)과 같은 읽기로 프로필 칸을 읽었나(`useUserProfiles.hydrate` 에 null 이 아닌 값을 줬나). */
  hydrate: (input: { groups: Partial<RepoGroupPrefs> | null; profilesRead: boolean }) => void
  /** 「새 그룹으로」 — 그 레포 하나를 멤버로 한 새 그룹(거절이면 이유 — 이름 입력이 그대로 남는다). */
  create: (input: { root: string; repoName: string; name: string }) => RepoGroupChange
  moveTo: (input: { root: string; groupId: string }) => void
  removeFrom: (root: string) => void
  rename: (input: { id: string; name: string }) => RepoGroupChange
  remove: (id: string) => void
  setCollapsed: (input: { id: string; collapsed: boolean }) => void
  /** GUI 제거 — 소속을 지운다(같은 root 재추가는 묶이지 않은 레포). */
  forgetRepo: (root: string) => void
}

const NOT_LOADED: RepoGroupChange = { kind: 'rejected', reason: '그룹을 아직 읽지 못했습니다' }
const newGroupId = (): string => crypto.randomUUID()

export function useRepoGroups(input: { profiles: UserProfileStore | null }): RepoGroups {
  /** 읽은 그룹 칸(모양만) — 읽기 전 null. */
  const [raw, setRaw] = useState<RepoGroupStore | null>(null)
  /** 두 칸 다 읽기 성공 — 이것이 거짓이면 화면도 그룹 0 이고 저장도 쓰지 않는다. */
  const [writable, setWritable] = useState(false)
  const store = useMemo(
    () => (raw === null || input.profiles === null || !writable ? null : reconcileRepoGroups({ store: raw, profiles: input.profiles })),
    [raw, input.profiles, writable],
  )
  const storeRef = useRef(store)
  storeRef.current = store
  const profilesRef = useRef(input.profiles)
  profilesRef.current = input.profiles

  const save = useCallback((next: RepoGroupStore) => {
    setRaw(next)
    window.corral.setUiPrefs(repoGroupStoreToPrefs(next))
  }, [])

  // 정리(Q)가 바꾼 것이 있으면 저장에 되쓴다 — 같은 객체면 아무것도 안 한다.
  useEffect(() => {
    if (store !== null && store !== raw) save(store)
  }, [store, raw, save])

  const hydrate = useCallback(({ groups, profilesRead }: { groups: Partial<RepoGroupPrefs> | null; profilesRead: boolean }) => {
    setWritable(groups !== null && profilesRead)
    setRaw(readRepoGroupStore(groups))
  }, [])

  /** 바뀐 모델을 세우고 저장한다 — 읽기 전이면 거절, 같은 객체면 아무것도 안 한다. */
  const commit = useCallback(
    (change: (current: RepoGroupStore, profiles: UserProfileStore) => RepoGroupChange): RepoGroupChange => {
      const current = storeRef.current
      const profiles = profilesRef.current
      if (current === null || profiles === null) return NOT_LOADED
      const result = change(current, profiles)
      if (result.kind === 'ok' && result.store !== current) {
        storeRef.current = result.store
        save(result.store)
      }
      return result
    },
    [save],
  )
  const ok = (next: RepoGroupStore): RepoGroupChange => ({ kind: 'ok', store: next })

  const create = useCallback(
    ({ root, repoName, name }: { root: string; repoName: string; name: string }) =>
      commit((current, profiles) => createRepoGroup({ store: current, profiles, root, repoName, id: newGroupId(), name })),
    [commit],
  )
  const moveTo = useCallback(({ root, groupId }: { root: string; groupId: string }) => void commit((current, profiles) => moveToRepoGroup({ store: current, profiles, root, groupId })), [commit])
  const removeFrom = useCallback((root: string) => void commit((current) => ok(removeFromRepoGroup({ store: current, root }))), [commit])
  const rename = useCallback(({ id, name }: { id: string; name: string }) => commit((current) => renameRepoGroup({ store: current, id, name })), [commit])
  const remove = useCallback((id: string) => void commit((current) => ok(deleteRepoGroup({ store: current, id }))), [commit])
  const setCollapsed = useCallback(({ id, collapsed }: { id: string; collapsed: boolean }) => void commit((current) => ok(setRepoGroupCollapsed({ store: current, id, collapsed }))), [commit])
  const forgetRepo = removeFrom

  return useMemo(
    () => ({ store, hydrate, create, moveTo, removeFrom, rename, remove, setCollapsed, forgetRepo }),
    [store, hydrate, create, moveTo, removeFrom, rename, remove, setCollapsed, forgetRepo],
  )
}
