// 사용자 프로필 (CORR-57) — 레포를 프로필로 나눠 사이드바·받은 함·팔레트의 「보기」 만 바꾼다. 순수 함수 한 곳.
//
// 모델: 프로필 목록(만든 순서) · 활성 프로필 id · 레포 귀속(레포 root → 프로필 id). 레포 하나 = 프로필 하나, 워크트리는 자기 레포를 따른다.
// 저장은 ui-prefs 의 세 칸(`userProfiles`·`activeUserProfileId`·`userProfileRepos`) — 보기 상태라 `repos.json`·`settings.json`·
// `corral-local.sqlite` 에 쓰지 않는다. main 의 `AppState.repos` 는 거르지 않는다(거르는 것은 렌더러의 보기뿐).
//
// 불변식 P: 등록 레포 각각이 정확히 한 프로필에 귀속된다. 귀속이 없거나 없는 프로필을 가리키는 레포는 「귀속 없음」 이고, 처음 본 그때의
// 활성 프로필에 기록한다(`claimRepos`) — 기록 전에도 보기는 활성 프로필에 둔다(`ownerOf`). 그래서 어느 레포도 모든 프로필에서 사라지지 않는다.
import { isRecord } from './json.js'

export type UserProfile = { id: string; name: string }

export type UserProfileStore = {
  /** 만든 순서. 비지 않는다(`normalizeUserProfiles` 가 세운다). */
  profiles: UserProfile[]
  activeId: string
  /** 레포 root → 프로필 id. 귀속 없는 레포는 키가 없다. */
  repoOwners: Record<string, string>
}

/** 이행(첫 실행)·빈 목록 때 만드는 프로필 이름 (E1·E15). */
export const DEFAULT_USER_PROFILE_NAME = '기본'
export const USER_PROFILE_NAME_MAX = 40

/** ui-prefs 의 프로필 칸 — main 은 모양만 지키고 뜻(불변식)은 렌더러가 `normalizeUserProfiles` 로 세운다. */
export type UserProfilePrefs = {
  userProfiles: UserProfile[]
  activeUserProfileId: string | null
  userProfileRepos: Record<string, string>
}

/** 프로필 목록 읽기 — 모양이 틀린 칸·빈 id·빈 이름·같은 id 는 버린다(손상된 칸이 다른 칸까지 깨뜨리지 않게). */
export function readUserProfiles(value: unknown): UserProfile[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const out: UserProfile[] = []
  for (const item of value) {
    if (!isRecord(item)) continue
    const id = item['id']
    const name = item['name']
    if (typeof id !== 'string' || id.length === 0 || seen.has(id)) continue
    if (typeof name !== 'string' || name.trim().length === 0) continue
    seen.add(id)
    out.push({ id, name })
  }
  return out
}

/** 귀속 읽기 — 문자열 → 문자열만. */
export function readUserProfileRepos(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {}
  const out: Record<string, string> = {}
  for (const [root, owner] of Object.entries(value)) if (root.length > 0 && typeof owner === 'string' && owner.length > 0) out[root] = owner
  return out
}

