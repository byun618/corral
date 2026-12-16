// @vitest-environment happy-dom
// CORR-32 C3~C11 — 바깥 변경 실시간 반영. 길은 앱과 같다: 화면 → WorkService → 로컬 출처 → 실서버 런타임(시드한 SQLite, 임시 userData).
// 바깥 쓰기는 런타임 소켓으로 보낸다(CLI·MCP 와 같은 길 — `work local` 을 소켓 클라이언트로). 런타임의 변경 신호(`onLocalWorkChange`)는 main 처럼
// 가짜 `window.corral.onWorkChange` 구독자에게 그대로 전한다(push 손잡이). 단언은 `window.corral.workRequest` 호출 기록과 DOM 으로, 막힌 경우·열린 경우를 같이 둔다.
// 렌더러와 main·런타임을 함께 import 하므로 mixed 검사(tsconfig.mixed.json)에 둔다 — 선례 TaskDetail.local-kinds.test.tsx.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Toaster } from 'sonner'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkCall, WorkRequest, WorkResponse } from '../../../shared/work.js'
import { LOCAL_WORK_COMMAND, type LocalWorkChange } from '../../../shared/local-work.js'
import { startRuntime } from '../../../runtime/server.js'
import { localCall, request as rpcRequest, socketPath } from '../../../runtime/transport.js'
import { LOCAL_DB_FILE, openLocalDb } from '../../../runtime/local-work/db.js'
import { LocalWorkStore } from '../../../runtime/local-work/store.js'
import { localSourceEntry } from '../../../main/work/local-source.js'
import { mockSourceEntry, seedMockState } from '../../../main/work/mock-source.js'
import type { WorkSourceEntry } from '../../../main/work/source.js'
import { relayWorkChange } from '../../../main/work/live.js'
import { workHarness } from '../../../main/work/test-kit.js'
import { NOTICE_WINDOW_MS } from '../hooks/useWorkLive.js'
import { TasksPageInPanel } from './TasksPage.harness.js'
import { newerShown } from '../hooks/useTasksPage.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

let host: HTMLDivElement
let root: Root
let mounted = false
const cleanups: (() => void | Promise<void>)[] = []

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  mounted = true
})
afterEach(async () => {
  if (mounted) act(() => root.unmount())
  host.remove()
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

const settle = async (rounds = 12): Promise<void> => {
  for (let index = 0; index < rounds; index += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
const wait = async (ms: number): Promise<void> => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) }) }

/** 스페이스 DEMO(1 에픽 「Alpha」 ─ 2 체크포인트 「Beta」, 3·4·5 작업) + OTHER(1 작업). */
function seed(file: string): { demo: string; other: string } {
  const opened = openLocalDb({ file })
  try {
    const store = new LocalWorkStore({ db: opened.db, deviceId: opened.deviceId })
    const space = (prefix: string): string => {
      const made = store.insertSpace({ prefix, name: `${prefix} space` })
      if (!made.ok) throw new Error(made.error.message)
      return made.space.key
    }
    const demo = space('DEMO')
    const other = space('OTHER')
    const ids: string[] = []
    const create = ({ spaceKey, kindKey, title, parent }: { spaceKey: string; kindKey: string; title: string; parent?: number }): void => {
      const outcome = store.answer({ call: { op: 'createItem', spaceKey, parentId: parent === undefined ? null : ids[parent - 1] ?? null, kindKey, title }, writeId: null })
      if (!outcome.ok || outcome.result.op !== 'createItem') throw new Error(outcome.ok ? 'shape' : outcome.error.message)
      ids.push(outcome.result.item.id)
    }
    create({ spaceKey: demo, kindKey: 'epic', title: 'Alpha' })
    create({ spaceKey: demo, kindKey: 'checkpoint', title: 'Beta', parent: 1 })
    create({ spaceKey: demo, kindKey: 'task', title: 'Gamma' })
    create({ spaceKey: demo, kindKey: 'task', title: 'Delta' })
    create({ spaceKey: demo, kindKey: 'task', title: 'Eps' })
    create({ spaceKey: other, kindKey: 'task', title: 'Other one' })
    return { demo, other }
  } finally {
    opened.db.close()
  }
}

type Hold = { match: (call: WorkCall, connectionId: string) => boolean; release: () => void; pending: Promise<void>; answered: boolean; refuse: boolean }

