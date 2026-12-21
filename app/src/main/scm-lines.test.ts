// CORR-43 C2·C3·C4·C4b — 줄 수 계산(실제 git 픽스처 + argv 를 세는 가짜 git).
// C2 양성: 행마다 N·M 이 사람이 친 git(오라클)과 같다. C3 음성: 바이너리·0/0·충돌·하위 모듈·큰/바이너리 추적 안 함·실패·잘린 회차는 칸이 없다.
// C4: 그룹에 행이 없으면 그 git 을 부르지 않는다. C4b: 회차 안 git diff 전부가 .git/index 를 다시 쓰지 않는다(양성 대조 — 설정 없는 diff 는 쓴다).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { parseScmChanges, SCM_STATUS_LIMIT, type ScmChange, type ScmLineEntry, type ScmLinesPush } from '../shared/scm.js'
import { computeScmBase, gitRunner, scmBaseDiffArgs, type GitRun } from './scm-base.js'
import { computeBaseLines, computeWorkingLines, countUntrackedAll, parseNumstat, scmBaseNumstatArgs, scmIndexNumstatArgs, scmWorkingNumstatArgs, UNTRACKED_MAX_BYTES, type UntrackedCache } from './scm-lines.js'
import { GIT_STATUS_ARGS } from './explorer-hub.js'

const ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'protocol.file.allow=always', ...args], { encoding: 'utf8', env: ENV })
const write = (root: string, rel: string, text: string | Buffer): void => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  fs.writeFileSync(path.join(root, rel), text)
}
const lines = (count: number, prefix = 'l'): string => Array.from({ length: count }, (_v, index) => `${prefix}${index}\n`).join('')

let tmp = ''
beforeAll(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'c43-lines-')))
})
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

const newRepo = (name: string): string => {
  const root = path.join(tmp, name)
  fs.mkdirSync(root)
  git(root, 'init', '-q', '-b', 'main')
  return root
}
const statusOf = (root: string): ScmChange[] => parseScmChanges(git(root, ...GIT_STATUS_ARGS))
const counting = (root: string): { run: GitRun; calls: string[][] } => {
  const calls: string[][] = []
  const real = gitRunner(root)
  return {
    calls,
    run: (args) => {
      calls.push(args)
      return real(args)
    },
  }
}
const okEntries = (push: ScmLinesPush): ScmLineEntry[] => {
  if (!push.ok) throw new Error(`줄 수 실패: ${push.reason} ${push.error ?? ''}`)
  return push.entries
}
const find = (entries: ScmLineEntry[], input: { group: ScmLineEntry['group']; rel: string; untracked?: boolean }): ScmLineEntry | undefined =>
  entries.find((entry) => entry.group === input.group && entry.rel === input.rel && entry.untracked === (input.untracked ?? false))

/** 오라클 — 사람이 친 git 한 줄(01-criteria 「기준값」). 이름 바뀜은 원래·새 경로를 같이 준다(새 경로만 주면 git 이 이름 바뀜 짝을 못 본다 — worklog). */
function oracle(input: { root: string; side: 'cached' | 'working' | { base: string }; rel: string; orig?: string | null }): { added: number; deleted: number } | 'binary' | null {
  const head = input.side === 'cached' ? ['diff', '--cached', '--numstat'] : input.side === 'working' ? ['diff', '--numstat'] : ['diff', '--numstat', '-M', input.side.base]
  const out = git(input.root, '-c', 'core.quotePath=false', ...head, '--', ...(input.orig ? [input.orig] : []), input.rel).trim()
  if (out === '') return null
  const [added, deleted] = out.split('\n')[0]?.split('\t') ?? []
  if (added === '-') return 'binary'
  return { added: Number(added), deleted: Number(deleted) }
}
/** 추적 안 함 오라클 — 파일 개행 수(마지막 줄 개행 없으면 +1). */
const untrackedOracle = (root: string, rel: string): number => {
  const text = fs.readFileSync(path.join(root, rel), 'utf8')
  return text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
}

describe('parseNumstat', () => {
  it('보통·이름 바뀜(빈 경로 칸 뒤 원래·새)·바이너리(-)·같은 경로 두 줄(충돌)', () => {
    const out = parseNumstat(['3\t1\ta.txt', '2\t0\t', 'old.txt', 'new.txt', '-\t-\tbin.png', '0\t0\tc.txt', '4\t0\tc.txt', '1\t1\tsp ace/한글.txt', ''].join('\0'))
    expect([...out]).toEqual([
      ['a.txt', { added: 3, deleted: 1 }],
      ['new.txt', { added: 2, deleted: 0 }],
      ['bin.png', null],
      ['c.txt', null],
      ['sp ace/한글.txt', { added: 1, deleted: 1 }],
    ])
  })
})

