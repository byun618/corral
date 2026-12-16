// @vitest-environment happy-dom
// CORR-30 — 목록·보드 조작(C1~C15, C18 방식). 실제 이벤트(contextmenu · keydown Shift+F10/메뉴 키 · mousedown/mousemove/mouseup 끌기 · click)로 넣고
// `window.corral.workRequest` 호출 기록(op·인자·횟수)과 DOM 을 단언한다. 능력 표는 가짜 출처가 정한다(mock 토큰은 itemArchive·resolution 을 덮지 못한다 —
// main 을 고치지 않고 이 가짜 `getWorkSettings` 로 on/disabled/hidden 을 만든다). 시험마다 양성 대조(켜짐이면 쓰기 1, 막힘이면 0)를 둔다.
import { act, createElement, isValidElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Toaster, toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RepoRow, WorktreeRow } from '../../../shared/types.js'
import type { WorkCall, WorkCapabilities, WorkCreateMeta, WorkItem, WorkKind, WorkRequest, WorkResponse, WorkSettingsState, WorkStatus } from '../../../shared/work.js'
import { dueFromInput, dueInputValue } from '../task-detail-model.js'
import { clampToView } from './ContextMenu.js'
import { TasksPageInPanel } from './TasksPage.harness.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

/**
 * `toast()` 호출 기록(r2 A) — 이유 알림은 DOM 이 아니라 호출로 단언한다(sonner 가 DOM 에 붙이는 시점은 부하에서 흔들린다). 호출은 sonner 로 그대로 넘긴다.
 */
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

/** 로컬 모양 — 전부 켜짐(상태 any · 갈래 on · 보관 on). 시험이 칸을 덮어 쓴다. */
const LOCAL: WorkCapabilities = {
  transition: { mode: 'any' }, placement: { state: 'on' }, relations: { state: 'on' }, parentChange: { state: 'on' }, order: { state: 'on' },
  cursorPaging: { state: 'disabled', reason: '커서 없음' }, conflictCheck: { state: 'on' }, comments: { state: 'on' }, history: { state: 'on' },
  workLinkStore: { state: 'on' }, resolution: { state: 'on' }, querySearch: { state: 'hidden' }, spaceCreate: { state: 'hidden' }, commentEdit: { state: 'on' }, kindChange: { state: 'on' }, bodySearch: { state: 'hidden' }, subtreeFilter: { state: 'hidden' },
  itemArchive: { state: 'on' }, itemDelete: { state: 'hidden' }, spaceUpdate: { state: 'hidden' }, spaceArchive: { state: 'hidden' }, spaceDelete: { state: 'hidden' },
}
/** Jira 모양 — 허용 전이만 · 갈래 꺼짐 · 보관 숨김. */
const JIRA: WorkCapabilities = { ...LOCAL, transition: { mode: 'allowed' }, resolution: { state: 'disabled', reason: 'Jira 는 해결 상태를 워크플로가 정합니다' }, itemArchive: { state: 'hidden' } }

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
const seedItems = (): WorkItem[] => [
  item({ id: 'i1', key: 'K-1', rank: '1' }),
  item({ id: 'i2', key: 'K-2', rank: '2', statusKey: 'doing', category: 'in_progress', priority: 'high' }),
  item({ id: 'i3', key: 'K-3', rank: '3', kind: EPIC, priority: 'low' }),
  item({ id: 'i4', key: 'K-4', rank: '4', parentId: 'i3', priority: null }),
]

const GIT = { branch: 'x', upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, dirty: false, error: null }
const tree = ({ path, branch, key }: { path: string; branch: string; key: string }): WorktreeRow => ({
  path, branch, head: null, repoName: 'repo', isLinked: true, openWorkspaceId: null, workspace: null, gitStatus: GIT, displayName: null, comment: null, parentPath: null,
  workLink: { mode: 'auto', sourceId: 'src-a', connectionId: 'c1', key, itemId: null, connected: true },
})

const READS = new Set(['listSpaces', 'listStatuses', 'listItems', 'findByKey', 'getItem', 'getCreateMeta', 'listTransitions', 'listHistory', 'listChildren', 'listComments'])

let host: HTMLDivElement
let root: Root
let caps: WorkCapabilities
let items: WorkItem[]
let calls: WorkCall[]
let stored: unknown
let opened: string[]
/** 붙든 응답 — op → 풀기. 시험이 늦은 응답·잠금을 만든다. */
let holds: Map<string, (() => void)[]>
let held: Set<string>
let createFields: Record<string, WorkCreateMeta['fields']>
let connectionStatus: WorkSettingsState['connections'][number]['status']
/** 출처가 답하는 상태 목록 — 시험이 다시 읽기 사이에 칸을 없앤다. */
let statuses: WorkStatus[]
/** 받은 목록(listItems)에는 없고 단건 조회로만 보이는 작업 — 목록 밖 부모. */
let outside: WorkItem[]
/** 출처가 답하는 허용 전이(allowed 출처). */
let transitions: { statusKeys: string[]; blocked: { statusKey: string; reason: string }[] }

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
    case 'listSpaces': return respond(request, { op: 'listSpaces', spaces: [], capabilities: caps })
    case 'listStatuses': return respond(request, { op: 'listStatuses', statuses, kinds: KINDS })
    case 'listItems': return respond(request, { op: 'listItems', items: items.filter((entry) => entry.spaceKey === call.spaceKey), nextCursor: null, truncated: false })
    case 'findByKey': return respond(request, { op: 'findByKey', item: [...items, ...outside].find((entry) => entry.key === call.key) ?? null })
    case 'getItem': {
      const found = [...items, ...outside].find((entry) => entry.id === call.itemId)
      return found === undefined ? fail(request, '없음') : respond(request, { op: 'getItem', item: found })
    }
    case 'listTransitions': return respond(request, { op: 'listTransitions', ...transitions })
    case 'listChildren': return respond(request, { op: 'listChildren', items: items.filter((entry) => entry.parentId === call.itemId) })
    case 'listComments': return respond(request, { op: 'listComments', comments: [] })
    case 'listHistory': return respond(request, { op: 'listHistory', entries: [] })
    case 'getCreateMeta': return respond(request, { op: 'getCreateMeta', meta: { spaceKey: call.spaceKey, kindKey: call.kindKey, statusKeys: ['todo', 'doing', 'done'], defaultStatusKey: 'todo', placement: 'applies', accepts: { body: true, priority: true }, fields: createFields[call.kindKey] ?? [] } })
    case 'changeStatus': {
      const status = STATUSES.find((entry) => entry.key === call.statusKey)
      const category = status?.category ?? 'todo'
      return respond(request, { op: 'changeStatus', item: patchItem(call.itemId, { statusKey: call.statusKey, category, resolution: category === 'done' ? (call.resolution ?? 'completed') : null }) })
    }
    case 'updateItem': return respond(request, { op: 'updateItem', item: patchItem(call.itemId, call.fields) })
    case 'archiveItem': {
      const found = items.find((entry) => entry.id === call.itemId)
      if (found === undefined) return fail(request, '없음')
      items = items.filter((entry) => entry.id !== call.itemId)
      return respond(request, { op: 'archiveItem', item: found })
    }
    case 'createItem': {
      const created = item({ id: `n${items.length + 1}`, key: `K-${items.length + 1}`, rank: `9${items.length}`, title: call.title, spaceKey: call.spaceKey, parentId: call.parentId,
        kind: KINDS.find((kind) => kind.key === call.kindKey) ?? TASK, statusKey: call.statusKey ?? 'todo', category: STATUSES.find((entry) => entry.key === call.statusKey)?.category ?? 'todo', priority: call.priority ?? null })
      items = [...items, created]
      return respond(request, { op: 'createItem', item: created })
    }
    default: return fail(request, 'x')
  }
}

function source(): WorkSettingsState['sources'][number] {
  return { accountFields: [], tokenHint: null, queryPattern: null, id: 'src-a', name: 'Source A', mono: 'SA', addLabel: '', formTitle: '', tokenLabel: '', tokenPrefix: null, keyPattern: 'K-\\d+', credential: 'none' }
}
function settingsOf(): WorkSettingsState {
  return {
    sources: [source()],
    connections: [{ account: {}, id: 'c1', sourceId: 'src-a', name: 'Source A', mono: 'SA', tokenTail: 'wxyz', addedAt: 0, generation: 1, status: connectionStatus, pending: null, error: null, checkedAt: 0,
      spaces: [{ key: 's1', name: 'corral', color: null, openCount: 3, hidden: false, capabilities: {} }, { key: 's2', name: 'other', color: null, openCount: 0, hidden: false, capabilities: {} }],
      hiddenSpaceKeys: [], capabilities: caps }],
    repoDefaults: [],
  }
}

