// 폰 알림 배선 (LIFE-855 — LIFE-514 C) — 렌더러 결정 → 모바일 서비스 폰 통로(`mobile/notify.ts`). `index.ts` 는 등록 한 줄과 자리 비움 측정만 쓴다.
//
// IPC: 렌더러 → main `corral:phoneNotify`(결정 한 건 — 억제 포함, `corral:notifyLog` 와 같은 결정 루프에서 나간다). 판정은 렌더러 한 번뿐이다.
import { ipcMain, powerMonitor } from 'electron'
import { isRecord, readNumber, readString } from '../shared/json.js'
import type { InboxWait } from '../shared/inbox.js'
import { readPhoneAccept, type PhoneNotifyDecision, type PhoneNotifyDecisionReason, type PhoneNotifyKind } from '../shared/phone-notify.js'
import { AWAY_IDLE_SECONDS, type AwayState } from './mobile/notify.js'

const KINDS: readonly PhoneNotifyKind[] = ['completed', 'failed', 'interrupted', 'input']
const WAITS: readonly InboxWait[] = ['question', 'permission', 'login', 'trust', 'update', 'other']
const REASONS: readonly PhoneNotifyDecisionReason[] = ['surface', 'disabled', 'kind_off', 'worker', 'watching', 'cooldown']
/** 문자열 칸 상한 — 채널 id·worktree 이름·행 제목. 넘으면 자른다(알림 한 줄에 그 이상은 안 보인다 — 다시 보내기 50건 프레임도 작게 둔다). */
const TEXT_MAX = 300

/** 렌더러가 보낸 결정 → 검증된 결정. 모양이 틀리면 null(버린다). 알려진 칸만 옮긴다. `requires` 는 칸이 있으면 알려진 이름이어야 한다(CORR-75 — 틀리면 버린다). */
export function readPhoneDecision(value: unknown): PhoneNotifyDecision | null {
  if (!isRecord(value)) return null
  const id = readString(value, 'id')
  const kind = KINDS.find((item) => item === value['kind']) ?? null
  const rawWait = value['wait']
  const wait = rawWait === null ? null : WAITS.find((item) => item === rawWait)
  const at = readNumber(value, 'at')
  const decision = REASONS.find((item) => item === value['decision']) ?? null
  const channel = readString(value, 'channel')
  const worktree = readString(value, 'worktree')
  const title = readString(value, 'title')
  if (id === null || id.length === 0 || id.length > TEXT_MAX || kind === null || wait === undefined || at === null || decision === null) return null
  if (channel === null || channel.length === 0 || channel.length > TEXT_MAX || worktree === null || title === null) return null
  const read = { id, kind, wait, at, decision, channel, worktree: worktree.slice(0, TEXT_MAX), title: title.slice(0, TEXT_MAX) }
  if (value['requires'] === undefined) return read
  const requires = readPhoneAccept(value['requires'])
  return requires === null ? null : { ...read, requires }
}

/** 맥 자리 비움 — 보낼 때마다 부른다(캐시 없음). 3분 유휴 또는 잠금. */
export function macAwayState(): AwayState {
  return powerMonitor.getSystemIdleState(AWAY_IDLE_SECONDS)
}

export function registerPhoneNotify(deps: {
  fromOurWindow: (event: Electron.IpcMainEvent) => boolean
  publish: (decision: PhoneNotifyDecision) => void
  log: (event: string, fields: Record<string, unknown>) => void
}): void {
  ipcMain.on('corral:phoneNotify', (event, input: unknown) => {
    if (!deps.fromOurWindow(event)) return
    const decision = readPhoneDecision(input)
    if (decision === null) {
      deps.log('mobile.notify_rejected', { reason: 'bad_request' })
      return
    }
    deps.publish(decision)
  })
}
