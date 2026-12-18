// CORR-41 C1 — 세션 기록 행 동작의 순수 판정: worktree 로 이동 대상 · 메뉴 항목.
import { describe, expect, it } from 'vitest'
import { FOLDER_MISSING, FOLDER_UNKNOWN } from '../../../shared/session-history.js'
import type { MenuEntry } from './ContextMenu.js'
import { ACTIVE_TARGET_NOTE, NO_FIRST_PROMPT_NOTE, NO_TARGET_NOTE, NO_WORKSPACE_NOTE, RESUME_PENDING_NOTE, rowMenuEntries, worktreeTargetOf, type RowAction, type TargetRepo, type WorktreeTarget } from './session-row-actions.js'

const REPOS: TargetRepo[] = [
  { root: '/r/corral', worktrees: [{ path: '/r/corral' }, { path: '/r/corral/.claude/worktrees/A' }, { path: '/r/corral/.claude/worktrees/A/nested' }] },
  { root: '/r/other', worktrees: [{ path: '/r/other' }] },
]
const target = (cwdKey: string | null, extra: { activeWorktree?: string | null; realpaths?: Record<string, string>; repos?: TargetRepo[] } = {}) =>
  worktreeTargetOf({ row: { cwdKey }, repos: extra.repos ?? REPOS, realpaths: extra.realpaths ?? {}, activeWorktree: extra.activeWorktree ?? null })

describe('C1ⓐ worktree 로 이동 대상', () => {
  it('cwd 를 품는 가장 깊은 등록 worktree — 경로 경계로 본다', () => {
    expect(target('/r/corral/.claude/worktrees/A/app/src')).toEqual({ kind: 'ok', repoRoot: '/r/corral', path: '/r/corral/.claude/worktrees/A' })
    expect(target('/r/corral/.claude/worktrees/A/nested/x')).toEqual({ kind: 'ok', repoRoot: '/r/corral', path: '/r/corral/.claude/worktrees/A/nested' })
    expect(target('/r/corral/app')).toEqual({ kind: 'ok', repoRoot: '/r/corral', path: '/r/corral' })
    expect(target('/r/other')).toEqual({ kind: 'ok', repoRoot: '/r/other', path: '/r/other' })
    expect(target('/r/corral/.claude/worktrees/AB')).toEqual({ kind: 'none', reason: NO_TARGET_NOTE })
  })
  it('루트가 대상이 될 때 <root>/.claude/worktrees/ 아래(지운·미등록 worktree)는 루트로 보내지 않는다', () => {
    expect(target('/r/corral/.claude/worktrees/GONE/app')).toEqual({ kind: 'none', reason: NO_TARGET_NOTE })
    expect(target('/r/corral/.claude/worktrees')).toEqual({ kind: 'none', reason: NO_TARGET_NOTE })
    expect(target('/r/corral/.claude')).toEqual({ kind: 'ok', repoRoot: '/r/corral', path: '/r/corral' })
  })
  it('대상 없음(등록 밖·cwd 모름) → 비활성 + 사유 · 대상 = 활성 worktree → 비활성 + 사유', () => {
    expect(target('/elsewhere')).toEqual({ kind: 'none', reason: NO_TARGET_NOTE })
    expect(target(null)).toEqual({ kind: 'none', reason: FOLDER_UNKNOWN })
    expect(target('/r/corral/.claude/worktrees/A/x', { activeWorktree: '/r/corral/.claude/worktrees/A' })).toEqual({ kind: 'none', reason: ACTIVE_TARGET_NOTE })
    expect(target('/r/corral/.claude/worktrees/A/x', { activeWorktree: '/r/corral' })).toMatchObject({ kind: 'ok', path: '/r/corral/.claude/worktrees/A' })
  })
  it('realpath 눈 — 등록 경로가 심링크면 main 이 준 realpath 로 행 cwdKey(realpath)와 견주고, 대상은 등록 경로로 돌려준다', () => {
    const repos: TargetRepo[] = [{ root: '/link/repo', worktrees: [{ path: '/link/repo' }, { path: '/link/repo/.claude/worktrees/W' }] }]
    const realpaths = { '/link/repo': '/real/repo', '/link/repo/.claude/worktrees/W': '/real/repo/.claude/worktrees/W' }
    expect(target('/real/repo/.claude/worktrees/W/src', { repos, realpaths })).toEqual({ kind: 'ok', repoRoot: '/link/repo', path: '/link/repo/.claude/worktrees/W' })
    expect(target('/real/repo/.claude/worktrees/X', { repos, realpaths })).toEqual({ kind: 'none', reason: NO_TARGET_NOTE })
    expect(target('/link/repo/src', { repos, realpaths })).toEqual({ kind: 'none', reason: NO_TARGET_NOTE })
  })
})

