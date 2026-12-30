// 개인 에이전트 대화의 채널 찾기 (CORR-51 → CORR-73 이동) — 데스크톱 대화 화면(`agent-talk.ts` `AgentTalk`)과 폰 허브(`phoneChannel`·`phoneChatChannel`)가 같이 쓴다.
// 채널 = 에이전트 탭의 pane(`agentHomes[].workspace` 안). 가림 기준 경로 = 그 에이전트 집, 대기 = herdr `blocked` 사유. 순수 함수만 둔다(electron·백엔드 없음 —
// 폰 허브가 렌더러 IPC 쪽 `agent-talk.ts` 를 끌어오지 않게 떼었다). 폰 목록 칸(`agents.ts`)은 이 파일을 import 하지 않는다 — 쓰기 허브(`input.ts`) 사슬을 목록 쪽에 끌어오지 않게.
import { isSlashCommand } from '../../shared/agent-talk.js'
import type { AgentHomeRow, PaneRow } from '../../shared/types.js'
import { buildMobileAgents } from './agents.js'
import { listedChannel, type ChannelLookup } from './input.js'
import { chatChannel, type ChatChannelResult, type ListInput, type MobileWaitKind } from './list.js'

/** 대화가 보는 상태 — 에이전트 집 행과 홈(경로 가림). */
export type TalkState = { agentHomes: readonly AgentHomeRow[]; home: string }

/** 에이전트 탭의 pane 과 그 집 — 없으면 null(레포 pane·없는 pane). */
export function agentPaneOf(input: { state: TalkState; paneId: string }): { pane: PaneRow; home: string } | null {
  for (const row of input.state.agentHomes) {
    for (const tab of row.workspace?.tabs ?? []) {
      const pane = tab.panes.find((entry) => entry.paneId === input.paneId)
      if (pane !== undefined) return { pane, home: row.home }
    }
  }
  return null
}

/** 대기 종류 — 폰 목록 `waitingOf` 와 같은 나눔(질문·권한·로그인·그 밖). 중단 허용 판정(`stopAllowed`)에만 쓴다. */
function waitingOf(pane: PaneRow): MobileWaitKind | null {
  if (pane.agentStatus !== 'blocked') return null
  const reason = pane.agentState.blockedReason
  if (reason === 'permission') return 'approval'
  if (reason === 'question' || (pane.digest.pendingQuestions?.length ?? 0) > 0) return 'question'
  return reason === 'login' ? 'login' : 'other'
}

/** 채널 id(pane id) → 살아 있는 Claude 채널. 에이전트 탭의 pane 이 아니면 `not_listed`, 세션 참조가 아직 없으면 `no_session`(기동 직후·trust 창). */
export function agentTalkChannel(input: { state: TalkState | null; channelId: string }): ChannelLookup {
  if (input.state === null) return { ok: false, reason: 'not_ready' }
  const found = agentPaneOf({ state: input.state, paneId: input.channelId })
  if (found === null || found.pane.agent !== 'claude') return { ok: false, reason: 'not_listed' }
  const session = found.pane.agentSession
  if (session === null) return { ok: false, reason: 'no_session' }
  return { ok: true, channel: { agent: 'claude', status: 'live', session, place: { worktree: found.home, home: input.state.home } }, kind: 'claude', waiting: waitingOf(found.pane) }
}

/** 지금 목록 에이전트 칸에 실린 대화인가. */
function listedAgentChat(input: { list: ListInput; channelId: string }): boolean {
  const agents = buildMobileAgents(input.list)
  return agents !== null && agents.some((agent) => agent.chats.some((chat) => chat.id === input.channelId))
}

/**
 * 폰 쓰기 거절(CORR-73 r1 R1-01) — 목록 에이전트 대화에 슬래시 명령(`isSlashCommand` — 데스크톱 대화 화면과 같은 함수)이면 `slash`.
 * 데스크톱 `AgentTalk.send` 가 같은 글을 main 에서 거절한다(CORR-51 C2④ — 슬래시는 터미널에서). 레포 채널은 base 그대로 거절하지 않는다.
 */
export function phoneRefusal(input: { list: ListInput; channelId: string; text: string }): string | null {
  return isSlashCommand(input.text) && listedAgentChat(input) ? 'slash' : null
}

/**
 * 에이전트 채널 찾기(H7) — **지금 목록 에이전트 칸에 실린 채널일 때만** 데스크톱 대화 화면의 채널 찾기(`agentTalkChannel`)와 같은 결과
 * (세션·가림 기준 = 에이전트 집·대기 판정·`no_session`). 칸에 없으면 null(부르는 쪽이 base 결과를 낸다).
 */
function agentChannel(input: { list: ListInput; channelId: string }): ChannelLookup | null {
  const { state } = input.list
  if (!listedAgentChat(input)) return null
  return agentTalkChannel({ state: { agentHomes: state.agentHomes ?? [], home: state.home }, channelId: input.channelId })
}

/** 폰 쓰기 허브(`InputHub`)의 채널 찾기 — 레포 채널은 base(`listedChannel`) 그대로, base 가 목록 밖이라 한 id 만 에이전트 칸에서 찾는다. */
export function phoneChannel(input: { list: ListInput; channelId: string }): ChannelLookup {
  const base = listedChannel(input)
  if (base.ok || base.reason !== 'not_listed') return base
  return agentChannel(input) ?? base
}

/** 폰 대화 허브(`ChatHub`)의 채널 찾기 — 레포 채널은 base(`chatChannel` — 닫힌 채널 읽기 포함) 그대로, 목록 밖이면 에이전트 칸에서. */
export function phoneChatChannel(input: { list: ListInput; channelId: string }): ChatChannelResult {
  const base = chatChannel(input)
  if (base.ok || base.reason !== 'not_listed') return base
  const found = agentChannel(input)
  if (found === null) return base
  return found.ok ? { ok: true, channel: found.channel } : { ok: false, reason: found.reason === 'closed' ? 'not_listed' : found.reason }
}
