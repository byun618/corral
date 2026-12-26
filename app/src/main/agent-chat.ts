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
//
// # 여러 에이전트 (CORR-56)
// 매칭은 에이전트마다 그 집 표기로 돈다 — 집은 집 루트의 형제 폴더라 한 workspace 에 두 에이전트의 강한 증거가 함께 설 수 없다. 약한 증거는 섞일 수 있어
// (한 workspace 에 A 집 pane·B 집 pane) 목록 순서대로 앞 에이전트가 가져간 workspace 는 뒤 에이전트 후보에서 뺀다(`claimAgentWorkspaces` — 한 workspace 는 한 에이전트).
// 방금 만든 workspace 기억은 에이전트마다 따로 둔다 — B 의 기억으로 A 를 열면 B workspace 에 A 탭을 더한다(M4④).
// 열기·만들기·보관은 **한 직렬 줄**에 선다(D10) — 같은 에이전트에 「새 대화」 와 「보관」 이 겹쳐도 둘 중 하나만 효과가 난다(M9).
// 렌더러가 준 `agentId` 는 형식(`isAgentId`)과 지금 목록 소속을 경로 조립·herdr 요청 전에 다시 본다(M3).

import { DEFAULT_AGENT_ID, isAgentId } from '../shared/agent-name.js'
import type { AgentHomeRow, AgentKind, AgentTool, AgentToolRead, ArchiveAgentResult, CreateAgentResult, OpenAgentChatResult, RetainedAgentRow, WorkspaceRow } from '../shared/types.js'
import { homeIsDirectory, isInsideHome, type AgentEntry, type ArchiveAgentHomeResult, type CreateAgentHomeResult, type PrepareAgentHomeResult } from './agent-home.js'

export const OPEN_AGENT_CHAT_CHANNEL = 'corral:openAgentChat'
export const CREATE_AGENT_CHANNEL = 'corral:createAgent'
export const ARCHIVE_AGENT_CHANNEL = 'corral:archiveAgent'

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

/** 상태 조각 한 행 — `currentState` 가 내보낼 때마다 부른다. 읽기만 한다(`tool`·`name` 은 부르는 쪽이 읽어 넘긴다). */
export function agentHomeRowOf(input: {
  agentId: string
  /** `agent.json` 이름(CORR-56) — 없으면 null. */
  name?: string | null
  home: string
  homes: readonly string[]
  tool: AgentToolRead
  workspaces: readonly WorkspaceRow[]
  bindings: Bindings
}): AgentHomeRow {
  return { agentId: input.agentId, name: input.name ?? null, home: input.home, tool: input.tool, workspace: findAgentWorkspace({ workspaces: input.workspaces, homes: input.homes, bindings: input.bindings }) }
}

/**
 * 에이전트마다 workspace 를 고른다 (CORR-56) — 목록 순서대로 매칭 규칙(`findAgentWorkspace`)을 돌리되, 앞 에이전트가 가져간 workspace 는
 * 뒤 에이전트 후보에서 뺀다(약한 증거가 섞인 workspace 가 두 행에 동시에 실리지 않게). 강한 증거는 서로 겹칠 수 없어 빼도 결과가 같다.
 */
export function claimAgentWorkspaces(input: {
  agents: readonly { agentId: string; homes: readonly string[] }[]
  workspaces: readonly WorkspaceRow[]
  bindings: Bindings
}): Map<string, WorkspaceRow | null> {
  const taken = new Set<string>()
  const claimed = new Map<string, WorkspaceRow | null>()
  for (const agent of input.agents) {
    const found = findAgentWorkspace({ workspaces: input.workspaces.filter((row) => !taken.has(row.workspaceId)), homes: agent.homes, bindings: input.bindings })
    if (found !== null) taken.add(found.workspaceId)
    claimed.set(agent.agentId, found)
  }
  return claimed
}

/**
 * 그 집 표기들 안에 pane 이 있는가 — 안정 cwd **또는** cwd(전경) 중 하나라도 집 안이면 센다(보관 막기 D5·F7 — 어느 workspace 든, 모르면 안 옮긴다).
 * 둘 다 null 인 pane 은 세지 않는다 — 세면 어느 레포의 cwd 미상 pane 하나가 모든 보관을 막는다(방금 연 대화는 기억 시한이 덮는다).
 */
