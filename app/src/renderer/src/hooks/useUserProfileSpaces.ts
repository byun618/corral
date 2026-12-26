// 스페이스 → 프로필 지정 상태 (CORR-59) — 판정은 `shared/user-profile-spaces.ts`(순수), 이 훅은 쥐고·저장한다.
//
// 프로필 모델(`useUserProfiles` 의 `store`)과 같은 ui-prefs 읽기(App 의 `hydrate`)로 싣는다 — 둘 다 그 한 번의 `getUiPrefs` 응답에서 오므로
// 프로필을 읽은 뒤 지정이 없는 틈은 없다. 읽기 전에는 `store` 가 null 이라 모든 스페이스가 보인다.
// 파일 쓰기는 사용자가 지정을 바꿀 때와 프로필 삭제로 옮길 지정이 있을 때만(옛 파일에 칸을 만들지 않는다 — C1②). 읽기가 실패했으면 쓰지 않는다.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { UiPrefs } from '../../../shared/types.js'
import type { WorkSettingsState } from '../../../shared/work.js'
import type { UserProfileStore } from '../../../shared/user-profiles.js'
import { assignSpace, isSpaceShown, moveSpaces, readUserProfileSpaces, spaceCountOf, spaceOwnerOf, type SpaceProfiles, type SpaceRef, type UserProfileSpaces } from '../../../shared/user-profile-spaces.js'

export type UserProfileSpaceView = {
  /** 작업 화면에 보이는 스페이스인가(숨김은 따로) — 지정·활성 프로필이 바뀌면 새 함수다(작업 화면 효과가 이 함수로 다시 본다 — C4). */
  shown: (space: SpaceRef) => boolean
  /** 그 스페이스를 지정한 프로필(없거나 없는 프로필이면 null). 읽기 전이면 null. */
  ownerOf: (space: SpaceRef) => string | null
  /** App 의 ui-prefs 읽기 한 번 — 이 칸만 본다. null = 읽기 실패(메모리만, 쓰지 않는다). */
  hydrate: (prefs: Pick<UiPrefs, 'userProfileSpaces'> | null) => void
  /** 설정에서 지정 바꾸기 — `to` null = 「모든 프로필」. */
  assign: (input: { space: SpaceRef; to: string | null }) => void
  /** 프로필 삭제 뒤 — 지운 프로필 지정을 삭제 뒤 활성 프로필로(R6). */
  moveFrom: (input: { from: string; to: string }) => void
  /** 삭제 확인 문구 — 지금 있는 스페이스 중 그 프로필 지정 수(R7 — 남은 지정은 세지 않는다). */
  countOf: (id: string) => number
}

export function useUserProfileSpaces({ store }: { store: UserProfileStore | null }): UserProfileSpaceView {
  const [spaces, setSpaces] = useState<UserProfileSpaces>({})
  const spacesRef = useRef<UserProfileSpaces>({})
  const writable = useRef(false)

  /** 바뀐 지정을 세우고 저장한다 — 같은 객체면 아무것도 안 한다. */
  const commit = useCallback((next: UserProfileSpaces) => {
    if (next === spacesRef.current) return
    spacesRef.current = next
    setSpaces(next)
    if (writable.current) window.corral.setUiPrefs({ userProfileSpaces: next })
  }, [])

  const hydrate = useCallback((prefs: Pick<UiPrefs, 'userProfileSpaces'> | null) => {
    writable.current = prefs !== null
    const next = readUserProfileSpaces(prefs?.userProfileSpaces)
    spacesRef.current = next
    setSpaces(next)
  }, [])

  const assign = useCallback(({ space, to }: { space: SpaceRef; to: string | null }) => commit(assignSpace({ spaces: spacesRef.current, space, to })), [commit])
  const moveFrom = useCallback(({ from, to }: { from: string; to: string }) => commit(moveSpaces({ spaces: spacesRef.current, from, to })), [commit])

  // 삭제 확인 수에만 쓴다 — 지금 있는 스페이스(연결 id → 키 목록, 목록을 모르면 null). 작업 화면·설정 › 연결과 같은 push 를 받는다.
  // 작업 설정을 아직 못 받았으면(초기·받기 실패·push 없음) null — 지정을 전부 센다.
  const [known, setKnown] = useState<ReadonlyMap<string, readonly string[] | null> | null>(null)
  useEffect(() => {
    let alive = true
    // push 를 이미 받았으면 늦게 온 첫 읽기는 옛 값이다 — 버린다(r3 R3-claude-4).
    let pushed = false
    const take = (value: WorkSettingsState): void => setKnown(new Map(value.connections.map((connection) => [connection.id, connection.spaces?.map((space) => space.key) ?? null])))
    void window.corral.getWorkSettings().then((value) => { if (alive && !pushed && value !== null) take(value) }).catch(() => {})
    const off = window.corral.onWorkSettings((value) => {
      pushed = true
      take(value)
    })
    return () => { alive = false; off() }
  }, [])

  // 레포 귀속이 바뀔 때(상태 도착마다 `claimRepos`)는 새 함수를 만들지 않는다 — 판정은 프로필 목록·활성 id·지정만 본다.
  const profiles = store?.profiles ?? null
  const activeId = store?.activeId ?? null
  const view = useMemo((): SpaceProfiles | null => (profiles === null || activeId === null ? null : { profiles, activeId }), [profiles, activeId])
  const shown = useCallback((space: SpaceRef) => isSpaceShown({ store: view, spaces, space }), [view, spaces])
  const ownerOf = useCallback((space: SpaceRef) => (view === null ? null : spaceOwnerOf({ store: view, spaces, space })), [view, spaces])
  const countOf = useCallback((id: string) => spaceCountOf({ spaces, id, known }), [spaces, known])

  return useMemo(() => ({ shown, ownerOf, hydrate, assign, moveFrom, countOf }), [shown, ownerOf, hydrate, assign, moveFrom, countOf])
}
