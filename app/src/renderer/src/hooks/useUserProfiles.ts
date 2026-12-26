// 사용자 프로필 상태 (CORR-57) — 판정은 `shared/user-profiles.ts`(순수), 이 훅은 쥐고·저장하고·귀속 없는 레포를 기록한다.
//
// 저장 순서 (learnings concurrency 「서로 다른 IPC 채널의 도착 순서에 기대지 않는다」): 상태(`onState`)가 프로필 저장(`getUiPrefs`)보다
// 먼저 와도 귀속을 쓰지 않는다 — `hydrate` 전에는 모델이 없다(`loaded` 거짓, 보기는 전체). 읽은 뒤 그때 보이는 등록 레포를 활성 프로필에 기록한다(E3).
// 읽기가 실패하면 메모리의 「기본」 으로 화면은 띄우되 파일에 쓰지 않는다 — 일시적 IPC 실패가 저장된 프로필을 덮지 않게.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { UiPrefs } from '../../../shared/types.js'
import {
  claimRepos,
  createProfile,
  deleteProfile,
  forgetRepo as forgetRepoIn,
  isRepoVisible,
  moveRepo as moveRepoIn,
  normalizeUserProfiles,
  pruneRepos,
  renameProfile,
  storeToPrefs,
  switchProfile,
  type ProfileChange,
  type UserProfileStore,
} from '../../../shared/user-profiles.js'

export type UserProfiles = {
  /** 저장을 읽었나 — 읽기 전에는 `store` 가 null 이고 모든 레포가 보인다. */
  loaded: boolean
  store: UserProfileStore | null
  /** 지금 보기에 보이는 레포인가 — 읽기 전에는 늘 참. */
  isVisible: (root: string) => boolean
  /** 렌더를 기다리지 않는 지금 값의 `isVisible` — 같은 동작 안 뒤이은 열기가 방금 바뀐 프로필로 목적지를 본다(수정 r3). */
  isVisibleNow: (root: string) => boolean
  /** 사용자가 활성 프로필을 바꾼 횟수 — 늦게 적용되는 요청이 「목적지가 아직 현재인가」 를 본다(C6 정의). */
  switchSeq: () => number
  hydrate: (prefs: UiPrefs | null) => void
  switchTo: (id: string) => void
  create: (name: string) => ProfileChange
  rename: (input: { id: string; name: string }) => ProfileChange
  remove: (id: string) => ProfileChange
  moveRepo: (input: { root: string; to: string }) => void
  /** GUI 추가 — 그때 활성 프로필에 기록(C2①). */
  claim: (roots: readonly string[]) => void
  /** GUI 제거 — 귀속을 지운다(C2④). */
  forgetRepo: (root: string) => void
  /**
   * 상태가 **도착한 그때** 기록한다(R1-4 — E3 「처음 본 그때」 를 렌더·효과 시점이 아니라 도착 시점으로 고정). 같은 틱의 뒤이은 전환이 기록을 끌고 가지 않는다.
   * 읽기 전이면 아무것도 안 한다(아래 효과가 읽은 뒤 잇는다).
   */
  observe: (input: RepoSighting) => void
}

/** 상태 한 장의 레포 목록 — `registered` 는 레지스트리 읽기가 성공했을 때의 등록 root(실패면 null — 귀속을 지우지 않는다). */
export type RepoSighting = { roots: readonly string[]; registered: readonly string[] | null }

const newProfileId = (): string => crypto.randomUUID()

