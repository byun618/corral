// @vitest-environment happy-dom
/* global window, document, requestAnimationFrame, setTimeout, KeyboardEvent, Event, navigator */
// CORR-60 — 개인 에이전트 프로필 지정·그룹. 실제 App 마운트(xterm 만 가짜 — App.user-profile.test.mjs 와 같은 걸음).
// 판정은 DOM 과 원천(가짜 `window.corral` 호출 기록 — 전 메서드)에서 읽는다. A3(App 배선) · A7 · A9 · A10 상태 표 1~10 · A13 · A1③ 재기동.
// 합성 state = 레포 둘(지어낸 경로): /repo/a(「개인」 — wa·pa) · /repo/c(「회사」 — wc·pc).
// 에이전트 넷: default(지정 없음) · kx(「개인」 지정) · ky(「회사」 지정) · kz(지정 없음) — 각자 대화 탭 하나(t-<id>·p-<id>).
import { act, Component, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KeybindingStore } from '../../main/keybindings.js'
import { UiPrefsStore } from '../../main/ui-prefs.js'
import { EMPTY_SESSION_DIGEST } from '../../shared/types.js'
import { emptyAgentState, recordAgentTransition } from '../../shared/agent-state.js'
import { resetSettingsStoreForTest } from './settings-store.js'

const toasts = []
vi.mock('sonner', () => ({ toast: Object.assign((message, options) => { toasts.push({ message, options }) }, { dismiss: () => 0 }), Toaster: () => null }))
vi.mock('@xterm/xterm', () => {
  class Terminal {
    cols = 80
    rows = 24
    options = {}
    unicode = { activeVersion: '' }
    buffer = { active: { cursorX: 0, cursorY: 0, getLine: () => undefined } }
    textarea = null
    loadAddon() {}
    open(container) {
      this.textarea = document.createElement('textarea')
      this.textarea.className = 'xterm-helper-textarea'
      container.appendChild(this.textarea)
    }
    focus() { this.textarea?.focus() }
    registerLinkProvider() { return { dispose: () => {} } }
    onSelectionChange() { return { dispose: () => {} } }
    onData() { return { dispose: () => {} } }
    attachCustomKeyEventHandler() {}
    input() {}
    hasSelection() { return false }
    write(_data, done) { done?.() }
    resize() {}
    dispose() { this.textarea?.remove() }
  }
  return { Terminal }
})
vi.mock('@xterm/addon-unicode-graphemes', () => ({ UnicodeGraphemesAddon: class {} }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))
const { App } = await import('./App.js')

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

class Boundary extends Component {
  state = { error: null }
  static getDerivedStateFromError(error) { return { error: String(error) } }
  render() { return this.state.error === null ? this.props.children : createElement('div', { 'data-render-error': true }, this.state.error) }
}

const cleanups = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  toasts.splice(0)
})

const T0 = 1_900_000_000_000
const pane = (paneId, tabId, workspaceId, extra = {}) => ({ paneId, tabId, workspaceId, title: '', agent: 'claude', agentStatus: 'idle', agentState: emptyAgentState(T0), cwd: null, focused: false, agentSession: null, digest: EMPTY_SESSION_DIGEST, ...extra })
const tab = (tabId, workspaceId, panes, number = 1) => ({ tabId, workspaceId, label: '', number, order: number - 1, agentStatus: 'idle', focused: true, panes, digest: EMPTY_SESSION_DIGEST })
const gitStatus = (branch) => ({ branch, upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, dirty: false })
const repoRow = ({ root, ws, paneId, focused = false, paneExtra = {} }) => ({
  root, name: root.split('/').at(-1), error: null,
  worktrees: [{
    path: root, branch: 'main', isLinked: false, openWorkspaceId: ws, gitStatus: gitStatus('main'), displayName: null, comment: null, parentPath: null,
    workspace: { workspaceId: ws, label: 'main', number: 1, agentStatus: 'idle', focused, tabs: [tab(`t-${ws}`, ws, [pane(paneId, `t-${ws}`, ws, paneExtra)])] },
  }],
})
const REPOS = () => [repoRow({ root: '/repo/a', ws: 'wa', paneId: 'pa', focused: true }), repoRow({ root: '/repo/c', ws: 'wc', paneId: 'pc' })]
const PROFILES = { userProfiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }], activeUserProfileId: 'home', userProfileRepos: { '/repo/a': 'home', '/repo/c': 'work' } }
const OWNERS = { kx: 'home', ky: 'work' }

