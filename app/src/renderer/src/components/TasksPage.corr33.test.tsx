// @vitest-environment happy-dom
// CORR-33 C7~C14 — 작업 페이지 서버 필터(본문 검색 · 「X 아래 전체」 · 정확한 수 · 순서 · 실시간 · 쓰기 · 선택·후보 보존).
// 길은 앱과 같다: 화면 → WorkService → 로컬 출처 → 실서버 런타임(시드한 SQLite, 쪽 크기 3). 막힌 출처는 모의 출처(능력 흐림).
// 단언은 `window.corral.workRequest` 호출 기록과 DOM 으로 — 필터를 실은 목록 요청은 `filterCalls` 로 센다.
// 렌더러와 main·런타임을 함께 import 하므로 mixed 검사(tsconfig.mixed.json)에 둔다 — 선례 TasksPage.live.test.tsx.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Toaster } from 'sonner'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkCall, WorkItem, WorkListFilter, WorkRequest, WorkResponse } from '../../../shared/work.js'
import { LOCAL_WORK_COMMAND, type LocalWorkChange } from '../../../shared/local-work.js'
import { startRuntime } from '../../../runtime/server.js'
import { localCall, request as rpcRequest, socketPath } from '../../../runtime/transport.js'
import { LOCAL_DB_FILE, openLocalDb } from '../../../runtime/local-work/db.js'
import { LocalWorkStore } from '../../../runtime/local-work/store.js'
import { localSourceEntry } from '../../../main/work/local-source.js'
import { mockSourceEntry, seedMockState } from '../../../main/work/mock-source.js'
import { relayWorkChange } from '../../../main/work/live.js'
import { workHarness } from '../../../main/work/test-kit.js'
import { SEARCH_DEBOUNCE_MS } from '../hooks/useTasksPage.js'
import { SERVER_PARTIAL } from '../server-filter-model.js'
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

const settle = async (rounds = 16): Promise<void> => {
  for (let index = 0; index < rounds; index += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
const wait = async (ms: number): Promise<void> => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) }) }
/** 디바운스가 지나고 답이 올 때까지. */
const searched = async (): Promise<void> => { await wait(SEARCH_DEBOUNCE_MS + 30); await settle(24) }

/**
 * DEMO(쪽 크기 3 — 첫 쪽 = DEMO-1·2·3):
 *   1 Alpha(에픽, X) ─ 2 Beta(체크포인트, Y) ─ 3 Gamma · 6 Zeta(본문 「zebra 꼬리」)
 *                  ├ 4 Delta(본문 「zebra 본문」) · 5 Eps(완료) · 7 Eta
 *   8 Theta(부모 없음)
 * OTHER: 1 Other one(본문 「zebra 바깥」).
 * 「zebra」 는 본문에만, 첫 쪽 밖(DEMO-4·6)에만 있다. X 의 직계 자식 2·4·5·7 중 첫 쪽엔 2 하나.
 */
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
    const create = ({ spaceKey, kindKey, title, parent, body }: { spaceKey: string; kindKey: string; title: string; parent?: number; body?: string }): string => {
      const outcome = store.answer({ call: { op: 'createItem', spaceKey, parentId: parent === undefined ? null : ids[parent - 1] ?? null, kindKey, title, ...(body === undefined ? {} : { body }) }, writeId: null })
      if (!outcome.ok || outcome.result.op !== 'createItem') throw new Error(outcome.ok ? 'shape' : outcome.error.message)
      ids.push(outcome.result.item.id)
      return outcome.result.item.id
    }
    create({ spaceKey: demo, kindKey: 'epic', title: 'Alpha' })
    create({ spaceKey: demo, kindKey: 'checkpoint', title: 'Beta', parent: 1 })
    create({ spaceKey: demo, kindKey: 'task', title: 'Gamma', parent: 2 })
    create({ spaceKey: demo, kindKey: 'task', title: 'Delta', parent: 1, body: 'zebra 본문' })
    const eps = create({ spaceKey: demo, kindKey: 'task', title: 'Eps', parent: 1 })
    create({ spaceKey: demo, kindKey: 'task', title: 'Zeta', parent: 2, body: 'zebra 꼬리' })
    create({ spaceKey: demo, kindKey: 'task', title: 'Eta', parent: 1 })
    create({ spaceKey: demo, kindKey: 'task', title: 'Theta' })
    const done = store.answer({ call: { op: 'changeStatus', itemId: eps, statusKey: 'done', ifVersion: null }, writeId: null })
    if (!done.ok) throw new Error('seed done')
    store.answer({ call: { op: 'createItem', spaceKey: other, parentId: null, kindKey: 'task', title: 'Other one', body: 'zebra 바깥' }, writeId: null })
    return { demo, other }
  } finally {
    opened.db.close()
  }
}

type Hold = { match: (call: WorkCall, connectionId: string) => boolean; release: () => void; pending: Promise<void>; refuse: false | 'network' | 'rejected'; answered: boolean }