export function useUserProfiles(input: RepoSighting): UserProfiles {
  const [store, setStore] = useState<UserProfileStore | null>(null)
  const storeRef = useRef<UserProfileStore | null>(null)
  const writable = useRef(false)
  const seq = useRef(0)

  /** 바뀐 모델을 세우고 저장한다 — 같은 객체면 아무것도 안 한다. */
  const commit = useCallback((next: UserProfileStore) => {
    if (next === storeRef.current) return
    if (storeRef.current !== null && next.activeId !== storeRef.current.activeId) seq.current += 1
    storeRef.current = next
    setStore(next)
    if (writable.current) window.corral.setUiPrefs(storeToPrefs(next))
  }, [])

  const hydrate = useCallback((prefs: UiPrefs | null) => {
    writable.current = prefs !== null
    const next = normalizeUserProfiles({ prefs, newId: newProfileId })
    storeRef.current = next
    setStore(next)
    // 이행·정리(빈 목록 → 「기본」, 없는 프로필 귀속 버림)가 있었으면 저장한다. 귀속 기록은 아래 효과가 이어 한다.
    if (prefs !== null && JSON.stringify(storeToPrefs(next)) !== JSON.stringify({ userProfiles: prefs.userProfiles ?? null, activeUserProfileId: prefs.activeUserProfileId ?? null, userProfileRepos: prefs.userProfileRepos ?? null }))
      window.corral.setUiPrefs(storeToPrefs(next))
  }, [])

  const observe = useCallback((sighting: RepoSighting) => {
    const current = storeRef.current
    if (current === null) return
    // 지우는 것은 등록 목록에도 상태의 레포에도 없는 root 만 — 두 목록이 한 틱 어긋나도(추가 직후·제거 직후) 산 귀속을 지우지 않는다.
    const pruned = sighting.registered === null ? current : pruneRepos({ store: current, registered: [...sighting.registered, ...sighting.roots] })
    commit(claimRepos({ store: pruned, roots: sighting.roots }))
  }, [commit])

  // 귀속 없는 레포를 처음 본 그때의 활성 프로필에 기록한다(E3 · C2②③). 도착 때는 `observe` 가 먼저 하고, 이 효과는 저장을 읽은 뒤(읽기 전에 온 상태)를 잇는다.
  const rootsKey = input.roots.join('\n')
  const registeredKey = input.registered === null ? null : input.registered.join('\n')
  useEffect(() => {
    observe(input)
  }, [store === null, rootsKey, registeredKey, observe])

  const apply = useCallback(
    (change: (current: UserProfileStore) => ProfileChange): ProfileChange => {
      const current = storeRef.current
      if (current === null) return { kind: 'rejected', reason: '프로필을 아직 읽지 못했습니다' }
      const result = change(current)
      if (result.kind === 'ok') commit(result.store)
      return result
    },
    [commit],
  )

  const switchTo = useCallback((id: string) => {
    const current = storeRef.current
    if (current !== null) commit(switchProfile({ store: current, id }))
  }, [commit])
  const create = useCallback((name: string) => apply((current) => createProfile({ store: current, name, id: newProfileId() })), [apply])
  const rename = useCallback(({ id, name }: { id: string; name: string }) => apply((current) => renameProfile({ store: current, id, name })), [apply])
  const remove = useCallback((id: string) => apply((current) => deleteProfile({ store: current, id })), [apply])
  const moveRepo = useCallback(({ root, to }: { root: string; to: string }) => void apply((current) => moveRepoIn({ store: current, root, to })), [apply])
  const claim = useCallback((roots: readonly string[]) => {
    const current = storeRef.current
    if (current !== null) commit(claimRepos({ store: current, roots }))
  }, [commit])
  const forgetRepo = useCallback((root: string) => {
    const current = storeRef.current
    if (current !== null) commit(forgetRepoIn({ store: current, root }))
  }, [commit])
  const isVisible = useCallback((root: string) => store === null || isRepoVisible({ store, root }), [store])
  const isVisibleNow = useCallback((root: string) => storeRef.current === null || isRepoVisible({ store: storeRef.current, root }), [])
  const switchSeq = useCallback(() => seq.current, [])

  return useMemo(
    () => ({ loaded: store !== null, store, isVisible, isVisibleNow, switchSeq, hydrate, switchTo, create, rename, remove, moveRepo, claim, forgetRepo, observe }),
    [store, isVisible, isVisibleNow, switchSeq, hydrate, switchTo, create, rename, remove, moveRepo, claim, forgetRepo, observe],
  )
}
