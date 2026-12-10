// @vitest-environment happy-dom
// LIFE-862 C11·C7ⓕ — 상세 ⋯ 메뉴(보관·꺼내기·삭제) · 삭제 확인창 · 「보관된 작업」 보기 · 설정 카드의 스페이스 고치기·보관·삭제 · 지운 작업의 상세 · 마지막 스페이스 삭제.
// 길은 앱과 같다: 화면 → WorkService → 로컬 출처 → 런타임 → SQLite(TaskDetail.local-kinds.test 방식). 보낸 call 을 모아 단언한다.
// 렌더러와 main·런타임을 함께 import 하므로 web 타입 검사에서 빼고 mixed 검사(tsconfig.mixed.json)에 둔다.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorkCall, WorkCapabilities, WorkRequest, WorkResponse, WorkSettingsState } from '../../../shared/work.js'
import { LOCAL_WORK_COMMAND } from '../../../shared/local-work.js'
import { startRuntime } from '../../../runtime/server.js'
import { LOCAL_DB_FILE, openLocalDb } from '../../../runtime/local-work/db.js'
import { LocalWorkStore } from '../../../runtime/local-work/store.js'
import { localSourceEntry } from '../../../main/work/local-source.js'
import { workHarness } from '../../../main/work/test-kit.js'
import { TasksPageInPanel } from './TasksPage.harness.js'
import { ConnectionsSection } from './ConnectionsSection.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

let host: HTMLDivElement
let root: Root
const cleanups: (() => void | Promise<void>)[] = []

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  act(() => root.unmount())
  host.remove()
  document.body.innerHTML = ''
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

/** 스페이스 하나(DEMO) — DEMO-1 에픽 · DEMO-2 그 자식 · DEMO-3 따로. 런타임을 띄우기 전에 저장소로 심는다. */
function seed({ file, archived }: { file: string; archived: number }): string {
  const opened = openLocalDb({ file })
  try {
    const store = new LocalWorkStore({ db: opened.db, deviceId: opened.deviceId })
    const inserted = store.insertSpace({ prefix: 'DEMO', name: 'Demo' })
    if (!inserted.ok) throw new Error(inserted.error.message)
    const make = (call: { parentId: string | null; kindKey: string; title: string }): string => {
      const outcome = store.answer({ call: { op: 'createItem', spaceKey: inserted.space.key, ...call }, writeId: null })
      if (!outcome.ok || outcome.result.op !== 'createItem') throw new Error('seed')
      return outcome.result.item.id
    }
    const epic = make({ parentId: null, kindKey: 'epic', title: 'Epic one' })
    make({ parentId: epic, kindKey: 'task', title: 'Child two' })
    make({ parentId: null, kindKey: 'task', title: 'Loose three' })
    // 보관 일감 더미(「더 보기」 시험) — DEMO-4 부터.
    for (let index = 0; index < archived; index += 1) {
      const id = make({ parentId: null, kindKey: 'task', title: `Shelved ${index + 1}` })
      const outcome = store.answer({ call: { op: 'archiveItem', itemId: id }, writeId: null })
      if (!outcome.ok) throw new Error(outcome.error.message)
    }
    return inserted.space.key
  } finally {
    opened.db.close()
  }
}

type Rig = {
  calls: WorkCall[]
  spaceKey: string
  invoke: (call: WorkCall) => Promise<void>
  send: (call: WorkCall) => Promise<void>
  idOf: (key: string) => Promise<string>
  /** 접두사로 스페이스 키(id)를 찾는다. */
  spaceOfPrefix: (prefix: string) => Promise<string>
  /** 이 작업 id 의 단건 읽기(getItem)를 출처가 거절한 것처럼 답한다 — 거절이 「없음」 이 아닌 장면. */
  refuseGet: Set<string>
  /** 요청 가로채기 — 답(또는 답의 약속)을 주면 그것이 답이다. null 이면 WorkService 로 간다. `pass` 는 그 요청을 WorkService 로 보낸 답. */
  intercept: { current: ((request: WorkRequest, pass: () => Promise<WorkResponse>) => Promise<WorkResponse> | null) | null }
}

