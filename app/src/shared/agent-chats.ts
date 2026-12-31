// 개인 에이전트 대화 행 (CORR-47 → CORR-73 이동) — 렌더러 에이전트 섹션과 폰 목록(`main/mobile/agents.ts`)이 같이 쓰는 순수 함수.
//
// 「대화」 = 에이전트 workspace 의 **탭 하나**. 대화의 「보일 pane」 = 그 탭에서 `focused` 인 pane, 없으면 첫 pane.
// 점은 herdr `agentStatus` 그대로 고른다(안 읽음 장부를 거치지 않는다 — CORR-47 C4·C8). 렌더러(`personal-agent.ts`·`agent-talk.ts`)는 여기서 다시 내보낸다.
import { agentDot, type AgentDot } from './agent-dot.js'
import { maskPaths, oneLine, TITLE_MAX } from './mask-paths.js'
import type { AgentHomeRow, PaneRow, TabRow, WorkspaceRow } from './types.js'

/**
 * herdr `blocked` 발행이 Claude 의 질문 기록·사유보다 먼저 온다(CORR-51 F1 — 묶음 재확인 실측 간격 약 1초). 그 짧은 창 동안 「확인 중」 안내·
 * 「터미널에서 답하세요」 카드·행 「막힘」 을 보이지 않는다(입력 잠금은 바로 — CORR-51 S2). 유예의 시작은 그 `blocked` 발행 **자신의 시각**
 * (`agentState.observedAt` — coding.md 셋째 줄) — 렌더·마운트 시각으로 메우지 않는다. 값 근거는 worklog(재확인 1초 표본으로 본 창 (0, 2.0s) + 기록 꼬리 폴링 250ms 에 여유).
 */
export const BLOCKED_GRACE_MS = 3000

/**
 * 그 pane 의 막힘 유예가 끝나는 시각 — `blocked` 가 아니면 null. 지났는지는 `inBlockedGrace` 로 본다. 대화 화면(T2)·행 점(T3)이 이 함수 하나를 쓴다.
 * r2 R2-02(·r1 R1-03) — 이력이 비면(처음 본 pane·앱 재기동 뒤) `observedAt` 은 그 발행 자신의 시각이 아니라 처음 본 시각이다 — 판정하지 않는다(유예 없음, coding.md 셋째 줄).
 */
export function blockedGraceEnd(pane: { agentStatus: string; agentState: { observedAt: number; history: readonly unknown[] } }): number | null {
  return pane.agentStatus === 'blocked' && pane.agentState.history.length > 0 ? pane.agentState.observedAt + BLOCKED_GRACE_MS : null
}

/** 대화(탭)의 보일 pane — `focused` 인 pane, 없으면 첫 pane. pane 이 없으면 null. */
export function visiblePane(tab: TabRow): PaneRow | null {
  return tab.panes.find((pane) => pane.focused) ?? tab.panes[0] ?? null
}

/** 대화 행의 점 — 레포 행(`liveNode`)과 같은 `agentDot` 재료이되 상태는 herdr 값 그대로(안 읽음 장부를 거치지 않는다 — C4·C8①). */
export function chatDot(pane: PaneRow): AgentDot {
  return agentDot({
    agentStatus: pane.agentStatus,
    blockedReason: pane.agentState.blockedReason,
    pendingQuestions: pane.digest.pendingQuestions,
    turnOutcome: pane.digest.turnOutcome,
    lifecycle: pane.digest.lifecycle,
    freshness: { observedAt: pane.agentState.observedAt, observedVia: pane.agentState.observedVia, outcomeAt: pane.digest.turnOutcomeAt },
    asker: { askedAt: pane.digest.pendingQuestionsAt, history: pane.agentState.history },
  })
}