beforeEach(() => {
  toastCalls.length = 0
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  caps = LOCAL
  items = seedItems()
  calls = []
  stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'board' }
  opened = []
  holds = new Map()
  held = new Set()
  createFields = {}
  connectionStatus = 'ok'
  statuses = STATUSES
  outside = []
  transitions = { statusKeys: ['doing'], blocked: [{ statusKey: 'done', reason: '해결 필드가 필요한 전이' }] }
  Reflect.set(window, 'corral', {
    getUiPrefs: async () => ({ tasksPage: stored }),
    setUiPrefs: (patch: { tasksPage?: unknown }) => { if ('tasksPage' in patch) stored = patch.tasksPage },
    getWorkSettings: async () => settingsOf(),
    onWorkSettings: () => () => {},
    workRequest: (request: WorkRequest) => {
      calls.push(request.call)
      if (!held.has(request.call.op)) return Promise.resolve(answer(request))
      return new Promise<WorkResponse>((resolve) => { holds.set(request.call.op, [...(holds.get(request.call.op) ?? []), () => resolve(answer(request))]) })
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

const settle = async (rounds = 8): Promise<void> => {
  for (let index = 0; index < rounds; index += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
async function render({ repos = [] }: { repos?: RepoRow[] } = {}): Promise<void> {
  act(() => root.render(createElement('div', null, createElement(TasksPageInPanel, {
    open: true, repos, activeRepoRoot: null, shortcut: '⌘I', yieldKeys: false, onClose: () => {}, onOpenSettings: () => {},
    onOpenWorktree: (target) => { opened.push(target.path) },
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
/** 입력·select 의 값 — 좁힘으로(단언 없이). */
function valueOf(selector: string): string {
  const found = el(selector)
  if (found instanceof HTMLInputElement || found instanceof HTMLSelectElement) return found.value
  throw new Error(`값 칸 아님: ${selector}`)
}
/** 지금 포커스를 뺀다(닫힘 뒤 포커스 되돌림 시험의 출발점). */
function blurActive(): void {
  const active = document.activeElement
  if (active instanceof HTMLElement) act(() => active.blur())
}
function click(selector: string | HTMLElement): void {
  const target = typeof selector === 'string' ? el(selector) : selector
  act(() => { target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
}
function rightClick(selector: string, x = 40, y = 60): void {
  const target = el(selector)
  act(() => { target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: x, clientY: y })) })
}
function key(target: EventTarget, init: KeyboardEventInit): void {
  act(() => { target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })) })
}
function mouse(target: EventTarget, name: string, x = 10, y = 10): void {
  act(() => { target.dispatchEvent(new MouseEvent(name, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y })) })
}
function setValue(target: HTMLElement, value: string): void {
  if (target instanceof HTMLInputElement) {
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(target, value)
      target.dispatchEvent(new Event('input', { bubbles: true }))
    })
    return
  }
  if (target instanceof HTMLSelectElement) {
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(target, value)
      target.dispatchEvent(new Event('change', { bubbles: true }))
    })
    return
  }
  throw new Error('입력 칸 아님')
}
/** 실제 끌기 — 카드 mousedown → 문턱 넘는 mousemove(놓을 영역은 elementFromPoint) → mouseup. 포인터 이벤트는 놓을 영역에서 난다. */
async function dragTo({ card, zone }: { card: string; zone: string }): Promise<void> {
  const target = el(`[data-drop-zone="${zone}"]`)
  vi.spyOn(document, 'elementFromPoint').mockReturnValue(target)
  mouse(el(`[data-tasks-board] [data-issue-card="${card}"]`), 'mousedown')
  mouse(target, 'mousemove', 120, 300)
  await settle()
  mouse(target, 'mouseup', 120, 300)
  await settle()
}
const writes = (): WorkCall[] => calls.filter((call) => !READS.has(call.op))
const reads = (op: WorkCall['op']): WorkCall[] => calls.filter((call) => call.op === op)
const menu = (): HTMLElement | null => q('[data-item-menu]')
const action = (name: string): HTMLElement => el(`[data-context-menu] [data-menu-action="${name}"]`)
const topActions = (): string[] => qa('[data-item-menu] > [data-menu-action]').map((entry) => entry.getAttribute('data-menu-action') ?? '')
function openSub(name: string): void { click(action(name)) }
function subLabels(): string[] { return qa('[data-context-submenu] [data-menu-action]').map((entry) => entry.textContent ?? '') }
function subItem(label: string): HTMLElement {
  const found = qa('[data-context-submenu] [data-menu-action]').find((entry) => entry.textContent === label)
  if (found === undefined) throw new Error(`서브메뉴 항목 없음: ${label} — ${subLabels().join(',')}`)
  return found
}
const columnOf = (key: string): string | null => document.querySelector(`[data-tasks-board] [data-issue-card="${key}"]`)?.closest('[data-board-column]')?.getAttribute('data-board-column') ?? null
const detailOpen = (): boolean => q('[data-issue-detail]') !== null
const toastText = (): string => qa('[data-toast]').map((entry) => entry.textContent ?? '').join(' | ')
const listView = (): void => click('[data-tasks-view-tab="list"]')

describe('C1 우클릭(키) 메뉴 — 열기', () => {
  it('보드 카드 우클릭 = 상태·우선순위·마감·시작·보관 순서, 상세는 열리지 않는다(선택 불변) · 쓰기 0', async () => {
    await render()
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    expect(menu()?.getAttribute('data-item-menu')).toBe('menu')
    expect(topActions()).toEqual(['menu:status', 'menu:priority', 'menu:due', 'menu:parent', 'menu:kind', 'start', 'archive'])
    expect(detailOpen()).toBe(false)
    expect(q('[data-issue-card="K-1"]')?.getAttribute('aria-selected')).toBe('false')
    expect(writes()).toEqual([])
    // 양성 대조 — 카드 클릭은 상세를 연다(메뉴만 선택을 일으키지 않는다).
    key(document, { key: 'Escape' })
    click('[data-tasks-board] [data-issue-card="K-1"]')
    await settle()
    expect(detailOpen()).toBe(true)
  })

  it('포커스된 카드 Shift+F10 · 백로그 행 메뉴 키 · 리스트 행(키 일치 포함) 우클릭이 같은 메뉴', async () => {
    await render()
    const card = el('[data-tasks-board] [data-issue-card="K-2"]')
    act(() => card.focus())
    key(card, { key: 'F10', shiftKey: true })
    expect(menu()?.getAttribute('data-item-menu-key')).toBe('K-2')
    expect(topActions()).toEqual(['menu:status', 'menu:priority', 'menu:due', 'menu:parent', 'menu:kind', 'start', 'archive'])
    key(document, { key: 'Escape' })
    expect(menu()).toBeNull()
    // F10 만(Shift 없음)은 열지 않는다 — 음성 대조.
    key(card, { key: 'F10' })
    expect(menu()).toBeNull()
    click('[data-tasks-view-tab="backlog"]')
    await settle()
    const row = el('[data-backlog-section="board"] [data-issue-row="K-3"]')
    key(row, { key: 'ContextMenu' })
    expect(menu()?.getAttribute('data-item-menu-key')).toBe('K-3')
    key(document, { key: 'Escape' })
    listView()
    await settle()
    rightClick('[data-tasks-list] [data-issue-row="K-4"]')
    expect(menu()?.getAttribute('data-item-menu-key')).toBe('K-4')
    key(document, { key: 'Escape' })
    // 키 일치 행
    const search = el('[data-tasks-search]')
    setValue(search, 'K-1')
    await settle()
    rightClick('.tasks-row.is-key-hit[data-issue-row="K-1"]')
    expect(menu()?.getAttribute('data-item-menu-key')).toBe('K-1')
    expect(detailOpen()).toBe(false)
    expect(writes()).toEqual([])
  })

  it('Esc 로 닫으면 포커스가 연 카드로 돌아간다(R3)', async () => {
    await render()
    const card = el('[data-tasks-board] [data-issue-card="K-1"]')
    act(() => card.focus())
    key(card, { key: 'ContextMenu' })
    expect(menu()).not.toBeNull()
    blurActive()
    key(document, { key: 'Escape' })
    await settle()
    expect(document.activeElement).toBe(card)
  })

  it('닫힘 사이 포커스가 다른 곳(검색 칸)으로 갔으면 되돌리지 않는다(R3)', async () => {
    await render()
    const card = el('[data-tasks-board] [data-issue-card="K-1"]')
    act(() => card.focus())
    key(card, { key: 'ContextMenu' })
    const search = el('[data-tasks-search]')
    act(() => search.focus())
    key(document, { key: 'Escape' })
    await settle()
    expect(menu()).toBeNull()
    expect(document.activeElement).toBe(search)
  })
})

describe('C2 메뉴 — 상태', () => {
  it('상세와 같은 행(완료함·취소함 두 줄) → 고르면 changeStatus 1 + 낙관 이동 + 되돌리기', async () => {
    await render()
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    openSub('menu:status')
    expect(subLabels()).toEqual(['✓ 할 일', '개발 중', '완료함', '취소함'])
    click(subItem('개발 중'))
    await settle()
    expect(writes()).toEqual([{ op: 'changeStatus', itemId: 'i1', statusKey: 'doing', ifVersion: null }])
    expect(columnOf('K-1')).toBe('st:doing')
    expect(menu()).toBeNull()
    expect(toastText()).toContain('K-1 → 개발 중')
    click('[data-toast-undo]')
    await settle()
    expect(writes()).toHaveLength(2)
    expect(writes()[1]).toMatchObject({ op: 'changeStatus', itemId: 'i1', statusKey: 'todo' })
    // 원래 상태가 완료가 아니면 되돌리기에 갈래가 없다(r1 D).
    expect(writes()[1]).not.toHaveProperty('resolution')
    expect(columnOf('K-1')).toBe('st:todo')
  })

  it('취소함 행 = resolution cancelled 로 1회, 되돌리면 원래 상태', async () => {
    await render()
    rightClick('[data-tasks-board] [data-issue-card="K-2"]')
    openSub('menu:status')
    click(subItem('취소함'))
    await settle()
    expect(writes()).toEqual([{ op: 'changeStatus', itemId: 'i2', statusKey: 'done', ifVersion: null, resolution: 'cancelled' }])
    expect(items.find((entry) => entry.id === 'i2')?.resolution).toBe('cancelled')
    expect(columnOf('K-2')).toBe('st:done')
  })

  it('allowed 출처(Jira 모양) — 열 때 listTransitions 1, 받기 전 「받는 중」, 막힌 전이는 흐림 + 이유 · 눌러도 쓰기 0 · 갈래 한 줄', async () => {
    caps = JIRA
    held.add('listTransitions')
    await render()
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    openSub('menu:status')
    expect(reads('listTransitions')).toHaveLength(1)
    expect(q('[data-context-submenu]')?.textContent).toContain('허용 전이를 받는 중…')
    await act(async () => { for (const release of holds.get('listTransitions') ?? []) release() })
    await settle()
    expect(subLabels()).toEqual(['✓ 할 일', '개발 중', '완료'])
    const blocked = subItem('완료')
    expect(blocked.getAttribute('aria-disabled')).toBe('true')
    expect(blocked.getAttribute('title')).toBe('해결 필드가 필요한 전이')
    click(blocked)
    await settle()
    expect(writes()).toEqual([])
    // 양성 대조 — 허용된 전이는 1회.
    click(subItem('개발 중'))
    await settle()
    expect(writes()).toEqual([{ op: 'changeStatus', itemId: 'i1', statusKey: 'doing', ifVersion: null }])
  })

  it('늦게 온 전이 응답은 닫힌 메뉴에 쓰지 않는다(R3 — 회차 다름)', async () => {
    caps = JIRA
    held.add('listTransitions')
    await render()
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    key(document, { key: 'Escape' })
    rightClick('[data-tasks-board] [data-issue-card="K-2"]')
    const first = holds.get('listTransitions')?.[0]
    await act(async () => { first?.() })
    await settle()
    openSub('menu:status')
    expect(q('[data-context-submenu]')?.textContent).toContain('허용 전이를 받는 중…')
    expect(writes()).toEqual([])
  })
})

describe('C3 메뉴 — 우선순위·마감', () => {
  it('우선순위 → updateItem{priority} 1 · 낙관 반영 · 되돌리면 이전 값으로 updateItem', async () => {
    await render()
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    openSub('menu:priority')
    expect(subLabels()).toEqual(['가장 높음', '높음', '✓ 보통', '낮음', '가장 낮음', '우선순위 없음'])
    click(subItem('높음'))
    await settle()
    expect(writes()).toEqual([{ op: 'updateItem', itemId: 'i1', fields: { priority: 'high' }, ifVersion: null }])
    expect(q('[data-issue-card="K-1"] .tasks-prio.prio-high')).not.toBeNull()
    click('[data-toast-undo]')
    await settle()
    expect(writes()[1]).toEqual({ op: 'updateItem', itemId: 'i1', fields: { priority: 'medium' }, ifVersion: null })
    expect(items.find((entry) => entry.id === 'i1')?.priority).toBe('medium')
  })

  it('마감 — 오늘·내일·다음 주 월요일·날짜 고르기… (지우기는 값 있을 때만) → updateItem{dueAt} = dueFromInput 규칙', async () => {
    await render()
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    openSub('menu:due')
    expect(subLabels()).toEqual(['오늘', '내일', '다음 주 월요일', '날짜 고르기…'])
    click(subItem('내일'))
    await settle()
    const tomorrow = new Date()
    tomorrow.setDate(tomorrow.getDate() + 1)
    const expected = dueFromInput(dueInputValue(tomorrow.toISOString()))
    expect(writes()).toEqual([{ op: 'updateItem', itemId: 'i1', fields: { dueAt: expected }, ifVersion: null }])
    // 값이 생겼으니 지우기가 있다.
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    openSub('menu:due')
    expect(subLabels()).toContain('지우기')
    click(subItem('날짜 고르기…'))
    await settle()
    const input = el('[data-due-picker] [data-due-input]')
    setValue(input, '2027-03-15')
    key(input, { key: 'Enter' })
    await settle()
    expect(writes()[1]).toEqual({ op: 'updateItem', itemId: 'i1', fields: { dueAt: dueFromInput('2027-03-15') }, ifVersion: null })
    expect(q('[data-due-picker]')).toBeNull()
  })

  it('날짜 고르기 Esc = 보내지 않음', async () => {
    await render()
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    openSub('menu:due')
    click(subItem('날짜 고르기…'))
    await settle()
    setValue(el('[data-due-input]'), '2027-03-15')
    key(el('[data-due-input]'), { key: 'Escape' })
    await settle()
    expect(q('[data-due-picker]')).toBeNull()
    expect(writes()).toEqual([])
  })

  it('잠긴 작업(앞 쓰기 확인 중)은 항목이 흐림 + 이유 · 눌러도 쓰기 0', async () => {
    held.add('updateItem')
    await render()
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    openSub('menu:priority')
    click(subItem('높음'))
    await settle()
    expect(writes()).toHaveLength(1)
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    openSub('menu:priority')
    const row = subItem('✓ 높음')
    expect(row.getAttribute('aria-disabled')).toBe('true')
    expect(row.getAttribute('title')).toContain('확인하는 중')
    click(subItem('낮음'))
    await settle()
    expect(writes()).toHaveLength(1)
  })
})

describe('C4 메뉴 — 보관', () => {
  it('itemArchive on → archiveItem 1 · 토스트 · 목록에서 빠짐', async () => {
    await render()
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    click(action('archive'))
    await settle()
    expect(writes()).toEqual([{ op: 'archiveItem', itemId: 'i1' }])
    expect(toastText()).toContain('K-1 을(를) 보관했습니다')
    expect(q('[data-tasks-board] [data-issue-card="K-1"]')).toBeNull()
  })

  it('hidden(Jira·LA·mock 모양) = 항목 없음 · disabled = 흐림 + 이유 줄 · 쓰기 0', async () => {
    caps = { ...LOCAL, itemArchive: { state: 'hidden' } }
    await render()
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    expect(topActions()).not.toContain('archive')
    key(document, { key: 'Escape' })
    act(() => root.unmount())
    root = createRoot(host)
    caps = { ...LOCAL, itemArchive: { state: 'disabled', reason: '모의 출처가 이 능력을 껐습니다 (cap-itemArchive-off).' } }
    await render()
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    const entry = action('archive')
    expect(entry.getAttribute('aria-disabled')).toBe('true')
    expect(menu()?.textContent).toContain('cap-itemArchive-off')
    click(entry)
    await settle()
    expect(writes()).toEqual([])
  })
})

describe('C5 리스트 인라인 편집', () => {
  it('우선순위 칸 → 그 칸 편집기(행 클릭과 갈림) → 확정 = updateItem 1, Esc = 0', async () => {
    await render()
    listView()
    await settle()
    click('[data-tasks-list] [data-issue-row="K-1"] [data-cell-edit="priority"]')
    expect(menu()?.getAttribute('data-item-menu')).toBe('cell:priority')
    expect(detailOpen()).toBe(false)
    key(document, { key: 'Escape' })
    expect(menu()).toBeNull()
    expect(writes()).toEqual([])
    click('[data-tasks-list] [data-issue-row="K-1"] [data-cell-edit="priority"]')
    click(qa('[data-item-menu] [data-menu-action]').find((entry) => entry.textContent === '가장 높음') ?? el('missing'))
    await settle()
    expect(writes()).toEqual([{ op: 'updateItem', itemId: 'i1', fields: { priority: 'highest' }, ifVersion: null }])
    expect(detailOpen()).toBe(false)
  })

  it('상태 칸 → changeStatus · 마감 칸 → 날짜 입력 확정 = updateItem · 지우기', async () => {
    items = items.map((entry) => (entry.id === 'i2' ? { ...entry, dueAt: dueFromInput('2027-01-02') ?? null } : entry))
    await render()
    listView()
    await settle()
    click('[data-tasks-list] [data-issue-row="K-1"] [data-cell-edit="status"]')
    expect(menu()?.getAttribute('data-item-menu')).toBe('cell:status')
    click(qa('[data-item-menu] [data-menu-action]').find((entry) => entry.textContent === '개발 중') ?? el('missing'))
    await settle()
    expect(writes()).toEqual([{ op: 'changeStatus', itemId: 'i1', statusKey: 'doing', ifVersion: null }])
    click('[data-tasks-list] [data-issue-row="K-2"] [data-cell-edit="due"]')
    expect(q('[data-due-picker]')).not.toBeNull()
    expect(valueOf('[data-due-input]')).toBe('2027-01-02')
    click('[data-due-clear]')
    await settle()
    expect(writes()[1]).toEqual({ op: 'updateItem', itemId: 'i2', fields: { dueAt: null }, ifVersion: null })
  })

  it('막힌 칸(잠금) = 흐림 + 이유, 편집기가 열리지 않는다 · 쓰기 0', async () => {
    held.add('updateItem')
    await render()
    listView()
    await settle()
    click('[data-tasks-list] [data-issue-row="K-1"] [data-cell-edit="priority"]')
    click(qa('[data-item-menu] [data-menu-action]').find((entry) => entry.textContent === '높음') ?? el('missing'))
    await settle()
    expect(writes()).toHaveLength(1)
    const cell = el('[data-tasks-list] [data-issue-row="K-1"] [data-cell-edit="due"]')
    expect(cell.getAttribute('aria-disabled')).toBe('true')
    expect(cell.getAttribute('title')).toContain('확인하는 중')
    click(cell)
    expect(q('[data-due-picker]')).toBeNull()
    expect(writes()).toHaveLength(1)
    // 양성 대조 — 다른 행 칸은 열린다.
    click('[data-tasks-list] [data-issue-row="K-2"] [data-cell-edit="due"]')
    expect(q('[data-due-picker]')).not.toBeNull()
  })
})

describe('C6 「▶ 시작 / 열기」 한 버튼', () => {
  it('연결 없음 = ▶ 시작 → 시작 창(상세를 열지 않음·선택 불변) · 1개 = 열기 → 그 worktree · 2개 = 열기 ▾ → 골라 열기', async () => {
    const repos: RepoRow[] = [{ root: '/repo', name: 'repo', error: null, worktrees: [
      tree({ path: '/repo/wt-k2', branch: 'K-2-a', key: 'K-2' }),
      tree({ path: '/repo/wt-k3a', branch: 'K-3-a', key: 'K-3' }),
      tree({ path: '/repo/wt-k3b', branch: 'K-3-b', key: 'K-3' }),
    ] }]
    await render({ repos })
    expect(q('[data-issue-card="K-1"] [data-item-work]')?.getAttribute('data-item-work')).toBe('start')
    expect(q('[data-issue-card="K-2"] [data-item-work]')?.getAttribute('data-item-work')).toBe('open')
    expect(q('[data-issue-card="K-3"] [data-item-work]')?.getAttribute('data-item-work')).toBe('open-menu')
    click('[data-issue-card="K-1"] [data-item-work]')
    await settle(16)
    expect(q('[data-start-work]')?.textContent).toContain('K-1')
    expect(detailOpen()).toBe(false)
    expect(q('[data-issue-card="K-1"]')?.getAttribute('aria-selected')).toBe('false')
    click('[data-start-work] .modal-close')
    await settle()
    expect(q('[data-start-work]')).toBeNull()
    click('[data-issue-card="K-2"] [data-item-work]')
    expect(opened).toEqual(['/repo/wt-k2'])
    click('[data-issue-card="K-3"] [data-item-work]')
    expect(menu()?.getAttribute('data-item-menu')).toBe('trees')
    click(qa('[data-item-menu] [data-menu-action]').find((entry) => entry.textContent === 'repo / K-3-b') ?? el('missing'))
    expect(opened).toEqual(['/repo/wt-k2', '/repo/wt-k3b'])
    expect(detailOpen()).toBe(false)
    expect(writes()).toEqual([])
  })

  it('메뉴의 「작업 시작」 은 버튼과 같은 시작 창', async () => {
    await render()
    rightClick('[data-tasks-board] [data-issue-card="K-4"]')
    click(action('start'))
    await settle(16)
    expect(q('[data-start-work]')?.textContent).toContain('K-4')
    expect(detailOpen()).toBe(false)
  })
})

describe('C7·C8 빠른 추가 — 종류 고르기 · 묶기=부모', () => {
  it('칸 끝 추가에 종류 고르기(기본 = 기본 종류) — 고른 종류로 createItem', async () => {
    await render()
    click('[data-board-column="st:doing"] [data-inline-add-open]')
    await settle()
    const kind = el('[data-inline-add-kind]')
    expect(kind.getAttribute('data-inline-add-kind')).toBe('task')
    expect(qa('[data-inline-add-kind] option').map((entry) => entry.getAttribute('value'))).toEqual(['epic', 'task', 'bug'])
    setValue(kind, 'bug')
    await settle()
    const input = el('[data-inline-add]')
    setValue(input, '새 버그')
    key(input, { key: 'Enter' })
    await settle()
    expect(writes()).toEqual([expect.objectContaining({ op: 'createItem', kindKey: 'bug', title: '새 버그', statusKey: 'doing', parentId: null })])
  })

  it('고른 종류에 필수 필드가 있으면 만들기 창으로(고른 종류·제목 유지) · 쓰기 0', async () => {
    createFields = { epic: [{ key: 'goal', label: '목표', shape: 'text' }] }
    await render()
    click('[data-board-column="st:todo"] [data-inline-add-open]')
    await settle()
    setValue(el('[data-inline-add-kind]'), 'epic')
    await settle()
    setValue(el('[data-inline-add]'), '큰 일')
    key(el('[data-inline-add]'), { key: 'Enter' })
    await settle()
    expect(q('[data-quick-create]')).not.toBeNull()
    expect(q('[data-quick-create-kind="epic"]')?.getAttribute('aria-checked')).toBe('true')
    expect(valueOf('[data-quick-create-title]')).toBe('큰 일')
    expect(writes()).toEqual([])
  })

  it('묶기=부모 레인 칸 끝 추가 — 부모 = 레인 부모, 종류 = 받는 자식 종류만, 상태 = 그 칸 · 「부모 없음」 레인은 부모 없이', async () => {
    await render()
    setValue(el('[data-tasks-swimlane]'), 'parent')
    await settle()
    const lane = 'c1::i3'
    click(`[data-board-lane="${lane}"] [data-board-column="st:doing"] [data-inline-add-open]`)
    await settle()
    // 받는 자식 종류가 하나(task)면 고르기 없이 그 종류.
    expect(q('[data-inline-add-kind]')).toBeNull()
    setValue(el('[data-inline-add]'), '레인 자식')
    key(el('[data-inline-add]'), { key: 'Enter' })
    await settle()
    expect(writes()).toEqual([expect.objectContaining({ op: 'createItem', parentId: 'i3', kindKey: 'task', statusKey: 'doing' })])
    expect(q(`[data-board-lane="${lane}"] [data-board-column="st:doing"] [data-issue-card="K-5"]`)).not.toBeNull()
    key(el('[data-inline-add]'), { key: 'Escape' })
    click('[data-board-lane="none"] [data-board-column="st:todo"] [data-inline-add-open]')
    await settle()
    setValue(el('[data-inline-add]'), '부모 없이')
    key(el('[data-inline-add]'), { key: 'Enter' })
    await settle()
    expect(writes()[1]).toEqual(expect.objectContaining({ op: 'createItem', parentId: null, statusKey: 'todo' }))
  })

  it('받는 자식 종류가 없는 부모 레인은 추가가 흐림 + 이유 · 쓰기 0', async () => {
    items = [...items, item({ id: 'i9', key: 'K-9', rank: '9', parentId: 'i1' })]
    await render()
    setValue(el('[data-tasks-swimlane]'), 'parent')
    await settle()
    const add = el('[data-board-lane="c1::i1"] [data-board-column="st:todo"] [data-inline-add-open]')
    expect(add.getAttribute('aria-disabled')).toBe('true')
    expect(add.getAttribute('data-inline-add-reason')).toContain('자식 종류를 받지 않습니다')
    click(add)
    await settle()
    expect(q('[data-inline-add]')).toBeNull()
    expect(writes()).toEqual([])
  })
})

describe('C9 빠른 추가 — 「전체」', () => {
  it('보드 분류 칸 추가 → 만들기 창(스페이스 고르기) → 고른 스페이스의 그 분류 첫 상태로 createItem', async () => {
    stored = { space: { kind: 'all' }, view: 'board' }
    await render()
    click('[data-category-add="in_progress"]')
    await settle()
    expect(q('[data-quick-create-target]')).not.toBeNull()
    setValue(el('[data-quick-create-title]'), '전체에서')
    await settle()
    click('[data-quick-create-submit]')
    await settle()
    expect(writes()).toEqual([expect.objectContaining({ op: 'createItem', title: '전체에서', statusKey: 'doing' })])
  })

  it('쓰기가 막히면 흐림 + 이유 · 열리지 않는다', async () => {
    stored = { space: { kind: 'all' }, view: 'board' }
    connectionStatus = 'forbidden'
    await render()
    const add = el('[data-category-add="todo"]')
    expect(add.getAttribute('aria-disabled')).toBe('true')
    click(add)
    await settle()
    expect(q('[data-quick-create]')).toBeNull()
    expect(writes()).toEqual([])
  })
})

describe('C10 빠른 추가 — 리스트 그룹 끝', () => {
  it('상태 그룹 → 그 상태로 · 우선순위 그룹 → 그 우선순위로 채운 만들기 창', async () => {
    await render()
    listView()
    await settle()
    click('[data-group-add="st:doing"]')
    await settle()
    expect(q('[data-quick-create-status]')?.getAttribute('data-quick-create-status')).toBe('doing')
    setValue(el('[data-quick-create-title]'), '그룹 끝')
    click('[data-quick-create-submit]')
    await settle()
    expect(writes()).toEqual([expect.objectContaining({ op: 'createItem', statusKey: 'doing', title: '그룹 끝' })])
    expect(q('[data-list-group="st:doing"]')).not.toBeNull()
    setValue(el('[data-tasks-group]'), 'priority')
    await settle()
    click('[data-group-add="prio:low"]')
    await settle()
    expect(q('[data-quick-create-priority]')?.getAttribute('data-quick-create-priority')).toBe('low')
  })
})

describe('C11 만들기 창 부모 후보 빈 이유', () => {
  it('후보 0 이면 종류 이름과 받는 종류 이름(없으면 「받는 종류 없음」)', async () => {
    await render()
    click('[data-tasks-create]')
    await settle()
    click('[data-quick-create-kind="bug"]')
    click('[data-quick-create-parent]')
    expect(q('[data-quick-create-parent-empty]')?.textContent).toBe('이 종류(Bug)를 자식으로 받는 작업이 받아 둔 목록에 없습니다 — 받는 종류 없음')
    // 양성 대조 — task 는 Epic 후보(K-3)가 있어 빈 이유가 없다.
    click('[data-quick-create-parent]')
    click('[data-quick-create-kind="task"]')
    click('[data-quick-create-parent]')
    expect(q('[data-quick-create-parent-empty]')).toBeNull()
    expect(q('[data-quick-create-parent-row="K-3"]')).not.toBeNull()
  })
})

describe('C12 완료 칸 놓기 갈래', () => {
  it('resolution on — 놓은 자리에 완료함/취소함, 고르기 전 쓰기 0·카드는 원래 칸 → 취소함 = changeStatus 1 · 되돌리기', async () => {
    await render()
    await dragTo({ card: 'K-1', zone: 'col:st:done' })
    expect(q('[data-drop-resolution="done"]')).not.toBeNull()
    expect(writes()).toEqual([])
    expect(columnOf('K-1')).toBe('st:todo')
    click(action('cancelled'))
    await settle()
    expect(writes()).toEqual([{ op: 'changeStatus', itemId: 'i1', statusKey: 'done', ifVersion: null, resolution: 'cancelled' }])
    expect(columnOf('K-1')).toBe('st:done')
    click('[data-toast-undo]')
    await settle()
    expect(writes()[1]).toMatchObject({ op: 'changeStatus', itemId: 'i1', statusKey: 'todo' })
    // 원래 상태가 완료가 아니면 되돌리기에 갈래가 없다(r1 D).
    expect(writes()[1]).not.toHaveProperty('resolution')
  })

  it('Esc·바깥 누름 = 쓰기 0', async () => {
    await render()
    await dragTo({ card: 'K-1', zone: 'col:st:done' })
    key(document, { key: 'Escape' })
    expect(q('[data-drop-resolution]')).toBeNull()
    await dragTo({ card: 'K-1', zone: 'col:st:done' })
    mouse(document.body, 'mousedown')
    expect(q('[data-drop-resolution]')).toBeNull()
    await settle()
    expect(writes()).toEqual([])
  })

  it('완료 아닌 칸은 지금처럼 즉시 · resolution 이 on 이 아닌 출처는 완료 칸도 즉시(갈래 없음)', async () => {
    await render()
    await dragTo({ card: 'K-1', zone: 'col:st:doing' })
    expect(q('[data-drop-resolution]')).toBeNull()
    expect(writes()).toEqual([{ op: 'changeStatus', itemId: 'i1', statusKey: 'doing', ifVersion: null }])
    act(() => root.unmount())
    root = createRoot(host)
    calls = []
    caps = { ...LOCAL, resolution: { state: 'disabled', reason: '갈래 없음' } }
    await render()
    await dragTo({ card: 'K-2', zone: 'col:st:done' })
    expect(q('[data-drop-resolution]')).toBeNull()
    expect(writes()).toEqual([{ op: 'changeStatus', itemId: 'i2', statusKey: 'done', ifVersion: null }])
  })

  it('「전체」 분류 칸 놓기도 같은 규칙', async () => {
    stored = { space: { kind: 'all' }, view: 'board' }
    await render()
    await dragTo({ card: 'K-1', zone: 'col:cat:done' })
    expect(q('[data-drop-resolution="done"]')).not.toBeNull()
    expect(writes()).toEqual([])
    click(action('completed'))
    await settle()
    expect(writes()).toEqual([{ op: 'changeStatus', itemId: 'i1', statusKey: 'done', ifVersion: null, resolution: 'completed' }])
  })
})

describe('C13·C14 열 머리 정렬 · 「열 ▾」', () => {
  const order = (): string[] => qa('[data-tasks-list] [data-issue-row]:not(.is-key-hit)').map((entry) => entry.getAttribute('data-issue-row') ?? '')
  it('머리 누름 = 그 열 오름 ▲ · 다시 = 내림 ▼ · select 와 같은 값 · 보기 설정에 남는다(옛 설정 = 오름)', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'list', group: 'none' }
    await render()
    expect(qa('[data-list-head] > *').map((entry) => entry.className.split(' ')[0])).toEqual(['tasks-list-head-lead', 'tasks-list-head-kind', 'tasks-row-key', 'tasks-row-title', 'tasks-row-parent', 'tasks-row-badges', 'tasks-row-status', 'tasks-row-prio', 'tasks-row-due', 'tasks-row-work'])
    click('[data-list-head-sort="priority"]')
    await settle()
    expect(valueOf('[data-tasks-sort]')).toBe('priority')
    expect(q('[data-list-head-dir]')?.getAttribute('data-list-head-dir')).toBe('asc')
    expect(order()).toEqual(['K-2', 'K-1', 'K-3', 'K-4'])
    click('[data-list-head-sort="priority"]')
    await settle()
    expect(q('[data-list-head-dir]')?.textContent).toBe('▼')
    expect(order()).toEqual(['K-3', 'K-1', 'K-2', 'K-4'])
    expect(stored).toMatchObject({ sort: 'priority', list: { sortDir: 'desc', hidden: [] } })
    // 다시 그려도(재기동과 같은 읽기) 방향이 남는다.
    act(() => root.unmount())
    root = createRoot(host)
    await render()
    expect(q('[data-list-head-dir]')?.getAttribute('data-list-head-dir')).toBe('desc')
    expect(writes()).toEqual([])
  })

  it('「열 ▾」 로 끈 열은 머리·칸 둘 다 사라지고 인라인 편집 대상이 아니다 · 설정에 남는다', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'list' }
    await render()
    expect(q('[data-list-head] .tasks-row-status')).not.toBeNull()
    click('[data-list-columns]')
    click('[data-list-column="status"]')
    await settle()
    expect(q('[data-list-head] .tasks-row-status')).toBeNull()
    expect(q('[data-tasks-list] [data-cell-edit="status"]')).toBeNull()
    expect(q('[data-tasks-list] [data-cell-edit="priority"]')).not.toBeNull()
    expect(stored).toMatchObject({ list: { sortDir: 'asc', hidden: ['status'] } })
  })
})

