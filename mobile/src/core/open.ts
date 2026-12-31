// 폰에서 열기 (CORR-74) — 에이전트 새 대화·에이전트 대화 닫기·있는 워크트리에 새 세션·폴더 신뢰 수락. 정본은 `app/src/main/mobile/SURFACE.md` 「만들기」.
// RN 을 모른다(연결·시계 주입 — 단위 시험이 node 에서 돈다).
//
// - 손 사본: 열 수 있는 것·신뢰 대기는 맥이 정해 보낸다(`list` 의 `openable`·`trust`). 폰은 고르고 보낼 뿐이다.
// - 보내기는 맥이 `open` 이름을 알릴 때만(`serverSupports`) — 옛 맥에는 한 건도 보내지 않는다(버튼도 없다).
// - 한 기기 동시 1건(H8): 결과 전에는 새 요청을 만들지 않는다(버튼 잠김). 맥도 둘째를 `busy` 로 거절한다.
// - 결과는 요청을 보낸 연결로만 온다. 결과 전에 연결이 바뀌면(새 시도의 `live`) 결과를 모른다 — 「확인하지 못했습니다」, 다시 보내지 않는다(S9).
//   답 없이 `OPEN_GIVEUP_MS` 가 지나도 같은 표시.
// - 화면 이동(H7 — coding.md 비동기 규칙): **「사용자가 요청을 낸 그 화면을 떠나지 않았으면」** 결과 대화로 간다. 「떠남」 = 그 화면이 포커스를 잃음
//   (뒤로·다른 대화 열기·홈 이동) 또는 앱이 배경으로. 판정은 결과가 도착한 그 순간에 한 번 — 그 뒤 화면이 이동만 한다.
import type { SessionEvent, TimerHandle } from './connection'
import type { ConnectionLog } from './log'

export const OPEN_FEATURE = 'open'
export const OPEN_TOOLS = ['claude', 'codex', 'grok'] as const
export type OpenTool = (typeof OPEN_TOOLS)[number]
/** 맥 거절 코드(SURFACE 「만들기」 표). 모르는 값은 `other`(더 새 맥). */
export const OPEN_REFUSALS = ['not_listed', 'not_ready', 'busy', 'not_trust', 'not_selected', 'failed'] as const
export type OpenRefusal = (typeof OPEN_REFUSALS)[number] | 'other'

/** 맥 `open.result`. */
export type OpenResult = { id: string; ok: true; channel: string } | { id: string; ok: false; reason: OpenRefusal }

export type OpenOp = { kind: 'agentchat.new'; agent: string } | { kind: 'agentchat.close'; channel: string } | { kind: 'session.new'; worktree: string; tool: OpenTool } | { kind: 'trust.accept'; channel: string }

/** 결과 — `unconfirmed` 는 폰이 정한 것(연결이 바뀜·답 없음). */
export type OpenOutcome = { ok: true; channel: string } | { ok: false; reason: OpenRefusal | 'unconfirmed' }

export type OpenPending = { id: string; op: OpenOp; origin: string; attempt: number | null; at: number }
/** 끝난 요청 하나 — `navigate` = 결과가 도착한 순간 요청 화면에 머물러 있었다(H7). 화면이 이동한 뒤 `consume` 으로 끈다. */
export type OpenLast = { id: string; op: OpenOp; origin: string; outcome: OpenOutcome; navigate: boolean }

export type OpenSnapshot = {
  /** 맥이 `open` 을 받나 — 거짓이면 버튼을 그리지 않는다(S1). */
  supported: boolean
  pending: OpenPending | null
  last: OpenLast | null
  /** 이 폰이 최근에 연 채널 id — 목록에 아직 없을 때(감지 전) 대화 화면이 「준비 중」 을 그린다. */
  opened: readonly string[]
}

/** 결과를 기다리는 상한 — 맥 opener 는 직렬 줄에 서고 herdr 응답을 기다린다(넉넉히). */
export const OPEN_GIVEUP_MS = 60_000
/** 「준비 중」 으로 기억하는 시간. */
export const OPENED_KEEP_MS = 2 * 60_000
const OPENED_MAX = 8

/** 서버 `open.result` → 결과. 모양이 틀리면 null(무시 — 답 없음 마감이 「확인 못 함」 으로 닫는다). */
export function parseOpenResult(value: Record<string, unknown>): OpenResult | null {
  if (typeof value.id !== 'string') return null
  if (value.ok === true) return typeof value.channel === 'string' && value.channel.length > 0 ? { id: value.id, ok: true, channel: value.channel } : null
  if (value.ok !== false || typeof value.reason !== 'string') return null
  const known = OPEN_REFUSALS.find((item) => item === value.reason)
  return { id: value.id, ok: false, reason: known ?? 'other' }
}

