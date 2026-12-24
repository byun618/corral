// 개인 에이전트 대화 — 상태 조각·매칭·여는 경로 (CORR-46).
//
// # 어느 workspace 가 에이전트의 것인가 (매칭 규칙 — 재기동 뒤 다시 붙기, A7)
// 저장한 workspace id 를 쓰지 않는다 — herdr 는 닫힌 workspace id 를 다른 workspace 에 다시 준다(잘못 붙음).
// 대신 **지금 store 의 pane 안정 cwd**(herdr `cwd` — 전경 프로세스 cwd 를 접지 않은 값, `PaneRow.stableCwd`)로 가린다. 증거는 둘이다:
//   · 강한 증거 — pane 이 하나 이상이고 **모든** pane 의 안정 cwd 를 알며 전부 집 안. 레포 카드 바인딩보다 앞선다(바인딩이 낡아 herdr 가
//     다시 쓴 id 를 가리킬 수 있다 — 리뷰 r2 R2-B ⓑ). 그런 workspace 는 레포 카드에 붙지 않는다(`joinTree` 의 `agentWorkspaceIds`).
//   · 약한 증거 — 안정 cwd 가 집 안인 pane 이 하나 이상(전경 명령·집 밖 셸 탭이 섞여도 유지 — R1-C). 레포 카드에 바인딩된 workspace 는
//     안 가져가고, **바인딩을 모르면**(골격이 지금 소켓의 것이 아니거나 아직 없다 — `cardlessGate` 와 같은 근거) 약한 증거로는 고르지 않고
//     강한 증거도 하나뿐일 때만 고른다(R2-B ⓐ).
// 그래서 ① 닫힌 workspace 는 store 에 없어 null ② 같은 id 라도 pane 들의 cwd 가 집 밖이면 안 붙고 ③ 집 밖 workspace·레포 카드 workspace 도 안 붙는다.
// 잘못 붙느니 안 붙는다.
// 프로세스 기억이 없으니 새 프로세스(앱 재기동)도 같은 답을 낸다. 둘 이상이 맞으면 store 순서의 첫째 하나만 에이전트 것이다 —
// 나머지는 보통 workspace 처럼 카드 밖으로 남아 리소스 화면에서 닫을 수 있다.
//
// # 여는 경로
// 실행 도구(`agent.json`)로 `switch` 한다 — 채운 것은 claude 뿐. 거절은 집 준비 단계(`prepareAgentHome`)에서 아무것도 쓰기 전에 난다.
// 여는 요청은 한 줄로 세운다: 두 번이 겹치면 둘 다 「workspace 없음」 을 보고 workspace 를 둘 만든다.
// 방금 만든 workspace 는 store 가 아직 모를 수 있다(push 지연) — 그 id 를 기억해 store 가 그것을 보이기 전 다음 열기는 거기에 탭을 더한다(R1-B).

import type { AgentHomeRow, AgentKind, AgentTool, AgentToolRead, OpenAgentChatResult, WorkspaceRow } from '../shared/types.js'
import { isInsideHome, type PrepareAgentHomeResult } from './agent-home.js'

export const OPEN_AGENT_CHAT_CHANNEL = 'corral:openAgentChat'

/** 레포 카드 바인딩 — 골격이 지금 소켓으로 만든 것일 때만 안다(`agent-view.ts bindingsOf`). */
export type Bindings = { known: true; ids: ReadonlySet<string> } | { known: false }

/** pane 안정 cwd 로 본 그 workspace 의 증거 — 위 매칭 규칙. */
function evidenceOf(input: { workspace: WorkspaceRow; homes: readonly string[] }): 'strong' | 'weak' | 'none' {
  const panes = input.workspace.tabs.flatMap((tab) => tab.panes)
  const inside = (pane: (typeof panes)[number]): boolean => typeof pane.stableCwd === 'string' && isInsideHome({ cwd: pane.stableCwd, homes: input.homes })
  if (panes.length > 0 && panes.every(inside)) return 'strong'
  return panes.some(inside) ? 'weak' : 'none'
}

