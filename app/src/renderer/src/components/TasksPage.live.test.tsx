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
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorkCall, WorkRequest, WorkResponse } from '../../../shared/work.js'
import { LOCAL_WORK_COMMAND, type LocalWorkChange } from '../../../shared/local-work.js'
import { startRuntime } from '../../../runtime/server.js'
import { localCall, request as rpcRequest, socketPath } from '../../../runtime/transport.js'
import { LOCAL_DB_FILE, openLocalDb } from '../../../runtime/local-work/db.js'
import { LocalWorkStore } from '../../../runtime/local-work/store.js'
import { localSourceEntry } from '../../../main/work/local-source.js'
import { mockSourceEntry } from '../../../main/work/mock-source.js'
import { workHarness } from '../../../main/work/test-kit.js'
import { NOTICE_WINDOW_MS } from '../hooks/useWorkLive.js'
import { TasksPageInPanel } from './TasksPage.harness.js'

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

type Hold = { match: (call: WorkCall) => boolean; release: () => void; pending: Promise<void>; answered: boolean }

async function rig({ open = true, mock = false, all = false }: { open?: boolean; mock?: boolean; all?: boolean } = {}) {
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
  const runtime = await startRuntime({ userData: dir, onLocalWorkChange: (change) => { pushed.push(change); for (const listener of [...listeners]) listener(change) } })
  cleanups.push(() => runtime.close())
  const harness = workHarness({ entries: [localSourceEntry({ invoke: () => runtime.invoke }), ...(mock ? [mockSourceEntry()] : [])] })
  const connectionId = harness.store.data.connections.find((row) => row.sourceId === 'local')?.id
  if (connectionId === undefined) throw new Error('기본 로컬 연결이 없다')
  if (mock) {
    const added = await harness.service.addConnection({ sourceId: 'mock-jira', token: 'mock_live', replaceId: null })
    if (!added.ok) throw new Error('모의 연결 실패')
  }
  const calls: { connectionId: string; call: WorkCall }[] = []
  const settingsListeners = new Set<(state: unknown) => void>()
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
        const hold = holds.find((entry) => entry.match(request.call))
        // `answered` — 출처에는 바로 적용하고 답만 붙든다(내 쓰기가 서버에 닿았지만 답이 아직 안 온 동안). 아니면 보내기 전에 붙든다.
        if (hold !== undefined && !hold.answered) await hold.pending
        const response = await harness.service.request(request)
        if (hold !== undefined && hold.answered) await hold.pending
        return response
      } finally {
        if (lists) inflightLists -= 1
        const state = harness.service.settings()
        for (const listener of [...settingsListeners]) listener(state)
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
  /** 맞는 요청을 붙든다 — 보낸 때 `calls` 에 적히고, 놓으면 원래대로 간다. */
  const hold = (match: (call: WorkCall) => boolean, { answered = false }: { answered?: boolean } = {}): { release: () => Promise<void> } => {
    let release: () => void = () => {}
    const pending = new Promise<void>((resolve) => { release = resolve })
    const entry: Hold = { match, release, pending, answered }
    holds.push(entry)
    return { release: async () => { holds.splice(holds.indexOf(entry), 1); release(); await settle(24) } }
  }
  return {
    dir, demo, other, connectionId, harness, runtime, calls, pushed, listeners, outside, find, hold, render,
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
