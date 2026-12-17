// @vitest-environment happy-dom
// CORR-29 — 작업 화면 작은 고장. C1 리스트 진입 기본 프리셋 · C2 「기본」 표시·지정 컨트롤 · C3 「N건 숨김 · 보이기」 · C4 빈 스페이스 안내(C5 종류 아이콘은 TasksViews.corr29.test.tsx).
// DOM 이벤트(click·contextmenu·keydown)로 본다. 기대값은 제품 상수가 아니라 리터럴이다. 쓰기 IPC 는 하나도 나가지 않는다(Q3 — afterEach 가 본다).
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { RepoRow, WorktreeRow } from '../../../shared/types.js'
import type { WorkCapabilities, WorkItem, WorkRequest, WorkResponse, WorkSettingsState, WorkStatus } from '../../../shared/work.js'
import { TasksPageInPanel } from './TasksPage.harness.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const CAPS: WorkCapabilities = { resolution: { state: 'on' }, querySearch: { state: 'hidden' }, spaceCreate: { state: 'hidden' }, itemArchive: { state: 'hidden' }, itemDelete: { state: 'hidden' }, spaceUpdate: { state: 'hidden' }, spaceArchive: { state: 'hidden' }, spaceDelete: { state: 'hidden' }, commentEdit: { state: 'hidden' }, kindChange: { state: 'hidden' }, bodySearch: { state: 'hidden' }, subtreeFilter: { state: 'hidden' },
  transition: { mode: 'any' }, placement: { state: 'on' }, relations: { state: 'on' }, parentChange: { state: 'on' },
  order: { state: 'on' }, cursorPaging: { state: 'disabled', reason: '커서 없음' },
  conflictCheck: { state: 'disabled', reason: 'x' }, comments: { state: 'disabled', reason: 'x' }, history: { state: 'disabled', reason: 'x' }, workLinkStore: { state: 'disabled', reason: 'x' },
}
const STATUSES: WorkStatus[] = [
  { key: 'todo', label: '할 일', category: 'todo', order: 0, color: null },
  { key: 'doing', label: '개발 중', category: 'in_progress', order: 1, color: null },
  { key: 'done', label: '완료', category: 'done', order: 2, color: null },
]
const BUG = { key: 'bug', label: 'Bug', childKinds: [] }
const DAY = 86_400_000
const ago = (days: number): string => new Date(Date.now() - days * DAY).toISOString()
const item = (over: Partial<WorkItem> & { id: string; key: string }): WorkItem => ({ bodyLock: null, doneAt: null,
  spaceKey: 's1', title: `제목 ${over.key}`, body: null, kind: { key: 'task', label: 'Task', childKinds: [] }, statusKey: 'todo', category: 'todo', priority: 'medium', dueAt: null,
  parentId: null, placement: 'board', rank: null, resolution: null, openBlockerCount: 0, openBlockers: [], updatedAt: '', version: null, relations: null, workLinks: [], ...over,
})
const k1 = (): WorkItem => item({ id: 'i1', key: 'K-1', rank: '1', dueAt: new Date(Date.now() + DAY).toISOString(), openBlockerCount: 1, openBlockers: [{ id: 'b', key: 'K-8', title: '막는 것' }] })
const done = (over: Partial<WorkItem> & { id: string; key: string }): WorkItem => item({ statusKey: 'done', category: 'done', resolution: 'completed', ...over })

const GIT = { branch: 'x', upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, dirty: false, error: null }
/** K-1 이 작업 중(링크된 worktree)인 레포 — 「작업 중」 프리셋에도 K-1 이 남는다. */
const WORKING_K1: RepoRow[] = [{ root: '/repo', name: 'repo', error: null, worktrees: [((): WorktreeRow => ({
  path: '/repo/wt', branch: 'K-1-x', head: null, repoName: 'repo', isLinked: true, openWorkspaceId: 'w1', workspace: null, gitStatus: GIT, displayName: null, comment: null, parentPath: null,
  workLink: { mode: 'auto', sourceId: 'src-a', connectionId: 'c1', key: 'K-1', itemId: null, connected: true },
}))()] }]

