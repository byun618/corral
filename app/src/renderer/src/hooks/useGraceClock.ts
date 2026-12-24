// CORR-52 T2·T3 — 막힘 유예가 끝나는 시각에 한 번 다시 그린다. 유예의 판정은 그리는 쪽이 `now()` 와 끝 시각을 견주어 한다 —
// 이 훅은 「그 시각이 지나면 다시 판정하게」 만 한다. 끝 시각이 바뀌면(새 `blocked` 발행) 타이머를 새로 건다.
import { useEffect, useRef, useState } from 'react'

export function useGraceClock(input: { ends: readonly (number | null)[]; now: () => number }): void {
  const [, setTick] = useState(0)
  const nowRef = useRef(input.now)
  nowRef.current = input.now
  const at = input.now()
  let next: number | null = null
  for (const end of input.ends) if (end !== null && end > at && (next === null || end < next)) next = end
  useEffect(() => {
    if (next === null) return
    const timer = setTimeout(() => setTick((value) => value + 1), Math.max(0, next - nowRef.current()))
    return () => clearTimeout(timer)
  }, [next])
}
