// 폰 에이전트 알림 판정 시험의 세계 (CORR-75) — 레포 pane 과 개인 에이전트 대화를 한 상태 묶음에 싣고 훅과 같은 순서(그림자 장부 → 판정 → 장부 반영 뒤 한 번 더)로 돌린다.
// 판정 입력은 훅과 같은 조립 함수(`notifyInputOf`)·같은 판정(`notifyTick`)으로 — 여기서 복제하지 않는다(리뷰 r1 A).
// 상태 전이는 main 과 같은 `recordAgentTransition`. 경로·이름은 가짜다 — 에이전트 집은 홈 아래(`/fx/home/agents/<id>`, C7④). 에이전트 이름은 「비서」·「개인」.
import { recordAgentTransition } from '../../shared/agent-state.js'
import { inboxRows, type InboxRow } from '../../shared/inbox.js'
import { NOW, pane, repo, worktree } from '../../shared/inbox.fixture.js'
import { DEFAULT_SETTINGS, type Settings } from '../../shared/terminal-settings.js'
import { EMPTY_SESSION_DIGEST, type AgentHomeRow, type AgentStatus, type BlockedReason, type LinkState, type PaneRow, type SessionDigest, type TabRow } from '../../shared/types.js'
import { EMPTY_NOTIFY_MODELS, notifyInputOf, notifyTick, shadowStep, type NotifyDecision, type NotifyModels, type NotifyState } from './notify-events.js'
import { EMPTY_UNREAD, ingest, ledgerInputOf, type UnreadModel } from './unread.js'

export { NOW }

export const HOME = '/fx/home'
export const agentHome = (agentId: string): string => `${HOME}/agents/${agentId}`
const REPO_WT = '/fx/repo/.wt/a'

/** 대화 하나 = 탭 하나. `panes[0]` 이 먼저, `focus` 가 있으면 그 pane 이 보일 pane. `agent: null` = 감지 전·셸. */
export type ChatSpec = { tab: string; panes: { id: string; agent: string | null; title?: string }[]; focus?: string }
export type AgentSpec = { agentId: string; name: string; chats: ChatSpec[] }

/** `deadline` = 훅이 타이머를 거는 다음 판정 시각(`notifyTick`) — 시험은 시계를 거기로 옮겨 상태 없이 `tick` 만 다시 부른다(A14). */
export type Tick = { decisions: NotifyDecision[]; agentDecisions: NotifyDecision[]; deadline: number | null }

export type AgentWorld = {
  move: (input: { paneId: string; status: AgentStatus; at: number; reason?: BlockedReason }) => void
  digest: (input: { paneId: string; patch: Partial<SessionDigest> }) => void
  /** main 이 그 pane 을 새로 본다(이력 없음, 지금 상태만). */
  reseen: (input: { paneId: string; status: AgentStatus; at: number; reason?: BlockedReason }) => void
  /** 상태 묶음 하나 — 이번 결정. */
  tick: (now: number) => Tick
  watch: (paneId: string | null) => void
  settings: (patch: Partial<Settings>) => void
  /** 렌더러 재적재 — 장부·판정 상태를 비운다(main 상태는 그대로). */
  reload: () => void
  /** 대화를 더한다(첫 묶음 뒤 새로 생긴 대화). 이미 지나온 전이를 main 이 기록해 둔 채로. */
  openChat: (input: { agentId: string; chat: ChatSpec; steps: Array<[AgentStatus, number, BlockedReason?]> }) => void
  /** 재연결 틈 — 다음 묶음들에서 모든 pane 을 뺀다(`true`), 되돌림(`false`). */
  gap: (on: boolean) => void
  /** link 단계 — live 아니면 폰 목록이 아직(에이전트 대화 0). */
  link: (phase: LinkState['phase']) => void
  /** 지금 상태 묶음 — 판정이 받는 그대로. */
  state: () => NotifyState & { agentHomes: AgentHomeRow[]; link: LinkState }
  /** 받은 함 분류(진짜 장부 — 워커 뺌). */
  inbox: () => InboxRow[]
  models: () => NotifyModels
}

