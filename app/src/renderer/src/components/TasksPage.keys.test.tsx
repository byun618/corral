// @vitest-environment happy-dom
// CORR-31 — 작업 화면 키보드 이동·다중 선택·일괄 동작(C1~C15, C17 방식). 실제 이벤트(keydown key·code·shiftKey·isComposing · click metaKey·shiftKey ·
// mousedown/mousemove/mouseup · contextmenu)로 넣고 `window.corral.workRequest` 호출 기록(op·인자·횟수)·`document.activeElement`·DOM 을 단언한다.
// 능력 표는 가짜 출처가 정한다(연결 능력 값을 직접 둔다 — mock 토큰은 itemArchive·resolution·parentChange·kindChange 를 덮지 못한다).
// 쓰기 항목마다 양성 대조(켜짐 = 쓰기 ≥ 1, 막힘 = 0)를 둔다.
import { act, createElement, isValidElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Toaster, toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkCall, WorkCapabilities, WorkItem, WorkKind, WorkRequest, WorkResponse, WorkSettingsState, WorkStatus } from '../../../shared/work.js'
import { TasksPageInPanel } from './TasksPage.harness.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

/** `toast()` 호출 기록 — 토스트 개수·문구는 호출로 단언한다(sonner DOM 시점은 부하에서 흔들린다). 호출은 sonner 로 그대로 넘긴다. */
const toastCalls: string[] = []
/** 같은 호출의 문구·종류(`data-toast` — undone·failed 등). 시험 중 비우지 않는다(마지막 항목으로 단언, r3 R). */
const toastLog: { text: string; kind: string | null }[] = []
function kindOf(node: ReactNode): string | null {
  if (!isValidElement<Record<string, unknown>>(node)) return null
  const kind = node.props['data-toast']
  return typeof kind === 'string' ? kind : null
}
function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children)
  return ''
}
vi.mock('sonner', async (importOriginal) => {
  const mod = await importOriginal<typeof import('sonner')>()
  const wrapped = Object.assign((message: Parameters<typeof mod.toast>[0], data?: Parameters<typeof mod.toast>[1]) => {
    toastCalls.push(typeof message === 'function' ? '' : textOf(message))
    toastLog.push(typeof message === 'function' ? { text: '', kind: null } : { text: textOf(message), kind: kindOf(message) })
    return mod.toast(message, data)
  }, mod.toast)
  return { ...mod, toast: wrapped }
})

/** 로컬 모양 — 전부 켜짐. 시험이 칸을 덮어 쓴다. CORR-20·19 칸(commentEdit·kindChange)까지 채운다. */
const LOCAL: WorkCapabilities = {
  transition: { mode: 'any' }, placement: { state: 'on' }, relations: { state: 'on' }, parentChange: { state: 'on' }, order: { state: 'on' },
  cursorPaging: { state: 'disabled', reason: '커서 없음' }, conflictCheck: { state: 'on' }, comments: { state: 'on' }, history: { state: 'on' },
  workLinkStore: { state: 'on' }, resolution: { state: 'on' }, querySearch: { state: 'hidden' }, spaceCreate: { state: 'hidden' }, commentEdit: { state: 'on' }, kindChange: { state: 'on' }, bodySearch: { state: 'hidden' }, subtreeFilter: { state: 'hidden' },
  itemArchive: { state: 'on' }, itemDelete: { state: 'hidden' }, spaceUpdate: { state: 'hidden' }, spaceArchive: { state: 'hidden' }, spaceDelete: { state: 'hidden' },
}
/** Jira 모양 — 허용 전이만 · 갈래 꺼짐 · 보관 숨김 · 종류 바꾸기 흐림. */
const JIRA: WorkCapabilities = {
  ...LOCAL, transition: { mode: 'allowed' }, resolution: { state: 'disabled', reason: 'Jira 는 해결 상태를 워크플로가 정합니다' }, itemArchive: { state: 'hidden' },
  kindChange: { state: 'disabled', reason: 'Jira 에서 바꾸세요' },
}

const STATUSES: WorkStatus[] = [
  { key: 'todo', label: '할 일', category: 'todo', order: 0, color: null },
  { key: 'doing', label: '개발 중', category: 'in_progress', order: 1, color: null },
  { key: 'done', label: '완료', category: 'done', order: 2, color: null },
]
const EPIC: WorkKind = { key: 'epic', label: 'Epic', childKinds: ['task'] }
const TASK: WorkKind = { key: 'task', label: 'Task', childKinds: [] }
const BUG: WorkKind = { key: 'bug', label: 'Bug', childKinds: [] }
const KINDS = [EPIC, TASK, BUG]

const item = (over: Partial<WorkItem> & { id: string; key: string }): WorkItem => ({
  bodyLock: null, doneAt: null, spaceKey: 's1', title: `제목 ${over.key}`, body: null, kind: TASK, statusKey: 'todo', category: 'todo', priority: 'medium', dueAt: null,
  parentId: null, placement: 'board', rank: over.key, resolution: null, openBlockerCount: 0, openBlockers: [], updatedAt: '', version: '1', relations: null, workLinks: [], ...over,
})
/** 보드 칸: 할 일 = K-1 · K-3 · K-4(순번), 개발 중 = K-2, 완료 = 비어 있음. K-4 의 부모 = K-3(Epic). */
const seedItems = (): WorkItem[] => [
  item({ id: 'i1', key: 'K-1', rank: '1' }),
  item({ id: 'i2', key: 'K-2', rank: '2', statusKey: 'doing', category: 'in_progress', priority: 'high' }),
  item({ id: 'i3', key: 'K-3', rank: '3', kind: EPIC, priority: 'low' }),
  item({ id: 'i4', key: 'K-4', rank: '4', parentId: 'i3', priority: null }),
]

const READS = new Set(['listSpaces', 'listStatuses', 'listItems', 'findByKey', 'getItem', 'getCreateMeta', 'listTransitions', 'listHistory', 'listChildren', 'listComments'])

let host: HTMLDivElement
let root: Root
let caps: WorkCapabilities
/** 두 번째 연결(c2) — 「전체」 출처 섞임 장면에서만 켠다. */
let jiraCaps: WorkCapabilities | null
/** 연결 → 출처의 작업(보관하면 빠지고 꺼내면 돌아온다). */
let store: Map<string, WorkItem[]>
let archived: Map<string, WorkItem[]>
let calls: { connectionId: string; call: WorkCall }[]
let stored: unknown
let closes: number
/** 실패로 답할 쓰기 — `${op}:${itemId}` → 이유. */
let refuse: Map<string, string>
/** 붙들 쓰기 — `${op}:${itemId}`. 풀기는 `release(열쇠)`. 늦음(30초)·잠금 장면을 만든다. */
let hold: Set<string>
let held: Map<string, (odd: boolean) => void>
/** 설정 알림 받는 쪽 — 시험이 연결 상태·세대를 바꿔 보낸다(키 없이 다시 읽기·연결 막힘). */
let pushSettings: ((value: WorkSettingsState) => void) | null
/** 설정의 연결 능력을 null(아직 모름)로 — r1 A. */
let capsUnknown: boolean
let connectionStatus: WorkSettingsState['connections'][number]['status']
let generation: number

const itemsOf = (connectionId: string): WorkItem[] => store.get(connectionId) ?? []

function respond(request: WorkRequest, result: Extract<WorkResponse, { ok: true }>['result']): WorkResponse {
  return { requestId: request.requestId, connectionId: request.connectionId, ok: true, result }
}
function fail(request: WorkRequest, message: string): WorkResponse {
  return { requestId: request.requestId, connectionId: request.connectionId, ok: false, error: { kind: 'unsupported', message, status: null } }
}
function patchItem({ connectionId, id, patch }: { connectionId: string; id: string; patch: Partial<WorkItem> }): WorkItem {
  const found = itemsOf(connectionId).find((entry) => entry.id === id)
  if (found === undefined) throw new Error(`없는 작업 ${id}`)
  const next = { ...found, ...patch, version: String(Number(found.version ?? '0') + 1) }
  store.set(connectionId, itemsOf(connectionId).map((entry) => (entry.id === id ? next : entry)))
  return next
}
function answer(request: WorkRequest): WorkResponse {
  const { call, connectionId } = request
  const refused = 'itemId' in call ? refuse.get(`${call.op}:${call.itemId}`) : undefined
  if (refused !== undefined) return fail(request, refused)
  const capsNow = connectionId === 'c2' ? (jiraCaps ?? JIRA) : caps
  switch (call.op) {
    case 'listSpaces': return respond(request, { op: 'listSpaces', spaces: [], capabilities: capsNow })
    case 'listStatuses': return respond(request, { op: 'listStatuses', statuses: STATUSES, kinds: KINDS })
    case 'listItems': return respond(request, { op: 'listItems', items: itemsOf(connectionId).filter((entry) => entry.spaceKey === call.spaceKey), nextCursor: null, truncated: false })
    case 'findByKey': return respond(request, { op: 'findByKey', item: itemsOf(connectionId).find((entry) => entry.key === call.key) ?? null })
    case 'getItem': {
      // 보관된 일감도 단건으로는 보관 표지와 함께 온다(LIFE-862 — 로컬·LA 출처 모양). 보관 되돌리기의 값 검사(CORR-34 R2)가 이 읽기를 쓴다.
      const kept = (archived.get(connectionId) ?? []).find((entry) => entry.id === call.itemId)
      const found = itemsOf(connectionId).find((entry) => entry.id === call.itemId) ?? (kept === undefined ? undefined : { ...kept, archived: true })
      return found === undefined ? fail(request, '없음') : respond(request, { op: 'getItem', item: found })
    }
    case 'listTransitions': return respond(request, { op: 'listTransitions', statusKeys: ['doing'], blocked: [] })
    case 'listChildren': return respond(request, { op: 'listChildren', items: itemsOf(connectionId).filter((entry) => entry.parentId === call.itemId) })
    case 'listComments': return respond(request, { op: 'listComments', comments: [] })
    case 'listHistory': return respond(request, { op: 'listHistory', entries: [] })
    case 'changeStatus': {
      const category = STATUSES.find((entry) => entry.key === call.statusKey)?.category ?? 'todo'
      return respond(request, { op: 'changeStatus', item: patchItem({ connectionId, id: call.itemId, patch: { statusKey: call.statusKey, category, resolution: category === 'done' ? (call.resolution ?? 'completed') : null } }) })
    }
    case 'updateItem': return respond(request, { op: 'updateItem', item: patchItem({ connectionId, id: call.itemId, patch: call.fields }) })
    case 'setPlacement': return respond(request, { op: 'setPlacement', item: patchItem({ connectionId, id: call.itemId, patch: { placement: call.placement } }) })
    case 'setParent': return respond(request, { op: 'setParent', item: patchItem({ connectionId, id: call.itemId, patch: { parentId: call.parentId } }) })
    case 'changeKind': {
      const kind = KINDS.find((entry) => entry.key === call.kindKey)
      if (kind === undefined) return fail(request, '없는 종류')
      return respond(request, { op: 'changeKind', item: patchItem({ connectionId, id: call.itemId, patch: { kind } }), changed: true })
    }
    case 'archiveItem': {
      const found = itemsOf(connectionId).find((entry) => entry.id === call.itemId)
      if (found === undefined) return fail(request, '없음')
      store.set(connectionId, itemsOf(connectionId).filter((entry) => entry.id !== call.itemId))
      archived.set(connectionId, [...(archived.get(connectionId) ?? []), found])
      return respond(request, { op: 'archiveItem', item: found })
    }
    case 'unarchiveItem': {
      const found = (archived.get(connectionId) ?? []).find((entry) => entry.id === call.itemId)
      if (found === undefined) return fail(request, '보관에 없음')
      archived.set(connectionId, (archived.get(connectionId) ?? []).filter((entry) => entry.id !== call.itemId))
      store.set(connectionId, [...itemsOf(connectionId), found])
      return respond(request, { op: 'unarchiveItem', item: found })
    }
    default: return fail(request, 'x')
  }
}