/** 에이전트 행 — `chats` 마다 탭 하나(`t-<id>-<n>`·`p-<id>-<n>`), 첫 대화는 `t-<id>`·`p-<id>`. */
const agentHome = (agentId, { chats = 1, status = 'idle' } = {}) => {
  const home = `/agents/${agentId}`
  const workspaceId = `wk-${agentId}`
  const ids = Array.from({ length: chats }, (_, index) => (index === 0 ? agentId : `${agentId}-${index + 1}`))
  return {
    agentId, name: agentId === 'default' ? null : agentId, home, tool: { kind: 'ok', tool: 'claude' },
    workspace: { workspaceId, label: agentId, number: 9, agentStatus: 'idle', focused: false, tabs: ids.map((id, index) => tab(`t-${id}`, workspaceId, [pane(`p-${id}`, `t-${id}`, workspaceId, { agentStatus: status, cwd: home, stableCwd: home })], index + 1)) },
  }
}
const AGENTS = () => ['default', 'kx', 'ky', 'kz'].map((agentId) => agentHome(agentId))

function recorder() {
  const calls = []
  const of = (name) => calls.filter((entry) => entry[0] === name).map((entry) => entry[1])
  return { calls, of }
}

async function mount({ repos = REPOS(), profiles = PROFILES, prefsExtra = { userProfileAgents: OWNERS }, agentHomes = AGENTS(), retainedAgents = [], prefsDelay = false, folder: given = null } = {}) {
  const folder = given ?? fs.mkdtempSync(path.join(os.tmpdir(), 'c60-app-'))
  const store = new KeybindingStore(folder)
  store.load()
  const base = new UiPrefsStore(folder).get()
  const prefs = { ...base, sidebarCollapsed: false, ...(profiles ?? {}), ...prefsExtra }
  let state = {
    revision: 1, sessions: [], sessionsError: null, selectedSession: null, sessionNote: null, link: { phase: 'live' }, backend: { kind: 'ok' },
    registry: { file: path.join(folder, 'registry'), roots: repos.map((repo) => repo.root), lastError: null }, registryGeneration: 0,
    repos,
    terminal: { paneId: null, phase: 'idle', cols: null, rows: null, lastError: null, mouseReporting: false }, terminalGroups: [], integrations: [],
    retainedAgents, diagnostics: false, home: folder, orchestrationLineage: { state: 'ready', entries: [] }, herdrTabIds: null,
    agentHomes,
  }
  const rec = recorder()
  const listeners = { reveal: [], state: [], focus: [] }
  const on = (list) => (listener) => { list.push(listener); return () => { list.splice(list.indexOf(listener), 1) } }
  const pendingPrefs = []
  const openQueue = []
  const api = {
    getState: async () => state,
    getUiPrefs: () => (prefsDelay ? new Promise((resolve) => { pendingPrefs.push(() => resolve(prefs)) }) : Promise.resolve(prefs)),
    getKeybindings: async () => store.get(),
    onRevealPane: on(listeners.reveal),
    onState: on(listeners.state),
    onTerminalFocus: on(listeners.focus),
    openWorktree: async () => ({ ok: false, error: 'fake open refused', rejection: null, deduped: false }),
    createRow: async () => ({ ok: false, error: 'fake create refused' }),
    readFile: async () => ({ ok: true, kind: 'binary', size: 1, bytesRead: 1, stamp: 's0' }),
    explorerList: async (input) => ({ ok: true, dir: input.rel, real: input.rel, id: 'd0', stamp: 's0', entries: [] }),
    fileList: async (input) => ({ ok: true, root: input.root, includeIgnored: input.includeIgnored, paths: '', truncated: false, ms: 1 }),
    closeTabs: async (input) => ({ outcome: 'closed', closed: input.tabIds }),
    agentTalkSubscribe: async (input) => ({ ok: true, subId: input.subId }),
    agentTalkScreen: async () => ({ kind: 'none' }),
    archiveAgent: async ({ agentId }) => ({ kind: 'archived', agentId, archivedTo: `/agents/.archive/${agentId}-1` }),
    openAgentChat: () => new Promise((resolve, reject) => openQueue.push({ resolve, reject })),
  }
  const record = (key) => (...args) => { rec.calls.push([key, args[0]]); return Promise.resolve(null) }
  const syncRecord = (key) => (...args) => { rec.calls.push([key, args[0]]) }
  Reflect.set(window, 'corral', new Proxy(api, {
    get: (target, key) => {
      if (typeof key === 'string' && key in target) return (...args) => { if (!String(key).startsWith('on') && !String(key).startsWith('get')) rec.calls.push([key, args[0]]); return target[key](...args) }
      if (String(key).startsWith('on')) return () => () => {}
      if (key === 'syncTermGroups' || key === 'setUiPrefs' || key === 'desktopNotify' || key === 'notifyLog' || key === 'phoneNotify' || key === 'reportRendered' || key === 'activateWindow') return syncRecord(String(key))
      return record(String(key))
    },
  }))
  Reflect.set(navigator, 'setAppBadge', async () => {})
  Reflect.set(navigator, 'clearAppBadge', async () => {})
  resetSettingsStoreForTest(null)
  document.hasFocus = () => false
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => { root.render(createElement(Boundary, null, createElement(App))) })
  await act(async () => {})
  cleanups.push(() => { act(() => root.unmount()); host.remove(); if (given === null) fs.rmSync(folder, { recursive: true, force: true }) })
  // 이 App 의 host 안만 본다(재기동 모사에서 두 App 이 문서에 같이 있다). 보관 확인 창은 body 로 포털 — 아래 `doc`.
  const q = (selector) => host.querySelector(selector) ?? (selector.startsWith('[data-agent-archive') || selector.startsWith('[data-user-profile') || selector.startsWith('[data-settings') ? document.querySelector(selector) : null)
  const all = (selector) => [...host.querySelectorAll(selector)]
  const frame = () => act(async () => { await new Promise((resolve) => requestAnimationFrame(() => resolve(null))) })
  const settle = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) }); await frame() }
  const click = async (selector) => {
    const element = typeof selector === 'string' ? q(selector) : selector
    if (element === null) throw new Error(`없음: ${selector}`)
    await act(async () => {
      element.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }))
      element.click()
    })
    await settle()
  }
  const app = {
    q, all, click, settle, rec, folder,
    get state() { return state },
    releasePrefs: async () => { await act(async () => { for (const release of pendingPrefs.splice(0)) release() }); await settle() },
    push: async (patch) => {
      state = { ...state, revision: state.revision + 1, ...patch }
      await act(async () => { for (const listener of listeners.state) listener(state) })
      await settle()
    },
    key: async (init) => {
      await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })) })
      await settle()
    },
    /** 가장 오래 기다리는 「새 대화」 요청에 답한다. */
    answer: async (result) => {
      const pending = openQueue.shift()
      if (pending === undefined) throw new Error('대기 중인 openAgentChat 없음')
      await act(async () => { pending.resolve(result) })
      await settle()
    },
    /** 사이드바에 그려진 에이전트 블록(그룹 안 + 섹션). */
    agents: () => all('[data-personal-agent]').map((element) => element.getAttribute('data-personal-agent')),
    sectionAgents: () => all('[data-personal-agent-section] [data-personal-agent]').map((element) => element.getAttribute('data-personal-agent')),
    agentScreen: () => {
      const page = q('[data-agent-chat-page]')
      return page === null ? null : (page.querySelector('[data-term-pane-box]')?.getAttribute('data-term-pane-box') ?? page.querySelector('[data-agent-talk]')?.getAttribute('data-agent-talk') ?? 'empty')
    },
    selected: () => q('[data-main-area-content] [data-term-pane-box].is-selected')?.getAttribute('data-term-pane-box') ?? null,
    profileName: () => q('[data-user-profile-name]')?.textContent ?? null,
    switchTo: async (id) => {
      if (q('[data-user-profile-popover]') === null) await click('[data-user-profile-toggle]')
      await click(`[data-user-profile-item="${id}"]`)
    },
    typeName: async (value) => {
      const input = q('[data-user-profile-new-input]')
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set
      await act(async () => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) })
    },
    menu: async (agentId, action) => {
      await click(`[data-agent-menu-toggle="${agentId}"]`)
      await click(`[data-agent-menu] [data-menu-action="${action}"]`)
    },
    callNamesSince: (from) => [...new Set(rec.calls.slice(from).map((entry) => entry[0]))].sort(),
  }
  await app.settle()
  return app
}

