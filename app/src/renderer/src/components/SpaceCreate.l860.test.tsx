// @vitest-environment happy-dom
// LIFE-860 C4·C5·C6·C7 — 스페이스 만들기 폼(같은 폼 하나)과 진입 셋(설정 카드 · 작업 페이지 스페이스 메뉴 · 첫 실행 빈 화면).
// 가짜 preload(`window.corral`) — 만들기 답과 설정 push 를 따로 풀어 「어느 쪽이 먼저 오나」 장면을 만든다. 출처 id 는 중립 이름, 스페이스 이름은 지어낸 것.
import { act, createElement, StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorkCapabilities, WorkConnectionSummary, WorkRequest, WorkResponse, WorkSettingsState, WorkSourceDescriptor, WorkSpace, WorkSpaceToggle } from '../../../shared/work.js'
import { ConnectionsSection } from './ConnectionsSection.js'
import { SpaceCreateForm } from './SpaceCreateForm.js'
import { TasksPageInPanel } from './TasksPage.harness.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const CAPS_OFF: WorkCapabilities = {
  transition: { mode: 'any' }, placement: { state: 'on' }, relations: { state: 'on' }, parentChange: { state: 'on' }, order: { state: 'on' }, cursorPaging: { state: 'on' },
  conflictCheck: { state: 'on' }, comments: { state: 'on' }, history: { state: 'on' }, workLinkStore: { state: 'on' }, resolution: { state: 'on' }, querySearch: { state: 'hidden' },
  spaceCreate: { state: 'hidden' }, itemArchive: { state: 'hidden' }, itemDelete: { state: 'hidden' }, spaceUpdate: { state: 'hidden' }, spaceArchive: { state: 'hidden' }, spaceDelete: { state: 'hidden' }, commentEdit: { state: 'hidden' }, kindChange: { state: 'hidden' }, bodySearch: { state: 'hidden' }, subtreeFilter: { state: 'hidden' },
}
const CAPS_ON: WorkCapabilities = { ...CAPS_OFF, spaceCreate: { state: 'on' } }
const FREE: WorkSourceDescriptor = { id: 'src-free', name: 'Source Free', mono: 'SF', addLabel: '+ Free', formTitle: 'Free', tokenLabel: '토큰', tokenPrefix: null, keyPattern: null, accountFields: [], tokenHint: null, queryPattern: null, credential: 'none' }
const TOKEN: WorkSourceDescriptor = { ...FREE, id: 'src-token', name: 'Source Token', mono: 'ST', addLabel: '+ Token', formTitle: 'Token', keyPattern: 'TK-\\d+', credential: 'token' }
const toggle = ({ key, name, keyPrefix }: { key: string; name: string; keyPrefix?: string }): WorkSpaceToggle => ({ key, name, color: null, openCount: 0, hidden: false, capabilities: {}, ...(keyPrefix === undefined ? {} : { keyPrefix }) })
const FREE_CONN = (spaces: WorkSpaceToggle[] | null, capabilities: WorkCapabilities | null = CAPS_ON): WorkConnectionSummary => ({
  id: 'c-free', sourceId: 'src-free', name: 'Source Free', mono: 'SF', tokenTail: '', account: {}, addedAt: 0, generation: 1, status: 'ok', pending: null, error: null, checkedAt: Date.now(),
  spaces, hiddenSpaceKeys: [], capabilities,
})
const TOKEN_CONN: WorkConnectionSummary = { ...FREE_CONN([toggle({ key: 'tk-1', name: 'Team Board' })], CAPS_OFF), id: 'c-token', sourceId: 'src-token', name: 'Source Token', mono: 'ST', tokenTail: 'wxyz' }
const SPACE = (over: { key: string; name: string; keyPrefix: string }): WorkSpace => ({ color: null, description: null, openCount: 0, role: 'regular', capabilities: {}, ...over })

let host: HTMLDivElement
let root: Root
let state: WorkSettingsState
let listeners: ((next: WorkSettingsState) => void)[]
let requests: WorkRequest[]
/** 만들기 답 — 풀 손잡이를 남긴다. 그 밖 연산은 바로 답한다. */
let pendingCreate: ((response: WorkResponse) => void) | null