describe('C15 다른 출처 회귀 없음 — 출처 모양별 R1(흐린 항목 = 쓰기 0, 켜진 항목 = 쓰기 1)', () => {
  /** mock(`main/work/mock-source.ts` MOCK_CAPABILITIES 모양) · Jira · LA(`la-source.ts` — any · 순서 꺼짐 · 보관 숨김). */
  const SHAPES: { name: string; caps: WorkCapabilities; doneRows: string[] }[] = [
    { name: 'mock', caps: { ...LOCAL, transition: { mode: 'allowed' }, itemArchive: { state: 'hidden' } }, doneRows: ['완료함', '취소함'] },
    { name: 'Jira', caps: { ...JIRA, workLinkStore: { state: 'disabled', reason: 'Jira 링크 저장 없음' } }, doneRows: ['완료'] },
    { name: 'LA', caps: { ...LOCAL, order: { state: 'disabled', reason: 'LA 에는 순서를 바꾸는 MCP 도구가 없습니다' }, itemArchive: { state: 'hidden' } }, doneRows: ['완료함', '취소함'] },
  ]
  for (const shape of SHAPES) {
    it(`${shape.name} — 보관 항목 없음 · 상태 행 = 능력대로 · 막힌 행 쓰기 0 · 우선순위 쓰기 1`, async () => {
      caps = shape.caps
      await render()
      rightClick('[data-tasks-board] [data-issue-card="K-1"]')
      expect(topActions()).toEqual(['menu:status', 'menu:priority', 'menu:due', 'menu:parent', 'menu:kind', 'start'])
      openSub('menu:status')
      await settle()
      const labels = subLabels()
      for (const row of shape.doneRows) expect(labels).toContain(row)
      const blocked = qa('[data-context-submenu] [data-menu-action][aria-disabled="true"]')
      if (shape.caps.transition.mode === 'allowed') expect(blocked.length).toBeGreaterThan(0)
      else expect(blocked).toEqual([])
      for (const row of blocked) click(row)
      await settle()
      expect(writes()).toEqual([])
      key(document, { key: 'Escape' })
      rightClick('[data-tasks-board] [data-issue-card="K-1"]')
      openSub('menu:priority')
      click(subItem('낮음'))
      await settle()
      expect(writes()).toEqual([{ op: 'updateItem', itemId: 'i1', fields: { priority: 'low' }, ifVersion: null }])
    })
  }
})

