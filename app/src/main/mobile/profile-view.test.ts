// CORR-72 C2② — 데스크톱 불변. base `Sidebar.tsx:292-299` 의 조합식을 이 시험 안에 그대로 옮긴 기준식과 새 조합 함수(`composeRepoView`)가
// 장면 S1~S8 입력에서 같은 레포·구획·줄을 낸다(지연 `useSettledSections` 은 그 사이에 끼는 시간 단계라 둘 다 같은 구획을 그대로 넘긴다).
// + 폰 경로 읽기(`readProfileModel`·`visibleIn`) — H3·H4.
import { describe, expect, it } from 'vitest'
import { FIXTURE_NOW, PROFILE_REPOS, profilesPrefs, profilesState, rootOf } from './profiles-fixture.js'
import { composeRepoView, readProfileModel, visibleIn } from '../../shared/profile-view.js'
import { readKeyList, type ManualOrder } from '../../shared/manual-order.js'
import { arrangeRepoGroups, readRepoGroupStore, reconcileRepoGroups, NO_REPO_GROUP_AGENTS, type RepoGroupAgents, type RepoGroupStore } from '../../shared/repo-groups.js'
import { buildSidebarSections } from '../../shared/sidebar-sections.js'
import { DEFAULT_SIDEBAR_VIEW, type SidebarView } from '../../shared/sidebar-view.js'
import type { RepoRow, UiPrefs } from '../../shared/types.js'
import { isRepoVisible, normalizeUserProfiles, type UserProfileStore } from '../../shared/user-profiles.js'

/** 데스크톱 수동 순서 — 레포 순서만 쓴다(이 fixture 는 워크트리 하나씩). */
function readManualOrder(prefs: Partial<UiPrefs>): ManualOrder {
  return { repos: readKeyList(prefs.manualRepoOrder), worktrees: {}, all: [] }
}

type Agents = { members: RepoGroupAgents; shown: readonly string[] }

/** base `Sidebar.tsx:292-299` 그대로(지연 단계만 뺀 — 지연은 둘 다 같은 구획을 받는다). */
function baseCompose(input: {
  repos: readonly RepoRow[]
  userProfile: { isVisible: (root: string) => boolean } | undefined
  view: SidebarView
  manualOrder: ManualOrder
  now: number
  pinned: ReadonlySet<string> | undefined
  repoGrouping: { store: RepoGroupStore; profileId: string } | undefined
  agents: Agents | undefined
}) {
  const { userProfile, view, manualOrder, now, repoGrouping, agents } = input
  const state = { repos: input.repos }
  const cards = { pinned: input.pinned }
  const shownRepos = userProfile === undefined ? state.repos : state.repos.filter((repo) => userProfile.isVisible(repo.root))
  const sections = buildSidebarSections({ repos: shownRepos, view, order: manualOrder, now, pinned: cards.pinned })
  const rows =
    repoGrouping === undefined
      ? sections.map((section) => ({ kind: 'section' as const, section }))
      : arrangeRepoGroups({ sections, store: repoGrouping.store, profileId: repoGrouping.profileId, agents: agents === undefined || view.groupBy !== 'repo' ? undefined : { members: agents.members, shown: agents.shown } })
  return { shownRepos: [...shownRepos], sections, rows }
}

function desktopProfiles(prefs: Partial<UiPrefs> | null): UserProfileStore {
  let next = 0
  return normalizeUserProfiles({ prefs, newId: () => `new-${(next += 1)}` })
}

type Scene = { name: string; prefs: Partial<UiPrefs> | null; view?: Partial<SidebarView>; pinned?: string[]; grouping: boolean; profile: boolean; agents?: Agents }

const repos = profilesState().repos
const home = profilesPrefs({ active: 'home' })
const work = profilesPrefs({ active: 'work' })
const SCENES: Scene[] = [
  { name: 'S1 프로필 칸 없음 — 거르기·그룹 없음', prefs: { manualRepoOrder: home.manualRepoOrder }, grouping: false, profile: false },
  { name: 'S1 프로필 칸 없음 — 렌더러가 「기본」 을 세운 보기', prefs: { manualRepoOrder: home.manualRepoOrder }, grouping: true, profile: true },
  { name: 'S2 ui-prefs 읽기 실패(null)', prefs: null, grouping: true, profile: true },
  { name: 'S3 개인 활성', prefs: home, grouping: true, profile: true },
  { name: 'S3 회사 활성', prefs: work, grouping: true, profile: true },
  { name: 'S4 기록 없는·지운 프로필 기록 레포(회사 활성)', prefs: { ...work, userProfileRepos: { ...work.userProfileRepos, [rootOf('b3')]: 'gone' } }, grouping: true, profile: true },
  { name: 'S5·S6 그룹 첫 멤버·전 멤버 세션 없음', prefs: home, grouping: true, profile: true },
  { name: 'S8 groupBy none', prefs: work, view: { groupBy: 'none' }, grouping: true, profile: true },
  { name: 'S8 데스크톱 레포 필터', prefs: work, view: { repoFilter: [rootOf('b1')] }, grouping: true, profile: true },
  { name: 'S8 고정 켬', prefs: home, pinned: [rootOf('a2')], grouping: true, profile: true },
  { name: 'S8 정렬 최근', prefs: home, view: { projectOrderBy: 'recent' }, grouping: true, profile: true },
  { name: '에이전트 싣기(그룹 줄)', prefs: { ...work, repoGroupAgents: { ag1: 'gb' }, userProfileAgents: { ag1: 'work' } }, grouping: true, profile: true, agents: { members: { ag1: 'gb' }, shown: ['ag1'] } },
  { name: '에이전트 싣기 — groupBy none 이면 안 싣는다', prefs: { ...work, repoGroupAgents: { ag1: 'gb' }, userProfileAgents: { ag1: 'work' } }, view: { groupBy: 'none' }, grouping: true, profile: true, agents: { members: { ag1: 'gb' }, shown: ['ag1'] } },
]

