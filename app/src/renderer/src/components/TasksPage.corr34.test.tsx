// @vitest-environment happy-dom
// CORR-34 — 묶음 통합 결함 수정. 실제 이벤트(contextmenu · click · mousedown/mousemove/mouseup 끌기 · keydown X)로 넣고
// `window.corral.workRequest` 호출 기록(op·횟수) · `onWorkChange` 신호 주입(origin outside — CLI·MCP 바깥 쓰기 자리) · DOM(토스트 문구·되돌리기 단추·메뉴 style)을 단언한다.
// 가짜 출처는 로컬 모양(sourceId `local` — 바깥 신호는 로컬 연결에만 닿는다). 바깥 쓰기 = 가짜 저장소 값을 바꾸고 신호 1개(사용자 조작 0).
// 레이아웃(C6~C9)은 tasks.css·task-detail.css·design-tokens.css 를 실제로 읽어 문서에 넣고(happy-dom 이 특이도·순서로 캐스케이드한다) 실제로 그린 행·메뉴의
// 계산 스타일을 단언한다. `CORR34_CSS_DIR` 를 주면 그 폴더의 같은 이름 CSS 를 읽는다 — base CSS 실패 대조(양성 대조) 원자료를 만들 때만 쓴다.
import { act, createElement, isValidElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Toaster, toast } from 'sonner'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LocalWorkChange } from '../../../shared/local-work.js'
import type { WorkCall, WorkCapabilities, WorkItem, WorkKind, WorkRequest, WorkResponse, WorkSettingsState, WorkStatus } from '../../../shared/work.js'
import { kindOptions } from '../kind-change-model.js'
import { ContextMenu } from './ContextMenu.js'
import { TasksPageInPanel } from './TasksPage.harness.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

/** `toast()` 호출 기록 — 이유 알림은 호출로 단언한다(DOM 붙는 시점은 부하에서 흔들린다). 호출은 sonner 로 그대로 넘긴다. */
const toastCalls: string[] = []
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
    return mod.toast(message, data)
  }, mod.toast)
  return { ...mod, toast: wrapped }
})

const LOCAL: WorkCapabilities = {
  transition: { mode: 'any' }, placement: { state: 'on' }, relations: { state: 'on' }, parentChange: { state: 'on' }, order: { state: 'on' },
  cursorPaging: { state: 'disabled', reason: '커서 없음' }, conflictCheck: { state: 'on' }, comments: { state: 'on' }, history: { state: 'on' },
  workLinkStore: { state: 'on' }, resolution: { state: 'on' }, querySearch: { state: 'hidden' }, spaceCreate: { state: 'hidden' }, commentEdit: { state: 'on' }, kindChange: { state: 'on' }, bodySearch: { state: 'hidden' }, subtreeFilter: { state: 'hidden' },
  itemArchive: { state: 'on' }, itemDelete: { state: 'hidden' }, spaceUpdate: { state: 'hidden' }, spaceArchive: { state: 'hidden' }, spaceDelete: { state: 'hidden' },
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

let host: HTMLDivElement
let root: Root
let items: WorkItem[]
let archived: WorkItem[]
let calls: WorkCall[]
let stored: unknown
let listeners: Set<(change: LocalWorkChange) => void>
/**
 * 가로채기 — 맞는 다음 요청 하나를 붙들거나(`hold`) 거절한다(`fail`). 붙든 요청의 답은 `at` 에 따라 보낸 때(`request` — 그때 값) 또는 놓을 때(`release` — 놓을 때 값) 만든다.
 */
type Intercept = { op: WorkCall['op']; mode: 'hold' | 'fail'; at: 'request' | 'release'; release: () => void; armed: boolean }
let intercepts: Intercept[]

function respond(request: WorkRequest, result: Extract<WorkResponse, { ok: true }>['result']): WorkResponse {
  return { requestId: request.requestId, connectionId: request.connectionId, ok: true, result }
}
function fail(request: WorkRequest, message: string): WorkResponse {
  return { requestId: request.requestId, connectionId: request.connectionId, ok: false, error: { kind: 'unsupported', message, status: null } }
}
function patchItem(id: string, patch: Partial<WorkItem>): WorkItem {
  const found = items.find((entry) => entry.id === id)
  if (found === undefined) throw new Error(`없는 작업 ${id}`)
  const next = { ...found, ...patch, version: String(Number(found.version ?? '0') + 1) }
  items = items.map((entry) => (entry.id === id ? next : entry))
  return next
}
function answer(request: WorkRequest): WorkResponse {
  const { call } = request
  switch (call.op) {
    case 'listSpaces': return respond(request, { op: 'listSpaces', spaces: [], capabilities: LOCAL })
    case 'listStatuses': return respond(request, { op: 'listStatuses', statuses: STATUSES, kinds: KINDS })
    case 'listItems': return respond(request, { op: 'listItems', items: items.filter((entry) => entry.spaceKey === call.spaceKey), nextCursor: null, truncated: false })
    case 'findByKey': return respond(request, { op: 'findByKey', item: items.find((entry) => entry.key === call.key) ?? null })
    case 'getItem': {
      const kept = archived.find((entry) => entry.id === call.itemId)
      const found = items.find((entry) => entry.id === call.itemId) ?? (kept === undefined ? undefined : { ...kept, archived: true })
      return found === undefined ? fail(request, '없음') : respond(request, { op: 'getItem', item: found })
    }
    case 'listTransitions': return respond(request, { op: 'listTransitions', statusKeys: ['doing'], blocked: [] })
    case 'listChildren': return respond(request, { op: 'listChildren', items: items.filter((entry) => entry.parentId === call.itemId) })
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
      const after = call.afterId === null ? null : items.find((entry) => entry.id === call.afterId) ?? null
      return respond(request, { op: 'reorder', item: patchItem(call.itemId, { rank: after === null ? '0' : `${after.rank ?? ''}m` }) })
    }
    case 'archiveItem': {
      const found = items.find((entry) => entry.id === call.itemId)
      if (found === undefined) return fail(request, '없음')
      items = items.filter((entry) => entry.id !== call.itemId)
      archived = [...archived, found]
      return respond(request, { op: 'archiveItem', item: found })
    }
    case 'unarchiveItem': {
      const found = archived.find((entry) => entry.id === call.itemId)
      if (found === undefined) return fail(request, '보관에 없음')
      archived = archived.filter((entry) => entry.id !== call.itemId)
      items = [...items, found]
      return respond(request, { op: 'unarchiveItem', item: found })
    }
    default: return fail(request, 'x')
  }
}