describe('r1 A — 「전체」 + 묶기=부모 레인 안 분류 칸 추가', () => {
  it('부모 레인 = 그 부모의 자식으로(종류 = 받는 자식 종류) · 만든 작업이 그 레인·그 분류 칸에 · 「부모 없음」 레인 = 부모 없이', async () => {
    stored = { space: { kind: 'all' }, view: 'board', swimlane: 'parent' }
    await render()
    const lane = 'c1::i3'
    click(`[data-board-lane="${lane}"] [data-category-add="in_progress"]`)
    await settle()
    expect(q('[data-quick-create]')).not.toBeNull()
    expect(q('[data-quick-create-kind="task"]')?.getAttribute('aria-checked')).toBe('true')
    // 종류 목록 = 레인 부모(Epic)가 받는 자식 종류만(r2 C) — 다른 종류를 골라 부모가 빠지는 길이 없다.
    expect(qa('[data-quick-create-kind]').map((entry) => entry.getAttribute('data-quick-create-kind'))).toEqual(['task'])
    setValue(el('[data-quick-create-title]'), '레인 분류 칸')
    await settle()
    click('[data-quick-create-submit]')
    await settle()
    expect(writes()).toEqual([expect.objectContaining({ op: 'createItem', parentId: 'i3', kindKey: 'task', statusKey: 'doing', title: '레인 분류 칸' })])
    const card = q(`[data-board-lane="${lane}"] [data-issue-card="K-5"]`)
    expect(card).not.toBeNull()
    expect(card?.closest('[data-board-column]')?.getAttribute('data-board-column')).toContain('in_progress')
    click('[data-board-lane="none"] [data-category-add="todo"]')
    await settle()
    // 「부모 없음」 레인은 종류를 좁히지 않는다(양성 대조).
    expect(qa('[data-quick-create-kind]').map((entry) => entry.getAttribute('data-quick-create-kind'))).toEqual(['epic', 'task', 'bug'])
    setValue(el('[data-quick-create-title]'), '부모 없이')
    await settle()
    click('[data-quick-create-submit]')
    await settle()
    expect(writes()[1]).toEqual(expect.objectContaining({ op: 'createItem', parentId: null, statusKey: 'todo', title: '부모 없이' }))
  })
})

