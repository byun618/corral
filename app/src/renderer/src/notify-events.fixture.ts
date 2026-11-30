// 데스크톱 알림 판정 시험의 세계 (LIFE-854) — 훅(`useDesktopNotify`)과 같은 순서로 그림자 장부·진짜 장부·판정을 돌린다. 경로·제목은 가짜다.
// 상태 전이는 main 과 같은 `recordAgentTransition` 으로 만든다(이력·관측 시각이 실제 모양 그대로).
import { recordAgentTransition } from '../../shared/agent-state.js'
import { inboxRows, type InboxRow } from '../../shared/inbox.js'
import { inboxState, NOW, pane, repo, worktree } from '../../shared/inbox.fixture.js'
import { DEFAULT_SETTINGS, type Settings } from '../../shared/terminal-settings.js'
import type { AgentStatus, BlockedReason, OrchestrationLineage, PaneRow, SessionDigest } from '../../shared/types.js'
import { EMPTY_NOTIFY, notifyInputOf, notifyStep, shadowStep, type NotifyDecision, type NotifyModel } from './notify-events.js'
import { EMPTY_UNREAD, ingest, ledgerInputOf, type UnreadModel } from './unread.js'

export { NOW }

type PaneSpec = { id: string; worktree: string; agent: string | null; session?: boolean }

export type World = {
  /** 상태 전이 — main 이 관측한 시각 `at`. */
  move: (input: { paneId: string; status: AgentStatus; at: number; reason?: BlockedReason }) => void
  digest: (input: { paneId: string; patch: Partial<SessionDigest> }) => void
  /** 상태 묶음 하나가 렌더러에 닿았다(또는 상한 타이머) — `now` 에 판정. 이번에 결정한 사건들. */
  tick: (now: number) => NotifyDecision[]
  /** 지금 보고 있는 pane(창이 보이고 포커스 + 선택). `since` = 보기 시작한 시각. */
  watch: (input: { paneId: string; since: number } | null) => void
  settings: (patch: Partial<Settings>) => void
  lineage: (value: OrchestrationLineage) => void
  /** 같은 상태 묶음을 다시 실어 온다(재동기 — 아무것도 안 바뀜). */
  resync: (now: number) => NotifyDecision[]
  /** 받은 함 분류(진짜 장부 — 워커 뺌). */
  inbox: () => InboxRow[]
  /** 사건이 아니라 전부 — 판정 상태. */
  model: () => NotifyModel
  /** 판정이 처음 보는 pane 이 나타난다 — 이미 지나온 전이(`steps`)를 main 이 기록해 둔 채로. */
  appear: (spec: PaneSpec, steps: Array<[AgentStatus, number, BlockedReason?]>) => void
  /** main 이 그 pane 을 새로 본다(main 재시작·재연결 — 이력 없음, 지금 상태만). 렌더러 판정 상태는 그대로. */
  reseen: (input: { paneId: string; status: AgentStatus; at: number }) => void
  /** 렌더러 재적재 — 장부·판정 상태를 비운다(main 상태는 그대로). */
  reload: () => void
  /** main 재연결 틈(`link.open` → `store.reset` 뒤 스냅샷 전) — 다음 묶음들에서 이 pane 들을 뺀다. `null` = 전부, `[]` = 되돌림. */
  gap: (paneIds: string[] | null) => void
}