/** `hide` — 설정이 보이는 능력을 LA·Jira 처럼 숨긴다(새 능력 다섯 hidden). 화면은 능력만 본다. */
async function rig({ view = 'page', hide = false, archived = 0 }: { view?: 'page' | 'settings'; hide?: boolean; archived?: number } = {}): Promise<Rig> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l862r-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const spaceKey = seed({ file: path.join(dir, LOCAL_DB_FILE), archived })
  const refuseGet = new Set<string>()
  const intercept: Rig['intercept'] = { current: null }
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
  const runtime = await startRuntime({ userData: dir })
  cleanups.push(() => runtime.close())
  const harness = workHarness({ entries: [localSourceEntry({ invoke: () => runtime.invoke })] })
  const connectionId = harness.store.data.connections.find((row) => row.sourceId === 'local')?.id
  if (connectionId === undefined) throw new Error('기본 로컬 연결이 없다')
  const masked = (state: WorkSettingsState): WorkSettingsState => (!hide ? state : {
    ...state,
    connections: state.connections.map((connection) => {
      const capabilities: WorkCapabilities | null = connection.capabilities === null ? null : { ...connection.capabilities, itemArchive: { state: 'hidden' }, itemDelete: { state: 'hidden' }, spaceUpdate: { state: 'hidden' }, spaceArchive: { state: 'hidden' }, spaceDelete: { state: 'hidden' } }
      return { ...connection, capabilities }
    }),
  })
  const calls: WorkCall[] = []
  let listeners: ((next: WorkSettingsState) => void)[] = []
  let seen = harness.emitted.length
  pump = () => {
    if (harness.emitted.length === seen) return
    seen = harness.emitted.length
    const latest = harness.emitted[harness.emitted.length - 1]
    if (latest !== undefined) for (const listener of listeners) listener(masked(latest))
  }
  Reflect.set(window, 'corral', {
    getUiPrefs: async () => ({ tasksPage: { space: { kind: 'space', connectionId, spaceKey }, view: 'board' } }),
    setUiPrefs: () => {},
    getWorkSettings: async () => masked(await harness.service.settings()),
    onWorkSettings: (listener: (next: WorkSettingsState) => void) => { listeners.push(listener); return () => { listeners = listeners.filter((entry) => entry !== listener) } },
    workRequest: (request: WorkRequest) => {
      calls.push(request.call)
      if (request.call.op === 'getItem' && refuseGet.has(request.call.itemId)) return Promise.resolve({ requestId: request.requestId, connectionId: request.connectionId, ok: false, error: { kind: 'rejected', message: '잠시 거절', status: null } })
      const taken = intercept.current?.(request, () => harness.service.request(request)) ?? null
      return taken ?? harness.service.request(request)
    },
    workActivity: async (query: unknown) => harness.service.activity(query),
    setWorkSpaceHidden: async (input: unknown) => harness.service.setSpaceHidden(input),
    testWorkConnection: async (input: unknown) => harness.service.testConnection(input),
  })
  if (view === 'page') act(() => root.render(createElement(TasksPageInPanel, { open: true, repos: [], activeRepoRoot: null, shortcut: '⌘I', yieldKeys: false, onClose: () => {}, onOpenSettings: () => {}, onOpenWorktree: () => {} })))
  else act(() => root.render(createElement(ConnectionsSection, { repos: [] })))
  await settle(24)
  // CLI 와 같은 길 — 앱(WorkService)을 거치지 않고 런타임의 로컬 작업 명령으로 바로 쓴다.
  const invoke = async (call: WorkCall): Promise<void> => {
    const outcome = await runtime.invoke({ command: LOCAL_WORK_COMMAND, flags: {}, args: [], cwd: '/', stdin: JSON.stringify({ call, writeId: null }) })
    expect(outcome).toMatchObject({ ok: true, result: { outcome: { ok: true } } })
  }
  const idOf = async (key: string): Promise<string> => {
    const response = await harness.service.request({ requestId: `find-${key}`, connectionId, call: { op: 'findByKey', key } })
    if (!response.ok || response.result.op !== 'findByKey' || response.result.item === null) throw new Error(key)
    return response.result.item.id
  }
  // 읽기 전용으로 DB 를 직접 본다 — 앱(WorkService)의 listSpaces 는 설정을 고쳐 밀어 화면을 움직인다(CLI 만 쓴 장면을 흐리지 않게).
  const spaceOfPrefix = async (prefix: string): Promise<string> => {
    const db = new DatabaseSync(path.join(dir, LOCAL_DB_FILE), { readOnly: true })
    try {
      const found = db.prepare('SELECT id FROM spaces WHERE prefix = ?').get(prefix)
      if (found === undefined || typeof found.id !== 'string') throw new Error(prefix)
      return found.id
    } finally {
      db.close()
    }
  }
  // 앱의 다른 화면(설정 등)이 보낸 것처럼 — WorkService 로 보내고 설정 push 를 화면에 흘린다.
  const send = async (call: WorkCall): Promise<void> => {
    const response = await harness.service.request({ requestId: `side-${Date.now()}`, connectionId, call })
    if (!response.ok) throw new Error(response.error.message)
    await settle()
  }
  return { calls, spaceKey, invoke, send, idOf, spaceOfPrefix, refuseGet, intercept }
}