/**
 * R1-claude-1 — 「안 들어감」 과 「들어갔다 곧바로 나감」 을 가르는 원천: `from` 뒤 그 pane 을 향한 화면 진입 호출(`selectPane`·`agentTalkSubscribe`·`repaintPane`).
 * 최종 화면만 보면 들어갔다 `useHiddenAgentExit` 가 바로 나간 경우도 null 이다.
 */
const ENTRY_CALLS = ['selectPane', 'agentTalkSubscribe', 'repaintPane']
const entryCalls = (app, { from, paneId }) => app.rec.calls.slice(from).filter((entry) => ENTRY_CALLS.includes(entry[0]) && entry[1]?.paneId === paneId).map((entry) => entry[0])
const opened = (agentId, n = 2) => ({ kind: 'opened', agentId, workspaceId: `wk-${agentId}`, tabId: `t-${agentId}-${n}`, paneId: `p-${agentId}-${n}`, createdWorkspace: false })
const withChat = (agentHomes, agentId) => agentHomes.map((row) => (row.agentId === agentId ? agentHome(agentId, { chats: 2 }) : row))

describe('A3 섹션 거르기 — App 배선', () => {
  it('프로필마다 그려진 에이전트 = 기대 집합 · 숨은 에이전트의 행·대화 행·끝난 대화 행 DOM 0', async () => {
    const retainedAgents = [{ paneId: 'r-ky', workspaceId: 'wk-ky', cwd: '/agents/ky', title: '끝난 일', agent: 'claude', endedAt: T0 }]
    const app = await mount({ retainedAgents })
    expect(app.q('[data-render-error]')).toBeNull()
    expect(app.agents()).toEqual(['default', 'kx', 'kz'])
    for (const selector of ['[data-personal-agent-row="ky"]', '[data-agent-chat-row="t-ky"]', '[data-agent-retained-row="r-ky"]', '[data-agent-new-chat="ky"]']) expect(app.q(selector), selector).toBeNull()
    await app.switchTo('work')
    expect(app.agents()).toEqual(['default', 'ky', 'kz'])
    expect(app.q('[data-personal-agent-row="kx"]')).toBeNull()
    expect(app.q('[data-agent-chat-row="t-kx"]')).toBeNull()
    expect(app.q('[data-agent-retained-row="r-ky"]')).not.toBeNull()
  })
  it('기본 에이전트를 「회사」 에 지정해도 같은 규칙(고정 default 기준이 아니다)', async () => {
    const app = await mount({ prefsExtra: { userProfileAgents: { ...OWNERS, default: 'work' } } })
    expect(app.agents()).toEqual(['kx', 'kz'])
    await app.switchTo('work')
    expect(app.agents()).toEqual(['default', 'ky', 'kz'])
  })
  it('칸이 없는 ui-prefs — 모든 에이전트가 모든 프로필에(지금과 같음)', async () => {
    const app = await mount({ prefsExtra: {} })
    expect(app.agents()).toEqual(['default', 'kx', 'ky', 'kz'])
    await app.switchTo('work')
    expect(app.agents()).toEqual(['default', 'kx', 'ky', 'kz'])
    expect(app.rec.of('setUiPrefs').filter((patch) => 'userProfileAgents' in patch || 'repoGroupAgents' in patch)).toEqual([])
  })
})