export function readActiveUserProfileId(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/**
 * 저장값 → 불변식이 선 모델 (E15). 목록이 비면 「기본」 하나(`newId`)를 만든다 · 활성 id 가 없는 프로필이면 첫 프로필 ·
 * 없는 프로필을 가리키는 귀속은 지운다(그 레포는 「귀속 없음」 → `claimRepos` 가 활성 프로필에 기록한다).
 */
export function normalizeUserProfiles(input: { prefs: Partial<UserProfilePrefs> | null; newId: () => string }): UserProfileStore {
  // 빈 목록이면 첫 자리에 「기본」 — 기본값은 목록이 빌 때만 만든다.
  const [first = { id: input.newId(), name: DEFAULT_USER_PROFILE_NAME }, ...rest] = input.prefs === null ? [] : readUserProfiles(input.prefs.userProfiles)
  const list = [first, ...rest]
  const ids = new Set(list.map((profile) => profile.id))
  const wanted = input.prefs === null ? null : readActiveUserProfileId(input.prefs.activeUserProfileId)
  const activeId = wanted !== null && ids.has(wanted) ? wanted : first.id
  const repoOwners: Record<string, string> = {}
  for (const [root, owner] of Object.entries(input.prefs === null ? {} : readUserProfileRepos(input.prefs.userProfileRepos))) if (ids.has(owner)) repoOwners[root] = owner
  return { profiles: list, activeId, repoOwners }
}

export function storeToPrefs(store: UserProfileStore): UserProfilePrefs {
  return { userProfiles: store.profiles.map((profile) => ({ ...profile })), activeUserProfileId: store.activeId, userProfileRepos: { ...store.repoOwners } }
}

/** 귀속 판정 — 기록된 귀속이 있는 프로필이면 그것, 아니면 활성 프로필(곧 `claimRepos` 가 기록한다). */
export function ownerOf(input: { store: UserProfileStore; root: string }): string {
  const owner = input.store.repoOwners[input.root]
  return owner !== undefined && input.store.profiles.some((profile) => profile.id === owner) ? owner : input.store.activeId
}

/** 지금 보기에 보이는 레포인가 — 활성 프로필에 귀속(또는 귀속 없음). */
export function isRepoVisible(input: { store: UserProfileStore; root: string }): boolean {
  return ownerOf(input) === input.store.activeId
}

/** 귀속 없는 레포를 지금 활성 프로필에 기록한다(E3 — 처음 본 그때). 바뀐 것이 없으면 같은 객체. */
export function claimRepos(input: { store: UserProfileStore; roots: readonly string[] }): UserProfileStore {
  const { store } = input
  const ids = new Set(store.profiles.map((profile) => profile.id))
  const missing = input.roots.filter((root) => !ids.has(store.repoOwners[root] ?? ''))
  if (missing.length === 0) return store
  const repoOwners = { ...store.repoOwners }
  for (const root of missing) repoOwners[root] = store.activeId
  return { ...store, repoOwners }
}

/** GUI 제거 — 그 귀속을 지운다(재추가는 그때의 활성 프로필, C2④). */
export function forgetRepo(input: { store: UserProfileStore; root: string }): UserProfileStore {
  if (!(input.root in input.store.repoOwners)) return input.store
  const repoOwners = { ...input.store.repoOwners }
  delete repoOwners[input.root]
  return { ...input.store, repoOwners }
}

/**
 * 등록에서 사라진 root 의 귀속을 지운다(R1-claude-2 — 앱 밖에서 `repos.json` 을 고친 경우 등). `registered` 는 **읽기가 성공한** 레지스트리 목록만 넘긴다 —
 * 읽기 실패의 빈 목록으로 지우면 모든 귀속을 잃는다. 바뀐 것이 없으면 같은 객체.
 */
export function pruneRepos(input: { store: UserProfileStore; registered: readonly string[] }): UserProfileStore {
  const registered = new Set(input.registered)
  const gone = Object.keys(input.store.repoOwners).filter((root) => !registered.has(root))
  if (gone.length === 0) return input.store
  const repoOwners = { ...input.store.repoOwners }
  for (const root of gone) delete repoOwners[root]
  return { ...input.store, repoOwners }
}

export type ProfileNameCheck = { kind: 'ok'; name: string } | { kind: 'rejected'; reason: string }

/** 이름 검증 (E10) — 앞뒤 공백 뗀 뒤 1..40자 · 제어 문자 없음 · 다른 프로필과 같은 이름(대소문자 무시) 없음. */
export function checkProfileName(input: { profiles: readonly UserProfile[]; name: string; exceptId?: string }): ProfileNameCheck {
  const name = input.name.trim()
  if (name.length === 0) return { kind: 'rejected', reason: '이름을 입력하세요' }
  if ([...name].length > USER_PROFILE_NAME_MAX) return { kind: 'rejected', reason: `이름은 ${USER_PROFILE_NAME_MAX}자 이하로 입력하세요` }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return { kind: 'rejected', reason: '이름에 제어 문자를 쓸 수 없습니다' }
  const lower = name.toLowerCase()
  if (input.profiles.some((profile) => profile.id !== input.exceptId && profile.name.trim().toLowerCase() === lower)) return { kind: 'rejected', reason: '같은 이름의 프로필이 이미 있습니다' }
  return { kind: 'ok', name }
}

export type ProfileChange = { kind: 'ok'; store: UserProfileStore } | { kind: 'rejected'; reason: string }

/** 만들기 (E11·E12) — 목록 끝에 더하고 그 프로필로 전환한다. */
export function createProfile(input: { store: UserProfileStore; name: string; id: string }): ProfileChange {
  const check = checkProfileName({ profiles: input.store.profiles, name: input.name })
  if (check.kind === 'rejected') return check
  return { kind: 'ok', store: { ...input.store, profiles: [...input.store.profiles, { id: input.id, name: check.name }], activeId: input.id } }
}

/** 이름 바꾸기 — 순서·귀속·활성은 그대로(C3④). */
export function renameProfile(input: { store: UserProfileStore; id: string; name: string }): ProfileChange {
  if (!input.store.profiles.some((profile) => profile.id === input.id)) return { kind: 'rejected', reason: '없는 프로필입니다' }
  const check = checkProfileName({ profiles: input.store.profiles, name: input.name, exceptId: input.id })
  if (check.kind === 'rejected') return check
  return { kind: 'ok', store: { ...input.store, profiles: input.store.profiles.map((profile) => (profile.id === input.id ? { ...profile, name: check.name } : profile)) } }
}

export const LAST_PROFILE_REASON = '마지막 프로필은 지울 수 없습니다'

/**
 * 삭제 (E9) — 마지막 프로필은 거절. 지운 것이 활성이면 남은 첫 프로필로 전환한 뒤, 지운 프로필의 레포를 **삭제 뒤 활성 프로필**로 옮긴다.
 * 귀속 없는(아직 기록 전) 레포는 지운 프로필이 활성이었으면 그 보기에 있었으므로 같은 곳으로 간다 — `ownerOf` 가 새 활성을 가리킨다.
 */
export function deleteProfile(input: { store: UserProfileStore; id: string }): ProfileChange {
  const { store } = input
  if (!store.profiles.some((profile) => profile.id === input.id)) return { kind: 'rejected', reason: '없는 프로필입니다' }
  const profiles = store.profiles.filter((profile) => profile.id !== input.id)
  const [first] = profiles
  if (first === undefined) return { kind: 'rejected', reason: LAST_PROFILE_REASON }
  const activeId = store.activeId === input.id ? first.id : store.activeId
  const repoOwners: Record<string, string> = {}
  for (const [root, owner] of Object.entries(store.repoOwners)) repoOwners[root] = owner === input.id ? activeId : owner
  return { kind: 'ok', store: { profiles, activeId, repoOwners } }
}

/** 삭제 확인에 보일 옮길 레포 수 — 지금 등록 레포 중 그 프로필 것. */
export function reposOf(input: { store: UserProfileStore; id: string; roots: readonly string[] }): string[] {
  return input.roots.filter((root) => ownerOf({ store: input.store, root }) === input.id)
}

/** 이미 등록된 레포 중 숨은 프로필 것의 프로필 이름(만든 순서, 겹침 없이) — 폴더 고르기 안내에 쓴다(R1-9). */
export function hiddenOwnerNames(input: { store: UserProfileStore; roots: readonly string[] }): string[] {
  const owners = new Set(input.roots.map((root) => ownerOf({ store: input.store, root })).filter((owner) => owner !== input.store.activeId))
  return input.store.profiles.filter((profile) => owners.has(profile.id)).map((profile) => profile.name)
}

/** 레포 옮기기 (E14). */
export function moveRepo(input: { store: UserProfileStore; root: string; to: string }): ProfileChange {
  if (!input.store.profiles.some((profile) => profile.id === input.to)) return { kind: 'rejected', reason: '없는 프로필입니다' }
  return { kind: 'ok', store: { ...input.store, repoOwners: { ...input.store.repoOwners, [input.root]: input.to } } }
}

/** 전환 — 없는 프로필이면 그대로. */
export function switchProfile(input: { store: UserProfileStore; id: string }): UserProfileStore {
  if (input.store.activeId === input.id || !input.store.profiles.some((profile) => profile.id === input.id)) return input.store
  return { ...input.store, activeId: input.id }
}

/** 불변식 P 점검(시험·진단용) — 등록 레포마다 귀속 프로필이 정확히 하나 있고, 프로필별 보이는 레포가 서로소이며 합집합이 전체다. */
export function invariantHolds(input: { store: UserProfileStore; roots: readonly string[] }): boolean {
  const { store, roots } = input
  if (store.profiles.length === 0 || !store.profiles.some((profile) => profile.id === store.activeId)) return false
  const seen = new Map<string, number>()
  // 프로필마다 그 프로필을 활성으로 놓고 보이는 레포를 센다 — 기록 안 된 귀속은 모든 프로필에서 보여(활성을 따라가) 2 이상이 되므로 P 위반으로 잡힌다.
  for (const profile of store.profiles) {
    const asActive = { ...store, activeId: profile.id }
    for (const root of roots) if (isRepoVisible({ store: asActive, root })) seen.set(root, (seen.get(root) ?? 0) + 1)
  }
  return roots.every((root) => seen.get(root) === 1)
}
