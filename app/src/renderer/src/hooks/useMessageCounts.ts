// 세션 기록 행의 메시지 수 (CORR-41 C6·C8) — 화면에 **보이는 행만** main 에 묻는다. 상시 타이머 없음.
//
// 세움·지움·적용(`.agents/rules/coding.md` 비동기 적용 규칙 · 01-criteria C8 상태 표 「행 메시지 수」 + r1 보강 B4):
//   · 세움 — 행이 보이게 됐고 그 행 stamp(기록 크기·mtime)로 아직 묻지 않았다 → 요청, 표지 = 세는 중(그 행 stamp)
//   · 지움 — 그 세션의 응답만 표지를 바꾼다(세션 열쇠별 — 다른 세션 행에는 붙지 않는다)
//   · 적용 — main 은 **지금** 파일을 세어 그 정체(stamp)를 준다. 응답 stamp 가 지금 표지의 행 stamp 와 같거나 그 뒤(같은 파일이 자람)이고,
//     이미 그린 값보다 옛 것이 아닐 때만 그린다 — 새로고침으로 행 stamp 가 앞질렀으면 옛 응답은 버린다. 마지막 요청의 응답이 쓸 수 없으면(오류·옛 정체) 모름
//   · 다시 묻기 — 행 stamp 가 바뀌었을 때, 또는 목록이 새로 왔을 때 모름(오류)이던 세션(`retryUnknown`)
import { useCallback, useRef, useState } from 'react'
import { stampAtLeast, type SessionHistoryRow } from '../../../shared/session-history.js'

export type MessageCount = { stamp: string; state: 'loading' } | { stamp: string; state: 'ok'; count: number; seen: string } | { stamp: string; state: 'unknown' }

export const countKey = (row: { provider: string; id: string }): string => `${row.provider}:${row.id}`

type Mark = { value: MessageCount; request: number }

export function useMessageCounts(): {
  counts: Readonly<Record<string, MessageCount>>
  request: (row: Pick<SessionHistoryRow, 'provider' | 'id' | 'stamp'>) => void
  retryUnknown: () => void
} {
  const [counts, setCounts] = useState<Readonly<Record<string, MessageCount>>>({})
  /** 동기 표지 — 같은 렌더 안에서 두 번 불려도 요청은 하나. `request` = 그 세션의 마지막 요청 번호. */
  const marks = useRef(new Map<string, Mark>())
  const seq = useRef(0)
  const put = useCallback((key: string, mark: Mark) => {
    marks.current.set(key, mark)
    setCounts((current) => ({ ...current, [key]: mark.value }))
  }, [])
  const request = useCallback((row: Pick<SessionHistoryRow, 'provider' | 'id' | 'stamp'>) => {
    const key = countKey(row)
    const current = marks.current.get(key)
    if (current?.value.stamp === row.stamp) return
    // 이미 그린 값이 새 행 stamp 보다 새 것이면(진행 중 세션을 앞서 셌다) 다시 묻지 않는다.
    if (current?.value.state === 'ok' && stampAtLeast({ a: current.value.seen, b: row.stamp })) {
      put(key, { value: { ...current.value, stamp: row.stamp }, request: current.request })
      return
    }
    seq.current += 1
    const mine = seq.current
    put(key, { value: { stamp: row.stamp, state: 'loading' }, request: mine })
    const apply = (result: { count: number; stamp: string } | null): void => {
      const now = marks.current.get(key)
      if (now === undefined) return
      const usable = result !== null && stampAtLeast({ a: result.stamp, b: now.value.stamp }) && !(now.value.state === 'ok' && !stampAtLeast({ a: result.stamp, b: now.value.seen }))
      if (usable) return put(key, { value: { stamp: now.value.stamp, state: 'ok', count: result.count, seen: result.stamp }, request: now.request })
      if (now.request === mine && now.value.state === 'loading') put(key, { value: { stamp: now.value.stamp, state: 'unknown' }, request: mine })
    }
    void Promise.resolve()
      .then(() => window.corral.sessionHistoryCount({ provider: row.provider, id: row.id }))
      .then((result) => apply(result.kind === 'ok' ? result : null))
      .catch(() => apply(null))
  }, [put])
  /** 목록이 새로 왔다 — 모름(오류)이던 세션은 표지를 지워 보이면 다시 센다(r1 리뷰 F). */
  const retryUnknown = useCallback(() => {
    const stale = [...marks.current].filter(([, mark]) => mark.value.state === 'unknown').map(([key]) => key)
    if (stale.length === 0) return
    for (const key of stale) marks.current.delete(key)
    setCounts((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !stale.includes(key))))
  }, [])
  return { counts, request, retryUnknown }
}
