// 개인 에이전트 화면 상태 (CORR-47 C2·C3) — 가운데를 「작업」 처럼 따로 든 상태로 덮는다. 레포 활성(`activeWorkspaceId`·layout)은 건드리지 않는다.
//
// C3 규칙 한 줄 (`.agents/rules/coding.md` 둘째 줄): **목적지 표지** = 「사용자가 레포 쪽 선택(활성 worktree·탭·pane·편집기 탭)을 바꿨나」 하나다
// (분류 표 corral-specs `raw/claude/destination-table.md`, 01-criteria 「고친 것」 r3). 표지는 두 순번의 합이다 —
//   · 목적지 순번(`navRef`): 대화 행·나가는 길(`leave`)·레포 화면 안 탭·편집기 탭·파일 열기·영역 바꾸기(`markDestination`)
//   · 레포 의도 순번(`intentMark` — `useLifecycleActions` `intentSeq`): worktree·세션·pane 고르기, 탭 만들기, 열기·생성 요청
// 상태 push(자동 승격)는 어느 쪽도 안 올린다(R2-grok-1). 「새 대화」 응답·pane 도착으로 화면을 옮기는 일은 **요청할 때 잡은 표지가 적용 시점에도 같을 때만** 한다.
// 그 사이 다른 목적지를 골랐으면 화면은 그대로 — 새 대화 행만 목록에 나타난다(S3). 보던 대화가 사라지면 선택만 비운다(S7·S8 — 화면은 그대로).
// 에이전트 화면이 열리는 길은 전부 `show` 하나를 지나고, 거기서 `onShow`(「작업」 닫기 — 서로 배타, R1-claude-2)를 부른다.
// CORR-50 C5 — 보던 대화를 corral 이 닫으면(✕·⌘W) 같은 표지 규칙으로 이웃을 고른다: 닫기 요청 때 표지·행 순서를 잡고, **그 닫기가 실제로 닫혔다는
// 확인(`onClosed`)이 왔고 그 탭이 상태 push 에서 사라졌을 때**(두 사건의 도착 순서는 어느 쪽이든) 표지가 아직 같으면 목록의 다음 대화(없으면 앞 대화,
// 둘 다 없으면 빈 상태 — S-C1·S-C3)로 옮기고 행 클릭과 같이 입력 포커스를 준다(`focusChat` — r1 F7). 닫힘 확인이 오지 않은 닫기(확인 취소·거절·예외·
// 확인 창이 떠 있어 요청이 안 나감)는 이웃 이동을 허가하지 않는다 — 그 탭이 나중에 다른 이유로 사라지면 S7(선택만 비움)이다(r1 F4).
// 닫기 요청 자체는 표지를 올리지 않는다 — 닫기는 「다른 목적지」 가 아니다(S-C5: 기다리던 「새 대화」 응답은 그대로 화면을 옮긴다).
// CORR-56 — 에이전트가 여럿이다. 표지 정의는 그대로(새 동작 분류 표 corral-specs `CORR-56-multi-agent/raw/claude/destination-table.md`).
// 「새 대화」 는 에이전트 id 를 받고, 미뤄 둔 열기는 **요청한 에이전트의** workspace 에서만 pane 을 찾는다. 닫은 뒤 이웃은 **닫기 요청 때 그 대화가 속한 에이전트** 안에서만 고른다(M5③).
// 보던 대화가 어느 에이전트에도 없으면 선택만 비운다(S7). 여는 요청은 한 번에 하나(`opening` — 어느 에이전트든).
// CORR-60 — 에이전트가 프로필 보기에서 숨을 수 있다. 목록(`agentHomes`)은 거르지 않은 전체를 받는다(숨은 에이전트 대화도 뒤에서 돌고 닫힌다).
// 「새 대화」 응답을 화면에 펴는 순간 그 에이전트가 지금 보기에 없으면(`isAgentShown`) 펴지 않고 버린다 — 대화는 herdr 에 남고, 그 프로필로 돌아가면
// 행이 보인다(A10 7·8행). 보던 에이전트가 숨는 쪽(화면 나가기)은 App 이 본다(나가기 길 `leaveAgent` 가 거기 있다).

import { useCallback, useEffect, useRef, useState } from 'react'
import type { AgentHomeRow, WorkspaceRow } from '../../../shared/types.js'
import { agentById, agentOfTab, chatOfPane, chatRows, findChat, OPEN_FAILED_NOTICE, openRejectionNotice } from '../personal-agent.js'

