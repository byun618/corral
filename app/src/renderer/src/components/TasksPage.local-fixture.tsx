// 시험 fixture — 로컬 모양 가짜 출처(sourceId `local` — 바깥 신호는 로컬 연결에만 닿는다) 위의 작업 페이지. 되돌리기 규칙·레이아웃 시험이 같이 쓴다.
// 실제 이벤트로 넣고 `window.corral.workRequest` 호출 기록(op·횟수)과 `onWorkChange` 신호 주입(origin outside — CLI·MCP 바깥 쓰기 자리)·DOM 을 단언한다.
// 바깥 쓰기 = 가짜 저장소 값을 바꾸고 신호 1개(사용자 조작 0). 요청은 다음 하나를 붙들거나(`holdNext`) 거절할(`failNext`) 수 있다.
// 상태는 `fx` 한 객체 — 시험 파일이 `fx.items = …` 로 바꾼다. 시험 전용이다(제품 경로 아님).
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Toaster, toast } from 'sonner'
import { vi } from 'vitest'
import type { LocalWorkChange } from '../../../shared/local-work.js'
import type { WorkCall, WorkCapabilities, WorkItem, WorkKind, WorkRequest, WorkResponse, WorkSettingsState, WorkStatus } from '../../../shared/work.js'
import { TasksPageInPanel } from './TasksPage.harness.js'

export const LOCAL: WorkCapabilities = {
  transition: { mode: 'any' }, placement: { state: 'on' }, relations: { state: 'on' }, parentChange: { state: 'on' }, order: { state: 'on' },
  cursorPaging: { state: 'disabled', reason: '커서 없음' }, conflictCheck: { state: 'on' }, comments: { state: 'on' }, history: { state: 'on' },
  workLinkStore: { state: 'on' }, resolution: { state: 'on' }, querySearch: { state: 'hidden' }, spaceCreate: { state: 'hidden' }, commentEdit: { state: 'on' }, kindChange: { state: 'on' }, bodySearch: { state: 'hidden' }, subtreeFilter: { state: 'hidden' },
  itemArchive: { state: 'on' }, itemDelete: { state: 'hidden' }, spaceUpdate: { state: 'hidden' }, spaceArchive: { state: 'hidden' }, spaceDelete: { state: 'hidden' },
}
export const STATUSES: WorkStatus[] = [
  { key: 'todo', label: '할 일', category: 'todo', order: 0, color: null },
  { key: 'doing', label: '개발 중', category: 'in_progress', order: 1, color: null },
  { key: 'done', label: '완료', category: 'done', order: 2, color: null },
]
export const EPIC: WorkKind = { key: 'epic', label: 'Epic', childKinds: ['task'] }
export const TASK: WorkKind = { key: 'task', label: 'Task', childKinds: [] }
export const BUG: WorkKind = { key: 'bug', label: 'Bug', childKinds: [] }
export const KINDS = [EPIC, TASK, BUG]

export const item = (over: Partial<WorkItem> & { id: string; key: string }): WorkItem => ({
  bodyLock: null, doneAt: null, spaceKey: 's1', title: `제목 ${over.key}`, body: null, kind: TASK, statusKey: 'todo', category: 'todo', priority: 'medium', dueAt: null,
  parentId: null, placement: 'board', rank: over.key, resolution: null, openBlockerCount: 0, openBlockers: [], updatedAt: '', version: '1', relations: [], workLinks: [], ...over,
})
const seedItems = (): WorkItem[] => [
  item({ id: 'i1', key: 'K-1', rank: '1' }),
  item({ id: 'i2', key: 'K-2', rank: '2', priority: 'high' }),
  item({ id: 'i3', key: 'K-3', rank: '3', kind: EPIC, priority: 'low' }),
  item({ id: 'i4', key: 'K-4', rank: '4', parentId: 'i3', priority: null,
    relations: [{ id: 'r1', kind: 'relates_to', other: { id: 'i2', key: 'K-2', title: '제목 K-2', spaceKey: 's1', statusLabel: '할 일', category: 'todo' } }] }),
]

