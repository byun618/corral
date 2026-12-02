// 폰 알림 (LIFE-855 — LIFE-514 C) — 맥이 보낸 사건을 로컬 알림 내용으로 바꾸고, 재접속 때 놓친 것을 고르고, 누름을 경로로 바꾼다.
// RN·Expo 를 모른다(단위 시험이 node 에서 돈다). 알림을 실제로 띄우는 것·권한·채널은 `runtime/notify.ts`.
//
// - 사건 정체 = 맥 `NotifyEvent.id` — 같은 id 는 두 번 울리지 않는다(실시간·다시 보내기 겹침 포함).
// - 다시 보내기: 맥이 준 `(epoch, seq)` 를 호스트별 워터마크로 적고 재인증 뒤 그 뒤만 받는다. 놓친 것 0 → 0 · 1 → 그 사건 · 2 이상 → 요약 1(누르면 목록).
// - 필터: 「자리 비움일 때만」·「입력 필요일 때만」 은 맥이 기기별로 건다(연결마다 `notify.filter` 로 다시 맞춘다). 「소리」·「배지」 는 폰이 채널로 건다 —
//   Android 채널 소리는 만든 뒤 바꿀 수 없어 소리 × 배지 네 채널을 둔다.
import type { ConnState, SessionEvent } from './connection'

export type NotifyKind = 'completed' | 'failed' | 'interrupted' | 'input'
export type NotifyWait = 'question' | 'permission' | 'login' | 'trust' | 'update' | 'other'

export type NotifyEvent = { id: string; kind: NotifyKind; wait: NotifyWait | null; at: number; channel: string; worktree: string; title: string }

export type NotifyMessage =
  | { type: 'notify'; epoch: string; seq: number; event: NotifyEvent }
  | { type: 'notify.replay'; epoch: string; seq: number; events: NotifyEvent[] }
  | { type: 'notify.filter'; ok: boolean; awayOnly: boolean; inputOnly: boolean }

const KINDS: readonly NotifyKind[] = ['completed', 'failed', 'interrupted', 'input']
const WAITS: readonly NotifyWait[] = ['question', 'permission', 'login', 'trust', 'update', 'other']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readEvent(value: unknown): NotifyEvent | null {
  if (!isRecord(value)) return null
  const kind = KINDS.find((item) => item === value.kind) ?? null
  const wait = value.wait === null ? null : WAITS.find((item) => item === value.wait)
  const { id, at, channel, worktree, title } = value
  if (typeof id !== 'string' || id.length === 0 || kind === null || wait === undefined || typeof at !== 'number' || !Number.isFinite(at)) return null
  if (typeof channel !== 'string' || channel.length === 0 || typeof worktree !== 'string' || typeof title !== 'string') return null
  return { id, kind, wait, at, channel, worktree, title }
}

const seqOf = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null)

/** 서버 프레임(이미 JSON 객체) → 알림 메시지. 모양이 틀리면 null(무시). 다시 보내기 안의 틀린 사건 하나는 그것만 버린다. */
export function parseNotifyMessage(value: Record<string, unknown>): NotifyMessage | null {
  switch (value.type) {
    case 'notify': {
      const seq = seqOf(value.seq)
      const event = readEvent(value.event)
      if (typeof value.epoch !== 'string' || seq === null || event === null) return null
      return { type: 'notify', epoch: value.epoch, seq, event }
    }
    case 'notify.replay': {
      const seq = seqOf(value.seq)
      if (typeof value.epoch !== 'string' || seq === null || !Array.isArray(value.events)) return null
      const events = value.events.flatMap((entry) => {
        const event = isRecord(entry) ? readEvent(entry.event) : null
        return event === null ? [] : [event]
      })
      return { type: 'notify.replay', epoch: value.epoch, seq, events }
    }
    case 'notify.filter':
      if (typeof value.ok !== 'boolean' || typeof value.awayOnly !== 'boolean' || typeof value.inputOnly !== 'boolean') return null
      return { type: 'notify.filter', ok: value.ok, awayOnly: value.awayOnly, inputOnly: value.inputOnly }
    default:
      return null
  }
}

// --- 설정 (Q3) ------------------------------------------------------------------------------------------------

export type NotifyPrefs = {
  /** 「자리 비움일 때만」 — 맥이 3분 유휴 또는 잠금. 맥이 건다. */
  awayOnly: boolean
  /** 「입력 필요일 때만」. 맥이 건다. */
  inputOnly: boolean
  /** 「소리」 — 폰 채널. */
  sound: boolean
  /** 「배지」 — 폰 채널 `showBadge`(런처 범위). */
  badge: boolean
}

