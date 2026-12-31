// 개인 에이전트 섹션·가운데 대화의 순수 함수 (CORR-47). 상태 조각(`AppState.agentHomes` — CORR-46)만 읽는다.
//
// 「대화」 = 에이전트 workspace 의 **탭 하나**(여는 경로의 새 탭 = 새 대화). 대화의 「보일 pane」 = 그 탭에서 `focused` 인 pane, 없으면 첫 pane.
// 레포 섹션(`shared/sidebar-agents.ts`)·안 읽음 장부(`unread.ts`)는 손대지 않는다 — 점은 herdr `agentStatus` 그대로 고른다(장부와 분리, C4·C8).

import type { AgentHomeRow, ArchiveAgentRejection, CreateAgentRejection, OpenAgentChatRejection, PaneRow, RetainedAgentRow, TabRow, WorkspaceRow } from '../../shared/types.js'

// 대화 행·제목·점·보일 pane 은 폰 목록과 같이 쓰려고 `shared/agent-chats.ts` 로 옮겼다(CORR-73) — 여기서 그대로 다시 내보낸다.
export { chatDot, chatRows, chatTitle, visiblePane, type ChatRow } from '../../shared/agent-chats.js'

/** 가운데 에이전트 화면의 영역 선언 id — 레포 영역 id(배치 노드 id)와 겹치지 않는 고정 이름. 대화를 바꾸면 같은 연결이 탭만 옮긴다. */
export const AGENT_GROUP_ID = 'personal-agent'

/** 목록 맨 앞 에이전트 행(기본 에이전트 — CORR-56 M1③). 빈 배열이면 null. */
export function primaryAgent(agentHomes: readonly AgentHomeRow[] | undefined): AgentHomeRow | null {
  return agentHomes?.[0] ?? null
}

/** id 로 에이전트 행을 찾는다(CORR-56). */
export function agentById(input: { agentHomes: readonly AgentHomeRow[] | undefined; agentId: string }): AgentHomeRow | null {
  return input.agentHomes?.find((agent) => agent.agentId === input.agentId) ?? null
}

/** 그 탭(대화)을 품은 에이전트 행 — 탭 id 는 herdr 세션 안에서 하나뿐이라 어느 에이전트 workspace 에 있는지로 가른다(CORR-56). */
export function agentOfTab(input: { agentHomes: readonly AgentHomeRow[] | undefined; tabId: string | null }): AgentHomeRow | null {
  if (input.tabId === null) return null
  return input.agentHomes?.find((agent) => findChat({ workspace: agent.workspace, tabId: input.tabId }) !== null) ?? null
}

/** 에이전트 workspace 에서 그 탭을 찾는다. */
export function findChat(input: { workspace: WorkspaceRow | null; tabId: string | null }): TabRow | null {
  if (input.workspace === null || input.tabId === null) return null
  return input.workspace.tabs.find((tab) => tab.tabId === input.tabId) ?? null
}

/** 그 pane 을 품은 대화(탭). */
export function chatOfPane(input: { workspace: WorkspaceRow | null; paneId: string }): TabRow | null {
  return input.workspace?.tabs.find((tab) => tab.panes.some((pane) => pane.paneId === input.paneId)) ?? null
}

/**
 * CORR-52 T1(H1) — 대화 닫기에서 실행 중 확인을 묻지 않을 pane: 에이전트가 붙은 pane 중 최신 발행이 작업 중·막힘(입력 대기 포함)이 아닌 것
 * (`idle`·`done`·`unknown` — 쉬는 claude 도 claude·MCP 서버가 포그라운드라 main 게이트는 늘 실행 중으로 본다). 에이전트가 없는 pane 은 묻는 쪽에 둔다.
 * 닫기를 누른 순간 부른다 — 요청마다 새로 계산하는 순수 판정이다.
 */
export function quietChatPanes(tab: TabRow): string[] {
  // r1 R1-08·r2 R2-03 — 에이전트가 아직 안 붙은 pane 은 「대화가 막 띄운 claude」 일 때만 쉰다고 본다: pane 이 하나뿐인 탭(쪼갠 적 없음)이고,
  // 상태가 `unknown` 이며 이력이 비었다(기동 창 — 한 번도 다른 상태로 관측된 적 없음). claude 가 끝나 셸로 남은 pane(이력 있음)·쪼갠 탭의 셸은 묻는다.
  // 남는 한계: 앱 재기동 직후(이력 빔) 단독 셸 pane 에서 명령이 도는 경우는 기동 창과 구별하지 못한다(worklog).
  const booting = (pane: PaneRow): boolean => tab.panes.length === 1 && pane.agentStatus === 'unknown' && pane.agentState.history.length === 0
  return tab.panes.filter((pane) => (pane.agent !== null || booting(pane)) && pane.agentStatus !== 'working' && pane.agentStatus !== 'blocked').map((pane) => pane.paneId)
}

/** macOS 가 `/tmp`·`/var` 를 `/private/...` 실경로로 줄 때가 있다 — 두 표기를 같은 것으로 본다. 끝 `/` 는 뗀다. */
function comparablePath(value: string): string {
  const trimmed = value.length > 1 ? value.replace(/\/+$/, '') : value
  return trimmed.startsWith('/private/') ? trimmed.slice('/private'.length) : trimmed
}

