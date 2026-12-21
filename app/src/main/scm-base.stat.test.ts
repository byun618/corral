// CORR-43 C3ⓘ·C4b(R3-A) — stat 만 바뀐 파일(내용 같음)은 base 대비 목록에 행이 없다. 목록은 refresh 하는 원래 명령(base 빌드)과 같고 인덱스는 그대로다.
// 기대 목록 = 같은 장면에서 인덱스 **사본**(`GIT_INDEX_FILE`)으로 refresh 하는 `git diff --raw -z -M <merge-base>` 를 친 결과(base 빌드 계산, 실제 인덱스는 안 건드린다).
// 일반 저장소·linked worktree 둘 다. 진짜 변경(커밋분·미스테이지 수정·스테이지 수정·스테이지 수정 + touch·모드 바뀜)은 그대로 남는다.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { parseBaseDiff, parseScmChanges, SCM_STATUS_LIMIT, type ScmChange } from '../shared/scm.js'
import { computeScmBase, gitRunner, sameAsIndex, statOnlyCandidates } from './scm-base.js'
import { GIT_STATUS_ARGS } from './explorer-hub.js'
import { computeBaseLines } from './scm-lines.js'

const ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }
const git = (cwd: string, args: string[], env: NodeJS.ProcessEnv = ENV): string => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', env })
const lines = (count: number, prefix: string): string => Array.from({ length: count }, (_v, index) => `${prefix}${index}\n`).join('')
const touch = (file: string): void => {
  const future = new Date(Date.now() + 120_000)
  fs.utimesSync(file, future, future)
}

let tmp = ''
beforeAll(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'c43-stat-')))
})
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

const rowsOf = (changes: readonly ScmChange[]): string[] => changes.map((change) => `${change.status} ${change.orig === null ? '' : `${change.orig} → `}${change.rel}`).sort()

describe('C3ⓘ stat 만 바뀐 파일은 base 대비 목록에 없다 — 목록 = refresh 하는 base 빌드 계산 (R3-A)', () => {
  for (const linked of [false, true]) {
    it(linked ? 'linked worktree' : '일반 저장소', async () => {
      const main = path.join(tmp, `main-${linked}`)
      fs.mkdirSync(main)
      git(main, ['init', '-q', '-b', 'main'])
      for (const name of ['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7']) fs.writeFileSync(path.join(main, `${name}.txt`), lines(6, name))
      git(main, ['add', '-A'])
      git(main, ['commit', '-q', '-m', 'base'])
      let root = main
      if (linked) {
        root = path.join(tmp, `wt-${linked}`)
        git(main, ['worktree', 'add', '-q', '-b', 'feature', root])
      } else git(main, ['checkout', '-q', '-b', 'feature'])
      const file = (name: string): string => path.join(root, `${name}.txt`)
      // feature 커밋 — f1 수정.
      fs.writeFileSync(file('f1'), `${lines(6, 'f1')}c\n`)
      git(root, ['commit', '-q', '-am', 'feature'])
      // f2·f3: touch 만(내용 같음) · f4: 미스테이지 실제 수정 · f5: 스테이지 수정 · f6: 스테이지 수정 + touch · f7: 실행 비트만(모드 바뀜) + touch.
      touch(file('f2'))
      touch(file('f3'))
      fs.writeFileSync(file('f4'), `${lines(6, 'f4')}w\n`)
      fs.writeFileSync(file('f5'), `${lines(6, 'f5')}s\n`)
      git(root, ['add', 'f5.txt'])
      fs.writeFileSync(file('f6'), `${lines(6, 'f6')}s\n`)
      git(root, ['add', 'f6.txt'])
      touch(file('f6'))
      fs.chmodSync(file('f7'), 0o755)
      touch(file('f7'))
      const index = git(root, ['rev-parse', '--path-format=absolute', '--git-path', 'index']).trim()
      const stamp = (): string => {
        const stat = fs.statSync(index)
        return `${stat.ino}:${stat.mtimeMs}`
      }
      const before = stamp()
      const mergeBase = git(root, ['merge-base', 'main', 'HEAD']).trim()
      // 기대 — 인덱스 사본으로 refresh 하는 원래 명령(base 빌드 `030fa341` 의 argv).
      const copy = path.join(tmp, `index-copy-${linked}`)
      fs.copyFileSync(index, copy)
      const expected = parseBaseDiff(git(root, ['--no-optional-locks', '-c', 'core.quotePath=false', 'diff', '--raw', '-z', '-M', '--no-color', '--no-ext-diff', mergeBase, '--'], { ...ENV, GIT_INDEX_FILE: copy }))
      fs.rmSync(copy)
      expect(rowsOf(expected)).toEqual(['MODIFIED f1.txt', 'MODIFIED f4.txt', 'MODIFIED f5.txt', 'MODIFIED f6.txt', 'MODIFIED f7.txt'])
      expect(stamp()).toBe(before)

      const status = parseScmChanges(git(root, [...GIT_STATUS_ARGS]))
      const result = await computeScmBase({ run: gitRunner(root), status, limit: SCM_STATUS_LIMIT, parent: null, baseRef: 'main' })
      if (!result.ok) throw new Error(`base 실패 ${result.reason}`)
      expect(rowsOf(result.changes)).toEqual(rowsOf(expected))
      // 줄 수(base numstat)는 내용을 비교해 stat 만 바뀐 파일을 내지 않는다(확인) — 실행 비트만인 f7 은 0/0 이라 칸 없음.
      const counted = await computeBaseLines({ run: gitRunner(root), realRoot: root, mergeBase: result.info.mergeBase, changes: result.changes, total: result.total, limit: SCM_STATUS_LIMIT, cache: new Map() })
      expect(counted.lines.ok ? counted.lines.entries.map((entry) => entry.rel).sort() : counted.lines.reason).toEqual(['f1.txt', 'f4.txt', 'f5.txt', 'f6.txt'])
      // 인덱스는 그대로(C4b) — 거르기에 쓴 `ls-files` 도 쓰지 않는다.
      expect(stamp()).toBe(before)
    })
  }
})