async function rig({ mock = false, all = false, mockView = false, prefs }: { mock?: boolean; all?: boolean; mockView?: boolean; prefs?: (ctx: { connectionId: string; find: (key: string) => Promise<{ id: string; parentId: string | null }> }) => Promise<Record<string, unknown>> } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c33r-'))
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
  const listeners = new Set<(change: LocalWorkChange) => void>()
  const settingsListeners = new Set<(state: unknown) => void>()
  const pushSettings = (): void => {
    const state = harness.service.settings()
    for (const listener of [...settingsListeners]) listener(state)
  }
  const runtime = await startRuntime({ userData: dir, localWork: { pageSize: 3 }, onLocalWorkChange: (change) => {
    relayWorkChange({ window: null, change, refreshSpaces: (sourceId) => harness.service.refreshSpaces(sourceId) })
    for (const listener of [...listeners]) listener(change)
  } })
  cleanups.push(() => runtime.close())
  const harness = workHarness({ entries: [localSourceEntry({ invoke: () => runtime.invoke }), ...(mock ? [mockSourceEntry({ state: seedMockState() })] : [])] })
  const connectionId = harness.store.data.connections.find((row) => row.sourceId === 'local')?.id
  if (connectionId === undefined) throw new Error('기본 로컬 연결이 없다')
  let mockId: string | null = null
  if (mock) {
    const added = await harness.service.addConnection({ sourceId: 'mock-jira', token: 'mock_c33_transition-any', replaceId: null })
    if (!added.ok) throw new Error('모의 연결 실패')
    mockId = added.connection.id
  }
  const calls: { connectionId: string; call: WorkCall }[] = []
  const holds: Hold[] = []
  /** 응답 고치기(부분 결과 장면) — 출처 답을 받은 뒤 화면에 주기 전에. */
  let alter: ((call: WorkCall, response: WorkResponse) => WorkResponse) | null = null
  const saved: unknown[] = []
  const find = async (key: string): Promise<{ id: string; parentId: string | null }> => {
    const response = await runtime.invoke({ command: 'work get', flags: {}, args: [key], cwd: os.tmpdir() })
    const result = response.result
    if (!response.ok || typeof result !== 'object' || result === null || !('item' in result) || typeof result.item !== 'object' || result.item === null || !('id' in result.item) || typeof result.item.id !== 'string') throw new Error(`no ${key}`)
    const parentId = 'parentId' in result.item && typeof result.item.parentId === 'string' ? result.item.parentId : null
    return { id: result.item.id, parentId }
  }
  const space = mockView && mockId !== null ? { kind: 'space', connectionId: mockId, spaceKey: 'CORE' } : all ? { kind: 'all' } : { kind: 'space', connectionId, spaceKey: demo }
  Reflect.set(window, 'corral', {
    getUiPrefs: async () => ({ tasksPage: { space, view: 'board', ...(prefs === undefined ? {} : await prefs({ connectionId, find })) } }),
    setUiPrefs: (value: unknown) => { saved.push(value) },
    getWorkSettings: async () => harness.service.settings(),
    onWorkSettings: (listener: (state: unknown) => void) => { settingsListeners.add(listener); return () => { settingsListeners.delete(listener) } },
    onWorkChange: (listener: (change: LocalWorkChange) => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    workRequest: async (request: WorkRequest): Promise<WorkResponse> => {
      calls.push({ connectionId: request.connectionId, call: request.call })
      try {
        // 한 번만 잡는다 — 그 뒤 같은 모양 요청은 그대로 간다.
        const hold = holds.find((entry) => entry.match(request.call, request.connectionId))
        if (hold !== undefined) holds.splice(holds.indexOf(hold), 1)
        if (hold !== undefined && hold.refuse === 'network') return { requestId: request.requestId, connectionId: request.connectionId, ok: false, error: { kind: 'network', message: 'fixture 끊김', status: null } }
        if (hold !== undefined && hold.refuse === 'rejected') return { requestId: request.requestId, connectionId: request.connectionId, ok: false, error: { kind: 'rejected', message: 'fixture 거절', status: 400 } }
        // `answered` — 출처에는 바로 보내고 답만 붙든다(읽기가 쓰기 전 값을 이미 받았다). 아니면 보내기 전에 붙든다.
        if (hold !== undefined && !hold.answered) await hold.pending
        const response = await harness.service.request(request)
        if (hold !== undefined && hold.answered) await hold.pending
        return alter === null ? response : alter(request.call, response)
      } finally {
        pushSettings()
      }
    },
    workActivity: async (query: unknown) => harness.service.activity(query),
  })
  const render = (pageOpen: boolean): void => {
    act(() => root.render(createElement('div', null, createElement(TasksPageInPanel, { open: pageOpen, repos: [], activeRepoRoot: null, shortcut: '⌘I', yieldKeys: false, onClose: () => {}, onOpenSettings: () => {}, onOpenWorktree: () => {} }), createElement(Toaster))))
  }
  render(true)
  await settle(24)
  const outside = async (call: WorkCall): Promise<void> => {
    const response = await localCall(socketPath(dir), rpcRequest({ command: LOCAL_WORK_COMMAND, flags: {}, args: [], cwd: os.tmpdir(), stdin: JSON.stringify({ call, writeId: null }) }))
    if (!response.ok) throw new Error(`바깥 쓰기 실패: ${JSON.stringify(response)}`)
  }
  /** 맞는 첫 요청을 붙든다(`refuse` = 끊김·거절로 답, 출처엔 안 간다). 놓으면 원래대로 간다. */
  const hold = (match: (call: WorkCall, connectionId: string) => boolean, { refuse = false, answered = false }: { refuse?: false | 'network' | 'rejected'; answered?: boolean } = {}): { release: () => Promise<void> } => {
    let release: () => void = () => {}
    const pending = new Promise<void>((resolve) => { release = resolve })
    holds.push({ match, release, pending, refuse, answered })
    return { release: async () => { release(); await settle(24) } }
  }
  /** 서버 필터 읽기(첫 쪽 요청 = 읽기 한 번) — 결과가 쪽보다 크면 같은 필터 + 커서로 이어 받는다(그 쪽 요청은 세지 않는다). */
  const filterCalls = (connection = connectionId): WorkListFilter[] => calls.flatMap((entry) => (entry.connectionId === connection && entry.call.op === 'listItems' && entry.call.filter !== undefined && entry.call.cursor === null ? [entry.call.filter] : []))
  return {
    demo, other, connectionId, mockId, harness, calls, outside, find, hold, render, saved, filterCalls, pushSettings,
    writes: () => calls.flatMap((entry) => (['updateItem', 'changeStatus', 'moveItem', 'archiveItem', 'setParent'].includes(entry.call.op) ? [entry.call] : [])),
    setAlter: (value: typeof alter) => { alter = value },
    lists: () => calls.filter((entry) => entry.call.op === 'listItems').length,
  }
}

const isFilter = ({ text, rootId }: { text?: string; rootId?: string }) => (call: WorkCall): boolean => call.op === 'listItems' && call.filter !== undefined && (text === undefined || call.filter.text === text) && (rootId === undefined || call.filter.rootId === rootId)

function q(selector: string): HTMLElement | null {
  const found = document.querySelector(selector)
  return found instanceof HTMLElement ? found : null
}
function el(selector: string): HTMLElement {
  const found = q(selector)
  if (found === null) throw new Error(`없음: ${selector}`)
  return found
}
function qa(selector: string): HTMLElement[] {
  return [...document.querySelectorAll(selector)].filter((entry): entry is HTMLElement => entry instanceof HTMLElement)
}
function click(target: HTMLElement | string, init: MouseEventInit = {}): void {
  const node = typeof target === 'string' ? el(target) : target
  act(() => { node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init })) })
}
function search(value: string): void {
  const target = el('[data-tasks-search]')
  if (!(target instanceof HTMLInputElement)) throw new Error('검색 칸')
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(target, value)
    target.dispatchEvent(new Event('input', { bubbles: true }))
    target.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
/** 보드에 그려진 카드 키(순서 무관). */
const cards = (): string[] => qa('[data-tasks-board] [data-issue-card]').map((entry) => entry.getAttribute('data-issue-card') ?? '').sort()
/** 부모 필터 메뉴에서 키로 고른다. */
async function pickParent(key: string): Promise<void> {
  if (q('[data-tasks-menu="parent"]') === null) click('[data-filter="parent"]')
  const row = qa('[data-tasks-menu="parent"] [role="menuitemcheckbox"]').find((entry) => entry.textContent?.includes(key) === true)
  if (row === undefined) throw new Error(`부모 선택지 없음: ${key}`)
  click(row)
  await settle()
}
const parentOptions = (): string[] => {
  if (q('[data-tasks-menu="parent"]') === null) click('[data-filter="parent"]')
  const labels = qa('[data-tasks-menu="parent"] [role="menuitemcheckbox"] .tasks-menu-name').map((entry) => entry.textContent ?? '')
  click('[data-filter="parent"]')
  return labels
}
const card = (key: string): HTMLElement => el(`[data-tasks-board] [data-issue-card="${key}"]`)
const columnOf = (key: string): string | null => q(`[data-tasks-board] [data-issue-card="${key}"]`)?.closest('[data-board-column]')?.getAttribute('data-board-column') ?? null
const prioOf = (key: string): string | null => [...(q(`[data-tasks-board] [data-issue-card="${key}"] .tasks-prio`)?.classList ?? [])].find((name) => name.startsWith('prio-')) ?? null
function rightClick(key: string): void {
  act(() => { card(key).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 40, clientY: 60 })) })
}
const subItem = (label: string): HTMLElement => {
  const found = qa('[data-context-submenu] [data-menu-action]').find((entry) => entry.textContent === label)
  if (found === undefined) throw new Error(`서브메뉴 없음: ${label}`)
  return found
}
const bulkItem = (label: string): HTMLElement => {
  const found = qa('[data-bulk-menu] [data-menu-action]').find((entry) => entry.textContent === label)
  if (found === undefined) throw new Error(`막대 행 없음: ${label}`)
  return found
}
const bulkLabels = (): string[] => qa('[data-bulk-menu] [data-menu-action]').map((entry) => entry.textContent ?? '')
const mouse = (target: EventTarget, name: string, x = 120, y = 300): void => {
  act(() => { target.dispatchEvent(new MouseEvent(name, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y })) })
}
/** 실제 끌기 — 카드 mousedown → 문턱 넘는 move(놓을 영역은 elementFromPoint) → mouseup. */
async function dragTo({ key, zone }: { key: string; zone: string }): Promise<void> {
  const target = el(`[data-drop-zone="${zone}"]`)
  const spy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(target)
  mouse(card(key), 'mousedown', 10, 10)
  mouse(target, 'mousemove')
  await settle()
  mouse(target, 'mouseup')
  await settle()
  spy.mockRestore()
}
const pressKey = (init: KeyboardEventInit): void => {
  const target = document.activeElement ?? document.body
  act(() => { target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })) })
}
const focusedKey = (): string | null => {
  const active = document.activeElement
  return active instanceof HTMLElement ? (active.getAttribute('data-issue-card') ?? active.getAttribute('data-issue-row')) : null
}

/** 수 자리 전부 — 보드 칸·띠·레인 머리·백로그·리스트 그룹. 값과 「받은 것」 표기. */
const counts = (): { value: string; partial: boolean }[] => qa('[data-count]').map((entry) => ({ value: entry.getAttribute('data-count') ?? '', partial: entry.hasAttribute('data-count-partial') }))