describe('C2 숫자 = 기준값 (양성) · C3 숨김 (음성) — 작업 트리 보기', () => {
  let root = ''
  let changes: ScmChange[] = []
  let result: ScmLinesPush
  let calls: string[][] = []
  beforeAll(async () => {
    root = newRepo('working')
    write(root, 'mod.txt', lines(10))
    write(root, 'staged.txt', lines(8))
    write(root, 'both.txt', lines(6))
    write(root, 'old-name.txt', lines(12))
    write(root, 'gone.txt', lines(5))
    write(root, 'exec.sh', 'echo hi\n')
    write(root, 'bin.dat', Buffer.from([0, 1, 2, 3, 0, 5]))
    write(root, 'sp ace/한글 파일.txt', lines(4))
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'seed')
    // ⓐ 변경 그룹 수정
    write(root, 'mod.txt', lines(10).replace('l3\n', 'L3\nextra\n'))
    // ⓑ 스테이지 그룹 수정
    write(root, 'staged.txt', `${lines(8)}more\nmore2\n`)
    git(root, 'add', 'staged.txt')
    // ⓒ 같은 파일이 두 그룹에 — 스테이지 쪽 +1, 작업 트리 쪽 -2 +1
    write(root, 'both.txt', `${lines(6)}s1\n`)
    git(root, 'add', 'both.txt')
    write(root, 'both.txt', `${lines(6).replace('l0\nl1\n', '')}s1\nw1\n`)
    // ⓓ 스테이지된 이름 바뀜 + 내용 수정
    git(root, 'mv', 'old-name.txt', 'new-name.txt')
    write(root, 'new-name.txt', lines(12).replace('l5\n', 'L5\n'))
    git(root, 'add', 'new-name.txt')
    // ⓔ 삭제
    fs.rmSync(path.join(root, 'gone.txt'))
    // ⓕ intent-to-add
    // 내용이 gone.txt 와 비슷하면 status 가 작업 트리 쪽 이름 바뀜(`.R`)으로 짝짓는다 — 다른 내용으로 둔다(worklog).
    write(root, 'ita.txt', lines(3, 'ita'))
    git(root, 'add', '-N', 'ita.txt')
    // ⓖ 추적 안 함 — 마지막 줄 개행 없음 포함, 빈 파일(0 → 칩 없음)
    write(root, 'untracked.txt', 'a\nb\nc\n')
    write(root, 'no-eol.txt', 'a\nb\nlast')
    write(root, 'empty.txt', '')
    // ⓘ 공백·한글 경로
    write(root, 'sp ace/한글 파일.txt', `${lines(4)}추가\n`)
    write(root, '새 폴더/추적 안 함 파일.txt', 'x\ny\n')
    // C3ⓐ 바이너리 · ⓑ 실행 비트만 · ⓔ 큰·바이너리 추적 안 함
    write(root, 'bin.dat', Buffer.from([0, 9, 9, 9, 0, 5, 6]))
    fs.chmodSync(path.join(root, 'exec.sh'), 0o755)
    write(root, 'big.txt', Buffer.alloc(UNTRACKED_MAX_BYTES + 1, 0x61))
    write(root, 'nul.bin', Buffer.concat([Buffer.from('text\n'), Buffer.from([0]), Buffer.from('\n')]))
    changes = statusOf(root)
    const counted = counting(root)
    calls = counted.calls
    result = (await computeWorkingLines({ run: counted.run, realRoot: root, changes, total: changes.length, limit: SCM_STATUS_LIMIT, cache: new Map() })).lines
  })

  it('ⓐⓑⓒⓓⓔⓕⓘ 추적 대상 행 — 스테이지는 --cached, 변경은 작업 트리 numstat 오라클과 같다', () => {
    const entries = okEntries(result)
    const checked: string[] = []
    for (const change of changes) {
      if (change.group === 'merge' || change.status === 'UNTRACKED') continue
      const want = oracle({ root, side: change.group === 'index' ? 'cached' : 'working', rel: change.rel, orig: change.orig })
      const got = find(entries, { group: change.group, rel: change.rel })
      if (want === 'binary' || want === null || (want.added === 0 && want.deleted === 0)) expect(got, `${change.group} ${change.rel}`).toBeUndefined()
      else {
        expect(got, `${change.group} ${change.rel}`).toMatchObject(want)
        checked.push(`${change.group}:${change.rel}`)
      }
    }
    // 판정 대상이 실제로 들어 있는지(빈 대조 방지) — 각 경우의 행이 숫자로 대조됐다.
    expect(checked.sort()).toEqual(
      ['index:both.txt', 'index:new-name.txt', 'index:staged.txt', 'workingTree:both.txt', 'workingTree:gone.txt', 'workingTree:ita.txt', 'workingTree:mod.txt', 'workingTree:sp ace/한글 파일.txt'].sort(),
    )
    // 경우별 모양: ⓓ 새 경로 행 · ⓔ −M 만 · ⓕ +N 만 · ⓒ 각 그룹이 자기 쪽 숫자.
    expect(find(entries, { group: 'index', rel: 'new-name.txt' })).toMatchObject({ added: 1, deleted: 1 })
    expect(find(entries, { group: 'workingTree', rel: 'gone.txt' })).toMatchObject({ added: 0, deleted: 5 })
    expect(find(entries, { group: 'workingTree', rel: 'ita.txt' })).toMatchObject({ added: 3, deleted: 0 })
    expect(find(entries, { group: 'index', rel: 'both.txt' })).toMatchObject({ added: 1, deleted: 0 })
    expect(find(entries, { group: 'workingTree', rel: 'both.txt' })).toMatchObject({ added: 1, deleted: 2 })
  })
  it('ⓖⓘ 추적 안 함 — 파일 개행 수(마지막 줄 개행 없으면 +1), +N 만', () => {
    const entries = okEntries(result)
    for (const rel of ['untracked.txt', 'no-eol.txt', '새 폴더/추적 안 함 파일.txt']) expect(find(entries, { group: 'workingTree', rel, untracked: true }), rel).toEqual({ group: 'workingTree', rel, untracked: true, added: untrackedOracle(root, rel), deleted: 0 })
    expect(find(entries, { group: 'workingTree', rel: 'no-eol.txt', untracked: true })?.added).toBe(3)
  })
  it('C3 ⓐ 바이너리 · ⓑ 0/0(실행 비트만) · ⓔ 2 MiB 초과·NUL 추적 안함 · 빈 추적 안 함은 칸 없음', () => {
    const entries = okEntries(result)
    expect(oracle({ root, side: 'working', rel: 'bin.dat' })).toBe('binary')
    expect(oracle({ root, side: 'working', rel: 'exec.sh' })).toEqual({ added: 0, deleted: 0 })
    for (const rel of ['bin.dat', 'exec.sh']) expect(find(entries, { group: 'workingTree', rel }), rel).toBeUndefined()
    for (const rel of ['big.txt', 'nul.bin', 'empty.txt']) expect(find(entries, { group: 'workingTree', rel, untracked: true }), rel).toBeUndefined()
    // 목록에는 그대로 있다(칩만 없다).
    expect(changes.map((change) => change.rel)).toEqual(expect.arrayContaining(['bin.dat', 'exec.sh', 'big.txt', 'nul.bin']))
  })
  it('C4 — 이 회차는 --cached 1회 + 작업 트리 1회, 전부 인덱스 쓰기 끔', () => {
    // 스테이지에 이름 바뀜 행(ⓓ)이 있어 -M, 변경 영역엔 이름 바뀜 행이 없어 --no-renames(r2 R2-1 — status 와 같은 행).
    expect(calls).toEqual([scmIndexNumstatArgs(true), scmWorkingNumstatArgs(false)])
    expect(calls[0]).toContain('-M')
    expect(calls[1]).toContain('--no-renames')
    for (const args of calls) expect(args.slice(0, 5)).toEqual(['--no-optional-locks', '-c', 'core.quotePath=false', '-c', 'diff.autoRefreshIndex=false'])
  })
})