export type ChatRow = {
  tabId: string
  /** 보일 pane — 없으면(탭에 pane 0) null. 점·가운데 마운트 대상. */
  paneId: string | null
  title: string
  dot: AgentDot | null
  /**
   * CORR-52 T3 — 막힘 유예: 점이 「막힘」 인데 그 `blocked` 발행이 막 왔으면(질문·권한 사유가 아직 안 옴) 유예 끝(`until`)까지 그 전 점(`dot`)을 보인다.
   * 유예가 지났는지는 그리는 쪽이 지금 시각과 견준다. 사유가 오면 공유 판정이 「입력 대기」 를 내 `dot` 이 바뀌고 이 칸은 null 이 된다.
   */
  grace: { until: number; dot: AgentDot } | null
}

/** T3 — 행 점 유예 재료. 공유 `agentDot` 판정은 그대로 두고(레포 사이드바·탭·카드·폰), 개인 에이전트 행에서만 막히기 전 상태(이력 최신 칸)의 점을 잠깐 든다. */
function chatGrace(input: { pane: PaneRow; dot: AgentDot }): ChatRow['grace'] {
  // r1 R1-03·r2 R2-02 — 이력이 비면(처음 본 pane·앱 재기동 뒤) `blockedGraceEnd` 가 null — 숨길 「그 전 점」 도 없다, 유예 없이 지금 점.
  const until = blockedGraceEnd(input.pane)
  const before = input.pane.agentState.history[0]?.status ?? null
  if (input.dot !== 'blocked' || until === null || before === null) return null
  return { until, dot: before === 'blocked' ? 'blocked' : chatDot({ ...input.pane, agentStatus: before }) }
}

/** 대화 제목 — provider 제목 → 첫 발화 → 「대화 N」(N = herdr 탭 순서의 자리). */
export function chatTitle(input: { tab: TabRow; index: number }): string {
  const pane = visiblePane(input.tab)
  const named = pane?.digest.providerTitle ?? pane?.digest.firstPrompt ?? input.tab.digest.providerTitle ?? input.tab.digest.firstPrompt ?? null
  return named !== null && named.trim() !== '' ? named : `대화 ${input.index + 1}`
}

/** 대화 행 — 에이전트 workspace 의 탭마다 1행, herdr 탭 순서(`order`). workspace 가 없으면 빈 목록(빈 상태). */
export function chatRows(workspace: WorkspaceRow | null): ChatRow[] {
  if (workspace === null) return []
  return [...workspace.tabs]
    .sort((a, b) => a.order - b.order)
    .map((tab, index) => {
      const pane = visiblePane(tab)
      const dot = pane === null ? null : chatDot(pane)
      return { tabId: tab.tabId, paneId: pane?.paneId ?? null, title: chatTitle({ tab, index }), dot, grace: pane === null || dot === null ? null : chatGrace({ pane, dot }) }
    })
}

/** 폰 목록에 싣는 대화 한 줄 — 보일 pane · 점 · 폰에 보이는 제목(경로 가림 기준 = 에이전트 집, 한 줄 `TITLE_MAX`). */
export type ListedChat = { pane: PaneRow; dot: AgentDot; title: string }

/**
 * 폰 목록에 싣는 대화 (CORR-73 H4) — 대화 행 중 **보일 pane 이 claude 로 감지된 것만**(셸·감지 전 pane 은 채팅 뷰로 열 수 없다), 탭 순서.
 * 폰 목록(`main/mobile/agents.ts`)과 폰 알림 판정(`renderer/src/notify-events.ts` — CORR-75 H3·H4)이 이 함수 하나를 쓴다 —
 * 에이전트 사건의 채널·제목이 늘 그 순간 폰 목록의 대화와 같다.
 */
export function listedChats(input: { agent: AgentHomeRow; home: string }): ListedChat[] {
  const { agent } = input
  const panes = new Map((agent.workspace?.tabs ?? []).flatMap((tab) => tab.panes).map((pane) => [pane.paneId, pane]))
  return chatRows(agent.workspace).flatMap((row): ListedChat[] => {
    const pane = row.paneId === null ? undefined : panes.get(row.paneId)
    if (pane === undefined || pane.agent !== 'claude' || row.dot === null) return []
    return [{ pane, dot: row.dot, title: oneLine(maskPaths({ text: row.title, worktree: agent.home, home: input.home }), TITLE_MAX) }]
  })
}