const READS = new Set(['listSpaces', 'listStatuses', 'listItems', 'findByKey', 'getItem', 'getCreateMeta'])

let host: HTMLDivElement
let root: Root
let settings: WorkSettingsState
let items: WorkItem[]
let stored: unknown
let writes: string[]
/** 첫 쪽의 다음 커서(r2 K) — 기본 null. 커서 요청은 `heldMore` 가 풀 때까지 붙든다. */
let nextCursor: string | null
let heldMore: (() => void) | null

function respond(request: WorkRequest, result: Extract<WorkResponse, { ok: true }>['result']): WorkResponse {
  return { requestId: request.requestId, connectionId: request.connectionId, ok: true, result }
}
function answer(request: WorkRequest): WorkResponse {
  const { call } = request
  if (!READS.has(call.op)) writes.push(call.op)
  switch (call.op) {
    case 'listSpaces': return respond(request, { op: 'listSpaces', spaces: [], capabilities: CAPS })
    case 'listStatuses': return respond(request, { op: 'listStatuses', statuses: STATUSES, kinds: [{ key: 'task', label: 'Task', childKinds: [] }, BUG] })
    case 'listItems': return call.cursor === null
      ? respond(request, { op: 'listItems', items: items.filter((entry) => entry.spaceKey === call.spaceKey), nextCursor, truncated: false })
      : respond(request, { op: 'listItems', items: [item({ id: 'i7', key: 'K-7', rank: '7', dueAt: new Date(Date.now() + DAY).toISOString() })], nextCursor: null, truncated: false })
    case 'findByKey': return respond(request, { op: 'findByKey', item: items.find((entry) => entry.key.toUpperCase() === call.key.toUpperCase()) ?? null })
    default: return { requestId: request.requestId, connectionId: request.connectionId, ok: false, error: { kind: 'unsupported', message: 'x', status: null } }
  }
}

function source({ id, name, credential }: { id: string; name: string; credential?: 'token' | 'none' }): WorkSettingsState['sources'][number] {
  return { accountFields: [], tokenHint: null, queryPattern: null, id, name, mono: 'SA', addLabel: '', formTitle: '', tokenLabel: '', tokenPrefix: null, keyPattern: 'K-\\d+', credential }
}

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  settings = {
    sources: [source({ id: 'src-a', name: 'Source A', credential: 'token' })],
    connections: [{ account: {},
      id: 'c1', sourceId: 'src-a', name: 'Source A', mono: 'SA', tokenTail: 'wxyz', addedAt: 0, generation: 1, status: 'ok', pending: null, error: null, checkedAt: 0,
      spaces: [
        { key: 's1', name: 'corral', color: null, openCount: 2, hidden: false, capabilities: {} },
        { key: 's2', name: 'other', color: null, openCount: 1, hidden: false, capabilities: {} },
      ],
      hiddenSpaceKeys: [], capabilities: CAPS,
    }],
    repoDefaults: [],
  }
  // K-1 은 모든 프리셋을 통과한다(내일 마감 · 막힘 · 작업 중) — 프리셋을 걸어도 리스트가 빈 상태로 바뀌지 않게.
  items = [k1(), item({ id: 'i9', key: 'K-9', rank: '1', spaceKey: 's2', dueAt: new Date(Date.now() + DAY).toISOString(), openBlockerCount: 1, openBlockers: [{ id: 'b', key: 'K-8', title: '막는 것' }] })]
  stored = undefined
  writes = []
  nextCursor = null
  heldMore = null
  Reflect.set(window, 'corral', {
    getUiPrefs: async () => ({ tasksPage: stored }),
    setUiPrefs: (patch: { tasksPage?: unknown }) => { if ('tasksPage' in patch) stored = patch.tasksPage },
    getWorkSettings: async () => settings,
    onWorkSettings: () => () => {},
    workRequest: (request: WorkRequest) => (request.call.op === 'listItems' && request.call.cursor !== null
      ? new Promise<WorkResponse>((resolve) => { heldMore = () => resolve(answer(request)) })
      : Promise.resolve(answer(request))),
  })
})

afterEach(() => {
  expect(writes, 'Q3 — 쓰기 IPC 없음').toEqual([])
  act(() => root.unmount())
  host.remove()
  document.body.innerHTML = ''
})