const READS = new Set(['listSpaces', 'listStatuses', 'listItems', 'findByKey', 'getItem', 'getCreateMeta', 'listTransitions', 'listHistory', 'listChildren', 'listComments'])

/**
 * 가로채기 — 맞는 다음 요청 하나를 붙들거나(`hold`) 거절한다(`fail`). 붙든 요청의 답은 `at` 에 따라 보낸 때(`request` — 그때 값, 쓰기면 그때 저장소에 적용) 또는
 * 놓을 때(`release` — 놓을 때 값) 만든다.
 */
type Intercept = { op: WorkCall['op']; match: (call: WorkCall) => boolean; mode: 'hold' | 'fail'; at: 'request' | 'release'; release: () => void; armed: boolean }

type Fixture = {
  host: HTMLDivElement
  root: Root | null
  caps: WorkCapabilities
  items: WorkItem[]
  archived: WorkItem[]
  calls: WorkCall[]
  stored: unknown
  listeners: Set<(change: LocalWorkChange) => void>
  intercepts: Intercept[]
  /** 받아 둔 목록 첫 쪽 크기 — null 이면 한 쪽에 전부. 숫자면 첫 쪽 뒤 `nextCursor: 'p2'`(서버 필터 결과에만 있는 행 장면). */
  pageSize: number | null
  /** 연결 세대 — `bumpGeneration` 이 올리고 설정 신호를 낸다. */
  generation: number
  settingsListeners: Set<(value: WorkSettingsState) => void>
}
export const fx: Fixture = {
  host: document.createElement('div'), root: null, caps: LOCAL, items: [], archived: [], calls: [], stored: null, listeners: new Set(), intercepts: [], pageSize: null, generation: 1, settingsListeners: new Set(),
}