describe('C7 본문 검색 — 로컬', () => {
  it('받아 둔 쪽 밖의 본문 일치가 나온다 · 찾는 중 표지 · 지우면 요청 없이 받아 둔 목록(쪽·「더 불러오기」 그대로)', async () => {
    const r = await rig()
    expect(cards()).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-3'])
    expect(q('[data-tasks-more]')).not.toBeNull()
    const held = r.hold(isFilter({ text: 'zebra' }))
    search('zebra')
    await settle()
    // 디바운스·답 전 — 찾는 중 + 받아 둔 행의 키·제목 거르기(본문만 맞는 행은 아직 없다).
    expect(q('[data-server-searching]')).not.toBeNull()
    expect(cards()).toEqual([])
    await wait(SEARCH_DEBOUNCE_MS + 30)
    expect(r.filterCalls()).toEqual([{ text: 'zebra' }])
    await held.release()
    expect(cards()).toEqual(['DEMO-4', 'DEMO-6'])
    expect(q('[data-server-searching]')).toBeNull()
    // 끝까지 받은 결과 — 「더 불러오기」 없음.
    expect(q('[data-tasks-more]')).toBeNull()
    const lists = r.lists()
    search('')
    await wait(SEARCH_DEBOUNCE_MS + 30)
    await settle()
    expect(r.lists()).toBe(lists)
    expect(cards()).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-3'])
    expect(q('[data-tasks-more]')).not.toBeNull()
  })

  it('키 모양 검색은 기존 경로(서버 필터 요청 0)', async () => {
    const r = await rig()
    search('DEMO-3')
    await searched()
    expect(r.filterCalls()).toEqual([])
    expect(r.calls.some((entry) => entry.call.op === 'findByKey')).toBe(true)
  })

  it('「전체」 보기 — 스페이스마다 같은 규칙(각 스페이스에 필터 요청, 결과 합침)', async () => {
    const r = await rig({ all: true })
    search('zebra')
    await searched()
    const sent = r.calls.flatMap((entry) => (entry.call.op === 'listItems' && entry.call.filter !== undefined ? [entry.call.spaceKey] : []))
    expect([...new Set(sent)].sort()).toEqual([r.demo, r.other].sort())
    expect(cards()).toEqual(['DEMO-4', 'DEMO-6', 'OTHER-1'])
  })

  it('막힌 출처(모의) — 받아 둔 행의 키·제목 거르기 + 필터 줄 이유 1줄 + 그 출처로 간 필터 요청 0', async () => {
    const r = await rig({ mock: true, mockView: true })
    const mockId = r.mockId
    if (mockId === null) throw new Error('모의 연결')
    const before = cards()
    expect(before.length).toBeGreaterThan(0)
    search('결제')
    await searched()
    expect(r.filterCalls(mockId)).toEqual([])
    expect(qa(`[data-server-blocked="${mockId}"]`)).toHaveLength(1)
    expect(el(`[data-server-blocked="${mockId}"]`).textContent).toContain('본문 검색')
    // 받아 둔 행 중 제목에 「결제」 가 든 카드만.
    for (const key of cards()) expect(el(`[data-tasks-board] [data-issue-card="${key}"]`).textContent).toContain('결제')
  })
})

describe('C8 아래 전체', () => {
  it('X 를 고르고 아래 전체 → 손자 포함 서버 결과 · 직계로 바꾸면 요청 없이 직계만 · 갈래는 설정에 저장 · 필터 지우기는 직계로', async () => {
    const r = await rig()
    await pickParent('DEMO-1')
    expect(cards()).toEqual(['DEMO-2'])
    click('[data-scope="subtree"]')
    await searched()
    expect(r.filterCalls()).toEqual([{ rootId: (await r.find('DEMO-1')).id }])
    expect(cards()).toEqual(['DEMO-2', 'DEMO-3', 'DEMO-4', 'DEMO-5', 'DEMO-6', 'DEMO-7'])
    expect(r.saved.at(-1)).toMatchObject({ tasksPage: { filters: { parentScope: 'subtree' } } })
    const lists = r.lists()
    click('[data-scope="direct"]')
    await searched()
    expect(r.lists()).toBe(lists)
    expect(cards()).toEqual(['DEMO-2'])
    expect(JSON.stringify(r.saved.at(-1))).not.toContain('parentScope')
    click('[data-scope="subtree"]')
    await searched()
    click('[data-clear-filters]')
    await settle()
    expect(JSON.stringify(r.saved.at(-1))).not.toContain('parentScope')
    expect(q('[data-parent-scope]')).toBeNull()
  })

  it('저장된 갈래(아래 전체)로 다시 열면 복원 — 곧바로 서버 결과', async () => {
    const r = await rig({ prefs: async ({ connectionId, find }) => ({ filters: { parent: `${connectionId}::${(await find('DEMO-1')).id}`, parentScope: 'subtree' } }) })
    await searched()
    const x = (await r.find('DEMO-1')).id
    expect(q('[data-parent-scope="subtree"]')).not.toBeNull()
    expect(r.filterCalls().map((filter) => filter.rootId)).toEqual([x])
    expect(cards()).toEqual(['DEMO-2', 'DEMO-3', 'DEMO-4', 'DEMO-5', 'DEMO-6', 'DEMO-7'])
  })

  it('결과 0건 — 「스페이스가 비었다」 가 아니라 검색 원인', async () => {
    await rig()
    search('없는말zz')
    await searched()
    expect(cards()).toEqual([])
    expect(q('[data-tasks-empty]')?.getAttribute('data-tasks-empty')).not.toBe('space')
  })

  it('막힌 출처(모의)의 부모 — 갈래 흐림 + 이유, 눌러도 요청 0(직계 그대로)', async () => {
    const r = await rig({ mock: true, mockView: true })
    const mockId = r.mockId
    if (mockId === null) throw new Error('모의 연결')
    const options = parentOptions()
    expect(options.length).toBeGreaterThan(0)
    click('[data-filter="parent"]')
    const first = qa('[data-tasks-menu="parent"] [role="menuitemcheckbox"]')[0]
    if (first === undefined) throw new Error('부모 선택지')
    click(first)
    await settle()
    const button = el('[data-scope="subtree"]')
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(q('[data-scope-blocked]')?.textContent).toContain('아래 전체')
    click(button)
    await searched()
    expect(r.filterCalls(mockId)).toEqual([])
    expect(q('[data-parent-scope="direct"]')).not.toBeNull()
  })
})

describe('C9·C10 정확한 수 · 부분 집합 표기', () => {
  it('받은 쪽만(다음 쪽 남음) — 보드 칸·띠 수 전부 「받은 것」 · 아래 전체를 끝까지 받으면 수 자리 전부 정확(표기 0), X 레인 진행 = 직계 자식 전부 기준', async () => {
    const r = await rig({ prefs: async () => ({ swimlane: 'parent' }) })
    const partialBefore = counts()
    expect(partialBefore.length).toBeGreaterThan(0)
    expect(partialBefore.every((entry) => entry.partial)).toBe(true)
    await pickParent('DEMO-1')
    click('[data-scope="subtree"]')
    await searched()
    expect(r.filterCalls()).toHaveLength(1)
    const after = counts()
    expect(after.length).toBeGreaterThan(0)
    expect(after.filter((entry) => entry.partial)).toEqual([])
    // X(DEMO-1) 레인 — 직계 자식 2·4·5·7 중 완료 1(Eps). 첫 쪽엔 2 하나뿐이었다.
    const lane = el(`[data-board-lane$="${(await r.find('DEMO-1')).id}"]`)
    expect(lane.querySelector('[data-lane-progress]')?.getAttribute('data-lane-progress')).toBe('1/4')
    expect(lane.querySelector('[data-lane-progress]')?.textContent).not.toContain('받은 것')
    // 레인 머리 수 = 그 레인 카드 수(4), 칸 수 합 = 결과 행 수.
    expect(lane.querySelector('.tasks-lane-head [data-count]')?.getAttribute('data-count')).toBe('4')
    const bands = qa('[data-tasks-board] [data-board-lane] .tasks-band-count')
    expect(bands.length).toBeGreaterThan(0)
    // 카드 진행 — Y(DEMO-2) 의 자식 3·6 둘 다 결과 안(정확).
    const beta = el('[data-tasks-board] [data-issue-card="DEMO-2"]')
    expect(beta.querySelector('[data-issue-progress]')?.textContent).toContain('0/2')
    expect(beta.querySelector('[data-issue-progress]')?.hasAttribute('data-progress-partial')).toBe(false)
  })

  it('보드 칸·띠 수 = 결과 중 그 자리 행 수(아래 전체 · 묶기 없음)', async () => {
    const r = await rig()
    await pickParent('DEMO-1')
    click('[data-scope="subtree"]')
    await searched()
    expect(r.filterCalls()).toHaveLength(1)
    const columns = qa('[data-tasks-board] [data-board-column]').map((column) => ({ id: column.getAttribute('data-board-column'), count: column.querySelector('[data-count]')?.getAttribute('data-count'), cards: column.querySelectorAll('[data-issue-card]').length }))
    for (const column of columns) expect(Number(column.count)).toBe(column.cards)
    expect(columns.find((column) => column.id === 'st:done')?.count).toBe('1')
    expect(columns.find((column) => column.id === 'st:todo')?.count).toBe('5')
    const band = (id: string): string | null => q(`[data-board-band="${id}"] .tasks-band-count`)?.getAttribute('data-count') ?? null
    expect([band('todo'), band('done')]).toEqual(['5', '1'])
    expect(counts().some((entry) => entry.partial)).toBe(false)
    // 백로그·리스트 — 수 자리 합 = 결과 행 수 6, 표기 0.
    for (const view of ['backlog', 'list']) {
      click(`[data-tasks-view-tab="${view}"]`)
      await settle()
      expect(counts().length, view).toBeGreaterThan(0)
      expect(counts().some((entry) => entry.partial), view).toBe(false)
    }
    expect(qa('[data-tasks-list] [data-count], [data-tasks-view="list"] .tasks-group [data-count]').reduce((sum, entry) => sum + Number(entry.getAttribute('data-count')), 0)).toBe(6)
  })

  it('결과가 상한·출처에서 잘리면 — 수 자리 전부 「받은 것」 + 필터 줄 「앞 N건만」 + 백로그·리스트도', async () => {
    const r = await rig()
    r.setAlter((call, response) => (call.op === 'listItems' && call.filter !== undefined && response.ok && response.result.op === 'listItems' ? { ...response, result: { ...response.result, truncated: true } } : response))
    search('zebra')
    await searched()
    expect(cards()).toEqual(['DEMO-4', 'DEMO-6'])
    expect(el('[data-server-partial]').textContent).toContain('앞 2건만')
    expect(counts().length).toBeGreaterThan(0)
    expect(counts().every((entry) => entry.partial)).toBe(true)
    expect(q('[data-tasks-more="capped"]')).not.toBeNull()
    click('[data-tasks-view-tab="backlog"]')
    await settle()
    expect(counts().length).toBeGreaterThan(0)
    expect(counts().every((entry) => entry.partial)).toBe(true)
    click('[data-tasks-view-tab="list"]')
    await settle()
    expect(counts().length).toBeGreaterThan(0)
    expect(counts().every((entry) => entry.partial)).toBe(true)
  })
})