describe('C3 ⓒ 충돌 · ⓓ 하위 모듈', () => {
  it('병합 그룹 행 — 작업 트리 numstat 에 같은 경로 두 줄이 나와도 칸 없음, 다른 행은 그대로', async () => {
    const root = newRepo('conflict')
    write(root, 'c.txt', 'base\n')
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'seed')
    git(root, 'checkout', '-q', '-b', 'other')
    write(root, 'c.txt', 'other\n')
    git(root, 'commit', '-q', '-am', 'other')
    git(root, 'checkout', '-q', 'main')
    write(root, 'c.txt', 'mine\n')
    git(root, 'commit', '-q', '-am', 'mine')
    try {
      git(root, 'merge', '-q', 'other')
    } catch {
      // 충돌이 기대값.
    }
    write(root, 'u.txt', 'u\n')
    const changes = statusOf(root)
    expect(changes.find((change) => change.rel === 'c.txt')?.group).toBe('merge')
    const counted = counting(root)
    const result = await computeWorkingLines({ run: counted.run, realRoot: root, changes, total: changes.length, limit: SCM_STATUS_LIMIT, cache: new Map() })
    const entries = okEntries(result.lines)
    expect(entries.filter((entry) => entry.rel === 'c.txt')).toEqual([])
    expect(find(entries, { group: 'workingTree', rel: 'u.txt', untracked: true })?.added).toBe(1)
    // 변경·스테이지 그룹에 추적 대상 행이 없다 — numstat 0 회(C4).
    expect(counted.calls).toEqual([])
  })
  it('하위 모듈 행 — numstat 에 gitlink 줄이 있어도 칸 없음', async () => {
    const sub = newRepo('sub-src')
    write(sub, 's.txt', 's\n')
    git(sub, 'add', '-A')
    git(sub, 'commit', '-q', '-m', 's')
    const root = newRepo('super')
    write(root, 'a.txt', 'a\n')
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'seed')
    git(root, 'submodule', '--quiet', 'add', sub, 'mod')
    git(root, 'commit', '-q', '-m', 'sub')
    write(sub, 's.txt', 's2\n')
    git(sub, 'commit', '-q', '-am', 's2')
    git(path.join(root, 'mod'), 'pull', '-q', '--no-rebase', 'origin', 'main')
    git(root, 'add', 'mod')
    write(root, 'a.txt', 'a\nb\n')
    const changes = statusOf(root)
    expect(changes.find((change) => change.rel === 'mod')).toMatchObject({ group: 'index', submodule: true })
    expect(git(root, 'diff', '--cached', '--numstat')).toContain('mod')
    const result = await computeWorkingLines({ run: gitRunner(root), realRoot: root, changes, total: changes.length, limit: SCM_STATUS_LIMIT, cache: new Map() })
    const entries = okEntries(result.lines)
    expect(entries.filter((entry) => entry.rel === 'mod')).toEqual([])
    expect(find(entries, { group: 'workingTree', rel: 'a.txt' })).toMatchObject({ added: 1, deleted: 0 })
  })
})