export function liveLink(phase: LinkState['phase'] = 'live'): LinkState {
  return { phase, sessionName: 'default', attempt: 0, nextRetryInMs: null, lastError: null, lastPushAt: null, bufferedAtSnapshot: null, lastResyncAt: null, lastResyncNote: null, resyncCount: 0, droppingPush: false }
}

function freshPane(input: { id: string; agent: string | null; title?: string; cwd: string }): PaneRow {
  return pane(input.id, input.agent, {
    agentStatus: 'idle',
    cwd: input.cwd,
    agentSession: input.agent === 'claude' ? { kind: 'id', agent: 'claude', source: 'fixture', id: `s-${input.id}` } : null,
    digest: input.agent === 'claude' ? { providerTitle: input.title ?? `대화 ${input.id}`, firstPrompt: '가짜 발화' } : { providerTitle: null },
    agentState: { observedAt: NOW - 60_000, history: [] },
  })
}

/**
 * `repoPanes` = 레포 worktree 하나의 pane(탭 하나씩), `agents` = 에이전트 집. `withAgents: false` 로 만든 세계는 같은 열에서 에이전트 대화를 뺀 것(C2 대조군) —
 * 상태 묶음의 `agentHomes` 가 빈 칸이다(에이전트 칸을 모르는 옛 상태와 같은 입력).
 */
export function makeAgentWorld(input: { repoPanes: string[]; agents: AgentSpec[]; withAgents?: boolean }): AgentWorld {
  const withAgents = input.withAgents !== false
  const rows = new Map<string, PaneRow>()
  for (const id of input.repoPanes) rows.set(id, freshPane({ id, agent: 'claude', title: `레포 ${id}`, cwd: REPO_WT }))
  const agents = input.agents.map((agent) => ({ ...agent, chats: [...agent.chats] }))
  for (const agent of agents) for (const chat of agent.chats) for (const spec of chat.panes) rows.set(spec.id, freshPane({ ...spec, cwd: agentHome(agent.agentId) }))
  let settings: Settings = { ...DEFAULT_SETTINGS }
  let watched: string | null = null
  let shadow: UnreadModel = EMPTY_UNREAD
  let real: UnreadModel = EMPTY_UNREAD
  let models: NotifyModels = EMPTY_NOTIFY_MODELS
  let gapped = false
  let phase: LinkState['phase'] = 'live'

  const tabOf = (input: { workspaceId: string; chat: ChatSpec; order: number }): TabRow => ({
    tabId: input.chat.tab,
    workspaceId: input.workspaceId,
    label: '',
    number: input.order + 1,
    order: input.order,
    agentStatus: 'idle',
    focused: false,
    panes: input.chat.panes.map((spec) => ({ ...rows.get(spec.id)!, tabId: input.chat.tab, workspaceId: input.workspaceId, focused: input.chat.focus === spec.id })),
    digest: EMPTY_SESSION_DIGEST,
  })
  const state = () => {
    const repoPanes = gapped ? [] : input.repoPanes.map((id) => rows.get(id)!)
    const agentHomes: AgentHomeRow[] = agents.map((agent) => ({
      agentId: agent.agentId,
      name: agent.name,
      home: agentHome(agent.agentId),
      tool: { kind: 'ok', tool: 'claude' },
      workspace: gapped ? null : { workspaceId: `ws-${agent.agentId}`, label: 'agent', number: 1, agentStatus: 'idle', focused: false, tabs: agent.chats.map((chat, order) => tabOf({ workspaceId: `ws-${agent.agentId}`, chat, order })) },
    }))
    return {
      repos: [repo([worktree({ path: REPO_WT, branch: 'a', panes: repoPanes })])],
      retainedAgents: [],
      orchestrationLineage: { state: 'ready' as const, entries: [] },
      integrations: [],
      home: HOME,
      link: liveLink(phase),
      agentHomes: withAgents ? agentHomes : [],
    }
  }
  const step = (now: number, current: ReturnType<typeof state>): Tick => {
    const result = notifyTick(models, notifyInputOf({ now, state: current, shadow, ledger: real.panes, watching: watched, settings }))
    models = result.models
    return { decisions: result.decisions, agentDecisions: result.agentDecisions, deadline: result.deadline }
  }
  // 훅과 같은 순서 — 한 렌더 전의 진짜 장부로 먼저, 장부가 바뀌었으면 한 번 더.
  const decide = (now: number): Tick => {
    const current = state()
    shadow = shadowStep(shadow, current)
    const next = ingest(real, { ...ledgerInputOf(current), activeWorktree: null, attentive: watched !== null, watched: watched === null ? null : { paneId: watched, since: now } })
    const first = step(now, current)
    if (next.panes === real.panes) {
      real = next
      return first
    }
    real = next
    const second = step(now, current)
    return { decisions: [...first.decisions, ...second.decisions], agentDecisions: [...first.agentDecisions, ...second.agentDecisions], deadline: second.deadline }
  }
  const transition = (input: { paneId: string; status: AgentStatus; at: number; reason?: BlockedReason; via: 'event' | 'snapshot' }) => {
    const row = rows.get(input.paneId)!
    const agentState = recordAgentTransition({ previousStatus: input.via === 'snapshot' ? null : row.agentStatus, previousState: row.agentState, nextStatus: input.status, blockedReason: input.reason ?? null, observedAt: input.at, observedVia: input.via })
    rows.set(input.paneId, { ...row, agentStatus: input.status, agentState })
  }
  return {
    move: (step) => transition({ ...step, via: 'event' }),
    reseen: (step) => transition({ ...step, via: 'snapshot' }),
    digest: ({ paneId, patch }) => {
      const row = rows.get(paneId)!
      rows.set(paneId, { ...row, digest: { ...row.digest, ...patch } })
    },
    tick: decide,
    watch: (paneId) => {
      watched = paneId
    },
    settings: (patch) => {
      settings = { ...settings, ...patch }
    },
    reload: () => {
      shadow = EMPTY_UNREAD
      real = EMPTY_UNREAD
      models = EMPTY_NOTIFY_MODELS
    },
    openChat: ({ agentId, chat, steps }) => {
      const agent = agents.find((one) => one.agentId === agentId)!
      for (const spec of chat.panes) {
        let row = freshPane({ ...spec, cwd: agentHome(agentId) })
        for (const [status, at, reason] of steps) row = { ...row, agentStatus: status, agentState: recordAgentTransition({ previousStatus: row.agentStatus, previousState: row.agentState, nextStatus: status, blockedReason: reason ?? null, observedAt: at, observedVia: 'event' }) }
        rows.set(spec.id, row)
      }
      agent.chats.push(chat)
    },
    gap: (on) => {
      gapped = on
    },
    link: (next) => {
      phase = next
    },
    state,
    inbox: () => inboxRows({ state: state(), unread: real.panes }),
    models: () => models,
  }
}