describe('C11 순서·늦은 답', () => {
  it('① 「zeb」 답이 「zebra 본」 답 뒤에 와도 화면은 「zebra 본」 결과', async () => {
    const r = await rig()
    const early = r.hold(isFilter({ text: 'zeb' }))
    search('zeb')
    await wait(SEARCH_DEBOUNCE_MS + 30)
    search('zebra 본')
    await searched()
    expect(cards()).toEqual(['DEMO-4'])
    await early.release()
    expect(cards()).toEqual(['DEMO-4'])
    expect(r.filterCalls().map((filter) => filter.text)).toEqual(['zeb', 'zebra 본'])
  })

  it('② 답 오기 전 검색어 지움 → 늦은 답이 받아 둔 목록을 덮지 않음', async () => {
    const r = await rig()
    const late = r.hold(isFilter({ text: 'zebra' }))
    search('zebra')
    await wait(SEARCH_DEBOUNCE_MS + 30)
    search('')
    await settle()
    await late.release()
    expect(cards()).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-3'])
    expect(r.filterCalls()).toHaveLength(1)
  })

  it('③ 아래 전체 X→Y 바꿈 중 X 답 늦게 → Y 결과', async () => {
    const r = await rig()
    const x = (await r.find('DEMO-1')).id
    const late = r.hold(isFilter({ rootId: x }))
    await pickParent('DEMO-1')
    click('[data-scope="subtree"]')
    await wait(SEARCH_DEBOUNCE_MS + 30)
    await pickParent('DEMO-2')
    await searched()
    expect(cards()).toEqual(['DEMO-3', 'DEMO-6'])
    await late.release()
    expect(cards()).toEqual(['DEMO-3', 'DEMO-6'])
  })

  it('④ 서버 필터 요청 실패 → 「결과 없음」 이 아니라 오류 안내, 받아 둔 행 거르기 유지', async () => {
    const r = await rig()
    r.hold(isFilter({ text: 'Gamma' }), { refuse: 'network' })
    search('Gamma')
    await searched()
    expect(r.filterCalls()).toEqual([{ text: 'Gamma' }])
    expect(q('[data-server-error]')).not.toBeNull()
    expect(cards()).toEqual(['DEMO-3'])
    expect(q('[data-tasks-empty]')).toBeNull()
  })

  it('⑤ 스페이스 바꿈 중 답 → 버림(새 스페이스 화면에 섞이지 않는다)', async () => {
    const r = await rig()
    const late = r.hold(isFilter({ text: 'zebra' }))
    search('zebra')
    await wait(SEARCH_DEBOUNCE_MS + 30)
    click('[data-space-switch]')
    click(`[data-space-row="${r.other}"]`)
    await searched()
    expect(cards()).toEqual(['OTHER-1'])
    await late.release()
    expect(cards()).toEqual(['OTHER-1'])
  })
})

describe('C12 실시간 반영', () => {
  it('서버 필터 스페이스에 바깥 신호 → 조용히 다시 읽어 새로 맞는 작업이 나타나고 더는 안 맞는 작업이 빠진다', async () => {
    const r = await rig()
    search('zebra')
    await searched()
    expect(cards()).toEqual(['DEMO-4', 'DEMO-6'])
    const theta = await r.find('DEMO-8')
    const zeta = await r.find('DEMO-6')
    await r.outside({ op: 'updateItem', itemId: theta.id, fields: { body: '새 zebra' }, ifVersion: null })
    await settle(24)
    expect(cards()).toEqual(['DEMO-4', 'DEMO-6', 'DEMO-8'])
    await r.outside({ op: 'updateItem', itemId: zeta.id, fields: { body: '없음' }, ifVersion: null })
    await settle(24)
    expect(cards()).toEqual(['DEMO-4', 'DEMO-8'])
    expect(q('[data-server-searching]')).toBeNull()
  })

  it('읽는 중 온 신호는 한 번 더 읽는다 — 마지막 화면 = 마지막 서버 값', async () => {
    const r = await rig()
    search('zebra')
    await searched()
    const before = r.filterCalls().length
    const theta = await r.find('DEMO-8')
    const held = r.hold(isFilter({ text: 'zebra' }))
    await r.outside({ op: 'updateItem', itemId: theta.id, fields: { title: 'Theta 1' }, ifVersion: null })
    await settle(8)
    await r.outside({ op: 'updateItem', itemId: theta.id, fields: { body: 'zebra 나중' }, ifVersion: null })
    await settle(24)
    await held.release()
    expect(r.filterCalls().length).toBeGreaterThanOrEqual(before + 2)
    expect(cards()).toEqual(['DEMO-4', 'DEMO-6', 'DEMO-8'])
  })

  it('요청 없이 상태가 오간 장면 — 바깥 신호 → 필터 끔 → 다시 켬: 결과가 맞고 찾는 중 표지가 남지 않는다', async () => {
    const r = await rig()
    search('zebra')
    await searched()
    const theta = await r.find('DEMO-8')
    await r.outside({ op: 'updateItem', itemId: theta.id, fields: { body: 'zebra 바깥 쓰기' }, ifVersion: null })
    await settle(2)
    search('')
    await settle(24)
    expect(cards()).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-3'])
    search('zebra')
    await searched()
    expect(cards()).toEqual(['DEMO-4', 'DEMO-6', 'DEMO-8'])
    expect(q('[data-server-searching]')).toBeNull()
  })

  it('서버 필터가 꺼진 스페이스는 받아 둔 목록 다시 읽기 그대로(필터 요청 0)', async () => {
    const r = await rig()
    const gamma = await r.find('DEMO-3')
    const lists = r.lists()
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'Gamma 2' }, ifVersion: null })
    await settle(24)
    expect(r.lists()).toBeGreaterThan(lists)
    expect(r.filterCalls()).toEqual([])
    expect(el('[data-tasks-board] [data-issue-card="DEMO-3"]').textContent).toContain('Gamma 2')
  })
})