function answer(request: WorkRequest): WorkResponse {
  const { requestId, connectionId, call } = request
  switch (call.op) {
    case 'listSpaces': return { requestId, connectionId, ok: true, result: { op: 'listSpaces', spaces: [], capabilities: CAPS_ON } }
    case 'listStatuses': return { requestId, connectionId, ok: true, result: { op: 'listStatuses', statuses: [{ key: 'todo', label: '할 일', category: 'todo', order: 0, color: null }], kinds: [{ key: 'task', label: '작업', childKinds: [] }] } }
    case 'listItems': return { requestId, connectionId, ok: true, result: { op: 'listItems', items: [], nextCursor: null, truncated: false } }
    default: return { requestId, connectionId, ok: false, error: { kind: 'unsupported', message: 'x', status: null } }
  }
}

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  state = { sources: [FREE, TOKEN], connections: [FREE_CONN([])], repoDefaults: [] }
  listeners = []
  requests = []
  pendingCreate = null
  let prefs: unknown = undefined
  const ok = { ok: true }
  Reflect.set(window, 'corral', {
    getUiPrefs: async () => ({ tasksPage: prefs }),
    setUiPrefs: (patch: { tasksPage?: unknown }) => { if ('tasksPage' in patch) prefs = patch.tasksPage },
    getWorkSettings: async () => state,
    onWorkSettings: (listener: (next: WorkSettingsState) => void) => { listeners.push(listener); return () => { listeners = listeners.filter((entry) => entry !== listener) } },
    workRequest: (request: WorkRequest) => {
      requests.push(request)
      if (request.call.op === 'createSpace') return new Promise<WorkResponse>((resolve) => { pendingCreate = resolve })
      return Promise.resolve(answer(request))
    },
    testWorkConnection: async () => ok,
    removeWorkConnection: async () => ok,
    setWorkSpaceHidden: async () => ok,
    setRepoDefaultSpace: async () => ok,
    addWorkConnection: async () => ok,
  })
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  Reflect.deleteProperty(window, 'corral')
})