const settle = async (): Promise<void> => {
  for (let index = 0; index < 6; index += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
async function renderPage(open = true): Promise<void> {
  act(() => root.render(createElement(TasksPageInPanel, { open, repos: WORKING_K1, activeRepoRoot: null, shortcut: '⌘I', yieldKeys: false, onClose: () => {}, onOpenSettings: () => {}, onOpenWorktree: () => {} })))
  await settle()
}
const q = (selector: string): Element | null => host.querySelector(selector)
function click(target: Element | null): void {
  if (target === null) throw new Error('클릭 대상 없음')
  act(() => { target.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}
function rightClick(target: Element | null): void {
  if (target === null) throw new Error('우클릭 대상 없음')
  act(() => { target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })) })
}
function key(value: string): void {
  act(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true })) })
}
function typeSearch(value: string): void {
  const input = q('[data-tasks-search]')
  if (!(input instanceof HTMLInputElement)) throw new Error('검색 칸 없음')
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const view = (name: 'board' | 'backlog' | 'list' | 'working'): void => click(q(`[data-tasks-view-tab="${name}"]`))
const cards = (): string[] => [...host.querySelectorAll('[data-issue-card]')].map((element) => element.getAttribute('data-issue-card') ?? '').sort()
/** 저장된 prefs 의 한 칸 — 모양을 확인하며 읽는다. */
function storedField(name: string): unknown {
  return typeof stored === 'object' && stored !== null ? Reflect.get(stored, name) : undefined
}
const storedFilters = (): Record<string, unknown> => {
  const value = storedField('filters')
  return typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value)) : {}
}
const NONE = { kinds: [], priorities: [], blocked: false, working: false, dueWeek: false, parent: null }
const presetOn = (): string[] => [...host.querySelectorAll('[data-tasks-preset].is-on')].map((element) => element.getAttribute('data-tasks-preset') ?? '')

