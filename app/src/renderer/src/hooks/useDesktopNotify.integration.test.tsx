// @vitest-environment happy-dom
// 데스크톱 알림 통합 (LIFE-854 리뷰 r1 A) — 진짜 `useUnread` + `useInbox` + `useDesktopNotify` 를 App 과 같은 순서로 한 하니스에 얹는다.
// 훅이 판정에 넘기는 칸(워커 포함 분류·진짜 장부·보고 있는 pane)이 실제 배선을 지나는지 — 「한 렌더 늦음」·보고 있음·워커·받은 함 수.
// 리뷰어 claude-r1 의 스크래치 시험(`raw/review/claude-r1/integration.scratch.test.tsx`)을 정식으로 옮기고 입력 필요 + 보고 중 장면을 더했다.
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recordAgentTransition } from '../../../shared/agent-state.js'
import type { DesktopNotifyRequest, NotifyDecisionLog } from '../../../shared/desktop-notify.js'
import type { PhoneNotifyDecision } from '../../../shared/phone-notify.js'
import { inboxState, NOW, pane, repo, worktree, workerLineage } from '../../../shared/inbox.fixture.js'
import { DEFAULT_SETTINGS, type Settings } from '../../../shared/terminal-settings.js'
import type { AgentStatus, BlockedReason, PaneRow } from '../../../shared/types.js'
import { LATE_MATERIAL_WAIT_MS } from '../notify-events.js'
import { resetSettingsStoreForTest } from '../settings-store.js'
import { useDesktopNotify } from './useDesktopNotify.js'
import { useInbox } from './useInbox.js'
import { useUnread } from './useUnread.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)
vi.mock('sonner', () => ({ toast: Object.assign(() => 0, { dismiss: () => 0 }) }))

const A = '/fx/repo/.wt/a'
type State = ReturnType<typeof inboxState>

let requests: DesktopNotifyRequest[]
let logs: NotifyDecisionLog[]
let phones: PhoneNotifyDecision[] = []
let focused = true
let rowP: PaneRow
let rowQ: PaneRow
let workers: string[] = []

function move(input: { row: PaneRow; status: AgentStatus; at: number; reason?: BlockedReason }): PaneRow {
  const { row } = input
  return { ...row, agentStatus: input.status, agentState: recordAgentTransition({ previousStatus: row.agentStatus, previousState: row.agentState, nextStatus: input.status, blockedReason: input.reason ?? null, observedAt: input.at, observedVia: 'event' }) }
}
const snapshot = (): State => inboxState({ repos: [repo([worktree({ path: A, branch: 'a', panes: [rowP, rowQ] })])], lineage: workerLineage(workers) })

const probe: { setState: (state: State) => void; setViewed: (paneId: string | null) => void; count: number } = { setState: () => undefined, setViewed: () => undefined, count: 0 }
function Harness(): null {
  const [state, setState] = useState<State>(snapshot)
  const [viewed, setViewed] = useState<string | null>('p')
  probe.setState = setState
  probe.setViewed = setViewed
  const unread = useUnread({ state, viewedPaneId: viewed, activeWorktree: A })
  const inbox = useInbox({ state, unread, revealPane: () => undefined, activateWorktree: () => undefined })
  probe.count = inbox.count
  useDesktopNotify({ state, unread, inboxCount: inbox.count, revealPane: () => undefined, activateWorktree: () => undefined })
  return null
}

let root: Root
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  vi.setSystemTime(NOW)
  requests = []
  logs = []
  phones = []
  workers = []
  focused = true
  const make = (id: string): PaneRow =>
    pane(id, 'claude', { agentSession: { kind: 'id', agent: 'claude', source: 'fixture', id: `s-${id}` }, digest: { firstPrompt: '가짜', activity: { state: 'text', text: '가짜', at: null } }, agentState: { observedAt: NOW - 60_000, history: [] } })
  rowP = make('p')
  rowQ = make('q')
  const stored: Settings = { ...DEFAULT_SETTINGS }
  Reflect.set(window, 'corral', {
    getSettingsSync: () => stored,
    onSettings: () => () => undefined,
    desktopNotify: (request: DesktopNotifyRequest) => requests.push(request),
    notifyLog: (entry: NotifyDecisionLog) => logs.push(entry),
    phoneNotify: (decision: PhoneNotifyDecision) => phones.push(decision),
    onDesktopNotifyEvent: () => () => undefined,
    getUiPrefs: async () => ({ unreadWorktrees: [] }),
    setUiPrefs: () => undefined,
  })
  Reflect.set(navigator, 'setAppBadge', async () => undefined)
  Reflect.set(navigator, 'clearAppBadge', async () => undefined)
  resetSettingsStoreForTest(null)
  document.hasFocus = () => focused
  root = createRoot(document.createElement('div'))
  await act(async () => root.render(createElement(Harness)))
})
afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
})

const push = (): void => act(() => probe.setState(snapshot()))
const windowFocus = (value: boolean): void => {
  focused = value
  act(() => {
    window.dispatchEvent(new Event(value ? 'focus' : 'blur'))
  })
}
const wait = (): void => {
  act(() => {
    vi.advanceTimersByTime(LATE_MATERIAL_WAIT_MS + 50)
  })
}

