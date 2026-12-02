// @vitest-environment happy-dom
// 설정 화면 알림 4칸 (LIFE-855 C9·C7) — RN 을 DOM 가짜로 바꾸고 실제 화면 코드를 그린다. 네이티브 실행이 아니다.
// 4칸 이름·기본값·설명 · 토글 → 알림 상태 · 권한 거절 안내 한 줄 · 맥 저장 실패 한 줄.
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Settings from '../app/settings'
import { DEFAULT_NOTIFY_PREFS, type NotifyPrefs, type NotifySnapshot } from '../src/core/notify'

type Ctx = { notify: NotifySnapshot; permission: 'granted' | 'denied' | 'unknown'; setPrefs: (patch: Partial<NotifyPrefs>) => void; calls: Partial<NotifyPrefs>[] }
const ctx = vi.hoisted((): Ctx => {
  const calls: Partial<NotifyPrefs>[] = []
  return { notify: { prefs: { awayOnly: true, inputOnly: false, sound: true, badge: true }, hostSync: 'pending' }, permission: 'unknown', setPrefs: (patch) => void calls.push(patch), calls }
})

vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn() }) }))
vi.mock('../src/runtime/connection', () => ({
  useConnection: () => ({ conn: { kind: 'connected', since: 0, lastAliveAt: 0 }, pair: { kind: 'idle' }, info: null, appVersion: 'test' }),
  connection: { reconnectNow: vi.fn(), unpair: vi.fn() },
}))
vi.mock('../src/runtime/notify', () => ({
  useNotify: () => ctx.notify,
  usePermission: () => ctx.permission,
  notifyStore: { setPrefs: ctx.setPrefs },
}))
vi.mock('react-native', () => ({
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({ children, onPress }: { children: ReactNode; onPress?: () => void }) => <button onClick={onPress}>{children}</button>,
  Modal: () => null,
  Platform: { select: (value: { android: string }) => value.android },
  ActivityIndicator: () => null,
  Switch: ({ accessibilityLabel, value, onValueChange }: { accessibilityLabel: string; value: boolean; onValueChange: (next: boolean) => void }) => (
    <input type="checkbox" aria-label={accessibilityLabel} checked={value} onChange={(event) => onValueChange(event.currentTarget.checked)} />
  ),
}))
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: { children: ReactNode }) => <div>{children}</div> }))

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)
  ctx.notify = { prefs: { ...DEFAULT_NOTIFY_PREFS }, hostSync: 'pending' }
  ctx.permission = 'unknown'
  ctx.calls.length = 0
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

const toggles = (): HTMLInputElement[] => Array.from(container.querySelectorAll('input[type="checkbox"]'))

describe('C9 알림 4칸', () => {
  it('이름·기본값·설명', async () => {
    await act(async () => root.render(<Settings />))
    expect(toggles().map((input) => [input.getAttribute('aria-label'), input.checked])).toEqual([
      ['자리 비움일 때만', true],
      ['입력 필요일 때만', false],
      ['소리', true],
      ['배지', true],
    ])
    expect(container.textContent).toContain('맥이 3분 유휴 또는 잠금')
    expect(container.textContent).not.toContain('알림 권한이 꺼져')
  })

  it('토글 → 그 칸만 바꾼다', async () => {
    await act(async () => root.render(<Settings />))
    await act(async () => toggles()[1]?.click())
    await act(async () => toggles()[2]?.click())
    expect(ctx.calls).toEqual([{ inputOnly: true }, { sound: false }])
  })

  it('C7 권한 거절 → 안내 한 줄 · 맥 저장 실패 → 한 줄', async () => {
    ctx.permission = 'denied'
    ctx.notify = { prefs: { ...DEFAULT_NOTIFY_PREFS }, hostSync: 'failed' }
    await act(async () => root.render(<Settings />))
    expect(container.textContent).toContain('알림 권한이 꺼져 있어 알림이 보이지 않습니다')
    expect(container.textContent).toContain('맥에 알림 설정을 저장하지 못했습니다')
  })
})
