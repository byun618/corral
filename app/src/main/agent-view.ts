// 개인 에이전트 조각의 합성 (CORR-46 리뷰 r2 R2-B·R2-D ②) — `index.ts` 가 내보낼 때·카드 밖 문·보존 정책·여는 경로에서 부르는 한 곳.
//
// 입력은 store 행·골격과 그 골격을 만든 소켓·지금 소켓뿐이다(부수 효과 없음 — 시험이 같은 함수를 돈다).
// 바인딩 가드: 골격이 지금 소켓으로 만든 것일 때만 레포 카드 바인딩을 안다(`cardlessGate` 와 같은 근거 — 세션 전환 직후·첫 골격 전엔 모름).
// 모르면 매칭은 강한 증거(모든 pane 안정 cwd 가 집 안)로만 고른다(`agent-chat.ts` 매칭 규칙).

import type { AgentHomeRow, AgentToolRead, WorkspaceRow } from '../shared/types.js'
import { agentHomeRowOf, agentWorkspaceIds, type Bindings } from './agent-chat.js'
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
  /** `AppState.agentHomes` 에 실을 조각. */
  agentHomes: AgentHomeRow[]
  /** 조각의 workspace id — `joinTree`(레포 카드 바인딩·`tree.unregistered`)·`cardlessGate` 에 넘긴다. */
  agentWorkspaceIds: Set<string>
  /** 보존 정책(`keepRetention` 의 `agentHomes`)에 넘길 집 경로 표기들. */
  retentionHomes: string[]
  /** 여는 경로(`createAgentChatOpener` 의 `bindings`)가 같은 판단을 쓰게. */
  bindings: Bindings
}

export function agentViewOf(input: {
  agentId: string
  home: string
  tool: AgentToolRead
  workspaces: readonly WorkspaceRow[]
  skeleton: readonly RepoSkeleton[]
  skeletonSocket: string | null
  socketPath: string | null
}): AgentView {
  const homes = agentHomeSpellings(input.home)
  const bindings = bindingsOf(input)
  const agentHomes = [agentHomeRowOf({ agentId: input.agentId, home: input.home, homes, tool: input.tool, workspaces: input.workspaces, bindings })]
  return { agentHomes, agentWorkspaceIds: agentWorkspaceIds(agentHomes), retentionHomes: homes, bindings }
}
