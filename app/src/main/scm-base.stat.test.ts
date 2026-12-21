// CORR-43 C3ⓘ·C4b(R3-A·R3-1) — 작업 트리 내용이 base 와 같은 파일은 어떤 경로로든(touch·되돌림·스테이지 뒤 되돌림) base 대비 목록에 행이 없다.
// 목록은 refresh 하는 원래 명령(base 빌드)과 같고 인덱스는 그대로다. 기대 목록 = 같은 장면에서 인덱스 **사본**(`GIT_INDEX_FILE`)으로 refresh 하는
// `git diff --raw -z -M <merge-base>`(base 빌드 계산, 실제 인덱스는 안 건드린다). 일반 저장소·linked worktree 둘 다.
// 진짜 변경(커밋분·미스테이지 수정·스테이지 수정·스테이지 수정 + touch·모드 바뀜·링크 대상 바뀜)은 그대로 남는다.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { parseBaseDiff, parseRawDiff, parseScmChanges, SCM_STATUS_LIMIT, type ScmChange } from '../shared/scm.js'
import { computeScmBase, gitRunner, refreshCandidates, sameAsWorktree, type GitRun } from './scm-base.js'
import { GIT_STATUS_ARGS } from './explorer-hub.js'
import { computeBaseLines } from './scm-lines.js'

const ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }
const git = (cwd: string, args: string[], env: NodeJS.ProcessEnv = ENV): string => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', env })
const lines = (count: number, prefix: string): string => Array.from({ length: count }, (_v, index) => `${prefix}${index}\n`).join('')
const later = (): Date => new Date(Date.now() + 120_000)
const touch = (file: string): void => fs.utimesSync(file, later(), later())

let tmp = ''
beforeAll(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'c43-stat-')))
})
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

const rowsOf = (changes: readonly ScmChange[]): string[] => changes.map((change) => `${change.status} ${change.orig === null ? '' : `${change.orig} → `}${change.rel}`).sort()