describe('r1 B① — 열린 사이 대상이 목록에서 빠지면 닫힘·쓰기 0·이유 (직전 같은 장면 양성 대조 = 쓰기 1)', () => {
  /**
   * 목록 다시 읽기 — K-3 을 완료로 옮기는 쓰기의 확인을 붙들어 두었다가 풀면(완료 분류를 넘나든 쓰기) 서버를 다시 읽는다.
   * `drop` 이 참이면 그 사이 서버에서 K-1 을 뺀다(보관된 것처럼) — 양성 대조는 K-1 을 남긴 같은 다시 읽기.
   */
  async function pendingReload({ card = 'K-3' }: { card?: string } = {}): Promise<void> {
    held.add('changeStatus')
    await dragTo({ card, zone: 'col:st:done' })
    click(action('completed'))
    await settle()
  }
  async function reload({ drop }: { drop: boolean }): Promise<void> {
    if (drop) items = items.filter((entry) => entry.id !== 'i1')
    // 앞 토스트를 걷는다 — 토스트는 한 번에 3개까지만 보여 이유 토스트가 줄 밖으로 밀릴 수 있다.
    act(() => { toast.dismiss() })
    await settle()
    const lists = reads('listItems').length
    const pending = holds.get('changeStatus') ?? []
    holds.set('changeStatus', [])
    held.delete('changeStatus')
    await act(async () => { for (const release of pending) release() })
    await settle()
    expect(reads('listItems').length).toBeGreaterThan(lists)
  }
  const done = (): WorkCall[] => writes().filter((call) => !('itemId' in call) || (call.itemId !== 'i2' && call.itemId !== 'i3'))
  const gone = 'K-1 — 목록에서 사라진 작업이라 보내지 않았습니다'

  it('메뉴', async () => {
    await render()
    await pendingReload()
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    await reload({ drop: false })
    expect(menu()?.getAttribute('data-item-menu-key')).toBe('K-1')
    openSub('menu:priority')
    click(subItem('높음'))
    await settle()
    expect(done()).toEqual([{ op: 'updateItem', itemId: 'i1', fields: { priority: 'high' }, ifVersion: null }])
    await pendingReload({ card: 'K-2' })
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    // 다시 읽기 전에는 열려 있다 — 닫힘이 빠짐 때문인지 가른다.
    expect(menu()?.getAttribute('data-item-menu-key')).toBe('K-1')
    await reload({ drop: true })
    expect(menu()).toBeNull()
    expect(toastCalls).toContain(gone)
    expect(done()).toHaveLength(1)
  })

  it('완료 칸 갈래 고르기', async () => {
    await render()
    await pendingReload()
    await dragTo({ card: 'K-1', zone: 'col:st:done' })
    await reload({ drop: false })
    expect(q('[data-drop-resolution="done"]')).not.toBeNull()
    click(action('cancelled'))
    await settle()
    expect(done()).toEqual([{ op: 'changeStatus', itemId: 'i1', statusKey: 'done', ifVersion: null, resolution: 'cancelled' }])
    act(() => root.unmount())
    root = createRoot(host)
    calls = []
    items = seedItems()
    await render()
    await pendingReload()
    await dragTo({ card: 'K-1', zone: 'col:st:done' })
    await reload({ drop: true })
    expect(q('[data-drop-resolution]')).toBeNull()
    expect(toastCalls).toContain(gone)
    expect(done()).toEqual([])
  })

  it('리스트 칸 편집기(우선순위) · 마감 칸 날짜', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'board' }
    await render()
    await pendingReload()
    listView()
    await settle()
    click('[data-tasks-list] [data-issue-row="K-1"] [data-cell-edit="due"]')
    setValue(el('[data-due-input]'), '2027-03-15')
    await reload({ drop: false })
    key(el('[data-due-input]'), { key: 'Enter' })
    await settle()
    expect(done()).toEqual([{ op: 'updateItem', itemId: 'i1', fields: { dueAt: dueFromInput('2027-03-15') }, ifVersion: null }])
    click('[data-tasks-view-tab="board"]')
    await settle()
    await pendingReload({ card: 'K-2' })
    listView()
    await settle()
    click('[data-tasks-list] [data-issue-row="K-1"] [data-cell-edit="priority"]')
    expect(menu()?.getAttribute('data-item-menu')).toBe('cell:priority')
    await reload({ drop: true })
    expect(menu()).toBeNull()
    expect(toastCalls).toContain(gone)
    expect(done()).toHaveLength(1)
  })

  it('마감 칸 날짜 — 빠지면 닫힘·쓰기 0', async () => {
    await render()
    await pendingReload()
    listView()
    await settle()
    click('[data-tasks-list] [data-issue-row="K-1"] [data-cell-edit="due"]')
    setValue(el('[data-due-input]'), '2027-03-15')
    await reload({ drop: true })
    expect(q('[data-due-picker]')).toBeNull()
    expect(toastCalls).toContain(gone)
    expect(done()).toEqual([])
  })
})

