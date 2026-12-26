// @vitest-environment happy-dom
// CORR-59 작업 화면 — 스페이스를 프로필별로 거른다. C2(소비자마다 보이는 집합) · C3(명시 이동은 연다) · C4(선택 다시 보기 — 상태 표·사용자 동작 부류) · C7(보이는 스페이스 0).
// 연결 둘·스페이스 다섯: 미지정 A · 「회사」 지정 B · 「개인」 지정 C · 숨김 + 「회사」 지정 D · 다른 연결의 미지정 E. 지정은 실제 판정(`isSpaceShown`)으로 만든 `spaceShown` 을 준다 —
// App 은 `useUserProfileSpaces().shown` 을 준다(같은 판정). 사용자 전환은 `userProfileSwitch`(CORR-57 `switchSeq`) 를 올려 흉내 낸다.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Toaster } from 'sonner'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { RepoRow, WorktreeRow } from '../../../shared/types.js'
import type { LocalWorkChange } from '../../../shared/local-work.js'
import type { WorkCapabilities, WorkItem, WorkRequest, WorkResponse, WorkSettingsState, WorkStatus } from '../../../shared/work.js'
import { isSpaceShown, type SpaceProfiles, type UserProfileSpaces } from '../../../shared/user-profile-spaces.js'
import { NOTICE_WINDOW_MS } from '../hooks/useWorkLive.js'
import { TasksPageInPanel } from './TasksPage.harness.js'
import type { TasksFocus } from './TasksPage.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const CAPS: WorkCapabilities = { resolution: { state: 'on' }, querySearch: { state: 'on' }, spaceCreate: { state: 'hidden' }, itemArchive: { state: 'hidden' }, itemDelete: { state: 'hidden' }, spaceUpdate: { state: 'hidden' }, spaceArchive: { state: 'hidden' }, spaceDelete: { state: 'hidden' }, commentEdit: { state: 'hidden' }, kindChange: { state: 'hidden' }, bodySearch: { state: 'hidden' }, subtreeFilter: { state: 'hidden' },
  transition: { mode: 'any' }, placement: { state: 'on' }, relations: { state: 'on' }, parentChange: { state: 'on' },
  order: { state: 'on' }, cursorPaging: { state: 'disabled', reason: '커서 없음' },
  conflictCheck: { state: 'disabled', reason: 'x' }, comments: { state: 'disabled', reason: 'x' }, history: { state: 'disabled', reason: 'x' }, workLinkStore: { state: 'disabled', reason: 'x' },
}
const STATUSES: WorkStatus[] = [
  { key: 'todo', label: '할 일', category: 'todo', order: 0, color: null },
  { key: 'done', label: '완료', category: 'done', order: 1, color: null },
]
const item = (over: Partial<WorkItem> & { id: string; key: string; spaceKey: string }): WorkItem => ({ bodyLock: null, doneAt: null,
  title: `제목 ${over.key}`, body: null, kind: { key: 'task', label: 'Task', childKinds: [] }, statusKey: 'todo', category: 'todo', priority: 'medium', dueAt: null,
  parentId: null, placement: 'board', rank: '1', resolution: null, openBlockerCount: 0, openBlockers: [], updatedAt: '', version: null, relations: null, workLinks: [], ...over,
})

/** 연결별 작업 — 스페이스마다 하나. 키는 연결을 넘어 겹치지 않는다(키 검색은 모든 연결에 묻는다). */
const ITEMS: Record<string, WorkItem[]> = {
  c1: [
    item({ id: 'a1', key: 'K-1', spaceKey: 'A' }),
    item({ id: 'b1', key: 'K-2', spaceKey: 'B', relations: [] }),
    item({ id: 'c1i', key: 'K-3', spaceKey: 'C' }),
    item({ id: 'd1', key: 'K-4', spaceKey: 'D' }),
  ],
  c2: [item({ id: 'e1', key: 'K-5', spaceKey: 'E' })],
}
const PROFILES: SpaceProfiles = { profiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }], activeId: 'home' }
const ASSIGNED: UserProfileSpaces = { c1: { B: 'work', C: 'home', D: 'work' } }
const space = (key: string, hidden = false): NonNullable<WorkSettingsState['connections'][number]['spaces']>[number] => ({ key, name: `스페이스 ${key}`, color: null, openCount: 1, hidden, capabilities: {} })

let host: HTMLDivElement
let root: Root
let settings: WorkSettingsState
let requests: WorkRequest[]
let prefs: unknown
let pushSettings: ((value: WorkSettingsState) => void) | null
let changeListeners: Set<(change: LocalWorkChange) => void>
let hold: ((request: WorkRequest) => Promise<WorkResponse> | null) | null