export const DEFAULT_NOTIFY_PREFS: NotifyPrefs = { awayOnly: true, inputOnly: false, sound: true, badge: true }

// --- 채널 (소리 × 배지) ---------------------------------------------------------------------------------------

export type NotifyChannel = { id: string; name: string; sound: boolean; badge: boolean }

export const NOTIFY_CHANNELS: readonly NotifyChannel[] = [
  { id: 'corral-sound-badge', name: '알림 (소리·배지)', sound: true, badge: true },
  { id: 'corral-sound', name: '알림 (소리)', sound: true, badge: false },
  { id: 'corral-silent-badge', name: '알림 (무음·배지)', sound: false, badge: true },
  { id: 'corral-silent', name: '알림 (무음)', sound: false, badge: false },
]

export function channelOf(prefs: Pick<NotifyPrefs, 'sound' | 'badge'>): NotifyChannel {
  const found = NOTIFY_CHANNELS.find((channel) => channel.sound === prefs.sound && channel.badge === prefs.badge)
  if (found === undefined) throw new Error('알림 채널 표가 소리 × 배지 네 칸을 다 갖고 있지 않다')
  return found
}

// --- 알림 내용 (C7) -------------------------------------------------------------------------------------------

export const NOTIFY_KIND_TEXT: Record<NotifyKind, string> = {
  completed: '작업 완료',
  failed: '작업 실패',
  interrupted: '작업 중단',
  input: '나를 기다림',
}

export const NOTIFY_WAIT_TEXT: Record<NotifyWait, string> = {
  question: '질문',
  permission: '권한 승인',
  login: '로그인 필요',
  trust: '신뢰 확인',
  update: '업데이트 확인',
  other: '화면 확인 필요',
}

/** 누름이 읽는 데이터 — 사건이면 그 채널, 요약이면 목록. */
export type NotifyData = { corral: 'event'; channel: string } | { corral: 'summary' }

export type NotifyContent = { title: string; body: string; channelId: string; data: NotifyData }

/** 사건 → 알림 — 제목 = worktree 이름 · pane 제목, 본문 = 종류(+ 대기 종류). */
export function eventContent(input: { event: NotifyEvent; prefs: Pick<NotifyPrefs, 'sound' | 'badge'> }): NotifyContent {
  const { event } = input
  const name = event.worktree.length > 0 ? event.worktree : 'corral'
  const title = event.title.length > 0 ? `${name} · ${event.title}` : name
  const body = event.kind === 'input' ? `${NOTIFY_KIND_TEXT.input} — ${NOTIFY_WAIT_TEXT[event.wait ?? 'other']}` : NOTIFY_KIND_TEXT[event.kind]
  return { title, body, channelId: channelOf(input.prefs).id, data: { corral: 'event', channel: event.channel } }
}

export function summaryContent(input: { count: number; prefs: Pick<NotifyPrefs, 'sound' | 'badge'> }): NotifyContent {
  return { title: `놓친 알림 ${input.count}건`, body: '눌러서 목록을 봅니다', channelId: channelOf(input.prefs).id, data: { corral: 'summary' } }
}

// --- 누름 → 경로 (C8) -----------------------------------------------------------------------------------------

export type NotifyRoute = { pathname: '/channel/[id]'; params: { id: string } } | { pathname: '/home' }

/** 알림 데이터 → 갈 곳. 우리 알림이 아니면 null(아무 데도 가지 않는다). 세 진입(앱 살아 있음·백그라운드·콜드 스타트)이 이 함수 하나를 쓴다. */
export function routeOf(data: unknown): NotifyRoute | null {
  if (!isRecord(data)) return null
  if (data.corral === 'summary') return { pathname: '/home' }
  if (data.corral === 'event' && typeof data.channel === 'string' && data.channel.length > 0) return { pathname: '/channel/[id]', params: { id: data.channel } }
  return null
}

// --- 다시 보내기 (C6) -----------------------------------------------------------------------------------------

export type ReplayPlan = { kind: 'none' } | { kind: 'single'; event: NotifyEvent } | { kind: 'summary'; count: number }

/** 놓친 사건 중 이미 울린 id 를 빼고 — 0 → 없음 · 1 → 그 사건 · 2 이상 → 요약. */
export function replayPlan(input: { events: readonly NotifyEvent[]; seen: ReadonlySet<string> }): ReplayPlan {
  const fresh: NotifyEvent[] = []
  for (const event of input.events) if (!input.seen.has(event.id) && !fresh.some((other) => other.id === event.id)) fresh.push(event)
  const first = fresh[0]
  if (first === undefined) return { kind: 'none' }
  if (fresh.length === 1) return { kind: 'single', event: first }
  return { kind: 'summary', count: fresh.length }
}

