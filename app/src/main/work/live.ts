// 로컬 저장소 변경 신호를 창으로 (CORR-32) — 런타임 `onLocalWorkChange` 가 부른다.
// 창이 없거나(창 없는 실행·닫힘) 파괴됐으면 보내지 않는다. 보내기가 던져도 삼킨다 — 신호는 쓰기 결과와 무관하다(런타임도 듣는 쪽 예외를 삼킨다).
// 바깥(CLI·MCP)의 스페이스 연산이 실제로 무언가를 바꿨으면 로컬 연결의 스페이스 목록을 다시 받는다(r1 B) — 설정 push 로 전환 목록·머리 이름이 새 값이 되고,
// 지우거나 보관한 보이는 스페이스는 「설정에서 사라진 스페이스」 의 기존 화면 경로로 간다.

import { LOCAL_SOURCE_ID, LOCAL_SPACE_OPS, WORK_CHANGE_CHANNEL, type LocalWorkChange } from '../../shared/local-work.js'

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

/** 신호 하나 — 창으로 보내고, 바깥 스페이스 연산이면 스페이스 목록을 다시 받는다(그 약속을 돌려준다 — 없으면 null). */
export function relayWorkChange({ window, change, refreshSpaces }: { window: ChangeWindow | null; change: LocalWorkChange; refreshSpaces: (sourceId: string) => Promise<void> }): Promise<void> | null {
  pushWorkChange({ window, change })
  if (change.origin !== 'outside' || !change.changed || !LOCAL_SPACE_OPS.has(change.op)) return null
  return refreshSpaces(LOCAL_SOURCE_ID).catch(() => undefined)
}