describe('C13 서버 결과 행 쓰기', () => {
  it('결과에만 있는 행 상태 바꾸기 — 낙관 반영, 늦은 다시 읽기 답이 그 뒤 낙관 값을 덮지 않음, 실패하면 복원', async () => {
    const r = await rig()
    search('zebra')
    await searched()
    const column = (key: string): string | null => q(`[data-tasks-board] [data-issue-card="${key}"]`)?.closest('[data-board-column]')?.getAttribute('data-board-column') ?? null
    expect(column('DEMO-4')).toBe('st:todo')
    // 다시 읽기를 붙든 채(바깥 신호) 상태를 바꾼다 — 늦게 온 다시 읽기 답(쓰기 전 값)이 낙관 칸을 덮지 않는다.
    const reread = r.hold(isFilter({ text: 'zebra' }))
    const theta = await r.find('DEMO-8')
    await r.outside({ op: 'updateItem', itemId: theta.id, fields: { title: 'Theta x' }, ifVersion: null })
    await settle(8)
    const write = r.hold((call) => call.op === 'changeStatus')
    click('[data-tasks-board] [data-issue-card="DEMO-4"]')
    await settle()
    click('[data-issue-status]')
    click('[data-status-row="in_progress"]')
    await settle()
    expect(column('DEMO-4')).toBe('st:in_progress')
    await reread.release()
    expect(column('DEMO-4')).toBe('st:in_progress')
    await write.release()
    expect(column('DEMO-4')).toBe('st:in_progress')
    // 실패 — 낙관 칸이 원래 칸으로 돌아온다.
    r.hold((call) => call.op === 'changeStatus', { refuse: 'network' })
    click('[data-issue-status]')
    click('[data-status-row="done"]')
    await settle(24)
    expect(column('DEMO-4')).toBe('st:in_progress')
  })

  it('보관(쓰기로 필터에서 벗어남) — 우클릭 보관 뒤 조용한 다시 읽기에서 결과에서 빠진다(받아 둔 행과 같은 시점)', async () => {
    const r = await rig()
    search('zebra')
    await searched()
    const reads = r.filterCalls().length
    const card = el('[data-tasks-board] [data-issue-card="DEMO-4"]')
    act(() => { card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 40, clientY: 60 })) })
    await settle()
    click('[data-context-menu] [data-menu-action="archive"]')
    await settle(24)
    expect(r.calls.some((entry) => entry.call.op === 'archiveItem')).toBe(true)
    expect(r.filterCalls().length).toBe(reads + 1)
    expect(cards()).toEqual(['DEMO-6'])
  })
})

describe('C13 서버 결과 전용 행 쓰기 — 장면별(DEMO-4·6 은 받아 둔 쪽 밖)', () => {
  const zebra = async () => {
    const r = await rig()
    expect(cards()).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-3'])
    search('zebra')
    await searched()
    expect(cards()).toEqual(['DEMO-4', 'DEMO-6'])
    return r
  }

  it('보드 끌기로 상태 바꾸기 → changeStatus 1 · 낙관 칸 · 확정 뒤 그대로', async () => {
    const r = await zebra()
    const delta = await r.find('DEMO-4')
    const held = r.hold((call) => call.op === 'changeStatus')
    await dragTo({ key: 'DEMO-4', zone: 'col:st:in_progress' })
    expect(columnOf('DEMO-4')).toBe('st:in_progress')
    await held.release()
    expect(r.writes()).toEqual([expect.objectContaining({ op: 'changeStatus', itemId: delta.id, statusKey: 'in_progress' })])
    expect(columnOf('DEMO-4')).toBe('st:in_progress')
  })

  it('우선순위 바꾸기(메뉴) → updateItem 1 · 낙관 반영 · 되돌리기(토스트) → 이전 값으로 updateItem, 화면도 이전 값', async () => {
    const r = await zebra()
    const delta = await r.find('DEMO-4')
    const before = prioOf('DEMO-4')
    rightClick('DEMO-4')
    click('[data-context-menu] [data-menu-action="menu:priority"]')
    click(subItem('높음'))
    await settle(24)
    expect(prioOf('DEMO-4')).toBe('prio-high')
    expect(r.writes()).toEqual([{ op: 'updateItem', itemId: delta.id, fields: { priority: 'high' }, ifVersion: null }])
    click('[data-toast-undo]')
    await settle(24)
    expect(r.writes()).toHaveLength(2)
    expect(r.writes()[1]).toMatchObject({ op: 'updateItem', itemId: delta.id })
    expect(prioOf('DEMO-4')).toBe(before)
    expect(cards()).toEqual(['DEMO-4', 'DEMO-6'])
  })

  it('우선순위 쓰기 실패 → 낙관 값이 원래 값으로 복원', async () => {
    const r = await zebra()
    const before = prioOf('DEMO-4')
    r.hold((call) => call.op === 'updateItem', { refuse: 'rejected' })
    rightClick('DEMO-4')
    click('[data-context-menu] [data-menu-action="menu:priority"]')
    click(subItem('가장 높음'))
    await settle(24)
    expect(r.calls.some((entry) => entry.call.op === 'updateItem')).toBe(true)
    expect(prioOf('DEMO-4')).toBe(before)
    expect(prioOf('DEMO-4')).not.toBe('prio-highest')
  })

  it('부모 바꾸기(메뉴 → 부모 피커) → 받아 둔 후보(DEMO-2) 로 쓰기 · 결과에 그대로 남는다(본문 일치는 그대로)', async () => {
    const r = await zebra()
    const delta = await r.find('DEMO-4')
    const beta = await r.find('DEMO-2')
    rightClick('DEMO-4')
    click('[data-context-menu] [data-menu-action="menu:parent"]')
    await settle()
    click('[data-parent-picker="DEMO-4"] [data-parent-pick="DEMO-2"]')
    await settle(24)
    const parentWrites = r.writes().filter((call) => call.op !== 'changeStatus')
    expect(parentWrites).toHaveLength(1)
    expect(JSON.stringify(parentWrites[0])).toContain(delta.id)
    expect(JSON.stringify(parentWrites[0])).toContain(beta.id)
    expect(cards()).toEqual(['DEMO-4', 'DEMO-6'])
    const stored = await r.find('DEMO-4')
    expect(stored.parentId).toBe(beta.id)
  })

  it('일괄 우선순위(CORR-31) — 결과 전용 두 행 → updateItem 2 · 둘 다 낙관 반영', async () => {
    const r = await zebra()
    const ids = [(await r.find('DEMO-4')).id, (await r.find('DEMO-6')).id]
    click(card('DEMO-4'), { metaKey: true })
    click(card('DEMO-6'), { metaKey: true })
    await settle()
    expect(q('[data-bulk-count]')?.getAttribute('data-bulk-count')).toBe('2')
    click('[data-bulk-action="priority"]')
    click(bulkItem('높음'))
    await settle(24)
    expect(r.writes().map((call) => (call.op === 'updateItem' ? [call.itemId, call.fields.priority] : null)).sort()).toEqual(ids.map((id) => [id, 'high']).sort())
    expect([prioOf('DEMO-4'), prioOf('DEMO-6')]).toEqual(['prio-high', 'prio-high'])
  })

  it('늦은 서버 필터 다시 읽기 답(쓰기 전 값)이 그 뒤 우선순위 낙관 값을 덮지 않음', async () => {
    const r = await zebra()
    const reread = r.hold(isFilter({ text: 'zebra' }))
    const theta = await r.find('DEMO-8')
    await r.outside({ op: 'updateItem', itemId: theta.id, fields: { title: 'Theta y' }, ifVersion: null })
    await settle(8)
    const write = r.hold((call) => call.op === 'updateItem')
    rightClick('DEMO-6')
    click('[data-context-menu] [data-menu-action="menu:priority"]')
    click(subItem('높음'))
    await settle()
    expect(prioOf('DEMO-6')).toBe('prio-high')
    await reread.release()
    expect(prioOf('DEMO-6')).toBe('prio-high')
    await write.release()
    expect(prioOf('DEMO-6')).toBe('prio-high')
  })
})