export function panesInsideHome(input: { workspaces: readonly WorkspaceRow[]; homes: readonly string[] }): string[] {
  return input.workspaces.flatMap((row) => row.tabs.flatMap((tab) => tab.panes)).flatMap((pane) => {
    const inside = [pane.stableCwd, pane.cwd].some((cwd) => typeof cwd === 'string' && isInsideHome({ cwd, homes: input.homes }))
    return inside ? [pane.paneId] : []
  })
}

/** 목록 한 에이전트의 집 표기 — 집 자신이 심링크면 원래 경로만(G2 — `agent-view.ts agentEntrySpellings` 와 같은 규칙). */
function entryHomes(input: { deps: AgentChatDeps; agent: AgentEntry }): string[] {
  return input.agent.tool.kind === 'unsafe_home' ? [input.agent.home] : input.deps.homesOf(input.agent.home)
}

/** 그 집의 「끝난 대화」 보존 행(cwd 가 집 안) — 보관 때 걷는다(M7③). */
export function retainedInsideHome(input: { retained: readonly RetainedAgentRow[]; homes: readonly string[] }): string[] {
  return input.retained.flatMap((row) => (row.cwd !== null && isInsideHome({ cwd: row.cwd, homes: input.homes }) ? [row.paneId] : []))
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
  root: string
  /** 지금 에이전트 목록(`agent-home.ts listAgents`) — 열기·보관이 id 소속을 보고, 매칭이 앞 에이전트가 가져간 workspace 를 뺀다. */
  agents: () => AgentEntry[]
  /** 집 경로의 표기들 — 원래 경로와 실경로(준비 뒤에 푼다). */
  homesOf: (home: string) => string[]
  prepare: (input: { root: string; agentId: string }) => PrepareAgentHomeResult
  /** 만들기(CORR-56) — `agent-home.ts createAgentHome`. */
  create: (input: { root: string; name: unknown }) => CreateAgentHomeResult
  /** 보관(CORR-56) — `agent-home.ts archiveAgentHome`. 검증은 이 줄이 먼저 한다. */
  archive: (input: { root: string; agentId: string; now: Date }) => ArchiveAgentHomeResult
  /** 보관한 집의 「끝난 대화」 보존 행을 걷는다(M7③) — 집 표기들을 준다. */
  forgetRetained: (homes: readonly string[]) => void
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

export type AgentRequests = {
  open: (input: unknown) => Promise<OpenAgentChatResult>
  create: (input: unknown) => Promise<CreateAgentResult>
  archive: (input: unknown) => Promise<ArchiveAgentResult>
}

export function createAgentChatOpener(deps: AgentChatDeps): AgentRequests {
  let chain: Promise<unknown> = Promise.resolve()
  // 방금 만든 에이전트 workspace — 에이전트마다(M4④). store 가 그것을 에이전트 workspace 로 보이기 전까지만 쓴다(R1-B). 만든 세션 소켓과 같이 둔다 —
  // 세션이 바뀌면 다른 herdr 서버의 같은 id 는 남의 workspace 다.
  const memories = new Map<string, Memory>()
  const memoryOf = (agentId: string): Memory => {
    const found = memories.get(agentId)
    if (found !== undefined) return found
    const made: Memory = { recent: null }
    memories.set(agentId, made)
    return made
  }
  /** 한 직렬 줄(D10) — 앞 요청이 끝나야(성공·실패 무관) 다음이 돈다. */
  const queue = <T>(run: () => Promise<T> | T): Promise<T> => {
    const next = chain.then(run)
    chain = next.catch(() => undefined)
    return next
  }
  return {
    open: (input) => queue(() => openRequest({ deps, input, memoryOf })),
    create: (input) => queue(() => createRequest({ deps, input })),
    archive: (input) => queue(() => archiveRequest({ deps, input, memoryOf })),
  }
}

type Memory = { recent: { socketPath: string; workspaceId: string; at: number } | null }

/** 렌더러 입력에서 `agentId` 를 꺼낸다 — 객체이고 `agentId` 가 id 형식이며 지금 목록에 있을 때만(M3). */
function agentOf(input: { deps: AgentChatDeps; value: unknown }): AgentEntry | null {
  const value = input.value
  if (typeof value !== 'object' || value === null || !('agentId' in value)) return null
  const agentId = value.agentId
  if (!isAgentId(agentId)) return null
  return input.deps.agents().find((agent) => agent.agentId === agentId) ?? null
}

/** 다른 에이전트가 앞서 가져간 workspace — 이 에이전트 매칭 후보에서 뺀다(`claimAgentWorkspaces`). */
function claimedByOthers(input: { deps: AgentChatDeps; agentId: string; rows: readonly WorkspaceRow[] }): Set<string> {
  const agents = input.deps.agents()
  const index = agents.findIndex((agent) => agent.agentId === input.agentId)
  const before = agents.slice(0, Math.max(index, 0)).map((agent) => ({ agentId: agent.agentId, homes: entryHomes({ deps: input.deps, agent }) }))
  const claimed = claimAgentWorkspaces({ agents: before, workspaces: input.rows, bindings: input.deps.bindings() })
  return new Set([...claimed.values()].flatMap((row) => (row === null ? [] : [row.workspaceId])))
}

async function openRequest(input: { deps: AgentChatDeps; input: unknown; memoryOf: (agentId: string) => Memory }): Promise<OpenAgentChatResult> {
  const agent = agentOf({ deps: input.deps, value: input.input })
  // 기본이 아닌 에이전트는 집이 실제 폴더로 있을 때만 연다(F12) — 목록이 낡았어도(F8 직전 목록) 보관한·사라진 집을 준비가 다시 만들지 않는다.
  // 기본만 「없으면 첫 대화 때 준비」(CORR-46).
  if (agent === null || (agent.agentId !== DEFAULT_AGENT_ID && !homeIsDirectory(agent.home))) {
    input.deps.log('agent_chat.rejected', { reason: 'unknown_agent' })
    return { kind: 'rejected', reason: 'unknown_agent', message: '모르는 에이전트다 — 목록을 다시 받은 뒤 연다' }
  }
  return openOnce({ deps: input.deps, agentId: agent.agentId, memory: input.memoryOf(agent.agentId) })
}

function createRequest(input: { deps: AgentChatDeps; input: unknown }): CreateAgentResult {
  const value = input.input
  const name = typeof value === 'object' && value !== null && 'name' in value ? value.name : undefined
  const created = input.deps.create({ root: input.deps.root, name })
  if (created.kind === 'rejected') {
    input.deps.log('agent_create.rejected', { reason: created.reason })
    return created
  }
  input.deps.log('agent_create.created', { agentId: created.agentId })
  return { kind: 'created', agentId: created.agentId, name: created.name }
}

/**
 * 보관(D4·D5·M7) — 순서: id 검증·목록 소속 → 기본 거절 → store 준비(링크 live) → 그 집 안 pane(어느 workspace 든)·방금 만든 workspace 기억
 * (store 가 아직 못 본 pane — 모르면 안 옮긴다) → 옮기기 → 그 집 보존 행 걷기.
 */
function archiveRequest(input: { deps: AgentChatDeps; input: unknown; memoryOf: (agentId: string) => Memory }): ArchiveAgentResult {
  const { deps } = input
  const value = input.input
  const rawId = typeof value === 'object' && value !== null && 'agentId' in value ? value.agentId : undefined
  if (rawId === DEFAULT_AGENT_ID) return { kind: 'rejected', reason: 'default_agent', message: '기본 에이전트는 보관하지 않는다' }
  const agent = agentOf({ deps, value })
  if (agent === null) return { kind: 'rejected', reason: 'unknown_agent', message: '모르는 에이전트다' }
  if (!deps.linkLive()) return { kind: 'rejected', reason: 'not_ready', message: 'herdr 세션 상태를 아직 다 받지 못했다 — 잠시 뒤 다시 보관한다' }
  const homes = entryHomes({ deps, agent })
  const panes = panesInsideHome({ workspaces: deps.workspaces(), homes })
  const memory = input.memoryOf(agent.agentId)
  const recent = memory.recent !== null && deps.now() - memory.recent.at <= AGENT_CHAT_MEMORY_TTL_MS
  if (panes.length > 0 || recent) {
    deps.log('agent_archive.rejected', { reason: 'has_panes', agentId: agent.agentId, panes: panes.length, recent })
    return { kind: 'rejected', reason: 'has_panes', message: '이 에이전트의 열린 대화가 있다 — 대화를 먼저 닫는다' }
  }
  const moved = deps.archive({ root: deps.root, agentId: agent.agentId, now: new Date(deps.now()) })
  if (moved.kind === 'failed') {
    deps.log('agent_archive.failed', { agentId: agent.agentId })
    return { kind: 'rejected', reason: 'archive_failed', message: moved.message }
  }
  memory.recent = null
  deps.forgetRetained(homes)
  deps.log('agent_archive.archived', { agentId: agent.agentId })
  return { kind: 'archived', agentId: agent.agentId, archivedTo: moved.archivedTo }
}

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
function targetWorkspace(input: { deps: AgentChatDeps; agentId: string; memory: Memory; homes: readonly string[]; socketPath: string }): { workspaceId: string; remembered: boolean } | null {
  const { deps, memory } = input
  const rows = deps.workspaces()
  const others = claimedByOthers({ deps, agentId: input.agentId, rows })
  const found = findAgentWorkspace({ workspaces: rows.filter((row) => !others.has(row.workspaceId)), homes: input.homes, bindings: deps.bindings() })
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

async function openOnce(input: { deps: AgentChatDeps; agentId: string; memory: Memory }): Promise<OpenAgentChatResult> {
  const { deps, memory, agentId } = input
  const socketPath = deps.socketPath()
  if (socketPath === null) return { kind: 'rejected', reason: 'no_session', message: '붙은 herdr 세션이 없다' }
  // 준비 안 된 창(R3-A) — 스냅샷 전 store·바인딩 모름(첫 골격 전·세션 전환 직후)이면 있는 에이전트 workspace 를 못 알아봐 둘째를 만들 수 있다.
  // 잘못 붙거나 둘째를 만드느니 안 연다 — 집·herdr 를 건드리기 전에 돌려보낸다(재시도로 풀린다).
  if (!deps.linkLive() || !deps.bindings().known) {
    deps.log('agent_chat.rejected', { reason: 'not_ready' })
    return { kind: 'rejected', reason: 'not_ready', message: 'herdr 세션 상태를 아직 다 받지 못했다 — 잠시 뒤 다시 연다' }
  }
  const prepared = deps.prepare({ root: deps.root, agentId })
  if (prepared.kind === 'rejected') {
    deps.log('agent_chat.rejected', { reason: prepared.reason })
    return { kind: 'rejected', reason: prepared.reason, message: prepared.message }
  }
  const kind = kindOf(prepared.tool)
  const homes = deps.homesOf(prepared.home)
  const target = targetWorkspace({ deps, agentId, memory, homes, socketPath })
  if (target !== null) {
    const tab = await deps.createTab({ socketPath, workspaceId: target.workspaceId, cwd: prepared.home, kind })
    if (tab.ok) {
      deps.log('agent_chat.tab_opened', { workspaceId: tab.workspaceId, paneId: tab.paneId, remembered: target.remembered })
      return { kind: 'opened', agentId, workspaceId: tab.workspaceId, tabId: tab.tabId, paneId: tab.paneId, createdWorkspace: false }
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
  return { kind: 'opened', agentId, workspaceId: created.workspaceId, tabId: created.tabId, paneId: created.paneId, createdWorkspace: true }
}

/** 여는·만드는·보관 IPC — 우리 창(`allowed`)만. 다른 발신자는 집을 건드리기 전에 거절한다. 입력은 unknown 으로 받아 줄 안에서 다시 본다(M3). */
export function registerAgentChatIpc<TEvent>(input: {
  handle: (channel: string, listener: (event: TEvent, value: unknown) => unknown) => void
  allowed: (event: TEvent) => boolean
  requests: AgentRequests
}): void {
  const denied: { kind: 'rejected'; reason: 'not_allowed'; message: string } = { kind: 'rejected', reason: 'not_allowed', message: '허용되지 않은 발신자' }
  input.handle(OPEN_AGENT_CHAT_CHANNEL, (event, value): Promise<OpenAgentChatResult> | OpenAgentChatResult => (input.allowed(event) ? input.requests.open(value) : denied))
  input.handle(CREATE_AGENT_CHANNEL, (event, value): Promise<CreateAgentResult> | CreateAgentResult => (input.allowed(event) ? input.requests.create(value) : denied))
  input.handle(ARCHIVE_AGENT_CHANNEL, (event, value): Promise<ArchiveAgentResult> | ArchiveAgentResult => (input.allowed(event) ? input.requests.archive(value) : denied))
}
