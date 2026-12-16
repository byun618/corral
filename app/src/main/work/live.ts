// 로컬 저장소 변경 신호를 창으로 (CORR-32) — 런타임 `onLocalWorkChange` 가 부른다.
// 창이 없거나(창 없는 실행·닫힘) 파괴됐으면 보내지 않는다. 보내기가 던져도 삼킨다 — 신호는 쓰기 결과와 무관하다(런타임도 듣는 쪽 예외를 삼킨다).

import { WORK_CHANGE_CHANNEL, type LocalWorkChange } from '../../shared/local-work.js'

export type ChangeWindow = { isDestroyed(): boolean; webContents: { send(channel: string, payload: LocalWorkChange): void } }

/** 보냈으면 true. */
export function pushWorkChange({ window, change }: { window: ChangeWindow | null; change: LocalWorkChange }): boolean {
  if (window === null || window.isDestroyed()) return false
  try {
    window.webContents.send(WORK_CHANGE_CHANNEL, change)
    return true
  } catch {
    return false
  }
}