// --- 권한 (C7) ------------------------------------------------------------------------------------------------

export type PermissionStatus = { granted: boolean; canAskAgain: boolean }

/** 권한 다음 행동 — 받았으면 granted, 묻지 않았고 물을 수 있으면 ask, 그 밖은 denied(다시 묻지 않는다 — 앱 안 안내 한 줄). */
export function permissionStep(input: { status: PermissionStatus; asked: boolean }): 'granted' | 'ask' | 'denied' {
  if (input.status.granted) return 'granted'
  if (!input.asked && input.status.canAskAgain) return 'ask'
  return 'denied'
}

// --- 장부 ---------------------------------------------------------------------------------------------------

/** 기억하는 울린 id 수 — 맥 버퍼(50건)보다 넉넉히. */
export const SEEN_CAPACITY = 200

export type Watermark = { epoch: string; seq: number }

export type NotifyLedger = {
  v: 1
  prefs: NotifyPrefs
  /** 권한을 한 번 물었나 — 거절 뒤 다시 묻지 않는다. */
  permissionAsked: boolean
  /** 호스트(페어링 주소) → 마지막으로 받은 위치. */
  watermarks: Record<string, Watermark>
  /** 울린 사건 id — 오래된 것부터 잊는다. */
  seen: string[]
}

export const EMPTY_NOTIFY_DATA: NotifyLedger = { v: 1, prefs: DEFAULT_NOTIFY_PREFS, permissionAsked: false, watermarks: {}, seen: [] }

export type NotifyFile = { load(): NotifyLedger | null; save(data: NotifyLedger): void }

/** 저장 파일 읽기 — 없는 칸은 기본값, 틀린 칸은 버린다. */
export function readNotifyData(value: unknown): NotifyLedger {
  if (!isRecord(value) || value.v !== 1) return { ...EMPTY_NOTIFY_DATA }
  const raw = isRecord(value.prefs) ? value.prefs : {}
  const flag = (key: keyof NotifyPrefs): boolean => (typeof raw[key] === 'boolean' ? raw[key] === true : DEFAULT_NOTIFY_PREFS[key])
  const prefs: NotifyPrefs = { awayOnly: flag('awayOnly'), inputOnly: flag('inputOnly'), sound: flag('sound'), badge: flag('badge') }
  const watermarks: Record<string, Watermark> = {}
  if (isRecord(value.watermarks)) {
    for (const [host, mark] of Object.entries(value.watermarks)) {
      if (isRecord(mark) && typeof mark.epoch === 'string' && seqOf(mark.seq) !== null) watermarks[host] = { epoch: mark.epoch, seq: Number(mark.seq) }
    }
  }
  const seen = Array.isArray(value.seen) ? value.seen.filter((id): id is string => typeof id === 'string').slice(-SEEN_CAPACITY) : []
  return { v: 1, prefs, permissionAsked: value.permissionAsked === true, watermarks, seen }
}

// --- 상태 ---------------------------------------------------------------------------------------------------

export type NotifyConnection = {
  onSession(listener: (event: SessionEvent) => void): () => void
  liveAttempt(): number | null
  send(message: Record<string, unknown>): boolean
  serverSupports(feature: string): boolean
  subscribe(listener: () => void): () => void
  getSnapshot(): { conn: ConnState; info: { url: string } | null }
}

/** 알림을 실제로 띄운다(런타임). */
export type NotifyPresenter = { present(content: NotifyContent): void }

/** 맥이 기기 필터를 받아 저장했는지 — `failed` 면 설정 화면이 한 줄로 알린다. */
export type HostSync = 'pending' | 'saved' | 'failed'

export type NotifySnapshot = { prefs: NotifyPrefs; hostSync: HostSync }

export class NotifyStore {
  private data: NotifyLedger
  private readonly file: NotifyFile
  private readonly connection: NotifyConnection
  private readonly presenter: NotifyPresenter
  private readonly listeners = new Set<() => void>()
  private snapshot: NotifySnapshot
  private seen: Set<string>
  private wasPaired = false

  constructor(input: { connection: NotifyConnection; file: NotifyFile; presenter: NotifyPresenter }) {
    this.connection = input.connection
    this.file = input.file
    this.presenter = input.presenter
    this.data = input.file.load() ?? { ...EMPTY_NOTIFY_DATA }
    this.seen = new Set(this.data.seen)
    this.snapshot = { prefs: this.data.prefs, hostSync: 'pending' }
    this.connection.onSession((event) => this.handle(event))
    this.connection.subscribe(() => this.watchPairing())
    this.watchPairing()
    const attempt = this.connection.liveAttempt()
    if (attempt !== null) this.handle({ kind: 'live', attempt, reason: 'connect' })
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): NotifySnapshot => this.snapshot