describe('C14 선택·키보드·후보 보존', () => {
  it('서버 필터로 보이지 않게 된 uid 는 선택에서 빠지고 남은 선택은 유지 · 부모 필터 선택지·일괄 부모 후보·상세 부모 피커 후보는 전후가 같다', async () => {
    const r = await rig()
    const optionsBefore = parentOptions()
    // 상세 부모 피커 후보(DEMO-3) — 받아 둔 목록 기준.
    click('[data-tasks-board] [data-issue-card="DEMO-3"]')
    await settle()
    click('[data-parent-change]')
    const pickerBefore = qa('[data-parent-picker="DEMO-3"] [role="option"]').map((entry) => entry.textContent ?? '')
    click('[data-parent-change]')
    // 다중 선택 DEMO-1·DEMO-2 → 일괄 부모 후보.
    click('[data-tasks-board] [data-issue-card="DEMO-1"]', { metaKey: true })
    click('[data-tasks-board] [data-issue-card="DEMO-2"]', { metaKey: true })
    await settle()
    expect(qa('[data-multi-selected]').map((entry) => entry.getAttribute('data-issue-card')).sort()).toEqual(['DEMO-1', 'DEMO-2'])
    click('[data-bulk-action="parent"]')
    const bulkBefore = qa('[data-bulk-menu] [data-menu-action]').map((entry) => entry.textContent ?? '')
    click('[data-bulk-action="parent"]')
    await settle()
    // 아래 전체(X=DEMO-1) — DEMO-1 은 결과에 없다(루트 제외) → 선택에서 빠지고 DEMO-2 는 남는다.
    await pickParent('DEMO-1')
    click('[data-scope="subtree"]')
    await searched()
    expect(r.filterCalls()).toHaveLength(1)
    expect(qa('[data-multi-selected]').map((entry) => entry.getAttribute('data-issue-card'))).toEqual(['DEMO-2'])
    expect(parentOptions()).toEqual(optionsBefore)
    // 일괄 부모 후보 — 대상이 DEMO-2 하나로 줄었으니 같은 대상으로 견줄 수 있게 필터 전 후보에서 DEMO-1 대상 몫을 다시 뜬다.
    // 대상이 DEMO-2 하나로 줄어 후보가 달라질 수 있다 — 같은 대상의 전후 비교는 아래 「일괄 부모 후보 전후 같음」 시험.
    expect(bulkBefore.length).toBeGreaterThan(0)
    // 상세 부모 피커 — 결과에만 있는 행(DEMO-6)이 후보로 늘지 않는다(받아 둔 목록 그대로).
    click('[data-tasks-board] [data-issue-card="DEMO-3"]')
    await settle()
    click('[data-parent-change]')
    expect(qa('[data-parent-picker="DEMO-3"] [role="option"]').map((entry) => entry.textContent ?? '')).toEqual(pickerBefore)
  })

  it('일괄 부모 후보 — 같은 선택(DEMO-2·3, 둘 다 결과 안)에서 서버 필터 전후 목록이 같다', async () => {
    const r = await rig()
    click(card('DEMO-2'), { metaKey: true })
    click(card('DEMO-3'), { metaKey: true })
    await settle()
    click('[data-bulk-action="parent"]')
    const before = bulkLabels()
    click('[data-bulk-action="parent"]')
    await settle()
    expect(before.length).toBeGreaterThan(1)
    await pickParent('DEMO-1')
    click('[data-scope="subtree"]')
    await searched()
    expect(r.filterCalls()).toHaveLength(1)
    // 결과에만 있는 행(DEMO-4·6·7)이 화면에 생겼다 — 그래도 후보는 받아 둔 목록 그대로.
    expect(cards()).toContain('DEMO-6')
    expect(qa('[data-multi-selected]').map((entry) => entry.getAttribute('data-issue-card')).sort()).toEqual(['DEMO-2', 'DEMO-3'])
    click('[data-bulk-action="parent"]')
    expect(bulkLabels()).toEqual(before)
  })

  it('상세 부모 피커 후보·부모 필터 선택지 — 본문 검색 전후 목록이 같다(결과 전용 행 DEMO-4·6 이 늘지 않는다)', async () => {
    const r = await rig()
    const options = parentOptions()
    click(card('DEMO-3'))
    await settle()
    click('[data-parent-change]')
    const picker = qa('[data-parent-picker="DEMO-3"] [data-parent-pick]').map((entry) => entry.getAttribute('data-parent-pick'))
    click('[data-parent-change]')
    expect(picker.length).toBeGreaterThan(1)
    search('zebra 꼬리')
    await searched()
    expect(r.filterCalls()).toEqual([{ text: 'zebra 꼬리' }])
    expect(cards()).toEqual(['DEMO-6'])
    expect(parentOptions()).toEqual(options)
    // 열린 상세(DEMO-3)는 결과 밖이어도 상세 피커 후보는 받아 둔 목록 기준 그대로.
    if (q('[data-issue-detail="DEMO-3"]') === null) {
      search('')
      await searched()
      click(card('DEMO-3'))
      await settle()
    }
    click('[data-parent-change]')
    expect(qa('[data-parent-picker="DEMO-3"] [data-parent-pick]').map((entry) => entry.getAttribute('data-parent-pick'))).toEqual(picker)
  })

  it('J/K — 서버 필터로 행이 바뀐 뒤 이동은 보이는 행 순서(결과 전용 행 포함)', async () => {
    vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {})
    const r = await rig({ prefs: async () => ({ view: 'backlog' }) })
    await pickParent('DEMO-1')
    click('[data-scope="subtree"]')
    await searched()
    expect(r.filterCalls()).toHaveLength(1)
    // 부모 필터 메뉴가 열려 있으면 키 이동은 쉰다 — 닫고 시작한다.
    if (q('[data-tasks-menu="parent"]') !== null) click('[data-filter="parent"]')
    expect(q('[data-tasks-menu]')).toBeNull()
    const order = qa('[data-tasks-backlog] [data-issue-row]').map((entry) => entry.getAttribute('data-issue-row'))
    expect([...order].sort()).toEqual(['DEMO-2', 'DEMO-3', 'DEMO-4', 'DEMO-5', 'DEMO-6', 'DEMO-7'])
    const first = el(`[data-tasks-backlog] [data-issue-row="${order[0]}"]`)
    act(() => first.focus())
    const visited = [focusedKey()]
    for (let index = 1; index < order.length; index += 1) {
      pressKey({ key: 'j', code: 'KeyJ' })
      visited.push(focusedKey())
    }
    expect(visited).toEqual(order)
    const back = [focusedKey()]
    for (let index = 1; index < order.length; index += 1) {
      pressKey({ key: 'k', code: 'KeyK' })
      back.push(focusedKey())
    }
    expect(back).toEqual([...order].reverse())
  })
})

describe('리뷰 r1 수정 — 화면', () => {
  /** 필터 답을 n 건으로 늘린다(받은 첫 항목을 본뜬 가짜 작업) — 커서 끝 · 출처는 자르지 않음. */
  const inflate = (n: number) => (call: WorkCall, response: WorkResponse): WorkResponse => {
    if (call.op !== 'listItems' || call.filter === undefined || !response.ok || response.result.op !== 'listItems') return response
    const model = response.result.items[0]
    if (model === undefined) return response
    const items = Array.from({ length: n }, (_, index) => ({ ...model, id: `gk1-${index}`, key: `DEMO-${1000 + index}`, title: `넘침 ${index}`, rank: `r${String(index).padStart(4, '0')}` }))
    return { ...response, result: { ...response.result, items, nextCursor: null, truncated: false } }
  }

  it('GK1 — 한 답이 상한(500)을 넘긴 끝 쪽(501·커서 끝·truncated false) → 수 자리 전부 부분 표기 + 「앞 500건만」', async () => {
    const r = await rig()
    r.setAlter(inflate(501))
    search('zebra')
    await searched()
    expect(qa('[data-tasks-board] [data-issue-card]')).toHaveLength(500)
    expect(el('[data-server-partial]').textContent).toContain('앞 500건만')
    // 「더 불러오기」 자리도 부분 결과 이유(리뷰 r2 m26).
    expect(el('[data-tasks-more="capped"]').getAttribute('title')).toBe(SERVER_PARTIAL)
    expect(counts().length).toBeGreaterThan(0)
    expect(counts().every((entry) => entry.partial)).toBe(true)
  })

  it('GK1 — 정확히 500건·커서 끝은 완전한 결과(표기 0 · 안내 0)', async () => {
    const r = await rig()
    r.setAlter(inflate(500))
    search('zebra')
    await searched()
    expect(qa('[data-tasks-board] [data-issue-card]')).toHaveLength(500)
    expect(q('[data-server-partial]')).toBeNull()
    expect(counts().some((entry) => entry.partial)).toBe(false)
  })

  it('GK3 — 검색어를 바꾸면 옛 읽기의 다음 쪽 요청이 나가지 않는다', async () => {
    const r = await rig()
    // 「a」 = 7건(쪽 3) — 쪽 3개. 둘째 쪽을 붙든 채 검색어를 바꾼다.
    const second = r.hold((call) => isFilter({ text: 'a' })(call) && call.op === 'listItems' && call.cursor !== null)
    search('a')
    await searched()
    const pagesOfA = (): number => r.calls.filter((entry) => entry.call.op === 'listItems' && entry.call.filter?.text === 'a' && entry.call.cursor !== null).length
    expect(pagesOfA()).toBe(1)
    search('zebra')
    await searched()
    await second.release()
    await settle(24)
    expect(pagesOfA()).toBe(1)
    expect(cards()).toEqual(['DEMO-4', 'DEMO-6'])
  })

  it('SC4 M14 — 바깥 신호로 조용히 다시 읽다 실패하면 보이던 결과 그대로(오류 안내 0 · 받아 둔 목록으로 돌아가지 않음)', async () => {
    const r = await rig()
    search('zebra')
    await searched()
    expect(cards()).toEqual(['DEMO-4', 'DEMO-6'])
    const reads = r.filterCalls().length
    r.hold(isFilter({ text: 'zebra' }), { refuse: 'network' })
    const theta = await r.find('DEMO-8')
    await r.outside({ op: 'updateItem', itemId: theta.id, fields: { title: 'Theta m14' }, ifVersion: null })
    await settle(24)
    expect(r.filterCalls().length).toBe(reads + 1)
    expect(cards()).toEqual(['DEMO-4', 'DEMO-6'])
    expect(q('[data-server-error]')).toBeNull()
  })

  it('SC4 M7 — 「전체」 보기: 서버 결과 스페이스(받아 둔 쪽이 남음) 옆 막힌 출처 스페이스의 「더 불러오기」 는 그 막힌 스페이스 쪽을 받는다', async () => {
    const r = await rig({ mock: true, all: true })
    const mockId = r.mockId
    if (mockId === null) throw new Error('모의 연결')
    search('zebra')
    await searched()
    expect(r.filterCalls().length).toBeGreaterThan(0)
    const before = r.calls.length
    click('[data-tasks-more-button]')
    await settle(24)
    const more = r.calls.slice(before).filter((entry) => entry.call.op === 'listItems' && entry.call.filter === undefined && entry.call.cursor !== null)
    expect(more.map((entry) => entry.connectionId)).toEqual([mockId])
  })

  it('SC7 — 다른 스페이스 일부 읽기가 끝나도, 그 전에 시작한 서버 필터 읽기의 답이 미확인 쓰기의 낙관 값을 지우지 않는다', async () => {
    const r = await rig({ all: true })
    search('zebra')
    await searched()
    expect(cards()).toEqual(['DEMO-4', 'DEMO-6', 'OTHER-1'])
    // A — DEMO 서버 필터 다시 읽기(바깥 신호)를 붙든다.
    const a = r.hold((call) => isFilter({ text: 'zebra' })(call) && call.op === 'listItems' && call.spaceKey === r.demo)
    const theta = await r.find('DEMO-8')
    await r.outside({ op: 'updateItem', itemId: theta.id, fields: { title: 'Theta sc7' }, ifVersion: null })
    await settle(24)
    // 쓰기 — DEMO-4 우선순위(답 붙듦).
    const write = r.hold((call) => call.op === 'updateItem')
    rightClick('DEMO-4')
    click('[data-context-menu] [data-menu-action="menu:priority"]')
    click(subItem('높음'))
    await settle()
    expect(prioOf('DEMO-4')).toBe('prio-high')
    // OTHER 만 다시 읽기(바깥 신호) — 끝나면 overrides 가지치기.
    const other = await r.find('OTHER-1')
    const lists = r.lists()
    await r.outside({ op: 'updateItem', itemId: other.id, fields: { title: 'Other sc7' }, ifVersion: null })
    await settle(24)
    expect(r.lists()).toBeGreaterThan(lists)
    expect(prioOf('DEMO-4')).toBe('prio-high')
    await a.release()
    expect(prioOf('DEMO-4')).toBe('prio-high')
    await write.release()
    expect(prioOf('DEMO-4')).toBe('prio-high')
  })
})