describe('C3 ⓕ 실패 · ⓖ 잘린 회차 · C4 그룹별 git 수', () => {
  const change = (input: Partial<ScmChange> & { rel: string }): ScmChange => ({ group: 'workingTree', status: 'MODIFIED', orig: null, ...input })
  const fake = (respond: (args: string[]) => Awaited<ReturnType<GitRun>>): { run: GitRun; calls: string[][] } => {
    const calls: string[][] = []
    return {
      calls,
      run: async (args) => {
        calls.push(args)
        return respond(args)
      },
    }
  }
  it('ⓖ 목록이 상한을 넘은 회차 — git·파일 읽기 0 회, truncated', async () => {
    const counted = fake(() => ({ ok: true, stdout: '' }))
    const changes = [change({ rel: 'a' }), change({ rel: 'b', status: 'UNTRACKED' })]
    const result = await computeWorkingLines({ run: counted.run, realRoot: '/nonexistent', changes, total: 3, limit: 2, cache: new Map() })
    expect(result.lines).toEqual({ ok: false, reason: 'truncated', error: null })
    expect(counted.calls).toEqual([])
    const base = await computeBaseLines({ run: counted.run, realRoot: '/nonexistent', mergeBase: 'a'.repeat(40), changes, total: 3, limit: 2, cache: new Map() })
    expect(base.lines).toEqual({ ok: false, reason: 'truncated', error: null })
    expect(counted.calls).toEqual([])
  })
  it('ⓕ git 실패 · 던짐 — failed(칸 없음), 던지지 않는다', async () => {
    const failing = fake(() => ({ ok: false, code: 128, error: 'fatal: boom' }))
    expect((await computeWorkingLines({ run: failing.run, realRoot: tmp, changes: [change({ rel: 'a' })], total: 1, limit: 10, cache: new Map() })).lines).toMatchObject({ ok: false, reason: 'failed', error: 'fatal: boom' })
    const throwing: GitRun = async () => {
      throw new Error('spawn boom')
    }
    expect((await computeWorkingLines({ run: throwing, realRoot: tmp, changes: [change({ rel: 'a', group: 'index', status: 'INDEX_MODIFIED' })], total: 1, limit: 10, cache: new Map() })).lines).toMatchObject({ ok: false, reason: 'failed' })
  })
  it('ⓕ(r1) 추적 안 함 파일 하나의 읽기 오류(권한 없음)는 그 행만 칸 없음 — 다른 행·base 출처는 그대로 (R1-D)', async () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'perm-'))
    write(dir, 'locked.txt', 'x\n')
    write(dir, 'ok.txt', 'a\nb\n')
    fs.chmodSync(path.join(dir, 'locked.txt'), 0)
    try {
      const untracked = [change({ rel: 'locked.txt', status: 'UNTRACKED' }), change({ rel: 'ok.txt', status: 'UNTRACKED' })]
      const numstat = fake(() => ({ ok: true, stdout: '3\t1\tmod.txt\0' }))
      const working = await computeWorkingLines({ run: numstat.run, realRoot: dir, changes: [change({ rel: 'mod.txt' }), ...untracked], total: 3, limit: 10, cache: new Map() })
      expect(working.lines).toEqual({
        ok: true,
        entries: [
          { group: 'workingTree', rel: 'mod.txt', untracked: false, added: 3, deleted: 1 },
          { group: 'workingTree', rel: 'ok.txt', untracked: true, added: 2, deleted: 0 },
        ],
      })
      const baseChanges = [change({ rel: 'locked.txt', group: 'base', status: 'UNTRACKED' }), change({ rel: 'ok.txt', group: 'base', status: 'UNTRACKED' })]
      const base = await computeBaseLines({ run: numstat.run, realRoot: dir, mergeBase: 'a'.repeat(40), changes: baseChanges, total: 2, limit: 10, cache: new Map() })
      expect(base.lines).toEqual({ ok: true, entries: [{ group: 'base', rel: 'ok.txt', untracked: true, added: 2, deleted: 0 }] })
    } finally {
      fs.chmodSync(path.join(dir, 'locked.txt'), 0o644)
    }
  })
  it('C4 — 그룹에 줄 수를 붙일 행이 없으면 그 git 을 부르지 않는다', async () => {
    const empty = fake(() => ({ ok: true, stdout: '' }))
    const run = async (changes: ScmChange[]): Promise<string[][]> => {
      empty.calls.length = 0
      await computeWorkingLines({ run: empty.run, realRoot: tmp, changes, total: changes.length, limit: 100, cache: new Map() })
      return [...empty.calls]
    }
    expect(await run([])).toEqual([])
    expect(await run([change({ rel: 'x', status: 'UNTRACKED' })])).toEqual([])
    expect(await run([change({ rel: 'm', group: 'merge', status: 'BOTH_MODIFIED' })])).toEqual([])
    expect(await run([change({ rel: 's', group: 'index', status: 'INDEX_MODIFIED', submodule: true })])).toEqual([])
    expect(await run([change({ rel: 'a', group: 'index', status: 'INDEX_MODIFIED' })])).toEqual([scmIndexNumstatArgs(false)])
    expect(await run([change({ rel: 'a', group: 'index', status: 'INDEX_RENAMED', orig: 'b' })])).toEqual([scmIndexNumstatArgs(true)])
    expect(await run([change({ rel: 'a' })])).toEqual([scmWorkingNumstatArgs(false)])
    expect(await run([change({ rel: 'a', status: 'INTENT_TO_RENAME', orig: 'b' })])).toEqual([scmWorkingNumstatArgs(true)])
    // base 대비 — 추적 안 함만이면 base numstat 0 회.
    empty.calls.length = 0
    await computeBaseLines({ run: empty.run, realRoot: tmp, mergeBase: 'a'.repeat(40), changes: [change({ rel: 'x', group: 'base', status: 'UNTRACKED' })], total: 1, limit: 100, cache: new Map() })
    expect(empty.calls).toEqual([])
    await computeBaseLines({ run: empty.run, realRoot: tmp, mergeBase: 'a'.repeat(40), changes: [change({ rel: 'x', group: 'base', status: 'ADDED' })], total: 1, limit: 100, cache: new Map() })
    expect(empty.calls).toEqual([scmBaseNumstatArgs('a'.repeat(40))])
  })
  it('추적 안 함 캐시 — 크기·시각이 같으면 다시 읽지 않고, 이번 경로만 남긴다 · 지워진 파일은 칸 없음', async () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'cache-'))
    write(dir, 'a.txt', 'a\nb\n')
    write(dir, 'b.txt', 'x\n')
    const cache: UntrackedCache = new Map()
    expect([...(await countUntrackedAll({ realRoot: dir, rels: ['a.txt', 'b.txt', 'gone.txt'], cache, prune: true }))]).toEqual([
      ['a.txt', 2],
      ['b.txt', 1],
    ])
    cache.set('a.txt', { sig: cache.get('a.txt')?.sig ?? '', lines: Promise.resolve(99) })
    // base 출처(prune 아님)는 캐시를 줄이지 않는다 — 작업 트리 출처가 회차마다 줄인다.
    expect((await countUntrackedAll({ realRoot: dir, rels: ['a.txt'], cache, prune: false })).get('a.txt')).toBe(99)
    expect([...cache.keys()].sort()).toEqual(['a.txt', 'b.txt'])
    expect((await countUntrackedAll({ realRoot: dir, rels: ['a.txt'], cache, prune: true })).get('a.txt')).toBe(99)
    expect([...cache.keys()]).toEqual(['a.txt'])
  })
  it('(r4 R4-2) 작업 트리 출처는 캐시를 이번 추적 안 함 경로로 줄인다(prune)', async () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'prune-'))
    write(dir, 'a.txt', 'a\n')
    write(dir, 'b.txt', 'b\n')
    const cache: UntrackedCache = new Map()
    const none = fake(() => ({ ok: true, stdout: '' }))
    await computeWorkingLines({ run: none.run, realRoot: dir, changes: [change({ rel: 'a.txt', status: 'UNTRACKED' }), change({ rel: 'b.txt', status: 'UNTRACKED' })], total: 2, limit: 10, cache })
    expect([...cache.keys()].sort()).toEqual(['a.txt', 'b.txt'])
    await computeWorkingLines({ run: none.run, realRoot: dir, changes: [change({ rel: 'a.txt', status: 'UNTRACKED' })], total: 1, limit: 10, cache })
    expect([...cache.keys()]).toEqual(['a.txt'])
  })
  it('(r3 R3-2) 추적 안 함 캐시 — 같은 크기·다른 줄 수로 덮어쓰고 시각이 바뀌면 새 값', async () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'sig-'))
    const file = path.join(dir, 'same.txt')
    write(dir, 'same.txt', 'a\nb\n')
    const cache: UntrackedCache = new Map()
    expect((await countUntrackedAll({ realRoot: dir, rels: ['same.txt'], cache, prune: true })).get('same.txt')).toBe(2)
    fs.writeFileSync(file, 'abc\n')
    const later = new Date(Date.now() + 60_000)
    fs.utimesSync(file, later, later)
    expect(fs.statSync(file).size).toBe(4)
    expect((await countUntrackedAll({ realRoot: dir, rels: ['same.txt'], cache, prune: true })).get('same.txt')).toBe(1)
  })
  it('(r2 R2-2) 추적 안 함 동시 읽기는 8 개를 넘지 않는다(30 파일)', async () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'conc-'))
    const rels = Array.from({ length: 30 }, (_v, index) => `f${index}.txt`)
    for (const rel of rels) write(dir, rel, 'x\n')
    const original = fs.promises.readFile
    let inFlight = 0
    let peak = 0
    const read = vi.spyOn(fs.promises, 'readFile').mockImplementation(async (...args: Parameters<typeof original>) => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      try {
        await new Promise((resolve) => setTimeout(resolve, 5))
        return await original(...args)
      } finally {
        inFlight -= 1
      }
    })
    try {
      const counts = await countUntrackedAll({ realRoot: dir, rels, cache: new Map(), prune: true })
      expect(counts.size).toBe(30)
      expect(read).toHaveBeenCalledTimes(30)
      expect(peak).toBe(8)
    } finally {
      read.mockRestore()
    }
  })
  it('R1-F 두 출처가 같은 캐시로 같은 회차에 물어도 파일을 한 번만 읽는다 · R1-H 2 MiB 초과는 읽지 않는다', async () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'reads-'))
    write(dir, 'u.txt', 'a\nb\nc\n')
    write(dir, 'huge.txt', Buffer.alloc(UNTRACKED_MAX_BYTES + 1, 0x61))
    const read = vi.spyOn(fs.promises, 'readFile')
    try {
      const cache: UntrackedCache = new Map()
      const working = [change({ rel: 'u.txt', status: 'UNTRACKED' }), change({ rel: 'huge.txt', status: 'UNTRACKED' })]
      const base = [change({ rel: 'u.txt', group: 'base', status: 'UNTRACKED' }), change({ rel: 'huge.txt', group: 'base', status: 'UNTRACKED' })]
      const none = fake(() => ({ ok: true, stdout: '' }))
      const [w, b] = await Promise.all([
        computeWorkingLines({ run: none.run, realRoot: dir, changes: working, total: 2, limit: 10, cache }),
        computeBaseLines({ run: none.run, realRoot: dir, mergeBase: 'a'.repeat(40), changes: base, total: 2, limit: 10, cache }),
      ])
      expect(w.lines).toEqual({ ok: true, entries: [{ group: 'workingTree', rel: 'u.txt', untracked: true, added: 3, deleted: 0 }] })
      expect(b.lines).toEqual({ ok: true, entries: [{ group: 'base', rel: 'u.txt', untracked: true, added: 3, deleted: 0 }] })
      expect(read.mock.calls.map(([file]) => path.basename(String(file)))).toEqual(['u.txt'])
    } finally {
      read.mockRestore()
    }
  })
})

