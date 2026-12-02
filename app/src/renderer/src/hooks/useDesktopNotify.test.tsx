// @vitest-environment happy-dom
// 데스크톱 알림 훅 (LIFE-854) — 가짜 preload(통지기)와 가짜 sonner 로: 사건 → main 요청·판정 로그 · N4① 실패/미지원 → 같은 내용 토스트, 누르면 같은 이동 ·
// OS 알림 누름 → 받은 함 줄 누름과 같은 길(확인 + revealPane) · 새 상태 없이 상한 타이머로 완료가 나감(숨은 창 — 요청 없이) · N6① Dock 배지 · N9① 테스트 알림.
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recordAgentTransition } from '../../../shared/agent-state.js'
import type { DesktopNotifyEvent, DesktopNotifyRequest, NotifyDecisionLog } from '../../../shared/desktop-notify.js'
import type { PhoneNotifyDecision } from '../../../shared/phone-notify.js'
import { inboxState, NOW, pane, repo, worktree } from '../../../shared/inbox.fixture.js'
import { DEFAULT_SETTINGS, type Settings } from '../../../shared/terminal-settings.js'
import type { AgentStatus, BlockedReason, PaneRow } from '../../../shared/types.js'
import { LATE_MATERIAL_WAIT_MS } from '../notify-events.js'
import { resetSettingsStoreForTest } from '../settings-store.js'
import { sendTestNotification, useDesktopNotify } from './useDesktopNotify.js'

type ToastOptions = { id?: string; description?: string; action?: { label: string; onClick: () => void } }
type ToastLog = { calls: Array<{ title: string; options: ToastOptions }>; dismissed: string[] }
const toasts = vi.hoisted((): ToastLog => ({ calls: [], dismissed: [] }))
vi.mock('sonner', () => ({
  toast: Object.assign((title: string, options: ToastOptions) => toasts.calls.push({ title, options }), { dismiss: (id: string) => toasts.dismissed.push(id) }),
}))

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const A = '/fx/repo/.wt/a'
let requests: DesktopNotifyRequest[]
let logs: NotifyDecisionLog[]
let phones: PhoneNotifyDecision[]
let emit: (event: DesktopNotifyEvent) => void
let badges: Array<number | 'clear'>
let reveals: string[]
let acks: string[]
let stored: Settings
let settingsPush: (next: Settings) => void
const changeSettings = (patch: Partial<Settings>): void => act(() => settingsPush({ ...stored, ...patch }))

let row: PaneRow
function move(input: { status: AgentStatus; at: number; reason?: BlockedReason }): void {
  row = { ...row, agentStatus: input.status, agentState: recordAgentTransition({ previousStatus: row.agentStatus, previousState: row.agentState, nextStatus: input.status, blockedReason: input.reason ?? null, observedAt: input.at, observedVia: 'event' }) }
}
type State = ReturnType<typeof inboxState>
function appState(): State {
  return inboxState({ repos: [repo([worktree({ path: A, branch: 'a', panes: [row] })])] })
}

const probe: { setState: (state: State) => void; setCount: (count: number) => void } = { setState: () => undefined, setCount: () => undefined }
function Harness(): null {
  const [state, setState] = useState<State>(appState)
  const [count, setCount] = useState(0)
  probe.setState = setState
  probe.setCount = setCount
  useDesktopNotify({
    state,
    unread: { entries: new Map([['p', { worktreePath: A, at: Number.MAX_SAFE_INTEGER }]]), watching: null, acknowledgePane: (paneId) => acks.push(paneId) },
    inboxCount: count,
    revealPane: (paneId) => reveals.push(paneId),
    activateWorktree: () => undefined,
  })
  return null
}

let root: Root
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  vi.setSystemTime(NOW)
  requests = []
  logs = []
  phones = []
  badges = []
  reveals = []
  acks = []
  toasts.calls.length = 0
  toasts.dismissed.length = 0
  stored = { ...DEFAULT_SETTINGS }
  row = pane('p', 'claude', { agentSession: { kind: 'id', agent: 'claude', source: 'fixture', id: 's-p' }, digest: { firstPrompt: '가짜 발화', activity: { state: 'text', text: '가짜', at: null } }, agentState: { observedAt: NOW - 60_000, history: [] } })
  Reflect.set(window, 'corral', {
    getSettingsSync: () => stored,
    onSettings: (listener: (next: Settings) => void) => {
      settingsPush = listener
      return () => undefined
    },
    desktopNotify: (request: DesktopNotifyRequest) => requests.push(request),
    notifyLog: (entry: NotifyDecisionLog) => logs.push(entry),
    phoneNotify: (decision: PhoneNotifyDecision) => phones.push(decision),
    onDesktopNotifyEvent: (listener: (event: DesktopNotifyEvent) => void) => {
      emit = listener
      return () => undefined
    },
  })
  Reflect.set(navigator, 'setAppBadge', async (count: number) => void badges.push(count))
  Reflect.set(navigator, 'clearAppBadge', async () => void badges.push('clear'))
  resetSettingsStoreForTest(null)
  root = createRoot(document.createElement('div'))
  act(() => root.render(createElement(Harness)))
})
afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
})