describe('C3ⓘ 작업 트리 내용이 base 와 같은 파일은 base 대비 목록에 없다 — 목록 = refresh 하는 base 빌드 계산 (R3-A·R3-1)', () => {
  for (const linked of [false, true]) {
    it(linked ? 'linked worktree' : '일반 저장소', async () => {
      const main = path.join(tmp, `main-${linked}`)
      fs.mkdirSync(main)
      git(main, ['init', '-q', '-b', 'main'])
      for (const name of ['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'rv', 'mm', 'tg']) fs.writeFileSync(path.join(main, `${name}.txt`), lines(6, name))
      fs.symlinkSync('tg.txt', path.join(main, 'ln'))
      fs.symlinkSync('tg.txt', path.join(main, 'ln2'))
      git(main, ['add', '-A'])
      git(main, ['commit', '-q', '-m', 'base'])
      let root = main
      if (linked) {
        root = path.join(tmp, `wt-${linked}`)
        git(main, ['worktree', 'add', '-q', '-b', 'feature', root])
      } else git(main, ['checkout', '-q', '-b', 'feature'])
      const file = (name: string): string => path.join(root, name)
      // feature 커밋 — f1·rv 수정.
      fs.writeFileSync(file('f1.txt'), `${lines(6, 'f1')}c\n`)
      fs.writeFileSync(file('rv.txt'), `${lines(6, 'rv')}c\n`)
      git(root, ['commit', '-q', '-am', 'feature'])
      // f2·f3: touch 만 · f4: 미스테이지 실제 수정 · f5: 스테이지 수정 · f6: 스테이지 수정 + touch · f7: 실행 비트 + touch.
      touch(file('f2.txt'))
      touch(file('f3.txt'))
      fs.writeFileSync(file('f4.txt'), `${lines(6, 'f4')}w\n`)
      fs.writeFileSync(file('f5.txt'), `${lines(6, 'f5')}s\n`)
      git(root, ['add', 'f5.txt'])
      fs.writeFileSync(file('f6.txt'), `${lines(6, 'f6')}s\n`)
      git(root, ['add', 'f6.txt'])
      touch(file('f6.txt'))
      fs.chmodSync(file('f7.txt'), 0o755)
      touch(file('f7.txt'))
      // rv: 커밋한 변경을 작업 트리에서 손으로 되돌림(인덱스 ≠ base, 작업 트리 = base — Claude r3 P1).
      fs.writeFileSync(file('rv.txt'), lines(6, 'rv'))
      // mm: 스테이지한 뒤 작업 트리만 되돌림(`MM` — Grok r3).
      fs.writeFileSync(file('mm.txt'), `${lines(6, 'mm')}s\n`)
      git(root, ['add', 'mm.txt'])
      fs.writeFileSync(file('mm.txt'), lines(6, 'mm'))
      // ln: 링크 touch 만(오탐 없음) · ln2: 링크 대상을 바꿨는데 새 대상 파일 내용이 base 쪽 링크 blob(대상 경로 문자열)과 같다 — 진짜 변경이 남아야 한다.
      fs.lutimesSync(file('ln'), later(), later())
      fs.writeFileSync(file('decoy'), 'tg.txt')
      fs.rmSync(file('ln2'))
      fs.symlinkSync('decoy', file('ln2'))
      fs.lutimesSync(file('ln2'), later(), later())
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
      expect(rowsOf(expected)).toEqual(['MODIFIED f1.txt', 'MODIFIED f4.txt', 'MODIFIED f5.txt', 'MODIFIED f6.txt', 'MODIFIED f7.txt', 'MODIFIED ln2'])
      expect(stamp()).toBe(before)

      const status = parseScmChanges(git(root, [...GIT_STATUS_ARGS]))
      // 되돌린 두 파일은 status 가 작업 트리 쪽 변경으로 본다(옛 status 가드가 놓친 장면).
      expect(status.filter((change) => change.group === 'workingTree' && ['rv.txt', 'mm.txt'].includes(change.rel)).map((change) => change.rel).sort()).toEqual(['mm.txt', 'rv.txt'])
      const result = await computeScmBase({ run: gitRunner(root), realRoot: root, status, limit: SCM_STATUS_LIMIT, parent: null, baseRef: 'main' })
      if (!result.ok) throw new Error(`base 실패 ${result.reason}`)
      expect(rowsOf(result.changes.filter((change) => change.status !== 'UNTRACKED'))).toEqual(rowsOf(expected))
      // 줄 수(base numstat)는 내용을 비교해 같은 파일을 내지 않는다(확인) — 실행 비트만인 f7 은 0/0 이라 칸 없음.
      const counted = await computeBaseLines({ run: gitRunner(root), realRoot: root, mergeBase: result.info.mergeBase, changes: result.changes, total: result.total, limit: SCM_STATUS_LIMIT, cache: new Map() })
      expect(counted.lines.ok ? counted.lines.entries.filter((entry) => !entry.untracked).map((entry) => entry.rel).sort() : counted.lines.reason).toEqual(['f1.txt', 'f4.txt', 'f5.txt', 'f6.txt', 'ln2'])
      // 인덱스는 그대로(C4b) — 거르기의 `hash-object`(쓰기 없음)도 쓰지 않는다. 객체도 새로 쓰지 않는다(`-w` 없음).
      expect(stamp()).toBe(before)
    })
  }
})

describe('R4-1 전체 해시 비교 — core.abbrev=4 에서 base 해시 앞 4자와 우연히 같은 진짜 수정이 목록에 남는다(리뷰 r4 E6)', () => {
  it('미스테이지 진짜 수정 f.txt — git 진실 M, 목록에도 M', async () => {
    const root = path.join(tmp, 'abbrev')
    fs.mkdirSync(root)
    git(root, ['init', '-q', '-b', 'main'])
    git(root, ['config', 'core.abbrev', '4'])
    const baseText = 'base\n'
    // 리뷰어가 찾은 내용 — blob 해시 앞 4자가 base 파일 blob 과 같다(아래에서 다시 확인).
    const changed = 'changed 72936\n'
    const blob = (text: string): string => createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${Buffer.byteLength(text)}\0`), Buffer.from(text)])).digest('hex')
    expect(blob(changed).slice(0, 4)).toBe(blob(baseText).slice(0, 4))
    expect(blob(changed)).not.toBe(blob(baseText))
    fs.writeFileSync(path.join(root, 'f.txt'), baseText)
    git(root, ['add', '-A'])
    git(root, ['commit', '-q', '-m', 'b'])
    git(root, ['checkout', '-q', '-b', 'feature'])
    fs.writeFileSync(path.join(root, 'f.txt'), changed)
    const mergeBase = git(root, ['merge-base', 'main', 'HEAD']).trim()
    expect(git(root, ['diff', '--name-status', mergeBase, '--']).trim()).toBe('M\tf.txt')
    const status = parseScmChanges(git(root, [...GIT_STATUS_ARGS]))
    const result = await computeScmBase({ run: gitRunner(root), realRoot: root, status, limit: SCM_STATUS_LIMIT, parent: null, baseRef: 'main' })
    if (!result.ok) throw new Error(result.reason)
    expect(rowsOf(result.changes)).toEqual(['MODIFIED f.txt'])
  })
})

describe('refreshCandidates · sameAsWorktree — 거르기 규칙', () => {
  const Z = '0'.repeat(40)
  const full = (prefix: string): string => prefix.padEnd(40, '0')
  const raw = (fields: string, ...paths: string[]): string => [`:${fields}`, ...paths].join('\0')
  it('후보 = M · 같은 모드 · 작업 트리 해시 0 · 하위 모듈(160000) 아님(링크는 후보 — 따로 해시)', () => {
    const stdout = [
      raw(`100644 100644 aaaaaaa ${Z} M`, 'stat.txt'),
      raw(`100644 100755 ccccccc ${Z} M`, 'mode.txt'),
      raw(`100644 100644 ddddddd eeeeeee M`, 'hashed.txt'),
      raw(`100644 100644 fffffff ${Z} R090`, 'old.txt', 'new.txt'),
      raw(`100644 000000 1111111 ${Z} D`, 'gone.txt'),
      raw(`120000 120000 2222222 ${Z} M`, 'link'),
      raw(`160000 160000 3333333 ${Z} M`, 'sub'),
      '',
    ].join('\0')
    expect(refreshCandidates(parseRawDiff(stdout)).map((record) => record.paths[0])).toEqual(['stat.txt', 'link'])
  })
  it('해시 앞부분이 같은 것만 · 경로를 나눠 부른다 · 출력 줄 수가 어긋나면 실패', async () => {
    const records = parseRawDiff(Array.from({ length: 450 }, (_v, index) => raw(`100644 100644 ${full(index % 2 === 0 ? 'abcdef0' : '1234567')} ${Z} M`, `f${index}`)).join('\0'))
    const calls: string[][] = []
    const run: GitRun = async (args) => {
      calls.push(args)
      const rels = args.slice(args.indexOf('--') + 1)
      return { ok: true, stdout: rels.map(() => `${full('abcdef0')}\n`).join('') }
    }
    const result = await sameAsWorktree({ run, realRoot: tmp, candidates: records })
    if (!result.ok) throw new Error(result.error)
    expect(result.same.size).toBe(225)
    expect(calls.map((args) => args.length - args.indexOf('--') - 1)).toEqual([200, 200, 50])
    expect(calls.every((args) => !args.includes('-w'))).toBe(true)
    const short: GitRun = async () => ({ ok: true, stdout: 'abc\n' })
    expect((await sameAsWorktree({ run: short, realRoot: tmp, candidates: records.slice(0, 2) })).ok).toBe(false)
    expect(await sameAsWorktree({ run: async () => ({ ok: false, code: 1, error: 'x' }), realRoot: tmp, candidates: [] })).toEqual({ ok: true, same: new Set() })
  })
})

describe('R3-4 거르기용 보조 git 이 실패하면 — 목록을 버리지 않고 거르지 않은 목록을 싣는다(로그 한 줄)', () => {
  it('hash-object 실패 → ok, 후보 줄도 그대로, filter_failed 로그', async () => {
    const oid = 'a'.repeat(40)
    const run: GitRun = async (args) => {
      if (args.includes('hash-object')) return { ok: false, code: 128, error: 'fatal: could not open' }
      if (args.includes('merge-base')) return { ok: true, stdout: `${oid}\n` }
      if (args.includes('diff')) return { ok: true, stdout: [`:100644 100644 ${'a'.repeat(40)} ${'0'.repeat(40)} M`, 'stat.txt', `:100644 100644 ${'b'.repeat(40)} ${'c'.repeat(40)} M`, 'real.txt', ''].join('\0') }
      if (args.includes('rev-parse')) return { ok: true, stdout: `${oid}\n` }
      return { ok: false, code: 1, error: 'no' }
    }
    const logs: { event: string; data: Record<string, unknown> }[] = []
    const result = await computeScmBase({ run, realRoot: tmp, status: [], limit: SCM_STATUS_LIMIT, parent: null, baseRef: 'main', log: (event, data) => void logs.push({ event, data }) })
    if (!result.ok) throw new Error(result.reason)
    expect(rowsOf(result.changes)).toEqual(['MODIFIED real.txt', 'MODIFIED stat.txt'])
    expect(logs).toEqual([{ event: 'explorer.scm_base.filter_failed', data: { error: 'fatal: could not open' } }])
  })
})