describe('A7 프로필 삭제 확인', () => {
  const openDelete = async (app, id) => {
    await app.click('[data-user-profile-toggle]')
    await app.click('[data-user-profile-settings]')
    await app.click(`[data-user-profile-delete="${id}"]`)
  }
  it('지정 에이전트가 있으면 「에이전트 N개도 「<목적지>」 로 옮깁니다」 한 줄 · 삭제 뒤 그 에이전트가 활성 프로필에 보인다', async () => {
    const app = await mount({ prefsExtra: { userProfileAgents: { ...OWNERS, kz: 'work', gone: 'work' } } })
    await openDelete(app, 'work')
    // 목록에 없는 id(gone)의 지정은 세지 않는다.
    expect(app.q('[data-user-profile-delete-agents="work"]')?.textContent).toBe('에이전트 2개도 「개인」 로 옮깁니다.')
    await app.click('[data-user-profile-delete-yes="work"]')
    expect(app.rec.of('setUiPrefs').filter((patch) => 'userProfileAgents' in patch).at(-1)).toEqual({ userProfileAgents: { kx: 'home', ky: 'home', kz: 'home', gone: 'home' } })
    await app.click('[data-settings-back]')
    expect(app.agents()).toEqual(['default', 'kx', 'ky', 'kz'])
  })
  it('지정 에이전트가 0 이면 줄 없음', async () => {
    const app = await mount({ prefsExtra: { userProfileAgents: { kx: 'home' } } })
    await openDelete(app, 'work')
    expect(app.q('[data-user-profile-delete-confirm="work"]')).not.toBeNull()
    expect(app.q('[data-user-profile-delete-agents="work"]')).toBeNull()
  })
})

describe('A9 알림·배지 그대로', () => {
  const waiting = { agentStatus: 'blocked', agentState: recordAgentTransition({ previousStatus: 'working', previousState: emptyAgentState(T0 - 1000), nextStatus: 'blocked', blockedReason: 'question', observedAt: T0, observedVia: 'event' }) }
  const read = (app) => ({ inbox: app.q('[data-inbox-count], [data-inbox-badge]')?.textContent ?? null, badge: app.q('[data-user-profile-badge]')?.textContent ?? null, notify: app.rec.of('desktopNotify').length })
  it('숨은 에이전트에 끝난·막힌 대화가 있어도 받은 함 줄·프로필 버튼 배지 수가 같다', async () => {
    const repos = [repoRow({ root: '/repo/a', ws: 'wa', paneId: 'pa', focused: true }), repoRow({ root: '/repo/c', ws: 'wc', paneId: 'pc', paneExtra: waiting })]
    const plain = await mount({ repos })
    const before = read(plain)
    const busy = await mount({ repos, agentHomes: [agentHome('default'), agentHome('kx'), agentHome('ky', { status: 'done' }), agentHome('kz')], retainedAgents: [{ paneId: 'r-ky', workspaceId: 'wk-ky', cwd: '/agents/ky', title: '끝', agent: 'claude', endedAt: T0 }] })
    expect(read(busy)).toEqual(before)
    expect(before.badge).toBe('1')
  })
})