describe('C2 ⓗ base 대비 — 커밋분·스테이지·미스테이지가 섞인 파일과 추적 안 함', () => {
  it('base numstat 오라클(merge-base ↔ 작업 트리)과 같고, 추적 안 함은 개행 수 · D 와 U 가 같은 경로면 둘 다', async () => {
    const root = newRepo('base')
    write(root, 'mix.txt', lines(10))
    write(root, 'keep.txt', lines(3))
    // 파일마다 다른 내용 — 비슷하면 -M 이 지운 파일과 새 파일을 이름 바뀜으로 짝짓는다.
    write(root, 'removed.txt', lines(4, 'rm'))
    write(root, 'rename-me.txt', lines(9, 'rn'))
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'seed')
    git(root, 'checkout', '-q', '-b', 'feature')
    write(root, 'mix.txt', `${lines(10)}commit1\n`)
    write(root, 'added.txt', lines(7, 'add'))
    fs.rmSync(path.join(root, 'removed.txt'))
    git(root, 'mv', 'rename-me.txt', 'renamed.txt')
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'feature')
    write(root, 'mix.txt', `${lines(10)}commit1\nstaged\n`)
    git(root, 'add', 'mix.txt')
    write(root, 'mix.txt', `${lines(10).replace('l0\n', '')}commit1\nstaged\nunstaged\n`)
    write(root, 'removed.txt', 'now untracked\n')
    write(root, '새 파일.txt', 'u1\nu2')
    const status = statusOf(root)
    const real = gitRunner(root)
    const basePush = await computeScmBase({ run: real, realRoot: root, status, limit: SCM_STATUS_LIMIT, parent: null, baseRef: 'main' })
    if (!basePush.ok) throw new Error(basePush.error)
    const counted = counting(root)
    const result = await computeBaseLines({ run: counted.run, realRoot: root, mergeBase: basePush.info.mergeBase, changes: basePush.changes, total: basePush.total, limit: SCM_STATUS_LIMIT, cache: new Map() })
    const entries = okEntries(result.lines)
    const mergeBase = basePush.info.mergeBase
    const checked: string[] = []
    for (const change of basePush.changes) {
      if (change.status === 'UNTRACKED') {
        expect(find(entries, { group: 'base', rel: change.rel, untracked: true }), change.rel).toMatchObject({ added: untrackedOracle(root, change.rel), deleted: 0 })
        checked.push(`u:${change.rel}`)
        continue
      }
      const want = oracle({ root, side: { base: mergeBase }, rel: change.rel, orig: change.orig })
      if (want === null || want === 'binary') throw new Error(`오라클 없음 ${change.rel}`)
      // 내용 그대로의 이름 바뀜은 0/0 — 칸 없음(C3ⓑ).
      if (want.added === 0 && want.deleted === 0) expect(find(entries, { group: 'base', rel: change.rel }), change.rel).toBeUndefined()
      else expect(find(entries, { group: 'base', rel: change.rel }), change.rel).toMatchObject(want)
      checked.push(`t:${change.rel}`)
    }
    expect(checked.sort()).toEqual(['t:added.txt', 't:mix.txt', 't:removed.txt', 't:renamed.txt', 'u:removed.txt', 'u:새 파일.txt'].sort())
    // 섞인 파일: 커밋분 +1 · 스테이지 +1 · 미스테이지 +1 −1.
    expect(find(entries, { group: 'base', rel: 'mix.txt' })).toMatchObject({ added: 3, deleted: 1 })
    expect(counted.calls).toEqual([scmBaseNumstatArgs(mergeBase)])
  })
})

