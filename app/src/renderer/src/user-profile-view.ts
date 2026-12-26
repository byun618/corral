// 프로필 보기의 화면 쪽 조회 (CORR-57) — 전체 트리에서 workspace·pane 이 어느 레포 것인지 찾는다. 순수 함수.
// 프로필 판정(`shared/user-profiles.ts`)은 레포 root 만 안다 — 카드·pane 을 레포로 잇는 것이 여기다.
import type { AppState, RepoRow } from '../../shared/types.js'

export function repoOfWorkspace(input: { repos: readonly RepoRow[]; workspaceId: string }): string | null {
  for (const repo of input.repos) if (repo.worktrees.some((worktree) => worktree.workspace?.workspaceId === input.workspaceId)) return repo.root
  return null
}

export function repoOfPane(input: { repos: readonly RepoRow[]; paneId: string }): string | null {
  for (const repo of input.repos)
    if (repo.worktrees.some((worktree) => worktree.workspace?.tabs.some((tab) => tab.panes.some((pane) => pane.paneId === input.paneId)) ?? false)) return repo.root
  return null
}

/** 기억 카드를 되살릴 수 있나 — 아직 열려 있고 그 프로필의 레포에 있다(닫힌 기억은 안 쓴다 — C6 s8). 되살릴 worktree 와 레포를 돌려준다. */
export function rememberedCard(input: { repos: readonly RepoRow[]; workspaceId: string | undefined; ownedBy: (root: string) => boolean }) {
  if (input.workspaceId === undefined) return null
  for (const repo of input.repos) {
    if (!input.ownedBy(repo.root)) continue
    const worktree = repo.worktrees.find((row) => row.workspace?.workspaceId === input.workspaceId)
    if (worktree !== undefined) return { repoRoot: repo.root, worktree }
  }
  return null
}

/** 귀속 정리에 쓸 등록 root — 레지스트리 읽기가 성공했을 때만(실패면 `roots` 가 빈 목록이라 null — 귀속을 지우지 않는다, R1-claude-2). */
export function registeredRootsOf(state: AppState | null): readonly string[] | null {
  if (state === null || state.registry.lastError !== null) return null
  return state.registry.roots
}