type Shown = [string, string, string | null] | ['sep']
const shape = (entries: MenuEntry<RowAction>[]): Shown[] =>
  entries.map((entry) => (entry.kind === 'item' ? [entry.action, entry.label, entry.disabled === true ? (entry.title ?? '(사유 없음)') : null] : ['sep']))
type MenuRow = Parameters<typeof rowMenuEntries>[0]['row']
const ROW: MenuRow = { cwd: '/r/corral', cwdExists: true, empty: false }
const OK_TARGET: WorktreeTarget = { kind: 'ok', repoRoot: '/r/corral', path: '/r/corral' }

describe('C1ⓑ 메뉴 항목 — 순서·구분선·비활성 사유', () => {
  it('닫힌 세션 · 모두 쓸 수 있음', () => {
    expect(shape(rowMenuEntries({ row: ROW, open: false, workspaceId: 'w1', resuming: false, target: OK_TARGET }))).toEqual([
      ['resume', '재개', null],
      ['worktree', 'worktree 로 이동', null],
      ['sep'],
      ['copy-first', '첫 프롬프트 복사', null],
      ['copy-command', '재개 명령 복사', null],
      ['copy-id', '세션 ID 복사', null],
      ['copy-path', '기록 경로 복사', null],
      ['sep'],
      ['open-folder', '작업 폴더 Finder 에서 열기', null],
      ['reveal', '기록 Finder 에서 보기', null],
    ])
  })
  it('열린 세션이면 「재개」 대신 「탭으로 이동」', () => {
    const entries = shape(rowMenuEntries({ row: ROW, open: true, workspaceId: null, resuming: false, target: OK_TARGET }))
    expect(entries[0]).toEqual(['goto', '탭으로 이동', null])
    expect(entries.some((entry) => entry[0] === 'resume')).toBe(false)
  })
  it('활성 worktree 없음 → 재개 비활성(상세와 같은 글) · 진행 중 → 비활성', () => {
    expect(shape(rowMenuEntries({ row: ROW, open: false, workspaceId: null, resuming: false, target: OK_TARGET }))[0]).toEqual(['resume', '재개', NO_WORKSPACE_NOTE])
    expect(NO_WORKSPACE_NOTE).toBe('열린 worktree 가 없어 새 탭을 만들 수 없습니다')
    expect(shape(rowMenuEntries({ row: ROW, open: false, workspaceId: 'w1', resuming: true, target: OK_TARGET }))[0]).toEqual(['resume', '재개', RESUME_PENDING_NOTE])
  })
  it('cwd 없음·폴더 사라짐 → 작업 폴더 열기 비활성 · 빈 세션 → 첫 프롬프트 복사 비활성 · 대상 없음 → worktree 로 이동 비활성 — 사유는 title', () => {
    const pick = (row: MenuRow, action: RowAction, worktree: WorktreeTarget = OK_TARGET) =>
      shape(rowMenuEntries({ row, open: false, workspaceId: 'w1', resuming: false, target: worktree })).find((entry) => entry[0] === action)
    expect(pick({ ...ROW, cwd: null, cwdExists: false }, 'open-folder')).toEqual(['open-folder', '작업 폴더 Finder 에서 열기', FOLDER_UNKNOWN])
    expect(pick({ ...ROW, cwdExists: false }, 'open-folder')).toEqual(['open-folder', '작업 폴더 Finder 에서 열기', FOLDER_MISSING])
    expect(pick({ ...ROW, empty: true }, 'copy-first')).toEqual(['copy-first', '첫 프롬프트 복사', NO_FIRST_PROMPT_NOTE])
    expect(pick(ROW, 'worktree', { kind: 'none', reason: ACTIVE_TARGET_NOTE })).toEqual(['worktree', 'worktree 로 이동', ACTIVE_TARGET_NOTE])
  })
})