/** `cwd` 가 집 폴더 자신이거나 그 안인가. */
export function insideHome(input: { cwd: string | null; home: string }): boolean {
  if (input.cwd === null) return false
  const cwd = comparablePath(input.cwd)
  const home = comparablePath(input.home)
  return cwd === home || cwd.startsWith(`${home}/`)
}

/**
 * 에이전트 섹션의 「끝난 대화」 행 (C9 — CORR-46 인계 ④ R1-E) — `workspaceId` 가 지금 에이전트 workspace 이거나 `cwd` 가 집 안인 보존 행.
 * 레포 섹션의 보존 행 배치(`retainedByWorktree`)는 그대로 — 그쪽은 집 cwd 를 어느 worktree 에도 붙이지 않는다.
 */
export function agentRetainedRows(input: { agent: AgentHomeRow | null; retained: readonly RetainedAgentRow[] }): RetainedAgentRow[] {
  const agent = input.agent
  if (agent === null) return []
  const workspaceId = agent.workspace?.workspaceId ?? null
  return input.retained.filter((row) => (workspaceId !== null && row.workspaceId === workspaceId) || insideHome({ cwd: row.cwd, home: agent.home }))
}

/** 에이전트 행에 보일 실행 도구 사유 (C1·C7) — 고칠 수 없는 집 상태일 때만. 정상(`ok`)·아직 없음(`missing`)이면 null. */
export function agentToolNotice(agent: AgentHomeRow): string | null {
  switch (agent.tool.kind) {
    case 'ok':
    case 'missing':
      return null
    case 'unsupported':
      return `지원하지 않는 실행 도구(${agent.tool.value}) — agent.json 을 확인하세요`
    case 'broken':
      return `agent.json 을 읽지 못했습니다 — ${agent.tool.reason}`
    case 'unsafe_home':
      return `에이전트 폴더를 열 수 없습니다 — ${agent.tool.reason}`
  }
}

/** 「새 대화」 거절 안내 (C3 S4·S5). `not_ready` 는 다시 누르면 풀린다 — 자동 재시도 없음. */
export function openRejectionNotice(input: { reason: OpenAgentChatRejection; message: string }): string {
  switch (input.reason) {
    case 'not_ready':
      return '아직 세션을 준비하는 중입니다 — 잠시 뒤 다시 누르세요'
    case 'no_session':
      return '연결된 세션이 없어 새 대화를 열지 못했습니다'
    case 'unsupported_tool':
      return `지원하지 않는 실행 도구라 새 대화를 열지 못했습니다 — ${input.message}`
    case 'broken_agent_json':
      return `agent.json 을 읽지 못해 새 대화를 열지 못했습니다 — ${input.message}`
    case 'home_failed':
      return `개인 에이전트 폴더를 준비하지 못했습니다 — ${input.message}`
    case 'launch_failed':
      return `새 대화를 시작하지 못했습니다 — ${input.message}`
    case 'not_allowed':
      return '이 창에서는 새 대화를 열 수 없습니다'
    case 'unknown_agent':
      return '목록에 없는 에이전트라 새 대화를 열지 못했습니다'
  }
}

/** 만들기 거절 안내 (CORR-56 M5⑦) — 입력 줄 아래에 보이고 입력은 남긴다. */
export function createRejectionNotice(input: { reason: CreateAgentRejection; message: string }): string {
  switch (input.reason) {
    case 'invalid_name':
      return `이름을 쓸 수 없습니다 — ${input.message}`
    case 'duplicate_name':
      return '같은 이름의 에이전트가 이미 있습니다'
    case 'home_failed':
      return `에이전트 폴더를 만들지 못했습니다 — ${input.message}`
    case 'not_allowed':
      return '이 창에서는 에이전트를 만들 수 없습니다'
  }
}

/** 보관 거절 안내 (CORR-56 D5). */
export function archiveRejectionNotice(input: { reason: ArchiveAgentRejection; message: string }): string {
  switch (input.reason) {
    case 'has_panes':
      return '열린 대화를 먼저 닫으세요 — 이 에이전트 폴더에서 열린 터미널이 있어 보관하지 않았습니다'
    case 'not_ready':
      return '아직 세션을 준비하는 중입니다 — 잠시 뒤 다시 보관하세요'
    case 'default_agent':
      return '기본 개인 에이전트는 보관하지 않습니다'
    case 'unknown_agent':
      return '목록에 없는 에이전트입니다'
    case 'archive_failed':
      return `보관하지 못했습니다 — ${input.message}`
    case 'not_allowed':
      return '이 창에서는 보관할 수 없습니다'
  }
}

/** 만들기·보관 IPC 예외 안내. */
export const MANAGE_FAILED_NOTICE = '요청을 끝내지 못했습니다 — 잠시 뒤 다시 하세요'

/** IPC 예외(타임아웃·연결 닫힘 — CORR-46 인계 ② R4-A) 안내. */
export const OPEN_FAILED_NOTICE = '새 대화를 열지 못했습니다 — 잠시 뒤 다시 누르세요'
