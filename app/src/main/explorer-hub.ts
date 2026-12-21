// 탐색기 감시·git 상태 허브 (LIFE-589 E4·E5) — main 쪽. 감시 프로세스(utility process) 하나를 띄우고, 렌더러가 구독한 worktree 루트만 감시한다.
//
// · 구독은 렌더러가 「패널이 열려 있고 이 worktree 가 활성」 일 때만 건다 — 감시 구독 수 ≤ 열린 worktree 수(E1ⓓ). 루트가 더 이상 열린 worktree 가 아니면
//   (`prune`) 구독을 푼다(worktree 닫기 → 감시 자원 0, E4ⓕ). 앱 종료 때 `dispose` 가 프로세스를 끝낸다.
// · 구독 요청은 비동기(realpath·`git rev-parse`)다. 루트마다 「원하는 상태」 를 세대 번호로 들고, await 뒤에 아직 원하는지·열린 worktree 인지·dispose 전인지
//   다시 본다 — 그 사이 온 해제·prune 이 이긴다(R1-B). 같은 루트 동시 구독은 진행 중 요청 하나로 합친다.
// · 변경 배치 → 렌더러에 `{ kind: 'changed', dirs }` 또는 `{ kind: 'overflow' }` 를 밀고, git 상태 재조회를 예약한다(300 ms 뭉침, 최소 간격 1 s,
//   **첫 요청부터 최대 1 s** — 연속 변경이 뭉침을 끝없이 미루지 못한다(R1-E). 배치 창 ≤ 500 ms + 1 s + git 한 번 ≈ 작업 트리 변경 뒤 2 s 안).
// · 인덱스·ref 만 바뀌는 변경(`git add`·commit·`reset --soft`·브랜치 전환 — gitdir 은 감시 제외이거나 루트 밖)은 1초마다 stat 해 잡는다(E5ⓓ·R1-F):
//   gitdir 의 `index`·`HEAD`(내용 포함), HEAD 가 가리키는 ref 의 loose 파일(linked worktree 면 `commondir` 이 가리키는 공용 gitdir 쪽)·`packed-refs`.
// · 감시 프로세스가 죽으면(E4ⓖ) 로그를 남기고 1초 뒤 다시 띄워 구독을 되살린다 — 60초 안 3번까지. 넘으면 멈추고 렌더러 안전망만 남는다.
//   재기동 타이머는 허브가 들고 있다가 구독이 0 이 되거나 dispose 면 취소하고, 실행 시점에도 구독 수를 다시 본다(R1-C). 일부러 끈 프로세스의
//   exit 는 그 child 를 보고 가려 장애로 세지 않는다(실제 utilityProcess 의 exit 는 kill 뒤 비동기로 온다).
// · 감시 준비와 목록 읽기는 서로 기다리지 않는다(상태 모델 `specs/LIFE-589-explorer-tree/raw/claude/fix-r6/state-model.md`). 렌더러는 활성화되자마자
//   목록을 한 번 읽고(전환당 펼친 폴더 수 + 1 — E1ⓓ, 첫 표시가 감시 준비에 묶이지 않음 — E3ⓐ), 허브는 목록을 줄 때마다 그 폴더의 도장(정체 + mtime)을
//   적어 둔다(`list`). 감시 프로세스가 `watching`(감시 시작)을 알리면 — 처음이든 늦게든 장애 재기동 뒤든 같게 — 적어 둔 폴더를 stat 만 해서 도장이
//   달라진 폴더만 `changed` 로 민다(감시 시작 전 틈 — r1 보완). 그 사이 바뀐 게 없으면 다시 읽기 0 이다. 감시 시작 오류는 기다리는 것이 없으니 로그만 남고
//   안전망이 맡는다(R3-C). 도장에는 목록을 읽은 **논리 경로 → 실경로 대응**도 들어간다 — 감시가 없던 동안 링크 대상이 바뀌면 그 논리 경로를 민다(R4-B).
//   `watching` 순간 아직 끝나지 않은 목록은 끝날 때 바로 대조한다(R4-A). 닫힌 루트·dispose 뒤 끝난 목록은 적지 않는다.
// · 구독이 0 이 되면 감시 프로세스를 300 ms 뒤에 끈다 — worktree 전환(해제 → 바로 구독)이 프로세스를 매번 새로 띄우지 않게. 그 사이 새 구독이 오면 그대로 쓴다.
//   ref 폴링·재기동 예약은 0 이 되는 즉시 멈춘다. dispose 는 바로 끈다.
// · base 대비(LIFE-830): 렌더러가 소스 제어 보기를 base 대비로 보는 루트만(`setBaseMode`) 같은 git 회차에 base 결정·merge-base·diff 를 더 돌려
//   push 의 `base` 로 싣는다. 새 신호·타이머는 없다 — 위 신호(감시 배치·index/HEAD stat·새로고침)로만 돈다. 그 모드가 아닌 루트는 git 추가 0.
// · 줄 수(CORR-43): 같은 회차의 목록 push(`git`·`scmBase`) **뒤에** `scmLines` 를 따로 민다 — 목록은 줄 수를 기다리지 않는다(C5). 출처(작업 트리·base)마다
//   루트당 한 칸 직렬·최신 하나만(base 대비 B-1 과 같다). `seq` 는 회차 시작 순번 — 목록 push 에도 싣는다. 렌더러가 늦게 시작한 회차의 목록·줄 수를
//   앞 회차 줄 수로 덮지 않게(C6 — 도는 중인 줄 수는 끝나면 그대로 민다. 버리는 판정은 렌더러 한 곳).
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { parsePorcelainV2, toWire, type GitSnapshotWire } from '../shared/explorer-git.js'
import { parseScmChanges, SCM_STATUS_LIMIT, type ScmBasePush, type ScmChange } from '../shared/scm.js'
import { computeScmBase, gitRunner, type GitRun, type ScmBaseInputs } from './scm-base.js'
import { computeBaseLines, computeWorkingLines, type ScmLinesResult, type UntrackedCache } from './scm-lines.js'
import type { ExplorerEntry, ExplorerPush } from '../shared/explorer.js'
import { confine, dirStamp, linkEntry, listDir, newLinkMemo } from './explorer-fs.js'
import { RESTART_DELAY_MS, RESTART_MAX, RESTART_WINDOW_MS } from './explorer-watch-batch.js'

