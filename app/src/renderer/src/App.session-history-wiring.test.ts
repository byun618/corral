// CORR-41 C4ⓓ·r1 보강 B2 — App 배선(소스 대조): 세션 보기의 「worktree 로 이동」 콜백이 사이드바 카드·받은 함과 같은 길(`activateWorktreeCard`)로 간다.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const source = fs.readFileSync(path.join(import.meta.dirname, 'App.tsx'), 'utf8')

describe('App — 세션 보기 worktree 이동 배선', () => {
  it('① 세션 보기 슬롯이 onActivateWorktree 로 inboxActivate 를 넘긴다', () => {
    const slot = /sessions: <SessionHistoryView [^\n]*\/>/.exec(source)?.[0] ?? ''
    expect(slot).toContain('onActivateWorktree={inboxActivate}')
  })
  it('② inboxActivate 는 repoRoot·worktreePath 로 그 worktree 행을 찾아 activateWorktreeCard 를 그 repoRoot·worktree 로 부른다', () => {
    const body = /const inboxActivate = \(\{ repoRoot, worktreePath \}: \{ repoRoot: string; worktreePath: string \}\): void => \{\n([\s\S]*?)\n {2}\}\n/.exec(source)?.[1] ?? ''
    expect(body).toMatch(/const worktree = state\?\.repos\.find\(\(repo\) => repo\.root === repoRoot\)\?\.worktrees\.find\(\(row\) => row\.path === worktreePath\)/)
    expect(body).toMatch(/if \(worktree !== undefined\) activateWorktreeCard\(\{ actions: lifecycle\.actions, repoRoot, worktree, selectPane: revealPane, returnTo: returnToWorktree \}\)/)
  })
})
