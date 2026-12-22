// CORR-43 C4b·C10ⓓ(빠른 확인 쪽, r2 R2-4) — 허브 전체 경로: 실제 `ExplorerHub` + 실제 git 으로 status·작업 트리 줄 수·base 목록·base 줄 수 회차를
// 여러 번 돌려도 인덱스(`git rev-parse --path-format=absolute --git-path index`)의 inode·mtime 이 그대로다. stat 만 바뀐 파일(`touch`) + 실제 수정 파일,
// 일반 저장소와 linked worktree 둘 다. 양성 대조 — 같은 장면에서 설정 없는 `git --no-optional-locks diff --numstat` 1회는 인덱스를 다시 쓴다.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ExplorerHub, type WatcherChild } from './explorer-hub.js'
import type { ExplorerPush } from '../shared/explorer.js'
import { parseBaseDiff } from '../shared/scm.js'

const ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', env: ENV })
const lines = (count: number): string => Array.from({ length: count }, (_v, index) => `l${index}\n`).join('')
const fakeChild = (): WatcherChild => ({ pid: 1, postMessage: () => {}, on: () => {}, kill: () => true })

let tmp = ''
beforeAll(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'c43-index-')))
})
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

describe('C4b 허브 전체 경로 — 회차를 여러 번 돌려도 인덱스를 다시 쓰지 않는다 (실제 git)', () => {
  for (const linked of [false, true]) {
    it(`${linked ? 'linked worktree' : '일반 저장소'} — 작업 트리·base 대비 회차 뒤 인덱스 inode·mtime 그대로, 양성 대조는 바뀐다`, async () => {
      const main = path.join(tmp, `main-${linked}`)
      fs.mkdirSync(main)
      git(main, 'init', '-q', '-b', 'main')
      fs.writeFileSync(path.join(main, 'touched.txt'), lines(5))
      fs.writeFileSync(path.join(main, 'edited.txt'), lines(5))
      git(main, 'add', '-A')
      git(main, 'commit', '-q', '-m', 'seed')
      let root = main
      if (linked) {
        root = path.join(tmp, `wt-${linked}`)
        git(main, 'worktree', 'add', '-q', '-b', 'feature', root)
      } else git(main, 'checkout', '-q', '-b', 'feature')
      fs.writeFileSync(path.join(root, 'edited.txt'), `${lines(5)}e\n`)
      fs.writeFileSync(path.join(root, 'n.txt'), 'n\n')
      const future = new Date(Date.now() + 60_000)
      fs.utimesSync(path.join(root, 'touched.txt'), future, future)
      const index = git(root, 'rev-parse', '--path-format=absolute', '--git-path', 'index').trim()
      if (linked) expect(index).not.toBe(path.join(root, '.git', 'index'))
      const stamp = (): string => {
        const stat = fs.statSync(index)
        return `${stat.ino}:${stat.mtimeMs}`
      }
      const before = stamp()
      const pushed: ExplorerPush[] = []
      const hub = new ExplorerHub({ fork: fakeChild, push: (event) => void pushed.push(event), roots: () => [root], log: () => {}, baseInputs: () => ({ parent: null, baseRef: 'main' }) })
      const count = (source: 'working' | 'base'): number => pushed.filter((event) => event.kind === 'scmLines' && event.source === source).length
      const until = async (done: () => boolean): Promise<void> => {
        for (let waited = 0; waited < 8_000 && !done(); waited += 20) await new Promise((resolve) => setTimeout(resolve, 20))
        expect(done()).toBe(true)
      }
      try {
        await hub.subscribe(root)
        await until(() => count('working') >= 1)
        hub.setBaseMode({ root, on: true })
        await until(() => count('base') >= 1)
        for (let round = 0; round < 2; round += 1) {
          const [working, base] = [count('working'), count('base')]
          hub.refreshGit(root)
          await until(() => count('working') > working && count('base') > base)
        }
        // 회차 안 계산이 실제로 돌았다(빈 대조 방지) — 작업 트리 줄 수에 수정·추적 안 함 행이 있다.
        const last = pushed.filter((event) => event.kind === 'scmLines' && event.source === 'working').at(-1)
        expect(last?.kind === 'scmLines' && last.lines.ok ? last.lines.entries.map((entry) => entry.rel).sort() : null).toEqual(['edited.txt', 'n.txt'])
        expect(stamp()).toBe(before)
        // 같은 장면의 base 대비 목록 = base 빌드 계산(인덱스 사본으로 refresh 하는 원래 `--raw`) — stat 만 바뀐 touched.txt 는 없다(R3-A, C3ⓘ).
        const base = pushed.filter((event) => event.kind === 'scmBase').at(-1)
        if (base?.kind !== 'scmBase' || !base.base.ok) throw new Error('base 목록 없음')
        const copy = path.join(tmp, `index-copy-${linked}`)
        fs.copyFileSync(index, copy)
        const expected = parseBaseDiff(execFileSync('git', ['-C', root, '--no-optional-locks', '-c', 'core.quotePath=false', 'diff', '--raw', '-z', '-M', '--no-color', '--no-ext-diff', base.base.info.mergeBase, '--'], { encoding: 'utf8', env: { ...ENV, GIT_INDEX_FILE: copy } }))
        fs.rmSync(copy)
        const rows = (changes: readonly { status: string; rel: string }[]): string[] => changes.map((change) => `${change.status} ${change.rel}`).sort()
        expect(rows(expected)).toEqual(['MODIFIED edited.txt'])
        expect(rows(base.base.changes.filter((change) => change.status !== 'UNTRACKED'))).toEqual(rows(expected))
        expect(stamp()).toBe(before)
      } finally {
        hub.dispose()
      }
      execFileSync('git', ['-C', root, '--no-optional-locks', 'diff', '--numstat'], { env: ENV })
      expect(stamp()).not.toBe(before)
    }, 30_000)
  }
})
