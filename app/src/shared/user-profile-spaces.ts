// 스페이스 → 프로필 지정 (CORR-59) — 작업 화면의 「보기」 만 거른다. 순수 함수 한 곳.
//
// 모델: 연결 id → 스페이스 키 → 프로필 id. 스페이스 하나에 프로필 0~1개 — 지정이 없으면 「모든 프로필」 이다.
// 저장은 ui-prefs 의 선택 칸 `userProfileSpaces` — 보기 상태라 `work-connections.json`·`corral-local.sqlite` 에 쓰지 않고, CLI·MCP·폰은 이 칸을 읽지 않는다.
// 숨김(`hiddenSpaceKeys`)은 프로필과 무관한 전역 설정 그대로다 — 이 지정은 그 위에 프로필 조건을 하나 더할 뿐이다.
import { isRecord } from './json.js'
import type { UserProfileStore } from './user-profiles.js'

/** 연결 id → 스페이스 키 → 프로필 id. 키를 쌍으로 두어 연결마다 같은 스페이스 키가 있어도 겹치지 않는다. */
export type UserProfileSpaces = Record<string, Record<string, string>>

/** ui-prefs 의 지정 칸 — 옛 파일엔 없다(없으면 지정 0, 파일에도 쓰지 않는다). */
export type UserProfileSpacePrefs = { userProfileSpaces: UserProfileSpaces }

export type SpaceRef = { connectionId: string; spaceKey: string }

/** 판정에 쓰는 프로필 모델 몫 — 레포 귀속(`repoOwners`)은 보지 않는다. */
export type SpaceProfiles = Pick<UserProfileStore, 'profiles' | 'activeId'>

/** 지정 읽기 — 모양이 틀린 연결·빈 키·빈 값은 그것만 버린다(손상된 칸이 다른 칸까지 깨뜨리지 않게). */
export function readUserProfileSpaces(value: unknown): UserProfileSpaces {
  if (!isRecord(value)) return {}
  const out: UserProfileSpaces = {}
  for (const [connectionId, spaces] of Object.entries(value)) {
    if (connectionId.length === 0 || !isRecord(spaces)) continue
    const row: Record<string, string> = {}
    for (const [spaceKey, owner] of Object.entries(spaces)) if (spaceKey.length > 0 && typeof owner === 'string' && owner.length > 0) row[spaceKey] = owner
    if (Object.keys(row).length > 0) out[connectionId] = row
  }
  return out
}

/** 그 스페이스를 지정한 프로필 — 지정이 없거나 없는 프로필 id 를 가리키면 null(「모든 프로필」 — R7). */
export function spaceOwnerOf(input: { store: SpaceProfiles; spaces: UserProfileSpaces; space: SpaceRef }): string | null {
  const owner = input.spaces[input.space.connectionId]?.[input.space.spaceKey]
  return owner !== undefined && input.store.profiles.some((profile) => profile.id === owner) ? owner : null
}

/** 작업 화면에 보이는 스페이스인가(숨김은 따로 본다) — 프로필 저장을 읽기 전(`store` null)·미지정·활성 프로필 지정이면 참. */
export function isSpaceShown(input: { store: SpaceProfiles | null; spaces: UserProfileSpaces; space: SpaceRef }): boolean {
  if (input.store === null) return true
  const owner = spaceOwnerOf({ store: input.store, spaces: input.spaces, space: input.space })
  return owner === null || owner === input.store.activeId
}

/** 지정 바꾸기 — `to` 가 null 이면 「모든 프로필」(지정 지움). 바뀐 것이 없으면 같은 객체. */
export function assignSpace(input: { spaces: UserProfileSpaces; space: SpaceRef; to: string | null }): UserProfileSpaces {
  const { connectionId, spaceKey } = input.space
  const current = input.spaces[connectionId] ?? {}
  if ((current[spaceKey] ?? null) === input.to) return input.spaces
  const row = { ...current }
  if (input.to === null) delete row[spaceKey]
  else row[spaceKey] = input.to
  const next = { ...input.spaces }
  if (Object.keys(row).length === 0) delete next[connectionId]
  else next[connectionId] = row
  return next
}

/** 프로필 삭제 (R6 — 레포와 같은 곳, E9) — `from` 지정을 `to`(삭제 뒤 활성 프로필)로 옮긴다. 바뀐 것이 없으면 같은 객체. */
export function moveSpaces(input: { spaces: UserProfileSpaces; from: string; to: string }): UserProfileSpaces {
  if (!Object.values(input.spaces).some((row) => Object.values(row).includes(input.from))) return input.spaces
  return Object.fromEntries(Object.entries(input.spaces).map(([connectionId, row]) => [connectionId, Object.fromEntries(Object.entries(row).map(([spaceKey, owner]) => [spaceKey, owner === input.from ? input.to : owner]))]))
}

/**
 * 삭제 확인에 보일 옮길 스페이스 수 — `known` 은 지금 있는 스페이스(연결 id → 스페이스 키 목록, 목록을 아직 모르는 연결은 null).
 * 없어진 연결·스페이스에 남은 지정은 세지 않는다(R7). 목록을 모르는 연결의 지정은 센다.
 * 작업 설정을 아직 한 번도 못 받았으면(`known` null — 받는 중·받기 실패) 무엇이 없어졌는지 모르므로 지정을 전부 센다(r2 R2-grok-3).
 */
export function spaceCountOf(input: { spaces: UserProfileSpaces; id: string; known: ReadonlyMap<string, readonly string[] | null> | null }): number {
  let count = 0
  for (const [connectionId, row] of Object.entries(input.spaces)) {
    if (input.known === null) {
      for (const owner of Object.values(row)) if (owner === input.id) count += 1
      continue
    }
    if (!input.known.has(connectionId)) continue
    const keys = input.known.get(connectionId) ?? null
    for (const [spaceKey, owner] of Object.entries(row)) if (owner === input.id && (keys === null || keys.includes(spaceKey))) count += 1
  }
  return count
}
