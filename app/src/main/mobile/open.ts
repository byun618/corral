// 폰에서 열기 (CORR-74) — 폰 → 맥 첫 「만들기」 권한. 에이전트 새 대화·에이전트 대화 닫기·있는 워크트리에 새 세션·폴더 신뢰 수락.
//
// · 폰은 목록 id 만 보낸다. 받은 id 는 **지금 목록**(같은 `read()` 로 계산한 칸)에서 다시 찾는다 — 없거나 다른 종류의 id 면 거절하고 아무것도 부르지 않는다(K2).
// · 동작은 데스크톱과 같은 함수다(주입 — `index.ts` 배선): 새 대화 = 데스크톱 opener 인스턴스(`AgentRequests.open` — 직렬 줄 공유, K3) · 닫기 = 데스크톱 탭 닫기
//   (`closeTabsByIds`)를 확인을 마친 것으로(`confirmed` — 폰이 늘 확인 창을 띄운다, H6) · 새 세션 = workspace 있으면 `createRow`, 없으면 `openWorktreeRow` 뒤 `createRow`(H3) ·
//   신뢰 = 데스크톱 대화 화면과 같은 판독·키(`AgentTalk` 의 `readTrustScreen`·`trustKeys` — 수락만, 거절 없음).
// · 기기당 진행 중 1건(H8) — 결과 전에 같은 기기가 또 보내면 `busy`. 데스크톱 opener 의 직렬 줄은 그대로 같이 선다.
// · 결과는 요청을 받은 연결로 `open.result` 하나 — 그 연결이 끊기면 결과는 버려진다(폰은 「확인 못 함」 뒤 목록으로 판단 — S9).
// · 신뢰 대기 표시(H4): 대상 채널 중 pane 이 `blocked`·질문 없음인 것만 화면을 읽어(`readTrustScreen` 과 같은 판독 — 주입 `screen`) `trust` 인 채널 id 를
//   목록 칸 `trust` 로 싣는다. 기존 `waiting` enum·`chat.unavailable.reason` 은 넓히지 않는다(옛 폰 보호 — C12).
//   후보 찾기는 목록 피드가 메시지를 만들 때(구독자가 있을 때만·합치기 뒤) 그 피드가 이미 만든 칸으로 한 번 한다(R1-11 — 목록을 다시 계산하지 않는다).
//   판독은 후보가 `blocked`·질문 없음이고 구독자가 있는 동안 1초 간격으로 이어 간다(데스크톱 신뢰 카드와 같은 모양 — R1-08).
// · 감지 전 pane(띄운 직후 — 목록에 아직 없음, C9)도 신뢰할 수 있게 폰이 claude 로 연 pane 을 시한 동안 기억한다.
import { agentIdOf, buildMobileAgents, type MobileAgent } from './agents.js'
import { buildMobileList, type ListInput, type MobileList } from './list.js'
import { findOpenable } from './openable.js'
import type { OpenRequest, OpenTool } from './protocol.js'
import type { CloseTabsResult, CreateRowResult, OpenAgentChatResult, PaneRow, WorktreeActionResult } from '../../shared/types.js'
import type { TrustResult, TrustScreen } from '../../shared/agent-talk.js'

/**
 * 거절 코드 — `SURFACE.md` 「만들기」 표와 같은 목록. `not_listed` = 지금 목록에 없는(또는 다른 종류의) id · `not_ready` = 목록·herdr 준비 전 ·
 * `busy` = 이 기기의 앞 요청이 아직 · `not_trust` = 그 화면이 신뢰 창이 아니다 · `not_selected` = ↓ 뒤에도 선택이 Yes 가 아니다(키를 더 보내지 않음) ·
 * `failed` = 맥이 해 보았지만 실패(herdr 거절 등).
 */
export const OPEN_REFUSALS = ['not_listed', 'not_ready', 'busy', 'not_trust', 'not_selected', 'failed'] as const
export type OpenRefusal = (typeof OPEN_REFUSALS)[number]

export type OpenResultMessage = { type: 'open.result'; id: string; ok: true; channel: string } | { type: 'open.result'; id: string; ok: false; reason: OpenRefusal }

