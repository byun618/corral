// 세션 기록 행 동작 (CORR-41) — 행 hover 단추·우클릭/⋯ 메뉴가 무엇을 보여 주고 무엇을 막는지의 순수 판정.
//
// · worktree 로 이동 대상(C1ⓐ) — 등록 레포 worktree 중 행 cwd 를 품는 가장 깊은 것(realpath 눈 — `historyScopeContext` 와 같은 변환)
// · 메뉴 항목(C1ⓑ) — 00-analysis §6 결정 2 의 순서·구분선. 쓸 수 없는 항목은 비활성 + 사유(`title`)
import { CORRAL_WORKTREES_DIR, FOLDER_MISSING, FOLDER_UNKNOWN, isPathWithin, type SessionHistoryRow } from '../../../shared/session-history.js'
import type { MenuEntry } from './ContextMenu.js'

/** 활성 worktree 가 없어 재개할 탭 자리가 없다 — 상세 「재개」 의 사유와 같은 글. */
export const NO_WORKSPACE_NOTE = '열린 worktree 가 없어 새 탭을 만들 수 없습니다'
export const RESUME_PENDING_NOTE = '이 세션의 재개가 이미 진행 중입니다'
export const NO_FIRST_PROMPT_NOTE = '사람 프롬프트가 없는 세션입니다'
export const NO_TARGET_NOTE = '등록된 worktree 밖의 세션입니다'
export const ACTIVE_TARGET_NOTE = '지금 보고 있는 worktree 입니다'

/** 대상 판정이 읽는 레포 모양 — 경로만. */
export type TargetRepo = { root: string; worktrees: readonly { path: string }[] }

export type WorktreeTarget = { kind: 'ok'; repoRoot: string; path: string } | { kind: 'none'; reason: string }

/**
 * worktree 로 이동 대상(C1ⓐ). 등록 레포의 worktree(루트 체크아웃 포함) 중 행 `cwdKey` 를 품는 **가장 깊은** 경로.
 * 루트 체크아웃이 대상 후보면 `<root>/.claude/worktrees/` 아래 cwd 는 루트로 보내지 않는다(`scopeRows` R2-7 과 같은 규칙 — 지운 worktree 의 세션).
 * 대상이 지금 활성 worktree 면 갈 곳이 없다(비활성 + 사유).
 */
export function worktreeTargetOf({ row, repos, realpaths, activeWorktree }: { row: Pick<SessionHistoryRow, 'cwdKey'>; repos: readonly TargetRepo[]; realpaths: Readonly<Record<string, string>>; activeWorktree: string | null }): WorktreeTarget {
  const cwd = row.cwdKey
  if (cwd === null) return { kind: 'none', reason: FOLDER_UNKNOWN }
  const real = (dir: string): string => realpaths[dir] ?? dir
  let best: { repoRoot: string; path: string; depth: number } | null = null
  for (const repo of repos)
    for (const worktree of repo.worktrees) {
      const base = real(worktree.path)
      if (!isPathWithin({ child: cwd, parent: base })) continue
      if (worktree.path === repo.root && isPathWithin({ child: cwd, parent: `${base === '/' ? '' : base}/${CORRAL_WORKTREES_DIR}` })) continue
      if (best === null || base.length > best.depth) best = { repoRoot: repo.root, path: worktree.path, depth: base.length }
    }
  if (best === null) return { kind: 'none', reason: NO_TARGET_NOTE }
  if (best.path === activeWorktree) return { kind: 'none', reason: ACTIVE_TARGET_NOTE }
  return { kind: 'ok', repoRoot: best.repoRoot, path: best.path }
}

export type RowAction = 'resume' | 'goto' | 'worktree' | 'copy-first' | 'copy-command' | 'copy-id' | 'copy-path' | 'open-folder' | 'reveal'

/** 재개를 막는 사유 — 열린 세션은 재개 대신 「탭으로 이동」 이라 여기 오지 않는다. */
export function resumeBlockOf({ workspaceId, resuming }: { workspaceId: string | null; resuming: boolean }): string | null {
  if (workspaceId === null) return NO_WORKSPACE_NOTE
  return resuming ? RESUME_PENDING_NOTE : null
}

const item = (action: RowAction, label: string, reason: string | null = null): MenuEntry<RowAction> =>
  reason === null ? { kind: 'item', action, label } : { kind: 'item', action, label, disabled: true, title: reason }

/** 메뉴 항목(C1ⓑ) — 재개/탭으로 이동 · worktree 로 이동 · ─ · 복사 4종 · ─ · 작업 폴더 열기 · 기록 Finder. */
export function rowMenuEntries({ row, open, workspaceId, resuming, target }: { row: Pick<SessionHistoryRow, 'cwd' | 'cwdExists' | 'empty'>; open: boolean; workspaceId: string | null; resuming: boolean; target: WorktreeTarget }): MenuEntry<RowAction>[] {
  const folder = row.cwd === null ? FOLDER_UNKNOWN : row.cwdExists ? null : FOLDER_MISSING
  return [
    open ? item('goto', '탭으로 이동') : item('resume', '재개', resumeBlockOf({ workspaceId, resuming })),
    item('worktree', 'worktree 로 이동', target.kind === 'ok' ? null : target.reason),
    { kind: 'sep', key: 'copy' },
    item('copy-first', '첫 프롬프트 복사', row.empty ? NO_FIRST_PROMPT_NOTE : null),
    item('copy-command', '재개 명령 복사'),
    item('copy-id', '세션 ID 복사'),
    item('copy-path', '기록 경로 복사'),
    { kind: 'sep', key: 'finder' },
    item('open-folder', '작업 폴더 Finder 에서 열기', folder),
    item('reveal', '기록 Finder 에서 보기'),
  ]
}
