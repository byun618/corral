// 폰에서 열기 동작 묶음 (CORR-74) — `index.ts` 가 데스크톱 함수를 꽂는 자리. 인자 모양을 한 곳에 두어 시험이 배선을 단언한다(R1-09).
// 닫기는 데스크톱 탭 닫기를 **확인을 마친 것으로** 부른다 — 폰이 늘 확인 창을 띄운다(H6). 확인한 pane = 요청한 대화 pane 하나(쪼갠 탭의 다른 실행 중 pane 은 게이트가 묻는다 → 폰은 failed — R3-01).
import type { OpenActions } from './open.js'
import type { OpenTool } from './protocol.js'
import type { CloseTabsResult, CreateRowResult, OpenAgentChatResult, WorktreeActionResult } from '../../shared/types.js'
import type { TrustResult, TrustScreen } from '../../shared/agent-talk.js'

export type PhoneOpenParts = {
  /** 데스크톱과 같은 opener 인스턴스(`createAgentChatOpener` — 직렬 줄 공유, K3). */
  agentChat: { open: (input: { agentId: string }) => Promise<OpenAgentChatResult> }
  closeTabsByIds: (input: { tabIds: readonly string[]; confirmed: boolean; alwaysConfirm: boolean; confirmedPaneIds: readonly string[]; quietPaneIds: readonly string[] }) => Promise<CloseTabsResult>
  openWorktreeRow: (input: { repoRoot: string; path: string; isLinked: boolean }) => Promise<WorktreeActionResult>
  createRowInWorkspace: (input: { workspaceId: string; kind: OpenTool }) => Promise<CreateRowResult>
  talk: { trustFromPhone: (input: { paneId: string }) => Promise<TrustResult>; trustScreenOf: (input: { paneId: string }) => Promise<TrustScreen | null> }
}

export function phoneOpenActions(parts: PhoneOpenParts): OpenActions {
  return {
    openAgentChat: ({ agentId }) => parts.agentChat.open({ agentId }),
    closeTab: ({ tabId, paneIds }) => parts.closeTabsByIds({ tabIds: [tabId], confirmed: true, alwaysConfirm: false, confirmedPaneIds: paneIds, quietPaneIds: [] }),
    openWorktree: (input) => parts.openWorktreeRow(input),
    createRow: ({ workspaceId, kind }) => parts.createRowInWorkspace({ workspaceId, kind }),
    trust: ({ paneId }) => parts.talk.trustFromPhone({ paneId }),
    screen: ({ paneId }) => parts.talk.trustScreenOf({ paneId }),
  }
}