async function rig({ open = true, mock = false, all = false }: { open?: boolean; mock?: boolean; all?: boolean } = {}) {
  const mockState = seedMockState()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c32r-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const { demo, other } = seed(path.join(dir, LOCAL_DB_FILE))
  const env = { socket: process.env.CORRAL_RUNTIME_SOCKET, session: process.env.CORRAL_SESSION, backend: process.env.CORRAL_BACKEND_SOCKET, registry: process.env.CORRAL_REGISTRY }
  delete process.env.CORRAL_RUNTIME_SOCKET
  delete process.env.CORRAL_SESSION
  delete process.env.CORRAL_BACKEND_SOCKET
  process.env.CORRAL_REGISTRY = path.join(dir, 'repos.json')
  cleanups.push(() => {
    for (const [name, value] of [['CORRAL_RUNTIME_SOCKET', env.socket], ['CORRAL_SESSION', env.session], ['CORRAL_BACKEND_SOCKET', env.backend], ['CORRAL_REGISTRY', env.registry]] as const) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  })
  /** push 손잡이 — main 의 `pushWorkChange` 자리. 받은 신호를 모두 적는다(양성 대조: 자기 쓰기 신호도 렌더러에 닿았다). */
  const listeners = new Set<(change: LocalWorkChange) => void>()
  const pushed: LocalWorkChange[] = []
  const settingsListeners = new Set<(state: unknown) => void>()
  const pushSettings = (): void => {
    const state = harness.service.settings()
    for (const listener of [...settingsListeners]) listener(state)
  }
  /** main 의 `relayWorkChange` 그대로 — 바깥 스페이스 연산이면 스페이스 목록을 다시 받고, 끝나면 설정을 push 한다(main 의 onChange 자리). */
  const refreshes: Promise<void>[] = []
  const runtime = await startRuntime({ userData: dir, onLocalWorkChange: (change) => {
    pushed.push(change)
    const refreshing = relayWorkChange({ window: null, change, refreshSpaces: (sourceId) => harness.service.refreshSpaces(sourceId) })
    for (const listener of [...listeners]) listener(change)
    if (refreshing !== null) refreshes.push(refreshing.then(pushSettings))
  } })
  cleanups.push(() => runtime.close())
  /** 모의 출처가 받은 연산(서비스 → 출처, 렌더러를 거치지 않는 `refreshSpaces` 포함). */
  const mockCalls: WorkCall['op'][] = []
  const mockEntry = mockSourceEntry({ state: mockState })
  const countedMock: WorkSourceEntry = { ...mockEntry, create: (credentials) => {
    const client = mockEntry.create(credentials)
    return { capabilities: () => client.capabilities(), close: () => client.close(), call: (call, meta) => { mockCalls.push(call.op); return client.call(call, meta) } }
  } }
  const harness = workHarness({ entries: [localSourceEntry({ invoke: () => runtime.invoke }), ...(mock ? [countedMock] : [])] })
  const connectionId = harness.store.data.connections.find((row) => row.sourceId === 'local')?.id
  if (connectionId === undefined) throw new Error('기본 로컬 연결이 없다')
  if (mock) {
    const added = await harness.service.addConnection({ sourceId: 'mock-jira', token: 'mock_live_transition-any', replaceId: null })
    if (!added.ok) throw new Error('모의 연결 실패')
  }
  const calls: { connectionId: string; call: WorkCall }[] = []
  const holds: Hold[] = []
  let inflightLists = 0
  let maxInflightLists = 0
  Reflect.set(window, 'corral', {
    getUiPrefs: async () => ({ tasksPage: { space: all ? { kind: 'all' } : { kind: 'space', connectionId, spaceKey: demo }, view: 'board' } }),
    setUiPrefs: () => {},
    getWorkSettings: async () => harness.service.settings(),
    // 설정 push — main 처럼 요청 뒤 서비스 상태(연결 능력·스페이스)를 다시 보낸다.
    onWorkSettings: (listener: (state: unknown) => void) => { settingsListeners.add(listener); return () => { settingsListeners.delete(listener) } },
    onWorkChange: (listener: (change: LocalWorkChange) => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    workRequest: async (request: WorkRequest): Promise<WorkResponse> => {
      calls.push({ connectionId: request.connectionId, call: request.call })
      const lists = request.call.op === 'listItems'
      if (lists) { inflightLists += 1; maxInflightLists = Math.max(maxInflightLists, inflightLists) }
      try {
        const hold = holds.find((entry) => entry.match(request.call, request.connectionId))
        // `refuse` — 출처에 보내지 않고 거절로 답한다(한 번). 붙든 것은 놓을 때까지 기다린다.
        if (hold !== undefined && hold.refuse) {
          holds.splice(holds.indexOf(hold), 1)
          const refused: WorkResponse = { requestId: request.requestId, connectionId: request.connectionId, ok: false, error: { kind: 'rejected', message: 'fixture refused', status: 400 } }
          return refused
        }
        // `answered` — 출처에는 바로 적용하고 답만 붙든다(내 쓰기가 서버에 닿았지만 답이 아직 안 온 동안). 아니면 보내기 전에 붙든다.
        if (hold !== undefined && !hold.answered) await hold.pending
        const response = await harness.service.request(request)
        if (hold !== undefined && hold.answered) await hold.pending
        return response
      } finally {
        if (lists) inflightLists -= 1
        pushSettings()
      }
    },
    workActivity: async (query: unknown) => harness.service.activity(query),
  })
  const render = (pageOpen: boolean): void => {
    act(() => root.render(createElement('div', null, createElement(TasksPageInPanel, { open: pageOpen, repos: [], activeRepoRoot: null, shortcut: '⌘I', yieldKeys: false, onClose: () => {}, onOpenSettings: () => {}, onOpenWorktree: () => {} }), createElement(Toaster))))
  }
  render(open)
  await settle(24)
  /** 바깥 쓰기 — 런타임 소켓으로(같은 프로세스 invoke 가 아니다). 저장소 결과를 돌려준다. */
  const outside = async (call: WorkCall): Promise<void> => {
    const response = await localCall(socketPath(dir), rpcRequest({ command: LOCAL_WORK_COMMAND, flags: {}, args: [], cwd: os.tmpdir(), stdin: JSON.stringify({ call, writeId: null }) }))
    const reply = response.result
    const ok = response.ok && typeof reply === 'object' && reply !== null && 'outcome' in reply && typeof reply.outcome === 'object' && reply.outcome !== null && 'ok' in reply.outcome && reply.outcome.ok === true
    if (!ok) throw new Error(`바깥 쓰기 실패: ${JSON.stringify(response)}`)
  }
  const find = async (key: string): Promise<{ id: string; version: string }> => {
    const response = await runtime.invoke({ command: 'work get', flags: {}, args: [key], cwd: os.tmpdir() })
    const result = response.result
    if (!response.ok || typeof result !== 'object' || result === null || !('item' in result) || typeof result.item !== 'object' || result.item === null || !('id' in result.item) || typeof result.item.id !== 'string' || !('version' in result.item) || typeof result.item.version !== 'string') throw new Error(`no ${key}`)
    return { id: result.item.id, version: result.item.version }
  }
  /** 맞는 요청을 붙든다 — 보낸 때 `calls` 에 적히고, 놓으면 원래대로 간다(`release`), `now` 는 놓기만 하고 기다리지 않는다. `refuse` 는 한 번 거절. */
  const hold = (match: (call: WorkCall, connectionId: string) => boolean, { answered = false, refuse = false }: { answered?: boolean; refuse?: boolean } = {}): { release: () => Promise<void>; now: () => void } => {
    let release: () => void = () => {}
    const pending = new Promise<void>((resolve) => { release = resolve })
    const entry: Hold = { match, release, pending, answered, refuse }
    holds.push(entry)
    const now = (): void => { if (holds.includes(entry)) holds.splice(holds.indexOf(entry), 1); release() }
    return { now, release: async () => { now(); await settle(24) } }
  }
  /** 바깥 스페이스 연산 뒤 스페이스 목록 다시 받기·설정 push 가 끝날 때까지. */
  const refreshed = async (): Promise<void> => { await act(async () => { await Promise.all(refreshes) }); await settle() }
  return {
    dir, demo, other, connectionId, harness, runtime, calls, pushed, listeners, outside, find, hold, render, refreshed, mockState, mockCalls,
    count: (op: WorkCall['op'], spaceKey?: string) => calls.filter((entry) => entry.call.op === op && (spaceKey === undefined || ('spaceKey' in entry.call && entry.call.spaceKey === spaceKey))).length,
    reads: (itemId: string) => calls.filter((entry) => entry.call.op === 'getItem' && entry.call.itemId === itemId).length,
    maxInflightLists: () => maxInflightLists,
  }
}

function q(selector: string): HTMLElement | null {
  const found = document.querySelector(selector)
  return found instanceof HTMLElement ? found : null
}
function el(selector: string): HTMLElement {
  const found = q(selector)
  if (found === null) throw new Error(`없음: ${selector}`)
  return found
}
function click(selector: string): void {
  const target = el(selector)
  act(() => { target.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}
function inputOf(selector: string): HTMLInputElement {
  const target = el(selector)
  if (!(target instanceof HTMLInputElement)) throw new Error(selector)
  return target
}
function areaOf(selector: string): HTMLTextAreaElement {
  const target = el(selector)
  if (!(target instanceof HTMLTextAreaElement)) throw new Error(selector)
  return target
}
function type(target: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  act(() => {
    target.dispatchEvent(new FocusEvent('focus', { bubbles: false }))
    target.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    const proto = target instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(target, value)
    target.dispatchEvent(new Event('input', { bubbles: true }))
    target.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
function blur(target: HTMLElement): void {
  act(() => {
    target.dispatchEvent(new FocusEvent('blur', { bubbles: false }))
    target.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
  })
}
const cardTitle = (key: string): string | null => q(`[data-tasks-board] [data-issue-card="${key}"]`)?.textContent ?? null
const columnOf = (key: string): string | null => q(`[data-tasks-board] [data-issue-card="${key}"]`)?.closest('[data-board-column]')?.getAttribute('data-board-column') ?? null
const toasts = (kind: string): string[] => [...document.querySelectorAll(`[data-toast="${kind}"]`)].map((entry) => entry.textContent ?? '')
async function openCard(key: string): Promise<void> {
  click(`[data-tasks-board] [data-issue-card="${key}"]`)
  await settle(16)
  expect(q(`[data-issue-detail="${key}"]`), key).not.toBeNull()
}
async function afterNotice(): Promise<void> { await wait(NOTICE_WINDOW_MS + 100); await settle(4) }

describe('C5 목록 반영 · C4 자기 쓰기 · C10 알림', () => {
  it('보이는 스페이스의 바깥 쓰기(제목·상태·만들기·지우기·보관·순서) → 조작 없이 보드가 새 값, 쓰기마다 목록 읽기 · 알림 한 줄', async () => {
    const r = await rig()
    expect(cardTitle('DEMO-3')).toContain('Gamma')
    const gamma = await r.find('DEMO-3')
    let lists = r.count('listItems', r.demo)
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'Gamma outside' }, ifVersion: null })
    await settle()
    expect(cardTitle('DEMO-3')).toContain('Gamma outside')
    expect(r.count('listItems', r.demo)).toBe(lists + 1)
    await afterNotice()
    expect(toasts('outside')).toEqual(['바깥 변경 — DEMO-3 제목 바뀜'])

    const delta = await r.find('DEMO-4')
    expect(columnOf('DEMO-4')).toBe('st:todo')
    await r.outside({ op: 'changeStatus', itemId: delta.id, statusKey: 'in_progress', ifVersion: null, resolution: null })
    await settle()
    expect(columnOf('DEMO-4')).toBe('st:in_progress')
    await afterNotice()
    expect(toasts('outside')).toEqual(['바깥 변경 — DEMO-4 상태 → 진행 중'])

    await r.outside({ op: 'createItem', spaceKey: r.demo, parentId: null, kindKey: 'task', title: 'Made by agent' })
    await settle()
    expect(cardTitle('DEMO-6')).toContain('Made by agent')

    const eps = await r.find('DEMO-5')
    await r.outside({ op: 'deleteItem', itemId: eps.id, confirmKey: 'DEMO-5' })
    await settle()
    expect(cardTitle('DEMO-5')).toBeNull()

    await r.outside({ op: 'archiveItem', itemId: delta.id })
    await settle()
    expect(cardTitle('DEMO-4')).toBeNull()

    const made = await r.find('DEMO-6')
    const order = (): string[] => [...document.querySelectorAll('[data-board-column="st:todo"] [data-issue-card]')].map((entry) => entry.getAttribute('data-issue-card') ?? '')
    const before = order()
    expect(before.indexOf('DEMO-6')).toBeGreaterThan(before.indexOf('DEMO-3'))
    await r.outside({ op: 'reorder', itemId: made.id, afterId: null })
    await settle()
    expect(order().indexOf('DEMO-6')).toBeLessThan(order().indexOf('DEMO-3'))
    lists = r.count('listItems', r.demo)
    expect(lists).toBeGreaterThanOrEqual(7)
  }, 30_000)

  it('안 보이는 스페이스의 바깥 쓰기 → 목록 읽기 0 · 알림 0 (양성 대조: 신호는 렌더러에 닿았다)', async () => {
    const r = await rig()
    const listsBefore = r.count('listItems')
    const pushedBefore = r.pushed.length
    const otherItem = await r.find('OTHER-1')
    await r.outside({ op: 'updateItem', itemId: otherItem.id, fields: { title: 'Other renamed' }, ifVersion: null })
    await settle()
    await afterNotice()
    expect(r.pushed.length).toBe(pushedBefore + 1)
    expect(r.pushed.at(-1)).toMatchObject({ origin: 'outside', spaceKey: r.other })
    expect(r.count('listItems')).toBe(listsBefore)
    expect(toasts('outside')).toEqual([])
  })

  it('C4 자기 쓰기(상세 제목 저장) → 신호는 왔지만(origin app) 알림 0 · 목록 읽기 추가 0', async () => {
    const r = await rig()
    await openCard('DEMO-3')
    const lists = r.count('listItems')
    const pushedBefore = r.pushed.length
    const title = inputOf('[data-issue-title]')
    type(title, 'Gamma by me')
    blur(title)
    await settle(24)
    await afterNotice()
    expect(r.pushed.slice(pushedBefore).map((change) => [change.op, change.origin])).toEqual([['updateItem', 'app']])
    expect(cardTitle('DEMO-3')).toContain('Gamma by me')
    expect(r.count('listItems')).toBe(lists)
    expect(toasts('outside')).toEqual([])
  })

  it('연발(읽는 중 신호 3) → 동시 목록 읽기 최대 1, 끝난 뒤 추가 1, 마지막 화면 = 마지막 서버 값 · 알림은 한 줄(건수)', async () => {
    const r = await rig()
    const gamma = await r.find('DEMO-3')
    const lists = r.count('listItems', r.demo)
    const held = r.hold((call) => call.op === 'listItems')
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'v1' }, ifVersion: null })
    await settle()
    expect(r.count('listItems', r.demo)).toBe(lists + 1)
    for (const title of ['v2', 'v3', 'v4']) await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title }, ifVersion: null })
    await settle()
    // 읽는 중 온 신호는 새 읽기를 내지 않는다(막힌 경우).
    expect(r.count('listItems', r.demo)).toBe(lists + 1)
    await held.release()
    // 끝난 뒤 한 번 더(열린 경우) — 그 뒤로는 더 없다.
    expect(r.count('listItems', r.demo)).toBe(lists + 2)
    expect(r.maxInflightLists()).toBe(1)
    expect(cardTitle('DEMO-3')).toContain('v4')
    await afterNotice()
    expect(toasts('outside')).toEqual(['바깥 변경 4건 — 마지막: DEMO-3 제목 바뀜'])
  })

  it('C10 떠 있는 되돌리기 토스트는 바깥 알림이 지우지 않는다 · 페이지가 닫혀 있으면 알림 0', async () => {
    const r = await rig()
    await openCard('DEMO-3')
    click('[data-field="priority"]')
    click('[data-priority-row="high"]')
    await settle(16)
    expect(toasts('moved').length).toBe(1)
    const delta = await r.find('DEMO-4')
    await r.outside({ op: 'updateItem', itemId: delta.id, fields: { title: 'Delta outside' }, ifVersion: null })
    await settle()
    await afterNotice()
    expect(toasts('outside')).toEqual(['바깥 변경 — DEMO-4 제목 바뀜'])
    expect(toasts('moved').length).toBe(1)

    // 페이지 닫힘 — 상세 패널은 남아도 알림·목록 읽기는 없다.
    r.render(false)
    await settle()
    const lists = r.count('listItems')
    await r.outside({ op: 'updateItem', itemId: delta.id, fields: { title: 'Delta closed' }, ifVersion: null })
    await settle()
    await afterNotice()
    expect(toasts('outside')).toEqual(['바깥 변경 — DEMO-4 제목 바뀜'])
    expect(r.count('listItems')).toBe(lists)
  })
})

