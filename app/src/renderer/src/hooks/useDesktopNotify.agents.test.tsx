// @vitest-environment happy-dom
// 폰 에이전트 알림 — 훅 배선 (CORR-75). 가짜 preload 가 부른 통로를 모두 기록한다(이름 그대로):
//   C8 에이전트 사건은 `phoneNotify` 한 통로로만 간다(새 IPC 0) · 결정에 `requires:'agents'`(main 검증은 `phone-notify-ipc.agents.test.ts`)
//   C2 데스크톱 요청(`desktopNotify`)·결정 로그(`notifyLog`)·레포 폰 결정·대체 토스트·Dock 배지가 에이전트를 뺀 같은 열과 같다(D6 A)
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesktopNotifyEvent, DesktopNotifyRequest } from '../../../shared/desktop-notify.js'
import type { PhoneNotifyDecision } from '../../../shared/phone-notify.js'
import { DEFAULT_SETTINGS, type Settings } from '../../../shared/terminal-settings.js'
import { BLOCKED_GRACE_MS } from '../../../shared/agent-chats.js'
import { makeAgentWorld, NOW, standardAgents, type AgentWorld } from '../notify-agents.fixture.js'
import { resetSettingsStoreForTest } from '../settings-store.js'
import { useDesktopNotify } from './useDesktopNotify.js'

const toasts = vi.hoisted(() => ({ calls: new Array<string>() }))
vi.mock('sonner', () => ({ toast: Object.assign((title: string) => toasts.calls.push(title), { dismiss: () => undefined }) }))

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

/** 부른 통로 — `agent` = 에이전트 폰 결정(`requires` 있음). */
type Call = { channel: string; value: unknown; agent: boolean }
let calls: Call[]
let requests: DesktopNotifyRequest[]
let phones: PhoneNotifyDecision[]
let badges: Array<number | 'clear'>
let emit: (event: DesktopNotifyEvent) => void

type State = ReturnType<AgentWorld['state']>
const probe: { setState: (state: State) => void; setCount: (count: number) => void } = { setState: () => undefined, setCount: () => undefined }
function Harness(props: { initial: State }): null {
  const [state, setState] = useState<State>(props.initial)
  const [count, setCount] = useState(0)
  probe.setState = setState
  probe.setCount = setCount
  useDesktopNotify({ state, unread: { entries: new Map(), watching: null, acknowledgePane: () => undefined }, inboxCount: count, revealPane: () => undefined, activateWorktree: () => undefined })
  return null
}

let root: Root | null = null
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  vi.setSystemTime(NOW)
  calls = []
  requests = []
  phones = []
  badges = []
  toasts.calls.length = 0
  const stored: Settings = { ...DEFAULT_SETTINGS }
  const record = (channel: string) => (value: unknown) => void calls.push({ channel, value, agent: false })
  // 렌더러가 부른 preload 통로를 이름으로 기록한다 — 모르는 이름을 부르면 기록에 남는다(새 IPC 통로 0 확인).
  const known: Record<string, unknown> = {
    getSettingsSync: () => stored,
    onSettings: () => () => undefined,
    desktopNotify: (request: DesktopNotifyRequest) => {
      requests.push(request)
      calls.push({ channel: 'desktopNotify', value: request, agent: false })
    },
    phoneNotify: (decision: PhoneNotifyDecision) => {
      phones.push(decision)
      calls.push({ channel: 'phoneNotify', value: decision, agent: decision.requires !== undefined })
    },
    onDesktopNotifyEvent: (listener: (event: DesktopNotifyEvent) => void) => {
      emit = listener
      return () => undefined
    },
  }
  Reflect.set(window, 'corral', new Proxy(known, { get: (target, key: string) => target[key] ?? record(key) }))
  Reflect.set(navigator, 'setAppBadge', async (count: number) => void badges.push(count))
  Reflect.set(navigator, 'clearAppBadge', async () => void badges.push('clear'))
  resetSettingsStoreForTest(null)
})
afterEach(() => {
  if (root !== null) act(() => root?.unmount())
  root = null
  vi.useRealTimers()
})