/** utility process 의 최소 모양 — 시험에서 가짜를 꽂는다. */
export type WatcherChild = {
  pid: number | undefined
  postMessage: (message: unknown) => void
  on: (event: 'message' | 'exit', listener: (value: unknown) => void) => void
  kill: () => boolean
}

export type ExplorerHubDeps = {
  fork: () => WatcherChild
  push: (event: ExplorerPush) => void
  roots: () => readonly string[]
  log: (event: string, data?: Record<string, unknown>) => void
  now?: () => number
  /** base 대비 재료(LIFE-830) — 루트의 부모 worktree 행·`repo.baseRef`. 없으면 부모·설정 없음으로 본다. */
  baseInputs?: (root: string) => ScmBaseInputs
  /** 시험용 git — 없으면 실제 `git -C <실경로>`. */
  baseRun?: (cwd: string) => GitRun
  /** 시험용 줄 수 git(CORR-43) — 없으면 실제 `git -C <실경로>`. */
  linesRun?: (cwd: string) => GitRun
}

/** 루트당 한 칸 직렬 — 도는 중이면 최신 요청 하나만 둔다(LIFE-830 수정 r2 B-1 과 같은 모양). */
type Slot<T> = { running: boolean; next: T | null }
type WorkingLinesJob = { seq: number; changes: readonly ScmChange[]; total: number }
type BaseLinesJob = { seq: number; mergeBase: string; changes: readonly ScmChange[]; total: number }

const GIT_DEBOUNCE_MS = 300
const GIT_MIN_INTERVAL_MS = 1_000
/** 구독 0 뒤 감시 프로세스를 끄기까지의 유예. */
export const IDLE_STOP_MS = 300
/** git 재조회 최대 대기 — 첫 요청부터 이 안에는 돈다(뭉침이 계속 밀려도). */
export const GIT_MAX_WAIT_MS = 1_000
const INDEX_POLL_MS = 1_000
/** `--no-optional-locks` — 주기 조회가 `.git/index.lock` 을 잡지 않게(LIFE-672, git-status.ts 와 같다). */
export const GIT_STATUS_ARGS = ['--no-optional-locks', '-c', 'core.quotePath=false', 'status', '--porcelain=v2', '-z', '--untracked-files=all', '--ignored=matching']

type Subscription = {
  root: string
  realRoot: string
  gitDir: string | null
  indexStamp: string
  gitTimer: NodeJS.Timeout | null
  gitLastAt: number
  /** 아직 처리 안 된 첫 git 요청 시각(최대 대기 기준) — 실행이 시작되면 비운다. */
  gitFirstAt: number | null
  gitRunning: boolean
  gitAgain: boolean
  /** base 대비 한 칸 직렬(LIFE-830 수정 r2 B-1) — 도는 중이면 다음 회차의 status 는 `baseNext` 에 최신 것 하나만 둔다. */
  baseRunning: boolean
  /** `seq` — 그 status 를 읽은 회차 순번(base 목록·줄 수 push 에 싣는다). */
  baseNext: { seq: number; status: readonly ScmChange[] } | null
  /** 줄 수(CORR-43) — 출처마다 한 칸 직렬, 추적 안 함 개행 수 캐시(두 출처가 한 벌 — r1 R1-F). */
  workingLines: Slot<WorkingLinesJob>
  baseLines: Slot<BaseLinesJob>
  untrackedCache: UntrackedCache
}

/**
 * 렌더러에 준 목록 하나 — 그 폴더의 실경로(realpath(루트) 기준 상대)·도장, 논리 경로가 마지막으로 풀린 실경로(`mapped`), 링크 항목의 상태 문자열(R5-A·R6-B).
 * 대조가 민 값은 지금 값으로 바꾼다(R6-A — 같은 변화를 다시 밀지 않는다). 도장 ''·mapped null = 없음.
 */
type ListedRecord = { real: string; stamp: string; mapped: string | null; links: { name: string; sig: string }[] }