/**
 * 에이전트 workspace — 위 매칭 규칙. 없으면 null. 고르는 순서(앞이 이긴다, 같은 칸 안은 store 순서):
 *   바인딩을 알 때 — ① 강한·바인딩 아님 ② 약한·바인딩 아님 ③ 강한·바인딩(낡은 바인딩이 다시 쓴 id — **하나뿐일 때만**)
 *   바인딩을 모를 때 — 강한 증거 **하나뿐일 때만**(둘 이상이면 어느 것이 레포 것인지 몰라 고르지 않는다)
 */
export function findAgentWorkspace(input: { workspaces: readonly WorkspaceRow[]; homes: readonly string[]; bindings: Bindings }): WorkspaceRow | null {
  const { bindings } = input
  const scored = input.workspaces.map((workspace) => ({
    workspace,
    evidence: evidenceOf({ workspace, homes: input.homes }),
    bound: bindings.known && bindings.ids.has(workspace.workspaceId),
  }))
  const only = (items: typeof scored): WorkspaceRow | null => (items.length === 1 ? (items[0]?.workspace ?? null) : null)
  if (!bindings.known) return only(scored.filter((item) => item.evidence === 'strong'))
  return (
    scored.find((item) => item.evidence === 'strong' && !item.bound)?.workspace ??
    scored.find((item) => item.evidence === 'weak' && !item.bound)?.workspace ??
    only(scored.filter((item) => item.evidence === 'strong' && item.bound))
  )
}

/** 상태 조각 한 행 — `currentState` 가 내보낼 때마다 부른다. 읽기만 한다(`tool` 은 부르는 쪽이 읽어 넘긴다). */
export function agentHomeRowOf(input: {
  agentId: string
  home: string
  homes: readonly string[]
  tool: AgentToolRead
  workspaces: readonly WorkspaceRow[]
  bindings: Bindings
}): AgentHomeRow {
  return { agentId: input.agentId, home: input.home, tool: input.tool, workspace: findAgentWorkspace({ workspaces: input.workspaces, homes: input.homes, bindings: input.bindings }) }
}

/** 조각에 실린 에이전트 workspace id — 카드 밖·`tree.unregistered` 판정에서 뺀다. */
export function agentWorkspaceIds(rows: readonly AgentHomeRow[]): Set<string> {
  return new Set(rows.flatMap((row) => (row.workspace === null ? [] : [row.workspace.workspaceId])))
}

/** 실행 도구 → herdr 에이전트 kind. 값이 늘면 여기 갈래가 는다. */
function kindOf(tool: AgentTool): Exclude<AgentKind, 'shell'> {
  switch (tool) {
    case 'claude':
      return 'claude'
  }
}

/** 실패면 남은 것 — `tabId`(탭은 생겼는데 기동 거절) · `workspaceId`(workspace 는 생겼는데 첫 pane 기동 거절 — 셸 workspace 가 남는다). */
type Launched = { ok: true; workspaceId: string; tabId: string | null; paneId: string } | { ok: false; error: string; tabId: string | null; workspaceId: string | null }

export type AgentChatDeps = {
  agentId: string
  root: string
  /** 집 경로의 표기들 — 원래 경로와 실경로(준비 뒤에 푼다). */
  homesOf: (home: string) => string[]
  prepare: (input: { root: string; agentId: string }) => PrepareAgentHomeResult
  socketPath: () => string | null
  /** 링크가 live 인가 — 아니면 store 가 비었거나 덜 찼다(스냅샷 전). 열기를 `not_ready` 로 돌려보낸다(R3-A). */
  linkLive: () => boolean
  /** 지금 시각(ms) — 기억 시한(R3-B). */
  now: () => number
  workspaces: () => readonly WorkspaceRow[]
  /** 레포 카드 바인딩(지금 소켓의 골격일 때만 안다). */
  bindings: () => Bindings
  /** 실패면 남은 workspace id — 다음 열기가 그 셸 workspace 에 탭을 더하게 기억한다(R2-A). */
  openWorkspace: (input: { socketPath: string; cwd: string; kind: Exclude<AgentKind, 'shell'> }) => Promise<Launched>
  /** 실패면 만든 탭 id(`tab.create` 는 됐는데 `agent.start` 가 거절) — 없으면 null. */
  createTab: (input: { socketPath: string; workspaceId: string; cwd: string; kind: Exclude<AgentKind, 'shell'> }) => Promise<Launched>
  /** 기동에 실패한 탭(셸만 남음)을 닫는다. */
  closeTab: (input: { socketPath: string; tabId: string }) => Promise<void>
  log: (tag: string, data: Record<string, unknown>) => void
}