function answer(request: WorkRequest): WorkResponse {
  const { requestId, connectionId, call } = request
  const ok = (result: Extract<WorkResponse, { ok: true }>['result']): WorkResponse => ({ requestId, connectionId, ok: true, result })
  const fail = (message: string): WorkResponse => ({ requestId, connectionId, ok: false, error: { kind: 'rejected', message, status: null } })
  const items = ITEMS[connectionId] ?? []
  switch (call.op) {
    case 'listStatuses': return ok({ op: 'listStatuses', statuses: STATUSES, kinds: [{ key: 'task', label: 'Task', childKinds: [] }] })
    case 'listItems': return ok({ op: 'listItems', items: items.filter((entry) => entry.spaceKey === call.spaceKey), nextCursor: null, truncated: false })
    case 'findByKey': return ok({ op: 'findByKey', item: items.find((entry) => entry.key.toUpperCase() === call.key.toUpperCase()) ?? null })
    case 'getItem': {
      const found = items.find((entry) => entry.id === call.itemId)
      return found === undefined ? fail('없음') : ok({ op: 'getItem', item: found })
    }
    case 'searchItems': return ok({ op: 'searchItems', items: items.filter((entry) => call.spaceKeys.includes(entry.spaceKey)), mode: 'query', note: null, truncated: false })
    default: return { requestId, connectionId, ok: false, error: { kind: 'unsupported', message: 'x', status: null } }
  }
}

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  settings = {
    sources: [
      { accountFields: [], tokenHint: null, queryPattern: '=', id: 'local', name: '로컬', mono: 'LO', addLabel: '', formTitle: '', tokenLabel: '', tokenPrefix: null, keyPattern: 'K-\\d+' },
      { accountFields: [], tokenHint: null, queryPattern: null, id: 'src-b', name: '출처 B', mono: 'SB', addLabel: '', formTitle: '', tokenLabel: '', tokenPrefix: null, keyPattern: 'K-\\d+' },
    ],
    connections: [
      { account: {}, id: 'c1', sourceId: 'local', name: '로컬', mono: 'LO', tokenTail: 'aaaa', addedAt: 0, generation: 1, status: 'ok', pending: null, error: null, checkedAt: 0,
        spaces: [space('A'), space('B'), space('C'), space('D', true)], hiddenSpaceKeys: ['D'], capabilities: CAPS },
      { account: {}, id: 'c2', sourceId: 'src-b', name: '출처 B', mono: 'SB', tokenTail: 'bbbb', addedAt: 0, generation: 1, status: 'ok', pending: null, error: null, checkedAt: 0,
        spaces: [space('E')], hiddenSpaceKeys: [], capabilities: CAPS },
    ],
    repoDefaults: [],
  }
  requests = []
  prefs = undefined
  pushSettings = null
  changeListeners = new Set()
  hold = null
  Reflect.set(window, 'corral', {
    getUiPrefs: async () => ({ tasksPage: prefs }),
    setUiPrefs: (patch: { tasksPage?: unknown }) => { if ('tasksPage' in patch) prefs = patch.tasksPage },
    getWorkSettings: async () => settings,
    onWorkSettings: (listener: (value: WorkSettingsState) => void) => { pushSettings = listener; return () => { pushSettings = null } },
    onWorkChange: (listener: (change: LocalWorkChange) => void) => { changeListeners.add(listener); return () => { changeListeners.delete(listener) } },
    workRequest: (request: WorkRequest) => {
      requests.push(request)
      return hold?.(request) ?? Promise.resolve(answer(request))
    },
  })
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  for (const toastNode of document.querySelectorAll('[data-sonner-toaster]')) toastNode.remove()
})

const wait = async (ms: number): Promise<void> => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) }) }
const settle = async (): Promise<void> => { for (let index = 0; index < 8; index += 1) await wait(0) }

/** 화면 한 장 — `active` null = 프로필 저장을 아직 못 읽음(모두 보임). */
type Scene = { active: string | null; profiles?: SpaceProfiles['profiles']; seq: number; spaces?: UserProfileSpaces; open?: boolean; repos?: RepoRow[]; activeRepoRoot?: string | null; focus?: TasksFocus | null; panelShown?: boolean }
let scene: Scene
function shownOf(current: Scene): (target: { connectionId: string; spaceKey: string }) => boolean {
  const store = current.active === null ? null : { profiles: current.profiles ?? PROFILES.profiles, activeId: current.active }
  const spaces = current.spaces ?? ASSIGNED
  return (target) => isSpaceShown({ store, spaces, space: target })
}
function draw(next: Scene): void {
  scene = next
  act(() => root.render(createElement('div', null,
    createElement(TasksPageInPanel, {
      open: next.open ?? true, repos: next.repos ?? [], activeRepoRoot: next.activeRepoRoot ?? null, shortcut: '⌘I', yieldKeys: false, onClose: () => {}, onOpenSettings: () => {}, onOpenWorktree: () => {},
      focus: next.focus ?? null, panelShown: next.panelShown ?? true, spaceShown: shownOf(next), userProfileSwitch: next.seq,
    }),
    createElement(Toaster),
  )))
}
async function render(next: Scene): Promise<void> {
  draw(next)
  await settle()
}
/** 사용자 전환 — 활성 프로필을 바꾸고 순번을 올린다. */
async function switchTo(active: string): Promise<void> {
  await render({ ...scene, active, seq: scene.seq + 1 })
}