/** 응답의 pane 이 상태 push 로 나타나길 기다리는 상한(S2). 넘으면 조용히 버린다 — 대화 행은 나타나면 그대로 보인다. */
export const PENDING_CHAT_MS = 10_000

export type PersonalAgentView = {
  /** 에이전트 화면이 가운데를 덮고 있다. */
  open: boolean
  /** 보는 대화(탭). 없으면 가운데는 빈 안내(S7·S8). */
  tabId: string | null
  /** 「새 대화」 요청이 진행 중(S1) — 두 번째 요청을 보내지 않는다(어느 에이전트든). */
  opening: boolean
  /** 진행 중인 「새 대화」 의 에이전트 id(CORR-56) — 없으면 null. */
  openingAgentId: string | null
  /** 대화 행 클릭 — 에이전트 화면으로 들어가 그 대화를 띄운다. */
  enter: (tabId: string) => void
  /** 사용자가 다른 목적지를 골랐다(나가는 길 전부). 에이전트 화면이었으면 닫고 참을 돌려준다. */
  leave: () => boolean
  /** 「새 대화」 — 그 에이전트(CORR-56). */
  newChat: (agentId: string) => void
  /** 레포 화면 안에서 사용자가 목적지를 골랐다(제스처 자리에서만 부른다) — 기다리던 「새 대화」 응답이 화면을 옮기지 않게(S3). */
  markDestination: () => void
  /** 대화 닫기(✕·⌘W — CORR-50 C1). 닫기 요청은 `closeTab`(레포 탭 닫기와 같은 확인 규칙)으로 나가고, 보던 대화면 사라질 때 이웃으로 옮긴다(S-C1). */
  close: (tabId: string) => void
}

