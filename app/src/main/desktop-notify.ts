// 데스크톱 알림의 OS 표면 (LIFE-854) — main 쪽. 사건 판정은 렌더러(`renderer/src/notify-events.ts`)가 하고, 여기서는 받은 요청을
// OS 알림·알림음으로 내보내고 그 알림의 결과(`show`·`failed`·`click`)를 돌려줄 뿐이다.
//
// · 알림 객체를 잡아 둔다 — 놓으면 소멸자가 알림센터에서 지우고 `click` 도 잃는다(00-analysis G2, Electron 44.3.0 소스).
//   `RETAIN_LIMIT` 개까지 잡고 넘치면 오래된 것부터 놓는다. 누름·닫힘·실패면 바로 놓는다.
// · 누름에서 창을 직접 앞으로 — Electron 은 해 주지 않는다(G3). 최소화면 되살리고, 숨었으면 보이고, 앱을 활성화한다.
// · 알림음(G4): Electron 문서의 `sound` 문단은 NSSound 이름 검색(앱 번들 → `/System/Library/Sounds` 등)을 적지만, 44.3.0 구현은
//   `UNNotificationSound soundNamed:`(앱 번들·컨테이너의 파일)로 넘긴다 — 문서와 구현이 갈려 시스템 효과음 이름이 먹는다고 기댈 수 없다(리뷰 r1 P).
//   음량 칸도 없다. 그래서 `system` = OS 알림이 기본음, `none` = 무음,
//   내장(`/System/Library/Sounds` 의 파일 — 레포 음원 0, Q4 (a)) = OS 알림 `silent` + 여기서 `afplay` 로 음량을 걸어 1회 재생.
//   OS 기본음인데 OS 알림이 `failed`·미지원이라 토스트가 표면이 되면 OS 소리가 없으니 앱이 `FALLBACK_SOUND_FILE` 을 1회 재생한다(리뷰 r1 L).
// · 객체를 놓을 때마다 사유를 한 줄 남긴다 — `notify.os {event:'release', reason: click|failed|close|overflow}`(N3 60초+ 누름 실패의 원인을 가르는 기록, 리뷰 r1 C).
// · 권한 상태는 조회하지 않는다(G6·U6′ 사실 2) — 대체 토스트의 근거는 그 알림의 `failed` 또는 미지원뿐이다.
import { execFile } from 'node:child_process'
import type { DesktopNotifyEvent, DesktopNotifyRequest } from '../shared/desktop-notify.js'
import type { NotificationSound } from '../shared/terminal-settings.js'

export type { DesktopNotifyEvent, DesktopNotifyRequest }

export const RETAIN_LIMIT = 50

/** OS 기본음 설정에서 토스트로 대체됐을 때 앱이 낼 소리 — macOS 시스템 사운드(레포 음원 0). */
export const FALLBACK_SOUND_FILE = '/System/Library/Sounds/Glass.aiff'

export type ReleaseReason = 'click' | 'failed' | 'close' | 'overflow'

/** Electron `Notification` 에서 쓰는 만큼 — 시험이 가짜를 넣는다. */
export type NotificationLike = {
  on(event: 'show' | 'click' | 'close', listener: () => void): unknown
  on(event: 'failed', listener: (event: unknown, error: string) => void): unknown
  show(): void
}

export type SoundFile = { id: Exclude<NotificationSound, 'system' | 'none'>; path: string }

/** 내장 알림음 (Q4 (a)) — macOS 가 깔아 둔 시스템 사운드. 이름은 설정 값(`NotificationSound`)과 같다. */
export const BUILTIN_SOUND_FILES: readonly SoundFile[] = [
  { id: 'glass', path: '/System/Library/Sounds/Glass.aiff' },
  { id: 'tink', path: '/System/Library/Sounds/Tink.aiff' },
  { id: 'pop', path: '/System/Library/Sounds/Pop.aiff' },
  { id: 'hero', path: '/System/Library/Sounds/Hero.aiff' },
]

/** 알림음 선택 → OS 알림의 `silent` 와 앱이 재생할 파일. 음량은 앱 재생에만 걸린다. */
export function soundPlan(sound: NotificationSound): { silent: boolean; file: string | null } {
  switch (sound) {
    case 'system':
      return { silent: false, file: null }
    case 'none':
      return { silent: true, file: null }
    default:
      return { silent: true, file: BUILTIN_SOUND_FILES.find((entry) => entry.id === sound)?.path ?? null }
  }
}