const push = (): void => act(() => probe.setState(appState()))

describe('사건 → main 요청', () => {
  it('입력 필요 → 요청 1(문구·알림음) + 판정 로그 1(사용자 내용 없음)', () => {
    move({ status: 'blocked', at: NOW + 1000, reason: 'question' })
    push()
    expect(requests).toEqual([{ id: `input:p:${NOW + 1000}`, title: '입력 필요 — a', body: '제목 p · 질문에 대한 답을 기다립니다', sound: 'system', volume: 70 }])
    expect(logs).toEqual([{ id: `input:p:${NOW + 1000}`, kind: 'input', wait: 'question', paneId: 'p', at: NOW + 1000, decidedAt: NOW, decision: 'surface' }])
  })

  it('완료 — 새 상태 없이도 상한 타이머로 나간다(요청 없이 끝남 · 숨은 창에서 상태가 더 안 와도)', () => {
    move({ status: 'working', at: NOW + 1000 })
    push()
    move({ status: 'idle', at: NOW + 2000 })
    push()
    expect(requests).toEqual([])
    act(() => vi.advanceTimersByTime(LATE_MATERIAL_WAIT_MS - 1))
    expect(requests).toEqual([])
    act(() => vi.advanceTimersByTime(2))
    expect(requests.map((request) => request.title)).toEqual(['작업 완료 — a'])
  })

  it('「전체」 끔 → 요청 0, 판정 로그에 disabled', () => {
    changeSettings({ notifyEnabled: false })
    move({ status: 'blocked', at: NOW + 1000, reason: 'permission' })
    push()
    expect(requests).toEqual([])
    expect(logs.map((entry) => entry.decision)).toEqual(['disabled'])
  })
})

describe('LIFE-855 C1 — 같은 결정 루프에서 폰 통로로', () => {
  it('표면으로 낸 결정 → 폰 결정 1(같은 id·종류·대기, 누름 대상 = 받은 함 줄 key, 문구 재료)', () => {
    move({ status: 'blocked', at: NOW + 1000, reason: 'question' })
    push()
    expect(phones).toEqual([{ id: `input:p:${NOW + 1000}`, kind: 'input', wait: 'question', at: NOW + 1000, decision: 'surface', channel: 'p', worktree: 'a', title: '제목 p' }])
    expect(phones.map((decision) => decision.id)).toEqual(logs.map((entry) => entry.id))
  })

  it('억제한 결정도 사유와 함께 넘긴다 — 「전체」 끔이면 disabled(폰이 따를지는 main 이 고른다)', () => {
    changeSettings({ notifyEnabled: false })
    move({ status: 'blocked', at: NOW + 1000, reason: 'permission' })
    push()
    expect(requests).toEqual([])
    expect(phones.map((decision) => [decision.id, decision.decision])).toEqual(logs.map((entry) => [entry.id, entry.decision]))
    expect(phones.map((decision) => decision.decision)).toEqual(['disabled'])
  })

  it('kind_off — 「입력 필요」 끔이면 사유 kind_off 로 넘긴다', () => {
    changeSettings({ notifyInputNeeded: false })
    move({ status: 'blocked', at: NOW + 1000, reason: 'question' })
    push()
    expect(requests).toEqual([])
    expect(phones.map((decision) => [decision.kind, decision.decision])).toEqual([['input', 'kind_off']])
  })

  it('cooldown — 같은 worktree 5초 안 두 번째 사건은 사유 cooldown 으로 넘긴다', () => {
    move({ status: 'blocked', at: NOW + 1000, reason: 'question' })
    push()
    move({ status: 'working', at: NOW + 1500 })
    push()
    move({ status: 'blocked', at: NOW + 2000, reason: 'permission' })
    push()
    expect(phones.map((decision) => [decision.wait, decision.decision])).toEqual([['question', 'surface'], ['permission', 'cooldown']])
    expect(phones.map((decision) => decision.id)).toEqual(logs.map((entry) => entry.id))
  })

  it('완료 — 상한 타이머로 나간 결정도 같은 루프에서 폰으로', () => {
    move({ status: 'working', at: NOW + 1000 })
    push()
    move({ status: 'idle', at: NOW + 2000 })
    push()
    expect(phones).toEqual([])
    act(() => vi.advanceTimersByTime(LATE_MATERIAL_WAIT_MS + 1))
    expect(phones.map((decision) => [decision.kind, decision.decision])).toEqual([['completed', 'surface']])
    expect(phones.map((decision) => decision.id)).toEqual(logs.map((entry) => entry.id))
  })
})

