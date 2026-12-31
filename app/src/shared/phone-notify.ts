// 폰 알림 IPC 모양 (LIFE-855 — LIFE-514 C) — 렌더러(사건 판정 `notify-events.ts`)가 낸 결정 하나를 main 폰 통로(`main/mobile/notify.ts`)로 넘긴다.
//
// 판정은 렌더러에서 한 번만 한다(묶음 K1) — main 은 이 결정을 받아 거를 뿐 상태에서 사건을 다시 세지 않는다.
// 그래서 표면으로 낸 결정뿐 아니라 억제한 결정도 사유와 함께 온다 — 폰이 따르는 사유와 따르지 않는 사유가 갈린다(`phoneFollows`).
import type { NotifyDecisionLog } from './desktop-notify.js'
import type { InboxWait } from './inbox.js'

export type PhoneNotifyKind = NotifyDecisionLog['kind']
export type PhoneNotifyDecisionReason = NotifyDecisionLog['decision']

/** 렌더러 → main `corral:phoneNotify` 한 건. 데스크톱 `corral:desktopNotify`·`corral:notifyLog` 와 같은 결정 루프에서 나간다. */
export type PhoneNotifyDecision = {
  /** `NotifyEvent.id` 그대로 — 데스크톱 결정 로그(`notify.decision`)와 같은 값. */
  id: string
  kind: PhoneNotifyKind
  wait: InboxWait | null
  /** 그 상태에 들어선 시각. */
  at: number
  /** `surface` 또는 데스크톱 억제 사유. */
  decision: PhoneNotifyDecisionReason
  /** 누름 대상 — 받은 함 줄 key(= 폰 목록 `channel.id` — live pane id 또는 `retained:<pane id>`). */
  channel: string
  /** worktree 표시 이름. */
  worktree: string
  /** 사이드바 행 제목. */
  title: string
  /**
   * 받을 수 있는 폰 (CORR-75) — 연결이 `hello.client.accepts` 에 이 이름을 실었을 때만 그 연결로 보낸다(실시간·다시 보내기 둘 다).
   * 칸이 없으면 모든 연결 — 레포 사건. 개인 에이전트 대화의 사건은 `agents`(옛 폰은 에이전트 채널을 열 수 없다 — 묶음 D4).
   * 폰으로 가는 사건(`PhoneNotifyEvent`)에는 싣지 않는다 — 폰은 칸 모양이 레포 사건과 같은 사건을 받는다.
   */
  requires?: PhoneAccept
}

/** 폰으로 가는 사건 — 결정에서 사유·받을 폰을 뺀 것. 서버→폰 `notify` 메시지의 `event`. */
export type PhoneNotifyEvent = Omit<PhoneNotifyDecision, 'decision' | 'requires'>

/**
 * 폰이 따르는 데스크톱 결정 (게이트 ⓪ Q4) — `disabled`·`kind_off`·`worker` 는 따르고(폰 0), `watching`·`cooldown` 은 따르지 않는다(폰은 감).
 * 포커스 억제는 데스크톱 화면 규칙이고 폰은 기기별 「자리 비움일 때만」 이 대신한다. 쿨다운을 걸면 다른 worktree 의 입력 필요가 폰에서도 사라진다.
 */
export function phoneFollows(decision: PhoneNotifyDecisionReason): boolean {
  switch (decision) {
    case 'surface':
    case 'watching':
    case 'cooldown':
      return true
    case 'disabled':
    case 'kind_off':
    case 'worker':
      return false
  }
}

/** 기기별 폰 필터 (Q3) — 호스트 기기 등록부(`devices.json`)에 기기마다 둔다. 소리·배지는 폰이 채널로 건다(호스트 몫 아님). */
export type PhoneNotifyFilter = {
  /** 「자리 비움일 때만」 — 맥이 3분 유휴 또는 잠금일 때만. */
  awayOnly: boolean
  /** 「입력 필요일 때만」. */
  inputOnly: boolean
}

/** 옛 등록부(칸 없음)·새 기기의 값. */
export const DEFAULT_PHONE_FILTER: PhoneNotifyFilter = { awayOnly: true, inputOnly: false }

/**
 * 폰이 `hello.client.accepts` 로 알리는 「서버 → 폰 묶음」 이름 (CORR-72 규칙 · CORR-75 첫 이름) — 소문자 한 단어.
 * `agents` = 개인 에이전트 대화의 폰 알림(누르면 에이전트 대화가 열린다 — CORR-73 폰부터). 정본 표 `main/mobile/SURFACE.md` 「폰이 받는 것 알리기」.
 */
export const PHONE_ACCEPTS = ['agents'] as const
export type PhoneAccept = (typeof PHONE_ACCEPTS)[number]

/** 알려진 이름이면 그 이름, 아니면 null. */
export function readPhoneAccept(value: unknown): PhoneAccept | null {
  return PHONE_ACCEPTS.find((name) => name === value) ?? null
}