describe('C1 리스트 진입 기본 프리셋', () => {
  it('ⓐ 기본 week · 보드에서 필터 없음 → 리스트 탭 → 이번 주 마감 필터 + 마감 순 · week 칩 강조', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'board', defaultPreset: 'week' }
    await renderPage()
    view('list')
    await settle()
    expect(storedFilters()).toEqual({ ...NONE, dueWeek: true })
    expect(storedField('sort')).toBe('due')
    expect(presetOn()).toEqual(['week'])
  })

  it('ⓐ 숫자키 3 도 같다', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'board', defaultPreset: 'week' }
    await renderPage()
    key('3')
    await settle()
    expect(q('[data-tasks-list]')).not.toBeNull()
    expect(storedFilters()).toEqual({ ...NONE, dueWeek: true })
    expect(storedField('sort')).toBe('due')
    expect(presetOn()).toEqual(['week'])
  })

  it('ⓓ 기본 week · 보드에서 막힘 필터 → 리스트 탭 → 막힘 그대로 · 정렬 무변경(덮지 않음)', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'board', defaultPreset: 'week', sort: 'rank' }
    await renderPage()
    click(q('[data-filter="blocked"]'))
    view('list')
    await settle()
    expect(storedFilters()).toEqual({ ...NONE, blocked: true })
    expect(storedField('sort')).toBe('rank')
    expect(presetOn()).toEqual(['blocked'])
  })

  it('ⓑ 저장 view list · 필터 없음 · 기본 blocked 로 시작 → 첫 그리기에 blocked 칩 강조', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'list', defaultPreset: 'blocked' }
    await renderPage()
    expect(q('[data-tasks-list]')).not.toBeNull()
    expect(presetOn()).toEqual(['blocked'])
    expect(storedFilters()).toEqual({ ...NONE, blocked: true })
  })

  it('ⓑⓓ 저장 필터(작업 중)가 있으면 시작해도 그대로', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'list', defaultPreset: 'blocked', filters: { ...NONE, working: true } }
    await renderPage()
    expect(presetOn()).toEqual(['working'])
  })

  it('ⓒ 리스트에서 고른 working 칩 → 페이지 닫았다 열기 · 스페이스 바꾸기 → working 유지', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'list', defaultPreset: 'blocked' }
    await renderPage()
    click(q('[data-tasks-preset="working"]'))
    expect(presetOn()).toEqual(['working'])
    await renderPage(false)
    await renderPage(true)
    expect(presetOn()).toEqual(['working'])
    click(q('[data-space-switch]'))
    click(q('[data-space-row="s2"]'))
    await settle()
    expect(storedField('space')).toEqual({ kind: 'space', connectionId: 'c1', spaceKey: 's2' })
    // s2 의 K-9 는 작업 중이 아니라 필터 빈 상태다 — 칩 대신 저장된 필터로 본다.
    expect(storedFilters()).toEqual({ ...NONE, working: true })
  })

  it('ⓒ (r1 C) 기본 blocked · 리스트에서 「전체」 로 비움 → 닫았다 열기 → 필터 빈 채 유지(다시 적용 안 함)', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'list', defaultPreset: 'blocked' }
    await renderPage()
    expect(presetOn()).toEqual(['blocked'])
    click(q('[data-tasks-preset="all"]'))
    expect(storedFilters()).toEqual(NONE)
    await renderPage(false)
    await renderPage(true)
    expect(storedFilters()).toEqual(NONE)
    expect(presetOn()).toEqual(['all'])
  })

  it('ⓒ (r1 D) 필터 빈 리스트에서 리스트 탭 · 숫자키 3 다시 → 필터 그대로', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'list', defaultPreset: 'week', sort: 'rank' }
    await renderPage()
    click(q('[data-tasks-preset="all"]'))
    expect(storedFilters()).toEqual(NONE)
    // 시작 적용(week)이 정렬을 마감 순으로 바꿨고, 「전체」 는 정렬을 건드리지 않는다.
    expect(storedField('sort')).toBe('due')
    view('list')
    await settle()
    expect(storedFilters()).toEqual(NONE)
    key('3')
    await settle()
    expect(storedFilters()).toEqual(NONE)
    expect(storedField('sort')).toBe('due')
  })

  it('ⓒ (r2 I) 기본 blocked · 리스트에서 「전체」 로 비움 → 스페이스 바꾸기 → 필터 빈 채 유지', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'list', defaultPreset: 'blocked' }
    await renderPage()
    expect(presetOn()).toEqual(['blocked'])
    click(q('[data-tasks-preset="all"]'))
    expect(storedFilters()).toEqual(NONE)
    click(q('[data-space-switch]'))
    click(q('[data-space-row="s2"]'))
    await settle()
    expect(storedField('space')).toEqual({ kind: 'space', connectionId: 'c1', spaceKey: 's2' })
    expect(storedFilters()).toEqual(NONE)
  })

  it('(r2 K) 리스트 진입이 프리셋을 적용하면 진행 중 「더 불러오기」 를 버린다 — 늦게 온 쪽을 붙이지 않는다(C9)', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'board', defaultPreset: 'week' }
    nextCursor = 'next'
    await renderPage()
    click(q('[data-tasks-more-button]'))
    expect(q('[data-tasks-more-button]')?.textContent).toBe('불러오는 중…')
    view('list')
    await settle()
    expect(storedFilters()).toEqual({ ...NONE, dueWeek: true })
    expect(q('[data-tasks-more-button]')?.textContent).toBe('더 불러오기')
    act(() => heldMore?.())
    await settle()
    expect(q('[data-issue-row="K-7"]')).toBeNull()
  })

  it('대조 — 기본 all 은 리스트 진입에도 무변경', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'board', sort: 'key' }
    await renderPage()
    view('list')
    await settle()
    expect(storedFilters()).toEqual(NONE)
    expect(storedField('sort')).toBe('key')
  })
})

