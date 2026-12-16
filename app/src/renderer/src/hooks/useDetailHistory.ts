// 상세 이동 이력 (CORR-18 C8) — 상세가 보이는 동안 고른 작업(uid)의 바뀜을 지켜 이력으로 남긴다. ← → 는 그 이력 안을 옮긴다.
//
// - 이력 = 목록 + 위치. 상세 안 링크·보드·리스트·검색 어디서 고르든(H6) 고른 것이 지금 위치와 다르면 위치 뒤를 자르고 끝에 붙인다(H2·H5).
// - ← → 로 옮길 때는 그 위치를 먼저 적어 두고 고른다 — 바뀜이 그 위치의 것이면 위치만 옮긴다(H3·H4).
// - 상세가 닫히면(보이지 않으면) 이력을 버린다 — 다시 열면 그 작업 하나로 새로 시작(H7). 넓은/좁은 모드 전환은 보이는 채라 그대로(H8).
// - 이력의 작업이 사라져도 건너뛰지 않는다 — 그 위치로 가면 상세가 「없는 작업」 을 그린다(H9).
import { useCallback, useEffect, useRef, useState } from 'react'

export type DetailHistory = { entries: string[]; index: number }

const EMPTY: DetailHistory = { entries: [], index: -1 }

/** 고른 작업이 바뀌었을 때의 다음 이력 — 순수 함수(시험용). `going` = ← → 가 가려던 위치. */
export function nextHistory({ history, selected, going }: { history: DetailHistory; selected: string; going: number | null }): DetailHistory {
  if (history.entries.length === 0) return { entries: [selected], index: 0 }
  if (going !== null && history.entries[going] === selected) return { entries: history.entries, index: going }
  if (history.entries[history.index] === selected) return history
  const entries = [...history.entries.slice(0, history.index + 1), selected]
  return { entries, index: entries.length - 1 }
}

export function useDetailHistory({ selectedId, shown, select }: { selectedId: string | null; shown: boolean; select: (uid: string) => void }) {
  const [history, setHistory] = useState<DetailHistory>(EMPTY)
  const goingRef = useRef<number | null>(null)
  useEffect(() => {
    if (!shown || selectedId === null) {
      goingRef.current = null
      setHistory(EMPTY)
      return
    }
    const going = goingRef.current
    goingRef.current = null
    setHistory((current) => nextHistory({ history: current, selected: selectedId, going }))
  }, [selectedId, shown])

  const historyRef = useRef(history)
  historyRef.current = history
  const go = useCallback((delta: -1 | 1): void => {
    const current = historyRef.current
    const index = current.index + delta
    const uid = current.entries[index]
    if (uid === undefined) return
    goingRef.current = index
    select(uid)
  }, [select])

  return {
    canBack: history.index > 0,
    canForward: history.index >= 0 && history.index < history.entries.length - 1,
    back: useCallback(() => go(-1), [go]),
    forward: useCallback(() => go(1), [go]),
    history,
  }
}

export type DetailHistoryModel = ReturnType<typeof useDetailHistory>
