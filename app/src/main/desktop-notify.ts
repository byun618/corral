// 데스크톱 알림의 OS 표면 (LIFE-854) — main 쪽. 사건 판정은 렌더러(`renderer/src/notify-events.ts`)가 하고, 여기서는 받은 요청을
// OS 알림·알림음으로 내보내고 그 알림의 결과(`show`·`failed`·`click`)를 돌려줄 뿐이다.
//
// · 알림 객체를 잡아 둔다 — 놓으면 소멸자가 알림센터에서 지우고 `click` 도 잃는다(00-analysis G2, Electron 44.3.0 소스).
//   `RETAIN_LIMIT` 개까지 잡고 넘치면 오래된 것부터 놓는다. 누름·닫힘·실패면 바로 놓는다.
// · 누름에서 창을 직접 앞으로 — Electron 은 해 주지 않는다(G3). 최소화면 되살리고, 숨었으면 보이고, 앱을 활성화한다.
// · 알림음(G4): OS 알림 `sound` 이름으로는 시스템 효과음을 못 고른다. `system` = OS 알림이 기본음, `none` = 무음,
//   내장(`/System/Library/Sounds` 의 파일 — 레포 음원 0, Q4 (a)) = OS 알림 `silent` + 여기서 `afplay` 로 음량을 걸어 1회 재생.
// · 권한 상태는 조회하지 않는다(G6·U6′ 사실 2) — 대체 토스트의 근거는 그 알림의 `failed` 또는 미지원뿐이다.
import { execFile } from 'node:child_process'
import type { NotificationSound } from '../shared/terminal-settings.js'

export const RETAIN_LIMIT = 50

/** 렌더러가 보내는 알림 한 건. `id` 는 렌더러가 정한다 — 누름을 그 사건의 pane 으로 되돌리는 열쇠다. */
export type DesktopNotifyRequest = { id: string; title: string; body: string; sound: NotificationSound; volume: number }

export type DesktopNotifyEvent =
  | { id: string; event: 'show' }
  | { id: string; event: 'click' }
  | { id: string; event: 'failed'; error: string }
  /** 이 기계에서 OS 알림을 못 낸다(`Notification.isSupported()` false) — 렌더러가 토스트로 대신한다. */
  | { id: string; event: 'unsupported' }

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
  { id: 'ping', path: '/System/Library/Sounds/Ping.aiff' },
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
  const release = (id: string): void => {
    retained.delete(id)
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
        playFor(request)
        return
      }
      const plan = soundPlan(request.sound)
      const notification = deps.create({ title: request.title, body: request.body, silent: plan.silent })
      notification.on('show', () => {
        deps.log('notify.os', { id: request.id, event: 'show' })
        deps.onEvent({ id: request.id, event: 'show' })
      })
      notification.on('failed', (_event, error) => {
        release(request.id)
        deps.log('notify.os', { id: request.id, event: 'failed', error })
        deps.onEvent({ id: request.id, event: 'failed', error })
      })
      notification.on('click', () => {
        release(request.id)
        deps.log('notify.os', { id: request.id, event: 'click' })
        deps.reveal()
        deps.onEvent({ id: request.id, event: 'click' })
      })
      notification.on('close', () => release(request.id))
      retained.set(request.id, notification)
      while (retained.size > RETAIN_LIMIT) {
        const oldest = retained.keys().next().value
        if (oldest === undefined) break
        retained.delete(oldest)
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
