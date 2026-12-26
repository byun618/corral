// 개인 에이전트 → 프로필 지정 상태 (CORR-60) — 판정은 `shared/user-profile-agents.ts`(순수), 이 훅은 쥐고·저장한다.
//
// 프로필 모델(`useUserProfiles` 의 `store`)과 같은 ui-prefs 읽기(App 의 `hydrate`)로 싣는다 — 둘 다 그 한 번의 `getUiPrefs` 응답에서 오므로
// 프로필을 읽은 뒤 지정이 없는 틈은 없다. 읽기 전에는 `agents` 가 null 이라 모든 에이전트가 보인다(CORR-57 hydrate 틈 — 제약 7).
// 파일 쓰기는 사용자가 지정을 바꿀 때·프로필 삭제로 옮길 지정이 있을 때·보관으로 지울 지정이 있을 때만(옛 파일에 칸을 만들지 않는다 — A1④).
// 읽기 전이거나 읽기가 실패했으면 쓰지 않는다(읽기 전 조작은 무시 — CORR-58 B9 와 같은 결).
import { useCallback, useMemo, useRef, useState } from 'react'
import type { UiPrefs } from '../../../shared/types.js'
import type { UserProfileStore } from '../../../shared/user-profiles.js'
import { agentCountOf, agentOwnerOf, assignAgent, forgetAgent, isAgentShown, moveAgents, readUserProfileAgents, type AgentProfiles, type UserProfileAgents } from '../../../shared/user-profile-agents.js'

export type UserProfileAgentView = {
  /** 읽은 지정 — 읽기 전 null(그룹 정리가 지정 없이 에이전트 소속을 지우지 않게 이것을 기다린다). */
  agents: UserProfileAgents | null
  /** 지금 보기에 보이는 에이전트인가 — 지정·활성 프로필이 바뀌면 새 함수다. 읽기 전이면 늘 참. */
  shown: (agentId: string) => boolean
  /** 그 에이전트를 지정한 프로필(없거나 없는 프로필이면 null = 「모든 프로필」). */
  ownerOf: (agentId: string) => string | null
  /** App 의 ui-prefs 읽기 한 번 — 이 칸만 본다. null = 읽기 실패(메모리만, 쓰지 않는다). */
  hydrate: (prefs: Pick<UiPrefs, 'userProfileAgents'> | null) => void
  /** 에이전트 메뉴에서 지정 바꾸기 — `to` null = 「모든 프로필」. */
  assign: (input: { agentId: string; to: string | null }) => void
  /** 프로필 삭제 뒤 — 지운 프로필 지정을 삭제 뒤 활성 프로필로(D8). */
  moveFrom: (input: { from: string; to: string }) => void
  /** 보관 성공 뒤 — 그 id 의 지정을 지운다(D9). */
  forget: (agentId: string) => void
  /** 삭제 확인 문구 — 지금 목록의 에이전트 중 그 프로필 지정 수. */
  countOf: (input: { id: string; agentIds: readonly string[] }) => number
}

export function useUserProfileAgents({ store }: { store: UserProfileStore | null }): UserProfileAgentView {
  const [agents, setAgents] = useState<UserProfileAgents | null>(null)
  const agentsRef = useRef<UserProfileAgents | null>(null)
  const writable = useRef(false)
  // 판정은 프로필 목록·활성 id 만 본다 — 레포 귀속이 바뀔 때(상태 도착마다 `claimRepos`)는 새 함수를 만들지 않는다.
  const profiles = store?.profiles ?? null
  const activeId = store?.activeId ?? null
  const view = useMemo((): AgentProfiles | null => (profiles === null || activeId === null ? null : { profiles, activeId }), [profiles, activeId])
  const viewRef = useRef(view)
  viewRef.current = view

  /** 바뀐 지정을 세우고 저장한다 — 읽기 전·같은 객체면 아무것도 안 한다. */
  const commit = useCallback((change: (current: UserProfileAgents) => UserProfileAgents) => {
    const current = agentsRef.current
    if (current === null) return
    const next = change(current)
    if (next === current) return
    agentsRef.current = next
    setAgents(next)
    if (writable.current) window.corral.setUiPrefs({ userProfileAgents: next })
  }, [])

  const hydrate = useCallback((prefs: Pick<UiPrefs, 'userProfileAgents'> | null) => {
    writable.current = prefs !== null
    const next = readUserProfileAgents(prefs?.userProfileAgents)
    agentsRef.current = next
    setAgents(next)
  }, [])

  const assign = useCallback(
    ({ agentId, to }: { agentId: string; to: string | null }) => {
      const current = viewRef.current
      if (current !== null) commit((value) => assignAgent({ store: current, agents: value, agentId, to }))
    },
    [commit],
  )
  const moveFrom = useCallback(({ from, to }: { from: string; to: string }) => commit((value) => moveAgents({ agents: value, from, to })), [commit])
  const forget = useCallback((agentId: string) => commit((value) => forgetAgent({ agents: value, agentId })), [commit])

  const shown = useCallback((agentId: string) => agents === null || isAgentShown({ store: view, agents, agentId }), [view, agents])
  const ownerOf = useCallback((agentId: string) => (view === null || agents === null ? null : agentOwnerOf({ store: view, agents, agentId })), [view, agents])
  const countOf = useCallback(({ id, agentIds }: { id: string; agentIds: readonly string[] }) => (agents === null ? 0 : agentCountOf({ agents, id, agentIds })), [agents])

  return useMemo(() => ({ agents, shown, ownerOf, hydrate, assign, moveFrom, forget, countOf }), [agents, shown, ownerOf, hydrate, assign, moveFrom, forget, countOf])
}
