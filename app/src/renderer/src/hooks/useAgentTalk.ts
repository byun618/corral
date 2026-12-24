// 개인 에이전트 대화 기록 구독 (CORR-51 C1·C8·C10) — 보는 대화의 pane 하나만 구독한다.
//
// · 구독 id 는 여기서 만든다 — main 의 첫 페이지가 구독 응답보다 먼저 올 수 있다. 프레임은 **지금 구독 id 의 것만** 적용한다:
//   다른 대화로 옮긴 뒤 도착한 옛 대화의 응답·프레임은 버린다(C8 늦은 응답).
// · pane 이 바뀌거나 화면이 닫히면(언마운트) 구독을 끊는다 — main 의 꼬리 읽기가 멈춘다(C10).
// · 세션이 바뀌면(이어 가기·`/clear`) main 허브가 같은 구독을 새 기록으로 옮기고 처음부터(`reset`) 보낸다 — 여기서 다시 구독하지 않는다.
import { useEffect, useRef, useState } from 'react'
import type { TalkItem, TalkUnavailable } from '../../../shared/agent-talk.js'
import { applyFrame, newRequestId } from '../agent-talk.js'

export type TalkFeed = {
  items: readonly TalkItem[]
  /** 첫 페이지 전 · 기록 없음(사유) · 받음. */
  status: { kind: 'loading' } | { kind: 'unavailable'; reason: TalkUnavailable; retrying: boolean } | { kind: 'ready' }
}

const LOADING: TalkFeed = { items: [], status: { kind: 'loading' } }

export function useAgentTalk(paneId: string | null): TalkFeed {
  const [feed, setFeed] = useState<{ paneId: string | null; feed: TalkFeed }>({ paneId, feed: LOADING })
  const subRef = useRef<string | null>(null)

  useEffect(() => {
    if (paneId === null) {
      subRef.current = null
      setFeed({ paneId, feed: LOADING })
      return
    }
    const subId = newRequestId('talk')
    subRef.current = subId
    setFeed({ paneId, feed: LOADING })
    const off = window.corral.onAgentTalkEvent((event) => {
      if (event.subId !== subRef.current) return
      setFeed((previous) => {
        if (previous.paneId !== paneId) return previous
        const { frame } = event
        if (frame.kind === 'unavailable') return { paneId, feed: { items: previous.feed.items, status: { kind: 'unavailable', reason: frame.reason, retrying: frame.retrying } } }
        return { paneId, feed: { items: applyFrame({ items: previous.feed.items, frame }), status: { kind: 'ready' } } }
      })
    })
    void window.corral.agentTalkSubscribe({ subId, paneId }).then((result) => {
      // 응답이 왔을 때 이미 다른 대화로 옮겼으면 아무것도 바꾸지 않는다(정리는 아래 cleanup 이 이미 했다).
      if (subRef.current !== subId || result.ok) return
      setFeed({ paneId, feed: { items: [], status: { kind: 'unavailable', reason: result.reason === 'not_ready' ? 'not_ready' : 'not_listed', retrying: false } } })
    })
    return () => {
      off()
      if (subRef.current === subId) subRef.current = null
      window.corral.agentTalkUnsubscribe({ subId })
    }
  }, [paneId])

  return feed.paneId === paneId ? feed.feed : LOADING
}
