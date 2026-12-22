// CORR-43 C4·C5·C6 — 허브의 줄 수: 같은 git 회차의 목록 push 뒤에 `scmLines` 를 따로 민다(목록이 줄 수를 기다리지 않는다), 회차마다 계산 시간 로그 한 줄,
// 필요 없는 git 은 부르지 않는다(base 대비가 아니면 base numstat 0 회), 출처마다 한 칸 직렬·최신 하나만 — 도는 중에 다음 회차가 먼저 끝나도
// 줄 수는 회차 순서(seq 증가)로만 나가고 마지막 값은 가장 늦게 시작한 회차 것이다. 실제 git 저장소 + 가짜 감시 프로세스.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { ExplorerHub, type WatcherChild } from './explorer-hub.js'
import { gitRunner, type GitRun } from './scm-base.js'
import { scmBaseNumstatArgs, scmIndexNumstatArgs, scmWorkingNumstatArgs } from './scm-lines.js'
import type { ExplorerPush } from '../shared/explorer.js'

let tmp = ''
let root = ''
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' })

beforeAll(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'c43-hub-')))
  root = path.join(tmp, 'wt')
  fs.mkdirSync(root)
  git(root, 'init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(root, 'a.txt'), 'a\n')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'seed')
  git(root, 'checkout', '-q', '-b', 'feature')
  fs.writeFileSync(path.join(root, 'b.txt'), 'b1\nb2\n')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'feature')
  fs.writeFileSync(path.join(root, 'a.txt'), 'a\nmore\n')
  fs.writeFileSync(path.join(root, 'u.txt'), 'u1\nu2\nu3\n')
})
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

const fakeChild = (): WatcherChild => ({ pid: 1, postMessage: () => {}, on: () => {}, kill: () => true })

type GitPush = Extract<ExplorerPush, { kind: 'git' }>
type BasePush = Extract<ExplorerPush, { kind: 'scmBase' }>
type LinesPush = Extract<ExplorerPush, { kind: 'scmLines' }>

let hub: ExplorerHub | null = null
afterEach(() => hub?.dispose())

/** 허브 + 기록. `gate` 가 있으면 줄 수 git 의 첫 호출(`gateWhen` 을 주면 그것이 참인 첫 호출)이 그 약속을 기다린다. */
function makeHub(input: { gate?: Promise<void>; gateWhen?: (args: string[]) => boolean; linesRun?: (cwd: string) => GitRun } = {}) {
  const pushed: ExplorerPush[] = []
  const linesCalls: string[][] = []
  const logs: { event: string; data?: Record<string, unknown> }[] = []
  let gated = input.gate !== undefined
  hub = new ExplorerHub({
    fork: fakeChild,
    push: (event) => void pushed.push(event),
    roots: () => [root],
    log: (event, data) => void logs.push({ event, data }),
    baseInputs: () => ({ parent: null, baseRef: 'main' }),
    linesRun:
      input.linesRun ??
      ((cwd): GitRun => {
        const real = gitRunner(cwd)
        return async (args) => {
          linesCalls.push(args)
          if (gated && (input.gateWhen?.(args) ?? true)) {
            gated = false
            await input.gate
          }
          return real(args)
        }
      }),
  })
  const of = <T extends ExplorerPush>(kind: T['kind']) => (): T[] => pushed.filter((event): event is T => event.kind === kind)
  const gits = of<GitPush>('git')
  const bases = of<BasePush>('scmBase')
  const lines = of<LinesPush>('scmLines')
  const waitFor = async <T,>(label: string, read: () => T | undefined): Promise<T> => {
    for (let waited = 0; waited < 8_000; waited += 20) {
      const value = read()
      if (value !== undefined) return value
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    throw new Error(`${label} 이(가) 오지 않았다`)
  }
  return {
    hub,
    pushed,
    linesCalls,
    logs,
    gits,
    bases,
    lines,
    nextGit: (count: number) => waitFor(`git push ${count}`, () => gits()[count - 1]),
    nextBase: (count: number) => waitFor(`scmBase push ${count}`, () => bases()[count - 1]),
    nextLines: (count: number) => waitFor(`scmLines push ${count}`, () => lines()[count - 1]),
    firstLinesOf: (source: LinesPush['source']) => waitFor(`scmLines ${source}`, () => lines().find((event) => event.source === source)),
  }
}
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 200))
const summary = (event: LinesPush): [string, number, number, boolean][] | string =>
  event.lines.ok ? event.lines.entries.map((entry): [string, number, number, boolean] => [entry.rel, entry.added, entry.deleted, entry.untracked]).sort() : event.lines.reason