describe('A10 상태 표 — 보던·열려는 에이전트가 숨는 경우', () => {
  const enter = async (app, agentId) => {
    await app.click(`[data-agent-chat-row="t-${agentId}"]`)
    expect(app.agentScreen()).toBe(`p-${agentId}`)
  }
  it('1 전환 — 새 프로필에서 보이는(지정 없는) 에이전트면 화면 유지', async () => {
    const app = await mount()
    await enter(app, 'kz')
    await app.switchTo('work')
    expect(app.agentScreen()).toBe('p-kz')
  })
  it('1 전환 — 새 프로필 지정 에이전트로 가는 쪽은 그 프로필에서 보인다(유지)', async () => {
    const app = await mount({ profiles: { ...PROFILES, activeUserProfileId: 'work' } })
    await enter(app, 'ky')
    await app.switchTo('work')
    expect(app.agentScreen()).toBe('p-ky')
  })
  it('2 전환 — 새 프로필에서 숨으면 나감 → 도착 프로필 자동 승격(CORR-57)', async () => {
    const app = await mount()
    await enter(app, 'kx')
    await app.switchTo('work')
    expect(app.profileName()).toBe('회사')
    expect(app.agentScreen()).toBeNull()
    expect(app.selected()).toBe('pc')
    expect(app.rec.of('selectPane').at(-1)?.paneId).toBe('pc')
  })
  it('2 전환 — 돌아오면 기억 카드 복원(나간 뒤 카드 규칙이 CORR-57 그대로)', async () => {
    const app = await mount()
    expect(app.selected()).toBe('pa')
    await enter(app, 'kx')
    await app.switchTo('work')
    await app.switchTo('home')
    expect(app.selected()).toBe('pa')
    expect(app.agentScreen()).toBeNull()
  })
  it('3 보던 에이전트를 메뉴로 다른 프로필에 지정 → 숨음 → 나감', async () => {
    const app = await mount()
    await enter(app, 'kz')
    await app.menu('kz', 'profile:work')
    expect(app.agentScreen()).toBeNull()
    expect(app.agents()).not.toContain('kz')
    expect(app.selected()).toBe('pa')
  })
  it('4 보던 에이전트를 「모든 프로필」·지금 프로필에 지정 → 유지', async () => {
    const app = await mount()
    await enter(app, 'kx')
    await app.menu('kx', 'profile-all')
    expect(app.agentScreen()).toBe('p-kx')
    await app.menu('kx', 'profile:home')
    expect(app.agentScreen()).toBe('p-kx')
  })
  it('5 새 프로필 만들기(즉시 전환) — 지정 있는 에이전트는 숨어 나감, 지정 없는 에이전트는 유지', async () => {
    const assigned = await mount()
    await enter(assigned, 'kx')
    await assigned.click('[data-user-profile-toggle]')
    await assigned.click('[data-user-profile-new]')
    await assigned.typeName('기타')
    await assigned.key({ key: 'Enter' })
    expect(assigned.profileName()).toBe('기타')
    expect(assigned.agentScreen()).toBeNull()
    const free = await mount()
    await enter(free, 'kz')
    await free.click('[data-user-profile-toggle]')
    await free.click('[data-user-profile-new]')
    await free.typeName('기타')
    await free.key({ key: 'Enter' })
    expect(free.profileName()).toBe('기타')
    expect(free.agentScreen()).toBe('p-kz')
  })
  it('6 활성 프로필 삭제 — 그 프로필 지정 에이전트는 삭제 뒤 활성으로 옮겨져 보임 → 유지', async () => {
    const app = await mount({ profiles: { ...PROFILES, activeUserProfileId: 'work' } })
    await enter(app, 'ky')
    await app.click('[data-user-profile-toggle]')
    await app.click('[data-user-profile-settings]')
    await app.click('[data-user-profile-delete="work"]')
    await app.click('[data-user-profile-delete-yes="work"]')
    await app.click('[data-settings-back]')
    expect(app.profileName()).toBe('개인')
    expect(app.agentScreen()).toBe('p-ky')
    expect(app.agents()).toContain('ky')
  })
  it('7 「새 대화」 요청 → 응답 전 전환으로 그 에이전트 숨음 → 응답: 들어가지 않는다(대화는 남고, 돌아가면 행이 보인다)', async () => {
    const app = await mount()
    await app.click('[data-agent-new-chat="kx"]')
    await app.switchTo('work')
    const from = app.rec.calls.length
    await app.answer(opened('kx'))
    await app.push({ agentHomes: withChat(app.state.agentHomes, 'kx') })
    expect(app.agentScreen()).toBeNull()
    expect(entryCalls(app, { from, paneId: 'p-kx-2' })).toEqual([])
    expect(app.q('[data-agent-chat-row="t-kx-2"]')).toBeNull()
    await app.switchTo('home')
    expect(app.agentScreen()).toBeNull()
    expect(entryCalls(app, { from, paneId: 'p-kx-2' })).toEqual([])
    expect(app.q('[data-agent-chat-row="t-kx-2"]')).not.toBeNull()
  })
  it('7 응답이 먼저 오고 pane 도착 전 숨어도 같은 규칙(적용 시점 판정)', async () => {
    const app = await mount()
    await app.click('[data-agent-new-chat="kx"]')
    const from = app.rec.calls.length
    await app.answer(opened('kx'))
    await app.switchTo('work')
    await app.push({ agentHomes: withChat(app.state.agentHomes, 'kx') })
    expect(app.agentScreen()).toBeNull()
    expect(entryCalls(app, { from, paneId: 'p-kx-2' })).toEqual([])
  })
  // 8행 — 기준 기대 「들어간다(base 동작)」 와 base 가 어긋난다: 프로필 전환이 카드를 고르면(자동 승격·기억 카드 복원 → selectPane) CORR-47 S3 목적지 표지가
  // 올라 base 도 응답을 버린다. 기준 보강 1(코디 승인 2026-12-26 — 01-criteria 이력)로 8a·8b·8c 로 판정한다.
  it('8a 카드를 고르는 전환(열린 카드) — 지정한 에이전트도 지정 없는 에이전트(CORR-60 판정 무개입 = base 대조)와 같이 들어가지 않는다', async () => {
    const scene = async (prefsExtra) => {
      const app = await mount({ prefsExtra })
      await app.click('[data-agent-new-chat="kx"]')
      await app.switchTo('work')
      await app.switchTo('home')
      await app.answer(opened('kx'))
      await app.push({ agentHomes: withChat(app.state.agentHomes, 'kx') })
      return { screen: app.agentScreen(), selects: app.rec.of('selectPane').map((input) => input.paneId) }
    }
    const assigned = await scene({ userProfileAgents: OWNERS })
    const base = await scene({})
    expect(base).toEqual({ screen: null, selects: ['pa', 'pc', 'pa'] })
    expect(assigned).toEqual(base)
  })
  it('8b 카드를 고르지 않는 전환(카드가 모두 닫힘) — 돌아온 뒤 응답이면 들어간다(적용 시점에 보인다)', async () => {
    const closed = (repo) => ({ ...repo, worktrees: repo.worktrees.map((worktree) => ({ ...worktree, workspace: null, openWorkspaceId: null })) })
    const app = await mount({ repos: REPOS().map(closed) })
    // 전제(묶음 코디 조건) — 이 전환은 카드를 고르지 않는다: 시작부터 활성 카드 없음, 전환 전후 selectPane 0회·활성 카드 없음·카드 열기 요청 0.
    expect(app.selected()).toBeNull()
    await app.click('[data-agent-new-chat="kx"]')
    const before = app.rec.calls.length
    await app.switchTo('work')
    expect(app.selected()).toBeNull()
    await app.switchTo('home')
    expect(app.selected()).toBeNull()
    const during = app.rec.calls.slice(before).map((entry) => entry[0])
    expect(during.filter((name) => name === 'selectPane' || name === 'openWorktree' || name === 'activateWorkspace')).toEqual([])
    // 결과 — 돌아온 뒤 응답이면 들어간다(그때 고르는 pane 은 에이전트 pane 하나).
    const from = app.rec.calls.length
    await app.answer(opened('kx'))
    await app.push({ agentHomes: withChat(app.state.agentHomes, 'kx') })
    expect(app.rec.of('selectPane').map((input) => input.paneId)).toEqual(['p-kx-2'])
    expect(app.agentScreen()).toBe('p-kx-2')
    // 원천 장치의 양성 대조 — 들어가면 그 pane 진입 호출이 잡힌다(7·8c 의 「0회」 가 비어 있는 장치가 아니다).
    expect(entryCalls(app, { from, paneId: 'p-kx-2' })).toContain('selectPane')
  })
  it('8c 카드를 고르지 않는 전환에서 숨은 채 응답 — 들어가지 않는다(7행과 같은 판정, 8b 의 대조)', async () => {
    const closed = (repo) => ({ ...repo, worktrees: repo.worktrees.map((worktree) => ({ ...worktree, workspace: null, openWorkspaceId: null })) })
    const app = await mount({ repos: REPOS().map(closed) })
    await app.click('[data-agent-new-chat="kx"]')
    await app.switchTo('work')
    const from = app.rec.calls.length
    await app.answer(opened('kx'))
    await app.push({ agentHomes: withChat(app.state.agentHomes, 'kx') })
    expect(app.agentScreen()).toBeNull()
    expect(entryCalls(app, { from, paneId: 'p-kx-2' })).toEqual([])
  })
  it('8 양성 대조 — 전환 없이 응답이 오면 들어간다', async () => {
    const app = await mount()
    await app.click('[data-agent-new-chat="kx"]')
    await app.answer(opened('kx'))
    await app.push({ agentHomes: withChat(app.state.agentHomes, 'kx') })
    expect(app.agentScreen()).toBe('p-kx-2')
  })
  it('9 (App 배선) 저장을 읽기 전엔 부트 화면 — 에이전트 섹션·대화 행이 없어 읽기 전 에이전트 화면이 생기지 않는다 · 읽은 뒤 판정이 선다', async () => {
    // 읽기 전 진입 → 읽은 뒤 숨음 장면 자체는 판정 훅(`useHiddenAgentExit`)을 실제 훅들과 이어 `hooks/useHiddenAgentExit.test.mjs` 에서 돈다.
    const app = await mount({ prefsDelay: true, profiles: { ...PROFILES, activeUserProfileId: 'work' } })
    expect(app.q('.boot')).not.toBeNull()
    expect(app.q('[data-personal-agent-section]')).toBeNull()
    expect(app.q('[data-agent-chat-row]')).toBeNull()
    await app.releasePrefs()
    expect(app.profileName()).toBe('회사')
    expect(app.agents()).toEqual(['default', 'ky', 'kz'])
  })
  it('10 숨지 않는 조작(그룹 옮기기·빼기·접기·다른 에이전트 지정) → 유지 · 활성 카드·선택 pane 변화 0 · 부르는 IPC 는 setUiPrefs 뿐(A13)', async () => {
    const app = await mount({ profiles: { ...PROFILES, activeUserProfileId: 'work' }, prefsExtra: { userProfileAgents: { ...OWNERS, kz: 'work' }, repoGroupList: [{ id: 'g1', profileId: 'work', name: '묶음' }, { id: 'g2', profileId: 'work', name: '사이드' }], repoGroupMembers: { '/repo/c': 'g1' }, collapsedRepoGroups: [] } })
    // g2 는 멤버가 없어 정리로 없어진다(Q③) — 「묶음」 하나로 시작.
    await enter(app, 'ky')
    const selectedBefore = app.selected()
    const selects = app.rec.of('selectPane').length
    const from = app.rec.calls.length
    await app.menu('ky', 'group:g1')
    expect(app.all('[data-repo-group-agents="g1"] [data-personal-agent]').map((element) => element.getAttribute('data-personal-agent'))).toEqual(['ky'])
    await app.menu('kz', 'group:g1')
    await app.click('[data-repo-group-toggle="g1"]')
    expect(app.q('[data-personal-agent="ky"]')).toBeNull()
    expect(app.agentScreen()).toBe('p-ky')
    await app.click('[data-repo-group-toggle="g1"]')
    await app.menu('ky', 'group-leave')
    await app.menu('default', 'profile:work')
    expect(app.agentScreen()).toBe('p-ky')
    expect(app.selected()).toBe(selectedBefore)
    expect(app.rec.of('selectPane').length).toBe(selects)
    // A13 — 이 조작 동안 부른 window.corral 메서드.
    const names = app.callNamesSince(from).filter((name) => name !== 'syncTermGroups' && name !== 'reportRendered')
    expect(names).toEqual(['setUiPrefs'])
    // A12② — 폰이 읽는 칸을 쓰지 않는다.
    for (const patch of app.rec.calls.slice(from).filter((entry) => entry[0] === 'setUiPrefs').map((entry) => entry[1]))
      for (const banned of ['manualRepoOrder', 'manualWorktreeOrder', 'manualFlatOrder', 'collapsedRepos']) expect(banned in patch, banned).toBe(false)
  })
})