describe('리뷰 r1 SC3 — 부모 후보는 받아 둔 목록(화면 행으로 계산하면 달라지는 장면)', () => {
  it('부모 필터 선택지·상세 부모 피커 — 아래 전체(DEMO-2: 결과 DEMO-3·6) 중 다시 읽기가 와도 받아 둔 목록 기준 그대로', async () => {
    const r = await rig()
    const options = parentOptions()
    // 받아 둔 첫 쪽(DEMO-1·2·3)의 부모 = DEMO-1·DEMO-2. 결과(DEMO-3·6)로 계산하면 DEMO-2 하나뿐이거나 없다.
    expect(options.some((label) => label.includes('DEMO-1'))).toBe(true)
    expect(options.some((label) => label.includes('DEMO-2'))).toBe(true)
    click(card('DEMO-3'))
    await settle()
    click('[data-parent-change]')
    const picker = qa('[data-parent-picker="DEMO-3"] [data-parent-pick]').map((entry) => entry.getAttribute('data-parent-pick'))
    click('[data-parent-change]')
    expect(picker).toContain('DEMO-1')
    expect(picker).toContain('DEMO-2')
    await pickParent('DEMO-2')
    click('[data-scope="subtree"]')
    await searched()
    expect(cards()).toEqual(['DEMO-3', 'DEMO-6'])
    // 받아 둔 목록이 새 배열이 되게(메모 다시 계산) 바깥 신호로 다시 읽는다.
    const gamma = await r.find('DEMO-3')
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'Gamma sc3' }, ifVersion: null })
    await settle(24)
    expect(cards()).toEqual(['DEMO-3', 'DEMO-6'])
    expect(parentOptions()).toEqual(options)
    if (q('[data-issue-detail="DEMO-3"]') === null) { click(card('DEMO-3')); await settle() }
    click('[data-parent-change]')
    expect(qa('[data-parent-picker="DEMO-3"] [data-parent-pick]').map((entry) => entry.getAttribute('data-parent-pick'))).toEqual(picker)
  })

  it('일괄 부모 후보 — 같은 선택(DEMO-3)에서 아래 전체(결과에 에픽·체크포인트 없음) + 다시 읽기 뒤에도 같은 목록', async () => {
    const r = await rig()
    click(card('DEMO-3'), { metaKey: true })
    await settle()
    click('[data-bulk-action="parent"]')
    const before = bulkLabels()
    click('[data-bulk-action="parent"]')
    await settle()
    expect(before.some((label) => label.includes('DEMO-1'))).toBe(true)
    expect(before.some((label) => label.includes('DEMO-2'))).toBe(true)
    await pickParent('DEMO-2')
    click('[data-scope="subtree"]')
    await searched()
    const gamma = await r.find('DEMO-3')
    await r.outside({ op: 'updateItem', itemId: gamma.id, fields: { title: 'Gamma sc3b' }, ifVersion: null })
    await settle(24)
    expect(cards()).toEqual(['DEMO-3', 'DEMO-6'])
    expect(qa('[data-multi-selected]').map((entry) => entry.getAttribute('data-issue-card'))).toEqual(['DEMO-3'])
    if (q('[data-tasks-menu="parent"]') !== null) click('[data-filter="parent"]')
    click('[data-bulk-action="parent"]')
    expect(bulkLabels()).toEqual(before)
  })
})

describe('리뷰 r2 수정', () => {
  const laneProgress = (): string[] => qa('[data-board-lane] [data-lane-progress]').map((entry) => entry.textContent ?? '')

  it('SC2-1 — 본문 검색 결과 위의 레인 진행은 부모의 자식 진행(받아 둔 행 ∪ 결과) · 받아 둔 쪽이 부분이면 「받은 것」', async () => {
    await rig({ prefs: async () => ({ swimlane: 'parent' }) })
    expect(laneProgress()).toEqual(['자식 0/1 · 받은 것', '자식 0/1 · 받은 것'])
    search('zebra')
    await searched()
    expect(cards()).toEqual(['DEMO-4', 'DEMO-6'])
    // DEMO-1 의 자식: 받아 둔 DEMO-2 + 결과 DEMO-4 · DEMO-2 의 자식: 받아 둔 DEMO-3 + 결과 DEMO-6 — 맞은 자식만(0/1)이 아니다. 받아 둔 쪽이 부분이라 표기.
    expect(laneProgress()).toEqual(['자식 0/2 · 받은 것', '자식 0/2 · 받은 것'])
  })

  it('SC2-1 — 본문 검색으로 부모 카드만 맞아도 카드 진행은 그 부모의 자식(받아 둔 행) 기준 + 부분 표기', async () => {
    await rig()
    search('Beta')
    await searched()
    expect(cards()).toEqual(['DEMO-2'])
    const progress = el('[data-tasks-board] [data-issue-card="DEMO-2"] [data-issue-progress]')
    expect(progress.textContent).toContain('0/1')
    expect(progress.hasAttribute('data-progress-partial')).toBe(true)
  })

  it('SC2-2 — 보관된 작업 보기가 열린 동안 검색해도 서버 필터 요청·안내 0 · 닫으면 다시 건다', async () => {
    const r = await rig()
    click('[data-archived-open]')
    await settle()
    search('zebra')
    await searched()
    expect(r.filterCalls()).toEqual([])
    expect(q('[data-server-searching]')).toBeNull()
    click('[data-archived-open]')
    await searched()
    expect(r.filterCalls()).toEqual([{ text: 'zebra' }])
    expect(cards()).toEqual(['DEMO-4', 'DEMO-6'])
  })

  it('SC2-3 m12 (C12 요청 없이 상태가 오간 장면) — 읽는 중 필터 끔 → 같은 검색어 다시: 옛 읽기의 늦은 답은 새 필터의 결과로 쓰이지 않는다(찾는 중 유지)', async () => {
    const r = await rig()
    const held = r.hold(isFilter({ text: 'zebra' }))
    search('zebra')
    await wait(SEARCH_DEBOUNCE_MS + 30)
    expect(r.filterCalls()).toEqual([{ text: 'zebra' }])
    search('')
    search('zebra')
    await settle(2)
    await held.release()
    expect(q('[data-server-searching]')).not.toBeNull()
    await searched()
    expect(r.filterCalls()).toHaveLength(2)
    expect(cards()).toEqual(['DEMO-4', 'DEMO-6'])
    expect(q('[data-server-searching]')).toBeNull()
  })

  it('SC2-4 — 「아래 전체」 + 키 모양 검색: 그 아래 작업(손자)은 키 일치 영역에, 그 밖 작업은 빠진다', async () => {
    await rig()
    await pickParent('DEMO-1')
    click('[data-scope="subtree"]')
    await searched()
    if (q('[data-tasks-menu="parent"]') !== null) click('[data-filter="parent"]')
    const keyHits = (): string[] => qa('[data-search-hits] [data-issue-row]').map((entry) => entry.getAttribute('data-issue-row') ?? '')
    search('DEMO-6')
    await searched()
    expect(keyHits()).toEqual(['DEMO-6'])
    expect(cards()).toEqual([])
    search('DEMO-8')
    await searched()
    expect(keyHits()).toEqual([])
  })
})

