// 데스크톱 알림 OS 표면 (LIFE-854) — 가짜 통지기로: N4① 실패·미지원 → 렌더러가 토스트로 대신할 사건 · N5① 알림음 계획 · N5② 소리는 표면으로 나간 요청에만 ·
// 알림 객체 수명(G2 — 잡아 두기·상한·누름/실패/닫힘에 놓기) · 누름에서 창을 앞으로(G3).
import { describe, expect, it } from 'vitest'
import { afplayVolume, BUILTIN_SOUND_FILES, createDesktopNotifier, FALLBACK_SOUND_FILE, RETAIN_LIMIT, soundPlan, type DesktopNotifierDeps, type NotificationLike } from './desktop-notify.js'
import type { DesktopNotifyEvent } from '../shared/desktop-notify.js'
import { NOTIFICATION_SOUND_VALUES } from '../shared/terminal-settings.js'

type Fake = NotificationLike & { options: { title: string; body: string; silent: boolean }; fire: (event: 'show' | 'click' | 'close' | 'failed', error?: string) => void; shown: number }

function harness(input: { supported?: boolean } = {}) {
  const created: Fake[] = []
  const events: DesktopNotifyEvent[] = []
  const played: Array<{ file: string; volume: number }> = []
  const logs: Array<Record<string, unknown>> = []
  let reveals = 0
  const deps: DesktopNotifierDeps = {
    isSupported: () => input.supported ?? true,
    create: (options) => {
      const listeners = new Map<string, Array<(...args: unknown[]) => void>>()
      const fake: Fake = {
        options,
        shown: 0,
        on: (event: string, listener: (...args: never[]) => void) => {
          listeners.set(event, [...(listeners.get(event) ?? []), (...args: unknown[]) => Reflect.apply(listener, undefined, args)])
          return fake
        },
        show: () => {
          fake.shown += 1
        },
        fire: (event, error) => {
          for (const listener of listeners.get(event) ?? []) listener(event === 'failed' ? {} : undefined, error)
        },
      }
      created.push(fake)
      return fake
    },
    reveal: () => {
      reveals += 1
    },
    play: (entry) => played.push(entry),
    onEvent: (event) => events.push(event),
    log: (event, fields) => void logs.push({ tag: event, ...fields }),
  }
  const notifier = createDesktopNotifier(deps)
  return { notifier, created, events, played, logs, reveals: () => reveals }
}

const request = (id: string, sound: (typeof NOTIFICATION_SOUND_VALUES)[number] = 'system') => ({ id, title: '작업 완료 — fx', body: '가짜 행', sound, volume: 40 })

describe('N5① 알림음 계획', () => {
  it('OS 기본 → OS 알림이 소리(silent 아님), 앱 재생 없음 · 없음 → 무음 · 내장 → silent + 그 파일', () => {
    expect(soundPlan('system')).toEqual({ silent: false, file: null })
    expect(soundPlan('none')).toEqual({ silent: true, file: null })
    for (const entry of BUILTIN_SOUND_FILES) expect(soundPlan(entry.id)).toEqual({ silent: true, file: entry.path })
    expect(BUILTIN_SOUND_FILES.length).toBeGreaterThanOrEqual(3)
    // 설정 값 전부가 계획을 가진다 — 내장 이름은 파일 목록과 같다
    expect(NOTIFICATION_SOUND_VALUES.filter((value) => value !== 'system' && value !== 'none')).toEqual(BUILTIN_SOUND_FILES.map((entry) => entry.id))
    expect(BUILTIN_SOUND_FILES.every((entry) => entry.path.startsWith('/System/Library/Sounds/'))).toBe(true)
  })
  it('음량 0~100 → afplay -v 0~1, 범위 밖은 끝값', () => {
    expect([0, 40, 100, 150, -5].map(afplayVolume)).toEqual(['0.00', '0.40', '1.00', '1.00', '0.00'])
  })
  it('알림 한 건: OS 기본 → silent false·재생 0 / 없음 → silent true·재생 0 / 내장 → silent true·그 음량으로 재생 1', () => {
    const h = harness()
    h.notifier.notify(request('a', 'system'))
    h.notifier.notify(request('b', 'none'))
    h.notifier.notify(request('c', 'glass'))
    expect(h.created.map((fake) => fake.options.silent)).toEqual([false, true, true])
    expect(h.created.map((fake) => fake.shown)).toEqual([1, 1, 1])
    expect(h.played).toEqual([{ file: '/System/Library/Sounds/Glass.aiff', volume: 40 }])
  })
  it('미리 듣기 — 내장만 재생, OS 기본·없음은 앱이 낼 소리가 없다', () => {
    const h = harness()
    expect([h.notifier.preview({ sound: 'tink', volume: 70 }), h.notifier.preview({ sound: 'system', volume: 70 }), h.notifier.preview({ sound: 'none', volume: 70 })]).toEqual([true, false, false])
    expect(h.played).toEqual([{ file: '/System/Library/Sounds/Tink.aiff', volume: 70 }])
  })
})