export function createAgentChatOpener(deps: AgentChatDeps): { open: () => Promise<OpenAgentChatResult> } {
  let chain: Promise<unknown> = Promise.resolve()
  // 방금 만든 에이전트 workspace — store 가 그것을 에이전트 workspace 로 보이기 전까지만 쓴다(R1-B). 만든 세션 소켓과 같이 둔다 —
  // 세션이 바뀌면 다른 herdr 서버의 같은 id 는 남의 workspace 다.
  const memory: Memory = { recent: null }
  const open = (): Promise<OpenAgentChatResult> => {
    const next = chain.then(() => openOnce({ deps, memory }))
    chain = next.catch(() => undefined)
    return next
  }
  return { open }
}

type Memory = { recent: { socketPath: string; workspaceId: string; at: number } | null }

/**
 * 기억 시한(R3-B) — 기억이 덮을 것은 「`workspace.create` 응답 뒤 store 가 그 workspace 의 pane 안정 cwd 를 받기까지」 push 지연 창 하나다.
 * herdr 는 만든 직후 같은 구독 소켓으로 workspace·pane 이벤트를 밀어 주므로 그 창은 수십 ms 다. 5 초는 그 두 자릿수 위 여유이고,
 * 사람이 그 id 를 닫고 다른 workspace 가 그 id 를 받기(재사용)까지 걸리는 동작보다 짧다. 지나면 매칭만 본다 —
 * 만든 workspace 는 pane 안정 cwd 가 집이라 매칭에 잡힌다.
 */
export const AGENT_CHAT_MEMORY_TTL_MS = 5_000

/**
 * 탭을 더할 workspace — store 의 에이전트 workspace, 없으면 방금 만든 것.
 * 기억은 **양성 증거가 있을 때만** 버린다(R2-A): 세션 소켓이 다르다 · 시한이 지났다(R3-B) · store 가 그 workspace 의 pane 안정 cwd 를 알고 그것이 전부 집 밖이다
 * (닫힌 뒤 다른 workspace 가 그 id 를 받음). store 에 없거나·탭 0·안정 cwd 모름(push 지연·봉투 순서)이면 유지한다 —
 * 그 사이 닫혔으면 `tab.create` 실패로 알게 되고 그때 버린다.
 */
function targetWorkspace(input: { deps: AgentChatDeps; memory: Memory; homes: readonly string[]; socketPath: string }): { workspaceId: string; remembered: boolean } | null {
  const { deps, memory } = input
  const rows = deps.workspaces()
  const found = findAgentWorkspace({ workspaces: rows, homes: input.homes, bindings: deps.bindings() })
  if (found !== null) {
    memory.recent = null
    return { workspaceId: found.workspaceId, remembered: false }
  }
  const recent = memory.recent
  if (recent === null) return null
  if (recent.socketPath !== input.socketPath || deps.now() - recent.at > AGENT_CHAT_MEMORY_TTL_MS) {
    memory.recent = null
    return null
  }
  const row = rows.find((item) => item.workspaceId === recent.workspaceId)
  const known = (row?.tabs ?? []).flatMap((tab) => tab.panes).flatMap((pane) => (typeof pane.stableCwd === 'string' ? [pane.stableCwd] : []))
  if (known.length > 0 && known.every((cwd) => !isInsideHome({ cwd, homes: input.homes }))) {
    memory.recent = null
    return null
  }
  return { workspaceId: recent.workspaceId, remembered: true }
}