describe('C6 내 쓰기 진행 중 바깥 변경', () => {
  it('(a) 목록 — 내 상태 쓰기가 답 전(낙관 칸)인 작업에 바깥 제목 → 다시 읽은 뒤에도 내 낙관 칸 + 새 제목', async () => {
    const r = await rig()
    await openCard('DEMO-3')
    const held = r.hold((call) => call.op === 'changeStatus', { answered: true })
    click('[data-issue-status]')
    click('[data-status-row="in_progress"]')
    await settle()
    expect(columnOf('DEMO-3')).toBe('st:in_progress')
    const gamma = await r.find('DEMO-3')
    const lists = r.count('listItems', r.demo)
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'Gamma outside' }, ifVersion: null })
    await settle()
    await settle(24)
    expect(r.count('listItems', r.demo)).toBe(lists + 1)
    expect(cardTitle('DEMO-3')).toContain('Gamma outside')
    expect(columnOf('DEMO-3')).toBe('st:in_progress')
    // 내 쓰기의 답은 바깥 쓰기 전 값(제목 Gamma)을 싣는다 — 그 답 뒤 한 번 더 읽어 서버 값으로 맞춘다(요청 없이).
    const pushed = r.pushed.length
    await held.release()
    await settle(24)
    expect(r.pushed.slice(pushed)).toEqual([])
    expect(r.count('listItems', r.demo)).toBe(lists + 2)
    expect(columnOf('DEMO-3')).toBe('st:in_progress')
    expect(cardTitle('DEMO-3')).toContain('Gamma outside')
  })

  it('(b) 상세 — 내 쓰기 진행 중 바깥 신호 → 그동안 단건 읽기 0(낙관 값 유지), 확정되면 신호·요청 없이 다시 읽혀 서버 값(요청 없이 상태가 오갔다)', async () => {
    const r = await rig()
    await openCard('DEMO-3')
    const gamma = await r.find('DEMO-3')
    const held = r.hold((call) => call.op === 'updateItem' && call.fields.priority !== undefined, { answered: true })
    click('[data-field="priority"]')
    click('[data-priority-row="high"]')
    await settle()
    const priorityShown = (): string => el('[data-field="priority"]').textContent ?? ''
    const optimistic = priorityShown()
    const reads = r.reads(gamma.id)
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'Gamma outside' }, ifVersion: null })
    await settle(16)
    // 막힌 경우: 쓰기 진행 중 — 단건 읽기 0, 낙관 우선순위 그대로, 제목은 아직 옛 값.
    expect(r.reads(gamma.id)).toBe(reads)
    expect(priorityShown()).toBe(optimistic)
    expect(inputOf('[data-issue-title]').value).toBe('Gamma')
    // 신호 → 쓰기 확정 → 다른 입력 없음 → 반영(열린 경우).
    const pushed = r.pushed.length
    await held.release()
    expect(r.pushed.slice(pushed)).toEqual([])
    expect(r.reads(gamma.id)).toBe(reads + 1)
    expect(inputOf('[data-issue-title]').value).toBe('Gamma outside')
    expect(priorityShown()).toBe(optimistic)
  })

  it('(b) 줄 서기 중 — 앞 쓰기 확인 중 줄에 선 쓰기가 있는 동안도 읽지 않고, 줄이 다 나간 뒤 한 번 읽는다', async () => {
    const r = await rig()
    await openCard('DEMO-3')
    const gamma = await r.find('DEMO-3')
    const held = r.hold((call) => call.op === 'updateItem' && call.fields.priority !== undefined, { answered: true })
    click('[data-field="priority"]')
    click('[data-priority-row="high"]')
    await settle()
    const placementHeld = r.hold((call) => call.op === 'setPlacement', { answered: true })
    click('[data-field="placement"] [data-placement="backlog"]')
    await settle()
    expect(r.count('setPlacement')).toBe(0)
    const reads = r.reads(gamma.id)
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'Gamma queued' }, ifVersion: null })
    await settle()
    await held.release()
    // 앞 쓰기가 끝나 줄의 맨 앞(배치)이 나갔다 — 아직 진행 중이라 읽지 않는다.
    expect(r.count('setPlacement')).toBe(1)
    expect(r.reads(gamma.id)).toBe(reads)
    await placementHeld.release()
    expect(r.reads(gamma.id)).toBe(reads + 1)
    expect(inputOf('[data-issue-title]').value).toBe('Gamma queued')
  })
})