describe('리뷰 r3 수정', () => {
  it('SC3-1 — 본문 검색 결과에서 맞은 자식이 모두 완료여도 받아 둔 미완 자식이 있으면 그 레인은 완료 레인이 아니다(진행 행으로 판정)', async () => {
    const r = await rig({ prefs: async () => ({ swimlane: 'parent' }) })
    // 「Eps」 = DEMO-5(완료, DEMO-1 의 자식). 받아 둔 DEMO-2(미완)도 DEMO-1 의 자식.
    search('Eps')
    await searched()
    expect(cards()).toEqual(['DEMO-5'])
    const lane = el(`[data-board-lane$="${(await r.find('DEMO-1')).id}"]`)
    expect(lane.querySelector('[data-lane-progress]')?.textContent).toContain('1/2')
    expect(lane.hasAttribute('data-lane-complete')).toBe(false)
  })

  it('SC3-5 n7 — 출처가 쪽을 겹쳐 줘도 결과에 같은 작업이 두 번 들지 않는다', async () => {
    const r = await rig()
    let first: WorkItem[] = []
    r.setAlter((call, response) => {
      if (call.op !== 'listItems' || call.filter === undefined || !response.ok || response.result.op !== 'listItems') return response
      if (call.cursor === null) { first = response.result.items; return response }
      return { ...response, result: { ...response.result, items: [...first.slice(0, 1), ...response.result.items] } }
    })
    search('a')
    await searched()
    const shown = qa('[data-tasks-board] [data-issue-card]').map((entry) => entry.getAttribute('data-issue-card'))
    expect(shown).toHaveLength(7)
    expect(new Set(shown).size).toBe(7)
  })

  it('SC3-5 (n8 대조) — 디바운스 안에 페이지를 닫았다 열면 그 필터를 읽는다(다시 열기의 조용한 다시 읽기가 읽는다 — n8 없이도 통과)', async () => {
    const r = await rig()
    search('zebra')
    await settle(2)
    expect(r.filterCalls()).toEqual([])
    r.render(false)
    await settle()
    r.render(true)
    await searched()
    expect(r.filterCalls().length).toBeGreaterThan(0)
    expect(cards()).toEqual(['DEMO-4', 'DEMO-6'])
    expect(q('[data-server-searching]')).toBeNull()
  })

  it('SC3-5 n8 — 「전체」: 디바운스 안에 새 스페이스가 생겨(바깥 만들기) 필터 효과가 다시 돌아도, 이미 찾는 중이던 스페이스를 읽는다', async () => {
    const r = await rig({ all: true })
    // 바깥 만들기 — 서비스의 스페이스 목록은 바뀌었지만 화면 설정은 다음 push 때 받는다.
    await r.outside({ op: 'createSpace', name: 'New space', prefix: 'NEWS' })
    await wait(50)
    search('zebra')
    await settle(2)
    expect(r.filterCalls()).toEqual([])
    // 디바운스 안에 설정 push — 「전체」 대상에 새 스페이스가 붙어 필터 효과가 다시 돈다(DEMO·OTHER 는 같은 키로 찾는 중).
    act(() => { r.pushSettings() })
    await settle(4)
    await searched()
    await searched()
    expect(r.filterCalls().length).toBeGreaterThanOrEqual(3)
    const spaces = new Set(r.calls.flatMap((entry) => (entry.call.op === 'listItems' && entry.call.filter !== undefined ? [entry.call.spaceKey] : [])))
    expect(spaces.has(r.demo)).toBe(true)
    expect(spaces.has(r.other)).toBe(true)
    expect(cards()).toEqual(['DEMO-4', 'DEMO-6', 'OTHER-1'])
    expect(q('[data-server-searching]')).toBeNull()
  })

  it('SC3-5 n11 — 서버 다시 읽기 A(쓰기 전 값을 이미 받음)가 늦게 와도, 그 사이 시작해 끝난 쓰기의 확정 값을 덮지 않는다', async () => {
    const r = await rig()
    search('zebra')
    await searched()
    const a = r.hold(isFilter({ text: 'zebra' }), { answered: true })
    const theta = await r.find('DEMO-8')
    await r.outside({ op: 'updateItem', itemId: theta.id, fields: { title: 'Theta n11' }, ifVersion: null })
    await settle(8)
    rightClick('DEMO-4')
    click('[data-context-menu] [data-menu-action="menu:priority"]')
    click(subItem('높음'))
    await settle(24)
    expect(r.writes().some((call) => call.op === 'updateItem')).toBe(true)
    expect(prioOf('DEMO-4')).toBe('prio-high')
    await a.release()
    expect(prioOf('DEMO-4')).toBe('prio-high')
  })

  it('SC3-6 — 「아래 전체」 를 건 채 막힌 출처의 부모로 바꾸면 갈래는 직계(직계 칩이 눌림)', async () => {
    const r = await rig({ mock: true, all: true })
    if (r.mockId === null) throw new Error('모의 연결')
    await pickParent('DEMO-1')
    click('[data-scope="subtree"]')
    await searched()
    expect(q('[data-parent-scope="subtree"]')).not.toBeNull()
    const mockRow = qa('[data-tasks-menu="parent"] [role="menuitemcheckbox"]').find((entry) => !(entry.textContent ?? '').includes('DEMO-'))
    if (mockRow === undefined) {
      click('[data-filter="parent"]')
    }
    const row = qa('[data-tasks-menu="parent"] [role="menuitemcheckbox"]').find((entry) => !(entry.textContent ?? '').includes('DEMO-') && !(entry.textContent ?? '').includes('OTHER-'))
    if (row === undefined) throw new Error('모의 부모 선택지')
    click(row)
    await settle()
    expect(q('[data-parent-scope="direct"]')).not.toBeNull()
    expect(el('[data-scope="direct"]').getAttribute('aria-pressed')).toBe('true')
    expect(JSON.stringify(r.saved.at(-1))).not.toContain('parentScope')
  })

  it('GK3-1 — 「전체」 + 묶기=부모: 끝까지 온 스페이스(OTHER) 레인의 머리·띠·칸 수에는 「받은 것」 0, 다음 쪽 남은 스페이스(DEMO) 레인에는 표기', async () => {
    const r = await rig({ all: true, prefs: async () => ({ swimlane: 'parent' }) })
    await r.outside({ op: 'createItem', spaceKey: r.other, parentId: null, kindKey: 'epic', title: 'Other epic' })
    await settle(24)
    const epic = await r.find('OTHER-2')
    await r.outside({ op: 'createItem', spaceKey: r.other, parentId: epic.id, kindKey: 'checkpoint', title: 'Other child' })
    await settle(24)
    expect(cards()).toContain('OTHER-3')
    const otherLane = el(`[data-board-lane$="${epic.id}"]`)
    const laneCounts = (lane: HTMLElement): boolean[] => [...lane.querySelectorAll('[data-count]')].map((entry) => entry.hasAttribute('data-count-partial'))
    expect(laneCounts(otherLane).length).toBeGreaterThan(0)
    expect(laneCounts(otherLane).every((partial) => !partial)).toBe(true)
    const demoLane = el(`[data-board-lane$="${(await r.find('DEMO-1')).id}"]`)
    expect(laneCounts(demoLane).length).toBeGreaterThan(0)
    expect(laneCounts(demoLane).every((partial) => partial)).toBe(true)
  })
})