const settle = async (): Promise<void> => {
  for (let index = 0; index < 6; index += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
const q = (selector: string): Element | null => host.querySelector(selector)
function input(selector: string): HTMLInputElement {
  const found = host.querySelector<HTMLInputElement>(selector)
  if (found === null) throw new Error(`${selector} 없음`)
  return found
}
function button(selector: string): HTMLButtonElement {
  const found = host.querySelector<HTMLButtonElement>(selector)
  if (found === null) throw new Error(`${selector} 없음`)
  return found
}
function type({ selector, value }: { selector: string; value: string }): void {
  const target = input(selector)
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  act(() => {
    setter?.call(target, value)
    target.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const click = (selector: string): void => act(() => { button(selector).click() })
async function submit(): Promise<void> {
  await act(async () => { button('[data-space-create-save]').click() })
}
async function resolveCreate(response: (request: WorkRequest) => WorkResponse): Promise<void> {
  const resolve = pendingCreate
  const request = requests.findLast((entry) => entry.call.op === 'createSpace')
  if (resolve === null || request === undefined) throw new Error('만들기 요청이 없다')
  pendingCreate = null
  await act(async () => { resolve(response(request)) })
  await settle()
}
async function push(next: WorkSettingsState): Promise<void> {
  state = next
  await act(async () => { for (const listener of listeners) listener(next) })
  await settle()
}
const created = (space: WorkSpace) => (request: WorkRequest): WorkResponse => ({ requestId: request.requestId, connectionId: request.connectionId, ok: true, result: { op: 'createSpace', space } })
const withSpace = (space: WorkSpace): WorkSettingsState => ({ ...state, connections: state.connections.map((connection) => connection.id === 'c-free' ? { ...connection, spaces: [...(connection.spaces ?? []), toggle(space)] } : connection) })

async function renderSettings(): Promise<void> {
  await act(async () => { root.render(createElement(ConnectionsSection, { repos: [] })) })
  await settle()
}
async function renderPage(): Promise<void> {
  act(() => root.render(createElement(TasksPageInPanel, { open: true, repos: [], activeRepoRoot: null, shortcut: '⌘I', yieldKeys: false, onClose: () => {}, onOpenSettings: () => {}, onOpenWorktree: () => {} })))
  await settle()
}

describe('C4 폼 — 추천 · 사람 입력 우선 · 대문자 · 사전 검사 · 출처 거절', () => {
  it('ⓐ 이름을 치면 추천, 접두사를 고친 뒤 이름을 바꿔도 접두사 그대로 ⓑ 소문자는 대문자로 보이고 대문자로 보낸다', async () => {
    state = { ...state, connections: [FREE_CONN([toggle({ key: 'u1', name: 'Demo', keyPrefix: 'DEMO' })])] }
    await renderSettings()
    click('[data-space-create-open="c-free"]')
    type({ selector: '[data-space-create-name]', value: 'Home Renovation' })
    expect(input('[data-space-create-prefix]').value).toBe('HR')
    type({ selector: '[data-space-create-name]', value: 'Demo' })
    expect(input('[data-space-create-prefix]').value).toBe('DEMO2')
    type({ selector: '[data-space-create-prefix]', value: 'hm' })
    expect(input('[data-space-create-prefix]').value).toBe('HM')
    type({ selector: '[data-space-create-name]', value: 'Home Renovation Plan' })
    expect(input('[data-space-create-prefix]').value).toBe('HM')
    await submit()
    expect(requests.at(-1)?.call).toEqual({ op: 'createSpace', name: 'Home Renovation Plan', prefix: 'HM' })
  })

  it('ⓒ 모양 밖·예약·이미 쓰는 접두사는 칸 아래 이유 한 줄 + 저장 흐림(보내기 전) · 라틴 문자 없는 이름은 빈 칸 + 직접 쓰라는 안내', async () => {
    state = { ...state, connections: [FREE_CONN([toggle({ key: 'u1', name: 'Demo', keyPrefix: 'DEMO' })])] }
    await renderSettings()
    click('[data-space-create-open="c-free"]')
    type({ selector: '[data-space-create-name]', value: '집안일' })
    expect(input('[data-space-create-prefix]').value).toBe('')
    expect(q('[data-space-create-no-suggestion]')).not.toBeNull()
    expect(button('[data-space-create-save]').disabled).toBe(true)
    for (const [prefix, reason] of [['9AB', /영문 대문자로 시작/], ['life', /예약/], ['demo', /이미 쓰고/], ['ABCDEFGHIJK', /1~10자/]] as const) {
      type({ selector: '[data-space-create-prefix]', value: prefix })
      expect(q('[data-space-create-problem="prefix"]')?.textContent, prefix).toMatch(reason)
      expect(button('[data-space-create-save]').disabled, prefix).toBe(true)
    }
    type({ selector: '[data-space-create-prefix]', value: 'HOME' })
    expect(q('[data-space-create-problem="prefix"]')).toBeNull()
    expect(button('[data-space-create-save]').disabled).toBe(false)
    expect(requests.filter((request) => request.call.op === 'createSpace')).toEqual([])
  })

  it('ⓒ 경합으로 출처가 거절하면 그 문구를 폼에 보이고 닫지 않는다 — 목록 변화 없음', async () => {
    await renderSettings()
    click('[data-space-create-open="c-free"]')
    type({ selector: '[data-space-create-name]', value: 'Demo' })
    await submit()
    await resolveCreate((request) => ({ requestId: request.requestId, connectionId: request.connectionId, ok: false, error: { kind: 'rejected', message: 'DEMO 접두사는 이미 쓰고 있습니다.', status: null } }))
    expect(q('[data-space-create-error="rejected"]')?.textContent).toBe('DEMO 접두사는 이미 쓰고 있습니다.')
    expect(q('[data-space-create-form="c-free"]')).not.toBeNull()
    expect(host.querySelectorAll('[data-connection-card="c-free"] [data-space-row]')).toHaveLength(0)
  })
})

describe('C5 진입 ① 설정 — 로컬 카드 목록 끝', () => {
  it('능력이 켜진 연결에만 「+ 스페이스 만들기」 (토큰 연결 카드에는 없음) · 목록을 모르면 없음', async () => {
    state = { ...state, connections: [FREE_CONN([toggle({ key: 'u1', name: 'Demo', keyPrefix: 'DEMO' })]), TOKEN_CONN] }
    await renderSettings()
    const card = q('[data-connection-card="c-free"] .connection-spaces')
    expect(card?.lastElementChild?.getAttribute('data-space-create-open')).toBe('c-free')
    expect(q('[data-connection-card="c-token"] [data-space-create-open]')).toBeNull()
    act(() => root.unmount())
    root = createRoot(host)
    state = { ...state, connections: [FREE_CONN(null)] }
    await renderSettings()
    expect(q('[data-space-create-open]')).toBeNull()
  })

  it('만들기 성공 → 폼이 닫히고 연결 테스트 없이 그 목록에 새 행, 보임 스위치 켜짐', async () => {
    await renderSettings()
    click('[data-space-create-open="c-free"]')
    type({ selector: '[data-space-create-name]', value: 'Home Renovation' })
    await submit()
    const space = SPACE({ key: 'u-hr', name: 'Home Renovation', keyPrefix: 'HR' })
    await push(withSpace(space))
    await resolveCreate(created(space))
    expect(q('[data-space-create-form]')).toBeNull()
    const row = q('[data-connection-card="c-free"] [data-space-row="u-hr"]')
    expect(row?.textContent).toContain('Home Renovation')
    expect(row?.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('true')
    expect(requests.some((request) => request.call.op === 'listSpaces')).toBe(false)
  })
})

describe('C6 진입 ② 작업 페이지 스페이스 메뉴', () => {
  const twoConnections = (): WorkSettingsState => ({ ...state, connections: [FREE_CONN([toggle({ key: 'u1', name: 'Demo', keyPrefix: 'DEMO' })]), TOKEN_CONN] })
  async function openMenu(): Promise<void> {
    await renderPage()
    click('[data-space-switch]')
  }

  it('로컬 묶음에만 「+ 스페이스 만들기」 — 토큰 연결 묶음에는 없고, 기존 행(전체·연결별 스페이스·설정 링크)은 그대로', async () => {
    state = twoConnections()
    await openMenu()
    expect(q('[data-space-connection="c-free"] [data-space-create-open="c-free"]')).not.toBeNull()
    expect(q('[data-space-connection="c-token"] [data-space-create-open]')).toBeNull()
    expect([...host.querySelectorAll('[data-tasks-menu="space"] [data-space-row]')].map((row) => row.getAttribute('data-space-row'))).toEqual(['all', 'u1', 'tk-1'])
    expect(q('[data-tasks-menu="space"] [data-space-settings]')?.textContent).toBe('연결 · 스페이스 설정…')
  })

  it('만들기 성공 → 메뉴가 닫히고 새 스페이스로 전환, 빈 보드(연결 없음 안내 아님)와 만들기 손잡이 — 답이 push 보다 먼저 와도 push 를 기다려 전환', async () => {
    state = twoConnections()
    await openMenu()
    click('[data-space-create-open="c-free"]')
    expect(q('[data-tasks-menu="space"]')).toBeNull()
    expect(q('[data-space-create-modal] [data-space-create-form="c-free"]')).not.toBeNull()
    const before = q('[data-tasks-page]')?.getAttribute('data-tasks-space')
    type({ selector: '[data-space-create-name]', value: 'Gardening' })
    expect(input('[data-space-create-prefix]').value).toBe('GARD')
    await submit()
    const space = SPACE({ key: 'u-gard', name: 'Gardening', keyPrefix: 'GARD' })
    await resolveCreate(created(space))
    expect(q('[data-space-create-modal]')).toBeNull()
    // 답은 왔지만 목록에 아직 없다 — 전환하지 않고 기다린다(옛 스페이스 그대로).
    expect(q('[data-tasks-page]')?.getAttribute('data-tasks-space')).toBe(before)
    await push(withSpace(space))
    expect(q('[data-tasks-page]')?.getAttribute('data-tasks-space')).toBe('c-free::u-gard')
    expect(q('[data-tasks-empty="no-connection"]')).toBeNull()
    expect(q('[data-tasks-empty="first-space"]')).toBeNull()
    expect(q('[data-tasks-create]')).not.toBeNull()
  })

  it('적용 시점 규칙 — 답과 push 사이에 사용자가 다른 스페이스를 고르면 전환하지 않는다', async () => {
    state = twoConnections()
    await openMenu()
    click('[data-space-create-open="c-free"]')
    type({ selector: '[data-space-create-name]', value: 'Gardening' })
    await submit()
    const space = SPACE({ key: 'u-gard', name: 'Gardening', keyPrefix: 'GARD' })
    await resolveCreate(created(space))
    click('[data-space-switch]')
    click('[data-tasks-menu="space"] [data-space-row="tk-1"]')
    expect(q('[data-tasks-page]')?.getAttribute('data-tasks-space')).toBe('c-token::tk-1')
    await push(withSpace(space))
    expect(q('[data-tasks-page]')?.getAttribute('data-tasks-space')).toBe('c-token::tk-1')
  })

  it('적용 시점 규칙 — 답이 온 뒤 push 전에 페이지가 닫히면 전환을 버린다(다시 열어도 폼을 연 스페이스 그대로, r2 L)', async () => {
    state = twoConnections()
    const props = { repos: [], activeRepoRoot: null, shortcut: '⌘I', yieldKeys: false, onClose: () => {}, onOpenSettings: () => {}, onOpenWorktree: () => {} }
    act(() => root.render(createElement(TasksPageInPanel, { ...props, open: true })))
    await settle()
    click('[data-space-switch]')
    click('[data-space-create-open="c-free"]')
    const before = q('[data-tasks-page]')?.getAttribute('data-tasks-space')
    type({ selector: '[data-space-create-name]', value: 'Gardening' })
    await submit()
    const space = SPACE({ key: 'u-gard', name: 'Gardening', keyPrefix: 'GARD' })
    await resolveCreate(created(space))
    act(() => root.render(createElement(TasksPageInPanel, { ...props, open: false })))
    await settle()
    await push(withSpace(space))
    act(() => root.render(createElement(TasksPageInPanel, { ...props, open: true })))
    await settle()
    expect(q('[data-tasks-page]')?.getAttribute('data-tasks-space'), '닫힌 동안 온 push 로 전환했다').toBe(before)
  })

  it('push 가 답보다 먼저 와도 전환한다', async () => {
    state = twoConnections()
    await openMenu()
    click('[data-space-create-open="c-free"]')
    type({ selector: '[data-space-create-name]', value: 'Gardening' })
    await submit()
    const space = SPACE({ key: 'u-gard', name: 'Gardening', keyPrefix: 'GARD' })
    await push(withSpace(space))
    await resolveCreate(created(space))
    expect(q('[data-tasks-page]')?.getAttribute('data-tasks-space')).toBe('c-free::u-gard')
  })
})

describe('r1 A·D·H — 모달 표지 · StrictMode · 만드는 중 배경 클릭', () => {
  it('A 모달을 연 채 페이지가 닫히면(open 거짓) 스페이스 만들기 모달이 없어지고 onModalChange 마지막 값이 false', async () => {
    state = { ...state, connections: [FREE_CONN([toggle({ key: 'u1', name: 'Demo', keyPrefix: 'DEMO' })])] }
    const modal: boolean[] = []
    const props = { repos: [], activeRepoRoot: null, shortcut: '⌘I', yieldKeys: false, onClose: () => {}, onOpenSettings: () => {}, onOpenWorktree: () => {}, onModalChange: (value: boolean) => { modal.push(value) } }
    act(() => root.render(createElement(TasksPageInPanel, { ...props, open: true })))
    await settle()
    click('[data-space-switch]')
    click('[data-space-create-open="c-free"]')
    expect(q('[data-space-create-modal]')).not.toBeNull()
    expect(modal.at(-1)).toBe(true)
    act(() => root.render(createElement(TasksPageInPanel, { ...props, open: false })))
    await settle()
    expect(q('[data-space-create-modal]'), '닫힌 페이지에 모달이 남았다').toBeNull()
    expect(modal.at(-1), '닫힌 페이지가 앱 단축키를 계속 막는다').toBe(false)
  })

  it('D StrictMode(개발 실행) 안에서도 만들기가 끝까지 간다 — onCreated 호출, 「만드는 중…」 에 멈추지 않음', async () => {
    let made = 0
    act(() => root.render(createElement(StrictMode, null, createElement(SpaceCreateForm, { connectionId: 'c-free', taken: [], onCreated: () => { made += 1 }, onCancel: () => {} }))))
    await settle()
    type({ selector: '[data-space-create-name]', value: 'Gardening' })
    await submit()
    await resolveCreate(created(SPACE({ key: 'u-gard', name: 'Gardening', keyPrefix: 'GARD' })))
    expect(made, 'StrictMode 이중 setup 뒤 alive 가 거짓으로 남았다').toBe(1)
    expect(button('[data-space-create-save]').textContent).not.toBe('만드는 중…')
  })

  it('H 만드는 중(답 기다림) 배경 클릭은 폼을 닫지 않는다 — 답이 오면 전환한다 · 기다리지 않을 때 배경 클릭은 닫는다', async () => {
    state = { ...state, connections: [FREE_CONN([toggle({ key: 'u1', name: 'Demo', keyPrefix: 'DEMO' })])] }
    await renderPage()
    click('[data-space-switch]')
    click('[data-space-create-open="c-free"]')
    type({ selector: '[data-space-create-name]', value: 'Gardening' })
    await submit()
    act(() => { q('[data-space-create-modal]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(q('[data-space-create-modal]'), '만드는 중 배경 클릭이 폼을 닫았다').not.toBeNull()
    const space = SPACE({ key: 'u-gard', name: 'Gardening', keyPrefix: 'GARD' })
    await resolveCreate(created(space))
    await push(withSpace(space))
    expect(q('[data-tasks-page]')?.getAttribute('data-tasks-space')).toBe('c-free::u-gard')
    click('[data-space-switch]')
    click('[data-space-create-open="c-free"]')
    act(() => { q('[data-space-create-modal]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(q('[data-space-create-modal]')).toBeNull()
  })
})

describe('C7 첫 실행 — 연결 구성 × 스페이스 수 × 목록 앎/모름', () => {
  const cases: { name: string; connections: () => WorkConnectionSummary[]; expected: 'first-space' | 'no-connection' | null }[] = [
    { name: 'ⓐ 로컬 하나 · 스페이스 0 · 목록 앎 → 첫 실행', connections: () => [FREE_CONN([])], expected: 'first-space' },
    { name: 'ⓑ 로컬 하나 · 목록 모름(null) → 그리지 않음', connections: () => [FREE_CONN(null)], expected: null },
    { name: 'ⓒ 토큰 연결 + 로컬 0 → base 그대로(첫 실행 아님)', connections: () => [FREE_CONN([]), TOKEN_CONN], expected: null },
    // r1 B — 「로컬만」 조건을 지킨다: 토큰 연결도 스페이스가 0 이면, 「스페이스 수」 만 보는 판정은 첫 실행으로 잘못 간다. base 도 이 구성은 연결 없음 안내가 아니다(토큰 연결이 있다).
    { name: 'ⓒ 토큰 연결(스페이스 0) + 로컬 0 → 첫 실행 아님 · base 그대로', connections: () => [FREE_CONN([]), { ...TOKEN_CONN, spaces: [] }], expected: null },
    { name: 'ⓓ 연결 0 → 연결 설정 열기', connections: () => [], expected: 'no-connection' },
    { name: 'ⓔ 로컬 스페이스 1 → 첫 실행 없음', connections: () => [FREE_CONN([toggle({ key: 'u1', name: 'Demo', keyPrefix: 'DEMO' })])], expected: null },
    { name: '능력 꺼진 자격 없는 연결 · 0 → 연결 없음 안내(만들기를 안내하지 않는다)', connections: () => [FREE_CONN([], CAPS_OFF)], expected: 'no-connection' },
  ]
  for (const entry of cases) {
    it(entry.name, async () => {
      state = { ...state, connections: entry.connections() }
      await renderPage()
      expect(q('[data-tasks-empty="first-space"]') === null ? (q('[data-tasks-empty="no-connection"]') === null ? null : 'no-connection') : 'first-space').toBe(entry.expected)
      const none = q('[data-tasks-empty="no-connection"]')
      if (none !== null) {
        expect(none.textContent).not.toContain('토큰')
        expect(none.querySelector('button')?.textContent).toBe('연결 설정 열기')
      }
    })
  }

  it('ⓐ 단추가 만들기 폼을 연다(설정으로 가지 않음) → 만들면 그 스페이스 보드', async () => {
    let settingsOpened = 0
    act(() => root.render(createElement(TasksPageInPanel, { open: true, repos: [], activeRepoRoot: null, shortcut: '⌘I', yieldKeys: false, onClose: () => {}, onOpenSettings: () => { settingsOpened += 1 }, onOpenWorktree: () => {} })))
    await settle()
    expect(q('[data-tasks-empty="first-space"]')?.textContent).not.toMatch(/git|레포|브랜치|worktree|커밋|토큰/)
    click('[data-tasks-empty-create]')
    expect(settingsOpened).toBe(0)
    expect(q('[data-space-create-modal] [data-space-create-form="c-free"]')).not.toBeNull()
    type({ selector: '[data-space-create-name]', value: 'Home Renovation' })
    await submit()
    const space = SPACE({ key: 'u-hr', name: 'Home Renovation', keyPrefix: 'HR' })
    await resolveCreate(created(space))
    await push(withSpace(space))
    expect(q('[data-tasks-page]')?.getAttribute('data-tasks-space')).toBe('c-free::u-hr')
    expect(q('[data-tasks-empty="first-space"]')).toBeNull()
    expect(q('[data-tasks-empty="no-connection"]')).toBeNull()
  })
})