describe('C7 상세 반영 · C9 지우기·보관', () => {
  it('열린 작업의 필드·상태·코멘트·자식·관계 바깥 쓰기 → 상세가 새 값, 다른 작업 쓰기 → 단건 읽기 0', async () => {
    const r = await rig()
    await openCard('DEMO-2')
    const beta = await r.find('DEMO-2')
    await r.outside({ op: 'changeStatus', itemId: beta.id, statusKey: 'in_progress', ifVersion: null, resolution: null })
    await settle()
    expect(el('[data-issue-status]').getAttribute('data-issue-status')).toBe('in_progress')
    await r.outside({ op: 'updateItem', itemId: beta.id, fields: { title: 'Beta outside', priority: 'high' }, ifVersion: null })
    await settle()
    expect(inputOf('[data-issue-title]').value).toBe('Beta outside')
    await r.outside({ op: 'addComment', itemId: beta.id, body: 'agent was here' })
    await settle()
    expect([...document.querySelectorAll('[data-comment-id]')].map((entry) => entry.textContent ?? '').join('|')).toContain('agent was here')
    await r.outside({ op: 'createItem', spaceKey: r.demo, parentId: beta.id, kindKey: 'task', title: 'Child outside' })
    await settle()
    expect(q('[data-child-row="DEMO-6"]')?.textContent).toContain('Child outside')
    await r.outside({ op: 'addRelation', itemId: beta.id, kind: 'blocks', otherKey: 'DEMO-3' })
    await settle()
    expect(q('[data-link-row="DEMO-3"]')).not.toBeNull()
    // 관계 상대 쪽에서 지워도(그 작업이 가리키는 쓰기) 열린 작업의 연결이 갱신된다.
    const gamma = await r.find('DEMO-3')
    const relations = await r.runtime.invoke({ command: 'work get', flags: {}, args: ['DEMO-3'], cwd: os.tmpdir() })
    const relationId = JSON.stringify(relations.result).match(/"relations":\[\{"id":"([^"]+)"/)?.[1] ?? ''
    await r.outside({ op: 'removeRelation', itemId: gamma.id, relationId })
    await settle()
    expect(q('[data-link-row="DEMO-3"]')).toBeNull()
    // 다른 작업에 대한 쓰기 → 열린 상세 단건 읽기 0.
    const delta = await r.find('DEMO-4')
    const reads = r.reads(beta.id)
    await r.outside({ op: 'updateItem', itemId: delta.id, fields: { title: 'Delta elsewhere' }, ifVersion: null })
    await settle()
    expect(r.reads(beta.id)).toBe(reads)
  })

  it('C9 열린 작업을 바깥에서 보관 → 보관 표시 · 지우기 → 「없는 작업」(던짐 없음), 목록에서도 빠진다', async () => {
    const r = await rig()
    await openCard('DEMO-4')
    const delta = await r.find('DEMO-4')
    await r.outside({ op: 'archiveItem', itemId: delta.id })
    await settle()
    expect(q('[data-issue-archived]')).not.toBeNull()
    expect(cardTitle('DEMO-4')).toBeNull()
    await r.outside({ op: 'unarchiveItem', itemId: delta.id })
    await settle()
    expect(q('[data-issue-archived]')).toBeNull()
    await r.outside({ op: 'deleteItem', itemId: delta.id, confirmKey: 'DEMO-4' })
    await settle(24)
    expect(q('[data-issue-gone="DEMO-4"]')).not.toBeNull()
    expect(cardTitle('DEMO-4')).toBeNull()
  })
})

describe('C8 편집 중 값은 덮지 않는다', () => {
  it('제목 편집 중 바깥 쓰기 → draft 그대로, 편집 안 하는 칸은 새 값, 저장하면 충돌 배너 → 「새로 불러오기」', async () => {
    const r = await rig()
    await openCard('DEMO-3')
    const gamma = await r.find('DEMO-3')
    const title = inputOf('[data-issue-title]')
    type(title, 'My draft title')
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'Outside title', priority: 'high' }, ifVersion: null })
    await settle(16)
    expect(inputOf('[data-issue-title]').value).toBe('My draft title')
    expect(el('[data-field="priority"]').textContent).toContain('높음')
    blur(inputOf('[data-issue-title]'))
    await settle(24)
    expect(q('[data-issue-conflict]')).not.toBeNull()
    expect(q('[data-conflict-field="title"]')).not.toBeNull()
    click('[data-conflict-reload]')
    await settle(24)
    expect(q('[data-issue-conflict]')).toBeNull()
    expect(inputOf('[data-issue-title]').value).toBe('Outside title')
  })

  it('본문 편집기 열림 중 바깥 본문 쓰기 → 편집기 draft 그대로, 저장하면 충돌 배너 → 「내 값으로 덮기」', async () => {
    const r = await rig()
    await openCard('DEMO-3')
    const gamma = await r.find('DEMO-3')
    click('[data-issue-body-edit]')
    const editor = areaOf('[data-issue-body] [data-md-editor] textarea')
    type(editor, 'my body draft')
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { body: 'outside body' }, ifVersion: null })
    await settle(16)
    expect(areaOf('[data-issue-body] [data-md-editor] textarea').value).toBe('my body draft')
    act(() => { areaOf('[data-issue-body] [data-md-editor] textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true })) })
    await settle(24)
    expect(q('[data-conflict-field="body"]')).not.toBeNull()
    click('[data-conflict-override]')
    await settle(24)
    expect(q('[data-issue-conflict]')).toBeNull()
    const saved = await r.runtime.invoke({ command: 'work get', flags: {}, args: ['DEMO-3'], cwd: os.tmpdir() })
    expect(JSON.stringify(saved.result)).toContain('my body draft')
  })

  it('코멘트 수정 중 같은 작업 바깥 쓰기 → 코멘트 편집기 draft 그대로', async () => {
    const r = await rig()
    const gamma = await r.find('DEMO-3')
    await r.outside({ op: 'addComment', itemId: gamma.id, body: 'first' })
    await openCard('DEMO-3')
    const row = el('[data-comment-id]')
    const id = row.getAttribute('data-comment-id') ?? ''
    click(`[data-comment-id="${id}"] [data-comment-edit]`)
    type(areaOf(`[data-comment-id="${id}"] [data-md-editor] textarea`), 'edited draft')
    await r.outside({ op: 'addComment', itemId: gamma.id, body: 'second from agent' })
    await settle(16)
    expect([...document.querySelectorAll('[data-comment-id]')].map((entry) => entry.textContent ?? '').join('|')).toContain('second from agent')
    expect(areaOf(`[data-comment-id="${id}"] [data-md-editor] textarea`).value).toBe('edited draft')
  })
})

describe('C3 구독 해제 · C11 다른 출처', () => {
  it('언마운트하면 구독이 풀리고, 그 뒤 신호는 처리 0(요청 0)', async () => {
    const r = await rig()
    expect(r.listeners.size).toBeGreaterThan(0)
    act(() => root.unmount())
    mounted = false
    expect(r.listeners.size).toBe(0)
    const calls = r.calls.length
    const gamma = await r.find('DEMO-3')
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'after unmount' }, ifVersion: null })
    await settle()
    expect(r.calls.length).toBe(calls)
  })

  it('전체 스페이스 보기(로컬 + 모의 출처) 중 로컬 바깥 쓰기 → 모의 출처 목록 읽기 0, 신호가 닿은 로컬 스페이스만 다시 읽는다', async () => {
    const r = await rig({ mock: true, all: true })
    const mockId = r.harness.store.data.connections.find((row) => row.sourceId === 'mock-jira')?.id ?? ''
    const listsOf = (connectionId: string): number => r.calls.filter((entry) => entry.connectionId === connectionId && entry.call.op === 'listItems').length
    const mockLists = listsOf(mockId)
    const localLists = listsOf(r.connectionId)
    const other = await r.find('OTHER-1')
    await r.outside({ op: 'updateItem', itemId: other.id, fields: { title: 'x' }, ifVersion: null })
    const gamma = await r.find('DEMO-3')
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'y' }, ifVersion: null })
    await settle()
    expect(mockLists).toBeGreaterThan(0)
    expect(listsOf(mockId)).toBe(mockLists)
    // 양성 대조: 신호가 닿은 로컬 스페이스(OTHER·DEMO)는 다시 읽었다 — 쓰기마다 그 스페이스 하나.
    const localSpaces = r.calls.filter((entry) => entry.connectionId === r.connectionId && entry.call.op === 'listItems').slice(localLists).map((entry) => ('spaceKey' in entry.call ? entry.call.spaceKey : ''))
    expect(new Set(localSpaces)).toEqual(new Set([r.other, r.demo]))
    expect(cardTitle('DEMO-3')).toContain('y')
  })
})

// --- 수정 라운드 1 (reviews.md r1 A~F·H·I) ---

describe('r1 A · C7b 부모·자식', () => {
  it('부모 상세가 열린 채 자식 바깥 상태 쓰기 → 자식 진행 수 갱신 · 자식 상세가 열린 채 부모 바깥 제목 → 부모 경로 갱신(그 작업 단건 읽기 0)', async () => {
    const r = await rig()
    await openCard('DEMO-1')
    expect(el('[data-children-count]').textContent).toBe('0/1')
    const beta = await r.find('DEMO-2')
    await r.outside({ op: 'changeStatus', itemId: beta.id, statusKey: 'done', ifVersion: null, resolution: null })
    await settle()
    expect(el('[data-children-count]').textContent).toBe('1/1')

    await openCard('DEMO-2')
    expect(el('[data-detail-path]').textContent).toContain('Alpha')
    const alpha = await r.find('DEMO-1')
    const reads = r.reads(beta.id)
    await r.outside({ op: 'updateItem', itemId: alpha.id, fields: { title: 'Alpha outside' }, ifVersion: null })
    await settle()
    expect(el('[data-detail-path]').textContent).toContain('Alpha outside')
    expect(r.reads(beta.id)).toBe(reads)
  })
})

