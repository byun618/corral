// 되돌리기 적용 시점 한 규칙(CORR-34 01-criteria R1) — 모든 되돌리기 경로(R2 9갈래)가 누를 때 이 함수 하나로 가른다.
// 위에서부터: ① 잠금 → 보내지 않음·단추 남김 ② 바깥 변경 받는 중 → 보내지 않음·단추 남김 / 확인 못 함 → 단추 거둠
// ③ 값(지금 값이 그 쓰기가 쓴 값과 다름·목록에서 빠짐) → 단추 거둠 ④ 통과 → 역요청 1회.
// 값 검사는 갈래마다 다르다(상태·배치·순서·칸·모양·일괄·보관·상세 판) — 부르는 쪽이 `holds` 로 넘긴다(①②가 막으면 부르지 않는다).

/** 바깥 변경 표지(R1 2·3행) — `receiving` = 신호 뒤 읽기가 아직 반영되지 않음, `unknown` = 신호 뒤 읽기가 실패로 끝남. 표지 없음 = null. */
export type OutsideState = 'receiving' | 'unknown' | null

export type UndoVerdict =
  /** ④ 역요청을 보낸다. */
  | { kind: 'send' }
  /**
   * 보내지 않는다 — `why` = ① 잠금(`locked`) · ② 받는 중(`receiving`) · ② 확인 못 함(`unknown`) · ③ 값(`changed`).
   * `keep` = 단추를 남긴다(①·② 받는 중 — 다시 누를 수 있다), 아니면 거둔다.
   */
  | { kind: 'skip'; why: 'locked' | 'receiving' | 'unknown' | 'changed'; reason: string; keep: boolean }

export const OUTSIDE_RECEIVING = '바깥 변경을 받는 중입니다. 받은 뒤 다시 되돌리세요.'
export const OUTSIDE_UNKNOWN = '바깥 변경을 확인하지 못해 되돌리지 않습니다.'
export const CHANGED_SINCE = '그 뒤 바뀐 것이 있어 되돌리지 않습니다.'

export function undoVerdict({ lock, outside, holds }: { lock: string | null; outside: OutsideState; holds: () => boolean }): UndoVerdict {
  if (lock !== null) return { kind: 'skip', why: 'locked', reason: lock, keep: true }
  switch (outside) {
    case 'receiving': return { kind: 'skip', why: 'receiving', reason: OUTSIDE_RECEIVING, keep: true }
    case 'unknown': return { kind: 'skip', why: 'unknown', reason: OUTSIDE_UNKNOWN, keep: false }
    case null: break
  }
  if (!holds()) return { kind: 'skip', why: 'changed', reason: CHANGED_SINCE, keep: false }
  return { kind: 'send' }
}

/**
 * 바깥 신호 뒤 읽기가 그 표지를 걷을 자격이 있나 — 성공했고 묻던 때와 지금의 연결 세대가 같다. 세대가 바뀐 답은 옛 연결의 값이라 「확인 못 함」 이다.
 * (세대가 바뀌면 새 읽기가 나가 옛 읽기는 대개 버려지지만, 세대 반영(렌더)과 새 읽기 발행(효과) 사이에 도착한 답은 받아진다.)
 */
export function readSettles({ ok, askedGeneration, nowGeneration }: { ok: boolean; askedGeneration: number | undefined; nowGeneration: number }): boolean {
  return ok && askedGeneration === nowGeneration
}