/** 보낼 메시지 — 목록 id·도구·요청 id 뿐(맥이 다른 칸을 거절한다). */
export function openMessage(input: { id: string; op: OpenOp }): Record<string, unknown> {
  const { id, op } = input
  switch (op.kind) {
    case 'agentchat.new':
      return { type: 'agentchat.new', id, agent: op.agent }
    case 'agentchat.close':
      return { type: 'agentchat.close', id, channel: op.channel }
    case 'session.new':
      return { type: 'session.new', id, worktree: op.worktree, tool: op.tool }
    case 'trust.accept':
      return { type: 'trust.accept', id, channel: op.channel }
  }
}

/** 요청 id — 입력 id 와 같은 모양(`[A-Za-z0-9_-]{8,64}`). */
export function newOpenId(input: { now: number; random: () => number }): string {
  let tail = ''
  for (let index = 0; index < 10; index += 1) tail += Math.floor(input.random() * 36).toString(36)
  return `o${input.now.toString(36)}-${tail}`
}

/** 실패 문구 — 결과 줄. 성공은 화면이 정한다(이동·닫힘). */
export function openFailureText(input: { op: OpenOp; reason: OpenRefusal | 'unconfirmed' }): string {
  const what = (() => {
    switch (input.op.kind) {
      case 'agentchat.new':
        return '새 대화를 열지 못했습니다'
      case 'agentchat.close':
        return '대화를 닫지 못했습니다'
      case 'session.new':
        return '새 세션을 열지 못했습니다'
      case 'trust.accept':
        return '신뢰하지 못했습니다'
    }
  })()
  switch (input.reason) {
    case 'unconfirmed':
      return '맥이 처리했는지 확인하지 못했습니다 — 목록에서 확인해 주세요'
    case 'not_listed':
      return `${what} · 목록에서 사라졌습니다`
    case 'not_ready':
      return `${what} · 맥이 아직 준비되지 않았습니다 — 잠시 뒤 다시 해 주세요`
    case 'busy':
      return `${what} · 앞 요청을 처리하는 중입니다`
    case 'not_trust':
      return `${what} · 신뢰 창이 이미 닫혔습니다`
    case 'not_selected':
      return `${what} · 선택을 바꾸지 못했습니다 — 맥 터미널에서 확인해 주세요`
    case 'failed':
    case 'other':
      // 닫기 실패는 까닭이 여럿이다(herdr 거절·탭 사라짐·쪼갠 탭의 실행 중 pane 을 맥이 묻는다 — R3-01). 실행 중이면 맥에서 닫으라고 덧붙인다(R4-04).
      return input.op.kind === 'agentchat.close' ? `${what} · 맥에서 실패했습니다 — 실행 중인 프로세스가 있으면 맥에서 닫아 주세요` : `${what} · 맥에서 실패했습니다`
  }
}

export type OpenConnection = {
  onSession(listener: (event: SessionEvent) => void): () => void
  send(message: Record<string, unknown>): boolean
  serverSupports(feature: string): boolean
  liveAttempt(): number | null
}

export type OpenTimer = { setTimeout(fn: () => void, ms: number): TimerHandle; clearTimeout(handle: TimerHandle): void }

export class OpenStore {
  private readonly connection: OpenConnection
  private readonly now: () => number
  private readonly random: () => number
  private readonly timer: OpenTimer
  private readonly log: ConnectionLog | null
  private readonly listeners = new Set<() => void>()
  private snapshot: OpenSnapshot
  private giveUp: TimerHandle | null = null
  private opened: { channel: string; at: number }[] = []
  /** 지금 포커스를 가진 화면(요청 출처 이름) — 없으면 null. */
  private screen: string | null = null
  private active = true

  constructor(input: { connection: OpenConnection; now: () => number; random?: () => number; timer: OpenTimer; log?: ConnectionLog }) {
    this.connection = input.connection
    this.now = input.now
    this.random = input.random ?? Math.random
    this.timer = input.timer
    this.log = input.log ?? null
    this.snapshot = { supported: this.connection.serverSupports(OPEN_FEATURE), pending: null, last: null, opened: [] }
    this.connection.onSession((event) => this.handle(event))
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): OpenSnapshot => this.snapshot

  /** 요청 — 보냈으면 id. 맥이 받지 않거나(옛 맥)·앞 요청이 아직이거나·연결이 없으면 null(아무것도 보내지 않음). */
  request(input: { op: OpenOp; origin: string }): string | null {
    if (!this.snapshot.supported || this.snapshot.pending !== null) return null
    const id = newOpenId({ now: this.now(), random: this.random })
    const sent = this.connection.send(openMessage({ id, op: input.op }))
    this.log?.add('open_send', { op: input.op.kind, sent })
    if (!sent) return null
    this.giveUp = this.timer.setTimeout(() => this.settle({ id, outcome: { ok: false, reason: 'unconfirmed' } }), OPEN_GIVEUP_MS)
    this.set({ pending: { id, op: input.op, origin: input.origin, attempt: this.connection.liveAttempt(), at: this.now() } })
    return id
  }

