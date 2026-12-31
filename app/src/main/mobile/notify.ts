// 폰 알림 통로 (LIFE-855 — LIFE-514 C) — 렌더러가 낸 사건 결정을 받아 거르고, 인증된 연결로 서버→폰 `notify` 를 보낸다. 정본 설명은 `SURFACE.md` 「폰 알림」.
//
// - **판정하지 않는다**(묶음 K1) — 완료·입력 대기·실패를 상태에서 다시 세지 않는다. 받은 결정의 사유로만 거른다(`phoneFollows`, Q4).
// - 기기별 필터(Q3)는 **보낼 때 그 기기 값으로** 건다 — 「입력 필요일 때만」 · 「자리 비움일 때만」.
//   자리 비움은 보낼 때마다 새로 잰다(캐시 없음 — coding.md). 측정 실패·모름이면 막지 않는다(Q2).
// - 재접속 다시 보내기(Q5): 메모리 버퍼(최근 50건·1시간)에 `epoch`(이 허브가 만들어진 기동)+단조 `seq` 로 둔다.
//   폰이 `since` = 마지막으로 받은 `(epoch, seq)` 로 구독하면 그 뒤 것만 `notify.replay` 한 건으로 보낸다. epoch 가 다르면(맥 앱 재기동) 0건.
//   1건 그대로·2건 이상 요약은 폰이 고른다(폰이 이미 울린 `id` 를 빼야 셀 수 있다).
//   **연결된 채 기기 필터가 거른 사건은 그 기기의 「놓친 것」이 아니다**(리뷰 r1 지적 1) — 허브가 기기별로 거른 seq 를 기억하고 다시 보내기에서 뺀다.
//   보낸 사건은 기억하지 않는다 — 반쯤 열린 연결로 보내고 폰이 못 받은 것은 폰 워터마크가 그대로라 다시 보내야 한다.
//   이 기억은 허브 메모리뿐이다 — 맥 앱 재기동이면 epoch 가 바뀌어 다시 보내기 자체가 0, 폰 장부가 사라지면 `since` 가 없어 0.
// - **받을 수 있는 폰만**(CORR-75 — 묶음 D4): 결정에 `requires`(개인 에이전트 사건 = `agents`)가 있으면 그 이름을 `hello.client.accepts` 에 실은
//   연결에만 보낸다 — 실시간·다시 보내기 둘 다. 이름이 없는 연결(옛 폰)에는 그 사건이 없는 것과 같다(「놓친 것」 도 아니다). 레포 사건은 지금처럼 모든 연결에.
// - **electron 을 모른다** — 자리 비움 측정·시계는 주입받는다.
import { randomUUID } from 'node:crypto'
import { isRecord } from '../../shared/json.js'
import { phoneFollows, readPhoneAccept, type PhoneAccept, type PhoneNotifyDecision, type PhoneNotifyEvent, type PhoneNotifyFilter } from '../../shared/phone-notify.js'

/** 다시 보내기 버퍼 상한 — 개수. */
export const NOTIFY_BUFFER_LIMIT = 50
/** 다시 보내기 버퍼 상한 — 나이(ms). */
export const NOTIFY_BUFFER_MAX_AGE_MS = 60 * 60 * 1000
/** 자리 비움 유휴 기준(초) — orca 그대로(Q2). `powerMonitor.getSystemIdleState` 의 인자. */
export const AWAY_IDLE_SECONDS = 180

/** `powerMonitor.getSystemIdleState` 의 값과 같다. */
export type AwayState = 'active' | 'idle' | 'locked' | 'unknown'

/** 폰이 받은 마지막 위치 — 구독 때 준다. */
export type NotifyWatermark = { epoch: string; seq: number }

/** `requires` = 받을 연결이 실어야 하는 이름(없으면 null — 모든 연결). */
type Buffered = { seq: number; storedAt: number; event: PhoneNotifyEvent; requires: PhoneAccept | null }

/** 기기 필터가 이 사건을 보내나 (C3·C4). away = 보내는 순간 잰 값. `idle`·`locked`·`unknown`(측정 실패 포함) 은 막지 않는다. */
export function deviceAllows(input: { event: Pick<PhoneNotifyEvent, 'kind'>; filter: PhoneNotifyFilter; away: AwayState }): boolean {
  if (input.filter.inputOnly && input.event.kind !== 'input') return false
  if (input.filter.awayOnly && input.away === 'active') return false
  return true
}