describe('r1 B · C5b 바깥 스페이스 연산', () => {
  it('보이는 스페이스를 바깥에서 지우면 오류 배너·옛 카드 없이 다른 스페이스로 · 알림에 내부 id 없음 · 그 스페이스 목록 읽기 0', async () => {
    const r = await rig()
    expect(cardTitle('DEMO-3')).toContain('Gamma')
    const lists = r.count('listItems', r.demo)
    await r.outside({ op: 'deleteSpace', spaceKey: r.demo, confirmPrefix: 'DEMO' })
    await r.refreshed()
    await settle(24)
    await afterNotice()
    expect(q('[data-tasks-banner]')).toBeNull()
    expect(cardTitle('DEMO-3')).toBeNull()
    expect(cardTitle('OTHER-1')).toContain('Other one')
    expect(r.count('listItems', r.demo)).toBe(lists)
    expect(toasts('outside')).toEqual(['바깥 변경 — DEMO space 스페이스 지워짐'])
    expect(toasts('outside').join('')).not.toContain(r.demo)
  })

  it('보이는 스페이스를 바깥에서 보관 → 다른 스페이스로(오류 배너 없음)', async () => {
    const r = await rig()
    await r.outside({ op: 'archiveSpace', spaceKey: r.demo })
    await r.refreshed()
    await settle(24)
    expect(q('[data-tasks-banner]')).toBeNull()
    expect(cardTitle('DEMO-3')).toBeNull()
    expect(cardTitle('OTHER-1')).toContain('Other one')
  })

  it('r2 Q 다른 출처가 있는 구성(전체 보기)에서 바깥 스페이스 만들기 → 로컬만 스페이스 목록 다시 받음, 모의 출처 listSpaces 0', async () => {
    const r = await rig({ mock: true, all: true })
    expect(r.harness.store.data.connections).toHaveLength(2)
    const before = r.mockCalls.filter((op) => op === 'listSpaces').length
    // 양성 대조 — 세는 자리는 모의 출처의 listSpaces 를 본다(연결 추가·첫 화면에서 받았다).
    expect(before).toBeGreaterThan(0)
    await r.outside({ op: 'createSpace', name: 'Fresh space', prefix: 'FRESH' })
    await r.refreshed()
    expect(r.mockCalls.filter((op) => op === 'listSpaces').length).toBe(before)
    // 양성 대조 — 로컬 설정에는 새 스페이스가 왔다.
    const local = r.harness.service.settings().connections.find((connection) => connection.id === r.connectionId)
    expect(local?.spaces?.some((space) => space.name === 'Fresh space')).toBe(true)
  })

  it('바깥 만들기·이름 바꾸기 → 전환 목록·머리 이름이 새 값', async () => {
    const r = await rig()
    await r.outside({ op: 'createSpace', name: 'Fresh space', prefix: 'FRESH' })
    await r.refreshed()
    await r.outside({ op: 'updateSpace', spaceKey: r.demo, name: 'Renamed demo' })
    await r.refreshed()
    expect(el('[data-space-switch]').textContent).toContain('Renamed demo')
    click('[data-space-switch]')
    const rows = [...document.querySelectorAll('[data-space-row]')].map((entry) => entry.textContent ?? '').join('|')
    expect(rows).toContain('Fresh space')
    expect(rows).toContain('Renamed demo')
  })
})

describe('r1 C · R4b 상태 표 적용 시점', () => {
  it('상세: 바깥 읽기 중 온 신호 → 그동안 단건 읽기 추가 0, 옛 읽기가 받아져도 표지가 남아 끝난 뒤 한 번 더 → 새 값 (M12·M7d)', async () => {
    const r = await rig()
    await openCard('DEMO-3')
    const gamma = await r.find('DEMO-3')
    const reads = r.reads(gamma.id)
    let first = true
    const held = r.hold((call) => { if (call.op !== 'getItem' || call.itemId !== gamma.id || !first) return false; first = false; return true }, { answered: true })
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'v1' }, ifVersion: null })
    await settle()
    expect(r.reads(gamma.id)).toBe(reads + 1)
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'v2' }, ifVersion: null })
    await settle()
    expect(r.reads(gamma.id)).toBe(reads + 1)
    await held.release()
    expect(r.reads(gamma.id)).toBe(reads + 2)
    expect(inputOf('[data-issue-title]').value).toBe('v2')
  })

  it('상세: 같은 카드 보드 끌기 답 전 바깥 신호 → 단건 읽기 0, 답 뒤 요청 없이 1 (M7a)', async () => {
    const r = await rig()
    await openCard('DEMO-3')
    const gamma = await r.find('DEMO-3')
    const held = r.hold((call) => call.op === 'changeStatus', { answered: true })
    await dragTo({ card: 'DEMO-3', zone: 'col:st:in_progress' })
    expect(r.count('changeStatus')).toBe(1)
    const reads = r.reads(gamma.id)
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'Gamma during drag' }, ifVersion: null })
    await settle(16)
    expect(r.reads(gamma.id)).toBe(reads)
    const pushed = r.pushed.length
    await held.release()
    expect(r.pushed.slice(pushed)).toEqual([])
    expect(r.reads(gamma.id)).toBe(reads + 1)
    expect(inputOf('[data-issue-title]').value).toBe('Gamma during drag')
  })

  it('목록: 읽는 중 신호가 표지를 다시 세운 뒤 스페이스를 바꾸면 그 표지는 버린다 — 새 스페이스 목록 읽기는 전환의 한 번뿐 (M13)', async () => {
    const r = await rig()
    const gamma = await r.find('DEMO-3')
    const held = r.hold((call) => call.op === 'listItems')
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'g1' }, ifVersion: null })
    await settle()
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'g2' }, ifVersion: null })
    await settle()
    click('[data-space-switch]')
    click(`[data-space-row="${r.other}"]`)
    await settle()
    const demoLists = r.count('listItems', r.demo)
    await held.release()
    await settle(24)
    expect(cardTitle('OTHER-1')).toContain('Other one')
    expect(r.count('listItems', r.other)).toBe(1)
    expect(r.count('listItems', r.demo)).toBe(demoLists)
  })
})

describe('r1 D · C6c 늦은 답이 옛 값을 그리지 않는다', () => {
  it('내 상태 쓰기 답을 붙든 사이 바깥 제목 → 답을 놓은 뒤 보드 카드에 옛 제목이 그려지는 순간 0', async () => {
    const r = await rig()
    await openCard('DEMO-3')
    const held = r.hold((call) => call.op === 'changeStatus', { answered: true })
    click('[data-issue-status]')
    click('[data-status-row="in_progress"]')
    await settle()
    const gamma = await r.find('DEMO-3')
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'Gamma outside' }, ifVersion: null })
    await settle(24)
    expect(cardTitle('DEMO-3')).toContain('Gamma outside')
    // 프로브 — 놓은 뒤 커밋되는 모든 DOM 상태에서 카드 제목을 적는다.
    const seen: string[] = []
    const board = el('[data-tasks-board]')
    const observer = new MutationObserver(() => { seen.push(cardTitle('DEMO-3') ?? '(없음)') })
    observer.observe(board, { subtree: true, childList: true, characterData: true, attributes: true })
    await held.release()
    observer.disconnect()
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.filter((title) => !title.includes('Gamma outside'))).toEqual([])
    expect(columnOf('DEMO-3')).toBe('st:in_progress')
  })
})

describe('r1 E · R4b 목록 표지 = 받아들여짐', () => {
  it('바깥 신호 뒤 목록 읽기 실패 → 자동 재읽기 0, 다음 신호에서 읽고 받아지면 끝(더 읽지 않음)', async () => {
    const r = await rig()
    const gamma = await r.find('DEMO-3')
    const lists = r.count('listItems', r.demo)
    r.hold((call) => call.op === 'listItems', { refuse: true })
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'lost' }, ifVersion: null })
    await settle(24)
    await wait(50)
    expect(r.count('listItems', r.demo)).toBe(lists + 1)
    expect(cardTitle('DEMO-3')).toContain('Gamma')
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'found' }, ifVersion: null })
    await settle(24)
    expect(r.count('listItems', r.demo)).toBe(lists + 2)
    expect(cardTitle('DEMO-3')).toContain('found')
    await wait(50)
    expect(r.count('listItems', r.demo)).toBe(lists + 2)
  })

  it('실패한 바깥 읽기 뒤 페이지 다시 열기의 읽기가 새 값을 그리고 — 그 뒤 신호 없이 추가 읽기 0', async () => {
    const r = await rig()
    const gamma = await r.find('DEMO-3')
    r.hold((call) => call.op === 'listItems', { refuse: true })
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'lost' }, ifVersion: null })
    await settle(24)
    r.render(false)
    await settle()
    r.render(true)
    await settle(24)
    expect(cardTitle('DEMO-3')).toContain('lost')
    const lists = r.count('listItems', r.demo)
    await wait(50)
    expect(r.count('listItems', r.demo)).toBe(lists)
  })
})