describe('N4① 대체 토스트 · 누름', () => {
  it('OS 알림 failed → 같은 내용 토스트(사건 id), 「열기」 누르면 받은 함 줄 누름과 같은 이동', () => {
    move({ status: 'blocked', at: NOW + 1000, reason: 'question' })
    push()
    const id = requests[0]!.id
    act(() => emit({ id, event: 'failed', error: 'UNErrorDomain 1' }))
    expect(toasts.calls.map((call) => [call.title, call.options.description, call.options.id])).toEqual([['입력 필요 — a', '제목 p · 질문에 대한 답을 기다립니다', id]])
    act(() => toasts.calls[0]?.options.action?.onClick())
    expect(reveals).toEqual(['p'])
    expect(toasts.dismissed).toEqual([id])
  })

  it('미지원(unsupported) → 같은 토스트', () => {
    move({ status: 'blocked', at: NOW + 1000, reason: 'login' })
    push()
    act(() => emit({ id: requests[0]!.id, event: 'unsupported' }))
    expect(toasts.calls.map((call) => call.title)).toEqual(['입력 필요 — a'])
  })

  it('OS 알림 누름 → revealPane(끝남이면 확인도) — 토스트는 안 띄운다', () => {
    move({ status: 'working', at: NOW + 1000 })
    push()
    move({ status: 'idle', at: NOW + 2000 })
    push()
    act(() => vi.advanceTimersByTime(LATE_MATERIAL_WAIT_MS + 10))
    act(() => emit({ id: requests[0]!.id, event: 'click' }))
    expect(acks).toEqual(['p'])
    expect(reveals).toEqual(['p'])
    expect(toasts.calls).toEqual([])
  })

  it('show 는 토스트 없음', () => {
    move({ status: 'blocked', at: NOW + 1000, reason: 'question' })
    push()
    act(() => emit({ id: requests[0]!.id, event: 'show' }))
    expect(toasts.calls).toEqual([])
  })
})

describe('N6① Dock 배지 · N9① 테스트 알림', () => {
  it('받은 함 수가 바뀔 때마다 같은 수, 0 이면 숨김, 「배지」 끔이면 숨김', () => {
    act(() => probe.setCount(2))
    act(() => probe.setCount(1))
    act(() => probe.setCount(0))
    act(() => probe.setCount(3))
    changeSettings({ notifyDockBadge: false })
    expect(badges).toEqual(['clear', 2, 1, 'clear', 3, 'clear'])
  })

  it('리뷰 r2 V — 대체 토스트: test: id 만 테스트 문구, 보낸 기록이 없는 그 밖의 id 는 일반 문구·이동 없음', () => {
    sendTestNotification()
    act(() => emit({ id: `test:${NOW}`, event: 'failed', error: 'x' }))
    act(() => emit({ id: 'input:gone:1', event: 'unsupported' }))
    expect(toasts.calls.map((call) => [call.title, call.options.id, call.options.action])).toEqual([
      ['corral 테스트 알림', `test:${NOW}`, undefined],
      ['corral 알림', 'input:gone:1', undefined],
    ])
    expect(toasts.calls[1]?.options.description).toBe('corral 알림을 OS 가 표시하지 못했습니다.')
  })

  it('테스트 알림 — 「전체」 꺼도 늘 보낸다, 지금 알림음으로', () => {
    changeSettings({ notifyEnabled: false, notifySound: 'pop', notifySoundVolume: 25 })
    sendTestNotification()
    expect(requests).toEqual([{ id: `test:${NOW}`, title: 'corral 테스트 알림', body: '알림이 이렇게 보입니다.', sound: 'pop', volume: 25 }])
  })
})