function respond(request: WorkRequest, result: Extract<WorkResponse, { ok: true }>['result']): WorkResponse {
  return { requestId: request.requestId, connectionId: request.connectionId, ok: true, result }
}
function fail(request: WorkRequest, message: string): WorkResponse {
  return { requestId: request.requestId, connectionId: request.connectionId, ok: false, error: { kind: 'unsupported', message, status: null } }
}
export function patchItem(id: string, patch: Partial<WorkItem>): WorkItem {
  const found = fx.items.find((entry) => entry.id === id)
  if (found === undefined) throw new Error(`없는 작업 ${id}`)
  const next = { ...found, ...patch, version: String(Number(found.version ?? '0') + 1) }
  fx.items = fx.items.map((entry) => (entry.id === id ? next : entry))
  return next
}
function listOf(call: Extract<WorkCall, { op: 'listItems' }>): Extract<WorkResponse, { ok: true }>['result'] {
  const inSpace = fx.items.filter((entry) => entry.spaceKey === call.spaceKey)
  const text = call.filter?.text
  if (text !== undefined) return { op: 'listItems', items: inSpace.filter((entry) => entry.title.includes(text)), nextCursor: null, truncated: false }
  if (fx.pageSize === null) return { op: 'listItems', items: inSpace, nextCursor: null, truncated: false }
  return call.cursor === null
    ? { op: 'listItems', items: inSpace.slice(0, fx.pageSize), nextCursor: 'p2', truncated: false }
    : { op: 'listItems', items: inSpace.slice(fx.pageSize), nextCursor: null, truncated: false }
}
function answer(request: WorkRequest): WorkResponse {
  const { call } = request
  switch (call.op) {
    case 'listSpaces': return respond(request, { op: 'listSpaces', spaces: [], capabilities: fx.caps })
    case 'listStatuses': return respond(request, { op: 'listStatuses', statuses: STATUSES, kinds: KINDS })
    case 'listItems': return respond(request, listOf(call))
    case 'findByKey': return respond(request, { op: 'findByKey', item: fx.items.find((entry) => entry.key === call.key) ?? null })
    case 'getItem': {
      const kept = fx.archived.find((entry) => entry.id === call.itemId)
      const found = fx.items.find((entry) => entry.id === call.itemId) ?? (kept === undefined ? undefined : { ...kept, archived: true })
      return found === undefined ? fail(request, '없음') : respond(request, { op: 'getItem', item: found })
    }
    case 'listTransitions': return respond(request, { op: 'listTransitions', statusKeys: ['doing'], blocked: [] })
    case 'listChildren': return respond(request, { op: 'listChildren', items: fx.items.filter((entry) => entry.parentId === call.itemId) })
    case 'listComments': return respond(request, { op: 'listComments', comments: [] })
    case 'listHistory': return respond(request, { op: 'listHistory', entries: [] })
    case 'changeStatus': {
      const category = STATUSES.find((entry) => entry.key === call.statusKey)?.category ?? 'todo'
      return respond(request, { op: 'changeStatus', item: patchItem(call.itemId, { statusKey: call.statusKey, category, resolution: category === 'done' ? (call.resolution ?? 'completed') : null }) })
    }
    case 'updateItem': return respond(request, { op: 'updateItem', item: patchItem(call.itemId, call.fields) })
    case 'setPlacement': return respond(request, { op: 'setPlacement', item: patchItem(call.itemId, { placement: call.placement }) })
    case 'setParent': return respond(request, { op: 'setParent', item: patchItem(call.itemId, { parentId: call.parentId }) })
    case 'changeKind': {
      const kind = KINDS.find((entry) => entry.key === call.kindKey)
      return kind === undefined ? fail(request, '없는 종류') : respond(request, { op: 'changeKind', item: patchItem(call.itemId, { kind }), changed: true })
    }
    case 'reorder': {
      // 출처 순서 값 체계(앞 작업 rank + 'm') — 낙관 순서(숫자 6자리)와 표기가 다르다(다시 읽기 전 rank 가 다른 장면).
      const after = call.afterId === null ? null : fx.items.find((entry) => entry.id === call.afterId) ?? null
      return respond(request, { op: 'reorder', item: patchItem(call.itemId, { rank: after === null ? '0' : `${after.rank ?? ''}m` }) })
    }
    case 'archiveItem': {
      const found = fx.items.find((entry) => entry.id === call.itemId)
      if (found === undefined) return fail(request, '없음')
      fx.items = fx.items.filter((entry) => entry.id !== call.itemId)
      fx.archived = [...fx.archived, found]
      return respond(request, { op: 'archiveItem', item: found })
    }
    case 'unarchiveItem': {
      const found = fx.archived.find((entry) => entry.id === call.itemId)
      if (found === undefined) return fail(request, '보관에 없음')
      fx.archived = fx.archived.filter((entry) => entry.id !== call.itemId)
      fx.items = [...fx.items, found]
      return respond(request, { op: 'unarchiveItem', item: found })
    }
    default: return fail(request, 'x')
  }
}

function settingsOf(): WorkSettingsState {
  return {
    sources: [{ accountFields: [], tokenHint: null, queryPattern: null, id: 'local', name: '로컬', mono: 'LO', addLabel: '', formTitle: '', tokenLabel: '', tokenPrefix: null, keyPattern: 'K-\\d+', credential: 'none' }],
    connections: [{ account: {}, id: 'c1', sourceId: 'local', name: '로컬', mono: 'LO', tokenTail: '', addedAt: 0, generation: fx.generation, status: 'ok', pending: null, error: null, checkedAt: 0,
      spaces: [{ key: 's1', name: 'corral', color: null, openCount: 3, hidden: false, capabilities: {} }, { key: 's2', name: 'other', color: null, openCount: 0, hidden: false, capabilities: {} }],
      hiddenSpaceKeys: [], capabilities: fx.caps }],
    repoDefaults: [],
  }
}