const q = (selector: string): Element | null => host.querySelector(selector)
const qa = (selector: string): Element[] => [...host.querySelectorAll(selector)]
function click(target: Element | null): void {
  if (target === null) throw new Error('클릭 대상 없음')
  act(() => { target.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}
const pageSpace = (): string | null => q('[data-tasks-page]')?.getAttribute('data-tasks-space') ?? null
const detailKey = (): string | null => document.querySelector('[data-issue-detail]')?.getAttribute('data-issue-detail') ?? null
const menuRows = (): string[] => {
  click(q('[data-space-switch]'))
  const rows = qa('[data-tasks-menu="space"] [data-space-row]').map((row) => row.getAttribute('data-space-row') ?? '').filter((key) => key !== 'all')
  click(q('[data-space-switch]'))
  return rows
}
async function chooseSpace(key: string): Promise<void> {
  click(q('[data-space-switch]'))
  click(q(`[data-tasks-menu="space"] [data-space-row="${key}"]`))
  await settle()
}
const listed = (): string[] => requests.flatMap(({ connectionId, call }) => (call.op === 'listItems' ? [`${connectionId}::${call.spaceKey}`] : []))
async function openCard(key: string): Promise<void> {
  click(q(`[data-issue-card="${key}"]`))
  await settle()
}
function typeSearch(value: string): void {
  const input = q('[data-tasks-search]')
  if (!(input instanceof HTMLInputElement)) throw new Error('검색 칸 없음')
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const GIT = { branch: 'x', upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, dirty: false, error: null }
function worktree({ key, connectionId }: { key: string; connectionId: string }): WorktreeRow {
  return { path: `/repo/w-${key}`, branch: `${key}-작업`, head: null, repoName: 'repo', isLinked: true, openWorkspaceId: `ws-${key}`, workspace: null, gitStatus: GIT, displayName: null, comment: null, parentPath: null,
    workLink: { mode: 'auto', sourceId: connectionId === 'c1' ? 'local' : 'src-b', connectionId, key, itemId: null, connected: true } }
}
function repo(worktrees: WorktreeRow[]): RepoRow {
  return { root: '/repo', name: 'repo', error: null, worktrees }
}

describe('C2 작업 화면 거르기 — 소비자마다 보이는 집합 = 「보이는 스페이스」', () => {
  const expected = { home: ['A', 'C', 'E'], work: ['A', 'B', 'E'] } as const
  for (const active of ['home', 'work'] as const) {
    it(`C2① 스페이스 메뉴 행 — ${active === 'home' ? '개인' : '회사'}`, async () => {
      await render({ active, seq: 0 })
      expect(menuRows()).toEqual(expected[active])
    })
    it(`C2② 「전체」 가 불러오는 대상(보낸 listItems) — ${active === 'home' ? '개인' : '회사'}`, async () => {
      await render({ active, seq: 0 })
      requests = []
      await chooseSpace('all')
      expect(pageSpace()).toBe('all')
      expect([...new Set(listed())].sort()).toEqual(expected[active].map((key) => `${key === 'E' ? 'c2' : 'c1'}::${key}`).sort())
    })
    it(`C2③ 질의 검색 범위(보낸 searchItems) — ${active === 'home' ? '개인' : '회사'}`, async () => {
      await render({ active, seq: 0 })
      await chooseSpace('all')
      requests = []
      typeSearch('status = todo')
      await wait(400)
      await settle()
      const scopes = requests.flatMap(({ connectionId, call }) => (call.op === 'searchItems' ? [`${connectionId}:${call.spaceKeys.join(',')}`] : []))
      expect(scopes).toEqual([`c1:${expected[active].filter((key) => key !== 'E').join(',')}`])
    })
    it(`C2④ 만들기 창 대상 목록·기본 대상 — ${active === 'home' ? '개인' : '회사'}`, async () => {
      await render({ active, seq: 0 })
      await chooseSpace('all')
      click(q('[data-tasks-create]'))
      await settle()
      expect(q('[data-quick-create-target] .qc-space')?.textContent).toBe('스페이스 A')
      click(q('[data-quick-create-target]'))
      expect(qa('[data-quick-create-target-row]').map((row) => row.getAttribute('data-quick-create-target-row'))).toEqual(expected[active])
    })
    it(`C2④ 기본 대상이 프로필마다 갈린다 — 미지정 A 를 「회사」 로 지정하면 「개인」 의 기본 대상은 보이는 첫 스페이스 C — ${active === 'home' ? '개인' : '회사'}`, async () => {
      // 거르기를 지우면 두 프로필 모두 A 가 기본 대상이 되어 「개인」 장면이 실패한다(r1 R1-grok-5).
      await render({ active, seq: 0, spaces: { c1: { ...ASSIGNED['c1'], A: 'work' } } })
      await chooseSpace('all')
      click(q('[data-tasks-create]'))
      await settle()
      expect(q('[data-quick-create-target] .qc-space')?.textContent).toBe(active === 'home' ? '스페이스 C' : '스페이스 A')
    })
    it(`C2⑤ 「작업 중」 보기 — ${active === 'home' ? '개인' : '회사'}`, async () => {
      const repos = [repo([worktree({ key: 'K-1', connectionId: 'c1' }), worktree({ key: 'K-2', connectionId: 'c1' }), worktree({ key: 'K-3', connectionId: 'c1' }), worktree({ key: 'K-5', connectionId: 'c2' })])]
      await render({ active, seq: 0, repos })
      await chooseSpace('all')
      click(q('[data-tasks-view-tab="working"]'))
      await settle()
      const byKey = { A: 'K-1', B: 'K-2', C: 'K-3', E: 'K-5' } as const
      expect(qa('[data-working-item]').map((row) => row.getAttribute('data-working-item')).sort()).toEqual(expected[active].map((key) => byKey[key]).sort())
    })
    it(`C2⑥ 첫 선택 — 레포 기본 스페이스가 가린 B 면 고르지 않는다 — ${active === 'home' ? '개인' : '회사'}`, async () => {
      settings.repoDefaults = [{ repoRoot: '/repo', connectionId: 'c1', spaceKey: 'B' }]
      await render({ active, seq: 0, activeRepoRoot: '/repo' })
      expect(pageSpace()).toBe(active === 'home' ? 'c1::A' : 'c1::B')
    })
    it(`C2⑦ 바깥 변경 토스트 — 보이는 스페이스의 바깥 쓰기만 — ${active === 'home' ? '개인' : '회사'}`, async () => {
      await render({ active, seq: 0 })
      await chooseSpace('all')
      const emit = (spaceKey: string, key: string): void => {
        const change: LocalWorkChange = { op: 'updateItem', origin: 'outside', spaceKey, item: { id: `${key}-id`, key }, related: [], statusKey: null, fields: ['title'], changed: true }
        act(() => { for (const listener of changeListeners) listener(change) })
      }
      emit('B', 'K-2')
      await wait(NOTICE_WINDOW_MS + 100)
      await settle()
      const toasts = (): string[] => [...document.querySelectorAll('[data-toast="outside"]')].map((entry) => entry.textContent ?? '')
      if (active === 'home') expect(toasts()).toEqual([])
      else expect(toasts()).toEqual(['바깥 변경 — K-2 제목 바뀜'])
      emit('C', 'K-3')
      await wait(NOTICE_WINDOW_MS + 100)
      await settle()
      expect(toasts().some((text) => text.includes('K-3'))).toBe(active === 'home')
    })
  }
  it('C2① 한 연결의 스페이스가 모두 다른 프로필 지정이면 그 프로필 메뉴에서 연결 머리째 빠진다 — 받는 중·숨김만으로 0 인 연결은 머리가 남는다(r3 R3-claude-3)', async () => {
    const heads = (): string[] => {
      click(q('[data-space-switch]'))
      const found = qa('[data-tasks-menu="space"] [data-space-connection]').map((group) => group.getAttribute('data-space-connection') ?? '')
      click(q('[data-space-switch]'))
      return found
    }
    const spaces: UserProfileSpaces = { ...ASSIGNED, c2: { E: 'work' } }
    await render({ active: 'home', seq: 0, spaces })
    expect(heads()).toEqual(['c1'])
    await switchTo('work')
    expect(heads()).toEqual(['c1', 'c2'])
    // 숨김만으로 0 — 머리와 안내 줄이 남는다(기존).
    settings.connections = settings.connections.map((connection) => (connection.id === 'c2' ? { ...connection, spaces: [space('E', true)], hiddenSpaceKeys: ['E'] } : connection))
    act(() => pushSettings?.({ ...settings }))
    await render({ ...scene, active: 'home', spaces: ASSIGNED })
    expect(heads()).toEqual(['c1', 'c2'])
  })
  it('미지정 A·E 는 두 프로필 모두, 숨긴 D 는 두 프로필 모두에서 안 보인다', async () => {
    for (const active of ['home', 'work'] as const) {
      await render({ active, seq: 0 })
      const rows = menuRows()
      expect(rows).toEqual(expect.arrayContaining(['A', 'E']))
      expect(rows).not.toContain('D')
    }
  })
})

describe('C3 명시 이동은 연다 — 가린 스페이스 항목도, 활성 프로필은 그대로', () => {
  it('C3① 키 검색 적중 → 상세가 열리고 머리에 스페이스 이름', async () => {
    await render({ active: 'home', seq: 0 })
    typeSearch('K-2')
    await settle()
    click(q('[data-search-hits] [data-issue-row="K-2"]'))
    await settle()
    expect(detailKey()).toBe('K-2')
    expect(document.querySelector('[data-issue-space="B"]')?.textContent).toContain('스페이스 B')
    expect(scene.seq).toBe(0)
  })
  it('C3② 사이드바 작업 줄(focus) → 상세가 열린다', async () => {
    await render({ active: 'home', seq: 0 })
    await render({ ...scene, focus: { seq: 1, connectionId: 'c1', itemId: 'b1', key: 'K-2' } })
    expect(detailKey()).toBe('K-2')
    expect(document.querySelector('[data-issue-space="B"]')?.textContent).toContain('스페이스 B')
    // 프로필 거르기는 상세를 닫지 않는다 — 전환이 없었다.
    await render({ ...scene, focus: { seq: 1, connectionId: 'c1', itemId: 'b1', key: 'K-2' } })
    expect(detailKey()).toBe('K-2')
  })
  it('C3③ 상세 안 관계 링크 → 가린 스페이스 항목으로 간다', async () => {
    ITEMS['c1'] = (ITEMS['c1'] ?? []).map((entry) => (entry.id === 'a1' ? { ...entry, relations: [{ id: 'r1', kind: 'relates_to', other: { id: 'b1', key: 'K-2', title: '제목 K-2', statusLabel: '할 일', category: 'todo', spaceKey: 'B' } }] } : entry))
    try {
      await render({ active: 'home', seq: 0 })
      await openCard('K-1')
      expect(detailKey()).toBe('K-1')
      click(document.querySelector('[data-link-row="K-2"] .issue-link-open'))
      await settle()
      expect(detailKey()).toBe('K-2')
    } finally {
      ITEMS['c1'] = (ITEMS['c1'] ?? []).map((entry) => (entry.id === 'a1' ? { ...entry, relations: null } : entry))
    }
  })
  it('C3④ 시작 때 상세 복원 → 가린 스페이스 항목도 연다', async () => {
    prefs = { detail: { connectionId: 'c1', itemId: 'b1' } }
    await render({ active: 'home', seq: 0 })
    expect(detailKey()).toBe('K-2')
  })
})

describe('C4 선택 다시 보기 (상태 표 · 사용자 동작 부류)', () => {
  it('C4① 「회사」 에서 B 선택 → 사용자 전환으로 「개인」 → 선택이 다시 골라지고 상세가 닫힌다', async () => {
    await render({ active: 'work', seq: 0 })
    await chooseSpace('B')
    await openCard('K-2')
    expect(detailKey()).toBe('K-2')
    await switchTo('home')
    expect(pageSpace()).toBe('c1::A')
    expect(detailKey()).toBeNull()
  })
  it('C4② 「전체」 에서 B 항목 상세가 열린 채 사용자 전환 → 닫힌다 · A 항목 상세면 그대로', async () => {
    await render({ active: 'work', seq: 0 })
    await chooseSpace('all')
    await openCard('K-2')
    await switchTo('home')
    expect(pageSpace()).toBe('all')
    expect(detailKey()).toBeNull()
    await switchTo('work')
    await openCard('K-1')
    await switchTo('home')
    expect(detailKey()).toBe('K-1')
  })
  it('C4③ 저장 읽기 전 틈 — 읽기 전에 B 를 고름(모두 보임) → 읽은 뒤 「개인」 이면 선택이 다시 골라진다', async () => {
    await render({ active: null, seq: 0 })
    expect(menuRows()).toEqual(['A', 'B', 'C', 'E'])
    await chooseSpace('B')
    expect(pageSpace()).toBe('c1::B')
    // 저장 읽기(hydrate) — 사용자 전환이 아니다(순번 그대로).
    await render({ ...scene, active: 'home' })
    expect(pageSpace()).toBe('c1::A')
  })
  it('C4③ 저장 읽기 전 B 를 고르고 B 항목 상세를 연 채 읽음 → 선택이 다시 골라지고 상세도 닫힌다(기존 S3 — 기준 보강 2)', async () => {
    await render({ active: null, seq: 0 })
    await chooseSpace('B')
    await openCard('K-2')
    expect(detailKey()).toBe('K-2')
    await render({ ...scene, active: 'home' })
    expect(pageSpace()).toBe('c1::A')
    expect(detailKey()).toBeNull()
  })
  it('C4③ 저장 읽기 전 「전체」 에서 B 항목 상세 → 읽은 뒤에도 상세는 닫지 않는다(사용자 전환 아님)', async () => {
    await render({ active: null, seq: 0 })
    await chooseSpace('all')
    await openCard('K-2')
    await render({ ...scene, active: 'home' })
    expect(pageSpace()).toBe('all')
    expect(detailKey()).toBe('K-2')
  })
  it('C4④ 설정에서 지금 선택 B 를 다른 프로필로 지정 → 선택 다시 고름 · 「전체」 의 열린 상세는 그대로', async () => {
    await render({ active: 'work', seq: 0 })
    await chooseSpace('B')
    await render({ ...scene, spaces: { c1: { ...ASSIGNED['c1'], B: 'home' } } })
    expect(pageSpace()).toBe('c1::A')
    await render({ ...scene, spaces: ASSIGNED })
    await chooseSpace('all')
    await openCard('K-2')
    await render({ ...scene, spaces: { c1: { ...ASSIGNED['c1'], B: 'home' } } })
    expect(menuRows()).toEqual(['A', 'E'])
    expect(detailKey()).toBe('K-2')
  })
  /** 가린 B 항목(b1)의 상세 단건 읽기를 붙든다 — 받아 둔 목록에도 없으면(스페이스 A 를 봄) 항목 스페이스를 모르는 채다. */
  function holdB(): () => Promise<void> {
    let release: (() => void) | null = null
    hold = (request) => (request.call.op === 'getItem' && request.call.itemId === 'b1' ? new Promise((resolve) => { release = () => resolve(answer(request)) }) : null)
    return async () => {
      hold = null
      const done: (() => void) | null = release
      if (done === null) throw new Error('붙든 읽기 없음')
      done()
      await settle()
    }
  }
  it('C4⑤ 상세 항목의 스페이스를 아직 모를 때 전환 → 안 뒤 판정해 닫는다', async () => {
    await render({ active: 'work', seq: 0 })
    await chooseSpace('A')
    const release = holdB()
    await render({ ...scene, focus: { seq: 3, connectionId: 'c1', itemId: 'b1', key: 'K-2' } })
    await switchTo('home')
    // 아직 모른다 — 닫지 않고 기다린다.
    expect(document.querySelector('[data-issue-detail]')).not.toBeNull()
    await release()
    expect(document.querySelector('[data-issue-detail]')).toBeNull()
  })
  it('C4⑤ 모르는 동안 사용자가 다른 상세를 열었으면 앞 판정을 버린다 — 새로 연 가린 스페이스 상세도 닫지 않는다(R2)', async () => {
    await render({ active: 'work', seq: 0 })
    await chooseSpace('A')
    const release = holdB()
    await render({ ...scene, focus: { seq: 3, connectionId: 'c1', itemId: 'b1', key: 'K-2' } })
    await switchTo('home')
    // 모르는 채 사용자가 숨긴·가린 D 항목을 명시로 연다 — 앞 판정이 남아 이 상세에 적용되면 닫힌다.
    await render({ ...scene, focus: { seq: 4, connectionId: 'c1', itemId: 'd1', key: 'K-4' } })
    expect(detailKey()).toBe('K-4')
    await release()
    expect(detailKey()).toBe('K-4')
  })
  it('C4⑤ 모르는 동안 다시 전환했으면 새 전환의 판정으로 대체한다 — 두 번째 프로필에서도 가려지면 안 뒤 닫는다(r1 R1-claude-1)', async () => {
    const profiles = [...PROFILES.profiles, { id: 'side', name: '사이드' }]
    await render({ active: 'work', profiles, seq: 0 })
    await chooseSpace('A')
    const release = holdB()
    await render({ ...scene, focus: { seq: 3, connectionId: 'c1', itemId: 'b1', key: 'K-2' } })
    // 「개인」·「사이드」 둘 다 B 를 가린다.
    await switchTo('home')
    await switchTo('side')
    // 아직 모른다 — 닫지 않고 기다린다.
    expect(document.querySelector('[data-issue-detail]')).not.toBeNull()
    await release()
    expect(document.querySelector('[data-issue-detail]')).toBeNull()
  })
  it('C4⑤ 모르는 동안 사용자가 같은 항목을 다시 명시로 열었으면 앞 판정을 버린다 — 다시 연 상세는 남는다(r2 R2-claude-2)', async () => {
    await render({ active: 'work', seq: 0 })
    await chooseSpace('A')
    const release = holdB()
    await render({ ...scene, focus: { seq: 3, connectionId: 'c1', itemId: 'b1', key: 'K-2' } })
    await switchTo('home')
    await render({ ...scene, focus: { seq: 4, connectionId: 'c1', itemId: 'b1', key: 'K-2' } })
    await release()
    expect(detailKey()).toBe('K-2')
  })
  it('C4⑤ 모르는 동안 다시 전환해 보이게 됐으면 닫지 않는다', async () => {
    await render({ active: 'work', seq: 0 })
    await chooseSpace('A')
    const release = holdB()
    await render({ ...scene, focus: { seq: 3, connectionId: 'c1', itemId: 'b1', key: 'K-2' } })
    await switchTo('home')
    await switchTo('work')
    await release()
    expect(detailKey()).toBe('K-2')
  })
  it('C4⑥ 요청 없이 상태가 오감 — 같은 목록의 작업 설정 push 가 다시 와도 선택·상세가 그대로', async () => {
    await render({ active: 'work', seq: 0 })
    await chooseSpace('B')
    await openCard('K-2')
    for (let round = 0; round < 3; round += 1) {
      act(() => pushSettings?.({ ...settings, connections: settings.connections.map((connection) => ({ ...connection })) }))
      await settle()
    }
    expect(pageSpace()).toBe('c1::B')
    expect(detailKey()).toBe('K-2')
  })
  it('C4⑦ 작업 화면이 닫힌 채 전환 → 다시 열 때 ①과 같은 결과(선택 다시 고름 · 상세 닫힘)', async () => {
    await render({ active: 'work', seq: 0 })
    await chooseSpace('B')
    await openCard('K-2')
    await render({ ...scene, open: false })
    // 페이지가 닫혀도 패널 상세는 보인다.
    expect(detailKey()).toBe('K-2')
    await switchTo('home')
    expect(detailKey()).toBeNull()
    await render({ ...scene, open: true })
    expect(pageSpace()).toBe('c1::A')
    expect(detailKey()).toBeNull()
  })
  it('C4 U3 활성 프로필 「회사」 삭제(사용자 전환) — 지정이 「개인」 으로 옮겨져 B 가 보이므로 상세는 그대로', async () => {
    await render({ active: 'work', seq: 0 })
    await chooseSpace('all')
    await openCard('K-2')
    await render({ ...scene, profiles: [{ id: 'home', name: '개인' }], active: 'home', seq: scene.seq + 1, spaces: { c1: { B: 'home', C: 'home', D: 'home' } } })
    expect(menuRows()).toEqual(['A', 'B', 'C', 'E'])
    expect(detailKey()).toBe('K-2')
  })
  it('C4 U4 비활성 프로필 「회사」 삭제(사용자 전환 아님 — 순번 그대로) — 지정이 「개인」 으로 옮겨져 B 가 보이고 상세는 그대로(r2 R2-grok-4)', async () => {
    await render({ active: 'home', seq: 0 })
    await chooseSpace('all')
    expect(menuRows()).toEqual(['A', 'C', 'E'])
    // 가린 B 항목 상세 — 명시 이동으로 연다(C3).
    await render({ ...scene, focus: { seq: 5, connectionId: 'c1', itemId: 'b1', key: 'K-2' } })
    expect(detailKey()).toBe('K-2')
    await render({ ...scene, profiles: [{ id: 'home', name: '개인' }], spaces: { c1: { B: 'home', C: 'home', D: 'home' } } })
    expect(scene.seq).toBe(0)
    expect(menuRows()).toEqual(['A', 'B', 'C', 'E'])
    expect(pageSpace()).toBe('all')
    expect(detailKey()).toBe('K-2')
  })
  it('C4 U2 새 프로필 만들기(즉시 전환 — 사용자 전환) — 가린 스페이스 상세는 닫힌다', async () => {
    // 새 프로필 「사이드」 로 즉시 전환 — 지정 없는 A·E 만 보인다.
    await render({ active: 'work', seq: 0 })
    await chooseSpace('all')
    await openCard('K-2')
    await render({ ...scene, profiles: [...PROFILES.profiles, { id: 'side', name: '사이드' }], active: 'side', seq: scene.seq + 1 })
    expect(menuRows()).toEqual(['A', 'E'])
    expect(detailKey()).toBeNull()
  })
  it('C4 U5 만들기 창이 열린 채 전환(OS 알림 명시 이동) — 고른 대상이 가려지면 기본 대상으로 다시', async () => {
    await render({ active: 'work', seq: 0 })
    await chooseSpace('all')
    click(q('[data-tasks-create]'))
    await settle()
    click(q('[data-quick-create-target]'))
    click(q('[data-quick-create-target-row="B"]'))
    await settle()
    expect(q('[data-quick-create-target] .qc-space')?.textContent).toBe('스페이스 B')
    await switchTo('home')
    expect(q('[data-quick-create]')).not.toBeNull()
    expect(q('[data-quick-create-target] .qc-space')?.textContent).toBe('스페이스 A')
  })
})

describe('C7 보이는 스페이스 0', () => {
  it('스페이스는 있는데 활성 프로필에 보이는 것이 0개면 안내와 설정 열기 — 첫 실행 화면이 아니다', async () => {
    await render({ active: 'home', seq: 0, spaces: { c1: { A: 'work', B: 'work', C: 'work' }, c2: { E: 'work' } } })
    expect(q('[data-tasks-empty="profile-spaces"]')).not.toBeNull()
    expect(q('[data-tasks-empty-settings]')).not.toBeNull()
    expect(q('[data-tasks-empty="first-space"]')).toBeNull()
    expect(q('[data-tasks-empty="no-connection"]')).toBeNull()
    // 다른 프로필에서는 보인다.
    await render({ ...scene, active: 'work' })
    expect(q('[data-tasks-empty="profile-spaces"]')).toBeNull()
    expect(menuRows()).toEqual(['A', 'B', 'C', 'E'])
  })
  /** 연결 c1 은 다 「회사」 지정, c2 는 목록을 모른다(`spaces` null) — `listSpaces` 를 붙들거나 실패시킨다. */
  function unknownSecond(): void {
    settings.connections = settings.connections.map((connection) => (connection.id === 'c2' ? { ...connection, spaces: null } : connection))
  }
  const ALL_WORK: UserProfileSpaces = { c1: { A: 'work', B: 'work', C: 'work' } }
  it('목록을 받는 중인 연결이 있으면 안내하지 않는다 — 다 받은 뒤에 안내(r1 R1-claude-2)', async () => {
    unknownSecond()
    const held: { release: (() => void) | null } = { release: null }
    hold = (request) => (request.call.op === 'listSpaces' ? new Promise((resolve) => {
      held.release = () => resolve({ requestId: request.requestId, connectionId: request.connectionId, ok: true, result: { op: 'listSpaces', spaces: [], capabilities: CAPS } })
    }) : null)
    await render({ active: 'home', seq: 0, spaces: ALL_WORK })
    expect(requests.some((request) => request.connectionId === 'c2' && request.call.op === 'listSpaces')).toBe(true)
    expect(q('[data-tasks-empty="profile-spaces"]')).toBeNull()
    // 목록이 온다(main 이 push) — c2 는 미지정 E 하나가 보이므로 E 를 「회사」 로 지정한 장면으로 다 가린다.
    if (held.release === null) throw new Error('붙든 목록 없음')
    held.release()
    await settle()
    act(() => pushSettings?.({ ...settings, connections: settings.connections.map((connection) => (connection.id === 'c2' ? { ...connection, spaces: [space('E')] } : connection)) }))
    await render({ ...scene, spaces: { ...ALL_WORK, c2: { E: 'work' } } })
    expect(q('[data-tasks-empty="profile-spaces"]')).not.toBeNull()
  })
  it('목록 받기에 실패한 연결이 있으면 안내하지 않는다 — 기존 연결 오류 안내가 보인다(r1 R1-claude-2)', async () => {
    unknownSecond()
    hold = (request) => (request.call.op === 'listSpaces' ? Promise.resolve({ requestId: request.requestId, connectionId: request.connectionId, ok: false, error: { kind: 'network', message: '닿지 않음', status: null } }) : null)
    await render({ active: 'home', seq: 0, spaces: ALL_WORK })
    expect(q('[data-tasks-empty="profile-spaces"]')).toBeNull()
    expect(q('[data-tasks-banner]')?.textContent).toContain('스페이스 목록 — 닿지 않음')
  })
  it('스페이스 0개(첫 실행)면 기존 화면 그대로 — 안내가 아니다', async () => {
    settings.sources = settings.sources.map((source) => (source.id === 'local' ? { ...source, credential: 'none' } : source))
    settings.connections = settings.connections.slice(0, 1).map((connection) => ({ ...connection, spaces: [], hiddenSpaceKeys: [], capabilities: { ...CAPS, spaceCreate: { state: 'on' } } }))
    await render({ active: 'home', seq: 0 })
    expect(q('[data-tasks-empty="first-space"]')).not.toBeNull()
    expect(q('[data-tasks-empty="profile-spaces"]')).toBeNull()
  })
})