async function openOnce(input: { deps: AgentChatDeps; memory: Memory }): Promise<OpenAgentChatResult> {
  const { deps, memory } = input
  const socketPath = deps.socketPath()
  if (socketPath === null) return { kind: 'rejected', reason: 'no_session', message: '붙은 herdr 세션이 없다' }
  // 준비 안 된 창(R3-A) — 스냅샷 전 store·바인딩 모름(첫 골격 전·세션 전환 직후)이면 있는 에이전트 workspace 를 못 알아봐 둘째를 만들 수 있다.
  // 잘못 붙거나 둘째를 만드느니 안 연다 — 집·herdr 를 건드리기 전에 돌려보낸다(재시도로 풀린다).
  if (!deps.linkLive() || !deps.bindings().known) {
    deps.log('agent_chat.rejected', { reason: 'not_ready' })
    return { kind: 'rejected', reason: 'not_ready', message: 'herdr 세션 상태를 아직 다 받지 못했다 — 잠시 뒤 다시 연다' }
  }
  const prepared = deps.prepare({ root: deps.root, agentId: deps.agentId })
  if (prepared.kind === 'rejected') {
    deps.log('agent_chat.rejected', { reason: prepared.reason })
    return { kind: 'rejected', reason: prepared.reason, message: prepared.message }
  }
  const kind = kindOf(prepared.tool)
  const homes = deps.homesOf(prepared.home)
  const target = targetWorkspace({ deps, memory, homes, socketPath })
  if (target !== null) {
    const tab = await deps.createTab({ socketPath, workspaceId: target.workspaceId, cwd: prepared.home, kind })
    if (tab.ok) {
      deps.log('agent_chat.tab_opened', { workspaceId: tab.workspaceId, paneId: tab.paneId, remembered: target.remembered })
      return { kind: 'opened', agentId: deps.agentId, workspaceId: tab.workspaceId, tabId: tab.tabId, paneId: tab.paneId, createdWorkspace: false }
    }
    deps.log('agent_chat.tab_failed', { workspaceId: target.workspaceId, error: tab.error, remembered: target.remembered })
    if (tab.tabId !== null) {
      // tab.create 는 됐는데 agent.start 가 거절 — 셸만 남은 탭을 닫는다(R1-B). 닫기 실패는 로그만(결과는 그대로 거절).
      await deps.closeTab({ socketPath, tabId: tab.tabId }).catch((error: unknown) => deps.log('agent_chat.tab_close_failed', { tabId: tab.tabId, error: String(error) }))
      return { kind: 'rejected', reason: 'launch_failed', message: tab.error }
    }
    // 기억한 workspace 에 탭을 못 만들었다(그 사이 닫힘 등) — 기억을 버리고 새로 연다. store 가 본 workspace 의 실패는 그대로 거절.
    if (!target.remembered) return { kind: 'rejected', reason: 'launch_failed', message: tab.error }
    memory.recent = null
  }
  const created = await deps.openWorkspace({ socketPath, cwd: prepared.home, kind })
  if (!created.ok) {
    deps.log('agent_chat.workspace_failed', { error: created.error, workspaceId: created.workspaceId })
    // 셸 workspace 가 집에 남았으면 기억한다 — 다음 열기가 또 만들지 않고 거기 탭을 더한다(R2-A).
    if (created.workspaceId !== null) memory.recent = { socketPath, workspaceId: created.workspaceId, at: deps.now() }
    return { kind: 'rejected', reason: 'launch_failed', message: created.error }
  }
  memory.recent = { socketPath, workspaceId: created.workspaceId, at: deps.now() }
  deps.log('agent_chat.workspace_opened', { workspaceId: created.workspaceId, paneId: created.paneId })
  return { kind: 'opened', agentId: deps.agentId, workspaceId: created.workspaceId, tabId: created.tabId, paneId: created.paneId, createdWorkspace: true }
}

/** 여는 IPC — 우리 창(`allowed`)만. 다른 발신자는 집을 건드리기 전에 거절한다. */
export function registerAgentChatIpc<TEvent>(input: {
  handle: (channel: string, listener: (event: TEvent) => unknown) => void
  allowed: (event: TEvent) => boolean
  open: () => Promise<OpenAgentChatResult>
}): void {
  input.handle(OPEN_AGENT_CHAT_CHANNEL, (event): Promise<OpenAgentChatResult> | OpenAgentChatResult =>
    input.allowed(event) ? input.open() : { kind: 'rejected', reason: 'not_allowed', message: '허용되지 않은 발신자' })
}