describe('C3 ⓗ 사용자 diff.renames=false 또는 status.renames=false — 스테이지 이름 바뀜은 status 대로 A·D 두 행, 칩도 그 두 행 기준값 (R1-E·R2-1)', () => {
  for (const setting of ['diff.renames', 'status.renames']) {
    it(`${setting}=false — A = 새 파일 전체 +N, D = 삭제 −M (저장소 로컬 config)`, async () => {
      const root = newRepo(`no-renames-${setting}`)
      git(root, 'config', setting, 'false')
      write(root, 'old.txt', lines(7))
      git(root, 'add', '-A')
      git(root, 'commit', '-q', '-m', 'seed')
      git(root, 'mv', 'old.txt', 'new.txt')
      write(root, 'new.txt', lines(7).replace('l2\n', 'L2\n'))
      git(root, 'add', 'new.txt')
      const changes = statusOf(root)
      expect(changes.map((change) => `${change.group}:${change.status}:${change.rel}`).sort()).toEqual(['index:INDEX_ADDED:new.txt', 'index:INDEX_DELETED:old.txt'])
      const entries = okEntries((await computeWorkingLines({ run: gitRunner(root), realRoot: root, changes, total: changes.length, limit: SCM_STATUS_LIMIT, cache: new Map() })).lines)
      // 기준값 — status 가 짝짓지 않은 영역은 짝짓지 않은 숫자(01-criteria C3ⓗ r2).
      const want = (rel: string): string => git(root, 'diff', '--cached', '--numstat', '--no-renames', '--', rel).trim()
      expect([want('new.txt'), want('old.txt')]).toEqual(['7\t0\tnew.txt', '0\t7\told.txt'])
      expect(entries).toEqual([
        { group: 'index', rel: 'new.txt', untracked: false, added: 7, deleted: 0 },
        { group: 'index', rel: 'old.txt', untracked: false, added: 0, deleted: 7 },
      ])
    })
  }
})