/** `afplay -v` 값 — 1 이 원음 크기다. 음량 설정 0~100 을 0~1 로. */
export function afplayVolume(volume: number): string {
  const clamped = Math.min(100, Math.max(0, Math.round(volume)))
  return (clamped / 100).toFixed(2)
}

export type DesktopNotifierDeps = {
  isSupported: () => boolean
  create: (options: { title: string; body: string; silent: boolean }) => NotificationLike
  /** 창을 앞으로 — 최소화 되살림·보임·앱 활성화·포커스. */
  reveal: () => void
  play: (input: { file: string; volume: number }) => void
  onEvent: (event: DesktopNotifyEvent) => void
  log: (event: string, fields: Record<string, unknown>) => void
}

export function createDesktopNotifier(deps: DesktopNotifierDeps): {
  notify: (request: DesktopNotifyRequest) => void
  /** 알림음만 (설정의 미리 듣기). OS 기본·없음은 앱이 낼 소리가 없다. */
  preview: (input: { sound: NotificationSound; volume: number }) => boolean
  retained: () => number
} {
  const retained = new Map<string, NotificationLike>()
  const release = (input: { id: string; reason: ReleaseReason }): void => {
    if (!retained.delete(input.id)) return
    deps.log('notify.os', { id: input.id, event: 'release', reason: input.reason })
  }
  // 토스트가 표면일 때의 소리 — 내장음이면 그 소리, OS 기본음이면 대체음(OS 가 낼 소리가 없다), 없음이면 무음.
  const playForToast = (request: DesktopNotifyRequest): void => {
    if (playFor(request)) return
    if (request.sound === 'system') deps.play({ file: FALLBACK_SOUND_FILE, volume: request.volume })
  }
  const playFor = (input: { sound: NotificationSound; volume: number }): boolean => {
    const file = soundPlan(input.sound).file
    if (file === null) return false
    deps.play({ file, volume: input.volume })
    return true
  }
  return {
    notify: (request) => {
      if (!deps.isSupported()) {
        deps.log('notify.os', { id: request.id, event: 'unsupported' })
        deps.onEvent({ id: request.id, event: 'unsupported' })
        playForToast(request)
        return
      }
      const plan = soundPlan(request.sound)
      const notification = deps.create({ title: request.title, body: request.body, silent: plan.silent })
      notification.on('show', () => {
        deps.log('notify.os', { id: request.id, event: 'show' })
        deps.onEvent({ id: request.id, event: 'show' })
      })
      notification.on('failed', (_event, error) => {
        deps.log('notify.os', { id: request.id, event: 'failed', error })
        release({ id: request.id, reason: 'failed' })
        deps.onEvent({ id: request.id, event: 'failed', error })
        // 내장음은 이미 재생했다(아래) — OS 기본음만 토스트용 대체음이 필요하다.
        if (request.sound === 'system') deps.play({ file: FALLBACK_SOUND_FILE, volume: request.volume })
      })
      notification.on('click', () => {
        deps.log('notify.os', { id: request.id, event: 'click' })
        release({ id: request.id, reason: 'click' })
        deps.reveal()
        deps.onEvent({ id: request.id, event: 'click' })
      })
      notification.on('close', () => {
        deps.log('notify.os', { id: request.id, event: 'close' })
        release({ id: request.id, reason: 'close' })
      })
      retained.set(request.id, notification)
      while (retained.size > RETAIN_LIMIT) {
        const oldest = retained.keys().next().value
        if (oldest === undefined) break
        release({ id: oldest, reason: 'overflow' })
      }
      notification.show()
      // 표면으로 나간 사건에만 소리 — 요청이 온 것 자체가 판정을 통과한 사건이다(억제·쿨다운·토글은 렌더러가 이미 걸렀다).
      if (plan.file !== null) deps.play({ file: plan.file, volume: request.volume })
    },
    preview: playFor,
    retained: () => retained.size,
  }
}

/** 실제 재생 — `afplay`(macOS 기본 도구). 실패는 로그만 남긴다(알림 자체는 이미 나갔다). */
export function playWithAfplay(input: { file: string; volume: number; log: DesktopNotifierDeps['log'] }): void {
  execFile('/usr/bin/afplay', ['-v', afplayVolume(input.volume), input.file], (error) => {
    if (error !== null) input.log('notify.sound_failed', { file: input.file, error: String(error) })
  })
}