describe('r1 B②③④·H', () => {
  it('② 되돌리기 전에 그 칸이 바뀌었으면 보내지 않는다 — 안 바뀐 쪽 되돌리기는 1회(양성 대조)', async () => {
    await render()
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    openSub('menu:priority')
    click(subItem('높음'))
    await settle()
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    openSub('menu:priority')
    click(subItem('낮음'))
    await settle()
    expect(writes()).toHaveLength(2)
    const undoOf = (text: string): HTMLElement => {
      const found = qa('[data-toast]').find((entry) => entry.textContent?.includes(text) === true)?.querySelector<HTMLElement>('[data-toast-undo]') ?? null
      if (found === null) throw new Error(`토스트 없음: ${text} — ${toastText()}`)
      return found
    }
    click(undoOf('우선순위 → 높음'))
    await settle()
    expect(writes()).toHaveLength(2)
    expect(toastText()).toContain('K-1 — 그 뒤 바뀐 것이 있어 되돌리지 않습니다.')
    click(undoOf('우선순위 → 낮음'))
    await settle()
    expect(writes()).toEqual([
      { op: 'updateItem', itemId: 'i1', fields: { priority: 'high' }, ifVersion: null },
      { op: 'updateItem', itemId: 'i1', fields: { priority: 'low' }, ifVersion: null },
      { op: 'updateItem', itemId: 'i1', fields: { priority: 'high' }, ifVersion: null },
    ])
  })

  it('③ 갈래 고르기 사이 목표 상태 칸이 사라지면(다시 읽기) 보내지 않는다 — 칸이 남은 고르기는 1회(양성 대조)', async () => {
    held.add('changeStatus')
    await render()
    // K-2 를 완료로 — 확인을 붙들어 둔다(확인되면 완료 분류를 넘나든 쓰기라 서버를 다시 읽는다).
    await dragTo({ card: 'K-2', zone: 'col:st:done' })
    click(action('completed'))
    await settle()
    expect(writes()).toHaveLength(1)
    await dragTo({ card: 'K-1', zone: 'col:st:done' })
    expect(q('[data-drop-resolution="done"]')).not.toBeNull()
    statuses = STATUSES.filter((status) => status.key !== 'done')
    const lists = reads('listStatuses').length
    await act(async () => { for (const release of holds.get('changeStatus') ?? []) release() })
    await settle()
    expect(reads('listStatuses').length).toBeGreaterThan(lists)
    expect(q('[data-drop-resolution="done"]')).not.toBeNull()
    click(action('completed'))
    await settle()
    expect(writes()).toHaveLength(1)
    expect(toastText()).toContain('K-1 — 그 상태가 지금 목록에 없어 보내지 않았습니다')
  })

  it('④ 정렬 select 를 바꾸면 방향은 오름으로 돌아온다(제품 결정)', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'list', group: 'none' }
    await render()
    click('[data-list-head-sort="priority"]')
    click('[data-list-head-sort="priority"]')
    await settle()
    expect(q('[data-list-head-dir]')?.getAttribute('data-list-head-dir')).toBe('desc')
    setValue(el('[data-tasks-sort]'), 'due')
    await settle()
    expect(q('[data-list-head-dir]')?.getAttribute('data-list-head-dir')).toBe('asc')
    expect(stored).toMatchObject({ sort: 'due', list: { sortDir: 'asc' } })
  })

  it('H 닫힌 메뉴에 늦게 온 전이 응답 뒤 같은 작업을 다시 열면 새로 받는다(받는 중 → 새 응답)', async () => {
    caps = JIRA
    held.add('listTransitions')
    await render()
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    key(document, { key: 'Escape' })
    await act(async () => { holds.get('listTransitions')?.[0]?.() })
    await settle()
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    openSub('menu:status')
    expect(reads('listTransitions')).toHaveLength(2)
    expect(q('[data-context-submenu]')?.textContent).toContain('허용 전이를 받는 중…')
    expect(writes()).toEqual([])
  })
})

