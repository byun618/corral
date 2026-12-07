// @vitest-environment happy-dom
// 폰 알림 런타임 배선 (LIFE-855 리뷰 r1 지적 3·4) — expo-notifications·RN 을 가짜로 바꾸고 실제 `runtime/notify.ts` 를 돌린다. 네이티브 실행이 아니다.
// 채널 만들기 실패 뒤 다음 호출이 다시 만든다 · 앱이 앞으로 오면 권한 상태를 다시 읽어 안내 줄을 고친다(다시 묻지 않는다).
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// vi.mock 은 vitest 가 import 보다 위로 끌어올린다 — 아래 가짜가 이 모듈 적재 전에 선다.
import { ensureChannels, ensurePermission, notifyStore, useNotifySetup, usePermission } from '../src/runtime/notify'

type Fake = {
  channelCalls: number
  failChannels: number
  status: { granted: boolean; canAskAgain: boolean }
  requests: number
  appState: ((state: string) => void)[]
}
const fake = vi.hoisted((): Fake => ({ channelCalls: 0, failChannels: 0, status: { granted: false, canAskAgain: true }, requests: 0, appState: [] }))

vi.mock('expo-notifications', () => ({
  setNotificationHandler: () => {},
  AndroidImportance: { HIGH: 4 },
  setNotificationChannelAsync: async () => {
    fake.channelCalls += 1
    if (fake.failChannels > 0) {
      fake.failChannels -= 1
      throw new Error('channel')
    }
    return null
  },
  getPermissionsAsync: async () => fake.status,
  requestPermissionsAsync: async () => {
    fake.requests += 1
    return fake.status
  },
  scheduleNotificationAsync: async () => 'id',
  getLastNotificationResponse: () => null,
  addNotificationResponseReceivedListener: () => ({ remove: () => {} }),
}))
vi.mock('expo-router', () => ({ useRouter: () => ({ push: () => {} }) }))
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  AppState: {
    addEventListener: (_type: string, listener: (state: string) => void) => {
      fake.appState.push(listener)
      return { remove: () => fake.appState.splice(fake.appState.indexOf(listener), 1) }
    },
  },
}))
vi.mock('../src/runtime/connection', () => ({
  connection: {
    onSession: () => () => {},
    liveAttempt: () => null,
    send: () => false,
    serverSupports: () => true,
    subscribe: () => () => {},
    getSnapshot: () => ({ conn: { kind: 'reconnecting', since: 0, lastConnectedAt: null, attempt: 1, reason: 'launch', offline: false }, info: null }),
  },
  connectionLog: { add: () => {} },
  useConnection: () => ({ conn: { kind: 'reconnecting', since: 0, lastConnectedAt: null, attempt: 1, reason: 'launch', offline: false } }),
}))
vi.mock('../src/runtime/phone-store', () => {
  let data: unknown = null
  return { notifyFile: { load: () => data, save: (next: unknown) => void (data = next) } }
})


let container: HTMLDivElement
let root: Root
const seen: { permission: string } = { permission: '' }
function Probe() {
  useNotifySetup()
  seen.permission = usePermission()
  return null
}

beforeEach(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
})

describe('지적 3 — 채널 만들기 실패 뒤 다시 시도', () => {
  it('첫 호출 실패 → 다음 호출이 다시 만든다 → 성공 뒤엔 다시 만들지 않는다', async () => {
    fake.channelCalls = 0
    fake.failChannels = 1
    await expect(ensureChannels()).rejects.toThrow('channel')
    const afterFail = fake.channelCalls
    await ensureChannels()
    expect(fake.channelCalls).toBe(afterFail + 4)
    await ensureChannels()
    expect(fake.channelCalls).toBe(afterFail + 4)
  })
})

describe('지적 4 — 앱이 앞으로 오면 권한 상태를 다시 읽는다(묻지 않는다)', () => {
  it('거절 → 안내 → 시스템 설정에서 켜고 돌아옴 → 안내 사라짐, 요청은 처음 한 번뿐', async () => {
    fake.status = { granted: false, canAskAgain: true }
    fake.requests = 0
    await act(async () => root.render(<Probe />))
    await act(async () => ensurePermission())
    expect(fake.requests).toBe(1)
    expect(notifyStore.permissionAsked()).toBe(true)
    expect(seen.permission).toBe('denied')
    // 시스템 설정에서 켜고 돌아온다.
    fake.status = { granted: true, canAskAgain: true }
    await act(async () => {
      for (const listener of [...fake.appState]) listener('active')
      await Promise.resolve()
    })
    await act(async () => { await Promise.resolve() })
    expect(seen.permission).toBe('granted')
    // 다시 끄고 돌아와도 묻지 않는다 — 안내만.
    fake.status = { granted: false, canAskAgain: true }
    await act(async () => {
      for (const listener of [...fake.appState]) listener('active')
      await Promise.resolve()
    })
    await act(async () => { await Promise.resolve() })
    expect(seen.permission).toBe('denied')
    expect(fake.requests).toBe(1)
  })

  it('백그라운드 전환은 다시 읽지 않는다', async () => {
    await act(async () => root.render(<Probe />))
    const before = seen.permission
    fake.status = { granted: !fake.status.granted, canAskAgain: true }
    await act(async () => {
      for (const listener of [...fake.appState]) listener('background')
      await Promise.resolve()
    })
    expect(seen.permission).toBe(before)
  })
})