/** beforeEach — 새 가짜 출처·문서. */
export function install(): void {
  fx.host = document.createElement('div')
  document.body.append(fx.host)
  fx.root = createRoot(fx.host)
  fx.caps = LOCAL
  fx.items = seedItems()
  fx.archived = []
  fx.calls = []
  fx.intercepts = []
  fx.listeners = new Set()
  fx.pageSize = null
  fx.generation = 1
  fx.settingsListeners = new Set()
  fx.stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'board' }
  Reflect.set(window, 'corral', {
    getUiPrefs: async () => ({ tasksPage: fx.stored }),
    setUiPrefs: (patch: { tasksPage?: unknown }) => { if ('tasksPage' in patch) fx.stored = patch.tasksPage },
    getWorkSettings: async () => settingsOf(),
    onWorkSettings: (listener: (value: WorkSettingsState) => void) => { fx.settingsListeners.add(listener); return () => { fx.settingsListeners.delete(listener) } },
    onWorkChange: (listener: (change: LocalWorkChange) => void) => { fx.listeners.add(listener); return () => { fx.listeners.delete(listener) } },
    workRequest: (request: WorkRequest) => {
      fx.calls.push(request.call)
      const hit = fx.intercepts.find((entry) => entry.armed && entry.op === request.call.op && entry.match(request.call))
      if (hit === undefined) return Promise.resolve(answer(request))
      hit.armed = false
      if (hit.mode === 'fail') return Promise.resolve(fail(request, 'fixture 읽기 실패'))
      const early = hit.at === 'request' ? answer(request) : null
      return new Promise<WorkResponse>((resolve) => { hit.release = () => resolve(early ?? answer(request)) })
    },
    workActivity: async () => ({ records: [] }),
    startWork: async () => null,
    startWorkStatus: async () => null,
    prRefreshItem: async () => ({ ok: true, recorded: 0 }),
  })
}
/** afterEach — 토스트·화면·넣은 스타일·가짜를 걷는다. */
export function teardown(): void {
  act(() => { toast.dismiss() })
  act(() => fx.root?.unmount())
  fx.host.remove()
  document.body.innerHTML = ''
  document.head.querySelectorAll('style[data-fixture-css]').forEach((entry) => entry.remove())
  vi.restoreAllMocks()
}