/** 링크 항목의 상태 문자열 — 종류·링크 상태·대상·via 중 하나라도 바뀌면 다르다. */
const linkSig = (entry: ExplorerEntry): string => `${entry.kind}|${entry.link}|${entry.target ?? ''}|${(entry.via ?? []).join('/')}`

type SubscribeResult = { ok: true } | { ok: false; code: string }

export class ExplorerHub {
  private child: WatcherChild | null = null
  private childPid: number | null = null
  private readonly subs = new Map<string, Subscription>()
  /** 루트 → 원하는 구독의 세대. 해제·prune 이 지운다 — 진행 중 구독은 await 뒤 이 값을 보고 물러난다(R1-B). */
  private readonly wanted = new Map<string, number>()
  private readonly pending = new Map<string, { generation: number; promise: Promise<SubscribeResult> }>()
  private generation = 0
  private restartTimer: NodeJS.Timeout | null = null
  private idleTimer: NodeJS.Timeout | null = null
  /** 루트 → (논리 경로 → 렌더러에 준 목록의 실경로·도장). 감시 시작 때 그 사이 바뀐 폴더·링크 대응을 가리는 데 쓴다. 열린 worktree 가 아니게 되면 버린다. */
  private readonly listed = new Map<string, Map<string, ListedRecord>>()
  /** 루트 → `watching` 받은 횟수. 목록이 이 값이 바뀐 뒤 끝나면(감시 준비가 목록 읽기 중에 왔다) 그 목록을 바로 대조한다(R4-A). */
  private readonly watchEpoch = new Map<string, number>()
  private restarts: number[] = []
  private stopped = false
  private indexTimer: NodeJS.Timeout | null = null
  /** base 대비로 보는 루트(LIFE-830) — 렌더러가 켜고 끈다. 구독과 따로 든다(구독 전에 켜도 첫 회차부터 싣는다). */
  private readonly baseRoots = new Set<string>()
  /** git 회차 시작 순번(CORR-43) — 허브 전체에서 늘기만 한다(구독을 다시 만들어도 되돌아가지 않는다). */
  private roundSeq = 0
  /** 계측(E4ⓓ·E4ⓕ) — 렌더러로 민 변경 이벤트 수·감시 프로세스가 버린 제외 경로 이벤트 수(마지막 배치 기준 누계). */
  readonly counters = { pushedChanged: 0, pushedOverflow: 0, pushedGit: 0, excludedSeen: 0, childStarts: 0, childExits: 0, gapChecks: 0, gapChangedDirs: 0, watchErrors: 0, baseRuns: 0, linesRuns: 0 }