/** 같은 열 — 레포 r1·에이전트 a2 질문, 레포 r2·에이전트 b1 권한, 에이전트 완료. 매 묶음 뒤 받은 함 수 = 레포 대기 줄 수(App 이 넘기는 값). */
function run(withAgents: boolean) {
  const w = makeAgentWorld({ repoPanes: ['r1', 'r2'], agents: standardAgents(), withAgents })
  root = createRoot(document.createElement('div'))
  const initial = w.state()
  act(() => root?.render(createElement(Harness, { initial })))
  const push = (at: number) => {
    vi.setSystemTime(at)
    act(() => {
      probe.setState(w.state())
      probe.setCount(w.inbox().length)
    })
  }
  w.move({ paneId: 'r1', status: 'blocked', at: NOW + 1000, reason: 'question' })
  w.move({ paneId: 'a2', status: 'blocked', at: NOW + 1000, reason: 'question' })
  push(NOW + 1000)
  w.move({ paneId: 'b1', status: 'blocked', at: NOW + 8000, reason: 'permission' })
  w.move({ paneId: 'r2', status: 'blocked', at: NOW + 8000, reason: 'permission' })
  push(NOW + 8000)
  w.move({ paneId: 'a1', status: 'working', at: NOW + 9000 })
  push(NOW + 9000)
  w.move({ paneId: 'a1', status: 'done', at: NOW + 10_000 })
  push(NOW + 10_000)
  act(() => vi.advanceTimersByTime(5000))
  // OS 알림 실패 → 대체 토스트 — 낸 요청마다.
  for (const request of [...requests]) act(() => emit({ event: 'failed', id: request.id, error: 'x' }))
  act(() => root?.unmount())
  root = null
  return { calls: [...calls], phones: [...phones], badges: [...badges], toasts: [...toasts.calls] }
}

describe('C8 에이전트 사건은 phoneNotify 한 통로로만', () => {
  it('통로 이름 집합이 에이전트를 뺀 열과 같다 · 에이전트 결정만 requires:agents · 칸 모양은 레포 결정과 같은 열쇠 + requires', () => {
    const got = run(true)
    const channels = [...new Set(got.calls.map((call) => call.channel))].sort()
    calls = []
    requests = []
    phones = []
    badges = []
    toasts.calls.length = 0
    const base = run(false)
    expect(channels).toEqual([...new Set(base.calls.map((call) => call.channel))].sort())
    expect(channels).toEqual(['desktopNotify', 'notifyLog', 'phoneNotify'])
    const agent = got.phones.filter((decision) => decision.requires !== undefined)
    expect(agent.map((decision) => [decision.channel, decision.worktree, decision.wait, decision.requires])).toEqual([
      ['a2', '비서', 'question', 'agents'],
      ['b1', '개인', 'permission', 'agents'],
    ])
    const keys = (decision: PhoneNotifyDecision) => Object.keys(decision).filter((key) => key !== 'requires').sort()
    for (const decision of got.phones) expect(keys(decision)).toEqual(['at', 'channel', 'decision', 'id', 'kind', 'title', 'wait', 'worktree'])
  })
})

describe('C2 훅 표면 — 에이전트를 뺀 같은 열과 같다 (D6 A)', () => {
  it('데스크톱 요청·결정 로그·레포 폰 결정·대체 토스트·Dock 배지 deep-equal', () => {
    const got = run(true)
    calls = []
    requests = []
    phones = []
    badges = []
    toasts.calls.length = 0
    const base = run(false)
    const strip = (list: Call[]) => list.filter((call) => !call.agent)
    expect(strip(got.calls)).toEqual(base.calls)
    expect(got.badges).toEqual(base.badges)
    expect(got.toasts).toEqual(base.toasts)
    // 대조 — 레포 쪽 표면이 실제로 났다.
    expect(base.calls.filter((call) => call.channel === 'desktopNotify').length).toBeGreaterThan(0)
    expect(base.toasts.length).toBeGreaterThan(0)
    expect(base.badges).toContain(2)
  })
})

describe('A14 요청 없이 시간만 흐름 — 훅이 막힘 유예 끝에 다시 판정', () => {
  it('에이전트 막힘(사유 모름) → 새 상태 없이 유예 끝 타이머에서 폰 결정 other 1건 · 데스크톱 요청 0', () => {
    const w = makeAgentWorld({ repoPanes: ['r1'], agents: standardAgents() })
    root = createRoot(document.createElement('div'))
    const initial = w.state()
    act(() => root?.render(createElement(Harness, { initial })))
    vi.setSystemTime(NOW + 1000)
    w.move({ paneId: 'a2', status: 'blocked', at: NOW + 1000, reason: 'unknown' })
    act(() => probe.setState(w.state()))
    expect(phones).toEqual([])
    act(() => vi.advanceTimersByTime(BLOCKED_GRACE_MS - 1))
    expect(phones).toEqual([])
    act(() => vi.advanceTimersByTime(1))
    expect(phones.map((decision) => [decision.channel, decision.wait, decision.at, decision.requires])).toEqual([['a2', 'other', NOW + 1000, 'agents']])
    expect(requests).toEqual([])
    act(() => vi.advanceTimersByTime(10_000))
    expect(phones).toHaveLength(1)
  })
})