export const settle = async (rounds = 10): Promise<void> => {
  for (let index = 0; index < rounds; index += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
export const wait = async (ms: number): Promise<void> => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) }) }
export async function render(): Promise<void> {
  act(() => fx.root?.render(createElement('div', null, createElement(TasksPageInPanel, {
    open: true, repos: [], activeRepoRoot: null, shortcut: '⌘I', yieldKeys: false, onClose: () => {}, onOpenSettings: () => {}, onOpenWorktree: () => {},
  }), createElement(Toaster))))
  await settle()
}
export const q = (selector: string): HTMLElement | null => document.querySelector<HTMLElement>(selector)
export const qa = (selector: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(selector)]
export function el(selector: string): HTMLElement {
  const found = q(selector)
  if (found === null) throw new Error(`없음: ${selector}`)
  return found
}
export function click(target: string | HTMLElement): void {
  const found = typeof target === 'string' ? el(target) : target
  act(() => { found.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
}
export function mouse(target: EventTarget, name: string, x = 10, y = 10): void {
  act(() => { target.dispatchEvent(new MouseEvent(name, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y })) })
}
export function rightClick(target: HTMLElement, x = 40, y = 60): void {
  act(() => { target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: x, clientY: y })) })
}
export function press(target: EventTarget, init: KeyboardEventInit): void {
  act(() => { target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })) })
}
export function type(target: HTMLElement, value: string): void {
  if (!(target instanceof HTMLInputElement)) throw new Error('입력 칸 아님')
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(target, value)
    target.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
export async function dragTo({ handle, zone }: { handle: Element; zone: string }): Promise<void> {
  const target = el(`[data-drop-zone="${zone}"]`)
  vi.spyOn(document, 'elementFromPoint').mockReturnValue(target)
  mouse(handle, 'mousedown')
  mouse(document, 'mousemove', 50, 500)
  await settle()
  mouse(document, 'mouseup', 50, 500)
  await settle()
}
export const card = (key: string): HTMLElement => el(`[data-tasks-board] [data-issue-card="${key}"]`)
export const columnOf = (key: string): string | null => q(`[data-tasks-board] [data-issue-card="${key}"]`)?.closest('[data-board-column]')?.getAttribute('data-board-column') ?? null
export const action = (name: string): HTMLElement => el(`[data-context-menu] [data-menu-action="${name}"]`)
export function subItem(label: string): HTMLElement {
  const found = qa('[data-context-submenu] [data-menu-action]').find((entry) => entry.textContent === label)
  if (found === undefined) throw new Error(`서브메뉴 항목 없음: ${label}`)
  return found
}
export function bulkMenuItem(label: string): HTMLElement {
  const found = qa('[data-bulk-menu] [data-menu-action]').find((entry) => entry.textContent === label)
  if (found === undefined) throw new Error(`막대 고르기 행 없음: ${label}`)
  return found
}
export const writes = (): WorkCall[] => fx.calls.filter((call) => !READS.has(call.op))
export const count = (op: WorkCall['op']): number => fx.calls.filter((call) => call.op === op).length
/** 살아 있는(닫히는 중이 아닌) 되돌리기 단추. */
export const undoButtons = (): HTMLElement[] => qa('[data-sonner-toast]:not([data-removed="true"]) [data-toast-undo]')
export function undoLast(): void {
  const last = undoButtons().at(-1)
  if (last === undefined) throw new Error('되돌리기 단추 없음')
  click(last)
}
/** 바깥 쓰기 — 저장소 값을 바꾸고 신호 1개(origin outside). 사용자 조작은 없다. */
export function outside({ id, patch, op }: { id: string; patch: Partial<WorkItem>; op: LocalWorkChange['op'] }): void {
  const next = patchItem(id, patch)
  emit({ op, item: { id, key: next.key }, statusKey: patch.statusKey ?? null, fields: Object.keys(patch) })
}
export function emit({ op, item: target, statusKey = null, fields = [], spaceKey = 's1', related = [] }: { op: LocalWorkChange['op']; item: { id: string; key: string }; statusKey?: string | null; fields?: string[]; spaceKey?: string; related?: string[] }): void {
  const change: LocalWorkChange = { op, origin: 'outside', spaceKey, item: target, related, statusKey, fields, changed: true }
  act(() => { for (const listener of [...fx.listeners]) listener(change) })
}
/** 다음 `op` 요청 하나(·`match` 가 참인 것)를 붙든다 — 놓기 함수. */
type Held = { release: () => Promise<void>; sent: () => boolean; answer: () => void }
export function holdNext(op: WorkCall['op'], { at = 'release', match = () => true }: { at?: 'request' | 'release'; match?: (call: WorkCall) => boolean } = {}): Held {
  const entry: Intercept = { op, match, mode: 'hold', at, release: () => {}, armed: true }
  fx.intercepts.push(entry)
  return { sent: () => !entry.armed, answer: () => entry.release(), release: async () => { act(() => entry.release()); await settle() } }
}
/**
 * 붙든 요청 여럿을 렌더 없이 차례로 답한다 — 앞 요청의 이어지는 일(마이크로태스크)을 다 흘린 뒤 다음을 답하고, 렌더는 끝에 한 번(같은 틱에 끝난 읽기들이
 * 서로를 렌더된 상태로 모르는 장면). act 밖에서 답하므로 React 의 act 경고가 날 수 있다(시험 전용).
 */
export async function releaseTogether(held: readonly Held[]): Promise<void> {
  const drain = async (): Promise<void> => { for (let index = 0; index < 50; index += 1) await Promise.resolve() }
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', false)
  try {
    for (const entry of held) {
      entry.answer()
      await drain()
    }
  } finally {
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)
  }
  await settle()
}
export function failNext(op: WorkCall['op'], { match = () => true }: { match?: (call: WorkCall) => boolean } = {}): void {
  fx.intercepts.push({ op, match, mode: 'fail', at: 'release', release: () => {}, armed: true })
}
export async function statusByMenu({ key, label }: { key: string; label: string }): Promise<void> {
  rightClick(card(key))
  click(action('menu:status'))
  click(subItem(label))
  await settle()
}
/** X 로 여러 개 고르기 — 카드에 포커스 → X. */
export function pick(keys: string[]): void {
  for (const key of keys) {
    const target = card(key)
    act(() => target.focus())
    press(target, { key: 'x', code: 'KeyX' })
  }
}
/** 연결 세대를 올린다(재연결·토큰 교체 자리) — 설정 신호 1개. */
export function bumpGeneration(): void {
  fx.generation += 1
  const value = settingsOf()
  act(() => { for (const listener of [...fx.settingsListeners]) listener(value) })
}