describe('N4① 대체 토스트의 근거 — 그 알림의 failed 또는 미지원', () => {
  it('failed → 렌더러에 failed(오류 원문), 객체를 놓는다', () => {
    const h = harness()
    h.notifier.notify(request('a'))
    h.created[0]?.fire('failed', 'UNErrorDomain 1')
    expect(h.events).toEqual([{ id: 'a', event: 'failed', error: 'UNErrorDomain 1' }])
    expect(h.notifier.retained()).toBe(0)
  })
  it('미지원 → OS 알림을 만들지 않고 unsupported — 내장 소리는 그래도 1회(토스트도 표면이다)', () => {
    const h = harness({ supported: false })
    h.notifier.notify(request('a', 'hero'))
    expect(h.created).toEqual([])
    expect(h.events).toEqual([{ id: 'a', event: 'unsupported' }])
    expect(h.played).toEqual([{ file: '/System/Library/Sounds/Hero.aiff', volume: 40 }])
  })
  it('show → 렌더러에 show', () => {
    const h = harness()
    h.notifier.notify(request('a'))
    h.created[0]?.fire('show')
    expect(h.events).toEqual([{ id: 'a', event: 'show' }])
  })
})

describe('알림 객체 수명 (G2) · 누름 (G3)', () => {
  it('보낸 알림을 잡아 둔다 — 상한을 넘으면 오래된 것부터 놓는다', () => {
    const h = harness()
    for (let i = 0; i < RETAIN_LIMIT + 5; i += 1) h.notifier.notify(request(`n${i}`))
    expect(h.notifier.retained()).toBe(RETAIN_LIMIT)
  })
  it('누름 → 창을 앞으로 + 렌더러에 click, 객체를 놓는다 · 닫힘도 놓는다', () => {
    const h = harness()
    h.notifier.notify(request('a'))
    h.notifier.notify(request('b'))
    h.created[0]?.fire('click')
    expect(h.reveals()).toBe(1)
    expect(h.events).toEqual([{ id: 'a', event: 'click' }])
    h.created[1]?.fire('close')
    expect(h.notifier.retained()).toBe(0)
  })
})

describe('리뷰 r1 C — 닫힘·객체를 놓는 사유를 한 줄씩', () => {
  it('click·failed·close·overflow 각각 notify.os release(사유), close 는 그 자체도 한 줄', () => {
    const h = harness()
    for (let i = 0; i < RETAIN_LIMIT + 1; i += 1) h.notifier.notify(request(`n${i}`))
    h.created[1]?.fire('click')
    h.created[2]?.fire('failed', 'x')
    h.created[3]?.fire('close')
    const lines = h.logs.filter((line) => line['event'] === 'release' || line['event'] === 'close').map((line) => [line['id'], line['event'], line['reason']])
    expect(lines).toEqual([
      ['n0', 'release', 'overflow'],
      ['n1', 'release', 'click'],
      ['n2', 'release', 'failed'],
      ['n3', 'close', undefined],
      ['n3', 'release', 'close'],
    ])
  })
  it('이미 놓은 알림의 뒤늦은 close 는 release 를 두 번 적지 않는다', () => {
    const h = harness()
    h.notifier.notify(request('a'))
    h.created[0]?.fire('click')
    h.created[0]?.fire('close')
    expect(h.logs.filter((line) => line['event'] === 'release').map((line) => line['reason'])).toEqual(['click'])
  })
})

describe('리뷰 r1 L — OS 기본음인데 토스트가 표면이면 앱이 대체음 1회', () => {
  it('OS 기본 + failed → 대체음 1 · OS 기본 + 미지원 → 대체음 1', () => {
    const h = harness()
    h.notifier.notify(request('a', 'system'))
    expect(h.played).toEqual([])
    h.created[0]?.fire('failed', 'x')
    expect(h.played).toEqual([{ file: FALLBACK_SOUND_FILE, volume: 40 }])
    const u = harness({ supported: false })
    u.notifier.notify(request('b', 'system'))
    expect(u.played).toEqual([{ file: FALLBACK_SOUND_FILE, volume: 40 }])
  })
  it('없음 + failed → 무음 · 내장 + failed → 그 내장음 1회뿐(대체음 없음) · OS 기본 + show → 앱 재생 0', () => {
    const h = harness()
    h.notifier.notify(request('a', 'none'))
    h.created[0]?.fire('failed', 'x')
    h.notifier.notify(request('b', 'pop'))
    h.created[1]?.fire('failed', 'x')
    h.notifier.notify(request('c', 'system'))
    h.created[2]?.fire('show')
    expect(h.played).toEqual([{ file: '/System/Library/Sounds/Pop.aiff', volume: 40 }])
  })
})