describe('ExplorerHub 줄 수 (CORR-43)', () => {
  it('C5 — 줄 수가 멈춰 있어도 그 회차 git push(목록)가 먼저 나가고, 풀리면 scmLines 가 뒤에 온다 · 로그 한 줄', async () => {
    let release: () => void = () => {}
    const t = makeHub({ gate: new Promise<void>((resolve) => (release = resolve)) })
    await t.hub.subscribe(root)
    const first = await t.nextGit(1)
    expect(first.changes?.map((change) => change.rel).sort()).toEqual(['a.txt', 'u.txt'])
    await settle()
    expect(t.lines()).toEqual([])
    release()
    const lines = await t.nextLines(1)
    expect(t.pushed.indexOf(lines)).toBeGreaterThan(t.pushed.indexOf(first))
    expect(summary(lines)).toEqual([
      ['a.txt', 1, 0, false],
      ['u.txt', 3, 0, true],
    ])
    expect(lines.source).toBe('working')
    const log = t.logs.filter((line) => line.event === 'explorer.scm_lines')
    expect(log).toHaveLength(1)
    expect(log[0]?.data).toMatchObject({ root, source: 'working', ok: true, entries: 2, git: 1, files: 1 })
    expect(typeof log[0]?.data?.ms).toBe('number')
  })

  it('C4 — 회차마다 git argv: 작업 트리 모드는 변경 그룹 numstat 1 회(스테이지 0·base 0), base 대비를 켜면 그 회차에 base numstat 1 회가 scmBase push 뒤에', async () => {
    const t = makeHub()
    await t.hub.subscribe(root)
    await t.nextLines(1)
    expect(t.linesCalls).toEqual([scmWorkingNumstatArgs(false)])
    expect(t.linesCalls).not.toContainEqual(scmIndexNumstatArgs(false))
    t.hub.setBaseMode({ root, on: true })
    const second = await t.nextGit(2)
    const base = await t.nextBase(1)
    const fromBase = await t.firstLinesOf('base')
    await t.nextLines(3)
    const all = t.lines()
    if (!base.base.ok) throw new Error('base 목록 없음')
    expect(t.pushed.indexOf(fromBase)).toBeGreaterThan(t.pushed.indexOf(base))
    expect(t.pushed.indexOf(base)).toBeGreaterThan(t.pushed.indexOf(second))
    expect(summary(fromBase)).toEqual([
      ['a.txt', 1, 0, false],
      ['b.txt', 2, 0, false],
      ['u.txt', 3, 0, true],
    ])
    // 둘째 회차: 작업 트리 numstat 1 + base numstat 1.
    expect(t.linesCalls).toEqual([scmWorkingNumstatArgs(false), scmWorkingNumstatArgs(false), scmBaseNumstatArgs(base.base.info.mergeBase)])
    expect(all).toHaveLength(3)
    // 같은 회차의 두 출처는 같은 seq.
    const seqs = all.map((event) => [event.source, event.seq])
    expect(seqs.filter(([source]) => source === 'base')[0]?.[1]).toBe(seqs.filter(([source]) => source === 'working')[1]?.[1])
    // 목록 push 도 같은 회차 순번을 싣는다(r1 R1-A — 렌더러가 목록보다 앞선 줄 수를 버리는 근거).
    expect([second.seq, base.seq]).toEqual([fromBase.seq, fromBase.seq])
    // 끄면 base 줄 수 git 0.
    t.hub.setBaseMode({ root, on: false })
    const calls = t.linesCalls.length
    t.hub.refreshGit(root)
    await t.nextGit(3)
    await settle()
    expect(t.linesCalls.slice(calls)).toEqual([scmWorkingNumstatArgs(false)])
  })

  it('C6 — 줄 수 계산 중에 다음 회차들이 먼저 끝나도: 목록은 바로 나가고, 줄 수는 seq 가 늘기만 하며 마지막은 가장 늦게 시작한 회차 값(중간 회차는 건너뛴다)', async () => {
    let release: () => void = () => {}
    const t = makeHub({ gate: new Promise<void>((resolve) => (release = resolve)) })
    const extra = path.join(root, 'w.txt')
    try {
      await t.hub.subscribe(root)
      await t.nextGit(1)
      t.hub.refreshGit(root)
      await t.nextGit(2)
      fs.writeFileSync(extra, 'w1\nw2\nw3\nw4\n')
      t.hub.refreshGit(root)
      const third = await t.nextGit(3)
      expect(third.changes?.map((change) => change.rel).sort()).toEqual(['a.txt', 'u.txt', 'w.txt'])
      // 첫 회차 줄 수가 막혀 있는 동안 목록 push 셋이 다 나갔다.
      expect(t.lines()).toEqual([])
      release()
      const firstLines = await t.nextLines(1)
      const lastLines = await t.nextLines(2)
      await settle()
      expect(t.lines()).toHaveLength(2)
      expect(lastLines.seq).toBeGreaterThan(firstLines.seq)
      // 목록 push 는 회차 순번을 싣는다 — 첫 줄 수는 셋째 목록보다 앞선 회차라 렌더러가 버리고(r1 R1-A), 마지막 줄 수는 셋째 목록 회차다.
      expect(firstLines.seq).toBeLessThan(third.seq ?? 0)
      expect(lastLines.seq).toBe(third.seq)
      expect(summary(firstLines)).toEqual([
        ['a.txt', 1, 0, false],
        ['u.txt', 3, 0, true],
      ])
      expect(summary(lastLines)).toEqual([
        ['a.txt', 1, 0, false],
        ['u.txt', 3, 0, true],
        ['w.txt', 4, 0, true],
      ])
      // 한 칸 직렬 — 줄 수 계산은 겹쳐 돌지 않았다(첫 회차 + 최신 하나 = 작업 트리 numstat 2 회).
      expect(t.linesCalls).toHaveLength(2)
    } finally {
      fs.rmSync(extra, { force: true })
    }
  })

  it('(r2 R2-2) 줄 수 계산 중에 base 대비를 끄면 — 풀려도 base scmLines 를 싣지 않는다(작업 트리 출처는 그대로)', async () => {
    let release: () => void = () => {}
    const isBase = (args: string[]): boolean => /^[0-9a-f]{40}$/.test(args[args.length - 2] ?? '')
    const t = makeHub({ gate: new Promise<void>((resolve) => (release = resolve)), gateWhen: isBase })
    await t.hub.subscribe(root)
    await t.nextLines(1)
    t.hub.setBaseMode({ root, on: true })
    await t.nextBase(1)
    // base numstat 이 막혀 있다.
    for (let waited = 0; waited < 4_000 && !t.linesCalls.some(isBase); waited += 20) await new Promise((resolve) => setTimeout(resolve, 20))
    expect(t.linesCalls.some(isBase)).toBe(true)
    t.hub.setBaseMode({ root, on: false })
    release()
    await settle()
    expect(t.lines().filter((event) => event.source === 'base')).toEqual([])
  })

  it('(r4 R4-2) base 줄 수가 막혀 있어도 다음 회차의 base 목록은 기다리지 않는다(C5 base 쪽)', async () => {
    let release: () => void = () => {}
    const isBase = (args: string[]): boolean => /^[0-9a-f]{40}$/.test(args[args.length - 2] ?? '')
    const t = makeHub({ gate: new Promise<void>((resolve) => (release = resolve)), gateWhen: isBase })
    try {
      await t.hub.subscribe(root)
      t.hub.setBaseMode({ root, on: true })
      await t.nextBase(1)
      for (let waited = 0; waited < 4_000 && !t.linesCalls.some(isBase); waited += 20) await new Promise((resolve) => setTimeout(resolve, 20))
      expect(t.linesCalls.some(isBase)).toBe(true)
      t.hub.refreshGit(root)
      // 풀기 전에 둘째 base 목록이 온다.
      const second = await t.nextBase(2)
      expect(t.lines().filter((event) => event.source === 'base')).toEqual([])
      expect(second.base.ok).toBe(true)
    } finally {
      release()
    }
    await t.nextLines(2)
  })

  it('(r2 R2-2) 줄 수 계산 중에 구독을 풀면 — 풀려도 scmLines 를 싣지 않는다', async () => {
    let release: () => void = () => {}
    const t = makeHub({ gate: new Promise<void>((resolve) => (release = resolve)) })
    await t.hub.subscribe(root)
    await t.nextGit(1)
    for (let waited = 0; waited < 4_000 && t.linesCalls.length === 0; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20))
    expect(t.linesCalls).toHaveLength(1)
    t.hub.unsubscribe(root)
    release()
    await settle()
    expect(t.lines()).toEqual([])
  })

  it('C3ⓕ — 줄 수 git 이 실패·던져도 scmLines ok:false failed 로 내리고 다음 회차가 계속 돈다', async () => {
    const t = makeHub({
      linesRun: () => async () => {
        throw new Error('spawn boom')
      },
    })
    await t.hub.subscribe(root)
    const first = await t.nextLines(1)
    expect(first.lines).toMatchObject({ ok: false, reason: 'failed' })
    t.hub.refreshGit(root)
    await t.nextGit(2)
    expect((await t.nextLines(2)).lines.ok).toBe(false)
    expect(t.hub.status().counters.linesRuns).toBe(2)
  })
})