describe('통합 — 진짜 useUnread + useInbox + useDesktopNotify', () => {
  it('창이 포커스가 아님: q 완료 → 알림 1 + 받은 함 1', () => {
    windowFocus(false)
    rowQ = move({ row: rowQ, status: 'working', at: NOW + 1000 })
    push()
    rowQ = move({ row: rowQ, status: 'idle', at: NOW + 2000 })
    push()
    wait()
    expect(requests.map((request) => request.title)).toEqual(['작업 완료 — a'])
    expect(probe.count).toBe(1)
  })

  it('p 를 보는 중 q(다른 pane) 완료 → 알림 1', () => {
    windowFocus(true)
    rowQ = move({ row: rowQ, status: 'working', at: NOW + 1000 })
    push()
    rowQ = move({ row: rowQ, status: 'idle', at: NOW + 2000 })
    push()
    wait()
    expect(requests.map((request) => request.title)).toEqual(['작업 완료 — a'])
  })

  it('p 를 보는 중 p 완료 → 알림 0, 받은 함 0', () => {
    windowFocus(true)
    rowP = move({ row: rowP, status: 'working', at: NOW + 1000 })
    push()
    rowP = move({ row: rowP, status: 'idle', at: NOW + 2000 })
    push()
    wait()
    expect(requests).toEqual([])
    expect(probe.count).toBe(0)
  })

  it('창 밖에서 p 완료 → 상한 전에 다시 포커스 → 억제(watching)', () => {
    windowFocus(false)
    rowP = move({ row: rowP, status: 'working', at: NOW + 1000 })
    push()
    rowP = move({ row: rowP, status: 'idle', at: NOW + 2000 })
    push()
    act(() => vi.advanceTimersByTime(1000))
    windowFocus(true)
    act(() => vi.advanceTimersByTime(LATE_MATERIAL_WAIT_MS))
    expect(requests).toEqual([])
    expect(logs.map((entry) => entry.decision)).toEqual(['watching'])
  })

  it('창 밖 완료 뒤 상태 묶음이 더 와도 알림은 정확히 1', () => {
    windowFocus(false)
    rowP = move({ row: rowP, status: 'working', at: NOW + 1000 })
    push()
    rowP = move({ row: rowP, status: 'idle', at: NOW + 2000 })
    push()
    wait()
    push()
    push()
    expect(requests).toHaveLength(1)
  })

  it('p 를 보는 중 p 완료, 상한 전에 q 로 옮김 → 진짜 장부에 그 완료가 없어 억제(ledger)', () => {
    windowFocus(true)
    rowP = move({ row: rowP, status: 'working', at: NOW + 1000 })
    push()
    rowP = move({ row: rowP, status: 'idle', at: NOW + 2000 })
    push()
    act(() => probe.setViewed('q'))
    wait()
    expect(requests).toEqual([])
    expect(logs.map((entry) => entry.decision)).toEqual(['watching'])
  })

  it('p 를 보는 중 p 가 입력 필요 → 억제(watching) · q 가 입력 필요 → 알림 1', () => {
    windowFocus(true)
    rowP = move({ row: rowP, status: 'blocked', at: NOW + 1000, reason: 'question' })
    push()
    expect(requests).toEqual([])
    expect(logs.map((entry) => [entry.paneId, entry.decision])).toEqual([['p', 'watching']])
    act(() => vi.advanceTimersByTime(10_000))
    rowQ = move({ row: rowQ, status: 'blocked', at: NOW + 11_000, reason: 'permission' })
    push()
    expect(requests.map((request) => request.title)).toEqual(['입력 필요 — a'])
  })

  it('워커 p 의 입력 필요 → 알림 1 (S8 실제 배선)', () => {
    windowFocus(false)
    workers = ['p']
    push()
    rowP = move({ row: rowP, status: 'working', at: NOW + 1000 })
    push()
    rowP = move({ row: rowP, status: 'blocked', at: NOW + 2000, reason: 'permission' })
    push()
    expect(requests.map((request) => request.title)).toEqual(['입력 필요 — a'])
  })

  it('워커 p 의 완료 → 알림 0, 사유 worker (S7 실제 배선)', () => {
    windowFocus(false)
    workers = ['p']
    push()
    rowP = move({ row: rowP, status: 'working', at: NOW + 1000 })
    push()
    rowP = move({ row: rowP, status: 'idle', at: NOW + 2000 })
    push()
    wait()
    expect(requests).toEqual([])
    expect(logs.map((entry) => entry.decision)).toEqual(['worker'])
  })
})

describe('LIFE-855 C1·C2 — 실제 배선에서 폰 결정(사유 그대로)', () => {
  const phoneOf = (): [string, string][] => phones.map((decision) => [decision.kind, decision.decision])

  it('보고 있는 p 의 완료 → 데스크톱 억제(watching), 폰 결정도 watching 으로 같은 id', () => {
    windowFocus(true)
    rowP = move({ row: rowP, status: 'working', at: NOW + 1000 })
    push()
    rowP = move({ row: rowP, status: 'idle', at: NOW + 2000 })
    push()
    wait()
    expect(phoneOf()).toEqual([['completed', 'watching']])
    expect(phones.map((decision) => decision.id)).toEqual(logs.map((entry) => entry.id))
  })

  it('워커 p 완료 → worker · 워커 p 입력 필요 → surface', () => {
    windowFocus(false)
    workers = ['p']
    push()
    rowP = move({ row: rowP, status: 'working', at: NOW + 1000 })
    push()
    rowP = move({ row: rowP, status: 'idle', at: NOW + 2000 })
    push()
    wait()
    act(() => vi.advanceTimersByTime(10_000))
    rowP = move({ row: rowP, status: 'blocked', at: NOW + 20_000, reason: 'question' })
    push()
    expect(phoneOf()).toEqual([['completed', 'worker'], ['input', 'surface']])
  })
})