describe('C2 기본 표시·지정 경로', () => {
  const chipsWithDefault = (): string[] => [...host.querySelectorAll('[data-tasks-preset]')].filter((element) => element.textContent?.includes('기본') ?? false).map((element) => element.getAttribute('data-tasks-preset') ?? '')

  it('ⓐ 기본 칩에만 보이는 글자 「기본」', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'list', defaultPreset: 'blocked', filters: { ...NONE, working: true } }
    await renderPage()
    expect(chipsWithDefault()).toEqual(['blocked'])
    expect(q('[data-tasks-preset="blocked"] [data-preset-default]')?.textContent).toBe('기본')
  })

  it('ⓑ working 켜고 「기본으로」 → 저장 defaultPreset working · 「기본」 이 working 칩으로', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'list' }
    await renderPage()
    expect(q('[data-preset-set-default]'), '켜진 프리셋(전체)이 이미 기본').toBeNull()
    click(q('[data-tasks-preset="working"]'))
    const control = q('[data-preset-set-default]')
    expect(control?.textContent).toBe('기본으로')
    expect(control?.getAttribute('title')).toBe('‘작업 중’ 을(를) 리스트 기본 프리셋으로')
    click(control)
    expect(storedField('defaultPreset')).toBe('working')
    expect(chipsWithDefault()).toEqual(['working'])
    expect(q('[data-preset-set-default]'), '이제 기본').toBeNull()
  })

  it('ⓑ 켜진 프리셋이 없으면(종류 필터) 컨트롤 없음', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'list', filters: { ...NONE, kinds: ['bug'] } }
    await renderPage()
    expect(presetOn()).toEqual([])
    expect(q('[data-preset-set-default]')).toBeNull()
  })

  it('ⓒ 우클릭 경로 — blocked 칩 우클릭 → 저장 defaultPreset blocked', async () => {
    stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'list' }
    await renderPage()
    rightClick(q('[data-tasks-preset="blocked"]'))
    expect(storedField('defaultPreset')).toBe('blocked')
    expect(chipsWithDefault()).toEqual(['blocked'])
  })
})

