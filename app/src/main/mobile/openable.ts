// 폰 목록의 「열 수 있는 워크트리」 칸 (CORR-74 K5) — 폰이 새 세션을 열 워크트리를 고르는 재료. 순수 함수만 둔다(electron·소켓 없음).
//
// · 범위 `OW(p)` = 데스크톱 사이드바가 필터를 끈 보기(`phoneView` — 대화방 목록과 같은 규칙)에서 레포마다 그 레포 아래 그리는 **워크트리 행 전부**와 그 순서
//   (세션 있음·없음, workspace 있음·없음 — H2). 행 순서 = 구획 항목을 `nestSectionItems` 로 묶은 단위마다 루트 → 하위(대화방 목록 `buildMobileList` 와 같은 걸음).
//   AI 세션이 없는 레포도 싣는다 — `list.repos` 에는 없는 레포다. 워크트리가 0 인 레포는 고를 것이 없어 싣지 않는다.
// · 프로필(H2): 프로필 칸을 쓰는 맥이면 프로필마다 데스크톱 그 프로필 보기의 레포 순서(`composeRepoView` 배치 — 그룹 멤버는 그룹 자리)를 같이 싣는다.
//   폰은 고른 프로필의 순서로 레포를 고를 뿐 소속 규칙을 갖지 않는다.
// · 보내지 않는 것: 경로·브랜치 원문 — id = `opaqueId(경로)`(대화방 목록의 작업·하위 묶음 id 와 같은 규칙), 이름 = 데스크톱 행 이름(`worktreeLabels` 머리 꼴)을
//   `maskPaths` 로 거른 글. 칸이 없을 때: 목록이 아직(`link` 가 live 아님)이거나 고를 워크트리가 0 이면 null — 칸을 싣지 않는다.
import { composeRepoView, readProfileModel, visibleIn } from '../../shared/profile-view.js'
import { buildSidebarSections, lineageGraph, nestSectionItems } from '../../shared/sidebar-sections.js'
import type { RepoRow, WorktreeRow } from '../../shared/types.js'
import { maskPaths, oneLine, opaqueId, phoneOrder, phoneView, TITLE_MAX, worktreeLabels, type ListInput } from './list.js'

export type MobileOpenableWorktree = { id: string; name: string }
export type MobileOpenableRepo = { id: string; name: string; worktrees: MobileOpenableWorktree[] }
/** `profiles` = 프로필마다 그 보기의 레포 id 순서(프로필 칸을 쓰는 맥만). 레포 id 는 `repos[].id`. */
export type MobileOpenable = { repos: MobileOpenableRepo[]; profiles?: { id: string; repos: string[] }[] }

/** 맥 안에서만 쓰는 정체 — 폰이 준 id 를 다시 찾은 결과(경로는 밖으로 나가지 않는다). */
export type OpenableTarget = { repoRoot: string; path: string; isLinked: boolean; workspaceId: string | null }

/** 레포 하나의 워크트리 행 — 데스크톱 구획 순서, 계보 단위마다 루트 → 하위. */
function worktreeRows(input: { items: Parameters<typeof nestSectionItems>[0]['items']; repos: readonly RepoRow[] }): WorktreeRow[] {
  return nestSectionItems({ items: input.items, collapsed: new Set(), graph: lineageGraph(input.repos) }).flatMap((unit) => [unit.root.item.worktree, ...unit.descendants.map((row) => row.item.worktree)])
}

/** 레포 → 워크트리 행(데스크톱 보기 순서). 프로필 거르기 없음. */
function openableRows(input: ListInput): { repo: RepoRow; worktrees: WorktreeRow[] }[] {
  const { state, prefs } = input
  const sections = buildSidebarSections({ repos: state.repos, view: phoneView(prefs), order: phoneOrder(prefs), now: input.now ?? Date.now() })
  return sections.flatMap((section) => (section.kind === 'repo' ? [{ repo: section.repo, worktrees: worktreeRows({ items: section.items, repos: state.repos }) }] : [])).filter((entry) => entry.worktrees.length > 0)
}

export function buildMobileOpenable(input: ListInput): MobileOpenable | null {
  const { state, prefs } = input
  if (state.link.phase !== 'live') return null
  const rows = openableRows(input)
  if (rows.length === 0) return null
  const repos = rows.map(({ repo, worktrees }) => ({
    id: opaqueId(repo.root),
    name: repo.name,
    worktrees: worktrees.map((worktree) => ({ id: opaqueId(worktree.path), name: oneLine(maskPaths({ text: worktreeLabels(worktree).label, worktree: null, home: state.home }), TITLE_MAX) })),
  }))
  const model = readProfileModel(prefs)
  if (model === null) return { repos }
  const listed = new Set(repos.map((repo) => repo.id))
  const now = input.now ?? Date.now()
  const profiles = model.profiles.profiles.map((profile) => {
    const composed = composeRepoView({ repos: state.repos, isVisible: visibleIn({ profiles: model.profiles, profileId: profile.id }), view: phoneView(prefs), order: phoneOrder(prefs), now, grouping: { store: model.groups, profileId: profile.id } })
    const roots = composed.arrange(composed.sections).flatMap((row) => (row.kind === 'section' ? (row.section.kind === 'repo' ? [row.section.repo.root] : []) : row.sections.map((section) => section.repo.root)))
    return { id: profile.id, repos: roots.map(opaqueId).filter((id) => listed.has(id)) }
  })
  return { repos, profiles }
}

/** 폰이 준 워크트리 id → 지금 칸에서 다시 찾은 정체. 칸에 없으면 null(목록이 아직이거나 지금 목록 밖). */
export function findOpenable(input: { list: ListInput; worktreeId: string }): OpenableTarget | null {
  if (input.list.state.link.phase !== 'live') return null
  for (const { repo, worktrees } of openableRows(input.list)) {
    const worktree = worktrees.find((row) => opaqueId(row.path) === input.worktreeId)
    if (worktree !== undefined) return { repoRoot: repo.root, path: worktree.path, isLinked: worktree.isLinked, workspaceId: worktree.workspace?.workspaceId ?? null }
  }
  return null
}
