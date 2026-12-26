// 개인 에이전트 → 프로필 지정 (CORR-60) — 사이드바 「보기」 만 거른다. 순수 함수 한 곳.
//
// 모델: 에이전트 id → 프로필 id. 에이전트 하나에 프로필 0~1개 — 지정이 없으면(키 없음·없는 프로필 id) 「모든 프로필」 이다(D10 fail-open).
// 저장은 ui-prefs 의 선택 칸 `userProfileAgents` — 보기 상태라 집 루트(`agent.json`)·`repos.json`·`settings.json`·`corral-local.sqlite` 에 쓰지 않고,
// main 의 `AppState.agentHomes`·매칭·CLI·폰은 이 칸을 읽지 않는다(거르는 것은 렌더러 사이드바 보기뿐).
//
// 불변식 A-P: `agentHomes` 의 에이전트 각각이 지정 없음이면 모든 프로필에서, 있는 프로필에 지정이면 정확히 그 프로필에서 보인다.
// 「정확히 한 번 그린다」 쪽(그룹 안 또는 섹션)은 사이드바 배치(`placeSidebarAgents`)가 세운다.
import { isRecord } from './json.js'
import type { UserProfileStore } from './user-profiles.js'

/** 에이전트 id → 프로필 id. 지정 없는 에이전트는 키가 없다. */
export type UserProfileAgents = Record<string, string>

/** ui-prefs 의 지정 칸 — 옛 파일엔 없다(없으면 지정 0, 파일에도 쓰지 않는다). */
export type UserProfileAgentPrefs = { userProfileAgents: UserProfileAgents }

/** 판정에 쓰는 프로필 모델 몫 — 레포 귀속은 보지 않는다. */
export type AgentProfiles = Pick<UserProfileStore, 'profiles' | 'activeId'>

/** 지정 읽기 — 문자열 → 문자열만(손상된 줄이 다른 줄까지 깨뜨리지 않게). */
export function readUserProfileAgents(value: unknown): UserProfileAgents {
  if (!isRecord(value)) return {}
  const out: UserProfileAgents = {}
  for (const [agentId, owner] of Object.entries(value)) if (agentId.length > 0 && typeof owner === 'string' && owner.length > 0) out[agentId] = owner
  return out
}

/** 그 에이전트를 지정한 프로필 — 지정이 없거나 없는 프로필 id 를 가리키면 null(「모든 프로필」 — D10). */
export function agentOwnerOf(input: { store: AgentProfiles; agents: UserProfileAgents; agentId: string }): string | null {
  const owner = input.agents[input.agentId]
  return owner !== undefined && input.store.profiles.some((profile) => profile.id === owner) ? owner : null
}

/** 지금 보기에 보이는 에이전트인가 — 프로필 저장을 읽기 전(`store` null)·지정 없음·활성 프로필 지정이면 참. */
export function isAgentShown(input: { store: AgentProfiles | null; agents: UserProfileAgents; agentId: string }): boolean {
  if (input.store === null) return true
  const owner = agentOwnerOf({ store: input.store, agents: input.agents, agentId: input.agentId })
  return owner === null || owner === input.store.activeId
}

/** 지정 바꾸기 — `to` null = 「모든 프로필」(지정 지움). 없는 프로필이면 그대로. 바뀐 것이 없으면 같은 객체. */
export function assignAgent(input: { store: AgentProfiles; agents: UserProfileAgents; agentId: string; to: string | null }): UserProfileAgents {
  if (input.to !== null && !input.store.profiles.some((profile) => profile.id === input.to)) return input.agents
  if ((input.agents[input.agentId] ?? null) === input.to) return input.agents
  const next = { ...input.agents }
  if (input.to === null) delete next[input.agentId]
  else next[input.agentId] = input.to
  return next
}

/** 프로필 삭제 (D8 — 레포 E9·스페이스 R6 과 같은 곳) — `from` 지정을 `to`(삭제 뒤 활성 프로필)로 옮긴다. 바뀐 것이 없으면 같은 객체. */
export function moveAgents(input: { agents: UserProfileAgents; from: string; to: string }): UserProfileAgents {
  if (!Object.values(input.agents).includes(input.from)) return input.agents
  return Object.fromEntries(Object.entries(input.agents).map(([agentId, owner]) => [agentId, owner === input.from ? input.to : owner]))
}

/**
 * 보관 성공 (D9) — 그 id 의 지정을 지운다. 목록 차집합으로는 지우지 않는다(집 목록 첫 읽기 실패 = 기본 한 행 — 전부 잃는다).
 * 바뀐 것이 없으면 같은 객체.
 */
export function forgetAgent(input: { agents: UserProfileAgents; agentId: string }): UserProfileAgents {
  if (!(input.agentId in input.agents)) return input.agents
  const next = { ...input.agents }
  delete next[input.agentId]
  return next
}

/** 삭제 확인에 보일 옮길 에이전트 수 — 지금 목록(`agentIds`)에 있는 에이전트 중 그 프로필 지정. 목록에 없는 id 의 지정은 세지 않는다(D9). */
export function agentCountOf(input: { agents: UserProfileAgents; id: string; agentIds: readonly string[] }): number {
  return input.agentIds.filter((agentId) => input.agents[agentId] === input.id).length
}

/**
 * 불변식 A-P 점검(시험·진단용) — 프로필마다 그 프로필을 활성으로 놓고 `drawn(profileId)`(사이드바에 그려진 에이전트 id — 그룹 안 + 섹션, 겹치면 여러 번)을 센다.
 * 지정 없음(없는 프로필 지정 포함)이면 모든 프로필에서 1번, 있는 프로필 지정이면 그 프로필에서만 1번, 목록에 없는 id 는 0번이어야 한다.
 */
export function agentInvariantHolds(input: { store: AgentProfiles; agents: UserProfileAgents; agentIds: readonly string[]; drawn: (profileId: string) => readonly string[] }): boolean {
  const listed = new Set(input.agentIds)
  for (const profile of input.store.profiles) {
    const drawn = input.drawn(profile.id)
    if (drawn.some((agentId) => !listed.has(agentId))) return false
    for (const agentId of input.agentIds) {
      const owner = agentOwnerOf({ store: input.store, agents: input.agents, agentId })
      const expected = owner === null || owner === profile.id ? 1 : 0
      if (drawn.filter((id) => id === agentId).length !== expected) return false
    }
  }
  return true
}