describe('r1 C — 갈래 고르기를 닫으면 포커스가 끌던 카드로', () => {
  it('Esc · 바깥 클릭 → 그 카드 / 닫힘 사이 다른 곳으로 갔으면 되돌리지 않음', async () => {
    await render()
    await dragTo({ card: 'K-1', zone: 'col:st:done' })
    key(document, { key: 'Escape' })
    await settle()
    expect(document.activeElement).toBe(el('[data-tasks-board] [data-issue-card="K-1"]'))
    blurActive()
    await dragTo({ card: 'K-1', zone: 'col:st:done' })
    mouse(document.body, 'mousedown')
    await settle()
    expect(q('[data-drop-resolution]')).toBeNull()
    expect(document.activeElement).toBe(el('[data-tasks-board] [data-issue-card="K-1"]'))
    blurActive()
    await dragTo({ card: 'K-1', zone: 'col:st:done' })
    const search = el('[data-tasks-search]')
    act(() => search.focus())
    key(document, { key: 'Escape' })
    await settle()
    expect(document.activeElement).toBe(search)
    expect(writes()).toEqual([])
  })
})

describe('r1 E — 흐린 메뉴 항목은 키로도 실행되지 않는다', () => {
  it('↓ 로 흐린 행(막힌 전이)을 건너뛰고 Enter·Space = 쓰기 0 · 켜진 행 Enter = 쓰기 1', async () => {
    caps = JIRA
    await render()
    const openStatus = async (): Promise<void> => {
      rightClick('[data-tasks-board] [data-issue-card="K-1"]')
      await settle()
      openSub('menu:status')
      await settle()
    }
    await openStatus()
    expect(subItem('완료').getAttribute('aria-disabled')).toBe('true')
    key(document, { key: 'ArrowDown' })
    key(document, { key: 'ArrowDown' })
    // 흐린 「완료」 를 건너뛰고 처음 행으로 감긴다 — 키 표시가 흐린 행에 서지 않는다.
    expect(qa('[data-context-submenu] [data-menu-action].is-active').map((entry) => entry.textContent)).toEqual(['✓ 할 일'])
    key(document, { key: 'Enter' })
    await settle()
    expect(writes()).toEqual([])
    if (menu() !== null) key(document, { key: 'Escape' })
    await openStatus()
    key(document, { key: 'ArrowDown' })
    key(document, { key: 'ArrowDown' })
    key(document, { key: ' ' })
    await settle()
    expect(writes()).toEqual([])
    if (menu() !== null) key(document, { key: 'Escape' })
    await openStatus()
    key(document, { key: 'ArrowDown' })
    key(document, { key: 'Enter' })
    await settle()
    expect(writes()).toEqual([{ op: 'changeStatus', itemId: 'i1', statusKey: 'doing', ifVersion: null }])
  })
})

describe('r1 I — 갈래 꺼짐 + 허용 전이만(Jira 모양) 완료 칸 놓기', () => {
  it('고르기 없이 즉시 changeStatus 1 (갈래 없음)', async () => {
    caps = JIRA
    transitions = { statusKeys: ['doing', 'done'], blocked: [] }
    await render()
    await dragTo({ card: 'K-1', zone: 'col:st:done' })
    expect(q('[data-drop-resolution]')).toBeNull()
    expect(writes()).toEqual([{ op: 'changeStatus', itemId: 'i1', statusKey: 'done', ifVersion: null }])
  })
})

describe('r2 H — 늦은 전이 응답이 새 메뉴가 받은 응답을 덮지 않는다', () => {
  it('열기 → Esc → 다시 열기 → 새 응답 → 옛 응답(늦게) 뒤에도 상태 행이 남는다', async () => {
    caps = JIRA
    held.add('listTransitions')
    await render()
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    key(document, { key: 'Escape' })
    rightClick('[data-tasks-board] [data-issue-card="K-1"]')
    expect(reads('listTransitions')).toHaveLength(2)
    const [first, second] = holds.get('listTransitions') ?? []
    await act(async () => { second?.() })
    await settle()
    openSub('menu:status')
    expect(subLabels()).toContain('개발 중')
    // 옛 응답은 다른 전이를 답한다(r3 F) — 덮으면 「개발 중」 이 흐려지고 「완료」 가 켜진다.
    transitions = { statusKeys: ['done'], blocked: [] }
    await act(async () => { first?.() })
    await settle()
    expect(subItem('개발 중').getAttribute('aria-disabled')).toBeNull()
    expect(subItem('완료').getAttribute('aria-disabled')).toBe('true')
    expect(q('[data-context-submenu]')?.textContent).not.toContain('허용 전이를 받는 중…')
  })
})

describe('r2 F — 열 머리가 아닌 경로가 정렬을 바꾸면 방향은 오름', () => {
  it('내림 정렬에서 프리셋 「이번 주 마감」 = 마감 오름 · 정렬이 그대로인 프리셋은 방향 그대로(양성 대조)', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'list', group: 'none', sort: 'priority', list: { sortDir: 'desc', hidden: [] } }
    // 이번 주 마감이 둘 — 마감 오름이면 K-2(내일) 가 K-1(모레) 보다 먼저.
    const day = (offset: number): string => { const date = new Date(); date.setDate(date.getDate() + offset); return dueFromInput(dueInputValue(date.toISOString())) ?? '' }
    items = items.map((entry) => (entry.id === 'i1' ? { ...entry, dueAt: day(2) } : entry.id === 'i2' ? { ...entry, dueAt: day(1) } : entry))
    await render()
    click('[data-tasks-preset="all"]')
    await settle()
    expect(stored).toMatchObject({ sort: 'priority', list: { sortDir: 'desc' } })
    click('[data-tasks-preset="week"]')
    await settle()
    expect(stored).toMatchObject({ sort: 'due', list: { sortDir: 'asc' } })
    expect(q('[data-list-head-dir]')?.getAttribute('data-list-head-dir')).toBe('asc')
    expect(qa('[data-tasks-list] [data-issue-row]:not(.is-key-hit)').map((entry) => entry.getAttribute('data-issue-row'))).toEqual(['K-2', 'K-1'])
  })
})