  constructor(private readonly deps: ExplorerHubDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  status(): { childPid: number | null; subscriptions: string[]; restartsInWindow: number; stopped: boolean; counters: ExplorerHub['counters'] } {
    return { childPid: this.childPid, subscriptions: [...this.subs.keys()], restartsInWindow: this.restarts.length, stopped: this.stopped, counters: { ...this.counters } }
  }

  private ensureChild(): WatcherChild | null {
    this.clearIdle()
    if (this.child !== null) return this.child
    if (this.stopped) return null
    const child = this.deps.fork()
    this.child = child
    this.childPid = child.pid ?? null
    this.counters.childStarts += 1
    this.deps.log('explorer.watch.start', { pid: this.childPid })
    child.on('message', (message) => {
      if (this.child === child) this.onChildMessage(message)
    })
    child.on('exit', (code) => this.onChildExit(child, code))
    // 새 프로세스는 지금 구독 전부를 감시한다(장애 뒤 재기동 대기 중에 새 구독이 와서 먼저 띄워도 기존 구독을 잃지 않는다).
    this.clearRestart()
    for (const sub of this.subs.values()) child.postMessage({ type: 'watch', id: sub.root, path: sub.realRoot })
    return child
  }

  private onChildMessage(message: unknown): void {
    if (typeof message !== 'object' || message === null || !('type' in message)) return
    if (message.type === 'batch' && 'id' in message && typeof message.id === 'string') {
      const sub = this.subs.get(message.id)
      if (sub === undefined) return
      if ('excluded' in message && typeof message.excluded === 'number') this.counters.excludedSeen = message.excluded
      if ('kind' in message && message.kind === 'overflow') {
        this.counters.pushedOverflow += 1
        this.deps.push({ kind: 'overflow', root: sub.root })
      } else if ('dirs' in message && Array.isArray(message.dirs)) {
        const dirs = message.dirs.filter((dir): dir is string => typeof dir === 'string')
        this.counters.pushedChanged += 1
        this.deps.push({ kind: 'changed', root: sub.root, dirs })
      }
      this.scheduleGit(sub)
      return
    }
    if (message.type === 'watching' && 'id' in message && typeof message.id === 'string') {
      // 감시가 실제로 붙었다(처음·늦게·재기동 뒤 모두 같은 길). 감시가 없던 동안 바뀐 폴더만 stat 으로 가려 민다.
      const sub = this.subs.get(message.id)
      if (sub === undefined) return
      this.watchEpoch.set(sub.root, (this.watchEpoch.get(sub.root) ?? 0) + 1)
      void this.gapCheck(sub)
      this.scheduleGit(sub)
      return
    }
    if (message.type === 'ready' && 'pid' in message && typeof message.pid === 'number') {
      this.childPid = message.pid
      this.deps.log('explorer.watch.ready', { pid: message.pid })
      return
    }
    if (message.type === 'error') {
      // 감시 시작·유지 오류 — 기다리는 것이 없으므로 목록·git 은 그대로 가고, 변경 반영은 렌더러 안전망(10 s)이 맡는다.
      this.counters.watchErrors += 1
      this.deps.log('explorer.watch.error', { message: JSON.stringify(message).slice(0, 300) })
    }
  }

  private onChildExit(child: WatcherChild, code: unknown): void {
    if (this.child !== child) {
      // 일부러 끈(stopChild) 프로세스의 늦은 exit — 장애가 아니다.
      this.deps.log('explorer.watch.exit', { pid: child.pid ?? null, code: typeof code === 'number' ? code : String(code), stopped: true })
      return
    }
    const pid = this.childPid
    this.child = null
    this.childPid = null
    this.counters.childExits += 1
    this.deps.log('explorer.watch.exit', { pid, code: typeof code === 'number' ? code : String(code), subscriptions: this.subs.size, disposing: this.stopped })
    if (this.stopped || this.subs.size === 0) return
    const now = this.now()
    this.restarts = this.restarts.filter((at) => now - at < RESTART_WINDOW_MS)
    if (this.restarts.length >= RESTART_MAX) {
      this.deps.log('explorer.watch.gave_up', { restarts: this.restarts.length, windowMs: RESTART_WINDOW_MS })
      return
    }
    this.restarts.push(now)
    this.clearRestart()
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      if (this.stopped || this.subs.size === 0) return
      if (this.ensureChild() === null) return
      this.deps.log('explorer.watch.restarted', { pid: this.childPid, subscriptions: this.subs.size })
    }, RESTART_DELAY_MS)
  }

  private clearIdle(): void {
    if (this.idleTimer !== null) clearTimeout(this.idleTimer)
    this.idleTimer = null
  }

  /** 목록 읽기(렌더러 `explorerList` 의 main 입구) — 결과의 논리 경로·실경로·도장을 적어 둔다. */
  async list(input: { roots: readonly string[]; root: unknown; rel: unknown }): ReturnType<typeof listDir> {
    const root = input.root
    const epoch = typeof root === 'string' ? (this.watchEpoch.get(root) ?? 0) : 0
    const result = await listDir(input)
    // 그 사이 닫힌 루트·dispose 면 적지 않는다(늦은 완료가 정리된 도장을 되살리지 않게).
    if (!result.ok || typeof root !== 'string' || result.stamp === '' || this.stopped || !this.deps.roots().includes(root)) return result
    const links = result.entries.flatMap((entry): ListedRecord['links'] => (entry.link === 'none' ? [] : [{ name: entry.name, sig: linkSig(entry) }]))
    const record: ListedRecord = { real: result.real, stamp: result.stamp, mapped: result.real, links }
    const records = this.listed.get(root) ?? new Map<string, ListedRecord>()
    records.set(result.dir, record)
    this.listed.set(root, records)
    // 감시 준비가 이 목록 읽기 중에 왔다 — 준비 때 대조에 이 결과가 없었으니 지금 대조한다(R4-A). 응답보다 push 가 먼저 가면 렌더러는 읽는 중 변경으로 본다.
    const sub = this.subs.get(root)
    if (sub !== undefined && (this.watchEpoch.get(root) ?? 0) !== epoch) await this.pushGap({ sub, entries: [[result.dir, record]], reason: 'late_list' })
    return result
  }

  /** 감시 시작 틈 맞추기 — 적어 둔 목록을 stat·realpath 만 해서 도장이나 논리 → 실경로 대응이 달라진 것을 `changed` 로 민다. 목록은 읽지 않는다. */
  private async gapCheck(sub: Subscription): Promise<void> {
    const records = this.listed.get(sub.root)
    this.counters.gapChecks += 1
    if (records === undefined || records.size === 0) return
    await this.pushGap({ sub, entries: [...records], reason: 'watching' })
  }

  /**
   * 대조 — 실경로 폴더의 도장이 다르면(없어진 것 포함) 그 실경로를, 논리 경로가 지금 다른 실경로로 풀리면(링크 대상 교체·삭제 — R4-B) 그 논리 경로를 민다.
   * 렌더러는 변경 폴더를 논리 경로·실경로 둘 다로 맞춘다. 대응이 바뀐 논리 경로의 자손은 빼고 민다 — 렌더러가 부모의 실경로 변화로 자손을 무효화한다(R3-B).
   * 목록의 링크 항목을 다시 풀어 상태가 다르면 그 목록의 실경로를 민다 — 렌더러가 그 행을 담은 목록을 다시 읽는다(R5-A·R6-B).
   * 민 기록은 지금 값으로 바꾼다(R6-A) — 렌더러가 이미 버린 목록은 다시 읽히지 않으니, 그대로 두면 감시 재개마다 같은 변화를 민다.
   */
  private async pushGap(input: { sub: Subscription; entries: [string, ListedRecord][]; reason: string }): Promise<void> {
    const { sub } = input
    const stampChanged = new Set<string>()
    const remapped: string[] = []
    const linkChanged = new Set<string>()
    const advance: (() => void)[] = []
    // 이번 대조 안에서만 시스템 호출을 나눠 쓴다(R7-A).
    const memo = newLinkMemo()
    for (const [rel, record] of input.entries) {
      const dirAbs = record.real === '' ? sub.realRoot : path.join(sub.realRoot, ...record.real.split('/'))
      const links = await Promise.all(record.links.map(async (link) => ({ name: link.name, sig: linkSig(await linkEntry({ realRoot: sub.realRoot, dir: dirAbs, name: link.name, memo })) })))
      const linksMoved = links.some((link, index) => link.sig !== record.links[index]?.sig)
      if (linksMoved) linkChanged.add(record.real)
      const stamp = (await dirStamp(dirAbs))?.stamp ?? ''
      if (stamp !== record.stamp) stampChanged.add(record.real)
      const confined = await confine({ roots: this.deps.roots(), root: sub.root, rel })
      const mapped = confined.ok ? path.relative(confined.realRoot, confined.abs).split(path.sep).join('/') : null
      if (mapped !== record.mapped) remapped.push(rel)
      if (linksMoved || stamp !== record.stamp || mapped !== record.mapped)
        advance.push(() => {
          record.stamp = stamp
          record.mapped = mapped
          record.links = links
        })
    }
    const topRemapped = remapped.filter((rel) => !remapped.some((other) => other !== rel && (other === '' || rel.startsWith(`${other}/`))))
    const dirs = [...new Set([...stampChanged, ...topRemapped, ...linkChanged])]
    if (this.subs.get(sub.root) !== sub || dirs.length === 0) return
    for (const apply of advance) apply()
    this.counters.gapChangedDirs += dirs.length
    this.counters.pushedChanged += 1
    this.deps.log('explorer.watch.gap', { root: sub.root, reason: input.reason, checked: input.entries.length, changed: stampChanged.size, remapped: topRemapped.length, links: linkChanged.size })
    this.deps.push({ kind: 'changed', root: sub.root, dirs })
  }

  private clearRestart(): void {
    if (this.restartTimer !== null) clearTimeout(this.restartTimer)
    this.restartTimer = null
  }

  /** 지금도 이 세대의 구독을 원하는가 — await 뒤마다 본다. */
  private stillWanted(root: string, generation: number): boolean {
    return !this.stopped && this.wanted.get(root) === generation && this.deps.roots().includes(root)
  }

  /** 구독 — 루트는 열린 worktree 여야 한다(같은 가둠). 결과는 git 첫 상태 push 로 이어진다. */
  subscribe(root: unknown): Promise<SubscribeResult> {
    if (typeof root !== 'string') return Promise.resolve({ ok: false, code: 'not_worktree' })
    if (this.stopped) return Promise.resolve({ ok: false, code: 'stopped' })
    const existing = this.subs.get(root)
    if (existing !== undefined) {
      this.scheduleGit(existing, 0)
      return Promise.resolve({ ok: true })
    }
    const inFlight = this.pending.get(root)
    if (inFlight !== undefined) {
      // 같은 루트 동시 구독 — 하나로 합친다. 그 사이 해제가 있었으면 다시 원한다고 적는다.
      this.wanted.set(root, inFlight.generation)
      return inFlight.promise
    }
    this.generation += 1
    const generation = this.generation
    this.wanted.set(root, generation)
    const promise = this.establish(root, generation).finally(() => {
      if (this.pending.get(root)?.generation === generation) this.pending.delete(root)
    })
    this.pending.set(root, { generation, promise })
    return promise
  }

  private async establish(root: string, generation: number): Promise<SubscribeResult> {
    const confined = await confine({ roots: this.deps.roots(), root, rel: '' })
    if (!confined.ok) {
      if (this.wanted.get(root) === generation) this.wanted.delete(root)
      return { ok: false, code: confined.code }
    }
    if (!this.stillWanted(root, generation)) return { ok: false, code: 'cancelled' }
    const gitDir = await gitDirOf(confined.realRoot)
    if (!this.stillWanted(root, generation)) {
      this.deps.log('explorer.watch.subscribe_cancelled', { root })
      return { ok: false, code: 'cancelled' }
    }
    const sub: Subscription = { root, realRoot: confined.realRoot, gitDir, indexStamp: indexStamp(gitDir), gitTimer: null, gitLastAt: 0, gitFirstAt: null, gitRunning: false, gitAgain: false, baseRunning: false, baseNext: null, workingLines: { running: false, next: null }, baseLines: { running: false, next: null }, untrackedCache: new Map() }
    this.subs.set(root, sub)
    if (this.child === null) this.ensureChild()
    else {
      this.clearIdle()
      this.child.postMessage({ type: 'watch', id: root, path: confined.realRoot })
    }
    this.deps.log('explorer.watch.subscribe', { root, subscriptions: this.subs.size, gitDir })
    this.ensureIndexPoll()
    this.scheduleGit(sub, 0)
    return { ok: true }
  }

  unsubscribe(root: unknown): void {
    if (typeof root !== 'string') return
    this.wanted.delete(root)
    const sub = this.subs.get(root)
    if (sub === undefined) return
    if (sub.gitTimer !== null) clearTimeout(sub.gitTimer)
    this.subs.delete(root)
    this.child?.postMessage({ type: 'unwatch', id: root })
    this.deps.log('explorer.watch.unsubscribe', { root, subscriptions: this.subs.size })
    if (this.subs.size === 0) {
      if (this.indexTimer !== null) clearInterval(this.indexTimer)
      this.indexTimer = null
      this.clearRestart()
      this.clearIdle()
      this.idleTimer = setTimeout(() => {
        this.idleTimer = null
        if (this.subs.size === 0) this.stopChild('idle')
      }, IDLE_STOP_MS)
    }
  }

  /** 열린 worktree 가 아닌 구독을 푼다 — 트리가 바뀔 때마다 부른다. */
  prune(): void {
    const roots = this.deps.roots()
    for (const root of new Set([...this.subs.keys(), ...this.wanted.keys()])) if (!roots.includes(root)) this.unsubscribe(root)
    for (const root of [...this.listed.keys()]) if (!roots.includes(root)) this.listed.delete(root)
    for (const root of [...this.watchEpoch.keys()]) if (!roots.includes(root)) this.watchEpoch.delete(root)
    for (const root of [...this.baseRoots]) if (!roots.includes(root)) this.baseRoots.delete(root)
  }

  /** base 대비 켜기·끄기(LIFE-830) — 열린 worktree 루트만. 켜면 그 루트를 바로 다시 읽어 `base` 를 싣는다. */
  setBaseMode({ root, on }: { root: unknown; on: unknown }): void {
    if (typeof root !== 'string' || this.stopped) return
    if (on !== true) {
      this.baseRoots.delete(root)
      return
    }
    if (!this.deps.roots().includes(root)) return
    this.baseRoots.add(root)
    const sub = this.subs.get(root)
    if (sub !== undefined) this.scheduleGit(sub, 0)
  }

  /** 렌더러 안전망·새로고침 — git 상태를 바로 다시 읽는다. */
  refreshGit(root: unknown): void {
    if (typeof root !== 'string') return
    const sub = this.subs.get(root)
    if (sub !== undefined) this.scheduleGit(sub, 0)
  }

  /** E4ⓖ 장애 주입(계측 소켓 전용). */
  injectCrash(): boolean {
    if (this.child === null) return false
    this.child.postMessage({ type: 'crash' })
    return true
  }

  dispose(): void {
    this.stopped = true
    this.wanted.clear()
    this.clearRestart()
    this.clearIdle()
    this.listed.clear()
    this.watchEpoch.clear()
    this.baseRoots.clear()
    for (const sub of this.subs.values()) if (sub.gitTimer !== null) clearTimeout(sub.gitTimer)
    this.subs.clear()
    if (this.indexTimer !== null) clearInterval(this.indexTimer)
    this.indexTimer = null
    this.stopChild('dispose')
  }

  private stopChild(reason: string): void {
    if (this.subs.size === 0) {
      if (this.indexTimer !== null) clearInterval(this.indexTimer)
      this.indexTimer = null
      this.clearRestart()
    }
    const child = this.child
    if (child === null) return
    // 구독 0 이면 프로세스도 끝낸다(감시 자원 0 — E4ⓕ). 먼저 놓아 두므로 늦게 오는 exit 는 장애로 안 센다.
    this.deps.log('explorer.watch.stop', { pid: this.childPid, reason })
    this.child = null
    this.childPid = null
    child.kill()
  }

  private ensureIndexPoll(): void {
    if (this.indexTimer !== null) return
    this.indexTimer = setInterval(() => {
      for (const sub of this.subs.values()) {
        const stamp = indexStamp(sub.gitDir)
        if (stamp !== sub.indexStamp) {
          sub.indexStamp = stamp
          this.scheduleGit(sub, 0)
        }
      }
    }, INDEX_POLL_MS)
    this.indexTimer.unref?.()
  }

  private scheduleGit(sub: Subscription, delay = GIT_DEBOUNCE_MS): void {
    const now = this.now()
    if (sub.gitFirstAt === null) sub.gitFirstAt = now
    if (sub.gitRunning) {
      sub.gitAgain = true
      return
    }
    if (sub.gitTimer !== null) clearTimeout(sub.gitTimer)
    const earliest = Math.max(now + delay, sub.gitLastAt + GIT_MIN_INTERVAL_MS)
    const at = Math.min(earliest, sub.gitFirstAt + GIT_MAX_WAIT_MS)
    sub.gitTimer = setTimeout(() => void this.runGit(sub), Math.max(0, at - now))
  }

  /**
   * base 대비 한 회차 — 같은 status 출력의 추적 안 함을 합친다. 로그 한 줄(B6 — 모드가 아닐 때 0 회인지 이 줄로 센다).
   * 재료·git 어디서 던져도 `ok:false git_error` 로 내린다(수정 r1 A7 — 예외가 회차를 끊어 `gitRunning` 을 남기지 않게).
   */
  private async runBase(sub: Subscription, status: readonly ScmChange[]): Promise<ScmBasePush> {
    const startedAt = this.now()
    let base: ScmBasePush
    try {
      const inputs = this.deps.baseInputs?.(sub.root) ?? { parent: null, baseRef: null }
      const run = this.deps.baseRun?.(sub.realRoot) ?? gitRunner(sub.realRoot)
      base = await computeScmBase({ run, realRoot: sub.realRoot, status, limit: SCM_STATUS_LIMIT, log: (event, data) => this.deps.log(event, { root: sub.root, ...data }), ...inputs })
    } catch (error) {
      base = { ok: false, reason: 'git_error', error: String(error).slice(0, 300) }
    }
    this.counters.baseRuns += 1
    this.deps.log('explorer.scm_base', { root: sub.root, ms: this.now() - startedAt, ok: base.ok, reason: base.ok ? null : base.reason, source: base.ok ? base.info.source : null, changes: base.ok ? base.total : 0 })
    return base
  }

  private async runGit(sub: Subscription): Promise<void> {
    sub.gitTimer = null
    if (this.subs.get(sub.root) !== sub) return
    sub.gitRunning = true
    sub.gitFirstAt = null
    sub.gitLastAt = this.now()
    this.roundSeq += 1
    const seq = this.roundSeq
    try {
      const startedAt = this.now()
      const outcome = await runGitStatus(sub.realRoot)
      if (this.subs.get(sub.root) !== sub) return
      this.counters.pushedGit += 1
      this.deps.log('explorer.git', { root: sub.root, ms: this.now() - startedAt, ok: outcome.error === null, marks: outcome.git?.marks.length ?? 0, ignored: outcome.git?.ignored.length ?? 0, changes: outcome.changes?.length ?? 0 })
      // 작업 트리·탐색기 push 가 먼저 — base 계산·줄 수를 기다리지 않는다(수정 r1 A6, CORR-43 C5).
      const scm = scmPushOf(outcome.changes)
      this.deps.push({ kind: 'git', root: sub.root, git: outcome.git, error: outcome.error, ...scm, seq })
      if (outcome.changes !== null && this.baseRoots.has(sub.root)) this.requestBase(sub, { seq, status: outcome.changes })
      // status 가 실패한 회차는 목록이 없다(오류 안내) — 줄 수도 부르지 않는다.
      if (scm.changes !== undefined) this.requestLines({ slot: sub.workingLines, job: { seq, changes: scm.changes, total: scm.changesTotal ?? scm.changes.length }, drain: () => this.drainWorkingLines(sub) })
    } finally {
      // status 가 끝나면 회차를 푼다 — 다음 status 는 base 계산을 기다리지 않는다(수정 r2 B-1). 어느 경로로 끝나든 푼다(수정 r1 A7).
      sub.gitRunning = false
      if (sub.gitAgain && this.subs.get(sub.root) === sub) {
        sub.gitAgain = false
        this.scheduleGit(sub)
      }
    }
  }

  /** base 대비 요청 — 도는 중이면 최신 status 하나만 남겨 두고, 아니면 바로 돈다(수정 r2 B-1). */
  private requestBase(sub: Subscription, next: { seq: number; status: readonly ScmChange[] }): void {
    sub.baseNext = next
    if (!sub.baseRunning) void this.drainBase(sub)
  }

  /**
   * base 대비 한 칸 직렬 — 같은 루트에서 겹쳐 돌지 않고, 결과는 요청 순서대로 push 한다(낡은 결과가 새 결과 뒤에 오지 않는다).
   * 그 사이 구독이 바뀌었거나 base 대비를 껐으면 싣지 않는다(렌더러가 작업 트리 모드로 돌아갔다). `runBase` 는 던지지 않는다(A7).
   */
  private async drainBase(sub: Subscription): Promise<void> {
    sub.baseRunning = true
    try {
      while (sub.baseNext !== null) {
        const { seq, status } = sub.baseNext
        sub.baseNext = null
        if (this.subs.get(sub.root) !== sub || !this.baseRoots.has(sub.root)) continue
        const base = await this.runBase(sub, status)
        if (this.subs.get(sub.root) !== sub || !this.baseRoots.has(sub.root)) continue
        this.deps.push({ kind: 'scmBase', root: sub.root, base, seq })
        // 줄 수는 base 목록 push 뒤 따로 — 다음 base 목록이 이 줄 수를 기다리지 않는다(C5). 목록을 못 만든 회차는 그릴 행이 없다.
        if (base.ok) this.requestLines({ slot: sub.baseLines, job: { seq, mergeBase: base.info.mergeBase, changes: base.changes, total: base.total }, drain: () => this.drainBaseLines(sub) })
      }
    } finally {
      sub.baseRunning = false
    }
  }

  private requestLines<T>(input: { slot: Slot<T>; job: T; drain: () => Promise<void> }): void {
    input.slot.next = input.job
    if (!input.slot.running) void input.drain()
  }

  private linesRun(sub: Subscription): GitRun {
    return this.deps.linesRun?.(sub.realRoot) ?? gitRunner(sub.realRoot)
  }

  /** 줄 수 한 칸 직렬 — 최신 요청만 돌고, 구독이 바뀌었으면 싣지 않는다. 계산은 던지지 않는다(실패는 값). 로그 한 줄(C5 — 계산 시간). */
  private async drainLines<T extends { seq: number }>(input: { sub: Subscription; slot: Slot<T>; source: 'working' | 'base'; compute: (job: T) => Promise<ScmLinesResult>; still: () => boolean }): Promise<void> {
    const { sub, slot } = input
    slot.running = true
    try {
      while (slot.next !== null) {
        const job = slot.next
        slot.next = null
        if (!input.still()) continue
        const startedAt = this.now()
        const result = await input.compute(job)
        this.counters.linesRuns += 1
        this.deps.log('explorer.scm_lines', { root: sub.root, source: input.source, seq: job.seq, ms: this.now() - startedAt, ok: result.lines.ok, reason: result.lines.ok ? null : result.lines.reason, entries: result.lines.ok ? result.lines.entries.length : 0, git: result.gitCalls, files: result.files })
        if (input.still()) this.deps.push({ kind: 'scmLines', root: sub.root, source: input.source, seq: job.seq, lines: result.lines })
      }
    } finally {
      slot.running = false
    }
  }

  private drainWorkingLines(sub: Subscription): Promise<void> {
    return this.drainLines({
      sub,
      slot: sub.workingLines,
      source: 'working',
      still: () => this.subs.get(sub.root) === sub,
      compute: (job) => computeWorkingLines({ run: this.linesRun(sub), realRoot: sub.realRoot, changes: job.changes, total: job.total, limit: SCM_STATUS_LIMIT, cache: sub.untrackedCache }),
    })
  }

  private drainBaseLines(sub: Subscription): Promise<void> {
    return this.drainLines({
      sub,
      slot: sub.baseLines,
      source: 'base',
      still: () => this.subs.get(sub.root) === sub && this.baseRoots.has(sub.root),
      compute: (job) => computeBaseLines({ run: this.linesRun(sub), realRoot: sub.realRoot, mergeBase: job.mergeBase, changes: job.changes, total: job.total, limit: SCM_STATUS_LIMIT, cache: sub.untrackedCache }),
    })
  }

  /** 렌더러 문서가 새로 실리거나(다시 불러오기) 죽었다 — 켜 둔 base 대비를 다 끈다(수정 r1 A5). 새 렌더러가 필요하면 다시 켠다. */
  clearBaseModes(): void {
    this.baseRoots.clear()
  }
}

