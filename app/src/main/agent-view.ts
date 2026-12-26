// 개인 에이전트 조각의 합성 (CORR-46 리뷰 r2 R2-B·R2-D ② · CORR-56 에이전트 여러 개) — `index.ts` 가 내보낼 때·카드 밖 문·여는 경로에서 부르는 한 곳(보존 정책은 집 표기만 — `agentHomeSpellings`).
//
// 입력은 store 행·골격과 그 골격을 만든 소켓·지금 소켓뿐이다(부수 효과 없음 — 시험이 같은 함수를 돈다).
// 바인딩 가드: 골격이 지금 소켓으로 만든 것일 때만 레포 카드 바인딩을 안다(`cardlessGate` 와 같은 근거 — 세션 전환 직후·첫 골격 전엔 모름).
// 모르면 매칭은 강한 증거(모든 pane 안정 cwd 가 집 안)로만 고른다(`agent-chat.ts` 매칭 규칙).

import type { AgentHomeRow, WorkspaceRow } from '../shared/types.js'
import { agentWorkspaceIds, claimAgentWorkspaces, type Bindings } from './agent-chat.js'
import type { AgentEntry } from './agent-home.js'
import { canonicalPath } from './canonical-path.js'
import { boundWorkspaceIds, type RepoSkeleton } from './tree.js'

/** 레포 카드 바인딩 — 골격이 있고 그 소켓이 지금 소켓과 같을 때만 안다. */
export function bindingsOf(input: { skeleton: readonly RepoSkeleton[]; skeletonSocket: string | null; socketPath: string | null }): Bindings {
  if (input.socketPath === null || input.skeletonSocket !== input.socketPath) return { known: false }
  return { known: true, ids: boundWorkspaceIds(input.skeleton) }
}

/** 집 경로 표기들 — 원래 경로와 실경로(herdr cwd 는 실경로다. 집이 아직 없으면 실경로는 원래 경로와 같다). */
export function agentHomeSpellings(home: string): string[] {
  return [...new Set([home, canonicalPath(home)])]
}

export type AgentView = {
  /** `AppState.agentHomes` 에 실을 조각 — 목록 순서(CORR-56 M1④). */
  agentHomes: AgentHomeRow[]
  /** 조각의 workspace id — `joinTree`(레포 카드 바인딩·`tree.unregistered`)·`cardlessGate` 에 넘긴다. 모든 에이전트의 합집합. */
  agentWorkspaceIds: Set<string>
  /** 여는 경로(`createAgentChatOpener` 의 `bindings`)가 같은 판단을 쓰게. */
  bindings: Bindings
}

/**
 * 목록 한 에이전트의 집 표기 — 집 폴더 자신이 심링크(`unsafe_home`)면 원래 경로만(G2): 링크 실경로를 넣으면 그 링크가 가리키는 다른 에이전트 집의
 * pane(herdr 는 실경로를 준다)을 이 에이전트가 가져간다.
 */
export function agentEntrySpellings(agent: AgentEntry): string[] {
  return agent.tool.kind === 'unsafe_home' ? [agent.home] : agentHomeSpellings(agent.home)
}

/** 모든 에이전트 집의 표기 합 — 보존 정책(`keepRetention` 의 `agentHomes`)에 싣는다(CORR-56 M6④). */
export function allAgentHomeSpellings(agents: readonly AgentEntry[]): string[] {
  return agents.flatMap(agentEntrySpellings)
}

export function agentViewOf(input: {
  /** 에이전트 목록(`agent-home.ts listAgents` — 기본 먼저, 이름순). */
  agents: readonly AgentEntry[]
  workspaces: readonly WorkspaceRow[]
  skeleton: readonly RepoSkeleton[]
  skeletonSocket: string | null
  socketPath: string | null
}): AgentView {
  const bindings = bindingsOf(input)
  const claimed = claimAgentWorkspaces({ agents: input.agents.map((agent) => ({ agentId: agent.agentId, homes: agentEntrySpellings(agent) })), workspaces: input.workspaces, bindings })
  const agentHomes = input.agents.map((agent): AgentHomeRow => ({ agentId: agent.agentId, name: agent.name, home: agent.home, tool: agent.tool, workspace: claimed.get(agent.agentId) ?? null }))
  return { agentHomes, agentWorkspaceIds: agentWorkspaceIds(agentHomes), bindings }
}