describe('C4b 회차 안 git diff 는 .git/index 를 다시 쓰지 않는다 (실제 git)', () => {
  it('stat 만 바뀐 파일 + 실제 수정 — 줄 수 호출 전부와 base --raw 호출 뒤 index inode·mtime 그대로, 양성 대조는 바뀐다', async () => {
    const root = newRepo('index')
    write(root, 'touched.txt', lines(5))
    write(root, 'edited.txt', lines(5))
    write(root, 'staged.txt', lines(5))
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'seed')
    git(root, 'checkout', '-q', '-b', 'feature')
    write(root, 'staged.txt', `${lines(5)}s\n`)
    git(root, 'add', 'staged.txt')
    write(root, 'edited.txt', `${lines(5)}e\n`)
    write(root, 'new.txt', 'n\n')
    const indexPath = path.join(root, '.git', 'index')
    const stamp = (): string => {
      const stat = fs.statSync(indexPath)
      return `${stat.ino}:${stat.mtimeMs}`
    }
    /** stat 만 바꾼다 — 내용은 같고 mtime 만 미래로(인덱스의 racy 판정을 피해 확실히 stat-dirty). */
    const touch = (): void => {
      const future = new Date(Date.now() + 60_000)
      fs.utimesSync(path.join(root, 'touched.txt'), future, future)
    }
    touch()
    await new Promise((resolve) => setTimeout(resolve, 20))
    const status = statusOf(root)
    const before = stamp()
    const real = gitRunner(root)
    const working = await computeWorkingLines({ run: real, realRoot: root, changes: status, total: status.length, limit: SCM_STATUS_LIMIT, cache: new Map() })
    expect(okEntries(working.lines).length).toBeGreaterThan(0)
    expect(working.gitCalls).toBe(2)
    const basePush = await computeScmBase({ run: real, realRoot: root, status, limit: SCM_STATUS_LIMIT, parent: null, baseRef: 'main' })
    if (!basePush.ok) throw new Error(basePush.error)
    const base = await computeBaseLines({ run: real, realRoot: root, mergeBase: basePush.info.mergeBase, changes: basePush.changes, total: basePush.total, limit: SCM_STATUS_LIMIT, cache: new Map() })
    expect(base.gitCalls).toBe(1)
    expect(stamp()).toBe(before)
    // 기존 base --raw 호출 단독으로도 그대로.
    expect((await real(scmBaseDiffArgs(basePush.info.mergeBase))).ok).toBe(true)
    expect(stamp()).toBe(before)
    // 양성 대조 — 같은 장면에서 설정 없이 친 `--no-optional-locks diff --numstat` 은 index 를 새로 쓴다(00-analysis 4절).
    execFileSync('git', ['-C', root, '--no-optional-locks', 'diff', '--numstat'], { env: ENV })
    const after = stamp()
    expect(after).not.toBe(before)
    expect(after.split(':')[0]).not.toBe(before.split(':')[0])
  })
})