describe('statOnlyCandidates · sameAsIndex — 거르기 규칙', () => {
  const raw = (fields: string, ...paths: string[]): string => [`:${fields}`, ...paths].join('\0')
  const Z = '0000000'
  it('작업 트리 해시 0 · 같은 모드 · M · status 의 작업 트리 쪽 변경이 아닌 경로만 후보', () => {
    const stdout = [
      raw(`100644 100644 aaaaaaa ${Z} M`, 'stat.txt'),
      raw(`100644 100644 bbbbbbb ${Z} M`, 'dirty.txt'),
      raw(`100644 100755 ccccccc ${Z} M`, 'mode.txt'),
      raw(`100644 100644 ddddddd eeeeeee M`, 'hashed.txt'),
      raw(`100644 100644 fffffff ${Z} R090`, 'old.txt', 'new.txt'),
      raw(`100644 000000 1111111 ${Z} D`, 'gone.txt'),
      raw(`100644 100644 2222222 ${Z} M`, 'staged.txt'),
      '',
    ].join('\0')
    const status: ScmChange[] = [
      { group: 'workingTree', status: 'MODIFIED', rel: 'dirty.txt', orig: null },
      { group: 'index', status: 'INDEX_MODIFIED', rel: 'staged.txt', orig: null },
    ]
    expect([...statOnlyCandidates({ stdout, status })]).toEqual([
      ['stat.txt', 'aaaaaaa'],
      ['staged.txt', '2222222'],
    ])
  })
  it('인덱스(stage 0) 해시가 base 쪽 해시로 시작할 때만 뺀다', () => {
    const candidates = new Map([
      ['stat.txt', 'aaaaaaa'],
      ['staged.txt', '2222222'],
    ])
    const indexList = [`100644 ${'a'.repeat(40)} 0\tstat.txt`, `100644 ${'3'.repeat(40)} 0\tstaged.txt`, `100644 ${'a'.repeat(40)} 1\tother.txt`, ''].join('\0')
    expect([...sameAsIndex({ candidates, indexList })]).toEqual(['stat.txt'])
  })
})