describe('r1 F · C8b 바깥 다시 읽기가 편집을 막지 않는다', () => {
  it('제목 편집 중 바깥 읽기가 도는 동안에도 타이핑이 들어가고, 그 사이 blur → 저장 시도 → 충돌 배너 · 연발 3건 동안 입력 칸이 열려 있다', async () => {
    const r = await rig()
    await openCard('DEMO-3')
    const gamma = await r.find('DEMO-3')
    type(inputOf('[data-issue-title]'), 'draft')
    const held = r.hold((call) => call.op === 'getItem' && call.itemId === gamma.id, { answered: true })
    for (const title of ['o1', 'o2', 'o3']) {
      await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title }, ifVersion: null })
      await settle(8)
      expect(inputOf('[data-issue-title]').readOnly).toBe(false)
    }
    type(inputOf('[data-issue-title]'), 'draft more')
    expect(inputOf('[data-issue-title]').value).toBe('draft more')
    blur(inputOf('[data-issue-title]'))
    await settle(24)
    expect(r.calls.filter((entry) => entry.call.op === 'updateItem').map((entry) => (entry.call.op === 'updateItem' ? entry.call.fields.title : null))).toEqual(['draft more'])
    expect(q('[data-issue-conflict]')).not.toBeNull()
    await held.release()
    expect(q('[data-issue-conflict]')).not.toBeNull()
  })

  it('본문 편집기·코멘트 수정 중 바깥 읽기가 도는 동안 저장 → 본문은 충돌 배너, 코멘트는 저장된다', async () => {
    const r = await rig()
    const gamma = await r.find('DEMO-3')
    await r.outside({ op: 'addComment', itemId: gamma.id, body: 'first' })
    await openCard('DEMO-3')
    const id = el('[data-comment-id]').getAttribute('data-comment-id') ?? ''
    click(`[data-comment-id="${id}"] [data-comment-edit]`)
    type(areaOf(`[data-comment-id="${id}"] [data-md-editor] textarea`), 'comment draft')
    click('[data-issue-body-edit]')
    type(areaOf('[data-issue-body] [data-md-editor] textarea'), 'body draft')
    // 붙드는 것은 바깥 신호의 첫 단건 읽기 하나뿐 — 저장 뒤 상세 자신의 다시 읽기는 막지 않는다.
    let first = true
    const held = r.hold((call) => { if (call.op !== 'getItem' || call.itemId !== gamma.id || !first) return false; first = false; return true }, { answered: true })
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { body: 'outside body' }, ifVersion: null })
    await settle(8)
    act(() => { areaOf(`[data-comment-id="${id}"] [data-md-editor] textarea`).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true })) })
    await settle(16)
    act(() => { areaOf('[data-issue-body] [data-md-editor] textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true })) })
    await settle(16)
    // 읽기가 붙들린 동안에도 두 저장 요청이 나갔다(막히지 않음).
    expect(r.calls.some((entry) => entry.call.op === 'updateComment' && entry.call.body === 'comment draft')).toBe(true)
    expect(r.calls.some((entry) => entry.call.op === 'updateItem' && entry.call.fields.body === 'body draft')).toBe(true)
    await held.release()
    expect(q('[data-conflict-field="body"]')).not.toBeNull()
    expect(areaOf('[data-issue-body] [data-md-editor] textarea').value).toBe('body draft')
  })
})

describe('r1 I · C10b 바뀐 것 없는 바깥 쓰기', () => {
  it('같은 제목·없는 링크 삭제 → 신호는 렌더러에 닿지만(changed false) 목록 읽기 0 · 알림 0 · 열린 상세 단건 읽기 0 · 양성 대조: 다른 제목이면 읽기·알림', async () => {
    const r = await rig()
    await openCard('DEMO-3')
    const gamma = await r.find('DEMO-3')
    const lists = r.count('listItems', r.demo)
    const reads = r.reads(gamma.id)
    const pushed = r.pushed.length
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'Gamma' }, ifVersion: null })
    await r.outside({ op: 'removeWorkLink', itemId: gamma.id, link: { kind: 'branch', name: 'feature/none', repoRoot: null }, machine: 'mac' })
    await settle(16)
    await afterNotice()
    expect(r.pushed.slice(pushed).map((change) => [change.op, change.origin, change.changed])).toEqual([['updateItem', 'outside', false], ['removeWorkLink', 'outside', false]])
    expect(r.count('listItems', r.demo)).toBe(lists)
    expect(r.reads(gamma.id)).toBe(reads)
    expect(toasts('outside')).toEqual([])
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'Gamma changed' }, ifVersion: null })
    await settle(16)
    await afterNotice()
    expect(r.count('listItems', r.demo)).toBe(lists + 1)
    expect(r.reads(gamma.id)).toBe(reads + 1)
    expect(toasts('outside')).toEqual(['바깥 변경 — DEMO-3 제목 바뀜'])
  })
})

describe('r1 H 가드 장면', () => {
  it('묶음 창 안에 페이지가 닫히면 알림 0 (M10)', async () => {
    const r = await rig()
    const gamma = await r.find('DEMO-3')
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'closing' }, ifVersion: null })
    await settle()
    r.render(false)
    await afterNotice()
    expect(toasts('outside')).toEqual([])
  })

  it('다른 목록 읽기가 진행 중이면 바깥 신호는 전부 읽는다 — 다른 출처 스페이스가 그 읽기에서 받을 새 값을 잃지 않는다 (M9)', async () => {
    const r = await rig({ mock: true, all: true })
    r.render(false)
    await settle()
    const card = r.mockState.items.find((entry) => entry.key === 'CORE-2')
    if (card === undefined) throw new Error('CORE-2')
    card.title = '카드 저장 새 값'
    card.version += 1
    const mockId = r.harness.store.data.connections.find((row) => row.sourceId === 'mock-jira')?.id ?? ''
    const held = r.hold((call, connectionId) => call.op === 'listItems' && connectionId === mockId)
    r.render(true)
    await settle()
    const gamma = await r.find('DEMO-3')
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'local new' }, ifVersion: null })
    await settle()
    await held.release()
    await settle(24)
    expect(cardTitle('CORE-2')).toContain('카드 저장 새 값')
    expect(cardTitle('DEMO-3')).toContain('local new')
  })

  it('다른 출처 카드 쓰기 실패 뒤(재조회도 실패) 로컬 일부 읽기는 그 카드의 미확인을 풀지 않는다 — 다음 끌기는 되돌리기 대신 「확인되기 전」 (M14)', async () => {
    const r = await rig({ mock: true, all: true })
    const mockId = r.harness.store.data.connections.find((row) => row.sourceId === 'mock-jira')?.id ?? ''
    r.hold((call, connectionId) => call.op === 'changeStatus' && connectionId === mockId, { refuse: true })
    r.hold((call, connectionId) => call.op === 'listItems' && connectionId === mockId, { refuse: true })
    // 전체 보기의 보드 칸은 분류(`cat:…`)다.
    expect(columnOf('CORE-2')).toBe('cat:todo')
    const zone = 'col:cat:in_progress'
    await dragTo({ card: 'CORE-2', zone })
    await settle(24)
    expect(toasts('failed').length).toBeGreaterThan(0)
    const gamma = await r.find('DEMO-3')
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'local only' }, ifVersion: null })
    await settle(24)
    expect(cardTitle('DEMO-3')).toContain('local only')
    // 다음 끌기는 다른 칸으로(같은 갈래 = 상태) — 이번엔 성공한다.
    await dragTo({ card: 'CORE-2', zone: 'col:cat:todo' })
    await settle(24)
    expect(r.calls.filter((entry) => entry.connectionId === mockId && entry.call.op === 'changeStatus')).toHaveLength(2)
    expect(toasts('final').join('|')).toContain('확인되기 전')
  })
})

