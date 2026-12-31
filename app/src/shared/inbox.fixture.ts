// 받은 함 시험 상태 묶음 (LIFE-853) — 분류·화면 판정 시험이 같이 쓴다. 경로·제목은 가짜다.
import { emptyAgentState } from './agent-state.js'
import type { InboxInput } from './inbox.js'
import { EMPTY_SESSION_DIGEST, type AgentState, type AppState, type OrchestrationLineage, type PaneRow, type RepoRow, type RetainedAgentRow, type SessionDigest, type WorktreeRow } from './types.js'

export const NOW = 1_900_000_000_000

type PaneSpec = Partial<Omit<PaneRow, 'digest' | 'agentState'>> & { digest?: Partial<SessionDigest>; agentState?: Partial<AgentState> }

export function pane(id: string, agent: string | null, spec: PaneSpec = {}): PaneRow {
  const { digest, agentState, ...rest } = spec
  return {
    paneId: id,
    tabId: `t-${id}`,
    workspaceId: 'w',
    title: '',
    agent,
    agentStatus: 'idle',
    cwd: null,
    focused: false,
    agentSession: null,
    ...rest,
    agentState: { ...emptyAgentState(NOW - 60_000), ...agentState },
    digest: { ...EMPTY_SESSION_DIGEST, providerTitle: `제목 ${id}`, ...digest },
  }
}

/** worktree 하나 — pane 마다 탭 하나. `panes` 가 null 이면 열린 workspace 가 없다. */
export function worktree(input: { path: string; branch: string; panes: PaneRow[] | null }): WorktreeRow {
  const workspaceId = `ws-${input.branch}`
  return {
    path: input.path,
    branch: input.branch,
    head: 'abc1234',
    repoName: 'fx',
    isLinked: true,
    openWorkspaceId: input.panes === null ? null : workspaceId,
    workspace:
      input.panes === null
        ? null
        : {
            workspaceId,
            label: input.branch,
            number: 1,
            agentStatus: 'idle',
            focused: false,
            tabs: input.panes.map((row, index) => ({
              tabId: row.tabId,
              workspaceId,
              label: '',
              number: index + 1,
              order: index,
              agentStatus: row.agentStatus,
              focused: false,
              panes: [{ ...row, workspaceId }],
              digest: EMPTY_SESSION_DIGEST,
            })),
          },
    gitStatus: { branch: input.branch, upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, dirty: false, error: null },
    displayName: null,
    comment: null,
    parentPath: null,
  }
}

export function retained(paneId: string, input: { cwd: string; at: number; title?: string }): RetainedAgentRow {
  return {
    paneId,
    tabId: `t-${paneId}`,
    workspaceId: 'ws-gone',
    title: input.title ?? `닫힌 ${paneId}`,
    agent: 'claude',
    agentStatus: 'done',
    agentState: { ...emptyAgentState(input.at), enteredDoneAt: input.at },
    cwd: input.cwd,
    retainedAt: input.at,
  }
}

export function repo(worktrees: WorktreeRow[], root = '/fx/repo'): RepoRow {
  return { root, name: 'fx', error: null, worktrees }
}

/** 받은 함 분류 입력 + 알림 판정이 읽는 에이전트 칸(CORR-75 — 에이전트 0, 목록 live). */
export function inboxState(input: { repos: RepoRow[]; retained?: RetainedAgentRow[]; lineage?: OrchestrationLineage }): InboxInput['state'] & Pick<AppState, 'agentHomes' | 'link'> {
  return {
    repos: input.repos,
    retainedAgents: input.retained ?? [],
    orchestrationLineage: input.lineage ?? { state: 'ready', entries: [] },
    integrations: [],
    home: '/fx/home',
    agentHomes: [],
    link: { phase: 'live', sessionName: 'default', attempt: 0, nextRetryInMs: null, lastError: null, lastPushAt: null, bufferedAtSnapshot: null, lastResyncAt: null, lastResyncNote: null, resyncCount: 0, droppingPush: false },
  }
}

export function workerLineage(paneIds: string[]): OrchestrationLineage {
  return {
    state: 'ready',
    entries: paneIds.map((paneId) => ({ paneId, runId: 'run', taskId: 'task', dispatchId: `d-${paneId}`, dispatchStatus: 'dispatched', parentPaneId: null })),
  }
}

/** 안 읽음 장부 pane 항목 — pane → 완료 시각. */
export function unreadOf(entries: Record<string, number>): Map<string, { at: number }> {
  return new Map(Object.entries(entries).map(([paneId, at]) => [paneId, { at }]))
}
