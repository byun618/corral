// @vitest-environment happy-dom
// LIFE-854 N7② — 설정 › 인터페이스 › 알림 섹션의 행 · 검색 「알림」 · 토글 쓰기 · N9① 테스트 알림 · N9② macOS 안내(권한 단정 없음 · 마지막 실패만) · N5③ 미리 듣기.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { DesktopNotifyEvent, DesktopNotifyRequest } from '../../../shared/desktop-notify.js'
import { DEFAULT_SETTINGS, readSettings, type NotificationSound, type Settings, type SettingsWriteResult } from '../../../shared/terminal-settings.js'
import { settingsNavGroups } from '../settings-registry.js'
import { resetSettingsStoreForTest } from '../settings-store.js'
import { useDesktopNotify } from '../hooks/useDesktopNotify.js'
import { NOTIFY_MACOS_GUIDE, NotificationsSection } from './NotificationsSection.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

let host: HTMLDivElement
let root: Root
let stored: Settings
let pushes: Array<(next: unknown) => void>
let writes: Array<Partial<Settings>>
let requests: DesktopNotifyRequest[]
let previews: Array<{ sound: NotificationSound; volume: number }>
let opened: number
let emit: (event: DesktopNotifyEvent) => void

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  stored = { ...DEFAULT_SETTINGS }
  pushes = []
  writes = []
  requests = []
  previews = []
  opened = 0
  Reflect.set(window, 'corral', {
    getSettingsSync: () => stored,
    onSettings: (listener: (next: unknown) => void) => {
      pushes.push(listener)
      return () => {}
    },
    setSettings: async (patch: Partial<Settings>): Promise<SettingsWriteResult> => {
      writes.push(patch)
      stored = readSettings({ ...stored, ...patch })
      for (const push of pushes) push(stored)
      return { status: 'saved', settings: stored }
    },
    desktopNotify: (request: DesktopNotifyRequest) => requests.push(request),
    notifySoundPreview: (input: { sound: NotificationSound; volume: number }) => previews.push(input),
    openNotificationSettings: () => {
      opened += 1
    },
    notifyLog: () => undefined,
    onDesktopNotifyEvent: (listener: (event: DesktopNotifyEvent) => void) => {
      emit = listener
      return () => undefined
    },
  })
  resetSettingsStoreForTest(null)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  Reflect.deleteProperty(window, 'corral')
  resetSettingsStoreForTest(null)
})

// 섹션 + 같은 화면의 알림 훅(마지막 OS 알림 결과를 받는 자리)을 같이 띄운다.
function Screen(): React.JSX.Element {
  useDesktopNotify({ state: null, unread: { entries: new Map(), watching: null, acknowledgePane: () => undefined }, inboxCount: 0, revealPane: () => undefined, activateWorktree: () => undefined })
  return createElement(NotificationsSection)
}
const mount = (): void => act(() => root.render(createElement(Screen)))
const rowIds = (): string[] => [...host.querySelectorAll<HTMLElement>('[data-settings-notify-row]')].map((el) => el.dataset.settingsNotifyRow ?? '')
const button = (selector: string): HTMLButtonElement => {
  const found = host.querySelector<HTMLButtonElement>(selector)
  if (found === null) throw new Error(`${selector} 없음`)
  return found
}

it('N7② 행 — 전체 · 작업 완료 · 입력 필요 · 포커스 중 억제 · 배지 · 알림음(+음량) · macOS 안내 + 테스트 알림 단추', () => {
  mount()
  expect(rowIds()).toEqual(['enabled', 'task-complete', 'input-needed', 'suppress-focused', 'dock-badge', 'sound', 'volume', 'macos'])
  expect([...host.querySelectorAll('[data-segment-value]')].map((el) => el.textContent)).toEqual(['OS 기본', '없음', 'Glass', 'Tink', 'Pop', 'Hero'])
  expect(host.querySelector('[data-notify-test]')?.textContent).toBe('테스트 알림')
  // 리뷰 r2 Z — OS 기본음 + 토스트 대체음에는 음량이 걸린다(`desktop-notify.ts` L)
  const volume = host.querySelector('[data-settings-notify-row="volume"]')?.textContent ?? ''
  expect(volume).not.toContain('OS 기본·없음에는 걸리지 않습니다')
  expect(volume).toContain('대신 재생하는 소리에는 이 음량이 걸립니다')
})