describe('r2 B — 마감 날짜 칸·메뉴는 창 안으로 민다(같은 계산)', () => {
  const view = { width: 800, height: 600 }
  const size = { width: 200, height: 120 }
  it('오른쪽·아래가 넘치면 창 끝(여백 4)에 붙이고, 안이면 그대로', () => {
    expect(clampToView({ x: 100, y: 100, size, view })).toEqual({ left: 100, top: 100 })
    expect(clampToView({ x: 750, y: 560, size, view })).toEqual({ left: 596, top: 476 })
    expect(clampToView({ x: -10, y: -10, size, view })).toEqual({ left: 4, top: 4 })
    expect(clampToView({ x: 100, y: 300, above: true, size, view })).toEqual({ left: 100, top: 180 })
  })
})

describe('r3 A — 레인·그룹 자리의 부모 시드 만들기 창 = 받는 자식 종류만 (상세 「자식으로 만들기」 는 그대로)', () => {
  const kindsShown = (): string[] => qa('[data-quick-create-kind]').map((entry) => entry.getAttribute('data-quick-create-kind') ?? '')
  it('① 리스트 그룹=부모 끝 추가 — 종류 = [task] · 부모 칩 = K-3 (C10 부모 시드)', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'list', group: 'parent' }
    await render()
    click('[data-group-add="parent:c1::i3"]')
    await settle()
    expect(kindsShown()).toEqual(['task'])
    expect(q('[data-quick-create-kind="task"]')?.getAttribute('aria-checked')).toBe('true')
    expect(q('[data-quick-create-parent]')?.textContent).toContain('K-3')
    setValue(el('[data-quick-create-title]'), '그룹 자식')
    await settle()
    click('[data-quick-create-submit]')
    await settle()
    expect(writes()).toEqual([expect.objectContaining({ op: 'createItem', parentId: 'i3', kindKey: 'task', title: '그룹 자식' })])
  })

  it('② 부모 레인 인라인 → 필수 칸 때문에 만들기 창으로 넘김 — 종류 = [task]', async () => {
    createFields = { task: [{ key: 'goal', label: '목표', shape: 'text' }] }
    await render()
    setValue(el('[data-tasks-swimlane]'), 'parent')
    await settle()
    click('[data-board-lane="c1::i3"] [data-board-column="st:doing"] [data-inline-add-open]')
    await settle()
    setValue(el('[data-inline-add]'), '레인 필수')
    key(el('[data-inline-add]'), { key: 'Enter' })
    await settle()
    expect(q('[data-quick-create]')).not.toBeNull()
    expect(kindsShown()).toEqual(['task'])
    expect(q('[data-quick-create-parent]')?.textContent).toContain('K-3')
    expect(writes()).toEqual([])
  })

  it('양성 대조 — 상세 「이 작업의 자식으로 만들기」 는 종류 목록을 좁히지 않는다(CORR-18 C12)', async () => {
    await render()
    click('[data-tasks-board] [data-issue-card="K-3"]')
    await settle(16)
    click('[data-child-create]')
    await settle()
    expect(q('[data-quick-create]')).not.toBeNull()
    expect(kindsShown()).toEqual(['epic', 'task', 'bug'])
    expect(q('[data-quick-create-kind="task"]')?.getAttribute('aria-checked')).toBe('true')
  })
})

describe('r3 B — 그룹 끝 시드 · 스페이스 바꾸면 종류 목록 복원', () => {
  it('「전체」 분류 그룹 끝 = 고른 스페이스의 그 분류 첫 상태', async () => {
    stored = { space: { kind: 'all' }, view: 'list', group: 'category' }
    await render()
    click('[data-group-add="cat:in_progress"]')
    await settle()
    expect(q('[data-quick-create-status]')?.getAttribute('data-quick-create-status')).toBe('doing')
  })

  it('레인 부모로 좁힌 창에서 스페이스를 바꾸면 부모가 비고 종류 목록이 전부로', async () => {
    stored = { space: { kind: 'all' }, view: 'board', swimlane: 'parent' }
    await render()
    click('[data-board-lane="c1::i3"] [data-category-add="todo"]')
    await settle()
    expect(qa('[data-quick-create-kind]').map((entry) => entry.getAttribute('data-quick-create-kind'))).toEqual(['task'])
    click('[data-quick-create-target]')
    click('[data-quick-create-target-row="s2"]')
    await settle()
    expect(qa('[data-quick-create-kind]').map((entry) => entry.getAttribute('data-quick-create-kind'))).toEqual(['epic', 'task', 'bug'])
    expect(q('[data-quick-create-parent]')?.textContent).toContain('부모 없음')
  })
})

describe('r3 D — 마감 날짜 칸이 실제로 창 안으로 밀린다(배선)', () => {
  it('창 오른쪽·아래 끝 칸에서 열어도 날짜 칸이 창 안', async () => {
    await render()
    listView()
    await settle()
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.matches('[data-due-picker]')) return DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 120 })
      if (this.matches('[data-cell-edit="due"]')) return DOMRect.fromRect({ x: window.innerWidth - 20, y: window.innerHeight - 10, width: 20, height: 10 })
      return DOMRect.fromRect({ x: 0, y: 0, width: 0, height: 0 })
    })
    try {
      click('[data-tasks-list] [data-issue-row="K-1"] [data-cell-edit="due"]')
      await settle()
      const { style } = el('[data-due-picker]')
      expect(parseFloat(style.left) + 200 + 4).toBeLessThanOrEqual(window.innerWidth)
      expect(parseFloat(style.top) + 120 + 4).toBeLessThanOrEqual(window.innerHeight)
    } finally { rect.mockRestore() }
  })
})

describe('r3 E — 리스트 들어가기·앱 시작이 정렬을 바꿔도 방향은 오름', () => {
  const week = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, group: 'none', sort: 'priority', defaultPreset: 'week', list: { sortDir: 'desc', hidden: [] } }
  it('보드 → 리스트 들어가기(기본 프리셋 week = 마감 정렬)', async () => {
    stored = { ...week, view: 'board' }
    await render()
    listView()
    await settle()
    expect(stored).toMatchObject({ sort: 'due', list: { sortDir: 'asc' } })
  })
  it('앱 시작이 리스트(저장된 보기 복원)', async () => {
    stored = { ...week, view: 'list' }
    await render()
    await settle()
    expect(stored).toMatchObject({ sort: 'due', list: { sortDir: 'asc' } })
  })
})

describe('r4 낮음 — 부모 시드 기본 종류·목록 밖 부모·다른 스페이스 부모', () => {
  it('A 부모 childKinds 순서가 스페이스 순서와 달라도 인라인 레인 기본 = 만들기 창 기본 = childKinds 첫 값', async () => {
    // 스페이스 순서는 epic·task·bug, 부모가 받는 순서는 bug·task.
    items = items.map((entry) => (entry.id === 'i3' ? { ...entry, kind: { ...EPIC, childKinds: ['bug', 'task'] } } : entry))
    await render()
    setValue(el('[data-tasks-swimlane]'), 'parent')
    await settle()
    click('[data-board-lane="c1::i3"] [data-board-column="st:todo"] [data-inline-add-open]')
    await settle()
    expect(valueOf('[data-inline-add-kind]')).toBe('bug')
    key(el('[data-inline-add]'), { key: 'Escape' })
    await settle()
    listView()
    await settle()
    setValue(el('[data-tasks-group]'), 'parent')
    await settle()
    click('[data-group-add="parent:c1::i3"]')
    await settle()
    expect(q('[data-quick-create-kind="bug"]')?.getAttribute('aria-checked')).toBe('true')
  })

  it('B 받은 목록 밖 부모로 연 창은 부모를 비우고 종류 좁힘도 푼다', async () => {
    outside = [item({ id: 'p9', key: 'K-9', kind: EPIC, rank: '9' })]
    items = items.map((entry) => (entry.id === 'i4' ? { ...entry, parentId: 'p9' } : entry))
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'list', group: 'parent' }
    await render()
    await settle()
    click('[data-group-add="parent:c1::p9"]')
    await settle()
    expect(q('[data-quick-create-parent]')?.textContent).toContain('부모 없음')
    expect(qa('[data-quick-create-kind]').map((entry) => entry.getAttribute('data-quick-create-kind'))).toEqual(['epic', 'task', 'bug'])
  })

  it('C 단일 스페이스 보기의 다른 스페이스 부모 레인·그룹 = 「다른 스페이스의 부모」 이유 · 쓰기 0', async () => {
    outside = [item({ id: 'q1', key: 'K-90', kind: EPIC, rank: '9', spaceKey: 's2' })]
    items = items.map((entry) => (entry.id === 'i4' ? { ...entry, parentId: 'q1' } : entry))
    await render()
    setValue(el('[data-tasks-swimlane]'), 'parent')
    await settle()
    const add = el('[data-board-lane="c1::q1"] [data-board-column="st:todo"] [data-inline-add-open]')
    expect(add.getAttribute('aria-disabled')).toBe('true')
    expect(add.getAttribute('data-inline-add-reason')).toContain('다른 스페이스의 부모입니다')
    listView()
    await settle()
    setValue(el('[data-tasks-group]'), 'parent')
    await settle()
    const group = el('[data-group-add="parent:c1::q1"]')
    expect(group.getAttribute('title')).toContain('다른 스페이스의 부모입니다')
    click(group)
    await settle()
    expect(q('[data-quick-create]')).toBeNull()
    expect(writes()).toEqual([])
  })
})