/** fix r1 R1-05 — 소스 제어가 그리는 것은 상한까지라 push 에는 상한 + 1 개만(넘친다는 표시), 안내용 전체 개수는 따로. 탐색기 `git` 은 그대로 전량. */
export function scmPushOf(changes: readonly ScmChange[] | null): { changes?: ScmChange[]; changesTotal?: number } {
  return changes === null ? {} : { changes: changes.slice(0, SCM_STATUS_LIMIT + 1), changesTotal: changes.length }
}

/**
 * 탐색기의 git 조회 — 시험이 실제 argv 를 고정한다(LIFE-672). 같은 출력에서 소스 제어 분류(`changes`, LIFE-683)도 만든다 — git 은 루트당 한 벌(S8).
 */
export function runGitStatus(cwd: string): Promise<{ git: GitSnapshotWire | null; error: string | null; changes: ScmChange[] | null }> {
  return new Promise((resolve) => {
    execFile('git', ['-C', cwd, ...GIT_STATUS_ARGS], { timeout: 15_000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
      if (error !== null) resolve({ git: null, error: String(error).slice(0, 300), changes: null })
      else resolve({ git: toWire(parsePorcelainV2(stdout)), error: null, changes: parseScmChanges(stdout) })
    })
  })
}

function gitDirOf(cwd: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('git', ['-C', cwd, 'rev-parse', '--absolute-git-dir'], { timeout: 5_000 }, (error, stdout) => resolve(error === null ? stdout.trim() : null))
  })
}