  /** 화면이 포커스를 얻었다 / 잃었다(H7 「떠남」). */
  enter(origin: string): void {
    this.screen = origin
  }

  leave(origin: string): void {
    if (this.screen === origin) this.screen = null
  }

  /** 앱이 앞(true)·배경(false). 배경이면 결과가 와도 화면을 옮기지 않는다. */
  setActive(active: boolean): void {
    this.active = active
  }

  /** 화면이 이동을 마쳤다 — 같은 결과로 다시 옮기지 않는다. */
  consume(id: string): void {
    const last = this.snapshot.last
    if (last === null || last.id !== id || !last.navigate) return
    this.set({ last: { ...last, navigate: false } })
  }

  /** 결과 줄을 닫았다. */
  dismiss(id: string): void {
    if (this.snapshot.last?.id === id) this.set({ last: null })
  }

  private handle(event: SessionEvent): void {
    switch (event.kind) {
      case 'live': {
        const supported = this.connection.serverSupports(OPEN_FEATURE)
        if (supported !== this.snapshot.supported) this.set({ supported })
        // 결과는 요청을 보낸 연결로만 온다 — 새 연결이면 그 결과는 오지 않는다(S9).
        const pending = this.snapshot.pending
        if (pending !== null && pending.attempt !== event.attempt) this.settle({ id: pending.id, outcome: { ok: false, reason: 'unconfirmed' } })
        return
      }
      case 'open': {
        const result = event.message
        this.settle({ id: result.id, outcome: result.ok ? { ok: true, channel: result.channel } : { ok: false, reason: result.reason } })
        return
      }
      case 'list':
      case 'list_failed':
      case 'chat':
      case 'chat_invalid':
      case 'input':
      case 'notify':
      case 'server_error':
        return
    }
  }

  private settle(input: { id: string; outcome: OpenOutcome }): void {
    const pending = this.snapshot.pending
    if (pending === null || pending.id !== input.id) return
    if (this.giveUp !== null) this.timer.clearTimeout(this.giveUp)
    this.giveUp = null
    const { outcome } = input
    // H7 — 결과가 도착한 이 순간, 요청 화면에 머물러 있고 앱이 앞일 때만.
    const navigate = outcome.ok && this.active && this.screen === pending.origin
    if (outcome.ok && (pending.op.kind === 'agentchat.new' || pending.op.kind === 'session.new')) this.remember(outcome.channel)
    this.log?.add('open_result', { op: pending.op.kind, result: outcome.ok ? 'ok' : outcome.reason, navigate })
    this.set({ pending: null, last: { id: pending.id, op: pending.op, origin: pending.origin, outcome, navigate }, opened: this.openedNow() })
  }

  private remember(channel: string): void {
    this.opened = [...this.opened.filter((entry) => entry.channel !== channel), { channel, at: this.now() }].slice(-OPENED_MAX)
  }

  private openedNow(): string[] {
    const now = this.now()
    this.opened = this.opened.filter((entry) => now - entry.at <= OPENED_KEEP_MS)
    return this.opened.map((entry) => entry.channel)
  }

  private set(next: Partial<OpenSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next }
    for (const listener of [...this.listeners]) listener()
  }
}

/** 열 수 있는 워크트리 칸(`list.openable`) — 맥이 보낸 모양의 폰 사본. */
export type OpenableWorktree = { id: string; name: string }
export type OpenableRepo = { id: string; name: string; worktrees: OpenableWorktree[] }
export type Openable = { repos: OpenableRepo[]; profiles?: { id: string; repos: string[] }[] }

/**
 * 고르기 화면의 레포 — 고른 프로필이 있고 맥이 그 프로필 순서를 보냈으면 그 순서·그 레포만, 아니면 전부(맥 순서).
 * 폰은 소속 규칙을 갖지 않는다(맥이 정한 목록을 고를 뿐).
 */
export function pickerRepos(input: { openable: Openable; profileId: string | null }): OpenableRepo[] {
  const { openable, profileId } = input
  const order = profileId === null ? undefined : openable.profiles?.find((profile) => profile.id === profileId)
  if (order === undefined) return openable.repos
  const byId = new Map(openable.repos.map((repo) => [repo.id, repo]))
  return order.repos.flatMap((id) => byId.get(id) ?? [])
}