export function makeWorld(input: { panes: PaneSpec[]; start?: Partial<Record<string, AgentStatus>> }): World {
  const rows = new Map<string, PaneRow>()
  const specs = [...input.panes]
  for (const spec of specs) {
    const status = input.start?.[spec.id] ?? 'idle'
    rows.set(
      spec.id,
      pane(spec.id, spec.agent, {
        agentStatus: status,
        agentSession: spec.session === true ? { kind: 'id', agent: 'claude', source: 'fixture', id: `s-${spec.id}` } : null,
        digest: spec.session === true ? { firstPrompt: '가짜 발화', activity: { state: 'text', text: '가짜', at: null } } : {},
        agentState: { observedAt: NOW - 60_000, history: [] },
      }),
    )
  }
  const trees = () => [...new Set(specs.map((spec) => spec.worktree))]
  let lineage: OrchestrationLineage = { state: 'ready', entries: [] }
  let settings: Settings = { ...DEFAULT_SETTINGS }
  let watched: { paneId: string; since: number } | null = null
  let shadow: UnreadModel = EMPTY_UNREAD
  let real: UnreadModel = EMPTY_UNREAD
  let model: NotifyModel = EMPTY_NOTIFY
  let missing: string[] | null = []
  const present = (spec: PaneSpec): boolean => missing !== null && !missing.includes(spec.id)
  const state = () =>
    inboxState({
      repos: [repo(trees().map((path) => worktree({ path, branch: path.split('/').at(-1) ?? 'x', panes: specs.filter((spec) => spec.worktree === path && present(spec)).map((spec) => rows.get(spec.id)!) })))],
      lineage,
    })
  // 판정 입력은 훅과 같은 조립 함수(`notifyInputOf`)로 — 조립을 여기서 복제하지 않는다(리뷰 r1 A).
  const step = (now: number, current: ReturnType<typeof state>): NotifyDecision[] => {
    const result = notifyStep(model, notifyInputOf({ now, state: current, shadow, ledger: real.panes, watching: watched?.paneId ?? null, settings }))
    model = result.model
    return result.decisions
  }
  // 훅과 같은 순서 — 상태 묶음이 오면 판정은 **한 렌더 전의** 진짜 장부로 먼저 돌고(장부의 setModel 이 아직 안 닿았다),
  // 장부가 바뀌었으면 그 렌더에서 한 번 더 돈다.
  const decide = (now: number): NotifyDecision[] => {
    const current = state()
    const ledger = ledgerInputOf(current)
    shadow = shadowStep(shadow, current)
    const next = ingest(real, { ...ledger, activeWorktree: null, attentive: watched !== null, watched })
    const first = step(now, current)
    if (next.panes === real.panes) {
      real = next
      return first
    }
    real = next
    return [...first, ...step(now, current)]
  }
  return {
    move: ({ paneId, status, at, reason }) => {
      const row = rows.get(paneId)!
      const agentState = recordAgentTransition({ previousStatus: row.agentStatus, previousState: row.agentState, nextStatus: status, blockedReason: reason ?? null, observedAt: at, observedVia: 'event' })
      rows.set(paneId, { ...row, agentStatus: status, agentState })
    },
    digest: ({ paneId, patch }) => {
      const row = rows.get(paneId)!
      rows.set(paneId, { ...row, digest: { ...row.digest, ...patch } })
    },
    tick: decide,
    resync: decide,
    watch: (value) => {
      watched = value
    },
    settings: (patch) => {
      settings = { ...settings, ...patch }
    },
    lineage: (value) => {
      lineage = value
    },
    inbox: () => inboxRows({ state: state(), unread: real.panes }),
    model: () => model,
    appear: (spec, steps) => {
      specs.push(spec)
      let row = pane(spec.id, spec.agent, {
        agentStatus: 'idle',
        agentSession: spec.session === true ? { kind: 'id', agent: 'claude', source: 'fixture', id: `s-${spec.id}` } : null,
        digest: spec.session === true ? { firstPrompt: '가짜 발화', activity: { state: 'text', text: '가짜', at: null } } : {},
        agentState: { observedAt: NOW - 60_000, history: [] },
      })
      for (const [status, at, reason] of steps) row = { ...row, agentStatus: status, agentState: recordAgentTransition({ previousStatus: row.agentStatus, previousState: row.agentState, nextStatus: status, blockedReason: reason ?? null, observedAt: at, observedVia: 'event' }) }
      rows.set(spec.id, row)
    },
    reseen: ({ paneId, status, at }) => {
      const row = rows.get(paneId)!
      rows.set(paneId, { ...row, agentStatus: status, agentState: recordAgentTransition({ previousStatus: null, previousState: row.agentState, nextStatus: status, blockedReason: null, observedAt: at, observedVia: 'snapshot' }) })
    },
    reload: () => {
      shadow = EMPTY_UNREAD
      real = EMPTY_UNREAD
      model = EMPTY_NOTIFY
    },
    gap: (paneIds) => {
      missing = paneIds
    },
  }
}

/** 결정 → 짧은 모양 `[종류, pane, 결정]`. */
export function brief(decisions: readonly NotifyDecision[]): Array<[string, string, string]> {
  return decisions.map((decision) => [decision.event.kind, decision.event.row.paneId, decision.outcome.kind === 'surface' ? 'surface' : decision.outcome.reason])
}
