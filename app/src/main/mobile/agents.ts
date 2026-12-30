// 폰 목록의 개인 에이전트 칸 (CORR-73) — 에이전트마다 이름·대화 행. 순수 함수만 둔다(electron·소켓 없음). 폰 허브의 채널 찾기는 `agent-channel.ts`.
//
// · 대화 행 = 데스크톱 에이전트 섹션과 같은 함수(`shared/agent-chats.ts` `chatRows` — 탭 순서·제목·점)에서 **보일 pane 이 claude 로 감지된 행만**(H4 —
//   셸·감지 전 pane 은 채팅 뷰로 열 수 없다). 끝난 대화(보존 행)는 싣지 않는다(H5). 채널 id = 보일 pane id.
// · 칸 모양은 레포 채널(`MobileChannel`)과 같다 — 폰의 대화 화면·입력 규칙이 그대로 읽는다. 값 출처: 점 = `chatDot`(안 읽음 장부 없음 — `dot`·`dotUnseen` 같은 값),
//   미리보기·대기 종류 = 레포 채널과 같은 함수(`previewOf`·`waitingOf`, 경로 가림 기준 = 에이전트 집). 막힘 유예(`grace`)는 싣지 않는다 — 폰 목록은 상태가 바뀔 때만
//   오는 스냅샷이라 유예 끝을 그릴 시계가 없다(worklog 해석).
// · 서버 `waiting`(「나를 기다리는 것」)에는 넣지 않는다(H6) — `buildMobileList` 반환값은 그대로다.
// · 보내지 않는 것: 집 경로·홈 경로(제목·미리보기는 `maskPaths` — 집 안이면 집 상대, 그 밖의 홈 아래면 `~`) · 에이전트 id 원문(경로 해시처럼 `agentIdOf`).
// · 칸이 없을 때(H2): 목록이 아직(`link` 가 live 아님)이거나 에이전트가 0 이면 null — 칸을 싣지 않는다.
import { chatRows } from '../../shared/agent-chats.js'
import { agentDisplayName } from '../../shared/agent-name.js'
import type { AgentHomeRow } from '../../shared/types.js'
import { channelKey, maskPaths, oneLine, opaqueId, previewOf, TITLE_MAX, waitingOf, type ListInput, type MobileChannel } from './list.js'

/** 에이전트 하나 — `id` = `agentIdOf`(프로필 칸 줄이 같은 id 로 가리킨다), `name` = 데스크톱 화면 이름(`agentDisplayName`), `chats` = 대화 행(탭 순서). */
export type MobileAgent = { id: string; name: string; chats: MobileChannel[] }

/** 에이전트 id → 폰에 보내는 id(집 폴더 이름을 그대로 싣지 않는다). */
export function agentIdOf(agentId: string): string {
  return opaqueId(`agent\u0000${agentId}`)
}

/** 에이전트 칸 — 순서 = `agentHomes` 순서(데스크톱 목록 순서, 기본 먼저). 목록이 아직이거나 에이전트가 0 이면 null(칸 없음 — H2). */
export function buildMobileAgents(input: ListInput): MobileAgent[] | null {
  const { state } = input
  if (state.link.phase !== 'live') return null
  const homes = state.agentHomes ?? []
  if (homes.length === 0) return null
  return homes.map((agent) => ({ id: agentIdOf(agent.agentId), name: agentDisplayName(agent), chats: agentChats({ agent, home: state.home }) }))
}

function agentChats(input: { agent: AgentHomeRow; home: string }): MobileChannel[] {
  const { agent } = input
  const panes = new Map((agent.workspace?.tabs ?? []).flatMap((tab) => tab.panes).map((pane) => [pane.paneId, pane]))
  const place = { worktree: agent.home, home: input.home }
  return chatRows(agent.workspace).flatMap((row): MobileChannel[] => {
    const pane = row.paneId === null ? undefined : panes.get(row.paneId)
    if (pane === undefined || pane.agent !== 'claude' || row.dot === null) return []
    const dot = row.dot
    return [
      {
        id: pane.paneId,
        key: channelKey({ paneId: pane.paneId, session: pane.agentSession }),
        status: 'live',
        kind: 'claude',
        title: oneLine(maskPaths({ text: row.title, ...place }), TITLE_MAX),
        dot,
        dotUnseen: dot,
        depth: 0,
        origin: null,
        group: null,
        spawnedBy: null,
        parent: null,
        preview: previewOf({ pane, dot, place }),
        waiting: waitingOf({ pane, dot }),
        model: pane.digest.model,
        // 데스크톱 에이전트 행은 시각을 그리지 않는다.
        timeAt: null,
        activityAt: pane.digest.lastActivityAt,
        outcome: pane.digest.turnOutcome?.outcome ?? null,
      },
    ]
  })
}