describe('C3 숨긴 완료 안내·토글', () => {
  const shelf = (): string | null => q('[data-tasks-shelf]')?.textContent ?? null

  it('ⓐⓑ 15일 전 완료 2건 + 진행 1건 → 「2건 숨김 · 보이기」 · 카드 1 → 보이기 → 카드 3 · 숨기기 쪽 → 다시 → 1', async () => {
    items = [item({ id: 'i1', key: 'K-1', rank: '1' }), done({ id: 'i2', key: 'K-2', rank: '2', doneAt: ago(15) }), done({ id: 'i3', key: 'K-3', rank: '3', doneAt: ago(15) })]
    await renderPage()
    expect(shelf()).toBe('2건 숨김 · 보이기')
    expect(cards()).toEqual(['K-1'])
    click(q('[data-tasks-shelf]'))
    expect(cards()).toEqual(['K-1', 'K-2', 'K-3'])
    expect(shelf()).toBe('오래된 완료 2건 보임 · 숨기기')
    click(q('[data-tasks-shelf]'))
    expect(cards()).toEqual(['K-1'])
    expect(shelf()).toBe('2건 숨김 · 보이기')
  })

  it('ⓐ 필터를 통과한 숨긴 완료만 센다 — Bug 필터 → 1건', async () => {
    items = [item({ id: 'i1', key: 'K-1', rank: '1' }), done({ id: 'i2', key: 'K-2', rank: '2', doneAt: ago(15), kind: BUG }), done({ id: 'i3', key: 'K-3', rank: '3', doneAt: ago(15) })]
    await renderPage()
    click(q('[data-filter="kind"]'))
    click([...host.querySelectorAll('[data-tasks-menu="kind"] [role="menuitemcheckbox"]')].find((element) => element.textContent?.includes('Bug')) ?? null)
    await settle()
    expect(shelf()).toBe('1건 숨김 · 보이기')
  })

  it('ⓐ 백로그 배치 숨긴 완료는 보드 N 에 안 센다 · 백로그 보기에선 센다', async () => {
    items = [item({ id: 'i1', key: 'K-1', rank: '1' }), done({ id: 'i2', key: 'K-2', rank: '2', doneAt: ago(15) }), done({ id: 'i5', key: 'K-5', rank: '5', doneAt: ago(30), placement: 'backlog' })]
    await renderPage()
    expect(shelf()).toBe('1건 숨김 · 보이기')
    view('backlog')
    expect(shelf()).toBe('2건 숨김 · 보이기')
  })

  it('ⓐ 검색 중 · 리스트 · 작업 중 보기 · N=0 → 안내 없음', async () => {
    items = [item({ id: 'i1', key: 'K-1', rank: '1' }), done({ id: 'i2', key: 'K-2', rank: '2', doneAt: ago(15) })]
    await renderPage()
    expect(shelf()).toBe('1건 숨김 · 보이기')
    typeSearch('제목')
    await settle()
    expect(shelf()).toBeNull()
    typeSearch('')
    await settle()
    view('list')
    expect(shelf()).toBeNull()
    view('working')
    expect(shelf()).toBeNull()
    act(() => root.unmount())
    root = createRoot(host)
    items = [item({ id: 'i1', key: 'K-1', rank: '1' }), done({ id: 'i3', key: 'K-3', rank: '3', doneAt: ago(3) })]
    stored = undefined
    await renderPage()
    expect(shelf()).toBeNull()
  })

  it('ⓓ 숨긴 완료만 있는 스페이스 → 빈 상태 아님 + 안내 → 보이기로 꺼낸다', async () => {
    items = [done({ id: 'i2', key: 'K-2', rank: '2', doneAt: ago(20) })]
    await renderPage()
    expect(q('[data-tasks-empty]')).toBeNull()
    expect(q('[data-tasks-board]')).not.toBeNull()
    expect(cards()).toEqual([])
    expect(shelf()).toBe('1건 숨김 · 보이기')
    click(q('[data-tasks-shelf]'))
    expect(cards()).toEqual(['K-2'])
    expect(q('[data-tasks-empty]')).toBeNull()
  })

  it('ⓓ 「보이기」 상태면 숨김뿐인 0 이 없다 — 필터를 통과한 오래된 완료가 그대로 보인다', async () => {
    items = [item({ id: 'i1', key: 'K-1', rank: '1', kind: BUG }), done({ id: 'i2', key: 'K-2', rank: '2', doneAt: ago(20) })]
    await renderPage()
    click(q('[data-tasks-shelf]'))
    expect(cards()).toEqual(['K-1', 'K-2'])
    // 종류 Task 만 → 보이는 것은 오래된 완료 K-2 뿐. 「보이기」 상태라 숨김이 없다 — 카드가 그대로 보인다.
    click(q('[data-filter="kind"]'))
    click([...host.querySelectorAll('[data-tasks-menu="kind"] [role="menuitemcheckbox"]')].find((element) => element.textContent?.includes('Task')) ?? null)
    await settle()
    expect(cards()).toEqual(['K-2'])
    expect(q('[data-tasks-empty]')).toBeNull()
  })

  it('ⓓ (r1 B) 「보이기」 상태에서 필터가 전부 거름 · 남은 행은 오래된 완료뿐 → 필터 빈 상태', async () => {
    items = [done({ id: 'i2', key: 'K-2', rank: '2', doneAt: ago(20) })]
    await renderPage()
    click(q('[data-tasks-shelf]'))
    expect(cards()).toEqual(['K-2'])
    click(q('[data-filter="blocked"]'))
    await settle()
    expect(q('[data-tasks-empty="filter"]')).not.toBeNull()
    expect(q('[data-tasks-empty="filter"] .tasks-empty-title')?.textContent).toBe('필터에 맞는 작업이 없습니다')
  })

  it('ⓐ (r1 G) 배치 능력 hidden 이면 백로그 배치 숨긴 완료도 보드 N 에 센다', async () => {
    settings = { ...settings, connections: settings.connections.map((connection) => ({ ...connection, capabilities: { ...CAPS, placement: { state: 'hidden' } } })) }
    items = [item({ id: 'i1', key: 'K-1', rank: '1' }), done({ id: 'i2', key: 'K-2', rank: '2', doneAt: ago(15) }), done({ id: 'i5', key: 'K-5', rank: '5', doneAt: ago(30), placement: 'backlog' })]
    await renderPage()
    expect(q('[data-tasks-board]')).not.toBeNull()
    expect(shelf()).toBe('2건 숨김 · 보이기')
    click(q('[data-tasks-shelf]'))
    expect(cards()).toEqual(['K-1', 'K-2', 'K-5'])
  })

  it('ⓒ 토글은 영속 prefs 에 새 칸을 넣지 않는다', async () => {
    items = [item({ id: 'i1', key: 'K-1', rank: '1' }), done({ id: 'i2', key: 'K-2', rank: '2', doneAt: ago(15) })]
    await renderPage()
    click(q('[data-tasks-shelf]'))
    click(q('[data-filter="blocked"]'))
    expect(Object.keys(storedFilters()).length).toBeGreaterThan(0)
    expect(Object.keys(typeof stored === 'object' && stored !== null ? stored : {}).sort()).toEqual(['defaultPreset', 'density', 'detail', 'detailFull', 'filters', 'group', 'sort', 'space', 'swimlane', 'view'])
  })
})