/** 실제 끌기 — 카드 mousedown → 문턱 넘는 mousemove(놓을 영역은 elementFromPoint) → mouseup(선례 TasksPage.item-ops.test.tsx). */
async function dragTo({ card, zone }: { card: string; zone: string }): Promise<void> {
  const target = el(`[data-drop-zone="${zone}"]`)
  const spy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(target)
  const mouse = (node: EventTarget, name: string, x = 10, y = 10): void => { act(() => { node.dispatchEvent(new MouseEvent(name, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y })) }) }
  mouse(el(`[data-tasks-board] [data-issue-card="${card}"]`), 'mousedown')
  mouse(target, 'mousemove', 120, 300)
  await settle()
  mouse(target, 'mouseup', 120, 300)
  await settle()
  spy.mockRestore()
}

// --- 수정 라운드 2 (reviews.md r2 L·M·O·P·T) ---

describe('r2 L·O 부모 경로', () => {
  it('L 부모 단건 첫 답을 붙든 채 부모 제목 두 번 → 놓은 뒤 경로 = 마지막 제목(버려진 답이 경로를 비우지 않는다) · 이어 세 번째 제목 → 경로 갱신', async () => {
    const r = await rig()
    await openCard('DEMO-2')
    expect(el('[data-detail-path]').textContent).toContain('Alpha')
    const alpha = await r.find('DEMO-1')
    let first = true
    const held = r.hold((call) => { if (call.op !== 'getItem' || call.itemId !== alpha.id || !first) return false; first = false; return true }, { answered: true })
    await r.outside({ op: 'updateItem', itemId: alpha.id, fields: { title: 'Alpha one' }, ifVersion: null })
    await settle()
    await r.outside({ op: 'updateItem', itemId: alpha.id, fields: { title: 'Alpha two' }, ifVersion: null })
    await settle()
    expect(el('[data-detail-path]').textContent).toContain('Alpha two')
    await held.release()
    expect(el('[data-detail-path]').textContent).toContain('Alpha two')
    await r.outside({ op: 'updateItem', itemId: alpha.id, fields: { title: 'Alpha three' }, ifVersion: null })
    await settle()
    expect(el('[data-detail-path]').textContent).toContain('Alpha three')
  })

  it('L3 바깥 신호의 부모 경로 다시 짓기에서 부모 읽기가 실패하면 그려 둔 경로를 줄이지 않는다', async () => {
    const r = await rig()
    await openCard('DEMO-2')
    const drawn = el('[data-detail-path]').textContent
    expect(drawn).toContain('Alpha')
    const alpha = await r.find('DEMO-1')
    r.hold((call) => call.op === 'getItem' && call.itemId === alpha.id, { refuse: true })
    await r.outside({ op: 'updateItem', itemId: alpha.id, fields: { title: 'Alpha refused' }, ifVersion: null })
    await settle(24)
    // 양성 대조 — 경로 다시 짓기가 부모 단건을 냈다(거절됨).
    expect(r.reads(alpha.id)).toBeGreaterThan(0)
    expect(el('[data-detail-path]').textContent).toBe(drawn)
  })

  it('L 경로가 빈 채여도(첫 부모 읽기 실패) 부모 바깥 신호 → 경로를 다시 짓는다 — 조상 판정이 그려 둔 경로에만 기대지 않는다', async () => {
    const r = await rig()
    const alpha = await r.find('DEMO-1')
    // 부모를 보관해 보드 자료에서 빼면 경로는 단건으로 읽는다 — 그 첫 읽기를 거절시켜 경로를 비운다.
    await r.outside({ op: 'archiveItem', itemId: alpha.id })
    await settle(24)
    expect(cardTitle('DEMO-1')).toBeNull()
    r.hold((call) => call.op === 'getItem' && call.itemId === alpha.id, { refuse: true })
    await openCard('DEMO-2')
    expect(el('[data-detail-path]').textContent).not.toContain('Alpha')
    await r.outside({ op: 'updateItem', itemId: alpha.id, fields: { title: 'Alpha back' }, ifVersion: null })
    await settle(24)
    expect(el('[data-detail-path]').textContent).toContain('Alpha back')
  })

  it('O 목록 읽기 답이 늦어도(보드 자료가 옛 값) 조상 바깥 제목 → 부모 경로는 단건으로 새 값', async () => {
    const r = await rig()
    await openCard('DEMO-2')
    const alpha = await r.find('DEMO-1')
    const held = r.hold((call) => call.op === 'listItems', { answered: true })
    await r.outside({ op: 'updateItem', itemId: alpha.id, fields: { title: 'Alpha outside' }, ifVersion: null })
    await settle(24)
    // 목록 답 전 — 보드 카드는 아직 옛 제목이다(양성 대조), 경로는 새 값.
    expect(cardTitle('DEMO-1')).not.toContain('Alpha outside')
    expect(el('[data-detail-path]').textContent).toContain('Alpha outside')
    await held.release()
    expect(el('[data-detail-path]').textContent).toContain('Alpha outside')
  })
})

describe('r2 M·T 상세 바깥 읽기와 겹친 쓰기', () => {
  it('M 바깥 읽기를 붙든 채 상세 쓰기가 거절(적용 안 됨) → 쓰기가 끝난 뒤 요청 없이 한 번 더 읽어 바깥 값', async () => {
    const r = await rig()
    await openCard('DEMO-3')
    const gamma = await r.find('DEMO-3')
    const reads = r.reads(gamma.id)
    const held = r.hold((call) => call.op === 'getItem' && call.itemId === gamma.id, { answered: true })
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'outside title' }, ifVersion: null })
    await settle(8)
    r.hold((call) => call.op === 'changeStatus', { refuse: true })
    click('[data-issue-status]')
    click('[data-status-row="in_progress"]')
    await settle(24)
    const pushed = r.pushed.length
    await held.release()
    await settle(24)
    expect(r.pushed.slice(pushed)).toEqual([])
    expect(inputOf('[data-issue-title]').value).toBe('outside title')
    // 첫 바깥 읽기(버려짐) + 쓰기 뒤 한 번 — 더 돌지 않는다.
    expect(r.reads(gamma.id)).toBe(reads + 2)
    await wait(50)
    expect(r.reads(gamma.id)).toBe(reads + 2)
  })

  it('T 바깥 읽기를 붙든 채 시작한 상세 쓰기 → 놓은 읽기(쓰기 전 값)가 base 로 올라가 옛 상태가 그려지는 순간 0', async () => {
    const r = await rig()
    await openCard('DEMO-3')
    const gamma = await r.find('DEMO-3')
    expect(el('[data-issue-status]').getAttribute('data-issue-status')).toBe('todo')
    let first = true
    const held = r.hold((call) => { if (call.op !== 'getItem' || call.itemId !== gamma.id || !first) return false; first = false; return true }, { answered: true })
    // 판을 올리지 않는 바깥 쓰기(코멘트)로 단건 읽기를 일으킨다 — 내 상태 쓰기는 충돌 없이 성공하고, 붙든 읽기는 그 쓰기 전 값(todo)을 들고 있다.
    await r.outside({ op: 'addComment', itemId: gamma.id, body: 'outside comment' })
    await settle(8)
    expect(r.reads(gamma.id)).toBeGreaterThan(0)
    click('[data-issue-status]')
    click('[data-status-row="in_progress"]')
    await settle(24)
    expect(el('[data-issue-status]').getAttribute('data-issue-status')).toBe('in_progress')
    const seen: string[] = []
    const detail = el('[data-issue-detail="DEMO-3"]')
    const observer = new MutationObserver(() => { seen.push(q('[data-issue-status]')?.getAttribute('data-issue-status') ?? '(없음)') })
    observer.observe(detail, { subtree: true, childList: true, characterData: true, attributes: true })
    await held.release()
    observer.disconnect()
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.filter((status) => status !== 'in_progress')).toEqual([])
    expect(r.calls.filter((entry) => entry.call.op === 'changeStatus')).toHaveLength(1)
    expect(q('[data-issue-conflict]')).toBeNull()
  })
})

describe('r2 P 늦은 답 — 보드 끌기(setFields)·같은 판', () => {
  it('보드 끌기 답을 붙든 사이 바깥에서 백로그로 → 답을 놓은 뒤 카드가 보드에 다시 그려지는 순간 0', async () => {
    const r = await rig()
    const gamma = await r.find('DEMO-3')
    const held = r.hold((call) => call.op === 'changeStatus', { answered: true })
    await dragTo({ card: 'DEMO-3', zone: 'col:st:in_progress' })
    expect(r.count('changeStatus')).toBe(1)
    // 상태는 내 끌기 의도가 다시 덮어 그려지므로(C6a), 끌기와 다른 칸(배치)을 바깥에서 바꾼다 — 답(옛 판)의 배치는 board.
    await r.outside({ op: 'setPlacement', itemId: gamma.id, placement: 'backlog', ifVersion: null })
    await settle(24)
    expect(columnOf('DEMO-3')).toBeNull()
    const seen: string[] = []
    const board = el('[data-tasks-board]')
    const observer = new MutationObserver(() => { seen.push(columnOf('DEMO-3') ?? '(없음)') })
    observer.observe(board, { subtree: true, childList: true, characterData: true, attributes: true })
    await held.release()
    observer.disconnect()
    // 놓은 뒤 카드는 보드에 한 번도 나타나지 않는다(답 뒤 다시 읽기도 백로그).
    expect(seen.filter((column) => column !== '(없음)')).toEqual([])
    expect(columnOf('DEMO-3')).toBeNull()
  })

  it('판 견주기 경계 — 목록 판이 더 클 때만 답을 건너뛴다(같은 판·작은 판·정수 아닌 판·없는 판은 답을 쓴다)', () => {
    expect(newerShown({ shown: '5', answer: '4' })).toBe(true)
    expect(newerShown({ shown: '4', answer: '4' })).toBe(false)
    expect(newerShown({ shown: '3', answer: '4' })).toBe(false)
    expect(newerShown({ shown: '2026-12-01T00:00:00Z', answer: '4' })).toBe(false)
    expect(newerShown({ shown: null, answer: '4' })).toBe(false)
  })
})

