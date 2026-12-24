// 개인 에이전트 대화 — 상태 조각·매칭·여는 경로 (CORR-46).
//
// # 어느 workspace 가 에이전트의 것인가 (매칭 규칙 — 재기동 뒤 다시 붙기, A7)
// 저장한 workspace id 를 쓰지 않는다 — herdr 는 닫힌 workspace id 를 다른 workspace 에 다시 준다(잘못 붙음).
// 대신 **지금 store 의 pane cwd** 로 가린다: cwd 를 아는 pane 이 하나 이상이고 그 **전부가 집 폴더 안**인 workspace.
// 그래서 ① 닫힌 workspace 는 store 에 없어 null ② 같은 id 라도 cwd 가 집 밖이면 붙지 않고 ③ 집 밖 pane 이 섞인 workspace 도 붙지 않는다.
// 프로세스 기억이 없으니 새 프로세스(앱 재기동)도 같은 답을 낸다. 둘 이상이 맞으면 store 순서의 첫째 하나만 에이전트 것이다 —
// 나머지는 보통 workspace 처럼 카드 밖으로 남아 리소스 화면에서 닫을 수 있다.
//
// # 여는 경로
// 실행 도구(`agent.json`)로 `switch` 한다 — 채운 것은 claude 뿐. 거절은 집 준비 단계(`prepareAgentHome`)에서 아무것도 쓰기 전에 난다.
// 여는 요청은 한 줄로 세운다: 두 번이 겹치면 둘 다 「workspace 없음」 을 보고 workspace 를 둘 만든다.

import path from 'node:path'
import type { AgentHomeRow, AgentKind, AgentTool, AgentToolRead, OpenAgentChatResult, WorkspaceRow } from '../shared/types.js'
import type { PrepareAgentHomeResult } from './agent-home.js'

export const OPEN_AGENT_CHAT_CHANNEL = 'corral:openAgentChat'

/** `cwd` 가 집 폴더(그 자신 또는 그 아래)인가. `homes` = 집 경로의 표기들(원래 경로·실경로 — herdr 는 실경로를 준다). */
export function isInsideHome(input: { cwd: string; homes: readonly string[] }): boolean {
  return input.homes.some((home) => {
    const base = home.endsWith(path.sep) ? home.slice(0, -1) : home
    return input.cwd === base || input.cwd.startsWith(base + path.sep)
  })
}

/** 에이전트 workspace — 위 매칭 규칙. 없으면 null. */
export function findAgentWorkspace(input: { workspaces: readonly WorkspaceRow[]; homes: readonly string[] }): WorkspaceRow | null {
  for (const workspace of input.workspaces) {
    const cwds = workspace.tabs.flatMap((tab) => tab.panes).flatMap((pane) => (pane.cwd === null ? [] : [pane.cwd]))
    if (cwds.length > 0 && cwds.every((cwd) => isInsideHome({ cwd, homes: input.homes }))) return workspace
  }
  return null
}

/** 상태 조각 한 행 — `currentState` 가 내보낼 때마다 부른다. 읽기만 한다(`tool` 은 부르는 쪽이 읽어 넘긴다). */
export function agentHomeRowOf(input: { agentId: string; home: string; homes: readonly string[]; tool: AgentToolRead; workspaces: readonly WorkspaceRow[] }): AgentHomeRow {
  return { agentId: input.agentId, home: input.home, tool: input.tool, workspace: findAgentWorkspace({ workspaces: input.workspaces, homes: input.homes }) }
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

type Launched = { ok: true; workspaceId: string; tabId: string | null; paneId: string } | { ok: false; error: string }

export type AgentChatDeps = {
  agentId: string
  root: string
  /** 집 경로의 표기들 — 원래 경로와 실경로(준비 뒤에 푼다). */
  homesOf: (home: string) => string[]
  prepare: (input: { root: string; agentId: string }) => PrepareAgentHomeResult
  socketPath: () => string | null
  workspaces: () => readonly WorkspaceRow[]
  openWorkspace: (input: { socketPath: string; cwd: string; kind: Exclude<AgentKind, 'shell'> }) => Promise<Launched>
  createTab: (input: { socketPath: string; workspaceId: string; cwd: string; kind: Exclude<AgentKind, 'shell'> }) => Promise<Launched>
  /** 새 workspace 가 store 에 보일 때까지 기다리는 간격·횟수 — 다음 여는 요청이 그것을 보고 탭을 더하게. */
  sleep: (ms: number) => Promise<void>
  waitIntervalMs: number
  waitTries: number
  log: (tag: string, data: Record<string, unknown>) => void
}

export function createAgentChatOpener(deps: AgentChatDeps): { open: () => Promise<OpenAgentChatResult> } {
  let chain: Promise<unknown> = Promise.resolve()
  const open = (): Promise<OpenAgentChatResult> => {
    const next = chain.then(() => openOnce(deps))
    chain = next.catch(() => undefined)
    return next
  }
  return { open }
}

async function openOnce(deps: AgentChatDeps): Promise<OpenAgentChatResult> {
  const socketPath = deps.socketPath()
  if (socketPath === null) return { kind: 'rejected', reason: 'no_session', message: '붙은 herdr 세션이 없다' }
  const prepared = deps.prepare({ root: deps.root, agentId: deps.agentId })
  if (prepared.kind === 'rejected') {
    deps.log('agent_chat.rejected', { reason: prepared.reason })
    return { kind: 'rejected', reason: prepared.reason, message: prepared.message }
  }
  const kind = kindOf(prepared.tool)
  const homes = deps.homesOf(prepared.home)
  const existing = findAgentWorkspace({ workspaces: deps.workspaces(), homes })
  if (existing !== null) {
    const tab = await deps.createTab({ socketPath, workspaceId: existing.workspaceId, cwd: prepared.home, kind })
    if (!tab.ok) {
      deps.log('agent_chat.tab_failed', { workspaceId: existing.workspaceId, error: tab.error })
      return { kind: 'rejected', reason: 'launch_failed', message: tab.error }
    }
    deps.log('agent_chat.tab_opened', { workspaceId: tab.workspaceId, paneId: tab.paneId })
    return { kind: 'opened', agentId: deps.agentId, workspaceId: tab.workspaceId, tabId: tab.tabId, paneId: tab.paneId, createdWorkspace: false }
  }
  const created = await deps.openWorkspace({ socketPath, cwd: prepared.home, kind })
  if (!created.ok) {
    deps.log('agent_chat.workspace_failed', { error: created.error })
    return { kind: 'rejected', reason: 'launch_failed', message: created.error }
  }
  // 다음 요청이 이 workspace 를 보게 store 반영을 기다린다 — 못 보면(시간 초과) 연 것은 그대로 알리고 로그만 남긴다.
  let seen = false
  for (let attempt = 0; attempt < deps.waitTries && !seen; attempt += 1) {
    seen = findAgentWorkspace({ workspaces: deps.workspaces(), homes })?.workspaceId === created.workspaceId
    if (!seen) await deps.sleep(deps.waitIntervalMs)
  }
  deps.log('agent_chat.workspace_opened', { workspaceId: created.workspaceId, paneId: created.paneId, seen })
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
