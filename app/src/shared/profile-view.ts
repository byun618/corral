// 프로필 보기 조합 (CORR-72) — 「트리 + ui-prefs + 프로필 id → 보이는 레포·그룹 배치(·에이전트 자리)」 순수 함수 한 곳.
//
// 데스크톱 사이드바(`Sidebar.tsx`)와 폰 목록의 프로필 칸(`main/mobile/profiles.ts`)이 같이 부른다 — 프로필 거르기 → 구획 빌드 → 그룹 배치.
// 데스크톱은 구획 빌드와 그룹 배치 사이에 활동 정렬 지연(`useSettledSections` — 시간 단계)을 끼우므로, 배치는 `arrange` 로 돌려준다:
// 지연이 없는 쪽(폰)은 `arrange(sections)` 를 그대로 부르고, 데스크톱은 지연을 거친 구획을 넣는다.
// 되쓰기(정규화·claim·reconcile 저장)는 여기 없다 — 렌더러 훅 몫이다. 이 함수는 읽기만 한다(electron·파일·시계 없음 — `now` 는 받는다).
import type { ManualOrder } from './manual-order.js'
import { arrangeRepoGroups, readRepoGroupAgents, readRepoGroupStore, reconcileRepoGroups, type RepoGroupAgents, type RepoGroupStore, type SidebarRow } from './repo-groups.js'
import { buildSidebarSections, type SidebarSection } from './sidebar-sections.js'
import type { SidebarView } from './sidebar-view.js'
import type { RepoRow, UiPrefs } from './types.js'
import { readUserProfileAgents } from './user-profile-agents.js'
import { normalizeUserProfiles, ownerOf, readUserProfiles, type UserProfileStore } from './user-profiles.js'

export type RepoViewInput = {
  repos: readonly RepoRow[]
  /** 프로필 거르기 — 없으면 거르지 않는다(프로필 저장을 읽기 전·프로필을 안 쓰는 자리). */
  isVisible?: (root: string) => boolean
  view: SidebarView
  order: ManualOrder
  now: number
  pinned?: ReadonlySet<string>
  /** 그룹 배치 — 없으면 구획마다 한 줄(base). `agents` 를 주면 그룹 줄에 그 그룹의 보이는 에이전트를 싣는다(CORR-60 D4). */
  grouping?: { store: RepoGroupStore; profileId: string; agents?: { members: RepoGroupAgents; shown: readonly string[] } }
}

export type RepoView = {
  /** 프로필로 거른 레포. */
  shownRepos: RepoRow[]
  /** 거른 레포의 구획(지연 전). */
  sections: SidebarSection[]
  /** 구획 → 화면 줄. 그룹이 없으면 구획마다 한 줄. */
  arrange: (sections: readonly SidebarSection[]) => SidebarRow[]
}

export function composeRepoView(input: RepoViewInput): RepoView {
  const { isVisible, grouping } = input
  const shownRepos = isVisible === undefined ? [...input.repos] : input.repos.filter((repo) => isVisible(repo.root))
  const sections = buildSidebarSections({ repos: shownRepos, view: input.view, order: input.order, now: input.now, pinned: input.pinned })
  const arrange = (built: readonly SidebarSection[]): SidebarRow[] =>
    grouping === undefined ? built.map((section) => ({ kind: 'section', section })) : arrangeRepoGroups({ sections: built, store: grouping.store, profileId: grouping.profileId, agents: grouping.agents })
  return { shownRepos, sections, arrange }
}

/**
 * ui-prefs 의 프로필·그룹 칸 → 읽기 전용 모델 (폰 경로 — H4). 프로필 칸이 없거나 비었으면(프로필을 안 씀·렌더러가 아직 되쓰지 않음) null —
 * 「기본」 프로필을 새 id 로 만들지 않는다. 활성 id·귀속·그룹은 렌더러 훅과 같은 정규화(`normalizeUserProfiles`·`reconcileRepoGroups`)를 거친다 — 저장하지 않는다.
 */
export function readProfileModel(prefs: Partial<UiPrefs> | null): { profiles: UserProfileStore; groups: RepoGroupStore } | null {
  if (prefs === null || readUserProfiles(prefs.userProfiles).length === 0) return null
  // 목록이 비지 않았으니 `newId` 는 불리지 않는다 — 불리면 빈 id 로 드러나게 둔다.
  const profiles = normalizeUserProfiles({ prefs, newId: () => '' })
  const agents = { members: readRepoGroupAgents(prefs.repoGroupAgents), owners: readUserProfileAgents(prefs.userProfileAgents) }
  const groups = reconcileRepoGroups({ store: readRepoGroupStore(prefs), profiles, agents })
  return { profiles, groups }
}

/** 프로필 `profileId` 보기에 보이는 레포인가 — 기록 없는 레포는 저장의 활성 프로필 소속(H3 · `ownerOf`). */
export function visibleIn(input: { profiles: UserProfileStore; profileId: string }): (root: string) => boolean {
  return (root) => ownerOf({ store: input.profiles, root }) === input.profileId
}
