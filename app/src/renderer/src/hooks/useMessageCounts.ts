// 세션 기록 행의 메시지 수 (CORR-41 C6·C8) — 화면에 **보이는 행만** main 에 묻는다. 상시 타이머 없음.
//
// 세움·지움·적용(`.agents/rules/coding.md` 비동기 적용 규칙 · 01-criteria C8 상태 표 「행 메시지 수」 + r1 보강 B4):
//   · 세움 — 행이 보이게 됐고 그 행 stamp(기록 크기·mtime)로 아직 묻지 않았다 → 요청, 표지 = 세는 중(그 행 stamp).
//     직전에 그린 실제 값이 있으면 세는 동안 그 값을 들고 있다(r2 K4 — 깜빡이지 않게, 0·지어낸 값은 그리지 않는다)
//   · 지움 — 그 세션의 응답만 표지를 바꾼다(세션 열쇠별 — 다른 세션 행에는 붙지 않는다)
//   · 적용 — main 은 **지금** 파일을 세어 그 정체(stamp)를 준다. 응답 stamp 가 지금 표지의 행 stamp 와 같거나 그 뒤(같은 파일이 자람)이고,
//     이미 그린 값보다 옛 것이 아닐 때만 그린다 — 새로고침으로 행 stamp 가 앞질렀으면 옛 응답은 버린다.
//     쓸 수 없는 응답(오류·옛 정체)은 그 세션의 **마지막 요청**의 것이고 아직 세는 중일 때만 모름으로 바꾼다
//   · 다시 묻기 — 행 stamp 가 바뀌었을 때, 또는 목록이 새로 왔을 때 모름(오류)이던 세션(`retryUnknown`)
import { useCallback, useRef, useState } from 'react'
import { stampAtLeast, type SessionHistoryRow } from '../../../shared/session-history.js'

export type MessageCount =
  /** 세는 중 — `previous` = 직전에 그린 실제 값(없으면 null). */
  | { stamp: string; state: 'loading'; previous: number | null }
  | { stamp: string; state: 'ok'; count: number; seen: string }
  | { stamp: string; state: 'unknown' }

export const countKey = (row: { provider: string; id: string }): string => `${row.provider}:${row.id}`

/** 응답을 지금 표지에 그려도 되나 — 행 정체 이상이고, 이미 그린 값보다 옛 것이 아니다. */
function usable({ result, mark }: { result: { stamp: string }; mark: MessageCount }): boolean {
  if (!stampAtLeast({ a: result.stamp, b: mark.stamp })) return false
  if (mark.state === 'ok' && !stampAtLeast({ a: result.stamp, b: mark.seen })) return false
  return true
}

export function useMessageCounts(): {
  counts: Readonly<Record<string, MessageCount>>
  request: (row: Pick<SessionHistoryRow, 'provider' | 'id' | 'stamp'>) => void
  retryUnknown: () => void
} {
  const [counts, setCounts] = useState<Readonly<Record<string, MessageCount>>>({})
  /** 동기 표지 — 같은 렌더 안에서 두 번 불려도 요청은 하나. */
  const marks = useRef(new Map<string, MessageCount>())
  /** 세션별 마지막 요청 번호 — 요청할 때만 바뀐다(응답이 바꾸지 않는다). */
  const latest = useRef(new Map<string, number>())
  const seq = useRef(0)
  const put = useCallback((key: string, value: MessageCount) => {
    marks.current.set(key, value)
    setCounts((current) => ({ ...current, [key]: value }))
  }, [])
  const request = useCallback((row: Pick<SessionHistoryRow, 'provider' | 'id' | 'stamp'>) => {
    const key = countKey(row)
    const current = marks.current.get(key)
    if (current?.stamp === row.stamp) return
    // 이미 그린 값이 새 행 stamp 보다 새 것이면(진행 중 세션을 앞서 셌다) 다시 묻지 않는다.
    if (current?.state === 'ok' && stampAtLeast({ a: current.seen, b: row.stamp })) return put(key, { ...current, stamp: row.stamp })
    seq.current += 1
    const mine = seq.current
    latest.current.set(key, mine)
    const previous = current?.state === 'ok' ? current.count : current?.state === 'loading' ? current.previous : null
    put(key, { stamp: row.stamp, state: 'loading', previous })
    const apply = (result: { count: number; stamp: string } | null): void => {
      const now = marks.current.get(key)
      if (now === undefined) return
      if (result !== null && usable({ result, mark: now })) return put(key, { stamp: now.stamp, state: 'ok', count: result.count, seen: result.stamp })
      if (latest.current.get(key) === mine && now.state === 'loading') put(key, { stamp: now.stamp, state: 'unknown' })
    }
    void Promise.resolve()
      .then(() => window.corral.sessionHistoryCount({ provider: row.provider, id: row.id }))
      .then((result) => apply(result.kind === 'ok' ? result : null))
      .catch(() => apply(null))
  }, [put])
  /** 목록이 새로 왔다 — 모름(오류)이던 세션은 표지를 지워 보이면 다시 센다(r1 리뷰 F). */
  const retryUnknown = useCallback(() => {
    const stale = [...marks.current].filter(([, mark]) => mark.state === 'unknown').map(([key]) => key)
    if (stale.length === 0) return
    for (const key of stale) marks.current.delete(key)
    setCounts((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !stale.includes(key))))
  }, [])
  return { counts, request, retryUnknown }
}
