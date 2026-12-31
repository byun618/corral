// 받은 함 **분류** (LIFE-853 — LIFE-514 A) — 에이전트 pane 을 「나를 기다림」·「끝났는데 안 읽음」 두 줄 종류로 가른다. 순수 함수 하나.
//
// 이 분류는 렌더러 받은 함이 그리고, 뒤에 데스크톱 알림·Dock 배지(B)와 폰(C)이 **그대로** 쓴다(묶음 기준 K1 — 한 판정).
// 그래서 새 규칙을 짜지 않고 이미 있는 판정을 엮기만 한다:
//   · 행 재료(제목·보존 행 자리·점) = 사이드바와 같은 `buildAgentRows` 호출 — 제목이 사이드바 행 제목과 같은 문자열이다
//   · 「나를 기다림」 = 그 행 점이 `waiting`(질문·권한) 또는 `blocked`(로그인·신뢰·업데이트·그 밖) — 폰 `waitingOf` 와 같은 집합(Q1 (b)).
//     보고로 에이전트 이름이 `shell` 인 pane(`kind === 'shell'`)의 막힘은 올리지 않는다 — 폰 목록이 shell 종류를 빼는 것과 한 판정(C10, r1 A).
//     그 pane 의 안 읽음 완료는 끝남 그대로(사이드바와 같다)
//   · 「끝남」 = 입력으로 받은 안 읽음 장부(`UnreadModel.panes`) 그대로 — 완료 전이를 여기서 다시 세지 않는다(기동 반짝임 거름·보고 있던 pane
//     억제·재시작 뒤 첫 done 이 사이드바 굵기와 같은 규칙이 된다). 지금 `working` 이면 올리지 않는다(돌고 있는 일 — 장부는 건드리지 않는다)
//   · 결과(완료·실패·중단) = 그 행 점(`agentDot` — 지난 턴 결과를 거르는 신선도 규칙 포함)
//   · 워커 = 계보 `ready` 의 `entries[].paneId` — 두 종류 모두 뺀다(묶음 게이트 ⓪). 계보를 모르면(`unavailable`) 가리지 않는다(Q6 (a))
//
// 정렬: 나를 기다림이 위, 그 안과 끝남 안은 최신순(같은 시각이면 key 순 — 순서가 흔들리지 않게).

import { buildAgentRows, livePaneIdsOf, retainedByWorktree, type AgentRowNode } from './sidebar-agents.js'
import { paneSessionTitle } from './session-title.js'
import type { AgentKind, AppState, BlockedReason, PaneRow } from './types.js'
import { worktreeDisplayName } from './worktree-name.js'

/** 나를 기다리는 사유 — 질문·권한은 답하면 풀리고, 나머지는 맥에서 손대야 풀린다. */
export type InboxWait = 'question' | 'permission' | 'login' | 'trust' | 'update' | 'other'

/** 끝난 턴의 결과. 결과를 모르면(셸 보고·결과 기록 없음) `completed` 로 친다(C1 표 「없음은 완료로」). */
export type InboxResult = 'completed' | 'failed' | 'interrupted'

type RowBase = {
  /** 줄 정체 — 사이드바 행 키와 같다(live = pane id, 닫힌 탭 = `retained:<pane id>`). */
  key: string
  paneId: string
  repoRoot: string
  worktreePath: string
  worktreeName: string
  /** 에이전트 아이콘 — 모르는 에이전트·셸이면 null. */
  agent: AgentKind | null
  /** 사이드바 행 제목과 같은 문자열. */
  title: string
  /** 줄 시각 — 나를 기다림은 그 대기에 들어선 시각, 끝남은 장부의 완료 시각. */
  at: number
}

export type InboxRow =
  | (RowBase & { kind: 'waiting'; wait: InboxWait })
  /** `closed` = 닫힌 탭의 보존 행 — 그 pane 은 더 없다(누르면 pane 으로 가지 않는다, C5). */
  | (RowBase & { kind: 'done'; result: InboxResult; closed: boolean })

export type InboxInput = {
  state: Pick<AppState, 'repos' | 'retainedAgents' | 'orchestrationLineage' | 'integrations' | 'home'>
  /** 안 읽음 장부의 pane 항목(`UnreadModel.panes`) — 사이드바 굵기와 같은 집합. 닫힌 탭의 것도 담긴다. */
  unread: ReadonlyMap<string, { at: number }>
  /**
   * 워커 pane 도 줄로 낸다 (LIFE-854 데스크톱 알림 — 워커의 대기는 알린다, 묶음 게이트 ⓪). 받은 함·폰은 넘기지 않는다(워커를 뺀다).
   * 워커인지는 부른 쪽이 `workerPaneIds` 로 가른다 — 같은 계보 규칙 하나.
   */
  includeWorkers?: boolean
}