export function usePersonalAgent(input: {
  agentHomes: readonly AgentHomeRow[] | undefined
  notify: (message: string) => void
  /** 에이전트 화면이 열릴 때마다(대화 행·응답 적용) — 「작업」 을 닫는다. */
  onShow: () => void
  /** 레포 의도 순번 — 사용자가 레포 쪽 선택을 바꿀 때만 오른다(S3). */
  intentMark: () => number
  /** 그 탭을 닫는 요청 — 레포 탭 닫기와 같은 길(`closeTabsByUser` — 확인·보존 억제 포함). `onClosed` 는 실제로 닫힌 탭 id 로 불린다(닫힘 확인). */
  closeTab: (input: { tabId: string; onClosed: (closed: readonly string[]) => void }) => void
  /** 보는 대화로 입력 포커스를 준다 — 행 클릭(enter)과 같은 길. 닫은 뒤 이웃으로 옮길 때 부른다(r1 F7 — 가운데 표시 방식과 무관한 신호). */
  focusChat: () => void
  /** 지금 프로필 보기에 보이는 에이전트인가(CORR-60) — 「새 대화」 응답 적용 때 본다. 없으면 늘 보인다(base). */
  isAgentShown?: (agentId: string) => boolean
}): PersonalAgentView {
  const [view, setView] = useState<{ open: boolean; tabId: string | null }>({ open: false, tabId: null })
  const viewRef = useRef(view)
  viewRef.current = view
  const [openingAgentId, setOpeningAgentId] = useState<string | null>(null)
  const openingRef = useRef(false)
  /** 목적지 순번 — 위 머리 주석의 규칙. */
  const navRef = useRef(0)
  /** 응답은 왔는데 그 pane 이 아직 조각에 없다(S2) — 요청 때 순번·기한과 같이 든다. */
  const pendingRef = useRef<{ agentId: string; paneId: string; mark: number; deadline: number } | null>(null)
  const pendingTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const agentHomesRef = useRef(input.agentHomes)
  agentHomesRef.current = input.agentHomes
  const notifyRef = useRef(input.notify)
  notifyRef.current = input.notify
  const onShowRef = useRef(input.onShow)
  onShowRef.current = input.onShow
  const intentMarkRef = useRef(input.intentMark)
  intentMarkRef.current = input.intentMark
  const closeTabRef = useRef(input.closeTab)
  closeTabRef.current = input.closeTab
  const focusChatRef = useRef(input.focusChat)
  focusChatRef.current = input.focusChat
  const isAgentShownRef = useRef(input.isAgentShown)
  isAgentShownRef.current = input.isAgentShown
  /**
   * 보던 대화를 닫는 중(S-C1) — 요청 때 표지·대화 행 순서, 닫힘 확인이 왔나(`closed`), 확인 전에 그 탭이 사라져 선택을 비웠나(`vacated`).
   * 이웃 이동은 `closed` 일 때만 한다. 같은 대화의 다음 닫기는 이 기록을 잇고(행 순서만 그때 것으로), 다른 대화의 닫기·행 클릭·나가기가 덮거나 지운다.
   */
  const closingRef = useRef<{ agentId: string | null; tabId: string; mark: number; order: readonly string[]; closed: boolean; vacated: boolean } | null>(null)
  /** 목적지 표지 — 두 순번 다 단조 증가라 합이 같으면 둘 다 그대로다. */
  const markNow = useCallback((): number => navRef.current + intentMarkRef.current(), [])

  const show = useCallback((tabId: string) => {
    onShowRef.current()
    const next = { open: true, tabId }
    viewRef.current = next
    setView(next)
  }, [])

  const enter = useCallback(
    (tabId: string) => {
      navRef.current += 1
      closingRef.current = null
      show(tabId)
    },
    [show],
  )

  const leave = useCallback((): boolean => {
    navRef.current += 1
    closingRef.current = null
    if (!viewRef.current.open) return false
    const next = { open: false, tabId: null }
    viewRef.current = next
    setView(next)
    return true
  }, [])

  /** 미뤄 둔 열기를 지금 편다 — 순번이 아직 그 요청의 것이고 기한 안이며 pane 이 조각에 있을 때만. 어느 쪽이든 끝나면 비운다. */
  const settlePending = useCallback((): void => {
    const pending = pendingRef.current
    if (pending === null) return
    // CORR-60 — 적용 시점에 목적지(그 에이전트)가 지금 보기에 없으면 버린다(A10 7행). 응답 전 숨었다 돌아왔으면 보이므로 편다(8행).
    if (pending.mark !== markNow() || Date.now() >= pending.deadline || isAgentShownRef.current?.(pending.agentId) === false) {
      pendingRef.current = null
      return
    }
    const tab = chatOfPane({ workspace: agentById({ agentHomes: agentHomesRef.current, agentId: pending.agentId })?.workspace ?? null, paneId: pending.paneId })
    if (tab === null) return
    pendingRef.current = null
    show(tab.tabId)
  }, [show, markNow])

  const newChat = useCallback((agentId: string) => {
    if (openingRef.current) return
    openingRef.current = true
    setOpeningAgentId(agentId)
    const mark = markNow()
    void (async () => {
      try {
        const result = await window.corral.openAgentChat({ agentId })
        if (result.kind === 'rejected') {
          notifyRef.current(openRejectionNotice(result))
          return
        }
        // 표지 검사(S3)는 `settlePending` 한 곳에서 한다 — 응답 시점에 이미 다르면 거기서 바로 버린다.
        pendingRef.current = { agentId, paneId: result.paneId, mark, deadline: Date.now() + PENDING_CHAT_MS }
        if (pendingTimer.current !== null) clearTimeout(pendingTimer.current)
        pendingTimer.current = setTimeout(() => {
          pendingTimer.current = null
          settlePending()
        }, PENDING_CHAT_MS)
        settlePending()
      } catch {
        // IPC reject(herdr 요청 예외 — CORR-46 인계 ② R4-A). 처리되지 않은 rejection 을 남기지 않는다(S6).
        notifyRef.current(OPEN_FAILED_NOTICE)
      } finally {
        openingRef.current = false
        setOpeningAgentId(null)
      }
    })()
  }, [settlePending, markNow])

  /**
   * 닫힘이 확인됐고 그 탭이 조각에서 사라졌으면 기록을 끝낸다 — 그때도 그 대화를 보던 중(또는 확인 전에 사라져 비운 채)이고 표지가 같으면
   * 이웃으로 옮기고 포커스를 준다(S-C1). 옮겼으면 참.
   */
  const settleClosing = useCallback((): boolean => {
    const record = closingRef.current
    if (record === null || !record.closed) return false
    const workspace = record.agentId === null ? null : (agentById({ agentHomes: agentHomesRef.current, agentId: record.agentId })?.workspace ?? null)
    if (findChat({ workspace, tabId: record.tabId }) !== null) return false
    closingRef.current = null
    const current = viewRef.current
    const viewing = current.open && (current.tabId === record.tabId || (current.tabId === null && record.vacated))
    if (!viewing || record.mark !== markNow()) return false
    const neighbor = closedNeighbor({ order: record.order, closed: record.tabId, workspace })
    if (neighbor === null) return false
    show(neighbor)
    focusChatRef.current()
    return true
  }, [show, markNow])

  const close = useCallback(
    (tabId: string): void => {
      const current = viewRef.current
      const viewing = current.open && current.tabId === tabId
      // r2 G1 — 같은 대화를 또 닫으면(닫힘 응답 전 ⌘W 두 번·확인 창 중 재요청) 앞 기록을 이어 쓴다: 두 번째 요청은 이미 닫히는 탭이라
      // 닫힘 확인이 안 온다(빈 닫힘·조용히 버려짐) — 덮으면 첫 요청의 확인이 무시돼 이웃 이동이 사라진다. 다른 대화의 닫기는 덮는다.
      // 이어 쓸 때도 행 순서는 지금 것으로 — 첫 요청이 확인 없이 끝난 뒤 목록이 바뀌었으면 이웃은 지금 순서의 다음이다(r3 L2).
      const existing = closingRef.current
      const owner = agentOfTab({ agentHomes: agentHomesRef.current, tabId })
      const order = chatRows(owner?.workspace ?? null).map((row) => row.tabId)
      const agentId = owner?.agentId ?? existing?.agentId ?? null
      const record = !viewing ? null : existing !== null && existing.tabId === tabId ? Object.assign(existing, { order, agentId }) : { agentId, tabId, mark: markNow(), order, closed: false, vacated: false }
      if (record !== null) closingRef.current = record
      closeTabRef.current({
        tabId,
        onClosed: (closed) => {
          // 닫힘 확인은 이 탭 하나로만 온다(`closeTarget` 은 `[tabId]` 요청의 닫힌 id 가 있을 때만 부른다) — 그 탭이 없는 확인은 무시한다(r3 L3).
          if (record === null || closingRef.current !== record || !closed.includes(tabId)) return
          record.closed = true
          settleClosing()
        },
      })
    },
    [markNow, settleClosing],
  )

  // 상태 push 마다: 미뤄 둔 열기를 펴 보고(S2), 닫힘이 확인된 보던 대화가 사라졌으면 이웃으로(S-C1), 그 밖에 보던 대화가 사라졌으면 선택만 비운다
  // (S7·S8·S-C3 — 화면은 에이전트 화면 그대로). 닫힘 확인 전에 사라졌으면 비운 채 표시해 두고, 확인이 오면 이웃으로 간다.
  const agentHomes = input.agentHomes
  useEffect(() => {
    settlePending()
    if (settleClosing()) return
    const current = viewRef.current
    if (current.open && current.tabId !== null && agentOfTab({ agentHomes, tabId: current.tabId }) === null) {
      const closing = closingRef.current
      if (closing !== null && closing.tabId === current.tabId) closing.vacated = true
      const next = { open: true, tabId: null }
      viewRef.current = next
      setView(next)
    }
  }, [agentHomes, settlePending, settleClosing])

  useEffect(
    () => () => {
      if (pendingTimer.current !== null) clearTimeout(pendingTimer.current)
    },
    [],
  )

  const markDestination = useCallback((): void => {
    navRef.current += 1
  }, [])

  return { open: view.open, tabId: view.tabId, opening: openingAgentId !== null, openingAgentId, enter, leave, newChat, markDestination, close }
}

/** 닫힌 대화의 이웃 (S-C1) — 닫기 요청 때 행 순서에서 다음 대화, 없으면 앞 대화. 지금 조각에 없는 대화는 건너뛴다. 둘 다 없으면 null(빈 상태 — S-C3). */
function closedNeighbor(input: { order: readonly string[]; closed: string; workspace: WorkspaceRow | null }): string | null {
  const index = input.order.indexOf(input.closed)
  if (index < 0) return null
  const alive = (tabId: string): boolean => findChat({ workspace: input.workspace, tabId }) !== null
  return input.order.slice(index + 1).find(alive) ?? [...input.order.slice(0, index)].reverse().find(alive) ?? null
}
