// 세션 기록 행의 메시지 수 (CORR-41 C6·C8) — 화면에 **보이는 행만** main 에 묻는다. 상시 타이머 없음.
//
// 세움·지움·적용(`.agents/rules/coding.md` 비동기 적용 규칙 · 01-criteria C8 상태 표 「행 메시지 수」):
//   · 세움 — 행이 보이게 됐고 그 행 stamp(기록 크기·mtime)의 값이 없다 → 그 stamp 로 요청, 표지 = 세는 중
//   · 지움 — 그 요청의 응답(성공·실패)만 표지를 바꾼다
//   · 적용 — 응답 때 그 세션의 표지 stamp 가 요청한 stamp 와 같을 때만. 새로고침으로 행 stamp 가 바뀌었으면 옛 응답은 버리고
//     (그 사이 새 stamp 로 다시 요청이 나간다) 다른 세션 행에는 붙지 않는다(표지는 세션 열쇠별)
//   · 같은 stamp 는 다시 묻지 않는다(main 도 stamp 캐시로 다시 읽지 않는다) — 모름(`stale`·오류)도 그 stamp 동안은 그대로 둔다
import { useCallback, useRef, useState } from 'react'
import type { SessionHistoryRow } from '../../../shared/session-history.js'

export type MessageCount = { stamp: string; state: 'loading' } | { stamp: string; state: 'ok'; count: number } | { stamp: string; state: 'unknown' }

export const countKey = (row: { provider: string; id: string }): string => `${row.provider}:${row.id}`

export function useMessageCounts(): { counts: Readonly<Record<string, MessageCount>>; request: (row: Pick<SessionHistoryRow, 'provider' | 'id' | 'stamp'>) => void } {
  const [counts, setCounts] = useState<Readonly<Record<string, MessageCount>>>({})
  /** 동기 표지 — 같은 렌더 안에서 두 번 불려도 요청은 하나. */
  const marks = useRef(new Map<string, MessageCount>())
  const put = useCallback((key: string, value: MessageCount) => {
    marks.current.set(key, value)
    setCounts((current) => ({ ...current, [key]: value }))
  }, [])
  const request = useCallback((row: Pick<SessionHistoryRow, 'provider' | 'id' | 'stamp'>) => {
    const key = countKey(row)
    if (marks.current.get(key)?.stamp === row.stamp) return
    const stamp = row.stamp
    put(key, { stamp, state: 'loading' })
    const apply = (value: MessageCount): void => {
      if (marks.current.get(key)?.stamp !== stamp) return
      put(key, value)
    }
    void Promise.resolve()
      .then(() => window.corral.sessionHistoryCount({ provider: row.provider, id: row.id, stamp }))
      .then((result) => apply(result.kind === 'ok' && result.stamp === stamp ? { stamp, state: 'ok', count: result.count } : { stamp, state: 'unknown' }))
      .catch(() => apply({ stamp, state: 'unknown' }))
  }, [put])
  return { counts, request }
}