/** 워커 pane — 계보 `ready` 의 `entries[].paneId`. 계보를 모르면(`unavailable`) 빈 집합(가리지 않는다, Q6 (a)). */
export function workerPaneIds(state: Pick<AppState, 'orchestrationLineage'>): ReadonlySet<string> {
  return new Set(state.orchestrationLineage.state === 'ready' ? state.orchestrationLineage.entries.map((entry) => entry.paneId) : [])
}

export function inboxRows(input: InboxInput): InboxRow[] {
  const { state, unread } = input
  const workers = input.includeWorkers === true ? new Set<string>() : workerPaneIds(state)
  const unreadPanes = new Set(unread.keys())
  const livePaneIds = livePaneIdsOf(state.repos)
  const retainedOf = retainedByWorktree({ repos: state.repos, retained: state.retainedAgents })
  const waiting: InboxRow[] = []
  const done: InboxRow[] = []
  for (const repo of state.repos) {
    for (const worktree of repo.worktrees) {
      const tabs = worktree.workspace?.tabs ?? []
      const panes = new Map(tabs.flatMap((tab) => tab.panes).map((pane) => [pane.paneId, pane]))
      const nodes = buildAgentRows({
        tabs,
        retained: retainedOf.get(worktree.path) ?? [],
        lineage: state.orchestrationLineage,
        livePaneIds,
        integrations: state.integrations,
        home: state.home,
        unreadPanes,
      }).flatMap((root) => [root, ...root.children])
      const place = { repoRoot: repo.root, worktreePath: worktree.path, worktreeName: worktreeDisplayName(worktree) }
      for (const node of nodes) {
        if (node.source === 'subagent' || workers.has(node.paneId)) continue
        const base = { key: node.key, paneId: node.paneId, ...place, agent: node.kind, title: node.full.label }
        if (node.source === 'retained') {
          // 같은 pane 이 다른 곳에 살아 있으면 그 live 줄이 맡는다 — 두 줄 0.
          const entry = unread.get(node.paneId)
          if (entry === undefined || livePaneIds.has(node.paneId)) continue
          done.push({ ...base, kind: 'done', result: 'completed', closed: true, at: entry.at })
          continue
        }
        const pane = panes.get(node.paneId)
        if (pane === undefined) continue
        const wait = node.kind === 'shell' ? null : waitOf({ dot: node.dot, reason: pane.agentState.blockedReason })
        if (wait !== null) {
          waiting.push({ ...base, kind: 'waiting', wait, at: pane.agentState.observedAt })
          continue
        }
        const row = doneRow({ base, pane, dot: node.dot, unread })
        if (row !== null) done.push(row)
      }
      // 에이전트가 없는 셸 pane — 사이드바 행은 없지만 장부에 완료가 있으면(보고로 섰다가 에이전트가 빠진 pane) 끝남으로 올린다(C1 표 마지막 줄).
      tabs.forEach((tab) =>
        tab.panes.forEach((pane, index) => {
          if (pane.agent !== null || workers.has(pane.paneId)) return
          const base = { key: pane.paneId, paneId: pane.paneId, ...place, agent: null, title: paneSessionTitle({ pane, ordinal: index + 1, home: state.home }) }
          const row = doneRow({ base, pane, dot: 'done', unread })
          if (row !== null) done.push(row)
        }),
      )
    }
  }
  return [...waiting.sort(inboxOrder), ...done.sort(inboxOrder)]
}

/** 나를 기다리는 사유 — 행 점과 막힘 사유로. 폰 에이전트 사건(CORR-75 `notify-events.ts`)도 이 함수 하나로 고른다. */
export function waitOf(input: { dot: AgentRowNode['dot']; reason: BlockedReason | null }): InboxWait | null {
  const { dot, reason } = input
  if (dot === 'waiting') return reason === 'permission' ? 'permission' : 'question'
  if (dot !== 'blocked') return null
  switch (reason) {
    case 'login':
    case 'trust':
    case 'update':
      return reason
    default:
      return 'other'
  }
}

function doneRow(input: { base: Omit<RowBase, 'at'>; pane: PaneRow; dot: AgentRowNode['dot']; unread: InboxInput['unread'] }): InboxRow | null {
  const entry = input.unread.get(input.pane.paneId)
  // 새 턴이 이미 돌고 있으면 안 올린다 — 장부는 그대로라 다시 멈추면 같은 완료로 다시 선다.
  if (entry === undefined || input.pane.agentStatus === 'working' || input.pane.agentStatus === 'blocked') return null
  const result: InboxResult = input.dot === 'failed' ? 'failed' : input.dot === 'interrupted' ? 'interrupted' : 'completed'
  return { ...input.base, kind: 'done', result, closed: false, at: entry.at }
}

/** 줄 정렬 키 — 최신순, 같은 시각이면 key 순. 받은 함 화면이 남긴 줄을 끼울 때도 이 키를 쓴다(r2 V). */
export function inboxOrder(a: InboxRow, b: InboxRow): number {
  return b.at - a.at || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
}