/** `hello.client.accepts` 원소 수 상한 — 넘으면 모양 틀림(빈 목록). */
const CLIENT_ACCEPTS_MAX = 32

/**
 * `hello.client.accepts`·`pair.client.accepts`(CORR-72 규칙 · CORR-75 구현 · H6+) — 폰이 받을 수 있다고 알린 서버 → 폰 묶음 이름 중 아는 것.
 * `client` 가 객체가 아니거나 `accepts` 가 없거나 모양이 틀리면(배열 아님·문자열 아닌 원소·상한 넘음) **빈 목록** — 연결은 그대로 받는다(P3).
 * 정본 표 `SURFACE.md` 「폰이 받는 것 알리기」.
 */
export function readClientAccepts(client: unknown): ReadonlySet<PhoneAccept> {
  const accepts = isRecord(client) ? client['accepts'] : undefined
  if (!Array.isArray(accepts) || accepts.length > CLIENT_ACCEPTS_MAX || !accepts.every((item) => typeof item === 'string')) return new Set()
  return new Set(accepts.flatMap((item) => readPhoneAccept(item) ?? []))
}

/** 그 연결이 이 사건을 받을 수 있나 — `requires` 가 없으면(레포 사건) 늘 받는다. */
export function connectionAccepts(input: { requires: PhoneAccept | null; accepts: ReadonlySet<PhoneAccept> }): boolean {
  return input.requires === null || input.accepts.has(input.requires)
}

/** 측정 — 던지면 `unknown`(막지 않는다). */
export function measureAway(read: () => AwayState): AwayState {
  try {
    return read()
  } catch {
    return 'unknown'
  }
}

/** 버퍼에서 `since` 뒤의 것 — 같은 epoch 일 때만. `since` 가 없으면(처음 구독) 다시 보내지 않는다. */
export function missedSince(input: { buffer: readonly Buffered[]; epoch: string; since: NotifyWatermark | null }): Buffered[] {
  const since = input.since
  if (since === null || since.epoch !== input.epoch) return []
  return input.buffer.filter((entry) => entry.seq > since.seq)
}

type Sink = { device: string; accepts: ReadonlySet<PhoneAccept>; send: (text: string) => void }

export type NotifySource = {
  /** `accepts` = 그 연결의 `hello`/`pair` `client.accepts`(`readClientAccepts`) — 없으면 빈 목록(옛 폰). */
  subscribe(input: { device: string; since: NotifyWatermark | null; accepts?: ReadonlySet<PhoneAccept>; sink: (text: string) => void }): () => void
  setFilter(input: { device: string; filter: PhoneNotifyFilter }): { ok: boolean; filter: PhoneNotifyFilter }
}

export type NotifyHubDeps = {
  filterOf: (device: string) => PhoneNotifyFilter
  saveFilter: (input: { device: string; filter: PhoneNotifyFilter }) => boolean
  /** 자리 비움 측정 — 보낼 때마다 부른다. 던져도 된다(`unknown`). */
  away: () => AwayState
  log: (tag: string, fields?: Record<string, unknown>) => void
  now?: () => number
  /** 시험만 고정한다. */
  epoch?: string
}

export class NotifyHub implements NotifySource {
  readonly epoch: string
  private seq = 0
  private buffer: Buffered[] = []
  private readonly sinks = new Set<Sink>()
  /** 기기 → 구독 중에 기기 필터가 거른 seq(버퍼에 남은 것만). */
  private readonly filtered = new Map<string, Set<number>>()
  private readonly deps: NotifyHubDeps

  constructor(deps: NotifyHubDeps) {
    this.deps = deps
    this.epoch = deps.epoch ?? randomUUID()
  }