describe('C2② 데스크톱 조합 — base 기준식 = composeRepoView', () => {
  for (const scene of SCENES) {
    it(scene.name, () => {
      const profiles = desktopProfiles(scene.prefs)
      const agentsInput = scene.agents === undefined ? NO_REPO_GROUP_AGENTS : { members: scene.agents.members, owners: { ag1: 'work' } }
      const store = reconcileRepoGroups({ store: readRepoGroupStore(scene.prefs), profiles, agents: agentsInput })
      const view: SidebarView = { ...DEFAULT_SIDEBAR_VIEW, ...scene.view }
      const manualOrder = readManualOrder(scene.prefs ?? {})
      const pinned = scene.pinned === undefined ? undefined : new Set(scene.pinned)
      const userProfile = scene.profile ? { isVisible: (root: string) => isRepoVisible({ store: profiles, root }) } : undefined
      const repoGrouping = scene.grouping ? { store, profileId: profiles.activeId } : undefined
      const expected = baseCompose({ repos, userProfile, view, manualOrder, now: FIXTURE_NOW, pinned, repoGrouping, agents: scene.agents })
      const got = composeRepoView({
        repos,
        isVisible: userProfile?.isVisible,
        view,
        order: manualOrder,
        now: FIXTURE_NOW,
        pinned,
        grouping: repoGrouping === undefined ? undefined : { ...repoGrouping, agents: scene.agents === undefined || view.groupBy !== 'repo' ? undefined : scene.agents },
      })
      expect(got.shownRepos).toEqual(expected.shownRepos)
      expect(got.sections).toEqual(expected.sections)
      expect(got.arrange(got.sections)).toEqual(expected.rows)
      // 지연 뒤 구획(다른 배열)을 넣어도 기준식과 같은 배치 — 데스크톱은 지연된 구획을 넣는다.
      const settled = [...got.sections].reverse()
      const base = repoGrouping === undefined ? settled.map((section) => ({ kind: 'section' as const, section })) : arrangeRepoGroups({ sections: settled, store, profileId: profiles.activeId, agents: scene.agents === undefined || view.groupBy !== 'repo' ? undefined : scene.agents })
      expect(got.arrange(settled)).toEqual(base)
    })
  }

  it('양성 대조 — 장면이 실제로 서로 다른 줄을 낸다(같음 판정이 무딘 비교가 아니다)', () => {
    const out = (prefs: Partial<UiPrefs>) => {
      const profiles = desktopProfiles(prefs)
      const store = reconcileRepoGroups({ store: readRepoGroupStore(prefs), profiles, agents: NO_REPO_GROUP_AGENTS })
      const got = composeRepoView({ repos, isVisible: (root) => isRepoVisible({ store: profiles, root }), view: DEFAULT_SIDEBAR_VIEW, order: readManualOrder(prefs), now: FIXTURE_NOW, grouping: { store, profileId: profiles.activeId } })
      return got.arrange(got.sections)
    }
    expect(out(home)).not.toEqual(out(work))
    expect(out(home).some((row) => row.kind === 'repo-group')).toBe(true)
  })
})

describe('폰 경로 읽기 — readProfileModel · visibleIn', () => {
  it('H4 — 프로필 칸이 없거나 비었거나 prefs 가 null 이면 null(「기본」 을 새 id 로 만들지 않는다)', () => {
    expect(readProfileModel(null)).toBeNull()
    expect(readProfileModel({ manualRepoOrder: [] })).toBeNull()
    expect(readProfileModel({ userProfiles: [] })).toBeNull()
    expect(readProfileModel({ userProfiles: [{ id: '', name: 'x' }] })).toBeNull()
  })

  it('같은 prefs 를 두 번 읽어도 같은 값(id 를 만들지 않는다)', () => {
    const prefs = { ...home }
    expect(readProfileModel(prefs)).toEqual(readProfileModel(prefs))
  })

  it('H3 — 기록 없는 레포·지운 프로필 기록은 맥 활성 프로필 소속, 다른 프로필엔 없다 · 그룹 멤버 아님', () => {
    for (const active of ['home', 'work'] as const) {
      const model = readProfileModel(profilesPrefs({ active }))
      if (model === null) throw new Error('model')
      const other = active === 'home' ? 'work' : 'home'
      for (const key of ['u1', 'd1']) {
        expect(visibleIn({ profiles: model.profiles, profileId: active })(rootOf(key))).toBe(true)
        expect(visibleIn({ profiles: model.profiles, profileId: other })(rootOf(key))).toBe(false)
        expect(model.groups.members[rootOf(key)]).toBeUndefined()
      }
    }
  })

  it('프로필마다 보이는 레포는 서로소이고 합이 전체', () => {
    const model = readProfileModel(home)
    if (model === null) throw new Error('model')
    const seen = PROFILE_REPOS.map((key) => model.profiles.profiles.filter((profile) => visibleIn({ profiles: model.profiles, profileId: profile.id })(rootOf(key))).length)
    expect(seen.every((count) => count === 1)).toBe(true)
  })
})