function settingsOf(): WorkSettingsState {
  const source = (id: string, name: string, keyPattern: string): WorkSettingsState['sources'][number] => ({ accountFields: [], tokenHint: null, queryPattern: null, id, name, mono: 'SA', addLabel: '', formTitle: '', tokenLabel: '', tokenPrefix: null, keyPattern, credential: 'none' })
  const connections: WorkSettingsState['connections'] = [{
    account: {}, id: 'c1', sourceId: 'src-a', name: 'Source A', mono: 'SA', tokenTail: 'wxyz', addedAt: 0, generation, status: connectionStatus, pending: null, error: null, checkedAt: 0,
    spaces: [{ key: 's1', name: 'corral', color: null, openCount: 3, hidden: false, capabilities: {} }, { key: 's2', name: 'other', color: null, openCount: 0, hidden: false, capabilities: {} }],
    hiddenSpaceKeys: [], capabilities: capsUnknown ? null : caps,
  }]
  if (jiraCaps !== null) {
    connections.push({
      account: {}, id: 'c2', sourceId: 'src-j', name: 'Jira', mono: 'JI', tokenTail: 'abcd', addedAt: 0, generation: 1, status: 'ok', pending: null, error: null, checkedAt: 0,
      spaces: [{ key: 'j1', name: 'jira', color: null, openCount: 1, hidden: false, capabilities: {} }], hiddenSpaceKeys: [], capabilities: jiraCaps,
    })
  }
  return { sources: [source('src-a', 'Source A', 'K-\\d+'), source('src-j', 'Jira', 'J-\\d+')], connections, repoDefaults: [] }
}

beforeEach(() => {
  toastCalls.length = 0
  toastLog.length = 0
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  caps = LOCAL
  jiraCaps = null
  store = new Map([['c1', seedItems()]])
  archived = new Map()
  calls = []
  stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'board' }
  closes = 0
  refuse = new Map()
  hold = new Set()
  held = new Map()
  pushSettings = null
  capsUnknown = false
  connectionStatus = 'ok'
  generation = 1
  Reflect.set(window, 'corral', {
    getUiPrefs: async () => ({ tasksPage: stored }),
    setUiPrefs: (patch: { tasksPage?: unknown }) => { if ('tasksPage' in patch) stored = patch.tasksPage },
    getWorkSettings: async () => settingsOf(),
    onWorkSettings: (listener: (value: WorkSettingsState) => void) => { pushSettings = listener; return () => { pushSettings = null } },
    workRequest: (request: WorkRequest) => {
      calls.push({ connectionId: request.connectionId, call: request.call })
      const heldKey = 'itemId' in request.call ? `${request.call.op}:${request.call.itemId}` : ''
      if (!hold.has(heldKey)) return Promise.resolve(answer(request))
      hold.delete(heldKey)
      return new Promise<WorkResponse>((resolve) => { held.set(heldKey, (odd) => resolve(odd ? oddOf(answer(request)) : answer(request))) })
    },
    workActivity: async () => ({ records: [] }),
    startWork: async () => null,
    startWorkStatus: async () => null,
    prRefreshItem: async () => ({ ok: true, recorded: 0 }),
  })
})
afterEach(() => {
  act(() => { toast.dismiss() })
  act(() => root.unmount())
  host.remove()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

/** 설정을 다시 보낸다(연결 상태·세대) — 세대가 바뀌면 페이지가 목록을 다시 읽는다(키 없이). */
async function republish(): Promise<void> {
  const listener = pushSettings
  if (listener === null) throw new Error('설정 구독 없음')
  act(() => listener(settingsOf()))
  await settle()
}
/** `odd` = 성공이지만 모양이 다른 답(다른 작업의 결과) — 단건 경로가 알림 없이 끝나는 갈래(r2 M). */
function release(heldKey: string, odd = false): void {
  const resolve = held.get(heldKey)
  if (resolve === undefined) throw new Error(`붙든 요청 없음: ${heldKey}`)
  held.delete(heldKey)
  resolve(odd)
}
function oddOf(response: WorkResponse): WorkResponse {
  if (!response.ok || response.result.op !== 'changeStatus') return response
  return { ...response, result: { ...response.result, item: { ...response.result.item, id: 'elsewhere' } } }
}
const settle = async (rounds = 8): Promise<void> => {
  for (let index = 0; index < rounds; index += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
async function render(): Promise<void> {
  act(() => root.render(createElement('div', null, createElement(TasksPageInPanel, {
    open: true, repos: [], activeRepoRoot: null, shortcut: '⌘I', yieldKeys: false, onClose: () => { closes += 1 }, onOpenSettings: () => {}, onOpenWorktree: () => {},
  }), createElement(Toaster))))
  await settle()
}
const q = (selector: string): HTMLElement | null => document.querySelector<HTMLElement>(selector)
const qa = (selector: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(selector)]
function el(selector: string): HTMLElement {
  const found = q(selector)
  if (found === null) throw new Error(`없음: ${selector}`)
  return found
}
function click(target: HTMLElement, init: MouseEventInit = {}): void {
  act(() => { target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init })) })
}
function mouse(target: EventTarget, name: string, init: MouseEventInit = {}): void {
  act(() => { target.dispatchEvent(new MouseEvent(name, { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 10, ...init })) })
}
function rightClick(target: HTMLElement): void {
  act(() => { target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 40, clientY: 60 })) })
}
/** keydown 하나 — 처리기가 막았는지(`defaultPrevented`)를 돌려준다. */
function key(target: EventTarget, init: KeyboardEventInit): boolean {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  act(() => { target.dispatchEvent(event) })
  return event.defaultPrevented
}
/** 지금 포커스 자리에서 키 — 사용자가 누르는 그 자리(document.activeElement)에서 난다. */
function press(init: KeyboardEventInit): boolean {
  return key(document.activeElement ?? document.body, init)
}
const card = (k: string): HTMLElement => el(`[data-tasks-board] [data-issue-card="${k}"]`)
const backlogRow = (k: string): HTMLElement => el(`[data-tasks-backlog] [data-issue-row="${k}"]`)
/** 지금 포커스된 카드·행의 키. */
const focusedKey = (): string | null => {
  const active = document.activeElement
  return active instanceof HTMLElement ? (active.getAttribute('data-issue-card') ?? active.getAttribute('data-issue-row')) : null
}
function focus(target: HTMLElement): void { act(() => target.focus()) }
const writes = (): WorkCall[] => calls.map((entry) => entry.call).filter((call) => !READS.has(call.op))
const multiKeys = (): string[] => qa('[data-multi-selected]').map((entry) => entry.getAttribute('data-issue-card') ?? entry.getAttribute('data-issue-row') ?? '')
const barCount = (): string | null => q('[data-bulk-count]')?.getAttribute('data-bulk-count') ?? null
const detailKey = (): string | null => q('[data-issue-detail]')?.getAttribute('data-issue-detail') ?? null
const menuAction = (name: string): HTMLElement => el(`[data-context-menu] [data-menu-action="${name}"]`)
const subLabels = (): string[] => qa('[data-context-submenu] [data-menu-action]').map((entry) => entry.textContent ?? '')
const bulkMenuLabels = (): string[] => qa('[data-bulk-menu] [data-menu-action]').map((entry) => entry.textContent ?? '')
function bulkMenuItem(label: string): HTMLElement {
  const found = qa('[data-bulk-menu] [data-menu-action]').find((entry) => entry.textContent === label)
  if (found === undefined) throw new Error(`막대 고르기 행 없음: ${label} — ${bulkMenuLabels().join(',')}`)
  return found
}
function undoLast(): void {
  const buttons = qa('[data-toast-undo]')
  const last = buttons.at(-1)
  if (last === undefined) throw new Error('되돌리기 버튼 없음')
  click(last)
}
const priorityOf = (k: string): WorkItem['priority'] | undefined => itemsOf('c1').find((entry) => entry.key === k)?.priority
/** X 로 여러 개 고르기 — 카드에 포커스 → X. */
function pick(keys: string[], at: (k: string) => HTMLElement = card): void {
  for (const k of keys) {
    focus(at(k))
    press({ key: 'x', code: 'KeyX' })
  }
}

describe('C1 키 이동 — 리스트·백로그', () => {
  it('백로그: J·↓ 다음 · K·↑ 이전 · 끝에서 멈춤 · preventDefault · 보이게 스크롤', async () => {
    const scrolled: string[] = []
    vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (this: HTMLElement) { scrolled.push(this.getAttribute('data-issue-row') ?? this.getAttribute('data-issue-card') ?? '') })
    await render()
    click(el('[data-tasks-view-tab="backlog"]'))
    await settle()
    focus(backlogRow('K-1'))
    expect(press({ key: 'j', code: 'KeyJ' })).toBe(true)
    expect(focusedKey()).toBe('K-2')
    press({ key: 'ArrowDown', code: 'ArrowDown' })
    expect(focusedKey()).toBe('K-3')
    press({ key: 'J', code: 'KeyJ' })
    press({ key: 'j', code: 'KeyJ' })
    expect(focusedKey()).toBe('K-4')
    // 끝 — 돌지 않고 멈춘다(그래도 페이지 스크롤은 막는다).
    expect(press({ key: 'ArrowDown', code: 'ArrowDown' })).toBe(true)
    expect(focusedKey()).toBe('K-4')
    press({ key: 'k', code: 'KeyK' })
    press({ key: 'ArrowUp', code: 'ArrowUp' })
    expect(focusedKey()).toBe('K-2')
    press({ key: 'k', code: 'KeyK' })
    press({ key: 'k', code: 'KeyK' })
    expect(focusedKey()).toBe('K-1')
    expect(scrolled).toEqual(['K-2', 'K-3', 'K-4', 'K-3', 'K-2', 'K-1'])
    // ←/→ 는 한 줄 배치에서 아무 일 없음.
    press({ key: 'ArrowRight', code: 'ArrowRight' })
    expect(focusedKey()).toBe('K-1')
    expect(writes()).toEqual([])
  })

  it('리스트: 그려진 순서(그룹 순)대로 이동 · 포커스가 페이지 몸통이면 첫 항목 · Tab 도달(tabIndex 0) 그대로', async () => {
    await render()
    click(el('[data-tasks-view-tab="list"]'))
    await settle()
    const order = qa('[data-tasks-list] [data-nav-uid]').map((entry) => entry.getAttribute('data-issue-row'))
    expect(order).toHaveLength(4)
    for (const entry of qa('[data-tasks-list] [data-nav-uid]')) expect(entry.tabIndex).toBe(0)
    focus(el('[data-tasks-page]'))
    press({ key: 'j', code: 'KeyJ' })
    expect(focusedKey()).toBe(order[0])
    const visited = [focusedKey()]
    for (let index = 0; index < 5; index += 1) {
      press({ key: 'j', code: 'KeyJ' })
      visited.push(focusedKey())
    }
    expect(visited).toEqual([...order, order[3], order[3]])
  })
})