describe('D9 보관 — 성공 응답에서만 정리', () => {
  it('그룹 안 에이전트 보관 → 확인 → 그 id 의 소속·지정 patch · 확인 창은 하나', async () => {
    const app = await mount({ profiles: { ...PROFILES, activeUserProfileId: 'work' }, prefsExtra: { userProfileAgents: OWNERS, repoGroupList: [{ id: 'g1', profileId: 'work', name: '묶음' }], repoGroupMembers: { '/repo/c': 'g1' }, repoGroupAgents: { ky: 'g1' }, collapsedRepoGroups: [] } })
    expect(app.all('[data-repo-group-agents="g1"] [data-personal-agent]').map((element) => element.getAttribute('data-personal-agent'))).toEqual(['ky'])
    await app.click('[data-agent-archive="ky"]')
    expect(document.querySelectorAll('[data-agent-archive-confirm]').length).toBe(1)
    await app.click('[data-agent-archive-ok]')
    expect(app.rec.of('archiveAgent')).toEqual([{ agentId: 'ky' }])
    const patches = app.rec.of('setUiPrefs')
    expect(patches.filter((patch) => 'repoGroupAgents' in patch).at(-1)).toEqual({ repoGroupAgents: {} })
    expect(patches.filter((patch) => 'userProfileAgents' in patch).at(-1)).toEqual({ userProfileAgents: { kx: 'home' } })
  })
  it('목록에서 빠지기만 하면(보관 아님) 지정·소속을 지우지 않는다', async () => {
    const app = await mount({ profiles: { ...PROFILES, activeUserProfileId: 'work' }, prefsExtra: { userProfileAgents: OWNERS, repoGroupList: [{ id: 'g1', profileId: 'work', name: '묶음' }], repoGroupMembers: { '/repo/c': 'g1' }, repoGroupAgents: { ky: 'g1' }, collapsedRepoGroups: [] } })
    await app.push({ agentHomes: [agentHome('default')] })
    await app.push({ agentHomes: AGENTS() })
    expect(app.rec.of('setUiPrefs').filter((patch) => 'repoGroupAgents' in patch || 'userProfileAgents' in patch)).toEqual([])
    expect(app.all('[data-repo-group-agents="g1"] [data-personal-agent]').map((element) => element.getAttribute('data-personal-agent'))).toEqual(['ky'])
  })
})

