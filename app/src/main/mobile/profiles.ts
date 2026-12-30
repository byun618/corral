// 폰 목록의 프로필 칸 (CORR-72) — 프로필마다 데스크톱 그 프로필 보기의 레포·그룹 배치. 순수 함수만 둔다(electron·소켓 없음).
//
// 판정은 데스크톱과 같은 조합 함수(`shared/profile-view.ts` `composeRepoView`)가 한다 — 프로필 거르기 → 구획 빌드(`phoneView`·`phoneOrder`) →
// 그룹 배치. 그 **뒤에** 폰 목록(`repos`)에 없는 레포를 빼고(열린 AI 세션 없는 레포 — M3-b) 레포가 0 이 된 그룹을 뺀다 — 먼저 빼고 배치하면
// 그룹 자리가 데스크톱과 달라진다(00-analysis A4). 폰은 고르기·접기·표시만 한다(H9 — 소속·배치 규칙을 갖지 않는다).
//
// 보내지 않는 것: 경로(레포는 `repos[].id` 경로 해시로만) · 맥 접힘(`collapsedRepoGroups` — H6) · 에이전트(H10 — 자식 B 몫).
// ui-prefs 에 쓰지 않는다(G2) — 읽은 값만 정규화한다. 프로필 칸이 없으면 null(칸을 싣지 않는다 — H4).
import { composeRepoView, readProfileModel, visibleIn } from '../../shared/profile-view.js'
import { opaqueId, phoneOrder, phoneView, type ListInput } from './list.js'

/** 프로필 보기 한 줄 — 그룹 밖 레포 또는 그룹(머리 + 멤버 레포, 데스크톱 순서). */
export type MobileProfileRow = { kind: 'repo'; repo: string } | { kind: 'group'; id: string; name: string; repos: string[] }
export type MobileProfile = { id: string; name: string; rows: MobileProfileRow[] }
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
  const profiles = model.profiles.profiles.map((profile): MobileProfile => {
    const composed = composeRepoView({ repos: state.repos, isVisible: visibleIn({ profiles: model.profiles, profileId: profile.id }), view, order, now, grouping: { store: model.groups, profileId: profile.id } })
    const rows = composed.arrange(composed.sections).flatMap((row): MobileProfileRow[] => {
      switch (row.kind) {
        case 'section': {
          const id = row.section.kind === 'repo' ? listedRoot(row.section.repo.root) : null
          return id === null ? [] : [{ kind: 'repo', repo: id }]
        }
        case 'repo-group': {
          const repos = row.sections.flatMap((section) => listedRoot(section.repo.root) ?? [])
          return repos.length === 0 ? [] : [{ kind: 'group', id: row.group.id, name: row.group.name, repos }]
        }
      }
    })
    return { id: profile.id, name: profile.name, rows }
  })
  return { activeId: model.profiles.activeId, profiles }
}