it('N7② 설정 검색 「알림」 이 이 섹션을 찾는다', () => {
  expect(settingsNavGroups({ query: '알림' }).flatMap((group) => group.sections.map((section) => section.id))).toContain('notifications')
  expect(settingsNavGroups({ query: 'Dock 배지' }).flatMap((group) => group.sections.map((section) => section.id))).toEqual(['notifications'])
})

it('토글·알림음 고르기는 그 칸 하나를 쓴다', async () => {
  mount()
  await act(async () => button('[data-settings-notify-row="task-complete"] [role="switch"]').click())
  await act(async () => button('[data-segment-value="hero"]').click())
  expect(writes).toEqual([{ notifyTaskComplete: false }, { notifySound: 'hero' }])
})

it('「전체」 끄면 아래 토글은 비활성', async () => {
  mount()
  await act(async () => button('[data-settings-notify-row="enabled"] [role="switch"]').click())
  expect(button('[data-settings-notify-row="input-needed"] [role="switch"]').disabled).toBe(true)
})

it('N9① 테스트 알림 단추 → 「전체」 꺼져 있어도 요청 1, 지금 알림음', async () => {
  stored = { ...stored, notifyEnabled: false, notifySound: 'tink', notifySoundVolume: 30 }
  mount()
  act(() => button('[data-notify-test]').click())
  expect(requests.map((request) => [request.title, request.sound, request.volume])).toEqual([['corral 테스트 알림', 'tink', 30]])
})

it('N5③ 미리 듣기 — 내장일 때만 누를 수 있고 그 소리·음량으로', () => {
  mount()
  expect(button('[data-notify-preview]').disabled).toBe(true)
  act(() => root.unmount())
  stored = { ...stored, notifySound: 'glass', notifySoundVolume: 55 }
  resetSettingsStoreForTest(null)
  root = createRoot(host)
  mount()
  act(() => button('[data-notify-preview]').click())
  expect(previews).toEqual([{ sound: 'glass', volume: 55 }])
})

it('N9② macOS 안내 — 시스템 설정 열기 · 화면 공유 안내 · 권한 없음 단정 없음, 마지막 알림 실패면 그 사실', () => {
  mount()
  const text = (): string => host.querySelector('[data-settings-notify-row="macos"]')?.textContent ?? ''
  expect(text()).toContain(NOTIFY_MACOS_GUIDE.settings)
  expect(text()).toContain('디스플레이를 미러링하거나 공유할 때')
  // 리뷰 r1 G — 내장음은 방해 금지·화면 공유 알림 끔 중에도 앱이 재생한다
  expect(text()).toContain(NOTIFY_MACOS_GUIDE.builtinSound)
  expect(NOTIFY_MACOS_GUIDE.builtinSound).toMatch(/방해 금지/)
  expect(text()).not.toMatch(/권한이 없|권한 없음|거부되었/)
  expect(host.querySelector('[data-notify-last-failed]')).toBeNull()
  act(() => button('[data-notify-open-settings]').click())
  expect(opened).toBe(1)
  act(() => emit({ id: 'x', event: 'failed', error: 'UNErrorDomain 1' }))
  expect(host.querySelector('[data-notify-last-failed]')?.textContent).toContain(NOTIFY_MACOS_GUIDE.lastFailed)
  expect(host.querySelector('[data-notify-last-failed]')?.textContent).not.toContain(NOTIFY_MACOS_GUIDE.lastUnsupported)
  // 리뷰 r1 M — 미지원은 「OS 가 거절」 이 아니라 「이 환경에서 못 씀」
  act(() => emit({ id: 'z', event: 'unsupported' }))
  expect(host.querySelector('[data-notify-last-failed]')?.textContent).toContain(NOTIFY_MACOS_GUIDE.lastUnsupported)
  expect(host.querySelector('[data-notify-last-failed]')?.textContent).not.toContain(NOTIFY_MACOS_GUIDE.lastFailed)
  act(() => emit({ id: 'y', event: 'show' }))
  expect(host.querySelector('[data-notify-last-failed]')).toBeNull()
})