describe('A1③ 재기동 모사 — App 이 쓴 ui-prefs 로 다시 띄우면 지정·소속 그대로', () => {
  it('메뉴로 지정·그룹 → 저장 patch 를 실제 UiPrefsStore 에 적용 → 새 App 이 같은 화면', async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'c60-restart-'))
    cleanups.push(() => fs.rmSync(folder, { recursive: true, force: true }))
    const groupPrefs = { repoGroupList: [{ id: 'g1', profileId: 'work', name: '묶음' }], repoGroupMembers: { '/repo/c': 'g1' }, collapsedRepoGroups: [] }
    // 파일에 먼저 둔다 — 두 App 이 같은 파일을 읽는다(첫 App 의 쓰기는 patch 로만 온다).
    const seed = new UiPrefsStore(folder)
    seed.load()
    seed.update({ ...PROFILES, activeUserProfileId: 'work', ...groupPrefs })
    const first = await mount({ folder, profiles: null, prefsExtra: seed.get() })
    await first.menu('kz', 'profile:work')
    await first.menu('kz', 'group:g1')
    const store = new UiPrefsStore(folder)
    store.load()
    for (const patch of first.rec.of('setUiPrefs')) store.update(patch)
    const saved = new UiPrefsStore(folder)
    saved.load()
    const prefs = saved.get()
    expect(prefs.userProfileAgents).toEqual({ kz: 'work' })
    expect(prefs.repoGroupAgents).toEqual({ kz: 'g1' })
    const second = await mount({ folder, profiles: null, prefsExtra: prefs })
    expect(second.all('[data-repo-group-agents="g1"] [data-personal-agent]').map((element) => element.getAttribute('data-personal-agent'))).toEqual(['kz'])
    await second.switchTo('home')
    expect(second.agents()).not.toContain('kz')
  })
})

