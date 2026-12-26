// 보던 에이전트가 숨으면 에이전트 화면을 나간다 (CORR-60 D11·A10) — 판정 자리는 여기 한 곳.
//
// 「목적지 바뀜」 정의: 보던 에이전트(에이전트 화면이 보는 대화의 주인)가 지금 활성 프로필 보기에서 빠졌나. 보이는 집합(지정·활성 프로필·저장 읽기)이나
// 보던 대화가 바뀌어 이 값이 참이 되는 그때 나간다 — 전환·메뉴 지정·프로필 만들기·저장 읽기(요청 없이 오는 것) 어느 길이든 같은 한 규칙이다.
// 나가는 길은 App 의 `leaveAgent`(CORR-47 C6 — herdr 포커스를 레포 선택 pane 으로) 그대로다. 「새 대화」 응답 쪽은 `usePersonalAgent` 의 `isAgentShown`.
import { useEffect, useRef } from 'react'

export function useHiddenAgentExit(input: { viewedAgentId: string | null; shown: (agentId: string) => boolean; leave: () => void }): void {
  const hidden = input.viewedAgentId !== null && !input.shown(input.viewedAgentId)
  const leaveRef = useRef(input.leave)
  leaveRef.current = input.leave
  useEffect(() => {
    if (hidden) leaveRef.current()
  }, [hidden])
}