describe('C4 빈 스페이스 안내', () => {
  const local = (): void => {
    settings = { ...settings, sources: [source({ id: 'src-a', name: 'corral', credential: 'none' })] }
  }

  it('ⓐ 로컬 빈 스페이스 → 만들기 문구 + 「작업 만들기」 → 만들기 모달', async () => {
    local()
    items = []
    await renderPage()
    expect(q('[data-tasks-empty="space"] .tasks-empty-body')?.textContent).toBe('첫 작업을 만들어 보세요.')
    const button = q('[data-tasks-empty-create-item]')
    expect(button?.textContent).toBe('작업 만들기')
    expect(button?.getAttribute('aria-disabled')).toBeNull()
    click(button)
    await settle()
    expect(q('[data-quick-create]')).not.toBeNull()
  })

  it('ⓐ 쓰기 막힌 로컬 → 버튼 흐림 · 이유 · 눌러도 모달 없음', async () => {
    local()
    settings = { ...settings, connections: settings.connections.map((connection) => ({ ...connection, status: 'keychain' })) }
    items = []
    await renderPage()
    const button = q('[data-tasks-empty-create-item]')
    expect(button?.getAttribute('aria-disabled')).toBe('true')
    expect(button?.getAttribute('title')).toBe('자격을 풀지 못해 바꿀 수 없습니다.')
    click(button)
    await settle()
    expect(q('[data-quick-create]')).toBeNull()
  })

  it('ⓑ 토큰 출처(Jira) 빈 스페이스 → 출처 이름 문구 · 만들기 버튼 없음', async () => {
    settings = { ...settings, sources: [source({ id: 'src-a', name: 'Jira', credential: 'token' })] }
    items = []
    await renderPage()
    expect(q('[data-tasks-empty="space"] .tasks-empty-body')?.textContent).toBe('Jira에서 만든 작업이 여기에 나타납니다.')
    expect(q('[data-tasks-empty-create-item]')).toBeNull()
    expect(q('[data-tasks-empty] button')).toBeNull()
  })

  it('ⓓ (r1 A) 갈래는 자격만 본다 — 이름 Jira + 자격 none → 로컬 문구·버튼', async () => {
    settings = { ...settings, sources: [source({ id: 'src-a', name: 'Jira', credential: 'none' })] }
    items = []
    await renderPage()
    expect(q('[data-tasks-empty="space"] .tasks-empty-body')?.textContent).toBe('첫 작업을 만들어 보세요.')
    expect(q('[data-tasks-empty-create-item]')?.textContent).toBe('작업 만들기')
  })

  it('ⓓ (r1 A) 이름 corral + 자격 token → 출처 이름 문구 · 버튼 0', async () => {
    settings = { ...settings, sources: [source({ id: 'src-a', name: 'corral', credential: 'token' })] }
    items = []
    await renderPage()
    expect(q('[data-tasks-empty="space"] .tasks-empty-body')?.textContent).toBe('corral에서 만든 작업이 여기에 나타납니다.')
    expect(q('[data-tasks-empty] button')).toBeNull()
  })

  it('ⓒ 「전체」 0건 → 출처 이름 없는 일반 문구 · 버튼 없음', async () => {
    local()
    items = []
    stored = { space: { kind: 'all' } }
    await renderPage()
    expect(q('[data-tasks-empty="space"] .tasks-empty-body')?.textContent).toBe('연결한 출처에서 만든 작업이 여기에 나타납니다.')
    expect(q('[data-tasks-empty] button')).toBeNull()
  })
})