describe('R2-claude-2 — App 배선: 레포 「새 그룹으로」 기본 이름이 에이전트가 살리는 그룹과 겹치지 않는다', () => {
  it('「개인」 그룹 「a 그룹」(레포 a + 에이전트 kx) — 레포 a 의 「새 그룹으로」 기본 이름은 「a 그룹 2」 · Enter 로 만들어진다(거절 없음)', async () => {
    const app = await mount({ prefsExtra: { userProfileAgents: OWNERS, repoGroupList: [{ id: 'g1', profileId: 'home', name: 'a 그룹' }], repoGroupMembers: { '/repo/a': 'g1' }, repoGroupAgents: { kx: 'g1' }, collapsedRepoGroups: [] } })
    expect(app.all('[data-repo-group-agents="g1"] [data-personal-agent]').map((element) => element.getAttribute('data-personal-agent'))).toEqual(['kx'])
    await app.click('[data-repo-menu-toggle="/repo/a"]')
    await app.click('[data-repo-menu-group-new="/repo/a"]')
    const input = app.q('[data-repo-group-draft="/repo/a"] [data-repo-group-name-input]')
    expect(input?.value).toBe('a 그룹 2')
    await act(async () => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    await app.settle()
    expect(app.q('[data-repo-group-draft]')).toBeNull()
    expect(app.q('[data-repo-group-name-error]')).toBeNull()
    const names = app.all('[data-repo-group-name]').map((element) => element.textContent)
    expect(names).toEqual(expect.arrayContaining(['a 그룹', 'a 그룹 2']))
  })
})