// --- feature 합치기 뒤(CORR-31 다중 선택·포커스·완료 갈래와 함께) ---

const multiKeys = (): string[] => [...document.querySelectorAll('[data-multi-selected]')].map((entry) => entry.getAttribute('data-issue-card') ?? entry.getAttribute('data-issue-row') ?? '').sort()
function metaClick(key: string): void {
  const target = el(`[data-tasks-board] [data-issue-card="${key}"]`)
  act(() => { target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true })) })
}

describe('합치기 — 바깥 변경과 다중 선택·포커스', () => {
  it('① 선택한 작업을 바깥에서 보관·지움 → 다시 읽은 뒤 그 uid 만 조용히 빠지고 다른 선택은 남는다', async () => {
    const r = await rig()
    for (const key of ['DEMO-3', 'DEMO-4', 'DEMO-5']) metaClick(key)
    await settle()
    expect(multiKeys()).toEqual(['DEMO-3', 'DEMO-4', 'DEMO-5'])
    expect(q('[data-issue-detail]')).toBeNull()
    const delta = await r.find('DEMO-4')
    const eps = await r.find('DEMO-5')
    await r.outside({ op: 'archiveItem', itemId: delta.id })
    await r.outside({ op: 'deleteItem', itemId: eps.id, confirmKey: 'DEMO-5' })
    await settle(24)
    expect(cardTitle('DEMO-4')).toBeNull()
    expect(cardTitle('DEMO-5')).toBeNull()
    expect(multiKeys()).toEqual(['DEMO-3'])
    expect(q('[data-bulk-count]')?.getAttribute('data-bulk-count')).toBe('1')
    // 조용히 — 실패·되돌리기 토스트 없음.
    expect(toasts('failed')).toEqual([])
    expect(toasts('moved')).toEqual([])
    // 사라진 uid 는 선택 상태에서도 빠졌다 — 바깥에서 되돌려도 다시 선택되지 않는다(r4 Z).
    await r.outside({ op: 'unarchiveItem', itemId: delta.id })
    await settle(24)
    expect(cardTitle('DEMO-4')).toContain('Delta')
    expect(multiKeys()).toEqual(['DEMO-3'])
  })

  it('② 선택한 작업이 바깥에서 바뀜(제목·상태) → 선택 유지 · 새 값', async () => {
    const r = await rig()
    for (const key of ['DEMO-3', 'DEMO-4']) metaClick(key)
    await settle()
    const gamma = await r.find('DEMO-3')
    const delta = await r.find('DEMO-4')
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'Gamma outside' }, ifVersion: null })
    await r.outside({ op: 'changeStatus', itemId: delta.id, statusKey: 'in_progress', ifVersion: null, resolution: null })
    await settle(24)
    expect(cardTitle('DEMO-3')).toContain('Gamma outside')
    expect(columnOf('DEMO-4')).toBe('st:in_progress')
    expect(multiKeys()).toEqual(['DEMO-3', 'DEMO-4'])
  })

  it('③ 다시 읽기가 선택·포커스를 새로 세우지 않는다 — 포커스된 카드가 남아 있으면 포커스 그대로', async () => {
    const r = await rig()
    metaClick('DEMO-3')
    await settle()
    const focused = el('[data-tasks-board] [data-issue-card="DEMO-5"]')
    act(() => { focused.focus() })
    expect(document.activeElement).toBe(focused)
    const gamma = await r.find('DEMO-3')
    const lists = r.count('listItems', r.demo)
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'Gamma again' }, ifVersion: null })
    await settle(24)
    expect(r.count('listItems', r.demo)).toBe(lists + 1)
    expect(cardTitle('DEMO-3')).toContain('Gamma again')
    expect(document.activeElement?.getAttribute('data-issue-card')).toBe('DEMO-5')
    expect(multiKeys()).toEqual(['DEMO-3'])
    expect(q('[data-issue-detail]')).toBeNull()
  })

  /** 카드 우클릭 → 상태 갈래 펼침 → 그 행 누름(라벨). 누르지 않으면 열어 둔 채로 둔다. */
  const statusMenu = (pick: string | null): string[] => {
    act(() => { el('[data-tasks-board] [data-issue-card="DEMO-3"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 40, clientY: 60 })) })
    click('[data-context-menu] [data-menu-action="menu:status"]')
    const rows = [...document.querySelectorAll('[data-context-submenu] [data-menu-action]')]
    const labels = rows.map((entry) => entry.textContent ?? '')
    if (pick === null) { act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) }); return labels }
    const row = rows.find((entry) => entry.textContent === pick)
    if (!(row instanceof HTMLElement)) throw new Error(`${pick} 행 없음 — ${labels.join(',')}`)
    act(() => { row.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    return labels
  }

  it('④a 완료 갈래(취소함) 쓰기 답이 목록 다시 읽기보다 먼저 그려지는 프레임 — 갈래가 목록에 반영(setFields resolution) · 그 뒤 바깥 제목', async () => {
    const r = await rig()
    const held = r.hold((call) => call.op === 'changeStatus', { answered: true })
    statusMenu('취소함')
    await settle()
    expect(r.calls.filter((entry) => entry.call.op === 'changeStatus').map((entry) => entry.call)).toMatchObject([{ op: 'changeStatus', statusKey: 'done', resolution: 'cancelled' }])
    expect(columnOf('DEMO-3')).toBe('st:done')
    // 낙관 이동은 갈래를 쓰지 않는다 — 답 전에는 어느 갈래 행도 지금 표시가 아니다(양성 대조).
    expect(statusMenu(null).filter((label) => label.startsWith('✓'))).toEqual([])
    // 바깥 제목 신호의 목록 읽기를 붙든다 — 답이 먼저 그려진다.
    const lists = r.hold((call) => call.op === 'listItems')
    const gamma = await r.find('DEMO-3')
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'Gamma outside' }, ifVersion: null })
    await settle()
    await held.release()
    expect(cardTitle('DEMO-3')).toContain('Gamma')
    expect(cardTitle('DEMO-3')).not.toContain('Gamma outside')
    expect(columnOf('DEMO-3')).toBe('st:done')
    expect(statusMenu(null)).toContain('✓ 취소함')
    await lists.release()
    expect(cardTitle('DEMO-3')).toContain('Gamma outside')
    expect(columnOf('DEMO-3')).toBe('st:done')
    expect(statusMenu(null)).toContain('✓ 취소함')
  })

  it('④b 완료 갈래 쓰기 답을 붙든 사이 바깥에서 갈래를 바꿈(완료함) → 놓은 뒤 옛 갈래(취소함)가 그려지는 순간 0 — setFields newerShown 가드', async () => {
    const r = await rig()
    const held = r.hold((call) => call.op === 'changeStatus', { answered: true })
    statusMenu('취소함')
    await settle()
    const gamma = await r.find('DEMO-3')
    await r.outside({ op: 'changeStatus', itemId: gamma.id, statusKey: 'done', ifVersion: null, resolution: 'completed' })
    await settle(24)
    expect(statusMenu(null)).toContain('✓ 완료함')
    // 상태 갈래 메뉴를 열어 둔 채 놓는다 — 놓은 뒤 커밋되는 모든 DOM 에서 지금 표시 행을 적는다.
    act(() => { el('[data-tasks-board] [data-issue-card="DEMO-3"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 40, clientY: 60 })) })
    click('[data-context-menu] [data-menu-action="menu:status"]')
    const current = (): string => [...document.querySelectorAll('[data-context-submenu] [data-menu-action]')].map((entry) => entry.textContent ?? '').filter((label) => label.startsWith('✓')).join('|')
    expect(current()).toBe('✓ 완료함')
    const seen: string[] = []
    const observer = new MutationObserver(() => { seen.push(current()) })
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })
    await held.release()
    observer.disconnect()
    expect(seen.filter((label) => label.includes('취소함'))).toEqual([])
  })
})