/** 데스크톱과 같은 동작 — main 이 주입한다(`index.ts`). 시험은 가짜로 호출을 센다. */
export type OpenActions = {
  openAgentChat: (input: { agentId: string }) => Promise<OpenAgentChatResult>
  closeTab: (input: { tabId: string; paneIds: readonly string[] }) => Promise<CloseTabsResult>
  openWorktree: (input: { repoRoot: string; path: string; isLinked: boolean }) => Promise<WorktreeActionResult>
  createRow: (input: { workspaceId: string; kind: OpenTool }) => Promise<CreateRowResult>
  trust: (input: { paneId: string }) => Promise<TrustResult>
  /** 화면 판독 — null 은 모름(백엔드 없음·pane 못 찾음). */
  screen: (input: { paneId: string }) => Promise<TrustScreen | null>
}

export type OpenHubDeps = {
  read: () => ListInput | null
  /** 없으면(guard 바인딩 아님 등) 요청은 `not_ready`. */
  actions: () => OpenActions | null
  log: (tag: string, fields?: Record<string, unknown>) => void
  /** 신뢰 대기 표시가 바뀌었다 — 목록을 다시 보낸다. */
  onChange: () => void
  /** 목록 구독자가 있나 — 없으면 신뢰 대기 화면을 읽지 않는다. */
  active: () => boolean
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

/** 폰이 claude 로 연 pane 을 기억하는 시한 — 감지·신뢰 창까지 넉넉히(사람이 폰을 들고 신뢰 카드를 누르기까지). */
export const OPENED_TTL_MS = 10 * 60_000
const OPENED_MAX = 32
/** 신뢰 창 판독 간격 — 후보(`blocked`·질문 없음)이고 구독자가 있는 동안, 같은 막힘의 처음 `TRUST_FAST_WINDOW_MS` 는 이 간격(데스크톱 카드는 1초 폴링). */
export const TRUST_READ_GAP_MS = 1000
/** 같은 막힘에서 1초 간격으로 읽는 시간 — 신뢰 창은 막힘 발행 직후에 뜨는 것이 보통이다. 그 뒤로는 `TRUST_SLOW_GAP_MS`(R2-02 — herdr 상시 부하 상한). */
export const TRUST_FAST_WINDOW_MS = 30_000
/** 느린 간격 — 늦게 뜬 창의 첫 판독·이미 신뢰 창으로 판정한 것의 재확인(R2-03). */
export const TRUST_SLOW_GAP_MS = 10_000

/** 목록 칸 — 피드가 이미 만든 것(`ListFeed`)이나 여기서 한 번 만든 것. 신뢰 대상 판정은 이 칸으로만 한다. */
export type TrustSnapshot = { list: MobileList; agents: MobileAgent[] | null }

/** 대상 판정에 쓰는 집합 — 에이전트 칸 대화 id · 레포 Claude 채널 id · 폰이 claude 로 연 pane id. 한 번 만들어 후보마다 쓴다. */
type TrustScope = { agentChats: ReadonlySet<string>; repoClaude: ReadonlySet<string>; opened: ReadonlySet<string> }

function trustScope(input: { snapshot: TrustSnapshot; opened: ReadonlySet<string> }): TrustScope {
  const { list, agents } = input.snapshot
  const agentChats = new Set((agents ?? []).flatMap((agent) => agent.chats.map((chat) => chat.id)))
  // H5 — 레포 Claude 채널 모으기(아래 `trustTarget` 의 H5 줄을 떼면 쓰이지 않는다).
  const repoClaude = new Set(list.available ? list.repos.flatMap((repo) => repo.tasks.flatMap((task) => task.channels.filter((channel) => channel.status === 'live' && channel.kind === 'claude').map((channel) => channel.id))) : [])
  return { agentChats, repoClaude, opened: input.opened }
}

function snapshotOf(list: ListInput): TrustSnapshot {
  const built = buildMobileList(list)
  return { list: built, agents: built.available ? buildMobileAgents(list) : null }
}

/** 그 채널이 Claude 채널로 있는 자리 — 에이전트 대화 · 레포 Claude 채널 · 폰이 claude 로 연 pane(감지 전 — C9). 그 밖은 null. */
function claudePlace(input: { list: ListInput; scope: TrustScope; channelId: string }): 'agent' | 'repo' | null {
  const { list, scope, channelId } = input
  if (list.state.link.phase !== 'live') return null
  if (scope.agentChats.has(channelId)) return 'agent'
  if (scope.repoClaude.has(channelId)) return 'repo' // H5 — 레포 자리(아래 `trustTarget` 의 H5 줄을 떼면 대상이 아니다)
  if (!scope.opened.has(channelId)) return null
  // 감지 전 pane — 지금 상태에 있고 다른 도구로 감지되지 않았을 때만.
  const undetected = (pane: PaneRow | undefined): boolean => pane !== undefined && (pane.agent === null || pane.agent === 'claude')
  const panesOf = (workspace: { tabs: { panes: PaneRow[] }[] } | null | undefined): PaneRow[] => (workspace?.tabs ?? []).flatMap((tab) => tab.panes)
  const agentPane = (list.state.agentHomes ?? []).flatMap((row) => panesOf(row.workspace)).find((pane) => pane.paneId === channelId)
  if (agentPane !== undefined) return undetected(agentPane) ? 'agent' : null
  // H5 — 폰이 연 레포 pane(감지 전) 자리.
  const panes = list.state.repos.flatMap((row) => row.worktrees).flatMap((worktree) => panesOf(worktree.workspace))
  return undetected(panes.find((pane) => pane.paneId === channelId)) ? 'repo' : null
}

/**
 * 신뢰 수락 대상(K7 · H5) — 에이전트 대화 + 레포 Claude 채널. 판독·키 함수는 대상과 무관하게 데스크톱과 같다.
 * **H5 승인 조건**: 레포 세션을 대상에 넣는 판정은 아래 한 줄이다 — 그 줄을 지우면 에이전트 대화만 남는다(레포 신뢰 시험이 그 줄을 본다).
 * 신뢰 대기 후보(`OpenHub.trustWaiting`)도 이 함수 하나로 거른다 — 레포 채널을 따로 모으는 곳은 `H5` 표지가 붙은 자리뿐이다.
 */
export function trustTarget(input: { list: ListInput; scope: TrustScope; channelId: string }): boolean {
  const place = claudePlace(input)
  if (place === 'repo') return true // H5 — 레포 Claude 채널(폰에서 연 레포 세션 포함). 이 줄을 지우면 에이전트 대화만.
  return place === 'agent'
}

/** 신뢰 창을 읽을 만한 pane — 막힘·질문 없음(데스크톱 신뢰 카드가 화면을 읽는 조건과 같다). */
function blockedQuiet(pane: PaneRow): boolean {
  return pane.agentStatus === 'blocked' && (pane.digest.pendingQuestions?.length ?? 0) === 0
}

/** 지금 상태의 pane 전부 — 에이전트 집 탭·레포 워크트리 탭. */
function allPanes(list: ListInput): PaneRow[] {
  const { state } = list
  const workspaces = [...(state.agentHomes ?? []).map((agent) => agent.workspace), ...state.repos.flatMap((repo) => repo.worktrees.map((worktree) => worktree.workspace))]
  return workspaces.flatMap((workspace) => (workspace?.tabs ?? []).flatMap((tab) => tab.panes))
}

/** 그 pane 의 지금 행 — 에이전트 집 탭·레포 워크트리 탭 어디든. */
function paneOf(input: { list: ListInput; paneId: string }): PaneRow | null {
  return allPanes(input.list).find((pane) => pane.paneId === input.paneId) ?? null
}

/**
 * 그 pane 을 품은 에이전트 탭 — 목록 에이전트 칸의 대화일 때만. 폰이 확인한 pane = **요청한 대화 pane 하나**(R3-01) — 쪼갠 탭의 다른 pane 이
 * 실행 중이면 데스크톱 게이트가 `needs-confirm` 으로 멈추고(닫힘 0) 폰은 `failed`. 폰 확인 창은 그 대화만 보여 주기 때문이다.
 */
function agentChatTab(input: { list: ListInput; channelId: string }): { tabId: string; paneIds: string[] } | null {
  const listed = (buildMobileAgents(input.list) ?? []).some((agent) => agent.chats.some((chat) => chat.id === input.channelId))
  if (!listed) return null
  for (const agent of input.list.state.agentHomes ?? []) {
    const tab = agent.workspace?.tabs.find((row) => row.panes.some((pane) => pane.paneId === input.channelId))
    if (tab !== undefined) return { tabId: tab.tabId, paneIds: [input.channelId] }
  }
  return null
}

function agentRefusal(reason: Extract<OpenAgentChatResult, { kind: 'rejected' }>['reason']): OpenRefusal {
  switch (reason) {
    case 'unknown_agent':
      return 'not_listed'
    case 'not_ready':
    case 'no_session':
      return 'not_ready'
    case 'not_allowed':
    case 'unsupported_tool':
    case 'broken_agent_json':
    case 'home_failed':
    case 'launch_failed':
      return 'failed'
  }
}

function trustRefusal(result: Extract<TrustResult, { ok: false }>['reason']): OpenRefusal {
  switch (result) {
    case 'not_trust':
      return 'not_trust'
    case 'not_selected':
      return 'not_selected'
    case 'not_ready':
      return 'not_ready'
    case 'not_agent_pane':
    case 'refused':
    case 'bad_input':
      return 'failed'
  }
}

type Outcome = { ok: true; channel: string } | { ok: false; reason: OpenRefusal }

type ReadEntry = { stamp: number; trust: boolean }

export class OpenHub {
  private readonly deps: OpenHubDeps
  /** 결과를 기다리는 기기(H8). */
  private readonly inflight = new Set<string>()
  /** 폰이 claude 로 연 pane → 연 시각·상태에서 한 번 보였나(보인 뒤 사라지면 지운다 — R2-07). */
  private readonly opened = new Map<string, { at: number; seen: boolean }>()
  /** 신뢰 대기 판독 — pane → 그 막힘 발행 시각(`observedAt`)과 판독 결과. 판독 중인 동안·trust 로 판정된 뒤 같은 막힘이면 남는다. */
  private readonly reads = new Map<string, ReadEntry>()

  constructor(deps: OpenHubDeps) {
    this.deps = deps
  }

  request(input: { device: string; message: OpenRequest; reply: (text: string) => void }): void {
    const { device, message } = input
    const send = (outcome: Outcome): void => {
      const value: OpenResultMessage = outcome.ok ? { type: 'open.result', id: message.id, ok: true, channel: outcome.channel } : { type: 'open.result', id: message.id, ok: false, reason: outcome.reason }
      this.deps.log('mobile.open_result', { device, op: message.type, result: outcome.ok ? 'ok' : outcome.reason })
      input.reply(JSON.stringify(value))
    }
    if (this.inflight.has(device)) return send({ ok: false, reason: 'busy' })
    this.inflight.add(device)
    void this.run(message)
      .catch((error: unknown) => {
        // 오류 이름만 — 메시지에는 경로가 실릴 수 있다(SURFACE 로그 줄 — R1-05).
        this.deps.log('mobile.open_failed', { op: message.type, error: error instanceof Error ? error.name : 'unknown' })
        return { ok: false, reason: 'failed' } satisfies Outcome
      })
      .then((outcome) => {
        this.inflight.delete(device)
        send(outcome)
      })
  }

  /**
   * 목록 칸 `trust` — 지금 신뢰 대기인 채널 id(대상 채널 중 판독이 `trust` 이고 그 막힘이 아직인 것). 목록 피드가 메시지를 만들 때 부른다(구독자가 있을 때만).
   * 그때 새 막힘인 후보의 판독을 시작하고, 후보에서 빠진 판독은 버린다. `snapshot` = 피드가 이미 만든 칸(없으면 여기서 한 번 만든다).
   */
  trustWaiting(input: { list: ListInput; snapshot?: TrustSnapshot }): string[] {
    const { list } = input
    if (list.state.link.phase !== 'live') return []
    this.syncOpened(list)
    const scope = trustScope({ snapshot: input.snapshot ?? snapshotOf(list), opened: this.openedIds() })
    const live = new Set<string>()
    const out: string[] = []
    for (const pane of allPanes(list)) {
      if (!blockedQuiet(pane) || !trustTarget({ list, scope, channelId: pane.paneId })) continue
      live.add(pane.paneId)
      const known = this.reads.get(pane.paneId)
      if (known !== undefined && known.stamp === pane.agentState.observedAt) {
        if (known.trust) out.push(pane.paneId)
        continue
      }
      const entry: ReadEntry = { stamp: pane.agentState.observedAt, trust: false }
      this.reads.set(pane.paneId, entry)
      // 판독이 던지면 항목을 지워 다음 피드가 새로 연다(R3-05 — 같은 막힘이 영영 안 읽히지 않게).
      void this.watch({ paneId: pane.paneId, entry }).catch(() => {
        if (this.reads.get(pane.paneId) === entry) this.reads.delete(pane.paneId)
      })
    }
    for (const paneId of [...this.reads.keys()]) if (!live.has(paneId)) this.reads.delete(paneId)
    return out
  }

  /**
   * 한 막힘의 판독. 같은 막힘의 처음 30초는 1초, 그 뒤는 10초 간격으로 읽는다(R1-08·R2-02). 판독이 `trust` 가 되면 칸에 싣고, 그 뒤로는 10초 간격으로
   * 다시 확인해 신뢰 창이 아니면 칸에서 뺀다(R2-03 — 같은 막힘에서 다른 창으로 넘어간 잔상). 멈추는 때: 후보 상태가 바뀜(막힘 풀림·질문·다른 발행 —
   * 다음 피드가 새 판독을 연다) · 목록 구독자 0(다시 붙으면 피드가 처음부터 연다) · 이 판독이 버려짐. 동작 묶음이 잠시 없으면(`null`) 그 간격만 건너뛴다.
   */
  private async watch(input: { paneId: string; entry: ReadEntry }): Promise<void> {
    const { paneId, entry } = input
    const current = (): boolean => this.reads.get(paneId) === entry
    const started = this.now()
    for (let round = 0; ; round += 1) {
      if (round > 0) await (this.deps.sleep ?? defaultSleep)(entry.trust || this.now() - started >= TRUST_FAST_WINDOW_MS ? TRUST_SLOW_GAP_MS : TRUST_READ_GAP_MS)
      if (!current()) return
      const list = this.deps.read()
      const pane = list === null || list.state.link.phase !== 'live' ? null : paneOf({ list, paneId })
      if (!this.deps.active() || pane === null || !blockedQuiet(pane) || pane.agentState.observedAt !== entry.stamp) {
        this.reads.delete(paneId)
        return
      }
      const actions = this.deps.actions()
      if (actions === null) continue
      // 판독 오류는 「모름」 — 직전 값을 지키고 그 간격만 건너뛴다(R3-04). 성공한 판독이 신뢰 창이 아니라고 말할 때만 거둔다.
      const screen = await actions.screen({ paneId }).catch(() => null)
      if (!current()) return
      if (screen === null) continue
      const trust = screen.kind === 'trust'
      if (trust !== entry.trust) {
        entry.trust = trust
        this.deps.onChange()
      }
    }
  }

  /** 폰이 연 pane 이 상태에 한 번 보인 뒤 사라지면 기억을 지운다 — 닫힌 pane 의 id 가 다시 쓰여도 그 자리를 신뢰 대상으로 보지 않게(R2-07). */
  private syncOpened(list: ListInput): void {
    if (this.opened.size === 0) return
    const present = new Set(allPanes(list).map((pane) => pane.paneId))
    for (const [paneId, entry] of this.opened) {
      if (present.has(paneId)) entry.seen = true
      else if (entry.seen) this.opened.delete(paneId)
    }
  }

  private openedIds(): Set<string> {
    const now = this.now()
    for (const [paneId, entry] of this.opened) if (now - entry.at > OPENED_TTL_MS) this.opened.delete(paneId)
    return new Set(this.opened.keys())
  }

  private remember(paneId: string): void {
    this.opened.delete(paneId)
    this.opened.set(paneId, { at: this.now(), seen: false })
    while (this.opened.size > OPENED_MAX) {
      const oldest = this.opened.keys().next().value
      if (oldest === undefined) break
      this.opened.delete(oldest)
    }
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  private async run(message: OpenRequest): Promise<Outcome> {
    const list = this.deps.read()
    if (list === null || list.state.link.phase !== 'live') return { ok: false, reason: 'not_ready' }
    switch (message.type) {
      case 'agentchat.new': {
        // 목록 에이전트 칸의 id 를 지금 상태의 에이전트 id 로 되찾는다(해시 대조 — 거꾸로 풀 수 없다).
        const listed = (buildMobileAgents(list) ?? []).some((agent) => agent.id === message.agent)
        const home = listed ? (list.state.agentHomes ?? []).find((agent) => agentIdOf(agent.agentId) === message.agent) : undefined
        if (home === undefined) return { ok: false, reason: 'not_listed' }
        const actions = this.deps.actions()
        if (actions === null) return { ok: false, reason: 'not_ready' }
        const result = await actions.openAgentChat({ agentId: home.agentId })
        if (result.kind === 'rejected') return { ok: false, reason: agentRefusal(result.reason) }
        this.remember(result.paneId)
        return { ok: true, channel: result.paneId }
      }
      case 'agentchat.close': {
        const tab = agentChatTab({ list, channelId: message.channel })
        if (tab === null) return { ok: false, reason: 'not_listed' }
        const actions = this.deps.actions()
        if (actions === null) return { ok: false, reason: 'not_ready' }
        const result = await actions.closeTab(tab)
        return result.outcome === 'closed' && result.closed.includes(tab.tabId) ? { ok: true, channel: message.channel } : { ok: false, reason: 'failed' }
      }
      case 'session.new': {
        const target = findOpenable({ list, worktreeId: message.worktree })
        if (target === null) return { ok: false, reason: 'not_listed' }
        const actions = this.deps.actions()
        if (actions === null) return { ok: false, reason: 'not_ready' }
        let workspaceId = target.workspaceId
        if (workspaceId === null) {
          // workspace 없는 워크트리 — 데스크톱 「열기」 와 같은 함수(주 체크아웃이면 레포 workspace, linked 면 부모 확보 뒤 열기 — H3). 새 git worktree 는 만들지 않는다.
          const opened = await actions.openWorktree({ repoRoot: target.repoRoot, path: target.path, isLinked: target.isLinked })
          if (!opened.ok || opened.workspaceId === null) return { ok: false, reason: 'failed' }
          workspaceId = opened.workspaceId
        }
        const row = await actions.createRow({ workspaceId, kind: message.tool })
        if (!row.ok || row.paneId === null) return { ok: false, reason: 'failed' }
        if (message.tool === 'claude') this.remember(row.paneId)
        return { ok: true, channel: row.paneId }
      }
      case 'trust.accept': {
        this.syncOpened(list)
        const scope = trustScope({ snapshot: snapshotOf(list), opened: this.openedIds() })
        if (!trustTarget({ list, scope, channelId: message.channel })) return { ok: false, reason: 'not_listed' }
        const actions = this.deps.actions()
        if (actions === null) return { ok: false, reason: 'not_ready' }
        const result = await actions.trust({ paneId: message.channel })
        if (!result.ok && result.reason === 'not_trust' && this.reads.delete(message.channel)) {
          // 그 화면은 신뢰 창이 아니다 — 칸에서 빼고 다음 피드가 새로 읽게 한다(R2-03).
          this.deps.onChange()
        }
        if (!result.ok) return { ok: false, reason: trustRefusal(result.reason) }
        return { ok: true, channel: message.channel }
      }
    }
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