let pump: () => void = () => {}
const settle = async (rounds = 8): Promise<void> => {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    act(() => pump())
  }
}

function el(selector: string): HTMLElement {
  const found = document.querySelector(selector)
  if (!(found instanceof HTMLElement)) throw new Error(`없음: ${selector}`)
  return found
}
function click(selector: string): void {
  const target = el(selector)
  act(() => { target.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}
function type(selector: string, value: string): void {
  const field = el(selector)
  if (!(field instanceof HTMLInputElement)) throw new Error(selector)
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const ops = (calls: WorkCall[], op: WorkCall['op']): WorkCall[] => calls.filter((call) => call.op === op)
const card = (key: string): Element | null => document.querySelector(`[data-tasks-board] [data-issue-card="${key}"]`)
const manageRows = (): string[] => [...document.querySelectorAll('[data-issue-manage]')].map((row) => row.getAttribute('data-issue-manage') ?? '')

async function openDetail(key: string): Promise<void> {
  click(`[data-tasks-board] [data-issue-card="${key}"]`)
  await settle()
  expect(document.querySelector(`[data-issue-detail="${key}"]`), key).not.toBeNull()
}

describe('LIFE-862 C11 앱 화면', () => {
  it('ⓐ⋯ 메뉴에 보관·삭제 ⓑ 삭제 확인창(키·제목·되돌릴 수 없음, 취소 = 0회 · 확인 = deleteItem 1회) ⓒ 자식 거절 사유가 보인다 ⓕ 지운 카드가 보드에서 빠진다', async () => {
    const { calls } = await rig()
    await openDetail('DEMO-3')
    click('[data-issue-more]')
    expect(manageRows()).toEqual(['archive', 'delete'])
    click('[data-issue-manage="delete"]')
    const dialog = el('[data-issue-delete-confirm="DEMO-3"]')
    expect(dialog.classList.contains('modal-confirm')).toBe(true)
    expect(dialog.textContent).toContain('DEMO-3')
    expect(dialog.textContent).toContain('Loose three')
    expect(dialog.textContent).toContain('되돌릴 수 없습니다')
    expect(el('[data-delete-ok]').classList.contains('btn-danger')).toBe(true)
    click('[data-delete-cancel]')
    await settle()
    expect(document.querySelector('[data-issue-delete-confirm]')).toBeNull()
    expect(ops(calls, 'deleteItem')).toEqual([])

    click('[data-issue-more]')
    click('[data-issue-manage="delete"]')
    click('[data-delete-ok]')
    await settle(16)
    expect(ops(calls, 'deleteItem')).toEqual([{ op: 'deleteItem', itemId: expect.any(String), confirmKey: 'DEMO-3' }])
    expect(document.querySelector('[data-issue-delete-confirm]')).toBeNull()
    expect(card('DEMO-3')).toBeNull()
    expect(document.querySelector('[data-issue-detail="DEMO-3"]')).toBeNull()

    // ⓒ 자식이 있는 DEMO-1 — 거절 사유가 확인창 안에 보이고 창은 남는다. 보드 그대로.
    await openDetail('DEMO-1')
    click('[data-issue-more]')
    click('[data-issue-manage="delete"]')
    click('[data-delete-ok]')
    await settle(16)
    expect(el('[data-issue-delete-error]').textContent).toBe('하위 작업 1개를 먼저 옮기거나 지우세요 — DEMO-1 을(를) 지우지 않았습니다.')
    expect(document.querySelector('[data-issue-delete-confirm="DEMO-1"]')).not.toBeNull()
    expect(ops(calls, 'deleteItem')).toHaveLength(2)
    expect(card('DEMO-1')).not.toBeNull()
  }, 60_000)

  it('ⓐ 보관하면 보드에서 빠지고 상세에 「보관됨」·메뉴가 「꺼내기」 ⓓ 「보관된 작업」 보기 → 상세 → 꺼내기 · 삭제', async () => {
    const { calls } = await rig()
    await openDetail('DEMO-2')
    click('[data-issue-more]')
    click('[data-issue-manage="archive"]')
    await settle(16)
    expect(ops(calls, 'archiveItem')).toHaveLength(1)
    expect(card('DEMO-2')).toBeNull()
    expect(document.querySelector('[data-issue-detail="DEMO-2"] [data-issue-archived]')).not.toBeNull()
    click('[data-issue-more]')
    expect(manageRows()).toEqual(['unarchive', 'delete'])
    click('[data-issue-more]')

    // ⓓ 보관된 작업 보기 — 보관 일감만(archived only)
    click('[data-archived-open]')
    await settle(16)
    expect(ops(calls, 'listItems').some((call) => call.op === 'listItems' && call.archived === 'only')).toBe(true)
    expect([...document.querySelectorAll('[data-archived-row]')].map((row) => row.getAttribute('data-archived-row'))).toEqual(['DEMO-2'])
    click('[data-archived-row="DEMO-2"]')
    await settle()
    click('[data-archived-row="DEMO-2"]')
    await settle()
    expect(document.querySelector('[data-issue-detail="DEMO-2"]')).not.toBeNull()
    click('[data-issue-more]')
    click('[data-issue-manage="unarchive"]')
    await settle(16)
    expect(ops(calls, 'unarchiveItem')).toHaveLength(1)
    expect(document.querySelector('[data-archived-empty]')).not.toBeNull()
    expect(document.querySelector('[data-issue-detail="DEMO-2"] [data-issue-archived]')).toBeNull()

    // 다시 보관 → 보관 보기에서 열어 삭제(보관된 일감도 지울 수 있다 — C4ⓔ)
    click('[data-issue-more]')
    click('[data-issue-manage="archive"]')
    await settle(16)
    expect([...document.querySelectorAll('[data-archived-row]')].map((row) => row.getAttribute('data-archived-row'))).toEqual(['DEMO-2'])
    click('[data-issue-more]')
    click('[data-issue-manage="delete"]')
    click('[data-delete-ok]')
    await settle(16)
    expect(ops(calls, 'deleteItem')).toEqual([{ op: 'deleteItem', itemId: expect.any(String), confirmKey: 'DEMO-2' }])
    expect(document.querySelector('[data-archived-empty]')).not.toBeNull()
    click('[data-archived-open]')
    await settle(16)
    expect(card('DEMO-1')).not.toBeNull()
    expect(card('DEMO-2')).toBeNull()
  }, 60_000)

  it('ⓖ 열어 둔 상세의 작업이 다른 곳(CLI 길)에서 지워지면 다시 볼 때 「없는 작업」 안내 — 오류로 깨지지 않는다', async () => {
    const { invoke, idOf } = await rig()
    await openDetail('DEMO-3')
    const itemId = await idOf('DEMO-3')
    // 패널을 숨겼다가(같은 카드) — 그 사이 CLI 가 지운다 — 다시 연다(보드 카드는 아직 옛 목록이다).
    click('[data-tasks-board] [data-issue-card="DEMO-3"]')
    await settle()
    await invoke({ op: 'deleteItem', itemId, confirmKey: 'DEMO-3' })
    click('[data-tasks-board] [data-issue-card="DEMO-3"]')
    await settle(16)
    const gone = el('[data-issue-gone="DEMO-3"]')
    expect(gone.textContent).toContain('없는 작업')
    expect(gone.textContent).toContain('DEMO-3')
    expect(document.querySelector('[data-issue-detail="DEMO-3"]')).toBeNull()
  }, 60_000)

  it('ⓖ 같은 접두사로 다시 만든 스페이스의 같은 키(DEMO-3)가 다른 작업이면 옛 상세는 「없는 작업」 — 편집 화면이 남지 않는다', async () => {
    const { invoke, idOf, spaceKey, spaceOfPrefix } = await rig()
    await openDetail('DEMO-3')
    const oldId = await idOf('DEMO-3')
    click('[data-tasks-board] [data-issue-card="DEMO-3"]')
    await settle()
    // CLI 길 — 스페이스를 지우고 같은 접두사로 다시 만들어 DEMO-1~3 을 새로 만든다(보드는 아직 옛 목록).
    await invoke({ op: 'deleteSpace', spaceKey, confirmPrefix: 'DEMO' })
    await invoke({ op: 'createSpace', name: 'Demo again', prefix: 'DEMO' })
    const again = await spaceOfPrefix('DEMO')
    for (const title of ['New one', 'New two', 'New three']) await invoke({ op: 'createItem', spaceKey: again, parentId: null, kindKey: 'task', title })
    const newId = await idOf('DEMO-3')
    expect(newId).not.toBe(oldId)
    click('[data-tasks-board] [data-issue-card="DEMO-3"]')
    await settle(16)
    expect(el('[data-issue-gone="DEMO-3"]').textContent).toContain('없는 작업')
    expect(document.querySelector('[data-issue-detail="DEMO-3"]')).toBeNull()
    expect(document.querySelector('[data-issue-title], [data-issue-body]')).toBeNull()
  }, 60_000)

  it('ⓖ 음성 대조 — 단건 읽기가 거절돼도 키로 찾은 작업이 같은 id 면 「없는 작업」 이 아니다(읽기 오류 안내)', async () => {
    const { idOf, refuseGet } = await rig()
    await openDetail('DEMO-3')
    click('[data-tasks-board] [data-issue-card="DEMO-3"]')
    await settle()
    refuseGet.add(await idOf('DEMO-3'))
    click('[data-tasks-board] [data-issue-card="DEMO-3"]')
    await settle(16)
    expect(document.querySelector('[data-issue-gone]')).toBeNull()
    expect(document.querySelector('[data-issue-detail="DEMO-3"]')).not.toBeNull()
    expect(el('[data-issue-load-error]').textContent).toContain('잠시 거절')
  }, 60_000)

  it('ⓓ 「보관된 작업」 보기의 「더 보기」 — 둘째 쪽 일감이 보이고 꺼낼 수 있다', async () => {
    const { calls } = await rig({ archived: 101 })
    click('[data-archived-open]')
    await settle(16)
    expect(document.querySelectorAll('[data-archived-row]')).toHaveLength(100)
    expect(document.querySelector('[data-archived-row="DEMO-104"]')).toBeNull()
    click('[data-archived-more]')
    await settle(16)
    expect(document.querySelectorAll('[data-archived-row]')).toHaveLength(101)
    expect(document.querySelector('[data-archived-more]')).toBeNull()
    const more = ops(calls, 'listItems').filter((call) => call.op === 'listItems' && call.archived === 'only' && call.cursor !== null)
    expect(more).toHaveLength(1)
    click('[data-archived-row="DEMO-104"]')
    await settle()
    expect(document.querySelector('[data-issue-detail="DEMO-104"] [data-issue-archived]')).not.toBeNull()
    click('[data-issue-more]')
    click('[data-issue-manage="unarchive"]')
    await settle(16)
    expect(ops(calls, 'unarchiveItem')).toHaveLength(1)
    expect(document.querySelectorAll('[data-archived-row]')).toHaveLength(100)
    expect(document.querySelector('[data-archived-row="DEMO-104"]')).toBeNull()
  }, 60_000)

  // 「더 보기」 다음 쪽 요청인가 — 보관만 읽기 + 커서 있음.
  const nextPage = (request: WorkRequest): boolean => request.call.op === 'listItems' && request.call.archived === 'only' && request.call.cursor !== null
  const rowKeys = (): string[] => [...document.querySelectorAll('[data-archived-row]')].map((row) => row.getAttribute('data-archived-row') ?? '')

  it('ⓓ 「더 보기」 답을 늦춘 사이 꺼내기로 목록을 다시 읽으면 늦게 온 옛 쪽은 붙지 않는다 · 기다리는 동안 다시 눌러도 한 번만 보낸다', async () => {
    const { calls, intercept } = await rig({ archived: 102 })
    click('[data-archived-open]')
    await settle(16)
    expect(rowKeys()).toHaveLength(100)
    let release: () => void = () => {}
    intercept.current = (request, pass) => (nextPage(request) ? new Promise<WorkResponse>((resolve) => { release = () => { void pass().then(resolve) } }) : null)
    click('[data-archived-more]')
    click('[data-archived-more]')
    await settle()
    expect(ops(calls, 'listItems').filter((call) => call.op === 'listItems' && call.archived === 'only' && call.cursor !== null)).toHaveLength(1)
    intercept.current = null
    // 첫 행(DEMO-4)을 꺼낸다 → 목록이 첫 쪽부터 다시(DEMO-5~DEMO-104, 다음 쪽 DEMO-105 남음).
    click('[data-archived-row="DEMO-4"]')
    await settle()
    click('[data-issue-more]')
    click('[data-issue-manage="unarchive"]')
    await settle(16)
    expect(rowKeys()).toHaveLength(100)
    expect(rowKeys()[0]).toBe('DEMO-5')
    // 옛 커서(DEMO-103 뒤)의 답이 이제 온다 — DEMO-104·DEMO-105. 붙으면 DEMO-105 가 보이고 「더 보기」 가 사라진다.
    release()
    await settle(16)
    expect(rowKeys()).toHaveLength(100)
    expect(rowKeys()).not.toContain('DEMO-105')
    expect(document.querySelector('[data-archived-more]')).not.toBeNull()
  }, 60_000)

  it('ⓓ 「더 보기」 둘째 쪽 거절 — 그 줄에 사유가 보이고 단추가 남아 다시 누르면 받는다', async () => {
    const { intercept } = await rig({ archived: 101 })
    click('[data-archived-open]')
    await settle(16)
    intercept.current = (request) => (nextPage(request) ? Promise.resolve({ requestId: request.requestId, connectionId: request.connectionId, ok: false, error: { kind: 'rejected', message: '둘째 쪽 거절', status: null } }) : null)
    click('[data-archived-more]')
    await settle(16)
    expect(el('[data-archived-more-error]').textContent).toContain('둘째 쪽 거절')
    expect(rowKeys()).toHaveLength(100)
    expect(el('[data-archived-more]').hasAttribute('disabled')).toBe(false)
    intercept.current = null
    click('[data-archived-more]')
    await settle(16)
    expect(rowKeys()).toHaveLength(101)
    expect(document.querySelector('[data-archived-more-error]')).toBeNull()
  }, 60_000)

  it('ⓓ 「더 보기」 둘째 쪽이 첫 쪽과 겹치는 행을 실어 와도 한 번만 보인다', async () => {
    const { intercept } = await rig({ archived: 101 })
    // 첫 쪽 답을 지켜 두고, 둘째 쪽 답 앞에 첫 쪽의 첫 행(DEMO-4)을 하나 더 싣는다(그 사이 순서가 바뀐 출처를 흉내).
    const firstPage: WorkResponse[] = []
    intercept.current = (request, pass) => {
      if (request.call.op !== 'listItems' || request.call.archived !== 'only') return null
      if (request.call.cursor === null) return pass().then((response) => { firstPage.push(response); return response })
      return pass().then((response) => {
        const seen = firstPage[0]
        if (!response.ok || response.result.op !== 'listItems' || seen === undefined || !seen.ok || seen.result.op !== 'listItems') return response
        return { ...response, result: { ...response.result, items: [...seen.result.items.slice(0, 1), ...response.result.items] } }
      })
    }
    click('[data-archived-open]')
    await settle(16)
    expect(rowKeys()[0]).toBe('DEMO-4')
    click('[data-archived-more]')
    await settle(16)
    expect(rowKeys()).toHaveLength(101)
    expect(rowKeys().filter((key) => key === 'DEMO-4')).toHaveLength(1)
    expect(rowKeys()).toContain('DEMO-104')
  }, 60_000)

  it('ⓗ 능력이 hidden 인 연결(LA·Jira 와 같은 능력 표)에서는 ⋯ 메뉴·「보관된 작업」·스페이스 고치기·보관·삭제가 보이지 않는다', async () => {
    await rig({ hide: true })
    await openDetail('DEMO-3')
    expect(document.querySelector('[data-issue-more]')).toBeNull()
    expect(document.querySelector('[data-archived-open]')).toBeNull()
    act(() => root.render(createElement(ConnectionsSection, { repos: [] })))
    await settle(16)
    expect(document.querySelector('[data-space-row]')).not.toBeNull()
    expect(document.querySelector('[data-space-edit], [data-space-archive], [data-space-delete], [data-archived-spaces]')).toBeNull()
  }, 60_000)

  it('ⓔ 설정 카드 — 이름·설명 고치기, 보관(따로 보이고 꺼내기), 삭제(접두사를 쳐야 확인이 켜짐) ⓕ 쓰기 뒤 목록이 다시 그려진다', async () => {
    const { calls, spaceKey } = await rig({ view: 'settings' })
    expect(el(`[data-space-row="${spaceKey}"]`).textContent).toContain('Demo')
    click(`[data-space-edit="${spaceKey}"]`)
    await settle()
    expect((el('[data-space-edit-description]') instanceof HTMLInputElement) && !el('[data-space-edit-description]').hasAttribute('disabled')).toBe(true)
    type('[data-space-edit-name]', 'Demo renamed')
    type('[data-space-edit-description]', 'about demo')
    click('[data-space-edit-save]')
    await settle(16)
    expect(ops(calls, 'updateSpace')).toEqual([{ op: 'updateSpace', spaceKey, name: 'Demo renamed', description: 'about demo' }])
    expect(document.querySelector('[data-space-edit-form]')).toBeNull()
    expect(el(`[data-space-row="${spaceKey}"] .connection-space-name`).textContent).toBe('Demo renamed')

    click(`[data-space-archive="${spaceKey}"]`)
    await settle(16)
    expect(ops(calls, 'archiveSpace')).toEqual([{ op: 'archiveSpace', spaceKey }])
    expect(document.querySelector(`.connection-spaces > [data-space-row="${spaceKey}"]`)).toBeNull()
    expect(el(`[data-archived-space="${spaceKey}"]`).textContent).toContain('Demo renamed')
    click(`[data-space-unarchive="${spaceKey}"]`)
    await settle(16)
    expect(ops(calls, 'unarchiveSpace')).toEqual([{ op: 'unarchiveSpace', spaceKey }])
    expect(document.querySelector(`[data-archived-space="${spaceKey}"]`)).toBeNull()
    expect(document.querySelector(`[data-space-row="${spaceKey}"]`)).not.toBeNull()

    click(`[data-space-delete="${spaceKey}"]`)
    const dialog = el(`[data-space-delete-confirm="${spaceKey}"]`)
    expect(dialog.classList.contains('modal-confirm')).toBe(true)
    expect(dialog.textContent).toContain('되돌릴 수 없습니다')
    expect(el('[data-space-delete-ok]').hasAttribute('disabled')).toBe(true)
    type('[data-space-delete-input]', 'DEM')
    expect(el('[data-space-delete-ok]').hasAttribute('disabled')).toBe(true)
    type('[data-space-delete-input]', 'demo')
    expect(el('[data-space-delete-ok]').hasAttribute('disabled')).toBe(false)
    expect(el('[data-space-delete-ok]').classList.contains('btn-danger')).toBe(true)
    click('[data-space-delete-ok]')
    await settle(16)
    expect(ops(calls, 'deleteSpace')).toEqual([{ op: 'deleteSpace', spaceKey, confirmPrefix: 'demo' }])
    expect(document.querySelector('[data-space-delete-confirm]')).toBeNull()
    expect(document.querySelector(`[data-space-row="${spaceKey}"]`)).toBeNull()
  }, 60_000)
})

describe('LIFE-862 C7ⓕ 마지막 스페이스 삭제', () => {
  it('하나뿐인 스페이스를 지우면 작업 페이지가 860 첫 실행 빈 화면(스페이스 만들기 안내)이 된다', async () => {
    const { send, spaceKey } = await rig()
    expect(card('DEMO-1')).not.toBeNull()
    await send({ op: 'deleteSpace', spaceKey, confirmPrefix: 'DEMO' })
    await settle(24)
    expect(document.querySelector('[data-tasks-empty="first-space"]')).not.toBeNull()
    expect(document.querySelector('[data-tasks-empty-create]')).not.toBeNull()
    expect(card('DEMO-1')).toBeNull()
  }, 60_000)
})