  permissionAsked(): boolean {
    return this.data.permissionAsked
  }

  markPermissionAsked(): void {
    if (this.data.permissionAsked) return
    this.data = { ...this.data, permissionAsked: true }
    this.persist()
  }

  /** 설정 바꾸기 — 앞 둘(맥이 거는 것)이 바뀌면 연결된 맥에 바로 다시 맞춘다. */
  setPrefs(patch: Partial<NotifyPrefs>): void {
    const prefs = { ...this.data.prefs, ...patch }
    const hostChanged = prefs.awayOnly !== this.data.prefs.awayOnly || prefs.inputOnly !== this.data.prefs.inputOnly
    this.data = { ...this.data, prefs }
    this.persist()
    this.set({ prefs, hostSync: hostChanged ? 'pending' : this.snapshot.hostSync })
    if (hostChanged) this.sendFilter()
  }

  private handle(event: SessionEvent): void {
    switch (event.kind) {
      case 'live':
        // 옛 맥(기능 표에 notify 없음)엔 보내지 않는다 — 그 `unknown_type` 이 목록·대화 실패로 읽히지 않게.
        if (!this.connection.serverSupports('notify')) return
        this.sendFilter()
        this.connection.send({ type: 'notify.subscribe', since: this.watermark() })
        return
      case 'notify':
        return this.receive(event.message)
      case 'server_error':
      case 'list':
      case 'list_failed':
      case 'chat':
      case 'chat_invalid':
      case 'input':
        return
    }
  }

  private receive(message: NotifyMessage): void {
    switch (message.type) {
      case 'notify': {
        this.advance({ epoch: message.epoch, seq: message.seq })
        if (this.seen.has(message.event.id)) return this.persist()
        this.remember([message.event.id])
        this.persist()
        this.presenter.present(eventContent({ event: message.event, prefs: this.data.prefs }))
        return
      }
      case 'notify.replay': {
        const plan = replayPlan({ events: message.events, seen: this.seen })
        this.remember(message.events.map((event) => event.id))
        this.setWatermark({ epoch: message.epoch, seq: message.seq })
        this.persist()
        if (plan.kind === 'single') this.presenter.present(eventContent({ event: plan.event, prefs: this.data.prefs }))
        if (plan.kind === 'summary') this.presenter.present(summaryContent({ count: plan.count, prefs: this.data.prefs }))
        return
      }
      case 'notify.filter':
        this.set({ prefs: this.data.prefs, hostSync: message.ok ? 'saved' : 'failed' })
        return
    }
  }

  private sendFilter(): void {
    if (!this.connection.serverSupports('notify')) return
    const { awayOnly, inputOnly } = this.data.prefs
    this.connection.send({ type: 'notify.filter', awayOnly, inputOnly })
  }

  private host(): string | null {
    return this.connection.getSnapshot().info?.url ?? null
  }

  private watermark(): Watermark | null {
    const host = this.host()
    return host === null ? null : this.data.watermarks[host] ?? null
  }

  private setWatermark(mark: Watermark): void {
    const host = this.host()
    if (host === null) return
    this.data = { ...this.data, watermarks: { ...this.data.watermarks, [host]: mark } }
  }

  /** 실시간 사건 — 같은 epoch 에서 앞으로만. epoch 가 다르면 그 값으로 바꾼다. */
  private advance(mark: Watermark): void {
    const current = this.watermark()
    if (current !== null && current.epoch === mark.epoch && current.seq >= mark.seq) return
    this.setWatermark(mark)
  }

  private remember(ids: readonly string[]): void {
    for (const id of ids) this.seen.add(id)
    if (this.seen.size > SEEN_CAPACITY) this.seen = new Set([...this.seen].slice(-SEEN_CAPACITY))
  }

  /** 페어링 해제(해지·사용자 해제) — 이 폰의 알림 설정·워터마크·울린 기록을 지운다(C9). */
  private watchPairing(): void {
    const conn = this.connection.getSnapshot().conn
    const paired = conn.kind !== 'unpaired' && conn.kind !== 'loading'
    if (this.wasPaired && conn.kind === 'unpaired' && conn.reason !== null) this.clear()
    if (conn.kind !== 'loading') this.wasPaired = paired
  }

  private clear(): void {
    const permissionAsked = this.data.permissionAsked
    this.data = { ...EMPTY_NOTIFY_DATA, permissionAsked }
    this.seen = new Set()
    this.persist()
    this.set({ prefs: this.data.prefs, hostSync: 'pending' })
  }

  private persist(): void {
    this.data = { ...this.data, seen: [...this.seen] }
    this.file.save(this.data)
  }

  private set(next: NotifySnapshot): void {
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }
}
