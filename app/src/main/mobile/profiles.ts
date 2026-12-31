// 폰 목록의 프로필 칸 (CORR-72) — 프로필마다 데스크톱 그 프로필 보기의 레포·그룹 배치. 순수 함수만 둔다(electron·소켓 없음).
//
// 판정은 데스크톱과 같은 조합 함수(`shared/profile-view.ts` `composeRepoView`)가 한다 — 프로필 거르기 → 구획 빌드(`phoneView`·`phoneOrder`) →
// 그룹 배치. 그 **뒤에** 폰 목록(`repos`)에 없는 레포를 빼고(열린 AI 세션 없는 레포 — M3-b) 레포가 0 이 된 그룹을 뺀다 — 먼저 빼고 배치하면
// 그룹 자리가 데스크톱과 달라진다(00-analysis A4). 폰은 고르기·접기·표시만 한다(H9 — 소속·배치 규칙을 갖지 않는다).
//
// 보내지 않는 것: 경로(레포는 `repos[].id` 경로 해시로만) · 맥 접힘(`collapsedRepoGroups` — H6).
// ui-prefs 에 쓰지 않는다(G2) — 읽은 값만 정규화한다. 프로필 칸이 없으면 null(칸을 싣지 않는다 — H4).
//
// 에이전트 귀속(CORR-73 H3) — 에이전트 칸(`agents.ts`)이 있을 때만 싣는다. 데스크톱 사이드바와 같은 분기: 보이는 에이전트 = `isAgentShown`(활성 = 그 프로필),
// 그룹 줄의 에이전트 = `composeRepoView` 에 `grouping.agents` 를 준 배치, 섹션 = `placeSidebarAgents` 의 나머지. 데스크톱이 그룹 줄을 그리지 않는 분기
// (등록 레포 0 · 그 프로필에 보이는 레포 0 — `Sidebar.tsx` `listBranch`)면 그룹 줄 없이 모두 섹션. 폰 목록에 없는 레포를 뺀 뒤 레포가 0 이 된 그룹은
// 에이전트가 있으면 새 줄 종류 `agent-group` 으로 — `group` 줄의 `repos` 를 비우면 CORR-72 폰이 칸 전체를 버린다(B7). 레포가 있는 그룹 줄은 여분 칸 `agents` 만 더한다.
import { readRepoGroupAgents, reconcileRepoGroupAgents, placeSidebarAgents } from '../../shared/repo-groups.js'
import { composeRepoView, readProfileModel, visibleIn } from '../../shared/profile-view.js'
import { isAgentShown, readUserProfileAgents } from '../../shared/user-profile-agents.js'
import { agentIdOf } from './agents.js'
import { opaqueId, phoneOrder, phoneView, type ListInput } from './list.js'

/**
 * 프로필 보기 한 줄 — 그룹 밖 레포 또는 그룹(머리 + 멤버 레포, 데스크톱 순서). `agents` = 그 그룹에 그려지는 에이전트 id(`agentIdOf`, 있을 때만 — CORR-73).
 * `agent-group` = 폰 목록에 레포 멤버가 없고 에이전트만 남은 그룹(CORR-73) — `repos` 는 늘 빈 배열이다(그룹 줄의 레포를 같은 칸으로 읽는 쪽이 갈래 없이 읽게).
 */
export type MobileProfileRow =
  | { kind: 'repo'; repo: string }
  | { kind: 'group'; id: string; name: string; repos: string[]; agents?: string[] }
  | { kind: 'agent-group'; id: string; name: string; repos: string[]; agents: string[] }
/** `agents` = 그룹 밖 보이는 에이전트(「개인 에이전트」 섹션, 목록 순서) — 에이전트 칸이 있을 때만(CORR-73). */
export type MobileProfile = { id: string; name: string; rows: MobileProfileRow[]; agents?: string[] }
/** `activeId` = 맥의 활성 프로필(읽기만) — 폰이 아직 고르지 않았거나 고른 프로필이 사라졌을 때의 첫 값(H7). */
export type MobileProfiles = { activeId: string; profiles: MobileProfile[] }

/** `listed` = 폰 목록 `repos[].id`(같은 상태로 만든 `buildMobileList` 결과). */
export function buildMobileProfiles(input: { list: ListInput; listed: ReadonlySet<string> }): MobileProfiles | null {
  const { state, prefs } = input.list
  const model = readProfileModel(prefs)
  if (model === null) return null
  const now = input.list.now ?? Date.now()
  const view = phoneView(prefs)
  const order = phoneOrder(prefs)
  const listedRoot = (root: string): string | null => {
    const id = opaqueId(root)
    return input.listed.has(id) ? id : null
  }
  // 에이전트 칸(`agents.ts` — 목록이 live 이고 에이전트가 있을 때)이 있을 때만 귀속을 싣는다. 재료는 데스크톱 훅과 같은 정리(`useRepoGroups`·`useUserProfileAgents`).
  const homes = state.link.phase === 'live' ? (state.agentHomes ?? []) : []
  const owners = readUserProfileAgents(prefs?.userProfileAgents)
  const members = reconcileRepoGroupAgents({ store: model.groups, agents: { members: readRepoGroupAgents(prefs?.repoGroupAgents), owners } })
  const profiles = model.profiles.profiles.map((profile): MobileProfile => {
    const shown = homes.filter((agent) => isAgentShown({ store: { profiles: model.profiles.profiles, activeId: profile.id }, agents: owners, agentId: agent.agentId })).map((agent) => agent.agentId)
    const agents = homes.length === 0 ? undefined : { members, shown }
    const composed = composeRepoView({ repos: state.repos, isVisible: visibleIn({ profiles: model.profiles, profileId: profile.id }), view, order, now, grouping: { store: model.groups, profileId: profile.id, agents } })
    const arranged = composed.arrange(composed.sections)
    // 데스크톱 `listBranch` 가 `rows` 가 아니면(등록 레포 0 · 이 프로필에 보이는 레포 0) 그룹 줄을 그리지 않는다 — 에이전트는 모두 섹션(B6).
    const drawn = state.repos.length === 0 || composed.shownRepos.length === 0 ? [] : arranged
    const rows = drawn.flatMap((row): MobileProfileRow[] => {
      switch (row.kind) {
        case 'section': {
          const id = row.section.kind === 'repo' ? listedRoot(row.section.repo.root) : null
          return id === null ? [] : [{ kind: 'repo', repo: id }]
        }
        case 'repo-group': {
          const repos = row.sections.flatMap((section) => listedRoot(section.repo.root) ?? [])
          const groupAgents = row.agents.map(agentIdOf)
          if (repos.length > 0) return [{ kind: 'group', id: row.group.id, name: row.group.name, repos, ...(groupAgents.length === 0 ? {} : { agents: groupAgents }) }]
          return groupAgents.length === 0 ? [] : [{ kind: 'agent-group', id: row.group.id, name: row.group.name, repos: [], agents: groupAgents }]
        }
      }
    })
    if (agents === undefined) return { id: profile.id, name: profile.name, rows }
    return { id: profile.id, name: profile.name, rows, agents: placeSidebarAgents({ shown, drawnRows: drawn }).section.map(agentIdOf) }
  })
  return { activeId: model.profiles.activeId, profiles }
}
