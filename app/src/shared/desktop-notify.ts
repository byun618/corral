// 데스크톱 알림 IPC 모양 (LIFE-854) — 렌더러(사건 판정)와 main(OS 표면, `main/desktop-notify.ts`)이 같이 본다.
import type { NotificationSound } from './terminal-settings.js'

/** 렌더러가 보내는 알림 한 건. `id` 는 렌더러가 정한다 — 누름을 그 사건의 pane 으로 되돌리는 열쇠다. */
export type DesktopNotifyRequest = { id: string; title: string; body: string; sound: NotificationSound; volume: number }

export type DesktopNotifyEvent =
  | { id: string; event: 'show' }
  | { id: string; event: 'click' }
  | { id: string; event: 'failed'; error: string }
  /** 이 기계에서 OS 알림을 못 낸다(`Notification.isSupported()` false) — 렌더러가 토스트로 대신한다. */
  | { id: string; event: 'unsupported' }

/** 사건 판정 로그 한 줄 (렌더러 → main 앱 로그 `notify.decision`). 사용자 내용(제목·질문·프롬프트)은 싣지 않는다. */
export type NotifyDecisionLog = {
  id: string
  kind: 'completed' | 'failed' | 'interrupted' | 'input'
  wait: string | null
  paneId: string
  /** 기준 시각 — 그 상태에 들어선 시각(N10 지연의 시작). */
  at: number
  /** 판정한 시각(렌더러 시계). */
  decidedAt: number
  /** `surface` 또는 억제 사유. */
  decision: 'surface' | 'disabled' | 'kind_off' | 'worker' | 'watching' | 'cooldown'
}