describe('C2 키 이동 — 보드 2차원', () => {
  it('↑↓ = 같은 칸 · ←→ = 카드 있는 가까운 옆 칸(높이 맞춤) · J·K = 레인 → 칸 → 카드 · 끝에서 멈춤', async () => {
    await render()
    focus(card('K-1'))
    press({ key: 'ArrowDown', code: 'ArrowDown' })
    expect(focusedKey()).toBe('K-3')
    press({ key: 'ArrowRight', code: 'ArrowRight' })
    // 개발 중 칸에는 K-2 하나 — 순번 1 에 가장 가까운 카드.
    expect(focusedKey()).toBe('K-2')
    // 완료 칸은 비어 있다 — 건너뛸 칸도 없어 멈춘다.
    press({ key: 'ArrowRight', code: 'ArrowRight' })
    expect(focusedKey()).toBe('K-2')
    press({ key: 'ArrowLeft', code: 'ArrowLeft' })
    expect(focusedKey()).toBe('K-1')
    press({ key: 'ArrowUp', code: 'ArrowUp' })
    expect(focusedKey()).toBe('K-1')
    const visited: (string | null)[] = []
    for (let index = 0; index < 5; index += 1) {
      press({ key: 'j', code: 'KeyJ' })
      visited.push(focusedKey())
    }
    expect(visited).toEqual(['K-3', 'K-4', 'K-2', 'K-2', 'K-2'])
    press({ key: 'k', code: 'KeyK' })
    expect(focusedKey()).toBe('K-4')
  })

  it('묶기=부모 — J 순서 = 그려진 레인 순서, 접힌 레인의 카드는 건너뛴다', async () => {
    await render()
    const select = el('[data-tasks-swimlane]')
    act(() => {
      if (!(select instanceof HTMLSelectElement)) throw new Error('select 아님')
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(select, 'parent')
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await settle()
    const order = qa('[data-tasks-board] [data-nav-uid]').map((entry) => entry.getAttribute('data-issue-card'))
    expect(order).toContain('K-4')
    focus(el('[data-tasks-page]'))
    const visited: (string | null)[] = []
    for (let index = 0; index < order.length; index += 1) {
      press({ key: 'j', code: 'KeyJ' })
      visited.push(focusedKey())
    }
    expect(visited).toEqual(order)
    // K-4 가 든 레인(부모 K-3)을 접는다 → 그 카드는 그려지지 않고 J 도 건너뛴다.
    const lane = el('[data-tasks-board] [data-issue-card="K-4"]').closest<HTMLElement>('[data-board-lane]')
    if (lane === null) throw new Error('레인 없음')
    click(el(`[data-board-lane="${lane.getAttribute('data-board-lane') ?? ''}"] [data-lane-toggle]`))
    await settle()
    focus(el('[data-tasks-page]'))
    const after: (string | null)[] = []
    for (let index = 0; index < order.length; index += 1) {
      press({ key: 'j', code: 'KeyJ' })
      after.push(focusedKey())
    }
    expect(after).not.toContain('K-4')
  })
})

describe('C3 Enter 열기', () => {
  it('포커스 카드 Enter = 그 상세 열림(이미 보이면 닫지 않음) · 포커스는 카드에 · 상세는 J 를 따라가지 않는다', async () => {
    await render()
    focus(card('K-1'))
    expect(press({ key: 'Enter', code: 'Enter' })).toBe(true)
    await settle()
    expect(detailKey()).toBe('K-1')
    expect(focusedKey()).toBe('K-1')
    press({ key: 'Enter', code: 'Enter' })
    await settle()
    expect(detailKey()).toBe('K-1')
    expect(q('[data-panel-shown="true"]')).not.toBeNull()
    press({ key: 'j', code: 'KeyJ' })
    await settle()
    expect(focusedKey()).toBe('K-3')
    expect(detailKey()).toBe('K-1')
    expect(writes()).toEqual([])
  })

  it('카드 안 버튼(▶ 시작)에 포커스면 Enter 는 그 버튼 몫 — 페이지는 막지 않고 상세도 안 연다', async () => {
    await render()
    const start = el('[data-tasks-board] [data-issue-card="K-1"] [data-item-work="start"]')
    focus(start)
    expect(press({ key: 'Enter', code: 'Enter' })).toBe(false)
    await settle()
    expect(detailKey()).toBeNull()
  })
})

describe('C4 메뉴 글자 진입', () => {
  it('S = 상태 갈래가 펼쳐진 메뉴 → ↓ Enter = changeStatus 1 · P·D = 우선순위·마감 갈래 · 한글 자판(ㄴ / KeyS)도', async () => {
    await render()
    focus(card('K-1'))
    press({ key: 's', code: 'KeyS' })
    expect(q('[data-item-menu="menu"]')?.getAttribute('data-item-menu-key')).toBe('K-1')
    expect(q('[data-context-submenu="menu:status"]')).not.toBeNull()
    expect(subLabels()).toContain('개발 중')
    expect(writes()).toEqual([])
    press({ key: 'ArrowDown', code: 'ArrowDown' })
    press({ key: 'Enter', code: 'Enter' })
    await settle()
    expect(writes().map((call) => (call.op === 'changeStatus' ? [call.op, call.itemId, call.statusKey] : [call.op]))).toEqual([['changeStatus', 'i1', 'doing']])
    // 닫힌 뒤 포커스는 연 카드로(R4).
    await settle()
    expect(focusedKey()).toBe('K-1')
    press({ key: 'p', code: 'KeyP' })
    expect(q('[data-context-submenu="menu:priority"]')).not.toBeNull()
    press({ key: 'Escape', code: 'Escape' })
    await settle()
    expect(q('[data-item-menu]')).toBeNull()
    focus(card('K-1'))
    press({ key: 'ㅇ', code: 'KeyD' })
    expect(q('[data-context-submenu="menu:due"]')).not.toBeNull()
    press({ key: 'Escape', code: 'Escape' })
    await settle()
    focus(card('K-3'))
    press({ key: 'ㄴ', code: 'KeyS' })
    expect(q('[data-item-menu]')?.getAttribute('data-item-menu-key')).toBe('K-3')
    expect(q('[data-context-submenu="menu:status"]')).not.toBeNull()
    expect(writes()).toHaveLength(1)
  })

  it('다중 선택이 있으면 S·P = 막대의 고르기, D = 아무 일 없음', async () => {
    await render()
    pick(['K-1', 'K-3'])
    press({ key: 'd', code: 'KeyD' })
    expect(q('[data-context-menu]')).toBeNull()
    press({ key: 's', code: 'KeyS' })
    expect(q('[data-bulk-menu="status"]')).not.toBeNull()
    expect(q('[data-item-menu]')).toBeNull()
    press({ key: 'Escape', code: 'Escape' })
    await settle()
    press({ key: 'p', code: 'KeyP' })
    expect(q('[data-bulk-menu="priority"]')).not.toBeNull()
    expect(writes()).toEqual([])
  })
})

describe('C5 키 안내 줄', () => {
  it('보기마다 지금 쓸 수 있는 키 · 다중 선택이면 「N건 선택」 맥락 · 작업 중 보기는 이동 키 없음', async () => {
    await render()
    const line = (): string => q('[data-tasks-keys]')?.textContent ?? ''
    expect(q('[data-tasks-keys]')?.getAttribute('data-tasks-keys')).toBe('nav')
    for (const word of ['이동', 'Enter', '열기', 'X', 'S', '상태', 'P', '우선순위', 'D', '마감', '⇧F10', '메뉴', 'C', '만들기', '/', '검색']) expect(line()).toContain(word)
    expect(line()).toContain('←→')
    pick(['K-1', 'K-2'])
    expect(q('[data-tasks-keys]')?.getAttribute('data-tasks-keys')).toBe('selection')
    expect(line()).toContain('2건 선택')
    expect(line()).toContain('해제')
    expect(line()).not.toContain('마감')
    press({ key: 'Escape', code: 'Escape' })
    click(el('[data-tasks-view-tab="working"]'))
    await settle()
    expect(q('[data-tasks-keys]')?.getAttribute('data-tasks-keys')).toBe('basic')
    expect(line()).not.toContain('이동')
    expect(line()).toContain('만들기')
  })
})

describe('C6 다중 선택 — 넣고 빼기', () => {
  it('X 토글 · ⌘클릭 토글(상세 안 열림) · Shift 클릭 범위(그려진 순서) · 표지는 is-selected 와 다르다', async () => {
    await render()
    focus(card('K-1'))
    press({ key: 'x', code: 'KeyX' })
    expect(multiKeys()).toEqual(['K-1'])
    expect(q('[data-tasks-board] [data-issue-card="K-1"] [data-multi-check]')).not.toBeNull()
    press({ key: 'X', code: 'KeyX' })
    expect(multiKeys()).toEqual([])
    click(card('K-2'), { metaKey: true })
    await settle()
    expect(multiKeys()).toEqual(['K-2'])
    expect(detailKey()).toBeNull()
    // Shift 클릭 — 기준점(K-2)부터 K-3 까지 읽기 순서(K-1 · K-3 · K-4 · K-2) 범위 = K-3 · K-4 · K-2.
    click(card('K-3'), { shiftKey: true })
    await settle()
    expect(multiKeys().sort()).toEqual(['K-2', 'K-3', 'K-4'])
    expect(detailKey()).toBeNull()
    expect(card('K-3').classList.contains('is-selected')).toBe(false)
    expect(card('K-3').classList.contains('is-multi-selected')).toBe(true)
    expect(writes()).toEqual([])
  })

  it('Shift+J/K/↓ = 지나간 항목을 더함 · ⌘·Shift 누른 채 끌어도 끌기가 시작되지 않는다(쓰기 0)', async () => {
    await render()
    click(el('[data-tasks-view-tab="backlog"]'))
    await settle()
    focus(backlogRow('K-1'))
    press({ key: 'J', code: 'KeyJ', shiftKey: true })
    press({ key: 'ArrowDown', code: 'ArrowDown', shiftKey: true })
    expect(multiKeys().sort()).toEqual(['K-1', 'K-2', 'K-3'])
    expect(focusedKey()).toBe('K-3')
    click(el('[data-tasks-view-tab="board"]'))
    await settle()
    const target = el('[data-drop-zone^="col:"]')
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(target)
    mouse(card('K-4'), 'mousedown', { metaKey: true })
    mouse(target, 'mousemove', { clientX: 200, clientY: 300, metaKey: true })
    await settle()
    expect(q('.tasks-drag-preview')).toBeNull()
    mouse(target, 'mouseup', { clientX: 200, clientY: 300, metaKey: true })
    await settle()
    expect(writes()).toEqual([])
  })
})

describe('C7 다중 선택 — 수명', () => {
  it('일반 클릭 = 비움 + 상세 열기 · 보기 전환 = 유지 · Enter 열기 = 비움', async () => {
    await render()
    pick(['K-1', 'K-2'])
    click(el('[data-tasks-view-tab="list"]'))
    await settle()
    expect(barCount()).toBe('2')
    click(el('[data-tasks-view-tab="board"]'))
    await settle()
    expect(barCount()).toBe('2')
    click(card('K-3'))
    await settle()
    expect(barCount()).toBeNull()
    expect(multiKeys()).toEqual([])
    expect(detailKey()).toBe('K-3')
    pick(['K-1'])
    expect(barCount()).toBe('1')
    focus(card('K-2'))
    press({ key: 'Enter', code: 'Enter' })
    await settle()
    expect(barCount()).toBeNull()
    expect(detailKey()).toBe('K-2')
  })

  it('스페이스 바꾸기 = 비움', async () => {
    await render()
    pick(['K-1', 'K-2'])
    click(el('[data-space-switch]'))
    click(el('[data-space-row="s2"]'))
    await settle()
    click(el('[data-space-switch]'))
    click(el('[data-space-row="s1"]'))
    await settle()
    expect(multiKeys()).toEqual([])
    expect(barCount()).toBeNull()
  })

  it('키 없이 목록만 다시 받음 — 출처에서 빠진 작업은 조용히 빠지고 막대 수가 준다(토스트 없음)', async () => {
    await render()
    pick(['K-1', 'K-2'])
    expect(barCount()).toBe('2')
    // 바깥에서 K-1 이 사라졌다(다른 곳에서 보관) — 다음 다시 읽기에 빠진다. 다시 읽기는 다른 작업(K-4)의 우클릭 보관이 부른다(선택 키를 누르지 않는다).
    store.set('c1', itemsOf('c1').filter((entry) => entry.key !== 'K-1'))
    rightClick(card('K-4'))
    click(menuAction('archive'))
    await settle()
    expect(barCount()).toBe('1')
    expect(multiKeys()).toEqual(['K-2'])
    expect(toastCalls.filter((text) => text.includes('K-1'))).toEqual([])
  })
})

describe('C8 Esc 단계', () => {
  it('선택이 있으면 Esc 한 번 = 해제만(상세 패널·페이지 그대로), 다음 Esc 부터 기존 단계 · 입력 중이면 blur 가 먼저', async () => {
    await render()
    click(card('K-3'))
    await settle()
    expect(detailKey()).toBe('K-3')
    pick(['K-1', 'K-2'])
    const search = el('[data-tasks-search]')
    focus(search)
    key(search, { key: 'Escape', code: 'Escape' })
    expect(document.activeElement).not.toBe(search)
    expect(barCount()).toBe('2')
    key(document.body, { key: 'Escape', code: 'Escape' })
    await settle()
    expect(barCount()).toBeNull()
    expect(q('[data-panel-shown="true"]')).not.toBeNull()
    expect(closes).toBe(0)
    key(document.body, { key: 'Escape', code: 'Escape' })
    await settle()
    expect(q('[data-panel-shown="false"]')).not.toBeNull()
    expect(closes).toBe(0)
    key(document.body, { key: 'Escape', code: 'Escape' })
    expect(closes).toBe(1)
  })
})

describe('C9 일괄 막대', () => {
  it('「N건 선택」 · 상태·우선순위·배치·부모·보관·해제 · 상태 행 = 갈래 두 행 · 부모 후보 = 대상 모든 종류를 받는 작업(대상·자손 제외)', async () => {
    await render()
    pick(['K-1', 'K-4'])
    expect(q('[data-bulk-count]')?.textContent).toBe('2건 선택')
    expect(qa('[data-bulk-action]').map((entry) => entry.getAttribute('data-bulk-action'))).toEqual(['status', 'priority', 'placement', 'parent', 'archive'])
    expect(q('[data-bulk-clear]')).not.toBeNull()
    for (const button of qa('[data-bulk-action]')) expect(button.getAttribute('aria-disabled')).toBeNull()
    click(el('[data-bulk-action="status"]'))
    expect(bulkMenuLabels()).toEqual(['할 일', '개발 중', '완료함', '취소함'])
    press({ key: 'Escape', code: 'Escape' })
    await settle()
    click(el('[data-bulk-action="placement"]'))
    expect(bulkMenuLabels()).toEqual(['보드', '백로그'])
    press({ key: 'Escape', code: 'Escape' })
    await settle()
    click(el('[data-bulk-action="parent"]'))
    expect(bulkMenuLabels()).toEqual(['부모 없음(떼기)', 'K-3 제목 K-3'])
    press({ key: 'Escape', code: 'Escape' })
    await settle()
    // Epic(K-3)이 섞이면 대상 모든 종류(Epic·Task)를 받는 작업이 없다 — 빈 이유. K-3 은 자기 자신이라 후보도 아니다.
    focus(card('K-3'))
    press({ key: 'x', code: 'KeyX' })
    click(el('[data-bulk-action="parent"]'))
    expect(bulkMenuLabels()).toEqual(['부모 없음(떼기)'])
    expect(q('[data-bulk-menu]')?.textContent).toContain('받아 둔 목록에 없습니다')
    press({ key: 'Escape', code: 'Escape' })
    await settle()
    click(el('[data-bulk-clear]'))
    expect(barCount()).toBeNull()
    expect(writes()).toEqual([])
  })
})

describe('C10 일괄 쓰기', () => {
  it('우선순위 — 대상마다 updateItem 1(같은 값 0) · 토스트 1개 「N건 …」 · 단건 토스트가 쌓이지 않는다', async () => {
    await render()
    pick(['K-1', 'K-2', 'K-3'])
    toastCalls.length = 0
    click(el('[data-bulk-action="priority"]'))
    click(bulkMenuItem('높음'))
    await settle()
    expect(writes()).toEqual([
      { op: 'updateItem', itemId: 'i1', fields: { priority: 'high' }, ifVersion: null },
      { op: 'updateItem', itemId: 'i3', fields: { priority: 'high' }, ifVersion: null },
    ])
    expect(toastCalls).toEqual(['2건 우선순위 → 높음되돌리기'])
  })

  it('상태·배치·부모·보관 — 단건 경로 op 그대로 N회 · 실패한 대상만 원복 · 실패 문구', async () => {
    await render()
    pick(['K-1', 'K-3'])
    click(el('[data-bulk-action="status"]'))
    click(bulkMenuItem('개발 중'))
    await settle()
    expect(writes().map((call) => [call.op, 'itemId' in call ? call.itemId : ''])).toEqual([['changeStatus', 'i1'], ['changeStatus', 'i3']])
    calls = []
    toastCalls.length = 0
    refuse.set('setPlacement:i3', '출처가 거절')
    click(el('[data-bulk-action="placement"]'))
    click(bulkMenuItem('백로그'))
    await settle()
    expect(writes().map((call) => call.op)).toEqual(['setPlacement', 'setPlacement'])
    expect(toastCalls).toHaveLength(1)
    expect(toastCalls[0]).toContain('1건 배치 → 백로그')
    expect(toastCalls[0]).toContain('1건 실패 — K-3(출처가 거절)')
    // 실패한 K-3 만 보드에 남는다(원복), K-1 은 백로그로 빠졌다.
    expect(q('[data-tasks-board] [data-issue-card="K-3"]')).not.toBeNull()
    expect(q('[data-tasks-board] [data-issue-card="K-1"]')).toBeNull()
    calls = []
    toastCalls.length = 0
    click(el('[data-bulk-action="parent"]'))
    click(bulkMenuItem('부모 없음(떼기)'))
    await settle()
    // K-3 은 이미 부모 없음 — 0회. (K-1 은 백로그로 가서 보드 대상이 아니다.)
    expect(writes()).toEqual([])
    focus(card('K-4'))
    press({ key: 'x', code: 'KeyX' })
    click(el('[data-bulk-action="parent"]'))
    click(bulkMenuItem('부모 없음(떼기)'))
    await settle()
    expect(writes()).toEqual([{ op: 'setParent', itemId: 'i4', spaceKey: 's1', parentId: null, ifVersion: null }])
    calls = []
    toastCalls.length = 0
    click(el('[data-bulk-action="archive"]'))
    await settle()
    // 대상 = 그려진 순서(할 일 K-4 → 개발 중 K-3).
    expect(writes()).toEqual([{ op: 'archiveItem', itemId: 'i4' }, { op: 'archiveItem', itemId: 'i3' }])
    expect(toastCalls).toEqual(['2건 보관했습니다되돌리기'])
    expect(q('[data-tasks-board] [data-issue-card="K-3"]')).toBeNull()
    expect(barCount()).toBeNull()
  })
})

describe('C11 일괄 되돌리기 · 단건 보관 되돌리기', () => {
  it('되돌리기 1번 = 성공 대상마다 이전 값으로 1회 · 그 뒤 바뀐 대상은 건너뛰고 수를 알린다 · 결과 토스트 1개', async () => {
    await render()
    pick(['K-1', 'K-3'])
    click(el('[data-bulk-action="priority"]'))
    click(bulkMenuItem('가장 높음'))
    await settle()
    expect(priorityOf('K-1')).toBe('highest')
    // 그 뒤 K-1 우선순위를 우클릭 메뉴로 다시 바꿨다.
    rightClick(card('K-1'))
    click(menuAction('menu:priority'))
    click(qa('[data-context-submenu] [data-menu-action]').find((entry) => entry.textContent === '낮음') ?? el('missing'))
    await settle()
    calls = []
    toastCalls.length = 0
    const undo = qa('[data-toast-undo]').find((entry) => entry.closest('[data-toast]')?.textContent?.includes('2건') === true)
    if (undo === undefined) throw new Error('일괄 되돌리기 버튼 없음')
    click(undo)
    await settle()
    expect(writes()).toEqual([{ op: 'updateItem', itemId: 'i3', fields: { priority: 'low' }, ifVersion: null }])
    expect(priorityOf('K-1')).toBe('low')
    expect(toastCalls).toEqual(['1건 되돌렸습니다 · 1건은 그 뒤 바뀌어 되돌리지 않았습니다'])
  })

  it('일괄 보관 되돌리기 = unarchiveItem 대상마다 1 · 목록에 돌아온다', async () => {
    await render()
    pick(['K-1', 'K-2'])
    click(el('[data-bulk-action="archive"]'))
    await settle()
    expect(q('[data-tasks-board] [data-issue-card="K-1"]')).toBeNull()
    calls = []
    undoLast()
    await settle()
    expect(writes()).toEqual([{ op: 'unarchiveItem', itemId: 'i1' }, { op: 'unarchiveItem', itemId: 'i2' }])
    expect(q('[data-tasks-board] [data-issue-card="K-1"]')).not.toBeNull()
    expect(q('[data-tasks-board] [data-issue-card="K-2"]')).not.toBeNull()
  })

  it('단건 보관(우클릭) 토스트에도 되돌리기 — unarchiveItem 1 · 목록에 돌아온다', async () => {
    await render()
    rightClick(card('K-1'))
    click(menuAction('archive'))
    await settle()
    expect(writes()).toEqual([{ op: 'archiveItem', itemId: 'i1' }])
    expect(q('[data-tasks-board] [data-issue-card="K-1"]')).toBeNull()
    undoLast()
    await settle()
    expect(writes()).toEqual([{ op: 'archiveItem', itemId: 'i1' }, { op: 'unarchiveItem', itemId: 'i1' }])
    expect(q('[data-tasks-board] [data-issue-card="K-1"]')).not.toBeNull()
  })
})

describe('C12 메뉴 「부모 바꾸기…」', () => {
  it('피커(후보 = 받아 둔 같은 스페이스) → 고름 = setParent 1 · 지금 부모 다시 = 0 · 되돌리기 = 이전 부모', async () => {
    await render()
    rightClick(card('K-1'))
    click(menuAction('menu:parent'))
    expect(q('[data-parent-picker="K-1"]')).not.toBeNull()
    expect(qa('[data-parent-pick]').map((entry) => entry.getAttribute('data-parent-pick'))).toEqual(['none', 'K-3'])
    click(el('[data-parent-pick="K-3"]'))
    await settle()
    expect(q('[data-parent-picker]')).toBeNull()
    expect(writes()).toEqual([{ op: 'setParent', itemId: 'i1', spaceKey: 's1', parentId: 'i3', ifVersion: null }])
    undoLast()
    await settle()
    expect(writes().at(-1)).toEqual({ op: 'setParent', itemId: 'i1', spaceKey: 's1', parentId: null, ifVersion: null })
    calls = []
    rightClick(card('K-4'))
    click(menuAction('menu:parent'))
    click(el('[data-parent-pick="K-3"]'))
    await settle()
    expect(writes()).toEqual([])
    // Esc = 보내지 않고 닫힘, 포커스는 연 카드로.
    rightClick(card('K-1'))
    click(menuAction('menu:parent'))
    key(el('[data-parent-search]'), { key: 'Escape', code: 'Escape' })
    await settle()
    expect(q('[data-parent-picker]')).toBeNull()
    expect(writes()).toEqual([])
  })

  it('parentChange disabled = 흐림 + 이유 · 눌러도 피커·쓰기 0 · hidden = 항목 없음', async () => {
    caps = { ...LOCAL, parentChange: { state: 'disabled', reason: '부모 꺼짐(cap-parent-off)' } }
    await render()
    rightClick(card('K-1'))
    const entry = menuAction('menu:parent')
    expect(entry.getAttribute('aria-disabled')).toBe('true')
    expect(entry.getAttribute('title')).toContain('cap-parent-off')
    click(entry)
    await settle()
    expect(q('[data-parent-picker]')).toBeNull()
    expect(writes()).toEqual([])
    press({ key: 'Escape', code: 'Escape' })
    act(() => root.unmount())
    root = createRoot(host)
    caps = { ...LOCAL, parentChange: { state: 'hidden' } }
    await render()
    rightClick(card('K-1'))
    expect(q('[data-context-menu] [data-menu-action="menu:parent"]')).toBeNull()
  })
})

describe('C13 메뉴 「종류 바꾸기 ▸」', () => {
  it('행 = 종류(지금 ✓) · 규칙 밖 흐림 + 이유 · 고름 = changeKind 1 · 되돌리기 · 지금 종류 = 0', async () => {
    await render()
    rightClick(card('K-4'))
    click(menuAction('menu:kind'))
    expect(subLabels()).toEqual(['Epic', '✓ Task', 'Bug'])
    const epic = qa('[data-context-submenu] [data-menu-action]').find((entry) => entry.textContent === 'Epic') ?? el('missing')
    expect(epic.getAttribute('aria-disabled')).toBe('true')
    expect(epic.getAttribute('title')).toContain('부모 K-3(Epic) 아래에 둘 수 없음')
    click(epic)
    click(qa('[data-context-submenu] [data-menu-action]').find((entry) => entry.textContent === '✓ Task') ?? el('missing'))
    await settle()
    expect(writes()).toEqual([])
    // K-3(Epic) 은 자식 K-4(Task) 를 받고 있다 — 다 받은 목록이라 Bug 로는 흐림.
    rightClick(card('K-3'))
    click(menuAction('menu:kind'))
    const bug = qa('[data-context-submenu] [data-menu-action]').find((entry) => entry.textContent === 'Bug') ?? el('missing')
    expect(bug.getAttribute('title')).toContain('받을 수 없는 자식: K-4')
    press({ key: 'Escape', code: 'Escape' })
    await settle()
    rightClick(card('K-1'))
    click(menuAction('menu:kind'))
    click(qa('[data-context-submenu] [data-menu-action]').find((entry) => entry.textContent === 'Bug') ?? el('missing'))
    await settle()
    expect(writes()).toEqual([{ op: 'changeKind', itemId: 'i1', kindKey: 'bug', ifVersion: null }])
    expect(itemsOf('c1').find((entry) => entry.key === 'K-1')?.kind.key).toBe('bug')
    undoLast()
    await settle()
    expect(writes().at(-1)).toEqual({ op: 'changeKind', itemId: 'i1', kindKey: 'task', ifVersion: null })
  })

  it('출처 거절 = 이유 토스트 + 원복 · kindChange disabled = 흐림 + 이유 · 쓰기 0', async () => {
    refuse.set('changeKind:i1', '보관된 자식이 받지 못함')
    await render()
    rightClick(card('K-1'))
    click(menuAction('menu:kind'))
    click(qa('[data-context-submenu] [data-menu-action]').find((entry) => entry.textContent === 'Bug') ?? el('missing'))
    await settle()
    expect(writes()).toEqual([{ op: 'changeKind', itemId: 'i1', kindKey: 'bug', ifVersion: null }])
    expect(toastCalls.some((text) => text.includes('K-1 — 보관된 자식이 받지 못함'))).toBe(true)
    expect(q('[data-tasks-board] [data-issue-card="K-1"] .tasks-kind')?.getAttribute('aria-label')).toBe('Task')
    act(() => root.unmount())
    root = createRoot(host)
    calls = []
    caps = { ...LOCAL, kindChange: { state: 'disabled', reason: '종류 꺼짐(cap-kind-off)' } }
    await render()
    rightClick(card('K-1'))
    const entry = menuAction('menu:kind')
    expect(entry.getAttribute('aria-disabled')).toBe('true')
    expect(entry.getAttribute('title')).toContain('cap-kind-off')
    click(entry)
    await settle()
    expect(q('[data-context-submenu]')).toBeNull()
    expect(writes()).toEqual([])
  })
})

describe('C14 기존 키·동작 보존 — 겹침 장면', () => {
  it('① 상세 host 안 포커스에서 J·→ = 상세 몫(페이지 이동 0)', async () => {
    await render()
    focus(card('K-1'))
    press({ key: 'Enter', code: 'Enter' })
    await settle()
    const inside = qa('[data-task-detail-host] button').at(0)
    if (inside === undefined) throw new Error('상세 안 버튼 없음')
    focus(inside)
    expect(key(inside, { key: 'j', code: 'KeyJ' })).toBe(false)
    expect(document.activeElement).toBe(inside)
    key(inside, { key: 'ArrowRight', code: 'ArrowRight' })
    expect(focusedKey()).toBeNull()
    expect(multiKeys()).toEqual([])
  })

  it('② 메뉴·칸 편집기 열림 중 J·X·S = 그 표면 몫 ③ 마감 칸 입력 중 J = 글자', async () => {
    await render()
    focus(card('K-1'))
    rightClick(card('K-1'))
    press({ key: 'j', code: 'KeyJ' })
    press({ key: 'x', code: 'KeyX' })
    press({ key: 's', code: 'KeyS' })
    expect(multiKeys()).toEqual([])
    expect(q('[data-item-menu]')?.getAttribute('data-item-menu-key')).toBe('K-1')
    expect(q('[data-context-submenu]')).toBeNull()
    press({ key: 'Escape', code: 'Escape' })
    await settle()
    click(el('[data-tasks-view-tab="list"]'))
    await settle()
    click(el('[data-tasks-list] [data-issue-row="K-1"] [data-cell-edit="due"]'))
    const input = el('[data-due-input]')
    expect(document.activeElement).toBe(input)
    expect(key(input, { key: 'j', code: 'KeyJ' })).toBe(false)
    expect(document.activeElement).toBe(input)
    expect(writes()).toEqual([])
  })

  it('④ 한글 자판(ㅓ / KeyJ) = 이동 · 조합 중(isComposing)·keyCode 229 = 양보 · ⌘J = 양보', async () => {
    await render()
    focus(card('K-1'))
    press({ key: 'ㅓ', code: 'KeyJ' })
    expect(focusedKey()).toBe('K-3')
    expect(press({ key: 'ㅓ', code: 'KeyJ', isComposing: true })).toBe(false)
    expect(focusedKey()).toBe('K-3')
    expect(press({ key: 'Process', code: 'KeyJ', keyCode: 229 })).toBe(false)
    expect(focusedKey()).toBe('K-3')
    expect(press({ key: 'j', code: 'KeyJ', metaKey: true })).toBe(false)
    expect(focusedKey()).toBe('K-3')
    // 기존 C(만들기)·1–4(보기) 키는 그대로.
    press({ key: '3', code: 'Digit3' })
    await settle()
    expect(q('[data-tasks-page]')?.getAttribute('data-tasks-view')).toBe('list')
  })

  it('⑤ 다중 선택 중 끌기 = 잡은 카드 하나만 이동', async () => {
    await render()
    pick(['K-1', 'K-3'])
    // 개발 중 칸(K-2 가 있는 칸)의 놓기 영역.
    const target = card('K-2').closest('[data-board-column]')?.querySelector<HTMLElement>('[data-drop-zone]') ?? el('missing')
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(target)
    mouse(card('K-4'), 'mousedown')
    mouse(target, 'mousemove', { clientX: 120, clientY: 300 })
    await settle()
    mouse(target, 'mouseup', { clientX: 120, clientY: 300 })
    await settle()
    expect(writes().map((call) => [call.op, 'itemId' in call ? call.itemId : ''])).toEqual([['changeStatus', 'i4']])
  })
})

describe('C15 다른 출처 — R1(흐린 동작 = 쓰기 0, 켜진 동작 = 쓰기 ≥ 1)', () => {
  it('막대: placement hidden·itemArchive disabled·잠금 = 흐림 + 이유 · 눌러도·키로 골라도 쓰기 0 · 켜진 우선순위 = 쓰기 2', async () => {
    caps = { ...LOCAL, placement: { state: 'hidden' }, itemArchive: { state: 'disabled', reason: '보관 꺼짐(cap-archive-off)' } }
    await render()
    pick(['K-1', 'K-3'])
    const placement = el('[data-bulk-action="placement"]')
    expect(placement.getAttribute('aria-disabled')).toBe('true')
    expect(placement.getAttribute('title')).toContain('배치를 쓰지 않습니다')
    click(placement)
    expect(q('[data-bulk-menu]')).toBeNull()
    const archive = el('[data-bulk-action="archive"]')
    expect(archive.getAttribute('title')).toContain('cap-archive-off')
    expect(q('[data-bulk-reason="archive"]')?.textContent).toContain('cap-archive-off')
    click(archive)
    await settle()
    expect(writes()).toEqual([])
    click(el('[data-bulk-action="priority"]'))
    click(bulkMenuItem('우선순위 없음'))
    await settle()
    expect(writes().map((call) => call.op)).toEqual(['updateItem', 'updateItem'])
  })

  it('「전체」 출처 섞임(로컬 + Jira 모양) — 상태(여러 스페이스·허용 전이)·보관(Jira 숨김)·부모 흐림, S 키도 쓰기 0 · 우선순위는 둘 다 1회씩', async () => {
    jiraCaps = JIRA
    store.set('c2', [item({ id: 'j1', key: 'J-1', spaceKey: 'j1', rank: '1' })])
    stored = { space: { kind: 'all' }, view: 'board' }
    await render()
    pick(['K-1', 'J-1'])
    expect(barCount()).toBe('2')
    for (const action of ['status', 'archive', 'parent']) expect(el(`[data-bulk-action="${action}"]`).getAttribute('aria-disabled')).toBe('true')
    expect(el('[data-bulk-action="archive"]').getAttribute('title')).toContain('J-1')
    press({ key: 's', code: 'KeyS' })
    expect(q('[data-bulk-menu]')).toBeNull()
    expect(toastCalls.some((text) => text.includes('여러 스페이스'))).toBe(true)
    click(el('[data-bulk-action="status"]'))
    expect(q('[data-bulk-menu]')).toBeNull()
    expect(writes()).toEqual([])
    click(el('[data-bulk-action="priority"]'))
    click(bulkMenuItem('높음'))
    await settle()
    expect(calls.filter((entry) => !READS.has(entry.call.op)).map((entry) => entry.connectionId).sort()).toEqual(['c1', 'c2'])
  })

  it('잠금(앞 쓰기 확인 중) — 대상 하나라도 잠기면 흐림 + 이유(키 포함)', async () => {
    await render()
    let release: (() => void) | null = null
    Reflect.set(window, 'corral', {
      ...Reflect.get(window, 'corral'),
      workRequest: (request: WorkRequest) => {
        calls.push({ connectionId: request.connectionId, call: request.call })
        if (request.call.op !== 'updateItem') return Promise.resolve(answer(request))
        return new Promise<WorkResponse>((resolve) => { release = () => resolve(answer(request)) })
      },
    })
    rightClick(card('K-1'))
    click(menuAction('menu:priority'))
    click(qa('[data-context-submenu] [data-menu-action]').find((entry) => entry.textContent === '낮음') ?? el('missing'))
    await settle()
    pick(['K-1', 'K-3'])
    const priority = el('[data-bulk-action="priority"]')
    expect(priority.getAttribute('aria-disabled')).toBe('true')
    expect(priority.getAttribute('title')).toContain('K-1 — 앞 변경을 출처가 확인하는 중')
    click(priority)
    await settle()
    expect(writes()).toHaveLength(1)
    act(() => release?.())
    await settle()
    expect(el('[data-bulk-action="priority"]').getAttribute('aria-disabled')).toBeNull()
  })

  it('메뉴 부모·종류 — parentChange disabled + kindChange hidden = 부모 흐림 + 이유 · 종류 없음 · 쓰기 0 / 반대(hidden + disabled) · 양성 대조 on = 쓰기 1', async () => {
    caps = { ...LOCAL, parentChange: { state: 'disabled', reason: '부모 꺼짐(cap-parent-off)' }, kindChange: { state: 'hidden' } }
    await render()
    rightClick(card('K-1'))
    expect(qa('[data-item-menu] > [data-menu-action]').map((entry) => entry.getAttribute('data-menu-action'))).toEqual(['menu:status', 'menu:priority', 'menu:due', 'menu:parent', 'start', 'archive'])
    const parent = menuAction('menu:parent')
    expect(parent.getAttribute('aria-disabled')).toBe('true')
    expect(parent.getAttribute('title')).toContain('cap-parent-off')
    click(parent)
    await settle()
    expect(q('[data-parent-picker]')).toBeNull()
    expect(writes()).toEqual([])
    press({ key: 'Escape', code: 'Escape' })
    act(() => root.unmount())
    root = createRoot(host)
    caps = { ...LOCAL, parentChange: { state: 'hidden' }, kindChange: { state: 'disabled', reason: '종류 꺼짐(cap-kind-off)' } }
    await render()
    rightClick(card('K-1'))
    expect(qa('[data-item-menu] > [data-menu-action]').map((entry) => entry.getAttribute('data-menu-action'))).toEqual(['menu:status', 'menu:priority', 'menu:due', 'menu:kind', 'start', 'archive'])
    const kind = menuAction('menu:kind')
    expect(kind.getAttribute('aria-disabled')).toBe('true')
    click(kind)
    await settle()
    expect(q('[data-context-submenu]')).toBeNull()
    expect(writes()).toEqual([])
    press({ key: 'Escape', code: 'Escape' })
    act(() => root.unmount())
    root = createRoot(host)
    caps = LOCAL
    await render()
    rightClick(card('K-1'))
    click(menuAction('menu:kind'))
    click(qa('[data-context-submenu] [data-menu-action]').find((entry) => entry.textContent === 'Bug') ?? el('missing'))
    await settle()
    expect(writes()).toHaveLength(1)
  })

  it('키 일치 결과 줄(받은 행 아님)의 메뉴 — 부모·종류 흐림 + 이유', async () => {
    store.set('c1', [...itemsOf('c1'), item({ id: 'o1', key: 'K-9', spaceKey: 's2', rank: '9' })])
    await render()
    const search = el('[data-tasks-search]')
    act(() => {
      if (!(search instanceof HTMLInputElement)) throw new Error('input 아님')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(search, 'K-9')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await settle()
    click(el('[data-tasks-view-tab="list"]'))
    await settle()
    rightClick(el('.tasks-row.is-key-hit[data-issue-row="K-9"]'))
    for (const action of ['menu:parent', 'menu:kind']) {
      const entry = menuAction(action)
      expect(entry.getAttribute('aria-disabled')).toBe('true')
      expect(entry.getAttribute('title')).toContain('받은 목록에 없는 작업')
    }
    // 키 일치 줄은 키 이동·다중 선택 대상이 아니다.
    expect(q('.tasks-row.is-key-hit[data-nav-uid]')).toBeNull()
  })
})

describe('r1 수정 — A·B·C·D·F·G·H', () => {
  it('A 연결 능력 null(아직 모름) = 상태·배치·부모·보관 흐림 + 이유 · 눌러도·S 키도 쓰기 0 · 양성 대조(능력 on = 보관 2)', async () => {
    capsUnknown = true
    await render()
    pick(['K-1', 'K-3'])
    for (const action of ['status', 'placement', 'parent', 'archive']) {
      const button = el(`[data-bulk-action="${action}"]`)
      expect(button.getAttribute('aria-disabled')).toBe('true')
      expect(button.getAttribute('title')).toContain('능력을 아직 받지 못했습니다')
    }
    click(el('[data-bulk-action="archive"]'))
    click(el('[data-bulk-action="placement"]'))
    press({ key: 's', code: 'KeyS' })
    await settle()
    expect(q('[data-bulk-menu]')).toBeNull()
    expect(writes()).toEqual([])
    act(() => root.unmount())
    root = createRoot(host)
    capsUnknown = false
    await render()
    pick(['K-1', 'K-3'])
    click(el('[data-bulk-action="archive"]'))
    await settle()
    expect(writes().map((call) => call.op)).toEqual(['archiveItem', 'archiveItem'])
  })

  it('B 전체 화면 상세(⤢)가 덮은 동안 몸통 포커스의 J·X·S = 포커스·선택·메뉴 변화 0 · 전체 화면을 나가면 다시 동작', async () => {
    await render()
    click(card('K-1'))
    await settle()
    click(el('[data-issue-full="panel"]'))
    await settle()
    expect(q('[data-issue-full="full"]')).not.toBeNull()
    const active = document.activeElement
    if (active instanceof HTMLElement) act(() => active.blur())
    expect(press({ key: 'j', code: 'KeyJ' })).toBe(false)
    press({ key: 'x', code: 'KeyX' })
    press({ key: 's', code: 'KeyS' })
    expect(focusedKey()).toBeNull()
    expect(multiKeys()).toEqual([])
    expect(q('[data-context-menu]')).toBeNull()
    // Esc = 전체 화면을 나감(기존 단계) → 몸통의 J 가 다시 첫 카드로.
    key(document.body, { key: 'Escape', code: 'Escape' })
    await settle()
    expect(q('[data-issue-full="full"]')).toBeNull()
    expect(press({ key: 'j', code: 'KeyJ' })).toBe(true)
    expect(focusedKey()).toBe('K-1')
  })

  it('C 단건이 되돌리기를 주지 않는 대상(복원 불가 갈래 「기타」)은 토스트에 「되돌릴 수 없음」 으로 세고 되돌리기가 보내지 않는다 · 양성 대조(K-1 은 되돌림)', async () => {
    store.set('c1', [...seedItems(), item({ id: 'i5', key: 'K-5', rank: '5', statusKey: 'done', category: 'done', resolution: 'other' })])
    await render()
    pick(['K-1', 'K-5'])
    toastCalls.length = 0
    click(el('[data-bulk-action="status"]'))
    click(bulkMenuItem('개발 중'))
    await settle()
    expect(writes().map((call) => (call.op === 'changeStatus' ? `${call.itemId}>${call.statusKey}` : call.op)).sort()).toEqual(['i1>doing', 'i5>doing'])
    expect(toastCalls).toEqual(['2건 상태 → 개발 중 · 1건은 되돌릴 수 없음되돌리기'])
    calls = []
    toastCalls.length = 0
    undoLast()
    await settle()
    expect(writes().map((call) => (call.op === 'changeStatus' ? `${call.itemId}>${call.statusKey}` : call.op))).toEqual(['i1>todo'])
    expect(toastCalls).toEqual(['1건 되돌렸습니다'])
  })

  it('C 되돌리기 있는 성공이 하나도 없으면 「되돌리기」 없는 토스트', async () => {
    store.set('c1', [...seedItems(), item({ id: 'i5', key: 'K-5', rank: '5', statusKey: 'done', category: 'done', resolution: 'other' })])
    await render()
    pick(['K-5'])
    toastCalls.length = 0
    click(el('[data-bulk-action="status"]'))
    click(bulkMenuItem('할 일'))
    await settle()
    expect(toastCalls).toEqual(['1건 상태 → 할 일 · 1건은 되돌릴 수 없음'])
    expect(qa('[data-toast-undo]')).toHaveLength(0)
  })

  it('D 일괄 되돌리기 때 연결 쓰기 막힘이면 대상마다 건너뛰고 수를 알린다(쓰기 0)', async () => {
    await render()
    pick(['K-1', 'K-3'])
    click(el('[data-bulk-action="priority"]'))
    click(bulkMenuItem('가장 높음'))
    await settle()
    connectionStatus = 'offline'
    await republish()
    calls = []
    toastCalls.length = 0
    undoLast()
    await settle()
    expect(writes()).toEqual([])
    expect(toastCalls).toEqual(['2건은 잠겨 있어 되돌리지 않았습니다'])
    // 되돌린 수 0 = 실패 종류 토스트(r3 R).
    expect(toastLog.at(-1)).toEqual({ text: '2건은 잠겨 있어 되돌리지 않았습니다', kind: 'failed' })
  })

  it('F 확인 지연 — 3건 중 1건 늦음 = 결과 토스트 1개 「…1건 확인 지연」, 늦은 성공 뒤 후속 토스트 1개(단건 토스트 없음) · 후속 되돌리기는 그 대상만', async () => {
    await render()
    pick(['K-1', 'K-2', 'K-3'])
    hold.add('changeStatus:i3')
    toastCalls.length = 0
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      click(el('[data-bulk-action="status"]'))
      click(bulkMenuItem('완료함'))
      await act(async () => { await vi.advanceTimersByTimeAsync(100) })
      expect(toastCalls).toEqual([])
      await act(async () => { await vi.advanceTimersByTimeAsync(30_001) })
      expect(toastCalls).toEqual(['2건 상태 → 완료함 · 1건 확인 지연되돌리기'])
      release('changeStatus:i3')
      await act(async () => { await vi.advanceTimersByTimeAsync(100) })
    } finally {
      vi.useRealTimers()
    }
    await settle()
    expect(toastCalls).toEqual(['2건 상태 → 완료함 · 1건 확인 지연되돌리기', '늦게 확인 — 1건 상태 → 완료함되돌리기'])
    calls = []
    const lateUndo = qa('[data-toast-undo]').find((entry) => entry.closest('[data-toast]')?.textContent?.includes('늦게 확인') === true)
    if (lateUndo === undefined) throw new Error('후속 토스트 되돌리기 없음')
    click(lateUndo)
    await settle()
    expect(writes().map((call) => (call.op === 'changeStatus' ? `${call.itemId}>${call.statusKey}` : call.op))).toEqual(['i3>todo'])
  })

  it('G 그려진 선택 대상이 0 이면(작업 중 보기) Esc 해제 단계를 건너뛴다 — 한 번에 다음 단계(페이지 닫기)', async () => {
    await render()
    pick(['K-1', 'K-2'])
    click(el('[data-tasks-view-tab="working"]'))
    await settle()
    expect(barCount()).toBeNull()
    key(document.body, { key: 'Escape', code: 'Escape' })
    expect(closes).toBe(1)
  })

  it('H 일괄 상태 되돌리기는 갈래까지 본다 — 그 뒤 같은 상태에 다른 갈래로 바뀐 대상은 건너뜀 · 양성 대조(다른 대상은 되돌림)', async () => {
    await render()
    pick(['K-1', 'K-3'])
    click(el('[data-bulk-action="status"]'))
    click(bulkMenuItem('완료함'))
    await settle()
    // 그 뒤 K-1 을 같은 완료 상태의 취소함으로(우클릭 메뉴).
    rightClick(card('K-1'))
    click(menuAction('menu:status'))
    click(qa('[data-context-submenu] [data-menu-action]').find((entry) => entry.textContent === '취소함') ?? el('missing'))
    await settle()
    calls = []
    toastCalls.length = 0
    const undo = qa('[data-toast-undo]').find((entry) => entry.closest('[data-toast]')?.textContent?.includes('2건') === true)
    if (undo === undefined) throw new Error('일괄 되돌리기 버튼 없음')
    click(undo)
    await settle()
    expect(writes().map((call) => (call.op === 'changeStatus' ? `${call.itemId}>${call.statusKey}` : call.op))).toEqual(['i3>todo'])
    expect(toastCalls).toEqual(['1건 되돌렸습니다 · 1건은 그 뒤 바뀌어 되돌리지 않았습니다'])
    // 양성 대조 — 되돌린 수 ≥ 1 = 되돌림 종류 토스트(r3 R).
    expect(toastLog.at(-1)).toEqual({ text: '1건 되돌렸습니다 · 1건은 그 뒤 바뀌어 되돌리지 않았습니다', kind: 'undone' })
  })
})

describe('r1 E — 상태 표 판별 장면', () => {
  it('E① 바깥에서 사라졌다 돌아온 작업은 다시 선택되지 않는다(키 없이 다시 읽기 두 번 — 선택 집합 자체에서 빠짐)', async () => {
    await render()
    pick(['K-1', 'K-2'])
    const k1 = itemsOf('c1').find((entry) => entry.key === 'K-1')
    if (k1 === undefined) throw new Error('K-1 없음')
    store.set('c1', itemsOf('c1').filter((entry) => entry.key !== 'K-1'))
    generation += 1
    await republish()
    expect(barCount()).toBe('1')
    store.set('c1', [...itemsOf('c1'), k1])
    generation += 1
    await republish()
    expect(q('[data-tasks-board] [data-issue-card="K-1"]')).not.toBeNull()
    expect(barCount()).toBe('1')
    expect(multiKeys()).toEqual(['K-2'])
    expect(writes()).toEqual([])
  })

  it('E② 고르기가 열린 사이 연결이 막히면 고름 = 쓰기 0 + 이유 · 양성 대조(막히지 않으면 쓰기 2)', async () => {
    await render()
    pick(['K-1', 'K-3'])
    press({ key: 'p', code: 'KeyP' })
    expect(q('[data-bulk-menu="priority"]')).not.toBeNull()
    connectionStatus = 'offline'
    await republish()
    toastCalls.length = 0
    click(bulkMenuItem('가장 높음'))
    await settle()
    expect(writes()).toEqual([])
    expect(toastCalls.some((text) => text.startsWith('K-1 — '))).toBe(true)
    connectionStatus = 'ok'
    await republish()
    focus(card('K-1'))
    press({ key: 'p', code: 'KeyP' })
    click(bulkMenuItem('가장 높음'))
    await settle()
    expect(writes().map((call) => call.op)).toEqual(['updateItem', 'updateItem'])
  })

  it('E③ 고르기가 열린 사이 대상 전원이 목록에서 빠지면 막대·고르기가 닫힌다(쓰기 0)', async () => {
    await render()
    pick(['K-1', 'K-3'])
    press({ key: 's', code: 'KeyS' })
    expect(q('[data-bulk-menu="status"]')).not.toBeNull()
    store.set('c1', itemsOf('c1').filter((entry) => entry.key !== 'K-1' && entry.key !== 'K-3'))
    generation += 1
    await republish()
    expect(barCount()).toBeNull()
    expect(q('[data-bulk-menu]')).toBeNull()
    // 고르기 상태도 닫혔다 — 남아 있으면 페이지 새 키가 양보해 J 가 듣지 않는다(M19).
    focus(el('[data-tasks-page]'))
    expect(press({ key: 'j', code: 'KeyJ' })).toBe(true)
    expect(focusedKey()).toBe('K-4')
    expect(writes()).toEqual([])
  })

  it('E④ 일괄 뒤 한 대상이 잠기면(앞 변경 확인 중) 되돌리기가 그 대상을 건너뛰고 수를 알린다 · 다른 대상은 되돌림', async () => {
    await render()
    pick(['K-1', 'K-3'])
    click(el('[data-bulk-action="priority"]'))
    click(bulkMenuItem('가장 높음'))
    await settle()
    // K-1 마감 쓰기를 붙들어 잠근다(우선순위는 그대로).
    hold.add('updateItem:i1')
    rightClick(card('K-1'))
    click(menuAction('menu:due'))
    click(qa('[data-context-submenu] [data-menu-action]').find((entry) => entry.textContent === '오늘') ?? el('missing'))
    await settle()
    calls = []
    toastCalls.length = 0
    const undo = qa('[data-toast-undo]').find((entry) => entry.closest('[data-toast]')?.textContent?.includes('2건') === true)
    if (undo === undefined) throw new Error('일괄 되돌리기 버튼 없음')
    click(undo)
    await settle()
    expect(writes()).toEqual([{ op: 'updateItem', itemId: 'i3', fields: { priority: 'low' }, ifVersion: null }])
    expect(toastCalls).toEqual(['1건 되돌렸습니다 · 1건은 잠겨 있어 되돌리지 않았습니다'])
    release('updateItem:i1')
    await settle()
  })

  it('E⑤ 우선순위(writeItem) 3건 중 1건 지연 = 결과 토스트 1개 「…1건 확인 지연」 · 늦은 성공 뒤 후속 토스트 1개', async () => {
    await render()
    pick(['K-1', 'K-2', 'K-3'])
    hold.add('updateItem:i3')
    toastCalls.length = 0
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      click(el('[data-bulk-action="priority"]'))
      click(bulkMenuItem('가장 높음'))
      await act(async () => { await vi.advanceTimersByTimeAsync(30_101) })
      expect(toastCalls).toEqual(['2건 우선순위 → 가장 높음 · 1건 확인 지연되돌리기'])
      release('updateItem:i3')
      await act(async () => { await vi.advanceTimersByTimeAsync(100) })
    } finally {
      vi.useRealTimers()
    }
    await settle()
    expect(toastCalls).toEqual(['2건 우선순위 → 가장 높음 · 1건 확인 지연되돌리기', '늦게 확인 — 1건 우선순위 → 가장 높음되돌리기'])
  })
})

describe('r1 I — 판별 장면', () => {
  it('C2 가운데 빈 칸을 건너 그 너머 카드로(→·←)', async () => {
    store.set('c1', seedItems().map((entry) => (entry.id === 'i2' ? { ...entry, statusKey: 'done', category: 'done' } : entry)))
    await render()
    focus(card('K-3'))
    press({ key: 'ArrowRight', code: 'ArrowRight' })
    expect(focusedKey()).toBe('K-2')
    press({ key: 'ArrowLeft', code: 'ArrowLeft' })
    expect(focusedKey()).toBe('K-1')
  })

  it('허용 전이 출처(Jira 모양) 한 스페이스 두 건 = 상태 흐림 + 이유 · 눌러도·S 도 쓰기 0 · 양성 대조(우선순위 2)', async () => {
    caps = JIRA
    await render()
    pick(['K-1', 'K-3'])
    const status = el('[data-bulk-action="status"]')
    expect(status.getAttribute('aria-disabled')).toBe('true')
    expect(status.getAttribute('title')).toContain('허용 전이')
    click(status)
    press({ key: 's', code: 'KeyS' })
    await settle()
    expect(q('[data-bulk-menu]')).toBeNull()
    expect(writes()).toEqual([])
    click(el('[data-bulk-action="priority"]'))
    click(bulkMenuItem('가장 높음'))
    await settle()
    expect(writes().map((call) => call.op)).toEqual(['updateItem', 'updateItem'])
  })
})

describe('r2 L·M·N — 결과 모름 · 되돌리기 확인 지연 · 보관 되돌리기 잠김', () => {
  const statusWrites = (): string[] => writes().map((call) => (call.op === 'changeStatus' ? `${call.itemId}>${call.statusKey}` : call.op))
  const undoOf = (text: string): HTMLElement => {
    const button = qa('[data-toast-undo]').find((entry) => entry.closest('[data-toast]')?.textContent?.includes(text) === true)
    if (button === undefined) throw new Error(`되돌리기 버튼 없음: ${text}`)
    return button
  }
  /** 가짜 타이머로 30초 확인 지연을 넘긴다 — `body` 안에서 쓰기를 시작한다. */
  async function pastDelay(body: () => void): Promise<void> {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      body()
      await act(async () => { await vi.advanceTimersByTimeAsync(30_101) })
    } finally {
      vi.useRealTimers()
    }
    await settle()
  }

  it('N① 상태 — 쓰기 중 세대 바뀜(답 버림) = 결과 토스트 「1건 결과 확인 못 함」 · 되돌리기 목록에 없음 · 양성 대조(K-1 은 되돌림)', async () => {
    await render()
    pick(['K-1', 'K-3'])
    hold.add('changeStatus:i3')
    toastCalls.length = 0
    click(el('[data-bulk-action="status"]'))
    click(bulkMenuItem('개발 중'))
    await settle()
    expect(toastCalls).toEqual([])
    generation += 1
    await republish()
    release('changeStatus:i3')
    await settle()
    expect(toastCalls).toEqual(['1건 상태 → 개발 중 · 1건 결과 확인 못 함되돌리기'])
    calls = []
    toastCalls.length = 0
    click(undoOf('1건 상태'))
    await settle()
    expect(statusWrites()).toEqual(['i1>todo'])
    expect(toastCalls).toEqual(['1건 되돌렸습니다'])
  })

  it('N① 우선순위(writeItem stale) — 쓰기 중 세대 바뀜 = 「1건 결과 확인 못 함」 · 되돌리기는 K-1 만', async () => {
    await render()
    pick(['K-1', 'K-3'])
    hold.add('updateItem:i3')
    toastCalls.length = 0
    click(el('[data-bulk-action="priority"]'))
    click(bulkMenuItem('가장 높음'))
    await settle()
    generation += 1
    await republish()
    release('updateItem:i3')
    await settle()
    expect(toastCalls).toEqual(['1건 우선순위 → 가장 높음 · 1건 결과 확인 못 함되돌리기'])
    calls = []
    click(undoOf('1건 우선순위'))
    await settle()
    expect(writes()).toEqual([{ op: 'updateItem', itemId: 'i1', fields: { priority: 'medium' }, ifVersion: null }])
  })

  it('L 되돌리기 중 확인 지연 = 30초에 결과 토스트 「1건 되돌렸습니다 · 1건 확인 지연」(늦은 답을 기다리지 않음) · 늦은 성공 뒤 후속 토스트 1개', async () => {
    await render()
    pick(['K-1', 'K-3'])
    click(el('[data-bulk-action="priority"]'))
    click(bulkMenuItem('가장 높음'))
    await settle()
    hold.add('updateItem:i3')
    toastCalls.length = 0
    await pastDelay(() => { undoLast() })
    expect(toastCalls).toEqual(['1건 되돌렸습니다 · 1건 확인 지연'])
    release('updateItem:i3')
    await settle()
    expect(toastCalls).toEqual(['1건 되돌렸습니다 · 1건 확인 지연', '늦게 확인 — 1건 되돌렸습니다'])
  })

  it('L·M 상태 되돌리기 중 확인 지연 → 세대 바뀜 뒤 늦은 답 = 결과 토스트는 30초에 · 후속 토스트 「늦게 확인 — 1건 결과 확인 못 함」', async () => {
    await render()
    pick(['K-1', 'K-3'])
    click(el('[data-bulk-action="status"]'))
    click(bulkMenuItem('개발 중'))
    await settle()
    hold.add('changeStatus:i3')
    toastCalls.length = 0
    await pastDelay(() => { undoLast() })
    expect(statusWrites().slice(-2).sort()).toEqual(['i1>todo', 'i3>todo'])
    expect(toastCalls).toEqual(['1건 되돌렸습니다 · 1건 확인 지연'])
    generation += 1
    await republish()
    release('changeStatus:i3')
    await settle()
    expect(toastCalls).toEqual(['1건 되돌렸습니다 · 1건 확인 지연', '늦게 확인 — 1건 결과 확인 못 함'])
  })

  it('M 첫 일괄 — 세대 바뀜 뒤 늦은 답 = 후속 토스트 「늦게 확인 — … 1건 결과 확인 못 함」', async () => {
    await render()
    pick(['K-1', 'K-3'])
    hold.add('changeStatus:i3')
    toastCalls.length = 0
    await pastDelay(() => {
      click(el('[data-bulk-action="status"]'))
      click(bulkMenuItem('개발 중'))
    })
    expect(toastCalls).toEqual(['1건 상태 → 개발 중 · 1건 확인 지연되돌리기'])
    generation += 1
    await republish()
    release('changeStatus:i3')
    await settle()
    expect(toastCalls).toEqual(['1건 상태 → 개발 중 · 1건 확인 지연되돌리기', '늦게 확인 — 1건 결과 확인 못 함'])
  })

  it('M 첫 일괄 — 지연 2건 중 1건이 조용히 끝남(마지막 쓰기 아님) = 나머지의 후속 토스트가 나온다 · 그 되돌리기는 늦은 성공만', async () => {
    await render()
    pick(['K-1', 'K-2', 'K-3'])
    hold.add('changeStatus:i2')
    hold.add('changeStatus:i3')
    toastCalls.length = 0
    await pastDelay(() => {
      click(el('[data-bulk-action="status"]'))
      click(bulkMenuItem('완료함'))
    })
    expect(toastCalls).toEqual(['1건 상태 → 완료함 · 2건 확인 지연되돌리기'])
    // 잠금이 풀린 K-2 를 우클릭으로 다시 옮긴다 — 붙든 첫 쓰기는 그 카드의 마지막 쓰기가 아니게 된다.
    rightClick(card('K-2'))
    click(menuAction('menu:status'))
    click(qa('[data-context-submenu] [data-menu-action]').find((entry) => entry.textContent?.includes('할 일') === true) ?? el('missing'))
    await settle()
    toastCalls.length = 0
    release('changeStatus:i2')
    await settle()
    expect(toastCalls).toEqual([])
    release('changeStatus:i3')
    await settle()
    expect(toastCalls).toEqual(['늦게 확인 — 1건 상태 → 완료함 · 1건 결과 확인 못 함되돌리기'])
    calls = []
    click(undoOf('늦게 확인'))
    await settle()
    expect(statusWrites()).toEqual(['i3>todo'])
  })

  it('M 첫 일괄 — 늦은 성공의 응답 모양이 다름 = 후속 토스트 「늦게 확인 — 1건 결과 확인 못 함」 · 양성 대조(같은 모양이면 늦은 성공)', async () => {
    await render()
    pick(['K-1', 'K-3'])
    hold.add('changeStatus:i3')
    toastCalls.length = 0
    await pastDelay(() => {
      click(el('[data-bulk-action="status"]'))
      click(bulkMenuItem('개발 중'))
    })
    release('changeStatus:i3', true)
    await settle()
    expect(toastCalls).toEqual(['1건 상태 → 개발 중 · 1건 확인 지연되돌리기', '늦게 확인 — 1건 결과 확인 못 함'])
    click(el('[data-bulk-clear]'))
    pick(['K-2'])
    hold.add('changeStatus:i2')
    toastCalls.length = 0
    await pastDelay(() => {
      click(el('[data-bulk-action="status"]'))
      click(bulkMenuItem('할 일'))
    })
    release('changeStatus:i2')
    await settle()
    expect(toastCalls).toEqual(['1건 확인 지연', '늦게 확인 — 1건 상태 → 할 일되돌리기'])
  })

  it('N③ 보관 되돌리기 때 연결 쓰기 막힘 = 대상마다 건너뜀(쓰기 0) · 수를 알린다', async () => {
    await render()
    pick(['K-1', 'K-2'])
    click(el('[data-bulk-action="archive"]'))
    await settle()
    connectionStatus = 'offline'
    await republish()
    calls = []
    toastCalls.length = 0
    undoLast()
    await settle()
    expect(writes()).toEqual([])
    expect(toastCalls).toEqual(['2건은 잠겨 있어 되돌리지 않았습니다'])
  })
})
