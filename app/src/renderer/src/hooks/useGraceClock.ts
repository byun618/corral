// CORR-52 T2·T3 — 막힘 유예가 끝나는 시각에 다시 그린다. 유예의 판정은 그리는 쪽이 `inBlockedGrace` 로 한다 —
// 이 훅은 「그 시각이 지나면 다시 판정하게」 만 한다. 끝 시각이 바뀌면(새 `blocked` 발행) 타이머를 새로 건다.
// r1 R1-01 — 타이머가 `now()` 보다 일찍 울리면(타이머 시계와 벽시계의 어긋남) 남은 만큼 다시 건다 — 끝 시각이 같아 effect 가 다시 안 도는 틈에 갇히지 않게.
// r1 R1-04 — 유예 상한 밖(끝 − 지금 > 유예 값 — 시계가 뒤로 갔거나 발행 시각이 미래)인 끝 시각은 유예가 아니므로 걸지 않는다.
import { useEffect, useRef, useState } from 'react'
import { inBlockedGrace } from '../agent-talk.js'

export function useGraceClock(input: { ends: readonly (number | null)[]; now: () => number }): void {
  const [, setTick] = useState(0)
  const nowRef = useRef(input.now)
  nowRef.current = input.now
  const at = input.now()
  let next: number | null = null
  for (const end of input.ends) if (end !== null && inBlockedGrace({ end, now: at }) && (next === null || end < next)) next = end
  useEffect(() => {
    if (next === null) return
    const end = next
    let timer: ReturnType<typeof setTimeout> | null = null
    const arm = (): void => {
      const left = end - nowRef.current()
      if (left <= 0) {
        timer = null
        setTick((value) => value + 1)
        return
      }
      timer = setTimeout(arm, left)
    }
    arm()
    return () => {
      if (timer !== null) clearTimeout(timer)
    }
  }, [next])
}