/** 결정 → 짧은 모양 `[종류, pane, 사유, 결정]`. */
export function briefAgent(decisions: readonly NotifyDecision[]): Array<[string, string, string | null, string]> {
  return decisions.map((decision) => [decision.event.kind, decision.event.row.paneId, decision.event.wait, decision.outcome.kind === 'surface' ? 'surface' : decision.outcome.reason])
}

/** 시험 기본 세계 — 레포 pane `r1`·`r2`, 에이전트 「비서」(대화 `a1` — 제목에 집 경로·홈 경로, `a2`) · 「개인」(대화 `b1`), 「비서」 의 쪼갠 탭(보일 pane 셸 `s-sh`, 안 보이는 claude `s-cl`) · 감지 전 대화 `n1`. */
export function standardAgents(): AgentSpec[] {
  return [
    {
      agentId: 'default',
      name: '비서',
      chats: [
        { tab: 't-a1', panes: [{ id: 'a1', agent: 'claude', title: `${agentHome('default')}/notes/오늘.md 와 ${HOME}/other/계획.md 정리` }] },
        { tab: 't-a2', panes: [{ id: 'a2', agent: 'claude', title: '자리 고르기' }] },
        { tab: 't-split', panes: [{ id: 's-cl', agent: 'claude', title: '쪼갠 탭 claude' }, { id: 's-sh', agent: null }], focus: 's-sh' },
        { tab: 't-n1', panes: [{ id: 'n1', agent: null }] },
      ],
    },
    { agentId: 'personal', name: '개인', chats: [{ tab: 't-b1', panes: [{ id: 'b1', agent: 'claude', title: '개인 대화' }] }] },
  ]
}