  /** 렌더러 결정 하나 — 폰이 따르는 사유면 버퍼에 넣고 지금 구독 중인 기기마다 그 기기 필터로 보낸다. 보낸 기기 수(관측용). */
  publish(decision: PhoneNotifyDecision): number {
    if (!phoneFollows(decision.decision)) {
      this.deps.log('mobile.notify_skip', { id: decision.id, reason: decision.decision })
      return 0
    }
    const now = this.now()
    this.prune(now)
    // 같은 사건 재도착 — 이미 버퍼에 있으면 다시 울리지 않는다(폰도 id 로 거른다).
    if (this.buffer.some((entry) => entry.event.id === decision.id)) return 0
    const event: PhoneNotifyEvent = { id: decision.id, kind: decision.kind, wait: decision.wait, at: decision.at, channel: decision.channel, worktree: decision.worktree, title: decision.title }
    this.seq += 1
    const requires = decision.requires ?? null
    const entry: Buffered = { seq: this.seq, storedAt: now, event, requires }
    this.buffer.push(entry)
    if (this.buffer.length > NOTIFY_BUFFER_LIMIT) {
      this.buffer = this.buffer.slice(-NOTIFY_BUFFER_LIMIT)
      this.trimFiltered()
    }
    let sent = 0
    for (const sink of [...this.sinks]) {
      if (!connectionAccepts({ requires, accepts: sink.accepts })) continue
      const away = measureAway(this.deps.away)
      if (!deviceAllows({ event, filter: this.deps.filterOf(sink.device), away })) {
        this.markFiltered({ device: sink.device, seq: entry.seq })
        continue
      }
      sink.send(JSON.stringify({ type: 'notify', epoch: this.epoch, seq: entry.seq, event }))
      sent += 1
    }
    this.deps.log('mobile.notify', { id: event.id, kind: event.kind, seq: entry.seq, devices: sent })
    return sent
  }

  /**
   * 구독 — `since` 뒤의 놓친 것을 `notify.replay` 한 건으로(0건이어도 보낸다 — 폰이 지금 epoch·seq 를 워터마크로 삼는다), 그 뒤 실시간.
   * 같은 동기 구간에서 붙이므로 다시 보내기와 실시간 사이에 빠지는 사건이 없다.
   */
  subscribe(input: { device: string; since: NotifyWatermark | null; accepts?: ReadonlySet<PhoneAccept>; sink: (text: string) => void }): () => void {
    this.prune(this.now())
    const filter = this.deps.filterOf(input.device)
    const skipped = this.filtered.get(input.device)
    const accepts = input.accepts ?? new Set<PhoneAccept>()
    const missed = missedSince({ buffer: this.buffer, epoch: this.epoch, since: input.since }).filter((entry) => (skipped === undefined || !skipped.has(entry.seq)) && connectionAccepts({ requires: entry.requires, accepts }))
    const away = missed.length === 0 ? 'unknown' : measureAway(this.deps.away)
    const events = missed.filter((entry) => deviceAllows({ event: entry.event, filter, away })).map((entry) => ({ seq: entry.seq, event: entry.event }))
    const sink: Sink = { device: input.device, accepts, send: input.sink }
    this.sinks.add(sink)
    input.sink(JSON.stringify({ type: 'notify.replay', epoch: this.epoch, seq: this.seq, events }))
    this.deps.log('mobile.notify_replay', { device: input.device, missed: missed.length, sent: events.length })
    return () => {
      this.sinks.delete(sink)
    }
  }

  /** 시험·관측용 — 그 기기에 대해 기억한 거른 seq 수. */
  filteredCount(device: string): number {
    return this.filtered.get(device)?.size ?? 0
  }

  /** 기기 필터 저장 — 실패면 저장된(이전) 값을 돌려준다. */
  setFilter(input: { device: string; filter: PhoneNotifyFilter }): { ok: boolean; filter: PhoneNotifyFilter } {
    const ok = this.deps.saveFilter(input)
    if (!ok) this.deps.log('mobile.notify_filter_failed', { device: input.device })
    return { ok, filter: this.deps.filterOf(input.device) }
  }

  private markFiltered(input: { device: string; seq: number }): void {
    const set = this.filtered.get(input.device) ?? new Set<number>()
    set.add(input.seq)
    this.filtered.set(input.device, set)
  }

  private prune(now: number): void {
    this.buffer = this.buffer.filter((entry) => now - entry.storedAt <= NOTIFY_BUFFER_MAX_AGE_MS)
    this.trimFiltered()
  }

  /** 버퍼에서 빠진 seq 는 잊는다 — 기기별 기억이 버퍼 크기를 넘지 않게. 빈 기기는 지운다. */
  private trimFiltered(): void {
    const oldest = this.buffer[0]?.seq ?? this.seq + 1
    for (const [device, set] of this.filtered) {
      for (const seq of set) if (seq < oldest) set.delete(seq)
      if (set.size === 0) this.filtered.delete(device)
    }
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }
}