/**
 * 인덱스·ref 쪽 도장 — 바뀌면 git 을 다시 본다(`git add`·commit·checkout·`reset --soft`). gitdir 의 index·HEAD(내용 포함) +
 * HEAD 가 가리키는 ref 의 loose 파일(gitdir 쪽과 공용 gitdir 쪽 둘 다 — linked worktree 는 `commondir` 로 공용 gitdir 을 찾는다) + `packed-refs`.
 */
export function indexStamp(gitDir: string | null): string {
  if (gitDir === null) return ''
  const one = (file: string): string => {
    try {
      const stat = fs.statSync(file)
      return `${stat.mtimeMs}:${stat.size}:${stat.ino}`
    } catch {
      return '-'
    }
  }
  const read = (file: string): string => {
    try {
      return fs.readFileSync(file, 'utf8').trim()
    } catch {
      return ''
    }
  }
  const commondirText = read(path.join(gitDir, 'commondir'))
  const commonDir = commondirText === '' ? gitDir : path.resolve(gitDir, commondirText)
  const head = read(path.join(gitDir, 'HEAD'))
  const ref = head.startsWith('ref: ') ? head.slice(5).trim() : null
  const refStamp = ref === null || ref.includes('..') ? '' : `${one(path.join(gitDir, ref))}|${one(path.join(commonDir, ref))}`
  return [one(path.join(gitDir, 'index')), one(path.join(gitDir, 'HEAD')), head, refStamp, one(path.join(commonDir, 'packed-refs'))].join('|')
}
