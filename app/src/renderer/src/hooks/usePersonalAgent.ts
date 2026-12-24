// 개인 에이전트 화면 상태 (CORR-47 C2·C3) — 가운데를 「작업」 처럼 따로 든 상태로 덮는다. 레포 활성(`activeWorkspaceId`·layout)은 건드리지 않는다.
//
// C3 규칙 한 줄 (`.agents/rules/coding.md` 둘째 줄): **목적지 표지** = 「사용자가 레포 쪽 선택(활성 worktree·탭·pane·편집기 탭)을 바꿨나」 하나다
// (분류 표 corral-specs `raw/claude/destination-table.md`, 01-criteria 「고친 것」 r3). 표지는 두 순번의 합이다 —
//   · 목적지 순번(`navRef`): 대화 행·나가는 길(`leave`)·레포 화면 안 탭·편집기 탭·파일 열기·영역 바꾸기(`markDestination`)
//   · 레포 의도 순번(`intentMark` — `useLifecycleActions` `intentSeq`): worktree·세션·pane 고르기, 탭 만들기, 열기·생성 요청
// 상태 push(자동 승격)는 어느 쪽도 안 올린다(R2-grok-1). 「새 대화」 응답·pane 도착으로 화면을 옮기는 일은 **요청할 때 잡은 표지가 적용 시점에도 같을 때만** 한다.
// 그 사이 다른 목적지를 골랐으면 화면은 그대로 — 새 대화 행만 목록에 나타난다(S3). 보던 대화가 사라지면 선택만 비운다(S7·S8 — 화면은 그대로).
// 에이전트 화면이 열리는 길은 전부 `show` 하나를 지나고, 거기서 `onShow`(「작업」 닫기 — 서로 배타, R1-claude-2)를 부른다.

import { useCallback, useEffect, useRef, useState } from 'react'
import type { AgentHomeRow } from '../../../shared/types.js'
import { chatOfPane, findChat, OPEN_FAILED_NOTICE, openRejectionNotice, primaryAgent } from '../personal-agent.js'

/** 응답의 pane 이 상태 push 로 나타나길 기다리는 상한(S2). 넘으면 조용히 버린다 — 대화 행은 나타나면 그대로 보인다. */
export const PENDING_CHAT_MS = 10_000

export type PersonalAgentView = {
  /** 에이전트 화면이 가운데를 덮고 있다. */
  open: boolean
  /** 보는 대화(탭). 없으면 가운데는 빈 안내(S7·S8). */
  tabId: string | null
  /** 「새 대화」 요청이 진행 중(S1) — 두 번째 요청을 보내지 않는다. */
  opening: boolean
  /** 대화 행 클릭 — 에이전트 화면으로 들어가 그 대화를 띄운다. */
  enter: (tabId: string) => void
  /** 사용자가 다른 목적지를 골랐다(나가는 길 전부). 에이전트 화면이었으면 닫고 참을 돌려준다. */
  leave: () => boolean
  /** 「새 대화」. */
  newChat: () => void
  /** 레포 화면 안에서 사용자가 목적지를 골랐다(제스처 자리에서만 부른다) — 기다리던 「새 대화」 응답이 화면을 옮기지 않게(S3). */
  markDestination: () => void
}

export function usePersonalAgent(input: {
  agentHomes: readonly AgentHomeRow[] | undefined
  notify: (message: string) => void
  /** 에이전트 화면이 열릴 때마다(대화 행·응답 적용) — 「작업」 을 닫는다. */
  onShow: () => void
  /** 레포 의도 순번 — 사용자가 레포 쪽 선택을 바꿀 때만 오른다(S3). */
  intentMark: () => number
}): PersonalAgentView {
  const [view, setView] = useState<{ open: boolean; tabId: string | null }>({ open: false, tabId: null })
  const viewRef = useRef(view)
  viewRef.current = view
  const [opening, setOpening] = useState(false)
  const openingRef = useRef(false)
  /** 목적지 순번 — 위 머리 주석의 규칙. */
  const navRef = useRef(0)
  /** 응답은 왔는데 그 pane 이 아직 조각에 없다(S2) — 요청 때 순번·기한과 같이 든다. */
  const pendingRef = useRef<{ paneId: string; mark: number; deadline: number } | null>(null)
  const pendingTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const agentRef = useRef(primaryAgent(input.agentHomes))
  agentRef.current = primaryAgent(input.agentHomes)
  const notifyRef = useRef(input.notify)
  notifyRef.current = input.notify
  const onShowRef = useRef(input.onShow)
  onShowRef.current = input.onShow
  const intentMarkRef = useRef(input.intentMark)
  intentMarkRef.current = input.intentMark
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
      show(tabId)
    },
    [show],
  )

  const leave = useCallback((): boolean => {
    navRef.current += 1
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
    if (pending.mark !== markNow() || Date.now() >= pending.deadline) {
      pendingRef.current = null
      return
    }
    const tab = chatOfPane({ workspace: agentRef.current?.workspace ?? null, paneId: pending.paneId })
    if (tab === null) return
    pendingRef.current = null
    show(tab.tabId)
  }, [show, markNow])

  const newChat = useCallback(() => {
    if (openingRef.current) return
    openingRef.current = true
    setOpening(true)
    const mark = markNow()
    void (async () => {
      try {
        const result = await window.corral.openAgentChat()
        if (result.kind === 'rejected') {
          notifyRef.current(openRejectionNotice(result))
          return
        }
        // 표지 검사(S3)는 `settlePending` 한 곳에서 한다 — 응답 시점에 이미 다르면 거기서 바로 버린다.
        pendingRef.current = { paneId: result.paneId, mark, deadline: Date.now() + PENDING_CHAT_MS }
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
        setOpening(false)
      }
    })()
  }, [settlePending, markNow])

  // 상태 push 마다: 미뤄 둔 열기를 펴 보고(S2), 보던 대화가 사라졌으면 선택만 비운다(S7·S8 — 화면은 에이전트 화면 그대로).
  const workspace = primaryAgent(input.agentHomes)?.workspace ?? null
  useEffect(() => {
    settlePending()
    const current = viewRef.current
    if (current.open && current.tabId !== null && findChat({ workspace, tabId: current.tabId }) === null) {
      const next = { open: true, tabId: null }
      viewRef.current = next
      setView(next)
    }
  }, [workspace, settlePending])

  useEffect(
    () => () => {
      if (pendingTimer.current !== null) clearTimeout(pendingTimer.current)
    },
    [],
  )

  const markDestination = useCallback((): void => {
    navRef.current += 1
  }, [])

  return { open: view.open, tabId: view.tabId, opening, enter, leave, newChat, markDestination }
}