function settingsOf(): WorkSettingsState {
  return {
    sources: [{ accountFields: [], tokenHint: null, queryPattern: null, id: 'local', name: '로컬', mono: 'LO', addLabel: '', formTitle: '', tokenLabel: '', tokenPrefix: null, keyPattern: 'K-\\d+', credential: 'none' }],
    connections: [{ account: {}, id: 'c1', sourceId: 'local', name: '로컬', mono: 'LO', tokenTail: '', addedAt: 0, generation: 1, status: 'ok', pending: null, error: null, checkedAt: 0,
      spaces: [{ key: 's1', name: 'corral', color: null, openCount: 3, hidden: false, capabilities: {} }],
      hiddenSpaceKeys: [], capabilities: LOCAL }],
    repoDefaults: [],
  }
}

beforeEach(() => {
  toastCalls.length = 0
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  items = seedItems()
  archived = []
  calls = []
  intercepts = []
  listeners = new Set()
  stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'board' }
  Reflect.set(window, 'corral', {
    getUiPrefs: async () => ({ tasksPage: stored }),
    setUiPrefs: (patch: { tasksPage?: unknown }) => { if ('tasksPage' in patch) stored = patch.tasksPage },
    getWorkSettings: async () => settingsOf(),
    onWorkSettings: () => () => {},
    onWorkChange: (listener: (change: LocalWorkChange) => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    workRequest: (request: WorkRequest) => {
      calls.push(request.call)
      const at = intercepts.findIndex((entry) => entry.armed && entry.op === request.call.op)
      const hit = at < 0 ? undefined : intercepts[at]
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
})
afterEach(() => {
  act(() => { toast.dismiss() })
  act(() => root.unmount())
  host.remove()
  document.body.innerHTML = ''
  document.head.querySelectorAll('style[data-corr34]').forEach((entry) => entry.remove())
  vi.restoreAllMocks()
})

const settle = async (rounds = 10): Promise<void> => {
  for (let index = 0; index < rounds; index += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
async function render(): Promise<void> {
  act(() => root.render(createElement('div', null, createElement(TasksPageInPanel, {
    open: true, repos: [], activeRepoRoot: null, shortcut: '⌘I', yieldKeys: false, onClose: () => {}, onOpenSettings: () => {}, onOpenWorktree: () => {},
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
function click(target: string | HTMLElement): void {
  const found = typeof target === 'string' ? el(target) : target
  act(() => { found.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
}
function mouse(target: EventTarget, name: string, x = 10, y = 10): void {
  act(() => { target.dispatchEvent(new MouseEvent(name, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y })) })
}
function rightClick(target: HTMLElement, x = 40, y = 60): void {
  act(() => { target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: x, clientY: y })) })
}
function press(target: EventTarget, init: KeyboardEventInit): void {
  act(() => { target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })) })
}
async function dragTo({ handle, zone }: { handle: Element; zone: string }): Promise<void> {
  const target = el(`[data-drop-zone="${zone}"]`)
  vi.spyOn(document, 'elementFromPoint').mockReturnValue(target)
  mouse(handle, 'mousedown')
  mouse(document, 'mousemove', 50, 500)
  await settle()
  mouse(document, 'mouseup', 50, 500)
  await settle()
}
const card = (key: string): HTMLElement => el(`[data-tasks-board] [data-issue-card="${key}"]`)
const columnOf = (key: string): string | null => q(`[data-tasks-board] [data-issue-card="${key}"]`)?.closest('[data-board-column]')?.getAttribute('data-board-column') ?? null
const action = (name: string): HTMLElement => el(`[data-context-menu] [data-menu-action="${name}"]`)
function subItem(label: string): HTMLElement {
  const found = qa('[data-context-submenu] [data-menu-action]').find((entry) => entry.textContent === label)
  if (found === undefined) throw new Error(`서브메뉴 항목 없음: ${label}`)
  return found
}
function bulkMenuItem(label: string): HTMLElement {
  const found = qa('[data-bulk-menu] [data-menu-action]').find((entry) => entry.textContent === label)
  if (found === undefined) throw new Error(`막대 고르기 행 없음: ${label}`)
  return found
}
const writes = (): WorkCall[] => calls.filter((call) => !READS.has(call.op))
const count = (op: WorkCall['op']): number => calls.filter((call) => call.op === op).length
/** 살아 있는(닫히는 중이 아닌) 되돌리기 단추. */
const undoButtons = (): HTMLElement[] => qa('[data-sonner-toast]:not([data-removed="true"]) [data-toast-undo]')
function undoLast(): void {
  const last = undoButtons().at(-1)
  if (last === undefined) throw new Error('되돌리기 단추 없음')
  click(last)
}
const lastToast = (): string => toastCalls.at(-1) ?? ''
/** 바깥 쓰기 — 저장소 값을 바꾸고 신호 1개(origin outside). 사용자 조작은 없다. */
function outside({ id, patch, op }: { id: string; patch: Partial<WorkItem>; op: LocalWorkChange['op'] }): void {
  const next = patchItem(id, patch)
  emit({ op, item: { id, key: next.key }, statusKey: patch.statusKey ?? null, fields: Object.keys(patch) })
}
function emit({ op, item: target, statusKey = null, fields = [] }: { op: LocalWorkChange['op']; item: { id: string; key: string }; statusKey?: string | null; fields?: string[] }): void {
  const change: LocalWorkChange = { op, origin: 'outside', spaceKey: 's1', item: target, related: [], statusKey, fields, changed: true }
  act(() => { for (const listener of [...listeners]) listener(change) })
}
/** 다음 `op` 요청 하나를 붙든다 — 놓기 함수. */
function holdNext(op: WorkCall['op'], at: 'request' | 'release' = 'release'): { release: () => Promise<void>; sent: () => boolean } {
  const entry: Intercept = { op, mode: 'hold', at, release: () => {}, armed: true }
  intercepts.push(entry)
  return { sent: () => !entry.armed, release: async () => { act(() => entry.release()); await settle() } }
}
function failNext(op: WorkCall['op']): void {
  intercepts.push({ op, mode: 'fail', at: 'release', release: () => {}, armed: true })
}
async function statusByMenu({ key, label }: { key: string; label: string }): Promise<void> {
  rightClick(card(key))
  click(action('menu:status'))
  click(subItem(label))
  await settle()
}
/** X 로 여러 개 고르기 — 카드에 포커스 → X. */
function pick(keys: string[]): void {
  for (const key of keys) {
    const target = card(key)
    act(() => target.focus())
    press(target, { key: 'x', code: 'KeyX' })
  }
}

describe('C1 상태·배치·순서 되돌리기가 바깥 변경을 덮지 않음 (XB-06)', () => {
  it('ⓐ 우클릭 상태 → 바깥 신호 + 다시 읽기만으로 done(요청 없이 상태가 오감) → 되돌리기 = changeStatus 0 · 「그 뒤 바뀐 것」 · done 유지', async () => {
    await render()
    await statusByMenu({ key: 'K-1', label: '개발 중' })
    expect(count('changeStatus')).toBe(1)
    expect(columnOf('K-1')).toBe('st:doing')
    expect(undoButtons()).toHaveLength(1)
    const lists = count('listItems')
    outside({ id: 'i1', patch: { statusKey: 'done', category: 'done', resolution: 'completed' }, op: 'changeStatus' })
    await settle()
    expect(count('listItems')).toBe(lists + 1)
    expect(columnOf('K-1')).toBe('st:done')
    undoLast()
    await settle()
    expect(count('changeStatus')).toBe(1)
    expect(lastToast()).toBe('K-1 — 그 뒤 바뀐 것이 있어 되돌리지 않습니다.')
    expect(columnOf('K-1')).toBe('st:done')
    expect(items.find((entry) => entry.id === 'i1')?.statusKey).toBe('done')
  })

  it('ⓑ 배치(백로그로 끌기) → 바깥에서 보드로 → 되돌리기 = setPlacement 추가 0', async () => {
    await render()
    click('[data-tasks-view-tab="backlog"]')
    await settle()
    await dragTo({ handle: el('[data-issue-row="K-1"] .tasks-grip'), zone: 'sec:backlog' })
    expect(count('setPlacement')).toBe(1)
    outside({ id: 'i1', patch: { placement: 'board' }, op: 'setPlacement' })
    await settle()
    undoLast()
    await settle()
    expect(count('setPlacement')).toBe(1)
    expect(lastToast()).toBe('K-1 — 그 뒤 바뀐 것이 있어 되돌리지 않습니다.')
  })

  it('ⓑ 순서(끌기) → 바깥에서 그 작업 순서를 다시 옮김 → 되돌리기 = reorder 추가 0', async () => {
    await render()
    await dragTo({ handle: card('K-1'), zone: 'col:st:todo' })
    expect(count('reorder')).toBe(1)
    outside({ id: 'i1', patch: { rank: '0a' }, op: 'reorder' })
    await settle()
    undoLast()
    await settle()
    expect(count('reorder')).toBe(1)
    expect(lastToast()).toBe('K-1 — 그 뒤 바뀐 것이 있어 되돌리지 않습니다.')
  })

  it('ⓒ 양성 대조 — 바깥 신호가 다른 칸(제목·우선순위)만 바꿨으면 다시 읽기 반영 뒤 되돌리기 = 역요청 1회(상태·순서)', async () => {
    await render()
    await statusByMenu({ key: 'K-1', label: '개발 중' })
    outside({ id: 'i1', patch: { title: '바깥 제목', priority: 'low' }, op: 'updateItem' })
    await settle()
    expect(q('[data-issue-card="K-1"]')?.textContent).toContain('바깥 제목')
    undoLast()
    await settle()
    expect(writes().filter((call) => call.op === 'changeStatus')).toEqual([
      { op: 'changeStatus', itemId: 'i1', statusKey: 'doing', ifVersion: null },
      { op: 'changeStatus', itemId: 'i1', statusKey: 'todo', ifVersion: null },
    ])
    expect(columnOf('K-1')).toBe('st:todo')
    // 순서 — 다시 읽기가 응답 rank(표기가 낙관과 다름)를 가져온 뒤에도 그대로로 본다.
    await dragTo({ handle: card('K-2'), zone: 'col:st:todo' })
    expect(count('reorder')).toBe(1)
    outside({ id: 'i2', patch: { title: 'K-2 바깥 제목' }, op: 'updateItem' })
    await settle()
    undoLast()
    await settle()
    expect(count('reorder')).toBe(2)
  })

  it('ⓓ 바깥 변경 없음 = 역요청 1회(받기 전 낙관 순서 표기 그대로여도 — 순서)', async () => {
    await render()
    await statusByMenu({ key: 'K-1', label: '개발 중' })
    undoLast()
    await settle()
    expect(count('changeStatus')).toBe(2)
    const reload = holdNext('listItems')
    await dragTo({ handle: card('K-2'), zone: 'col:st:todo' })
    expect(count('reorder')).toBe(1)
    expect(reload.sent()).toBe(true)
    undoLast()
    await settle()
    expect(count('reorder')).toBe(2)
    await reload.release()
  })
})

describe('C2 바깥 변경 받는 중에는 보내지 않음 (R1 ②)', () => {
  it('상태(보드) — 신호 뒤 목록 응답을 붙든 채 클릭 = 쓰기 0 · 단추 남음 · 이유 → 풀려 새 값 반영 → 다시 클릭 = 건너뜀(쓰기 0)', async () => {
    await render()
    await statusByMenu({ key: 'K-1', label: '개발 중' })
    const read = holdNext('listItems')
    outside({ id: 'i1', patch: { statusKey: 'done', category: 'done', resolution: 'completed' }, op: 'changeStatus' })
    await settle()
    expect(read.sent()).toBe(true)
    expect(columnOf('K-1')).toBe('st:doing')
    undoLast()
    await settle()
    expect(count('changeStatus')).toBe(1)
    expect(lastToast()).toBe('K-1 — 바깥 변경을 받는 중입니다. 받은 뒤 다시 되돌리세요.')
    expect(undoButtons()).toHaveLength(1)
    await read.release()
    expect(columnOf('K-1')).toBe('st:done')
    undoLast()
    await settle()
    expect(count('changeStatus')).toBe(1)
    expect(lastToast()).toBe('K-1 — 그 뒤 바뀐 것이 있어 되돌리지 않습니다.')
    expect(undoButtons()).toHaveLength(0)
  })

  it('상태(보드) — 신호 값이 다른 칸이면 붙든 동안 막고, 풀린 뒤 클릭 = 역요청 1회', async () => {
    await render()
    await statusByMenu({ key: 'K-1', label: '개발 중' })
    const read = holdNext('listItems')
    outside({ id: 'i1', patch: { title: '바깥 제목' }, op: 'updateItem' })
    await settle()
    undoLast()
    await settle()
    expect(count('changeStatus')).toBe(1)
    expect(lastToast()).toBe('K-1 — 바깥 변경을 받는 중입니다. 받은 뒤 다시 되돌리세요.')
    await read.release()
    undoLast()
    await settle()
    expect(count('changeStatus')).toBe(2)
  })

  it('신호 전에 시작해 신호 뒤 도착한 읽기(옛 값) 답으로는 표지가 걷히지 않는다 — 그 뒤 시작한 읽기가 걷는다', async () => {
    await render()
    await statusByMenu({ key: 'K-1', label: '개발 중' })
    // 읽기 R1 — 다른 작업 신호로 시작(그때 값으로 답한다 — K-1 은 아직 doing).
    const first = holdNext('listItems', 'request')
    outside({ id: 'i2', patch: { title: '다른 작업' }, op: 'updateItem' })
    await settle()
    expect(first.sent()).toBe(true)
    // K-1 신호 — R1 이 진행 중이라 끝난 뒤 R2 를 낸다.
    const second = holdNext('listItems')
    outside({ id: 'i1', patch: { statusKey: 'done', category: 'done', resolution: 'completed' }, op: 'changeStatus' })
    await settle()
    await first.release()
    expect(columnOf('K-1')).toBe('st:doing')
    expect(second.sent()).toBe(true)
    undoLast()
    await settle()
    expect(count('changeStatus')).toBe(1)
    expect(lastToast()).toBe('K-1 — 바깥 변경을 받는 중입니다. 받은 뒤 다시 되돌리세요.')
    await second.release()
    undoLast()
    await settle()
    expect(count('changeStatus')).toBe(1)
    expect(lastToast()).toBe('K-1 — 그 뒤 바뀐 것이 있어 되돌리지 않습니다.')
  })

  it('신호 뒤 읽기가 실패로 끝남 → 클릭 = 쓰기 0 · 단추 거둠 · 「확인하지 못해」 — 그 뒤 받아진 읽기가 있으면 값 검사로 돌아간다(양성 대조)', async () => {
    await render()
    await statusByMenu({ key: 'K-1', label: '개발 중' })
    failNext('listItems')
    outside({ id: 'i1', patch: { title: '바깥 제목' }, op: 'updateItem' })
    await settle()
    undoLast()
    await settle()
    expect(count('changeStatus')).toBe(1)
    expect(lastToast()).toBe('K-1 — 바깥 변경을 확인하지 못해 되돌리지 않습니다.')
    expect(undoButtons()).toHaveLength(0)
    // 양성 대조 — 실패 뒤 다음 신호의 읽기가 받아지면 「확인 못 함」 이 걷혀 다음 쓰기의 되돌리기는 나간다.
    await statusByMenu({ key: 'K-2', label: '개발 중' })
    failNext('listItems')
    outside({ id: 'i2', patch: { title: 'x' }, op: 'updateItem' })
    await settle()
    outside({ id: 'i2', patch: { title: 'y' }, op: 'updateItem' })
    await settle()
    undoLast()
    await settle()
    expect(writes().filter((call) => call.op === 'changeStatus').map((call) => 'itemId' in call ? call.itemId : '')).toEqual(['i1', 'i2', 'i2'])
  })

  it('우선순위(우클릭) — 받는 중 = updateItem 0 · 단추 남음 → 풀린 뒤(다른 칸) = 1회', async () => {
    await render()
    rightClick(card('K-1'))
    click(action('menu:priority'))
    click(subItem('높음'))
    await settle()
    expect(count('updateItem')).toBe(1)
    const read = holdNext('listItems')
    outside({ id: 'i1', patch: { title: '바깥' }, op: 'updateItem' })
    await settle()
    undoLast()
    await settle()
    expect(count('updateItem')).toBe(2 - 1)
    expect(lastToast()).toBe('K-1 — 바깥 변경을 받는 중입니다. 받은 뒤 다시 되돌리세요.')
    expect(undoButtons()).toHaveLength(1)
    await read.release()
    undoLast()
    await settle()
    expect(writes().filter((call) => call.op === 'updateItem').at(-1)).toEqual({ op: 'updateItem', itemId: 'i1', fields: { priority: 'medium' }, ifVersion: null })
  })

  it('부모·종류(우클릭 종류 바꾸기) — 받는 중 = changeKind 0 · 단추 남음 → 풀린 뒤(바깥에서 종류를 바꿈) = 건너뜀 · 양성: 다른 칸이면 1회', async () => {
    await render()
    const kindTo = async ({ key, label }: { key: string; label: string }): Promise<void> => {
      rightClick(card(key))
      click(action('menu:kind'))
      click(subItem(label))
      await settle()
    }
    await kindTo({ key: 'K-1', label: 'Bug' })
    expect(count('changeKind')).toBe(1)
    const read = holdNext('listItems')
    outside({ id: 'i1', patch: { kind: EPIC }, op: 'changeKind' })
    await settle()
    undoLast()
    await settle()
    expect(count('changeKind')).toBe(1)
    expect(lastToast()).toBe('K-1 — 바깥 변경을 받는 중입니다. 받은 뒤 다시 되돌리세요.')
    expect(undoButtons()).toHaveLength(1)
    await read.release()
    undoLast()
    await settle()
    expect(count('changeKind')).toBe(1)
    expect(lastToast()).toBe('K-1 — 그 뒤 바뀐 것이 있어 되돌리지 않습니다.')
    // 양성 대조 — 다른 작업, 바깥 신호가 다른 칸이면 되돌린다.
    await kindTo({ key: 'K-2', label: 'Bug' })
    outside({ id: 'i2', patch: { title: '바깥' }, op: 'updateItem' })
    await settle()
    undoLast()
    await settle()
    expect(writes().filter((call) => call.op === 'changeKind').at(-1)).toEqual({ op: 'changeKind', itemId: 'i2', kindKey: 'task', ifVersion: null })
  })

  it('일괄 상태 — 받는 중 = 쓰기 0 · 단추 남음 · 이유 → 풀린 뒤(한 건만 상태가 바뀜) = 1건 되돌림 · 1건 건너뜀', async () => {
    await render()
    pick(['K-1', 'K-2'])
    click('[data-bulk-action="status"]')
    click(bulkMenuItem('개발 중'))
    await settle()
    expect(count('changeStatus')).toBe(2)
    const read = holdNext('listItems')
    outside({ id: 'i1', patch: { statusKey: 'done', category: 'done', resolution: 'completed' }, op: 'changeStatus' })
    await settle()
    undoLast()
    await settle()
    expect(count('changeStatus')).toBe(2)
    expect(lastToast()).toBe('K-1 — 바깥 변경을 받는 중입니다. 받은 뒤 다시 되돌리세요.')
    expect(undoButtons()).toHaveLength(1)
    await read.release()
    undoLast()
    await settle()
    expect(writes().filter((call) => call.op === 'changeStatus').slice(2)).toEqual([{ op: 'changeStatus', itemId: 'i2', statusKey: 'todo', ifVersion: null }])
    expect(lastToast()).toBe('1건 되돌렸습니다 · 1건은 그 뒤 바뀌어 되돌리지 않았습니다')
  })

  it('일괄 상태 — 신호 뒤 읽기 실패 = 그 대상은 「확인하지 못해」 로 건너뜀(쓰기 0)', async () => {
    await render()
    pick(['K-1', 'K-2'])
    click('[data-bulk-action="status"]')
    click(bulkMenuItem('개발 중'))
    await settle()
    failNext('listItems')
    outside({ id: 'i1', patch: { title: '바깥' }, op: 'updateItem' })
    await settle()
    undoLast()
    await settle()
    expect(writes().filter((call) => call.op === 'changeStatus').slice(2)).toEqual([{ op: 'changeStatus', itemId: 'i2', statusKey: 'todo', ifVersion: null }])
    expect(lastToast()).toBe('1건 되돌렸습니다 · 1건은 바깥 변경을 확인하지 못해 되돌리지 않았습니다')
  })

  it('상세 칸(우선순위) — 바깥 신호 뒤 단건 읽기를 붙든 채 클릭 = 쓰기 0 · 단추 남음 → 읽기 실패 장면 = 단추 거둠 · 「확인하지 못해」', async () => {
    await render()
    click(card('K-1'))
    await settle(16)
    click('[data-field="priority"]')
    click('[data-priority-row="high"]')
    await settle(16)
    expect(count('updateItem')).toBe(1)
    expect(undoButtons()).toHaveLength(1)
    const read = holdNext('getItem')
    outside({ id: 'i1', patch: { title: '바깥' }, op: 'updateItem' })
    await settle(16)
    expect(read.sent()).toBe(true)
    undoLast()
    await settle()
    expect(count('updateItem')).toBe(1)
    expect(lastToast()).toBe('K-1 — 바깥 변경을 받는 중입니다. 받은 뒤 다시 되돌리세요.')
    expect(undoButtons()).toHaveLength(1)
    // 받으면 판이 바뀌어(③ 상세 = 판 검사) 단추가 사라진다 — 덮지 않는다.
    await read.release()
    await settle(8)
    expect(undoButtons()).toHaveLength(0)
    expect(count('updateItem')).toBe(1)

    // 읽기 실패 장면.
    click('[data-field="priority"]')
    click('[data-priority-row="low"]')
    await settle(16)
    expect(count('updateItem')).toBe(2)
    failNext('getItem')
    outside({ id: 'i1', patch: { title: '바깥 2' }, op: 'updateItem' })
    await settle(16)
    undoLast()
    await settle()
    expect(count('updateItem')).toBe(2)
    expect(lastToast()).toBe('K-1 — 바깥 변경을 확인하지 못해 되돌리지 않습니다.')
    expect(undoButtons()).toHaveLength(0)
  })
})

describe('C3 보관 되돌리기 값 검사 (R2 보관 두 행)', () => {
  async function archiveByMenu(key: string): Promise<void> {
    rightClick(card(key))
    click(action('archive'))
    await settle()
  }
  it('단건 — 그 사이 꺼내져 있으면 getItem 1 · unarchiveItem 0 · 「그 뒤 바뀐 것」 · 단추 거둠', async () => {
    await render()
    await archiveByMenu('K-1')
    expect(count('archiveItem')).toBe(1)
    // 바깥에서 꺼냄(보관 풀림).
    const kept = archived.find((entry) => entry.id === 'i1')
    if (kept === undefined) throw new Error('보관 안 됨')
    archived = []
    items = [...items, kept]
    emit({ op: 'unarchiveItem', item: { id: 'i1', key: 'K-1' } })
    await settle()
    const reads = count('getItem')
    undoLast()
    await settle()
    expect(count('getItem')).toBe(reads + 1)
    expect(count('unarchiveItem')).toBe(0)
    expect(lastToast()).toBe('K-1 — 그 뒤 바뀐 것이 있어 되돌리지 않습니다.')
    expect(undoButtons()).toHaveLength(0)
  })
  it('단건 양성 — 보관된 채(archived: true)면 unarchiveItem 1 · 목록에 돌아온다', async () => {
    await render()
    await archiveByMenu('K-1')
    undoLast()
    await settle()
    expect(count('unarchiveItem')).toBe(1)
    expect(q('[data-tasks-board] [data-issue-card="K-1"]')).not.toBeNull()
  })
  it('단건 — 읽기 실패면 unarchiveItem 0 · 이유 · 단추 남음(다시 누르면 보낸다)', async () => {
    await render()
    await archiveByMenu('K-1')
    failNext('getItem')
    undoLast()
    await settle()
    expect(count('unarchiveItem')).toBe(0)
    expect(lastToast()).toBe('K-1 — 보관 상태를 확인하지 못해 되돌리지 않았습니다(fixture 읽기 실패). 다시 되돌리세요.')
    expect(undoButtons()).toHaveLength(1)
    undoLast()
    await settle()
    expect(count('unarchiveItem')).toBe(1)
  })
  it('일괄 2건 중 1건만 꺼내져 있으면 「1건 되돌렸습니다 · 1건은 그 뒤 바뀌어 되돌리지 않았습니다」', async () => {
    await render()
    pick(['K-1', 'K-2'])
    click('[data-bulk-action="archive"]')
    await settle()
    expect(count('archiveItem')).toBe(2)
    const kept = archived.find((entry) => entry.id === 'i2')
    if (kept === undefined) throw new Error('보관 안 됨')
    archived = archived.filter((entry) => entry.id !== 'i2')
    items = [...items, kept]
    emit({ op: 'unarchiveItem', item: { id: 'i2', key: 'K-2' } })
    await settle()
    undoLast()
    await settle()
    expect(writes().filter((call) => call.op === 'unarchiveItem')).toEqual([{ op: 'unarchiveItem', itemId: 'i1' }])
    expect(lastToast()).toBe('1건 되돌렸습니다 · 1건은 그 뒤 바뀌어 되돌리지 않았습니다')
  })
})

describe('C5 일괄 막대 메뉴가 단추 위로 (BD-19)', () => {
  /** 막대 단추 rect 고정(top 722·bottom 746) · 메뉴 크기 200×160 · 창 1180×900. */
  function geometry(): void {
    Reflect.set(window, 'innerWidth', 1180)
    Reflect.set(window, 'innerHeight', 900)
    const real = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-bulk-action')) return DOMRect.fromRect({ x: 300, y: 722, width: 80, height: 24 })
      if (this.hasAttribute('data-context-menu') && !this.hasAttribute('data-context-submenu')) return DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 160 })
      if (this.hasAttribute('data-cell-edit')) return DOMRect.fromRect({ x: 500, y: 200, width: 96, height: 24 })
      return real.call(this)
    })
  }
  const menuBox = (selector: string): { top: number; left: number } => {
    const menu = el(selector)
    return { top: Number.parseFloat(menu.style.top), left: Number.parseFloat(menu.style.left) }
  }
  it('상태·우선순위·배치·부모 메뉴 각각 bottom(= top + 160) ≤ 단추 top 722 · 열린 채 같은 단추 다시 클릭 = 닫힘 · 쓰기 0', async () => {
    geometry()
    await render()
    pick(['K-1', 'K-2'])
    for (const name of ['status', 'priority', 'placement', 'parent']) {
      const button = el(`[data-bulk-action="${name}"]`)
      click(button)
      await settle(2)
      const box = menuBox(`[data-bulk-menu="${name}"]`)
      expect(box.top + 160, name).toBeLessThanOrEqual(722)
      expect(box.top, name).toBe(722 - 160)
      expect(box.left, name).toBe(300)
      mouse(button, 'mousedown')
      click(button)
      await settle(2)
      expect(q('[data-bulk-menu]'), name).toBeNull()
    }
    expect(writes()).toEqual([])
  })
  it('키(S)로 연 막대 고르기도 단추 위로', async () => {
    geometry()
    await render()
    pick(['K-1', 'K-2'])
    press(document.activeElement ?? document.body, { key: 's', code: 'KeyS' })
    await settle(2)
    expect(menuBox('[data-bulk-menu="status"]').top).toBe(722 - 160)
  })
  it('카드 우클릭 메뉴·리스트 칸 메뉴는 아래로(base 와 같다) · ContextMenu above 의 위치 규칙(사이드바 아래 도구 막대)도 그대로', async () => {
    geometry()
    await render()
    rightClick(card('K-1'), 40, 60)
    await settle(2)
    expect(menuBox('[data-item-menu]')).toEqual({ top: 60, left: 40 })
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    await settle(2)
    click('[data-tasks-view-tab="list"]')
    await settle()
    click(el('[data-issue-row="K-1"] [data-cell-edit="priority"]'))
    await settle(2)
    expect(menuBox('[data-item-menu]')).toEqual({ top: 224, left: 500 })
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    await settle(2)
    // 사이드바 아래 도구 막대 자리(`above`, 점 y) — 위로 = y − 높이.
    act(() => root.render(createElement(ContextMenu, { x: 20, y: 880, above: true, entries: [{ kind: 'item', action: 'a', label: 'A' }], onAction: () => {}, onClose: () => {} })))
    await settle(2)
    expect(menuBox('[data-context-menu]')).toEqual({ top: 880 - 160, left: 20 })
  })
})

// --- 레이아웃 (C6~C9) — CSS 를 실제로 읽어 적용한 결과 ---
const HERE = path.dirname(fileURLToPath(import.meta.url))
const CSS_DIR = process.env.CORR34_CSS_DIR
const cssOf = (name: 'tasks.css' | 'task-detail.css' | 'design-tokens.css'): string =>
  fs.readFileSync(CSS_DIR !== undefined ? path.join(CSS_DIR, name) : name === 'design-tokens.css' ? path.join(HERE, '..', name) : path.join(HERE, name), 'utf8')
function loadCss(): void {
  for (const name of ['design-tokens.css', 'tasks.css', 'task-detail.css'] as const) {
    const style = document.createElement('style')
    style.setAttribute('data-corr34', name)
    style.textContent = cssOf(name)
    document.head.append(style)
  }
}
/** `var(--x)` 를 design-tokens.css 값으로 푼다(happy-dom 은 사용자 속성을 풀지 않는 칸이 있다). */
function px(value: string): number {
  const token = /^var\((--[a-z0-9-]+)\)$/.exec(value.trim())
  if (token !== null) {
    const defined = new RegExp(`^\\s*${token[1]}:\\s*([^;]+);`, 'm').exec(cssOf('design-tokens.css'))?.[1]
    if (defined === undefined) throw new Error(`토큰 없음 ${value}`)
    return px(defined)
  }
  const number = Number.parseFloat(value)
  return Number.isNaN(number) ? 0 : number
}
/**
 * 가로 정렬 — 플렉스 상자면 justify-content, 아니면 text-align. 빈 값·`inherit` 는 부모를 따르고, 단추는 author 규칙이 없으면 브라우저 기본(가운데).
 */
function alignOf(element: Element): 'left' | 'center' | 'right' {
  const style = getComputedStyle(element)
  if (style.display === 'flex' || style.display === 'inline-flex') {
    const justify = style.justifyContent
    return justify === 'center' ? 'center' : justify === 'flex-end' || justify === 'end' || justify === 'right' ? 'right' : 'left'
  }
  const value = style.textAlign
  if (value === 'center') return 'center'
  if (value === 'right' || value === 'end') return 'right'
  if (value === 'left' || value === 'start') return 'left'
  if (value === '' && element.tagName === 'BUTTON') return 'center'
  const parent = element.parentElement
  return parent === null ? 'left' : alignOf(parent)
}
/** 그 행이 줄어들 수 있는 최소 폭 — 줄지 않는 칸은 기본 폭, 줄어드는 칸은 min-width(둘 다 CSS 계산값), + gap + 좌우 안쪽 여백. */
function minRowWidth(row: Element): { min: number; cells: { name: string; shrink: number; basis: number; min: number }[] } {
  const style = getComputedStyle(row)
  const children = [...row.children].filter((child) => getComputedStyle(child).position !== 'absolute')
  const cells = children.map((child) => {
    const cell = getComputedStyle(child)
    const shrink = cell.flexShrink === '' ? 1 : Number(cell.flexShrink)
    const basis = cell.width !== '' && cell.width !== 'auto' ? px(cell.width) : Number(child.getAttribute('width') ?? '0')
    return { name: String(child.getAttribute('class') ?? child.tagName), shrink, basis, min: cell.minWidth === '' || cell.minWidth === 'auto' ? 0 : px(cell.minWidth) }
  })
  const gap = px(style.columnGap === '' ? style.gap : style.columnGap)
  const sum = cells.reduce((total, cell) => total + (cell.shrink === 0 ? cell.basis : cell.min), 0)
  return { min: sum + gap * Math.max(0, cells.length - 1) + px(style.paddingLeft) + px(style.paddingRight), cells }
}
async function renderList({ all }: { all: boolean }): Promise<void> {
  loadCss()
  stored = { space: all ? { kind: 'all' } : { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'list', list: { sortDir: 'asc', hidden: [] } }
  await render()
}
const listRow = (key: string): HTMLElement => el(`.tasks-list-row[data-issue-row="${key}"]`)
const head = (): HTMLElement => el('[data-list-head]')
const cellIn = (row: HTMLElement, className: string): HTMLElement => {
  const found = [...row.children].find((child) => child.classList.contains(className))
  if (!(found instanceof HTMLElement)) throw new Error(`칸 없음 ${className}`)
  return found
}

describe('C6 리스트 열 머리·값 같은 정렬 (LS-04)', () => {
  it('키·부모·스페이스·상태·우선순위·마감 — 머리 칸과 값 칸(편집 단추·읽기 전용 span)의 정렬과 가로 안쪽 여백이 같다', async () => {
    await renderList({ all: true })
    const row = listRow('K-4')
    // 읽기 전용 span 행 — EditCell 이 조작 없을 때 그리는 모양 그대로(같은 클래스).
    const plain = document.createElement('div')
    plain.className = 'tasks-row tasks-list-row'
    plain.innerHTML = '<span class="tasks-row-key">K-9</span><span class="tasks-row-status">할 일</span><span class="tasks-row-prio">-</span><span class="tasks-row-due">-</span>'
    host.append(plain)
    const columns = ['tasks-row-key', 'tasks-row-parent', 'tasks-row-space', 'tasks-row-status', 'tasks-row-prio', 'tasks-row-due']
    const valueOf = (className: string): HTMLElement => (className === 'tasks-row-parent' ? (row.querySelector<HTMLElement>(':scope > .tasks-parent-chip') ?? cellIn(row, className)) : cellIn(row, className))
    const result = columns.map((className) => ({ className, head: alignOf(cellIn(head(), className)), value: alignOf(valueOf(className)) }))
    expect(result.filter((entry) => entry.head !== entry.value)).toEqual([])
    for (const className of ['tasks-row-status', 'tasks-row-prio', 'tasks-row-due']) {
      const button = cellIn(row, className)
      expect(button.tagName, className).toBe('BUTTON')
      expect(alignOf(cellIn(plain, className)), className).toBe(alignOf(cellIn(head(), className)))
      const pad = (element: HTMLElement): string => `${px(getComputedStyle(element).paddingLeft)}/${px(getComputedStyle(element).paddingRight)}`
      expect([pad(cellIn(head(), className)), pad(cellIn(plain, className))], className).toEqual([pad(button), pad(button)])
    }
    expect(alignOf(cellIn(plain, 'tasks-row-key'))).toBe(alignOf(cellIn(head(), 'tasks-row-key')))
  })
  it('열 머리 정렬 클릭·▲▼ 는 그대로', async () => {
    await renderList({ all: false })
    click('[data-list-head-sort="due"]')
    await settle(2)
    expect(q('[data-list-head-dir]')?.getAttribute('data-list-head-dir')).toBe('asc')
    click('[data-list-head-sort="due"]')
    await settle(2)
    expect(q('[data-list-head-dir]')?.getAttribute('data-list-head-dir')).toBe('desc')
  })
})

describe('C7 사이드바 연 기본 창(목록 899)에서 리스트가 넘치지 않음 (LS-08)', () => {
  const FIXED = ['tasks-row-key', 'tasks-row-status', 'tasks-row-prio', 'tasks-row-due', 'tasks-row-work']
  const BASE_WIDTH: Record<string, number> = { 'tasks-row-key': 72, 'tasks-row-parent': 180, 'tasks-parent-chip': 180, 'tasks-row-badges': 180, 'tasks-row-status': 96, 'tasks-row-prio': 52, 'tasks-row-due': 52, 'tasks-row-work': 56, 'tasks-row-space': 110 }
  for (const all of [false, true]) {
    it(`${all ? '「전체」 보기(스페이스 열)' : '스페이스 보기'} — 모든 열 켠 행·머리의 최소 폭 ≤ 899 · 키·상태·우선순위·마감·시작은 줄지 않음 · 제목 하한 ≥ 48 · 1179 에선 base 폭`, async () => {
      await renderList({ all })
      const row = minRowWidth(listRow('K-4'))
      const header = minRowWidth(head())
      expect(row.min, JSON.stringify(row.cells)).toBeLessThanOrEqual(899)
      expect(header.min).toBeLessThanOrEqual(899)
      for (const className of FIXED) {
        expect(getComputedStyle(cellIn(listRow('K-4'), className)).flexShrink, className).toBe('0')
        expect(getComputedStyle(cellIn(head(), className)).flexShrink, `머리 ${className}`).toBe('0')
      }
      const title = getComputedStyle(cellIn(listRow('K-4'), 'tasks-row-title'))
      expect(px(title.minWidth)).toBeGreaterThanOrEqual(48)
      expect(px(getComputedStyle(cellIn(head(), 'tasks-row-title')).minWidth)).toBe(px(title.minWidth))
      // 줄어드는 칸은 CSS 에서 읽는다 — 제목 밖은 부모·배지(·스페이스)뿐.
      const shrinking = row.cells.filter((cell) => cell.shrink > 0).map((cell) => cell.name.split(' ')[0])
      expect(shrinking.sort()).toEqual([...(all ? ['tasks-row-space'] : []), 'tasks-parent-chip', 'tasks-row-badges', 'tasks-row-title'].sort())
      // 넉넉한 폭(1179) — 기본 폭 합 + 제목 하한이 들어가 줄어드는 칸이 줄지 않는다 = 제목 밖 열 폭은 base 그대로.
      const bases = row.cells.reduce((total, cell) => total + (cell.name.startsWith('tasks-row-title') ? cell.min : cell.basis), 0)
      const gaps = 8 * (row.cells.length - 1) + 24
      expect(bases + gaps).toBeLessThanOrEqual(1179)
      for (const cell of row.cells) {
        const name = cell.name.split(' ')[0] ?? ''
        if (BASE_WIDTH[name] !== undefined) expect(cell.basis, name).toBe(BASE_WIDTH[name])
      }
    })
  }
})

describe('C8 상세 사이드 가로 넘침 없음 (DT-01)', () => {
  async function renderDetail({ full }: { full: boolean }): Promise<void> {
    loadCss()
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'board', detailFull: full, detail: { connectionId: 'c1', itemId: 'i4' } }
    await render()
    await settle(16)
  }
  /** 사이드 안 자손의 오른쪽 음수 여백 중 가장 큰 것 — 그만큼 사이드 내용 폭 밖으로 나간다. */
  const rightBleed = (side: HTMLElement): number => Math.max(0, ...[...side.querySelectorAll('*')].map((child) => -px(getComputedStyle(child).marginRight)))
  it('넓은 모드 — 사이드 안 연결 행의 오른쪽 내밂(−6) ≤ 사이드 오른쪽 안쪽 여백 · overflow-x 로 가리지 않음', async () => {
    await renderDetail({ full: true })
    const side = el('.issue-detail.is-full .issue-detail-side')
    expect(side.querySelector('.issue-link-row')).not.toBeNull()
    const bleed = rightBleed(side)
    expect(bleed).toBe(6)
    expect(px(getComputedStyle(side).paddingRight)).toBeGreaterThanOrEqual(bleed)
    expect(getComputedStyle(side).overflowX).not.toBe('hidden')
  })
  it('좁은 패널·가운데 열의 행 모양(hover 배경 폭 = 좌우 −6 내밂)은 그대로', async () => {
    await renderDetail({ full: false })
    const row = el('.issue-detail-side .issue-link-row')
    expect([getComputedStyle(row).marginLeft, getComputedStyle(row).marginRight, getComputedStyle(row).paddingLeft]).toEqual(['-6px', '-6px', '6px'])
    expect(px(getComputedStyle(el('.issue-detail-side')).paddingRight)).toBe(0)
  })
})

describe('C9 종류 「바꾸기」 메뉴가 사이드 폭 안 (DT-16)', () => {
  for (const full of [true, false]) {
    it(`${full ? '넓은 모드' : '좁은 패널'} — 부모 피커와 같은 폭 규칙 · 흐린 행 이유 전문이 감겨 보인다`, async () => {
      loadCss()
      stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'board', detailFull: full, detail: { connectionId: 'c1', itemId: 'i4' } }
      await render()
      await settle(16)
      click('[data-kind-change]')
      await settle(2)
      const menu = el('[data-kind-menu="K-4"]')
      const picker = document.createElement('div')
      picker.className = 'tasks-menu work-parent-picker'
      menu.parentElement?.append(picker)
      const rule = (element: HTMLElement): string[] => { const style = getComputedStyle(element); return [style.position, style.top, style.left, style.width, style.minWidth, style.maxWidth] }
      expect(rule(menu)).toEqual(rule(picker))
      // 폭 상한 = min(100%, 창 폭 − 32) — happy-dom 은 100vw 를 창 폭(px)으로 풀어 둔다.
      expect(getComputedStyle(menu).maxWidth).toMatch(/^min\(100%, calc\(\d+px - 32px\)\)$/)
      // 연 칸 = 값 칸 전체 폭(앵커가 칸 폭으로 늘어난다 — 100% 의 기준).
      expect(getComputedStyle(el('.issue-kind-field')).flexGrow).toBe('1')
      const k4 = items.find((entry) => entry.id === 'i4')
      if (k4 === undefined) throw new Error('K-4 없음')
      const expected = kindOptions({ item: k4, kinds: KINDS, parent: { key: 'K-3', kindKey: 'epic' }, children: [] }).flatMap((option) => (option.blocked === null ? [] : [option.blocked]))
      const shown = qa('[data-kind-menu="K-4"] [data-kind-blocked]')
      expect(shown.map((entry) => entry.textContent)).toEqual(expected)
      expect(shown.length).toBeGreaterThan(0)
      for (const reason of shown) {
        const style = getComputedStyle(reason)
        expect([style.whiteSpace, style.textOverflow]).toEqual(['normal', 'clip'])
      }
    })
  }
})
