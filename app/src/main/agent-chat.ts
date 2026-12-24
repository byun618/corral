// 개인 에이전트 대화 — 상태 조각·매칭·여는 경로 (CORR-46).
//
// # 어느 workspace 가 에이전트의 것인가 (매칭 규칙 — 재기동 뒤 다시 붙기, A7)
// 저장한 workspace id 를 쓰지 않는다 — herdr 는 닫힌 workspace id 를 다른 workspace 에 다시 준다(잘못 붙음).
// 대신 **지금 store 의 pane 안정 cwd**(herdr `cwd` — 전경 프로세스 cwd 를 접지 않은 값, `PaneRow.stableCwd`)로 가린다:
// 안정 cwd 가 집 폴더 안인 pane 이 **하나 이상**이고, 레포 카드에 바인딩된 workspace(골격의 `openWorkspaceId`)가 **아닌** workspace.
// 그래서 ① 닫힌 workspace 는 store 에 없어 null ② 같은 id 라도 pane 들의 cwd 가 집 밖이면 안 붙고 ③ 집 밖 workspace(레포 카드 것 포함)도 안 붙는다.
// 전경 명령·셸 탭이 집 밖으로 가도(전경 cwd) 풀리지 않는다(리뷰 r1 R1-C — 옛 규칙은 접힌 cwd 「전부 집 안」 이라 풀렸다).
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

/** 에이전트 workspace — 위 매칭 규칙. 없으면 null. `boundWorkspaceIds` = 레포 카드에 바인딩된 workspace id(골격). */
export function findAgentWorkspace(input: { workspaces: readonly WorkspaceRow[]; homes: readonly string[]; boundWorkspaceIds: ReadonlySet<string> }): WorkspaceRow | null {
  for (const workspace of input.workspaces) {
    if (input.boundWorkspaceIds.has(workspace.workspaceId)) continue
    const panes = workspace.tabs.flatMap((tab) => tab.panes)
    if (panes.some((pane) => typeof pane.stableCwd === 'string' && isInsideHome({ cwd: pane.stableCwd, homes: input.homes }))) return workspace
  }
  return null
}

/** 상태 조각 한 행 — `currentState` 가 내보낼 때마다 부른다. 읽기만 한다(`tool` 은 부르는 쪽이 읽어 넘긴다). */
export function agentHomeRowOf(input: {
  agentId: string
  home: string
  homes: readonly string[]
  tool: AgentToolRead
  workspaces: readonly WorkspaceRow[]
  boundWorkspaceIds: ReadonlySet<string>
}): AgentHomeRow {
  return { agentId: input.agentId, home: input.home, tool: input.tool, workspace: findAgentWorkspace({ workspaces: input.workspaces, homes: input.homes, boundWorkspaceIds: input.boundWorkspaceIds }) }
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

type Launched = { ok: true; workspaceId: string; tabId: string | null; paneId: string } | { ok: false; error: string; tabId: string | null }

export type AgentChatDeps = {
  agentId: string
  root: string
  /** 집 경로의 표기들 — 원래 경로와 실경로(준비 뒤에 푼다). */
  homesOf: (home: string) => string[]
  prepare: (input: { root: string; agentId: string }) => PrepareAgentHomeResult
  socketPath: () => string | null
  workspaces: () => readonly WorkspaceRow[]
  /** 레포 카드에 바인딩된 workspace id(골격) — 매칭에서 뺀다. */
  boundWorkspaceIds: () => ReadonlySet<string>
  /** 실패면 `tabId` — `workspace.create` 는 만든 workspace 를 남길 수 있어 결과에 싣지 않는다(셸 pane 이 집에 남으면 다음 열기가 거기 탭을 더한다). */
  openWorkspace: (input: { socketPath: string; cwd: string; kind: Exclude<AgentKind, 'shell'> }) => Promise<Launched>
  /** 실패면 만든 탭 id(`tab.create` 는 됐는데 `agent.start` 가 거절) — 없으면 null. */
  createTab: (input: { socketPath: string; workspaceId: string; cwd: string; kind: Exclude<AgentKind, 'shell'> }) => Promise<Launched>
  /** 기동에 실패한 탭(셸만 남음)을 닫는다. */
  closeTab: (input: { socketPath: string; tabId: string }) => Promise<void>
  log: (tag: string, data: Record<string, unknown>) => void
}

export function createAgentChatOpener(deps: AgentChatDeps): { open: () => Promise<OpenAgentChatResult> } {
  let chain: Promise<unknown> = Promise.resolve()
  // 방금 만든 에이전트 workspace — store 가 그것을 에이전트 workspace 로 보이기 전까지만 쓴다(R1-B).
  const memory: { recent: string | null } = { recent: null }
  const open = (): Promise<OpenAgentChatResult> => {
    const next = chain.then(() => openOnce({ deps, memory }))
    chain = next.catch(() => undefined)
    return next
  }
  return { open }
}

/**
 * 탭을 더할 workspace — store 의 에이전트 workspace, 없으면 방금 만든 것(store 가 아직 그 id 를 모를 때만).
 * store 가 그 id 를 아는데 에이전트 workspace 가 아니면(닫힌 뒤 다른 workspace 가 그 id 를 받음 등) 기억을 버린다.
 */
function targetWorkspace(input: { deps: AgentChatDeps; memory: { recent: string | null }; homes: readonly string[] }): { workspaceId: string; remembered: boolean } | null {
  const { deps, memory } = input
  const rows = deps.workspaces()
  const found = findAgentWorkspace({ workspaces: rows, homes: input.homes, boundWorkspaceIds: deps.boundWorkspaceIds() })
  if (found !== null) {
    memory.recent = null
    return { workspaceId: found.workspaceId, remembered: false }
  }
  if (memory.recent === null) return null
  if (rows.some((row) => row.workspaceId === memory.recent)) {
    memory.recent = null
    return null
  }
  return { workspaceId: memory.recent, remembered: true }
}

async function openOnce(input: { deps: AgentChatDeps; memory: { recent: string | null } }): Promise<OpenAgentChatResult> {
  const { deps, memory } = input
  const socketPath = deps.socketPath()
  if (socketPath === null) return { kind: 'rejected', reason: 'no_session', message: '붙은 herdr 세션이 없다' }
  const prepared = deps.prepare({ root: deps.root, agentId: deps.agentId })
  if (prepared.kind === 'rejected') {
    deps.log('agent_chat.rejected', { reason: prepared.reason })
    return { kind: 'rejected', reason: prepared.reason, message: prepared.message }
  }
  const kind = kindOf(prepared.tool)
  const homes = deps.homesOf(prepared.home)
  const target = targetWorkspace({ deps, memory, homes })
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
    deps.log('agent_chat.workspace_failed', { error: created.error })
    return { kind: 'rejected', reason: 'launch_failed', message: created.error }
  }
  memory.recent = created.workspaceId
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
