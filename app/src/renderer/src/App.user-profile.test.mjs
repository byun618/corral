// @vitest-environment happy-dom
/* global window, document, HTMLElement, requestAnimationFrame, setTimeout, KeyboardEvent, MouseEvent, Event, navigator, process */
// CORR-57 사용자 프로필 — 실제 App 마운트(xterm 만 가짜 — App.personal-agent.test.mjs 와 같은 걸음).
// 판정은 DOM 과 원천(가짜 `window.corral` 호출 기록 — setUiPrefs·selectPane·desktopNotify·…, `navigator.setAppBadge` 인자)에서 읽는다.
// 합성 state = 레포 셋(지어낸 경로): /repo/a(워크스페이스 wa·pane pa) · /repo/b(wb·pb) · /repo/c(wc·pc, herdr focused).
// 프로필: 「개인」(home — a·b) · 「회사」(work — c), 활성 「개인」. 목적지 표: corral-specs CORR-57 raw/claude/destination-table.md.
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
// 수정 r1 — 작업 화면·세션 히스토리·사이드바 끌어 옮기기는 실제 컴포넌트를 그대로 그리고, App 이 넘긴 콜백만 잡아 둔다(R1-1·C15 드래그).
// 그 화면을 끝까지 몰지 않고 App 의 입구(같은 콜백)를 부르는 것이다 — 화면 안 클릭이 그 콜백을 부른다는 것은 각 컴포넌트 시험이 본다.
const captured = vi.hoisted(() => ({ tasks: null, sessions: null, reorder: null }))
vi.mock('./components/TasksPage.js', async (importOriginal) => {
  const real = await importOriginal()
  const { createElement: h } = await import('react')
  return { ...real, TasksPage: (props) => { captured.tasks = props; return h(real.TasksPage, props) } }
})
vi.mock('./components/SessionHistoryView.js', async (importOriginal) => {
  const real = await importOriginal()
  const { createElement: h } = await import('react')
  return { ...real, SessionHistoryView: (props) => { captured.sessions = props; return h(real.SessionHistoryView, props) } }
})
vi.mock('./hooks/useSidebarReorder.js', async (importOriginal) => {
  const real = await importOriginal()
  return { ...real, useSidebarReorder: (input) => { captured.reorder = input; return real.useSidebarReorder(input) } }
})
const { App } = await import('./App.js')
const { activatePaneLink } = await import('./terminal-pane-links.js')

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
const tab = (tabId, workspaceId, panes) => ({ tabId, workspaceId, label: '', number: 1, order: 0, agentStatus: 'idle', focused: true, panes, digest: EMPTY_SESSION_DIGEST })
const gitStatus = (branch) => ({ branch, upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, dirty: false })
/** 레포 하나 — worktree 하나(주 체크아웃), `ws` 가 null 이면 닫힌 카드. */
const repoRow = ({ root, ws, paneId, focused = false, paneExtra = {}, extraWorktrees = [] }) => ({
  root, name: root.split('/').at(-1), error: null,
  worktrees: [
    {
      path: root, branch: 'main', isLinked: false, openWorkspaceId: ws, gitStatus: gitStatus('main'), displayName: null, comment: null, parentPath: null,
      workspace: ws === null ? null : { workspaceId: ws, label: 'main', number: 1, agentStatus: 'idle', focused, tabs: [tab(`t-${ws}`, ws, [pane(paneId, `t-${ws}`, ws, paneExtra)])] },
    },
    ...extraWorktrees,
  ],
})
const linked = ({ root, path: worktreePath, ws, paneId, focused = false }) => ({
  path: worktreePath, branch: worktreePath.split('/').at(-1), isLinked: true, openWorkspaceId: ws, gitStatus: gitStatus('x'), displayName: null, comment: null, parentPath: root,
  workspace: ws === null ? null : { workspaceId: ws, label: 'x', number: 2, agentStatus: 'idle', focused, tabs: [tab(`t-${ws}`, ws, [pane(paneId, `t-${ws}`, ws)])] },
})
const REPOS = () => [repoRow({ root: '/repo/a', ws: 'wa', paneId: 'pa' }), repoRow({ root: '/repo/b', ws: 'wb', paneId: 'pb' }), repoRow({ root: '/repo/c', ws: 'wc', paneId: 'pc', focused: true })]
const PROFILES = { userProfiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }], activeUserProfileId: 'home', userProfileRepos: { '/repo/a': 'home', '/repo/b': 'home', '/repo/c': 'work' } }

function recorder() {
  const calls = []
  const of = (name) => calls.filter((entry) => entry[0] === name).map((entry) => entry[1])
  return { calls, of }
}

async function mount({ repos = REPOS(), profiles = PROFILES, prefsExtra = {}, agentHomes = [], prefsDelay = null, focus = false, registry = null, browse = ['/repo/d'], alreadyRegistered = [], openResponse = null, createResponse = null } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'c57-app-'))
  const store = new KeybindingStore(folder)
  store.load()
  const base = new UiPrefsStore(folder).get()
  const prefs = { ...base, sidebarCollapsed: false, ...(profiles ?? {}), ...prefsExtra }
  let state = {
    revision: 1, sessions: [], sessionsError: null, selectedSession: null, sessionNote: null, link: { phase: 'live' }, backend: { kind: 'ok' },
    registry: { file: path.join(folder, 'registry'), roots: repos.map((repo) => repo.root), lastError: null, ...(registry ?? {}) }, registryGeneration: 0,
    repos,
    terminal: { paneId: null, phase: 'idle', cols: null, rows: null, lastError: null, mouseReporting: false }, terminalGroups: [], integrations: [],
    retainedAgents: [], diagnostics: false, home: folder, orchestrationLineage: { state: 'ready', entries: [] }, herdrTabIds: null,
    agentHomes,
  }
  const rec = recorder()
  const listeners = { reveal: [], state: [], focus: [], notify: [] }
  const badges = []
  const on = (list) => (listener) => { list.push(listener); return () => { list.splice(list.indexOf(listener), 1) } }
  // 여러 훅이 getUiPrefs 를 부른다 — 기다리는 것을 전부 모아 한 번에 푼다.
  const pendingPrefs = []
  const api = {
    getState: async () => state,
    getUiPrefs: () => (prefsDelay === null ? Promise.resolve(prefs) : new Promise((resolve) => { pendingPrefs.push(() => resolve(prefs)) })),
    getKeybindings: async () => store.get(),
    onRevealPane: on(listeners.reveal),
    onState: on(listeners.state),
    onTerminalFocus: on(listeners.focus),
    onDesktopNotifyEvent: on(listeners.notify),
    // `openResponse` — 열기 응답을 시험이 정한다(수정 r2 관찰 1 — 지연 응답). 없으면 거절.
    openWorktree: async (input) => { rec.calls.push(['openWorktree', input]); return openResponse === null ? { ok: false, error: 'fake open refused', rejection: null, deduped: false } : openResponse(input) },
    createRow: async (input) => { rec.calls.push(['createRow', input]); return { ok: false, error: 'fake create refused' } },
    // `createResponse` — 워크트리 만들기 응답을 시험이 정한다(R4-claude-3). 없으면 거절.
    createWorktree: async (input) => (createResponse === null ? { ok: false, workspaceId: null, error: 'fake create refused', rejection: null } : createResponse(input)),
    browseForRepos: async () => { rec.calls.push(['browseForRepos', null]); return { canceled: false, added: browse, alreadyRegistered, message: alreadyRegistered.length > 0 ? `${alreadyRegistered.length}개는 이미 있었다` : null } },
    removeRepo: async (root) => { rec.calls.push(['removeRepo', root]); return { ok: true, registryGeneration: 1 } },
    readFile: async () => ({ ok: true, kind: 'binary', size: 1, bytesRead: 1, stamp: 's0' }),
    explorerList: async (input) => ({ ok: true, dir: input.rel, real: input.rel, id: 'd0', stamp: 's0', entries: [] }),
    fileList: async (input) => ({ ok: true, root: input.root, includeIgnored: input.includeIgnored, paths: '', truncated: false, ms: 1 }),
  }
  const record = (key) => (...args) => { rec.calls.push([key, args[0]]); return Promise.resolve(null) }
  const syncRecord = (key) => (...args) => { rec.calls.push([key, args[0]]) }
  Reflect.set(window, 'corral', new Proxy(api, {
    get: (target, key) => {
      if (typeof key === 'string' && key in target) return (...args) => { if (!String(key).startsWith('on') && !String(key).startsWith('get')) rec.calls.push([key, args[0]]); return target[key](...args) }
      if (String(key).startsWith('on')) return () => () => {}
      if (key === 'syncTermGroups' || key === 'setUiPrefs' || key === 'desktopNotify' || key === 'notifyLog' || key === 'phoneNotify' || key === 'reportRendered') return syncRecord(String(key))
      return record(String(key))
    },
  }))
  Reflect.set(navigator, 'setAppBadge', async (count) => { badges.push(count) })
  Reflect.set(navigator, 'clearAppBadge', async () => { badges.push(null) })
  resetSettingsStoreForTest(null)
  document.hasFocus = () => focus
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => { root.render(createElement(Boundary, null, createElement(App))) })
  await act(async () => {})
  cleanups.push(() => { act(() => root.unmount()); host.remove(); fs.rmSync(folder, { recursive: true, force: true }) })
  const q = (selector) => host.querySelector(selector)
  const all = (selector) => [...host.querySelectorAll(selector)]
  const frame = () => act(async () => { await new Promise((resolve) => requestAnimationFrame(() => resolve(null))) })
  const settle = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) }); await frame() }
  const click = async (selector) => {
    const element = typeof selector === 'string' ? q(selector) : selector
    if (element === null) throw new Error(`없음: ${selector}`)
    await act(async () => { element.click() })
    await settle()
  }
  const app = {
    q, all, click, settle, rec, badges,
    get state() { return state },
    releasePrefs: async () => { await act(async () => { for (const release of pendingPrefs.splice(0)) release() }); await settle() },
    push: async (patch) => {
      state = { ...state, revision: state.revision + 1, ...patch }
      await act(async () => { for (const listener of listeners.state) listener(state) })
      await settle()
    },
    /** act 없이 상태만 흘린다 — 같은 act 안에서 다른 사건과 순서를 짤 때(R1-4). */
    emitState: (patch) => {
      state = { ...state, revision: state.revision + 1, ...patch }
      for (const listener of listeners.state) listener(state)
    },
    reveal: async (paneId) => { await act(async () => { for (const listener of listeners.reveal) listener(paneId) }); await settle() },
    terminalFocus: async (paneId) => { await act(async () => { for (const listener of listeners.focus) listener({ id: 'tf1', paneId, deadlineAt: Date.now() + 5000 }) }); await settle() },
    notifyEvent: async (event) => { await act(async () => { for (const listener of listeners.notify) listener(event) }); await settle() },
    notifyClick: async (id) => { await act(async () => { for (const listener of listeners.notify) listener({ id, event: 'click' }) }); await settle() },
    key: async (init, target = null) => {
      await act(async () => { (target ?? document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })) })
      await settle()
    },
    /** 사이드바에 보이는 레포 root 목록(헤더 기준). */
    repos: () => all('[data-repo-list] [data-repo]').map((element) => element.getAttribute('data-repo')),
    cards: () => all('[data-repo-list] [data-worktree]').map((element) => element.getAttribute('data-worktree')),
    /** 활성 카드 = 메인 영역에 그려진 선택 pane(있으면). */
    selected: () => q('[data-main-area-content] [data-term-pane-box].is-selected')?.getAttribute('data-term-pane-box') ?? null,
    mainPanes: () => all('[data-main-area-content] [data-term-pane-box]').map((element) => element.getAttribute('data-term-pane-box')),
    profileName: () => q('[data-user-profile-name]')?.textContent ?? null,
    lastProfilePatch: () => rec.of('setUiPrefs').filter((patch) => 'activeUserProfileId' in patch).at(-1) ?? null,
    openPopover: async () => { await click('[data-user-profile-toggle]') },
    switchTo: async (id) => {
      if (q('[data-user-profile-popover]') === null) await click('[data-user-profile-toggle]')
      await click(`[data-user-profile-item="${id}"]`)
    },
    typeName: async (value) => {
      const input = q('[data-user-profile-new-input]')
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set
      await act(async () => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) })
    },
  }
  await app.settle()
  return app
}

/** 받은 함 「나를 기다림」 줄이 서는 pane — 질문 대기. */
const waitingPane = (at) => ({ agentStatus: 'blocked', agentState: recordAgentTransition({ previousStatus: 'working', previousState: emptyAgentState(at - 1000), nextStatus: 'blocked', blockedReason: 'question', observedAt: at, observedVia: 'event' }) })
const withRepo = (repos, root, patch) => repos.map((repo) => (repo.root === root ? patch(repo) : repo))
const setPane = (repo, extra) => ({ ...repo, worktrees: repo.worktrees.map((worktree, index) => (index !== 0 || worktree.workspace === null ? worktree : { ...worktree, workspace: { ...worktree.workspace, tabs: worktree.workspace.tabs.map((row) => ({ ...row, panes: row.panes.map((item) => ({ ...item, ...extra })) })) } })) })
const closeCard = (repo) => ({ ...repo, worktrees: repo.worktrees.map((worktree, index) => (index === 0 ? { ...worktree, workspace: null, openWorkspaceId: null } : worktree)) })

describe('C4 사이드바 거르기 · C5 일부', () => {
  it('C4① 「개인」 이면 a·b 만, 「회사」 로 바꾸면 c 만 — 숨은 레포의 헤더·카드·경로 DOM 0', async () => {
    const app = await mount()
    expect(app.q('[data-render-error]')).toBeNull()
    expect(app.repos()).toEqual(['/repo/a', '/repo/b'])
    expect(app.q('[data-repo-list]').innerHTML).not.toContain('/repo/c')
    await app.switchTo('work')
    expect(app.repos()).toEqual(['/repo/c'])
    expect(app.q('[data-repo-list]').innerHTML).not.toContain('/repo/a')
    expect(app.q('[data-repo-list]').innerHTML).not.toContain('/repo/b')
  })
  it('C4① groupBy none 도 보이는 카드만', async () => {
    const app = await mount({ prefsExtra: { sidebarGroupBy: 'none' } })
    expect(app.cards().sort()).toEqual(['/repo/a', '/repo/b'])
    await app.switchTo('work')
    expect(app.cards()).toEqual(['/repo/c'])
  })
  it('C4② 고정 카드도 숨은 레포 것은 안 보인다', async () => {
    const app = await mount({ prefsExtra: { pinnedWorktrees: ['/repo/c', '/repo/a'] } })
    const pinned = () => [...(app.q('[data-pinned-section]')?.querySelectorAll('[data-worktree]') ?? [])].map((element) => element.getAttribute('data-worktree'))
    expect(pinned()).toEqual(['/repo/a'])
    await app.switchTo('work')
    expect(pinned()).toEqual(['/repo/c'])
  })
  it('C4③ Projects 레포 필터 메뉴는 활성 프로필 레포만', async () => {
    const app = await mount({ repos: [...REPOS(), repoRow({ root: '/repo/e', ws: null, paneId: 'pe' })], profiles: { ...PROFILES, userProfileRepos: { ...PROFILES.userProfileRepos, '/repo/e': 'work' } } })
    const projects = () => [...document.querySelectorAll('[data-options-project]')].map((element) => element.getAttribute('data-options-project'))
    const open = async () => {
      await app.click('[data-sidebar-options]')
      await app.click('[data-submenu-trigger="projects"]')
    }
    await open()
    expect(projects()).toEqual(['/repo/a', '/repo/b'])
    await app.click('[data-sidebar-options]')
    await app.switchTo('work')
    await open()
    expect(projects()).toEqual(['/repo/c', '/repo/e'])
  })
  it('C4④ 프로필 거르기는 「필터」 가 아니다 — 필터 표시 0·「필터 지우기」 없음', async () => {
    const app = await mount()
    await app.switchTo('work')
    expect(app.q('[data-clear-filters]')).toBeNull()
    expect(app.q('[data-sidebar-options-badge]')).toBeNull()
    expect(app.q('[data-sidebar-options]')?.getAttribute('aria-label')).toBe('워크스페이스 옵션')
  })
  it('C4④ 「필터 지우기」 를 눌러도 활성 프로필 그대로 · 숨은 레포 root 가 필터에 남아도 보이는 목록에 영향 없음(E7)', async () => {
    // 「회사」 레포 c 만 고른 필터 — 「개인」 보기에서는 고른 레포가 없어 필터가 꺼진 셈이다.
    const app = await mount({ prefsExtra: { sidebarRepoFilter: ['/repo/c'] } })
    expect(app.repos()).toEqual(['/repo/a', '/repo/b'])
    expect(app.q('[data-clear-filters]')).toBeNull()
    expect(app.q('[data-sidebar-options-badge]')).toBeNull()
    // 「회사」 로 가면 그 필터가 보이는 레포 c 를 고른 것이라 배지 1.
    await app.switchTo('work')
    expect(app.q('[data-sidebar-options-badge]')?.textContent).toBe('1')
    // 「회사」 에서 b 를 고른 필터(숨은 레포) + 기본 브랜치 숨김 → 목록이 비면 「필터 지우기」 — 눌러도 프로필은 그대로.
    const app2 = await mount({ prefsExtra: { sidebarHideDefaultBranch: true } })
    await app2.switchTo('work')
    expect(app2.q('[data-clear-filters]')).not.toBeNull()
    await app2.click('[data-clear-filters]')
    expect(app2.profileName()).toBe('회사')
    expect(app2.repos()).toEqual(['/repo/c'])
  })
  it('C4⑤ 수동 순서 — 보이는 레포끼리 순서가 저장 순서의 부분열(「개인」·「회사」 두 보기)', async () => {
    const repos = [...REPOS(), repoRow({ root: '/repo/e', ws: null, paneId: 'pe' })]
    const profiles = { ...PROFILES, userProfileRepos: { ...PROFILES.userProfileRepos, '/repo/e': 'work' } }
    const app = await mount({ repos, profiles, prefsExtra: { sidebarProjectOrderBy: 'manual', manualRepoOrder: ['/repo/e', '/repo/b', '/repo/c', '/repo/a'] } })
    expect(app.repos()).toEqual(['/repo/b', '/repo/a'])
    await app.switchTo('work')
    expect(app.repos()).toEqual(['/repo/e', '/repo/c'])
  })
  it('C3② 빈 프로필 — 「이 프로필에 레포 없음」 + 레포 추가 진입(등록 0 문구와 다름)', async () => {
    const app = await mount()
    await app.openPopover()
    await app.click('[data-user-profile-new]')
    await app.typeName('기타')
    await app.key({ key: 'Enter' })
    expect(app.q('[data-empty-profile]')?.textContent).toContain('이 프로필에 레포가 없습니다')
    expect(app.q('[data-empty]')).toBeNull()
    expect(app.q('[data-add-repo-modal]')).toBeNull()
    await app.click('[data-empty-profile-add]')
    expect(document.querySelector('[data-add-repo-modal]')).not.toBeNull()
    expect(document.querySelector('[data-add-repo-modal] [data-browse-folder]')).not.toBeNull()
  })
})

describe('C6 활성 카드와 전환 — 상태 표', () => {
  it('s11 재기동 — 저장된 활성 프로필 · 그 안 자동 승격(숨은 focused wc 무시)', async () => {
    const app = await mount()
    expect(app.profileName()).toBe('개인')
    expect(app.selected()).toBe('pa')
  })
  it('s11 저장된 활성이 「회사」 면 그 안 승격', async () => {
    const app = await mount({ profiles: { ...PROFILES, activeUserProfileId: 'work' } })
    expect(app.repos()).toEqual(['/repo/c'])
    expect(app.selected()).toBe('pc')
  })
  it('s1 팝오버 전환 — 도착 프로필 안 자동 승격 · 활성 프로필 저장', async () => {
    const app = await mount()
    await app.switchTo('work')
    expect(app.profileName()).toBe('회사')
    expect(app.selected()).toBe('pc')
    expect(app.lastProfilePatch()?.activeUserProfileId).toBe('work')
    expect(app.q('[data-user-profile-popover]')).toBeNull()
  })
  it('s1 되돌아오면 기억 카드 복원(떠날 때의 활성 카드)', async () => {
    const app = await mount()
    await app.click('[data-worktree="/repo/b"] [data-worktree-card-surface]')
    expect(app.selected()).toBe('pb')
    await app.switchTo('work')
    expect(app.selected()).toBe('pc')
    await app.switchTo('home')
    expect(app.selected()).toBe('pb')
  })
  it('s2 새 프로필 — 빈 프로필 · 활성 카드 없음 · 숨은 pane 선택·포커스 없음', async () => {
    const app = await mount()
    await app.openPopover()
    await app.click('[data-user-profile-new]')
    await app.typeName('기타')
    await app.key({ key: 'Enter' })
    expect(app.profileName()).toBe('기타')
    expect(app.repos()).toEqual([])
    expect(app.selected()).toBeNull()
    expect(app.mainPanes()).toEqual([])
    expect(document.activeElement?.closest?.('[data-term-pane-box]') ?? null).toBeNull()
    // 떠난 프로필 기억 = s1 과 같음 — 「개인」 으로 돌아가면 pa.
    await app.switchTo(app.lastProfilePatch().userProfiles[0].id)
    expect(app.selected()).toBe('pa')
  })
  it('s3 활성 프로필 삭제 — 남은 첫 프로필로 · 그 레포를 그리로 옮김 · 지운 프로필의 활성 카드는 레포와 함께 옮겨져 그대로(보강 2)', async () => {
    const app = await mount({ profiles: { ...PROFILES, activeUserProfileId: 'work' } })
    expect(app.selected()).toBe('pc')
    await app.click('[data-user-profile-toggle]')
    await app.click('[data-user-profile-settings]')
    expect(app.q('[data-settings-nav-item="profiles"]')?.getAttribute('aria-current')).toBe('page')
    await app.click('[data-user-profile-delete="work"]')
    expect(app.q('[data-user-profile-delete-confirm="work"]')?.textContent).toContain('레포 1개를 「개인」 로')
    await app.click('[data-user-profile-delete-yes="work"]')
    const patch = app.lastProfilePatch()
    expect(patch.userProfiles).toEqual([{ id: 'home', name: '개인' }])
    expect(patch.activeUserProfileId).toBe('home')
    expect(patch.userProfileRepos['/repo/c']).toBe('home')
    await app.click('[data-settings-back]')
    expect(app.repos()).toEqual(['/repo/a', '/repo/b', '/repo/c'])
    expect(app.selected()).toBe('pc')
    // 다음 상태가 와도 그대로(승격되지 않는다).
    await app.push({ revision: 50 })
    expect(app.selected()).toBe('pc')
  })
  it('s3 활성 카드가 있던 프로필 삭제 — 도착 프로필에 기억 카드가 있어도 옮겨진 활성 카드 그대로', async () => {
    const app = await mount()
    await app.click('[data-worktree="/repo/b"] [data-worktree-card-surface]')
    await app.switchTo('work')
    expect(app.selected()).toBe('pc')
    await app.click('[data-user-profile-toggle]')
    await app.click('[data-user-profile-settings]')
    await app.click('[data-user-profile-delete="work"]')
    await app.click('[data-user-profile-delete-yes="work"]')
    await app.click('[data-settings-back]')
    expect(app.profileName()).toBe('개인')
    // 「개인」 의 기억 카드 pb 로 되돌아가지 않는다 — 지운 프로필의 활성 카드 pc 가 레포와 함께 옮겨져 그대로.
    expect(app.selected()).toBe('pc')
  })
  it('s3 활성 카드가 없던 프로필 삭제 — s1 규칙(도착 프로필 기억 카드)', async () => {
    // 「회사」 레포 c 는 닫혀 있다 — 「회사」 에서는 활성 카드가 없다.
    const app = await mount({ repos: withRepo(REPOS(), '/repo/c', closeCard) })
    await app.click('[data-worktree="/repo/b"] [data-worktree-card-surface]')
    expect(app.selected()).toBe('pb')
    await app.switchTo('work')
    expect(app.selected()).toBeNull()
    await app.click('[data-user-profile-toggle]')
    await app.click('[data-user-profile-settings]')
    await app.click('[data-user-profile-delete="work"]')
    await app.click('[data-user-profile-delete-yes="work"]')
    await app.click('[data-settings-back]')
    expect(app.profileName()).toBe('개인')
    // 자동 승격이면 첫 열린 pa 다 — 기억 카드 pb 가 되살아나야 한다.
    expect(app.selected()).toBe('pb')
  })
  it('s4 숨은 프로필 삭제 — 활성 프로필·활성 카드 그대로', async () => {
    const app = await mount()
    await app.click('[data-worktree="/repo/b"] [data-worktree-card-surface]')
    await app.click('[data-user-profile-toggle]')
    await app.click('[data-user-profile-settings]')
    await app.click('[data-user-profile-delete="work"]')
    await app.click('[data-user-profile-delete-yes="work"]')
    await app.click('[data-settings-back]')
    expect(app.profileName()).toBe('개인')
    expect(app.selected()).toBe('pb')
    expect(app.repos()).toEqual(['/repo/a', '/repo/b', '/repo/c'])
  })
  it('s5 활성 카드가 있는 레포를 다른 프로필로 옮김 — 활성 프로필 안 승격', async () => {
    const app = await mount()
    expect(app.selected()).toBe('pa')
    await app.click('[data-repo-row-actions="/repo/a"] [data-repo-menu-toggle], [data-repo-toggle="/repo/a"] [data-repo-actions-menu]')
    await app.click('[data-repo-menu-move="work"]')
    expect(app.repos()).toEqual(['/repo/b'])
    expect(app.selected()).toBe('pb')
    expect(app.profileName()).toBe('개인')
  })
  it('s6 요청 없이 숨은 workspace 가 열림·focused 가 됨·닫힘 — 활성 프로필·활성 카드 그대로', async () => {
    const app = await mount()
    await app.click('[data-worktree="/repo/b"] [data-worktree-card-surface]')
    // 숨은 레포 c 에 새 worktree workspace 가 열리고 focused(CLI·워커 기동).
    await app.push({ repos: withRepo(app.state.repos, '/repo/c', (repo) => ({ ...repo, worktrees: [...repo.worktrees, linked({ root: '/repo/c', path: '/repo/c-x', ws: 'wcx', paneId: 'pcx', focused: true })] })) })
    expect(app.profileName()).toBe('개인')
    expect(app.selected()).toBe('pb')
    // 숨은 workspace 닫힘 — 방금 열린 wcx 와 원래의 wc 둘 다.
    await app.push({ repos: withRepo(app.state.repos, '/repo/c', (repo) => ({ ...closeCard(repo), worktrees: closeCard(repo).worktrees.filter((worktree) => worktree.path !== '/repo/c-x') })) })
    expect(app.profileName()).toBe('개인')
    expect(app.selected()).toBe('pb')
  })
  it('s6 활성이 없을 때 숨은 workspace 가 요청 없이 열리고 focused — 그리로 가지 않는다(승격 범위가 없으면 실패하는 장면)', async () => {
    // 「개인」 카드는 모두 닫혀 있고 「회사」 c 도 닫혀 있다 — 활성 없음.
    const closed = REPOS().map(closeCard)
    const app = await mount({ repos: closed })
    expect(app.selected()).toBeNull()
    // CLI·워커 기동으로 숨은 레포 c 에 workspace 가 열리고 focused.
    await app.push({ repos: withRepo(app.state.repos, '/repo/c', () => repoRow({ root: '/repo/c', ws: 'wc', paneId: 'pc', focused: true })) })
    expect(app.profileName()).toBe('개인')
    expect(app.selected()).toBeNull()
    expect(app.mainPanes()).toEqual([])
    // 다음 상태가 와도 그대로 · 닫혀도 그대로.
    await app.push({ revision: 60 })
    expect(app.selected()).toBeNull()
    await app.push({ repos: withRepo(app.state.repos, '/repo/c', closeCard) })
    expect(app.profileName()).toBe('개인')
    expect(app.selected()).toBeNull()
  })
  it('s7 활성 카드 workspace 닫힘 — 활성 프로필 안 승격(숨은 focused 무시)', async () => {
    const app = await mount()
    expect(app.selected()).toBe('pa')
    await app.push({ repos: withRepo(app.state.repos, '/repo/a', closeCard) })
    expect(app.selected()).toBe('pb')
    expect(app.profileName()).toBe('개인')
  })
  it('s8 기억 카드가 숨은 동안 닫힘 → 그 프로필로 전환하면 자동 승격', async () => {
    const app = await mount()
    await app.click('[data-worktree="/repo/b"] [data-worktree-card-surface]')
    await app.switchTo('work')
    await app.push({ repos: withRepo(app.state.repos, '/repo/b', closeCard) })
    await app.switchTo('home')
    expect(app.selected()).toBe('pa')
  })
  it('s12 승격 후보가 숨은 프로필에만 — 활성 없음', async () => {
    const app = await mount({ repos: [repoRow({ root: '/repo/a', ws: null, paneId: 'pa' }), repoRow({ root: '/repo/b', ws: null, paneId: 'pb' }), repoRow({ root: '/repo/c', ws: 'wc', paneId: 'pc', focused: true })] })
    expect(app.profileName()).toBe('개인')
    expect(app.selected()).toBeNull()
    expect(app.mainPanes()).toEqual([])
  })
})

describe('C7 명시 이동이 다른 프로필로 (E8)', () => {
  it('C7① OS 알림 누름(reveal 갈래 — 나를 기다림) 숨은 프로필 줄 → 그 프로필로 · 그 pane 선택', async () => {
    const app = await mount()
    await app.push({ repos: withRepo(app.state.repos, '/repo/c', (repo) => setPane(repo, waitingPane(T0 + 5000))) })
    const sent = app.rec.of('desktopNotify')
    expect(sent.length).toBeGreaterThan(0)
    await app.notifyClick(sent.at(-1).id)
    expect(app.profileName()).toBe('회사')
    expect(app.selected()).toBe('pc')
  })
  it('C7① 끝남 확인 갈래 — 숨은 프로필 완료 줄 누름 → 전환 · 확인 · 그 pane', async () => {
    const app = await mount()
    const working = { agentStatus: 'working', agentState: recordAgentTransition({ previousStatus: 'idle', previousState: emptyAgentState(T0), nextStatus: 'working', blockedReason: null, observedAt: T0 + 1000, observedVia: 'event' }) }
    await app.push({ repos: withRepo(app.state.repos, '/repo/c', (repo) => setPane(repo, working)) })
    const idle = { agentStatus: 'idle', agentState: recordAgentTransition({ previousStatus: 'working', previousState: working.agentState, nextStatus: 'idle', blockedReason: null, observedAt: T0 + 2000, observedVia: 'event' }) }
    await app.push({ repos: withRepo(app.state.repos, '/repo/c', (repo) => setPane(repo, idle)) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 3200)) })
    await app.settle()
    const sent = app.rec.of('desktopNotify')
    expect(sent.length).toBeGreaterThan(0)
    await app.notifyClick(sent.at(-1).id)
    expect(app.profileName()).toBe('회사')
    expect(app.selected()).toBe('pc')
  }, 15000)
  it('C7① activate 갈래 — pane 이 사라진 줄은 그 worktree 활성(숨은 프로필로 전환)', async () => {
    const app = await mount()
    await app.push({ repos: withRepo(app.state.repos, '/repo/c', (repo) => setPane(repo, waitingPane(T0 + 5000))) })
    const id = app.rec.of('desktopNotify').at(-1).id
    // pane 은 사라지고(다른 id) worktree 는 남는다.
    await app.push({ repos: withRepo(app.state.repos, '/repo/c', (repo) => setPane(repo, { paneId: 'pc2' })) })
    await app.notifyClick(id)
    expect(app.profileName()).toBe('회사')
    expect(app.selected()).toBe('pc2')
  })
  it('C7① 대체 토스트 「열기」 도 같은 길', async () => {
    const app = await mount()
    await app.push({ repos: withRepo(app.state.repos, '/repo/c', (repo) => setPane(repo, waitingPane(T0 + 5000))) })
    const id = app.rec.of('desktopNotify').at(-1).id
    // OS 알림 실패 → 대체 토스트 → 그 「열기」.
    await app.notifyEvent({ id, event: 'failed', error: 'x' })
    const open = toasts.find((entry) => entry.options?.id === id)?.options?.action
    expect(open?.label).toBe('열기')
    await act(async () => { open.onClick() })
    await app.settle()
    expect(app.profileName()).toBe('회사')
    expect(app.selected()).toBe('pc')
  })
  it('C7② CLI reveal(worktree activate) 이 숨은 프로필 pane → 그 프로필로 · 그 pane', async () => {
    const app = await mount()
    await app.reveal('pc')
    expect(app.profileName()).toBe('회사')
    expect(app.selected()).toBe('pc')
  })
  it('C7② terminal focus 요청이 숨은 프로필 pane → 그 프로필로 · 그 pane', async () => {
    const app = await mount()
    await app.terminalFocus('pc')
    expect(app.profileName()).toBe('회사')
    expect(app.selected()).toBe('pc')
  })
  it('C7③ 보이는 프로필 대상이면 프로필 안 바뀜', async () => {
    const app = await mount()
    await app.reveal('pb')
    expect(app.profileName()).toBe('개인')
    expect(app.selected()).toBe('pb')
    const before = app.rec.of('setUiPrefs').filter((patch) => 'activeUserProfileId' in patch).length
    await app.push({ repos: withRepo(app.state.repos, '/repo/b', (repo) => setPane(repo, waitingPane(T0 + 5000))) })
    const id = app.rec.of('desktopNotify').at(-1)?.id
    if (id !== undefined) await app.notifyClick(id)
    expect(app.profileName()).toBe('개인')
    expect(app.rec.of('setUiPrefs').filter((patch) => 'activeUserProfileId' in patch).length).toBe(before)
  })
  it('C7④·s10 요청 뒤 적용 전에 사용자가 프로필을 바꾸면 늦은 요청은 프로필을 바꾸지 않는다', async () => {
    const app = await mount()
    // 아직 없는 pane(숨은 레포 c 에 곧 생길 pcx)으로의 CLI reveal.
    await app.reveal('pcx')
    expect(app.profileName()).toBe('개인')
    // 사용자가 프로필을 직접 바꿨다가 되돌림 — 전환 순번이 바뀌었다.
    await app.switchTo('work')
    await app.switchTo('home')
    await app.push({ repos: withRepo(app.state.repos, '/repo/c', (repo) => ({ ...repo, worktrees: [...repo.worktrees, linked({ root: '/repo/c', path: '/repo/c-x', ws: 'wcx', paneId: 'pcx' })] })) })
    expect(app.profileName()).toBe('개인')
    expect(app.selected()).toBe('pa')
  })
  it('C7④ 대조 — 사용자 전환이 없으면 같은 늦은 요청은 전환한다', async () => {
    const app = await mount()
    await app.reveal('pcx')
    await app.push({ repos: withRepo(app.state.repos, '/repo/c', (repo) => ({ ...repo, worktrees: [...repo.worktrees, linked({ root: '/repo/c', path: '/repo/c-x', ws: 'wcx', paneId: 'pcx' })] })) })
    expect(app.profileName()).toBe('회사')
    expect(app.selected()).toBe('pcx')
  })
})

/** 같은 상태 열을 넣고 알림·폰·Dock 기록을 모은다. */
async function notifyRun({ active, profiles = PROFILES }) {
  const app = await mount({ profiles: profiles === null ? null : { ...profiles, activeUserProfileId: active } })
  for (const [root, at] of [['/repo/c', 5000], ['/repo/a', 6000], ['/repo/b', 7000]]) await app.push({ repos: withRepo(app.state.repos, root, (repo) => setPane(repo, waitingPane(T0 + at))) })
  // 벽시계 시각(판정 시각)만 뺀다 — 결정·종류·대상은 그대로 비교.
  const strip = (entry) => ({ ...entry, at: undefined, decidedAt: undefined })
  return { requests: app.rec.of('desktopNotify').map((request) => request.title), phones: app.rec.of('phoneNotify').map(strip), logs: app.rec.of('notifyLog').map(strip), badge: app.badges.at(-1), app }
}

describe('C8 받은 함·배지 · C7⑤·C12③ 알림 판정은 프로필과 무관', () => {
  it('C8① 받은 함 숫자 = 활성 프로필 줄만 · C8② 배지 = 다른 프로필 줄 수 · C8④ Dock = 전체', async () => {
    const { app } = await notifyRun({ active: 'home' })
    expect(app.q('[data-inbox-count], [data-inbox-badge]')?.textContent).toBe('2')
    expect(app.q('[data-user-profile-badge]')?.textContent).toBe('1')
    expect(app.badges.at(-1)).toBe(3)
    await app.switchTo('work')
    expect(app.q('[data-inbox-count], [data-inbox-badge]')?.textContent).toBe('1')
    expect(app.q('[data-user-profile-badge]')?.textContent).toBe('2')
    expect(app.badges.at(-1)).toBe(3)
  })
  it('C8② 프로필 하나면 배지 없음 · 0 이면 없음', async () => {
    const { app } = await notifyRun({ active: 'home', profiles: { userProfiles: [{ id: 'home', name: '기본' }], activeUserProfileId: 'home', userProfileRepos: {} } })
    expect(app.q('[data-user-profile-badge]')).toBeNull()
    const fresh = await mount()
    expect(fresh.q('[data-user-profile-badge]')).toBeNull()
  })
  it('C8② 알림 설정(Dock 배지 끔)과 무관하게 프로필 배지', async () => {
    const app = await mount()
    const { updateSettings } = await import('./settings-store.js')
    await act(async () => { void updateSettings({ notifyDockBadge: false }) })
    await app.push({ repos: withRepo(app.state.repos, '/repo/c', (repo) => setPane(repo, waitingPane(T0 + 5000))) })
    expect(app.q('[data-user-profile-badge]')?.textContent).toBe('1')
  })
  it('C8③ 숨은 프로필 pane 이 질문이 되면 배지가 서고 · 전환하면 받은 함으로 오고 배지에서 빠진다', async () => {
    const app = await mount()
    expect(app.q('[data-user-profile-badge]')).toBeNull()
    await app.push({ repos: withRepo(app.state.repos, '/repo/c', (repo) => setPane(repo, waitingPane(T0 + 5000))) })
    expect(app.q('[data-user-profile-badge]')?.textContent).toBe('1')
    await app.switchTo('work')
    expect(app.q('[data-user-profile-badge]')).toBeNull()
    expect(app.q('[data-inbox-count], [data-inbox-badge]')?.textContent).toBe('1')
  })
  it('C8⑤ 받은 함 줄 누름은 활성 프로필 줄만 보이므로 전환 없음', async () => {
    const { app } = await notifyRun({ active: 'home' })
    await app.click('[data-inbox-toggle], [data-inbox-button]')
    // 받은 함 패널은 body 로 포털된다.
    const rows = [...document.querySelectorAll('[data-inbox-row]')]
    expect(rows.length).toBe(2)
    expect(rows.map((row) => row.textContent).join(' ')).not.toContain('/repo/c')
    await app.click(rows[0])
    expect(app.profileName()).toBe('개인')
  })
  it('C7⑤·C12③ 같은 상태 열 — 활성 프로필만 바꿔도 OS 알림·폰 결정·판정 로그·Dock 이 같고, 프로필 저장이 없는 실행(base 모양)과도 같다', async () => {
    const home = await notifyRun({ active: 'home' })
    const work = await notifyRun({ active: 'work' })
    const none = await notifyRun({ active: null, profiles: null })
    expect(home.requests.length).toBe(3)
    expect(work.requests).toEqual(home.requests)
    expect(none.requests).toEqual(home.requests)
    expect(work.phones).toEqual(home.phones)
    expect(none.phones).toEqual(home.phones)
    expect(work.logs).toEqual(home.logs)
    expect(work.badge).toBe(home.badge)
    expect(none.badge).toBe(home.badge)
  })
  it('C7⑤ 전환 자체는 알림을 만들거나 지우지 않는다', async () => {
    const { app } = await notifyRun({ active: 'home' })
    const before = { requests: app.rec.of('desktopNotify').length, phones: app.rec.of('phoneNotify').length }
    await app.switchTo('work')
    await app.switchTo('home')
    expect({ requests: app.rec.of('desktopNotify').length, phones: app.rec.of('phoneNotify').length }).toEqual(before)
  })
})

describe('C9 프로필 버튼·팝오버', () => {
  it('C9① 좌하단 툴바 왼쪽 첫 칸 · 이름 · 접근성 이름 · 팝오버 목록(활성 표시)', async () => {
    const app = await mount()
    const first = app.q('[data-sidebar-footer] .sidebar-footer-group')?.firstElementChild
    expect(first?.hasAttribute('data-user-profile')).toBe(true)
    expect(app.q('[data-user-profile-toggle]')?.getAttribute('aria-label')).toBe('프로필: 개인')
    await app.openPopover()
    expect(app.all('[data-user-profile-item]').map((element) => element.getAttribute('data-user-profile-item'))).toEqual(['home', 'work'])
    expect(app.q('[data-user-profile-item="home"]')?.getAttribute('aria-current')).toBe('true')
    expect(document.activeElement?.getAttribute('data-user-profile-item')).toBe('home')
  })
  it('C9① 새 프로필 Enter 확정 · 거절이면 이유 표시·입력 유지 · Esc 취소', async () => {
    const app = await mount()
    await app.openPopover()
    await app.click('[data-user-profile-new]')
    expect(document.activeElement?.hasAttribute('data-user-profile-new-input')).toBe(true)
    await app.typeName('회사')
    await app.key({ key: 'Enter' })
    expect(app.q('[data-user-profile-error]')?.textContent).toBe('같은 이름의 프로필이 이미 있습니다')
    expect(app.q('[data-user-profile-new-input]')?.value).toBe('회사')
    expect(app.rec.of('setUiPrefs').filter((patch) => 'userProfiles' in patch && patch.userProfiles.length > 2)).toEqual([])
    await app.key({ key: 'Escape' })
    expect(app.q('[data-user-profile-new-input]')).toBeNull()
    expect(app.q('[data-user-profile-popover]')).not.toBeNull()
    await app.click('[data-user-profile-new]')
    await app.typeName('기타')
    await app.key({ key: 'Enter' })
    expect(app.q('[data-user-profile-popover]')).toBeNull()
    expect(app.profileName()).toBe('기타')
  })
  it('C9① 「프로필 설정…」 → 설정 › 프로필', async () => {
    const app = await mount()
    await app.openPopover()
    await app.click('[data-user-profile-settings]')
    expect(app.q('[data-settings-nav-item="profiles"]')?.getAttribute('aria-current')).toBe('page')
    expect(app.all('[data-user-profile-row]').map((row) => row.getAttribute('data-user-profile-row'))).toEqual(['home', 'work'])
  })
  // 키 표(raw/claude/popover-keys.md)의 키 전부 — 목록 포커스와 입력칸 포커스 각각. 열린 동안 전역 단축키·사이드바·터미널로 새지 않는다.
  const KEYS = [
    ['↑', { key: 'ArrowUp' }], ['↓', { key: 'ArrowDown' }], ['Tab', { key: 'Tab' }], ['⇧Tab', { key: 'Tab', shiftKey: true }], ['글자', { key: 'a' }], ['⌫', { key: 'Backspace' }], ['/', { key: '/' }],
    ['PageUp', { key: 'PageUp' }], ['PageDown', { key: 'PageDown' }], ['Home', { key: 'Home' }], ['End', { key: 'End' }],
    ['⌘T', { key: 't', code: 'KeyT', metaKey: true }], ['⌘W', { key: 'w', code: 'KeyW', metaKey: true }], ['⌘J', { key: 'j', code: 'KeyJ', metaKey: true }], ['⌘K', { key: 'k', code: 'KeyK', metaKey: true }], ['⌃Tab', { key: 'Tab', code: 'Tab', ctrlKey: true }],
  ]
  for (const where of ['list', 'input'])
    it.each(KEYS)(`C9② 키 표 — ${where} 포커스에서 %s 가 새지 않는다`, async (_label, init) => {
      const app = await mount()
      await app.openPopover()
      if (where === 'input') await app.click('[data-user-profile-new]')
      const seen = []
      const spy = (event) => seen.push(event.key)
      document.addEventListener('keydown', spy)
      const calls = app.rec.calls.length
      await app.key(init)
      document.removeEventListener('keydown', spy)
      expect(seen).toEqual([])
      // selectPane 도 센다(R1-8 — Tab 등이 선택 pane 을 바꾸면 잡힌다).
      const after = app.rec.calls.slice(calls).map((entry) => entry[0]).filter((name) => !['setUiPrefs', 'syncTermGroups', 'reportRendered'].includes(name))
      expect(after).toEqual([])
      expect(app.selected()).toBe('pa')
      // 포커스는 팝오버 안에 남는다(Tab 이 밖으로 내보내지 않는다).
      expect(app.q('[data-user-profile-popover]')?.contains(document.activeElement)).toBe(true)
      expect(app.q('[data-command-palette], [data-palette]')).toBeNull()
      expect(app.q('[data-user-profile-popover]')).not.toBeNull()
      expect(app.profileName()).toBe('개인')
      expect(app.rec.of('createRow')).toEqual([])
    })
  it.each([['list', 'Enter'], ['list', 'Escape'], ['list', 'a'], ['input', 'Enter'], ['input', 'Escape']])('C9② IME 조합 중 키(%s 포커스 · %s)는 새지도 실행되지도 않는다', async (where, key) => {
    const app = await mount()
    await app.openPopover()
    if (where === 'input') {
      await app.click('[data-user-profile-new]')
      await app.typeName('기타')
    }
    const seen = []
    const spy = (event) => seen.push(event.key)
    document.addEventListener('keydown', spy)
    const calls = app.rec.calls.length
    await app.key({ key, isComposing: true, keyCode: 229 })
    document.removeEventListener('keydown', spy)
    expect(seen).toEqual([])
    expect(app.rec.calls.slice(calls).map((entry) => entry[0]).filter((name) => !['syncTermGroups', 'reportRendered'].includes(name))).toEqual([])
    // 조합 중 Enter·Esc 는 확정·닫기가 아니다 — 팝오버·입력 줄 그대로, 프로필 그대로.
    expect(app.q('[data-user-profile-popover]')).not.toBeNull()
    if (where === 'input') expect(app.q('[data-user-profile-new-input]')?.value).toBe('기타')
    expect(app.profileName()).toBe('개인')
  })
  it('C9③ 빈 곳(구분선) mousedown 뒤에도 Esc 로 닫히고 포커스 버튼 (R1-7)', async () => {
    const app = await mount()
    await app.openPopover()
    const sep = app.q('.user-profile-sep')
    let prevented = null
    await act(async () => {
      const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
      sep.dispatchEvent(event)
      prevented = event.defaultPrevented
      // 브라우저 기본 동작 흉내 — 막지 않았으면 포커스가 누른 곳의 포커스 가능한 조상(없으면 body)으로 간다.
      if (!event.defaultPrevented) {
        const target = sep.closest('[tabindex]')
        if (target instanceof HTMLElement) target.focus()
        else document.activeElement?.blur?.()
      }
    })
    await app.settle()
    expect(prevented).toBe(true)
    expect(app.q('[data-user-profile-popover]')?.contains(document.activeElement)).toBe(true)
    expect(app.q('[data-user-profile-popover]')?.getAttribute('tabindex')).toBe('-1')
    await app.key({ key: 'Escape' })
    expect(app.q('[data-user-profile-popover]')).toBeNull()
    expect(document.activeElement?.hasAttribute('data-user-profile-toggle')).toBe(true)
  })
  it('C9③ Esc 닫힘 → 포커스 버튼', async () => {
    const app = await mount()
    await app.openPopover()
    await app.key({ key: 'Escape' })
    expect(app.q('[data-user-profile-popover]')).toBeNull()
    expect(document.activeElement?.hasAttribute('data-user-profile-toggle')).toBe(true)
  })
  it('C9③ 바깥 누름 닫힘 → 포커스 버튼', async () => {
    const app = await mount()
    await app.openPopover()
    await act(async () => { app.q('[data-repo-list]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })) })
    await app.settle()
    expect(app.q('[data-user-profile-popover]')).toBeNull()
    expect(document.activeElement?.hasAttribute('data-user-profile-toggle')).toBe(true)
  })
  it('C9④ 전환 뒤 팝오버가 닫힌다 · ↓ Enter 로도 전환', async () => {
    const app = await mount()
    await app.openPopover()
    await app.key({ key: 'ArrowDown' })
    expect(document.activeElement?.getAttribute('data-user-profile-item')).toBe('work')
    await app.key({ key: 'Enter' })
    expect(app.q('[data-user-profile-popover]')).toBeNull()
    expect(app.profileName()).toBe('회사')
  })
})

describe('C3 설정 › 프로필', () => {
  const openSection = async (app) => { await app.openPopover(); await app.click('[data-user-profile-settings]') }
  it('C3③ 이름 바꾸기(같은 검증) — 거절 이유 · 통과면 순서·귀속·활성 그대로(C3④)', async () => {
    const app = await mount()
    await openSection(app)
    await app.click('[data-user-profile-rename="work"]')
    const input = app.q('[data-user-profile-rename-input="work"]')
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set
    await act(async () => { setter.call(input, '개인'); input.dispatchEvent(new Event('input', { bubbles: true })) })
    await app.click('[data-user-profile-rename-save="work"]')
    expect(app.q('[data-user-profile-rename-error="work"]')?.textContent).toBe('같은 이름의 프로필이 이미 있습니다')
    const input2 = app.q('[data-user-profile-rename-input="work"]')
    await act(async () => { setter.call(input2, '업무'); input2.dispatchEvent(new Event('input', { bubbles: true })) })
    await app.click('[data-user-profile-rename-save="work"]')
    const patch = app.lastProfilePatch()
    expect(patch.userProfiles).toEqual([{ id: 'home', name: '개인' }, { id: 'work', name: '업무' }])
    expect(patch.activeUserProfileId).toBe('home')
    expect(patch.userProfileRepos).toEqual(PROFILES.userProfileRepos)
  })
  it('C3③ 삭제 취소면 변화 0', async () => {
    const app = await mount()
    await openSection(app)
    const before = app.rec.of('setUiPrefs').length
    await app.click('[data-user-profile-delete="work"]')
    await app.click('[data-user-profile-delete-no="work"]')
    expect(app.rec.of('setUiPrefs').length).toBe(before)
    expect(app.all('[data-user-profile-row]')).toHaveLength(2)
  })
  it('C3③ 마지막 프로필은 삭제 단추가 꺼지고 이유가 보인다', async () => {
    const app = await mount({ profiles: { userProfiles: [{ id: 'home', name: '기본' }], activeUserProfileId: 'home', userProfileRepos: {} } })
    await openSection(app)
    expect(app.q('[data-user-profile-delete="home"]')?.disabled).toBe(true)
    expect(app.q('[data-user-profile-delete="home"]')?.getAttribute('title')).toBe('마지막 프로필은 지울 수 없습니다')
    expect(app.q('[data-user-profile-last-reason]')?.textContent).toContain('마지막 프로필은 지울 수 없습니다')
  })
  it('C3⑤ 팔레트에 설정 › 프로필 항목', async () => {
    const app = await mount()
    await app.key({ key: 'k', code: 'KeyK', metaKey: true })
    const palette = document.querySelector('[data-command-palette]')
    expect(palette).not.toBeNull()
    expect(palette.textContent).toContain('설정 › 프로필')
  })
})

describe('C10 레포 ⋯ 「프로필로 옮기기」', () => {
  const openMenu = async (app, root) => {
    const toggle = app.q(`[data-repo-row-actions="${root}"] [data-repo-menu-toggle]`) ?? app.q(`[data-repo-menu-toggle="${root}"]`) ?? app.q(`[data-repo-toggle="${root}"] [data-repo-actions-menu]`)
    if (toggle === null) throw new Error('레포 ⋯ 단추 없음')
    await app.click(toggle)
  }
  it('C10① 다른 프로필이 있을 때만 하위 목록(지금 프로필 제외) · C10④ 기존 항목·순서 그대로', async () => {
    const app = await mount()
    await openMenu(app, '/repo/a')
    const menu = app.q('[data-repo-menu="/repo/a"]')
    expect([...menu.querySelectorAll('[data-repo-menu-move]')].map((element) => element.getAttribute('data-repo-menu-move'))).toEqual(['work'])
    const order = [...menu.querySelectorAll('.repo-row-menu-item')].map((element) => [...element.attributes].map((attr) => attr.name).find((name) => name.startsWith('data-repo-menu-')))
    expect(order).toEqual(['data-repo-menu-create-worktree', 'data-repo-menu-reveal', 'data-repo-menu-group-new', 'data-repo-menu-move', 'data-repo-menu-remove'])
  })
  it('C10① 프로필 하나면 항목 없음', async () => {
    const app = await mount({ profiles: { userProfiles: [{ id: 'home', name: '기본' }], activeUserProfileId: 'home', userProfileRepos: {} } })
    await openMenu(app, '/repo/a')
    expect(app.q('[data-repo-menu-move]')).toBeNull()
    expect(app.q('[data-repo-menu-move-label]')).toBeNull()
  })
  it('C10② 옮기면 보기에서 빠지고 대상 프로필에서 보인다 · C10③ 활성은 숨은 레포에 남지 않는다', async () => {
    const app = await mount()
    await openMenu(app, '/repo/a')
    await app.click('[data-repo-menu-move="work"]')
    expect(app.repos()).toEqual(['/repo/b'])
    expect(app.selected()).toBe('pb')
    expect(app.lastProfilePatch().userProfileRepos['/repo/a']).toBe('work')
    await app.switchTo('work')
    expect(app.repos()).toEqual(['/repo/a', '/repo/c'])
  })
})

/** lifecycle·terminal IPC — 전환·만들기·삭제·옮기기·이름 바꾸기가 부르면 안 된다(C11①). */
const LIFECYCLE = ['openWorktree', 'closeWorktree', 'closeWorkspace', 'createRow', 'closeTabs', 'closePane', 'closeRow', 'splitPane', 'createWorktree', 'deleteWorktree', 'removeRepo', 'killPane', 'stopAgent', 'quit', 'relaunch']

describe('C11 뒤에서 계속 돈다 · C13 설정 무관', () => {
  it('C11① 전환·만들기·삭제·옮기기·이름 바꾸기 — lifecycle·terminal IPC 0 회 · C13① setSettings 0 회 (호출 목록 원자료)', async () => {
    const app = await mount()
    const start = app.rec.calls.length
    await app.switchTo('work')
    await app.switchTo('home')
    await app.openPopover()
    await app.click('[data-user-profile-new]')
    await app.typeName('기타')
    await app.key({ key: 'Enter' })
    await app.openPopover()
    await app.click('[data-user-profile-settings]')
    await app.click('[data-user-profile-rename="work"]')
    const input = app.q('[data-user-profile-rename-input="work"]')
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set
    await act(async () => { setter.call(input, '업무'); input.dispatchEvent(new Event('input', { bubbles: true })) })
    await app.click('[data-user-profile-rename-save="work"]')
    const created = app.lastProfilePatch().userProfiles[2].id
    await app.click(`[data-user-profile-delete="${created}"]`)
    await app.click(`[data-user-profile-delete-yes="${created}"]`)
    await app.click('[data-settings-back]')
    const toggle = app.q('[data-repo-row-actions="/repo/a"] [data-repo-menu-toggle]') ?? app.q('[data-repo-menu-toggle="/repo/a"]')
    await app.click(toggle)
    await app.click('[data-repo-menu-move="work"]')
    const names = app.rec.calls.slice(start).map((entry) => entry[0])
    const raw = process.env.C57_RAW_DIR
    if (raw !== undefined && raw.length > 0) fs.writeFileSync(path.join(raw, 'c11-ipc-calls.json'), JSON.stringify({ operations: ['switch work', 'switch home', 'create 기타', 'rename work→업무', 'delete 기타', 'move /repo/a → work'], calls: names }, null, 2) + '\n')
    expect(names.filter((name) => LIFECYCLE.includes(name))).toEqual([])
    expect(names.filter((name) => name === 'setSettings' || name === 'updateSettings')).toEqual([])
    // 양성 대조 — 같은 기록기가 lifecycle 호출을 본다(사이드바 카드 닫힌 레포 열기 = openWorktree).
    await app.push({ repos: withRepo(app.state.repos, '/repo/b', closeCard) })
    await app.click('[data-worktree="/repo/b"] [data-worktree-card-surface]')
    expect(app.rec.of('openWorktree').length).toBeGreaterThan(0)
  })
})

describe('C14 에이전트 섹션', () => {
  it('C14 개인 에이전트 섹션이 어느 프로필이 활성이든 같은 DOM', async () => {
    const HOME = '/c57t/agents/default'
    const agentHome = { agentId: 'default', home: HOME, tool: { kind: 'ok', tool: 'claude' }, workspace: { workspaceId: 'wag', label: 'default', number: 9, agentStatus: 'idle', focused: false, tabs: [tab('tag', 'wag', [pane('pag', 'tag', 'wag', { cwd: HOME, stableCwd: HOME })])] } }
    const app = await mount({ agentHomes: [agentHome] })
    const before = app.q('[data-personal-agent-section]')?.outerHTML
    expect(before).toBeDefined()
    await app.switchTo('work')
    expect(app.q('[data-personal-agent-section]')?.outerHTML).toBe(before)
  })
})

describe('C2③ 도착 순서 · C2①④ GUI 추가·제거', () => {
  it('C2③ 상태가 프로필 저장보다 먼저 와도 귀속을 쓰지 않는다 — 읽은 뒤 기록', async () => {
    const app = await mount({ prefsDelay: true, profiles: { ...PROFILES, userProfileRepos: { '/repo/c': 'work' }, activeUserProfileId: 'work' } })
    expect(app.rec.of('setUiPrefs').filter((patch) => 'userProfileRepos' in patch)).toEqual([])
    await app.releasePrefs()
    const patch = app.lastProfilePatch()
    expect(patch.userProfileRepos).toEqual({ '/repo/a': 'work', '/repo/b': 'work', '/repo/c': 'work' })
  })
  it('C2③ 저장이 먼저 오고 상태가 뒤에 와도 같은 규칙(읽은 뒤 처음 본 그때의 활성)', async () => {
    const app = await mount({ repos: [], profiles: { ...PROFILES, userProfileRepos: {}, activeUserProfileId: 'work' } })
    expect(app.rec.of('setUiPrefs').filter((patch) => 'userProfileRepos' in patch && Object.keys(patch.userProfileRepos).length > 0)).toEqual([])
    await app.push({ repos: REPOS() })
    expect(app.lastProfilePatch().userProfileRepos).toEqual({ '/repo/a': 'work', '/repo/b': 'work', '/repo/c': 'work' })
  })
  it('C2① GUI 추가 — 그때 활성 프로필 · C2② 뒤에 전환해도 따라가지 않는다', async () => {
    const app = await mount()
    await app.switchTo('work')
    await app.click('[data-add-repo]')
    const browse = app.all('button').find((button) => button.textContent?.includes('폴더'))
    await app.click(browse)
    expect(app.lastProfilePatch().userProfileRepos['/repo/d']).toBe('work')
    await app.switchTo('home')
    await app.push({ repos: [...app.state.repos, repoRow({ root: '/repo/d', ws: null, paneId: 'pd' })] })
    expect(app.lastProfilePatch().userProfileRepos['/repo/d']).toBe('work')
    expect(app.repos()).toEqual(['/repo/a', '/repo/b'])
  })
  it('C2④ GUI 제거 → 귀속 지움 · 재추가는 그때의 활성', async () => {
    const app = await mount()
    const toggle = app.q('[data-repo-row-actions="/repo/a"] [data-repo-menu-toggle]') ?? app.q('[data-repo-menu-toggle="/repo/a"]')
    await app.click(toggle)
    await app.click('[data-repo-menu-remove="/repo/a"]')
    const confirm = app.all('button').find((button) => button.textContent?.trim() === '제거')
    await app.click(confirm)
    expect('/repo/a' in app.lastProfilePatch().userProfileRepos).toBe(false)
  })
  it('C2④ 재추가 — GUI 로 지운 root 를 다른 프로필에서 다시 더하면 그때의 활성 프로필', async () => {
    const app = await mount({ browse: ['/repo/a'] })
    const toggle = app.q('[data-repo-row-actions="/repo/a"] [data-repo-menu-toggle]') ?? app.q('[data-repo-menu-toggle="/repo/a"]')
    await app.click(toggle)
    await app.click('[data-repo-menu-remove="/repo/a"]')
    await app.click(app.all('button').find((button) => button.textContent?.trim() === '제거'))
    await app.push({ repos: app.state.repos.filter((repo) => repo.root !== '/repo/a'), registry: { ...app.state.registry, roots: ['/repo/b', '/repo/c'] } })
    expect('/repo/a' in app.lastProfilePatch().userProfileRepos).toBe(false)
    await app.switchTo('work')
    await app.click('[data-add-repo]')
    await app.click(app.all('button').find((button) => button.textContent?.includes('폴더')))
    expect(app.lastProfilePatch().userProfileRepos['/repo/a']).toBe('work')
    await app.push({ repos: [repoRow({ root: '/repo/a', ws: null, paneId: 'pa' }), ...app.state.repos], registry: { ...app.state.registry, roots: ['/repo/a', '/repo/b', '/repo/c'] } })
    expect(app.repos().sort()).toEqual(['/repo/a', '/repo/c'])
    await app.switchTo('home')
    expect(app.repos()).toEqual(['/repo/b'])
  })
  it('CORR-58 B8④ GUI 제거 직후, 그룹 정리 효과가 돌기 전에 같은 root 가 다시 보이면(같은 배치) — 그룹 소속은 살아나지 않는다(App removeRepo 의 그룹 forget 줄, R2-claude-3)', async () => {
    const app = await mount({ prefsExtra: { repoGroupList: [{ id: 'g1', profileId: 'home', name: '묶음' }], repoGroupMembers: { '/repo/a': 'g1', '/repo/b': 'g1' } } })
    expect(app.q('[data-repo-group="g1"] [data-repo-group-count]')?.textContent).toBe('2')
    // 귀속을 지우는 프로필 저장이 나가는 그 순간(같은 동기 흐름 — 렌더·효과 전) 상태가 다시 와서 같은 root 를 활성 프로필에 다시 기록한다.
    const inner = window.corral
    let armed = true
    Reflect.set(window, 'corral', new Proxy(inner, {
      get: (target, key) => key === 'setUiPrefs'
        ? (patch) => {
          inner.setUiPrefs(patch)
          if (armed && patch.userProfileRepos !== undefined && !('/repo/a' in patch.userProfileRepos)) {
            armed = false
            app.emitState({})
          }
        }
        : Reflect.get(target, key),
    }))
    const toggle = app.q('[data-repo-row-actions="/repo/a"] [data-repo-menu-toggle]') ?? app.q('[data-repo-menu-toggle="/repo/a"]')
    await app.click(toggle)
    await app.click('[data-repo-menu-remove="/repo/a"]')
    await app.click(app.all('button').find((button) => button.textContent?.trim() === '제거'))
    expect(armed).toBe(false)
    // 다시 보인 /repo/a 는 활성 프로필에 다시 기록됐다 — 그래도 그룹에는 없다(묶이지 않은 레포).
    expect(app.lastProfilePatch().userProfileRepos['/repo/a']).toBe('home')
    const groupPatch = writesOf(app, 'repoGroupMembers').at(-1)
    expect(groupPatch?.repoGroupMembers).toEqual({ '/repo/b': 'g1' })
    expect(app.q('[data-repo-group="g1"] [data-repo-group-count]')?.textContent).toBe('1')
    expect(app.q('[data-repo="/repo/a"]')?.classList.contains('is-repo-group-member')).toBe(false)
  })
  it('C1① 프로필 저장이 없으면 「기본」 하나 · 모든 레포 귀속 · 버튼 말고 화면 그대로', async () => {
    const app = await mount({ profiles: null })
    expect(app.profileName()).toBe('기본')
    expect(app.repos()).toEqual(['/repo/a', '/repo/b', '/repo/c'])
    const patch = app.lastProfilePatch()
    expect(patch.userProfiles.map((profile) => profile.name)).toEqual(['기본'])
    expect(Object.keys(patch.userProfileRepos).sort()).toEqual(['/repo/a', '/repo/b', '/repo/c'])
  })
})

/** 저장 칸 쓰기만 — 그 칸을 담은 setUiPrefs 패치 목록. */
const writesOf = (app, key) => app.rec.of('setUiPrefs').filter((patch) => key in patch)
/** 숨은 레포를 건드리지 않고 「개인」 쪽 데이터를 바꿔 그 소비자가 실제로 쓰게 만든 뒤 전환·재렌더를 지난다. */
async function churn(app) {
  await app.switchTo('work')
  await app.switchTo('home')
  await app.push({ revision: 99 })
}

describe('C15 반드시 전체 소비자 — 숨은 프로필 레포 데이터가 전환·재렌더 뒤 남는다(양성 대조: 그 칸 쓰기 ≥1)', () => {
  it('C15 안 읽음 장부 — 숨은 레포의 벨(unreadWorktrees)이 전환·재렌더 뒤에도 저장에 남는다', async () => {
    const app = await mount({ prefsExtra: { unreadWorktrees: ['/repo/c'] } })
    const start = writesOf(app, 'unreadWorktrees').length
    // 보이는 레포 b 의 pane 이 끝남(보고 있지 않음) → 벨이 서며 장부가 쓴다.
    const working = { agentStatus: 'working', agentState: recordAgentTransition({ previousStatus: 'idle', previousState: emptyAgentState(T0), nextStatus: 'working', blockedReason: null, observedAt: T0 + 1000, observedVia: 'event' }) }
    await app.push({ repos: withRepo(app.state.repos, '/repo/b', (repo) => setPane(repo, working)) })
    const idle = { agentStatus: 'idle', agentState: recordAgentTransition({ previousStatus: 'working', previousState: working.agentState, nextStatus: 'idle', blockedReason: null, observedAt: T0 + 2000, observedVia: 'event' }) }
    await app.push({ repos: withRepo(app.state.repos, '/repo/b', (repo) => setPane(repo, idle)) })
    await churn(app)
    const writes = writesOf(app, 'unreadWorktrees').slice(start)
    expect(writes.length).toBeGreaterThanOrEqual(1)
    expect(writes.at(-1).unreadWorktrees).toContain('/repo/b')
    for (const patch of writes) expect(patch.unreadWorktrees).toContain('/repo/c')
  })
  it('C15 수동 순서 정리 — 새 레포가 끼며 쓰는 순서에 숨은 레포가 남는다', async () => {
    const app = await mount({ prefsExtra: { sidebarProjectOrderBy: 'manual', manualRepoOrder: ['/repo/c', '/repo/b', '/repo/a'] } })
    const start = writesOf(app, 'manualRepoOrder').length
    await app.push({ repos: [...app.state.repos, repoRow({ root: '/repo/d', ws: null, paneId: 'pd' })], registry: { ...app.state.registry, roots: ['/repo/a', '/repo/b', '/repo/c', '/repo/d'] } })
    await churn(app)
    const writes = writesOf(app, 'manualRepoOrder').slice(start)
    expect(writes.length).toBeGreaterThanOrEqual(1)
    expect(writes.at(-1).manualRepoOrder).toContain('/repo/d')
    for (const patch of writes) expect(patch.manualRepoOrder).toContain('/repo/c')
  })
  it('C15 수동 순서 — 사이드바 끌어 옮기기 확정(보이는 목록)이 숨은 레포 순서를 지우지 않는다', async () => {
    const app = await mount({ prefsExtra: { sidebarProjectOrderBy: 'manual', manualRepoOrder: ['/repo/c', '/repo/a', '/repo/b'] } })
    expect(app.repos()).toEqual(['/repo/a', '/repo/b'])
    const start = writesOf(app, 'manualRepoOrder').length
    // 보이는 목록에서 b 를 a 앞으로 놓는다 — Sidebar 가 넘긴 확정 콜백 그대로.
    await act(async () => { captured.reorder.onCommit({ source: { kind: 'repo', root: '/repo/b' }, keys: ['/repo/a', '/repo/b'], slot: 0 }) })
    await app.settle()
    expect(app.repos()).toEqual(['/repo/b', '/repo/a'])
    await churn(app)
    const writes = writesOf(app, 'manualRepoOrder').slice(start)
    expect(writes.length).toBeGreaterThanOrEqual(1)
    for (const patch of writes) expect(patch.manualRepoOrder).toContain('/repo/c')
    await app.switchTo('work')
    expect(app.repos()).toEqual(['/repo/c'])
  })
  it('C15 탭 번호 정리 — 새 탭 번호를 쓸 때 숨은 레포 탭의 번호가 남는다', async () => {
    const app = await mount({ prefsExtra: { tabOrdinals: [{ tabId: 't-wc', groupId: 'wc', ordinal: 1 }, { tabId: 't-wa', groupId: 'wa', ordinal: 1 }] } })
    const start = writesOf(app, 'tabOrdinals').length
    // 보이는 레포 a 에 새 탭 — 번호가 배정되며 쓴다.
    await app.push({ repos: withRepo(app.state.repos, '/repo/a', (repo) => ({ ...repo, worktrees: repo.worktrees.map((worktree, index) => (index !== 0 ? worktree : { ...worktree, workspace: { ...worktree.workspace, tabs: [...worktree.workspace.tabs, { ...tab('t-wa2', 'wa', [pane('pa2', 't-wa2', 'wa')]), order: 1 }] } })) })) })
    await churn(app)
    const writes = writesOf(app, 'tabOrdinals').slice(start)
    expect(writes.length).toBeGreaterThanOrEqual(1)
    expect(writes.at(-1).tabOrdinals.some((row) => row.tabId === 't-wa2')).toBe(true)
    for (const patch of writes) expect(patch.tabOrdinals.some((row) => row.tabId === 't-wc')).toBe(true)
  })
  // 보강 3 — 탭 번호·수동 순서 정리는 입력에 없는 키를 원래 지우지 않는다. 아래 두 건은 그 가드만이 숨은 값을 지키는 장면이라
  // 가드 제거 변이가 죽인다(위 두 건은 전체 state 입력도 지켜 가드 제거 단독으로는 살아남는다 — raw/claude/quick-r2-mut-*.txt).
  it('C15 탭 번호 정리 — 숨은 레포의 닫힌 워크스페이스 번호(정리 입력에 없는 키)를 지우지 않는다(보강 3 가드)', async () => {
    const app = await mount({ repos: withRepo(REPOS(), '/repo/c', closeCard), prefsExtra: { tabOrdinals: [{ tabId: 't-wc', groupId: 'wc', ordinal: 1 }, { tabId: 't-wa', groupId: 'wa', ordinal: 1 }] } })
    const start = writesOf(app, 'tabOrdinals').length
    await app.push({ repos: withRepo(app.state.repos, '/repo/a', (repo) => ({ ...repo, worktrees: repo.worktrees.map((worktree, index) => (index !== 0 ? worktree : { ...worktree, workspace: { ...worktree.workspace, tabs: [...worktree.workspace.tabs, { ...tab('t-wa2', 'wa', [pane('pa2', 't-wa2', 'wa')]), order: 1 }] } })) })) })
    await churn(app)
    const writes = writesOf(app, 'tabOrdinals').slice(start)
    expect(writes.length).toBeGreaterThanOrEqual(1)
    expect(writes.at(-1).tabOrdinals.some((row) => row.tabId === 't-wa2')).toBe(true)
    for (const patch of writes) expect(patch.tabOrdinals.some((row) => row.tabId === 't-wc')).toBe(true)
  })
  it('C15 수동 순서 정리 — 숨은 레포 행이 정리 입력에서 잠시 빠져도 저장 순서에서 지우지 않는다(보강 3 가드)', async () => {
    const app = await mount({ prefsExtra: { sidebarProjectOrderBy: 'manual', manualRepoOrder: ['/repo/c', '/repo/b', '/repo/a'] } })
    const start = writesOf(app, 'manualRepoOrder').length
    const rowD = repoRow({ root: '/repo/d', ws: null, paneId: 'pd' })
    const registry = { ...app.state.registry, roots: ['/repo/a', '/repo/b', '/repo/c', '/repo/d'] }
    // 등록에는 c 가 그대로이고 행만 한 번 빠진 상태 + 새 레포 d(쓰기를 일으킨다) → 다음 상태에 c 가 돌아온다.
    await app.push({ repos: [...app.state.repos.filter((repo) => repo.root !== '/repo/c'), rowD], registry })
    await app.push({ repos: [...REPOS(), rowD], registry })
    await churn(app)
    const writes = writesOf(app, 'manualRepoOrder').slice(start)
    expect(writes.length).toBeGreaterThanOrEqual(1)
    expect(writes.at(-1).manualRepoOrder).toContain('/repo/d')
    for (const patch of writes) expect(patch.manualRepoOrder).toContain('/repo/c')
  })
  it('C15 Dock 배지 — 활성 프로필과 무관한 전체 줄 수', async () => {
    const { app } = await notifyRun({ active: 'work' })
    expect(app.badges.length).toBeGreaterThanOrEqual(1)
    expect(app.badges.at(-1)).toBe(3)
  })
  it('C15 OS 알림 판정 — 숨은 프로필 pane 의 질문도 알린다', async () => {
    const { app } = await notifyRun({ active: 'home' })
    const sent = app.rec.of('desktopNotify')
    expect(sent.length).toBe(3)
    // 숨은 레포 c 의 질문이 그 중 하나다(사라지지 않는다).
    expect(sent.some((request) => JSON.stringify(request).includes('pc'))).toBe(true)
  })
})

describe('E5 MRU·팔레트는 활성 프로필 것만', () => {
  it('E5 팔레트 레포·worktree·pane 항목 — 숨은 레포 것 0', async () => {
    const app = await mount()
    await app.key({ key: 'k', code: 'KeyK', metaKey: true })
    const palette = document.querySelector('[data-command-palette]')
    expect(palette).not.toBeNull()
    expect(palette.textContent).toContain('/repo/a')
    expect(palette.textContent).toContain('/repo/b')
    expect(palette.textContent).not.toContain('/repo/c')
  })
  it('E5 MRU — ⌃Tab 홀드 목록에 숨은 레포 pane 0', async () => {
    const app = await mount()
    await app.click('[data-worktree="/repo/b"] [data-worktree-card-surface]')
    await app.key({ key: 'Tab', code: 'Tab', ctrlKey: true })
    const panes = [...document.querySelectorAll('[data-mru-row]')].map((element) => element.getAttribute('data-mru-row'))
    expect(panes.length).toBeGreaterThan(0)
    expect(panes).not.toContain('pc')
  })
})

/** 숨은 프로필 대상으로 간 뒤: 그 프로필 · 그 카드 활성 · 다음 상태 뒤에도 유지(동기화가 되돌리지 않는다). */
async function expectArrived(app, { profile, pane: paneId }) {
  expect(app.profileName()).toBe(profile)
  expect(app.selected()).toBe(paneId)
  await app.push({ revision: app.state.revision + 10 })
  expect(app.profileName()).toBe(profile)
  expect(app.selected()).toBe(paneId)
}

describe('s9(보강 2) 숨은 프로필 카드·pane 으로 가는 명시 이동 전부 — 그 프로필로 전환한 뒤 기존 길 (R1-1)', () => {
  it('s9 작업 화면 「작업 중」 줄(onOpenWorktree) — 열린 카드', async () => {
    const app = await mount()
    await act(async () => { captured.tasks.onOpenWorktree({ repoRoot: '/repo/c', path: '/repo/c' }) })
    await app.settle()
    await expectArrived(app, { profile: '회사', pane: 'pc' })
  })
  it('s9 작업 화면 「작업 중」 줄(onOpenWorktree) — 닫힌 카드는 열기 요청 + 전환', async () => {
    const app = await mount({ repos: withRepo(REPOS(), '/repo/c', closeCard) })
    await act(async () => { captured.tasks.onOpenWorktree({ repoRoot: '/repo/c', path: '/repo/c' }) })
    await app.settle()
    expect(app.profileName()).toBe('회사')
    // 하네스 기록기는 같은 호출을 두 번 적는다(api 와 Proxy) — 값만 본다.
    expect(new Set(app.rec.of('openWorktree').map((input) => input.repoRoot ?? input.root ?? input))).toEqual(new Set(['/repo/c']))
  })
  it('s9 작업 화면 「터미널에서 답하기」(onRevealPane)', async () => {
    const app = await mount()
    await act(async () => { captured.tasks.onRevealPane('pc') })
    await app.settle()
    await expectArrived(app, { profile: '회사', pane: 'pc' })
  })
  it('s9 세션 히스토리 드러내기(onRevealPane)', async () => {
    const app = await mount()
    expect(captured.sessions).not.toBeNull()
    await act(async () => { captured.sessions.onRevealPane('pc') })
    await app.settle()
    await expectArrived(app, { profile: '회사', pane: 'pc' })
  })
  it('s9 세션 히스토리 「그 worktree 로」(onActivateWorktree)', async () => {
    const app = await mount()
    await act(async () => { captured.sessions.onActivateWorktree({ repoRoot: '/repo/c', worktreePath: '/repo/c' }) })
    await app.settle()
    await expectArrived(app, { profile: '회사', pane: 'pc' })
  })
  it('s9 세션 히스토리 「그 worktree 로」 — 닫힌 카드는 열기 요청 + 전환(inboxActivate 의 전환 — R2-claude-3a)', async () => {
    const app = await mount({ repos: withRepo(REPOS(), '/repo/c', closeCard) })
    await act(async () => { captured.sessions.onActivateWorktree({ repoRoot: '/repo/c', worktreePath: '/repo/c' }) })
    await app.settle()
    expect(app.profileName()).toBe('회사')
    expect(new Set(app.rec.of('openWorktree').map((input) => input.repoRoot))).toEqual(new Set(['/repo/c']))
  })
  it('s9 「그 worktree 로」 — 대상 worktree 가 이미 없으면 프로필을 바꾸지 않는다(R2-claude-4)', async () => {
    const app = await mount()
    const before = app.rec.of('setUiPrefs').filter((patch) => 'activeUserProfileId' in patch).length
    await act(async () => { captured.sessions.onActivateWorktree({ repoRoot: '/repo/c', worktreePath: '/repo/c-gone' }) })
    await app.settle()
    expect(app.profileName()).toBe('개인')
    expect(app.rec.of('setUiPrefs').filter((patch) => 'activeUserProfileId' in patch).length).toBe(before)
    expect(app.rec.of('openWorktree')).toEqual([])
    // 대조 — 같은 레포의 있는 worktree 면 전환한다.
    await act(async () => { captured.sessions.onActivateWorktree({ repoRoot: '/repo/c', worktreePath: '/repo/c' }) })
    await app.settle()
    expect(app.profileName()).toBe('회사')
  })
  it('s9 터미널 pane 이름 ⌘클릭(pane 링크)', async () => {
    const app = await mount()
    await act(async () => { activatePaneLink({ event: { metaKey: true }, paneId: 'pc', ownPaneId: 'pa' }) })
    await app.settle()
    await expectArrived(app, { profile: '회사', pane: 'pc' })
  })
  it('s9 대조 — 보이는 프로필 대상이면 프로필이 안 바뀐다(세 화면 같은 입구)', async () => {
    const app = await mount()
    const before = app.rec.of('setUiPrefs').filter((patch) => 'activeUserProfileId' in patch).length
    await act(async () => { captured.tasks.onRevealPane('pb') })
    await app.settle()
    await act(async () => { captured.sessions.onActivateWorktree({ repoRoot: '/repo/a', worktreePath: '/repo/a' }) })
    await app.settle()
    await act(async () => { activatePaneLink({ event: { metaKey: true }, paneId: 'pb', ownPaneId: 'pa' }) })
    await app.settle()
    expect(app.profileName()).toBe('개인')
    expect(app.selected()).toBe('pb')
    expect(app.rec.of('setUiPrefs').filter((patch) => 'activeUserProfileId' in patch).length).toBe(before)
  })
  it('s9 떠난 프로필 기억 = s1 — 이동 뒤 「개인」 으로 돌아오면 떠날 때의 카드', async () => {
    const app = await mount()
    await app.click('[data-worktree="/repo/b"] [data-worktree-card-surface]')
    await act(async () => { captured.sessions.onRevealPane('pc') })
    await app.settle()
    await app.switchTo('home')
    expect(app.selected()).toBe('pb')
  })
  it('s9·s10 공존 — CLI 늦은 요청 대기 중에 사용자가 세 화면 이동으로 전환해도 늦은 요청은 버려진다', async () => {
    const app = await mount()
    await app.reveal('pcx')
    await act(async () => { captured.tasks.onRevealPane('pc') })
    await app.settle()
    await app.switchTo('home')
    await app.push({ repos: withRepo(app.state.repos, '/repo/c', (repo) => ({ ...repo, worktrees: [...repo.worktrees, linked({ root: '/repo/c', path: '/repo/c-x', ws: 'wcx', paneId: 'pcx' })] })) })
    expect(app.profileName()).toBe('개인')
  })
})

describe('E3 도착 시점 귀속 (R1-4)', () => {
  const addD = (app) => ({ repos: [...app.state.repos, repoRow({ root: '/repo/d', ws: null, paneId: 'pd' })], registry: { ...app.state.registry, roots: ['/repo/a', '/repo/b', '/repo/c', '/repo/d'] } })
  it('같은 act 에서 상태 도착 → 전환: 새 root 는 도착 때의 활성(「개인」)', async () => {
    const app = await mount()
    await app.openPopover()
    const item = app.q('[data-user-profile-item="work"]')
    await act(async () => {
      app.emitState(addD(app))
      item.click()
    })
    await app.settle()
    expect(app.profileName()).toBe('회사')
    expect(app.lastProfilePatch().userProfileRepos['/repo/d']).toBe('home')
    expect(app.repos()).toEqual(['/repo/c'])
  })
  it('같은 act 에서 전환 → 상태 도착: 새 root 는 전환 뒤의 활성(「회사」)', async () => {
    const app = await mount()
    await app.openPopover()
    const item = app.q('[data-user-profile-item="work"]')
    await act(async () => {
      item.click()
      app.emitState(addD(app))
    })
    await app.settle()
    expect(app.lastProfilePatch().userProfileRepos['/repo/d']).toBe('work')
    expect(app.repos()).toEqual(['/repo/c', '/repo/d'])
  })
})

describe('귀속 찌꺼기 정리 (R1-claude-2)', () => {
  const STALE = { ...PROFILES, userProfileRepos: { ...PROFILES.userProfileRepos, '/repo/gone': 'work' } }
  it('등록에서 사라진 root 의 귀속을 지우고 · 같은 root 가 다시 나타나면 그때의 활성', async () => {
    const app = await mount({ profiles: STALE })
    expect('/repo/gone' in app.lastProfilePatch().userProfileRepos).toBe(false)
    expect(app.lastProfilePatch().userProfileRepos['/repo/c']).toBe('work')
    await app.push({ repos: [...app.state.repos, repoRow({ root: '/repo/gone', ws: null, paneId: 'pg' })], registry: { ...app.state.registry, roots: ['/repo/a', '/repo/b', '/repo/c', '/repo/gone'] } })
    expect(app.lastProfilePatch().userProfileRepos['/repo/gone']).toBe('home')
    expect(app.repos()).toEqual(['/repo/a', '/repo/b', '/repo/gone'])
  })
  it('레지스트리 읽기 실패(lastError) 상태에서는 지우지 않는다', async () => {
    const app = await mount({ profiles: STALE, registry: { roots: [], lastError: 'read failed' } })
    const writes = app.rec.of('setUiPrefs').filter((patch) => 'userProfileRepos' in patch)
    for (const patch of writes) expect(patch.userProfileRepos['/repo/gone']).toBe('work')
  })
  it('레지스트리 읽기 실패 상태로 상태가 다시 도착해도(receive 경로) 지우지 않는다(R2-claude-3b)', async () => {
    const app = await mount({ profiles: STALE, registry: { roots: [], lastError: 'read failed' } })
    const start = app.rec.of('setUiPrefs').filter((patch) => 'userProfileRepos' in patch).length
    // 새 레포 d 가 귀속 쓰기를 일으킨다(양성 대조) — 레지스트리는 여전히 읽기 실패.
    await app.push({ repos: [...app.state.repos, repoRow({ root: '/repo/d', ws: null, paneId: 'pd' })] })
    const writes = app.rec.of('setUiPrefs').filter((patch) => 'userProfileRepos' in patch).slice(start)
    expect(writes.length).toBeGreaterThanOrEqual(1)
    expect(writes.at(-1).userProfileRepos['/repo/d']).toBe('home')
    for (const patch of writes) expect(patch.userProfileRepos['/repo/gone']).toBe('work')
  })
})

describe('보강 2 — 프로필 전환은 개인 에이전트 화면을 닫지 않는다 (R1-5)', () => {
  const HOME = '/c57t/agents/default'
  const agentHome = { agentId: 'default', home: HOME, tool: { kind: 'ok', tool: 'claude' }, workspace: { workspaceId: 'wag', label: 'default', number: 9, agentStatus: 'idle', focused: false, tabs: [tab('tag', 'wag', [pane('pag', 'tag', 'wag', { cwd: HOME, stableCwd: HOME })])] } }
  const agentOpen = (app) => app.q('[data-agent-chat-page]') !== null
  it('기억 카드가 있는 전환(복원) — 에이전트 화면 그대로', async () => {
    const app = await mount({ agentHomes: [agentHome] })
    await app.click('[data-worktree="/repo/b"] [data-worktree-card-surface]')
    await app.switchTo('work')
    await app.click('[data-agent-chat-row="tag"]')
    expect(agentOpen(app)).toBe(true)
    await app.switchTo('home')
    expect(agentOpen(app)).toBe(true)
    // 뒤의 레포 화면은 기억 카드로 돌아와 있다 — 에이전트 화면을 나오면 그 카드.
    await app.click('[data-worktree="/repo/a"] [data-worktree-card-surface]')
    expect(agentOpen(app)).toBe(false)
  })
  it('기억 카드가 있는 전환 — 복원된 카드가 뒤에 서 있다(에이전트 화면을 닫는 카드 클릭 없이 확인)', async () => {
    const app = await mount({ agentHomes: [agentHome] })
    await app.click('[data-worktree="/repo/b"] [data-worktree-card-surface]')
    await app.switchTo('work')
    await app.click('[data-agent-chat-row="tag"]')
    await app.switchTo('home')
    expect(agentOpen(app)).toBe(true)
    expect(app.q('[data-main-area-content] [data-term-pane-box].is-selected')?.getAttribute('data-term-pane-box')).toBe('pb')
  })
  it('기억 카드가 없는 전환(자동 승격) — 에이전트 화면 그대로', async () => {
    const app = await mount({ agentHomes: [agentHome] })
    await app.click('[data-agent-chat-row="tag"]')
    expect(agentOpen(app)).toBe(true)
    await app.switchTo('work')
    expect(agentOpen(app)).toBe(true)
    expect(app.profileName()).toBe('회사')
  })
  const createFromMenu = async (app, root) => {
    const toggle = app.q(`[data-repo-row-actions="${root}"] [data-repo-menu-toggle]`) ?? app.q(`[data-repo-menu-toggle="${root}"]`) ?? app.q(`[data-repo-toggle="${root}"] [data-repo-actions-menu]`)
    await app.click(toggle)
    await app.click('[data-repo-menu-create-worktree]')
    const input = document.querySelector('[data-worktree-branch-input]')
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set
    await act(async () => { setter.call(input, 'x'); input.dispatchEvent(new Event('input', { bubbles: true })) })
    await act(async () => { document.querySelector('[data-worktree-create-submit]').click() })
    await app.settle()
  }
  const CREATED = { ok: true, workspaceId: 'wax', error: null, rejection: null }
  it('R4-claude-3 만들기 응답 전에 활성 프로필이 바뀌어 응답이 버려지면 에이전트 화면 그대로(leaveAgent 는 채택됐을 때만)', async () => {
    const responders = []
    const app = await mount({ agentHomes: [agentHome], createResponse: () => new Promise((resolve) => { responders.push(resolve) }) })
    await app.click('[data-agent-chat-row="tag"]')
    await createFromMenu(app, '/repo/a')
    expect(responders).toHaveLength(1)
    await app.switchTo('work')
    expect(agentOpen(app)).toBe(true)
    await act(async () => { responders[0](CREATED) })
    await app.settle()
    expect(agentOpen(app)).toBe(true)
    expect(app.profileName()).toBe('회사')
  })
  it('R4-claude-3 대조 — 프로필이 그대로면 만들기 응답이 채택되고 에이전트 화면을 나간다', async () => {
    const responders = []
    const app = await mount({ agentHomes: [agentHome], createResponse: () => new Promise((resolve) => { responders.push(resolve) }) })
    await app.click('[data-agent-chat-row="tag"]')
    await createFromMenu(app, '/repo/a')
    expect(agentOpen(app)).toBe(true)
    await act(async () => { responders[0](CREATED) })
    await app.settle()
    expect(agentOpen(app)).toBe(false)
  })
  it('대조 — s9 명시 이동은 기존대로 에이전트 화면을 나간다', async () => {
    const app = await mount({ agentHomes: [agentHome] })
    await app.click('[data-agent-chat-row="tag"]')
    await act(async () => { captured.sessions.onRevealPane('pc') })
    await app.settle()
    expect(agentOpen(app)).toBe(false)
    expect(app.profileName()).toBe('회사')
  })
})

describe('폴더 고르기 — 이미 있던 레포가 숨은 프로필 것이면 그 이름 (R1-9)', () => {
  it('alreadyRegistered 중 숨은 프로필 것 → 토스트에 그 프로필 이름 · 옮기지 않는다', async () => {
    const app = await mount({ browse: [], alreadyRegistered: ['/repo/c'] })
    await app.click('[data-add-repo]')
    await app.click(app.all('button').find((button) => button.textContent?.includes('폴더')))
    expect(toasts.map((entry) => entry.message).join('\n')).toContain('다른 프로필(회사)에 있다')
    expect(app.repos()).toEqual(['/repo/a', '/repo/b'])
    expect(app.lastProfilePatch()?.userProfileRepos?.['/repo/c'] ?? 'work').toBe('work')
  })
  it('대조 — 보이는 프로필 것이면 이름을 붙이지 않는다', async () => {
    const app = await mount({ browse: [], alreadyRegistered: ['/repo/a'] })
    await app.click('[data-add-repo]')
    await app.click(app.all('button').find((button) => button.textContent?.includes('폴더')))
    const text = toasts.map((entry) => entry.message).join('\n')
    expect(text).toContain('1개는 이미 있었다')
    expect(text).not.toContain('다른 프로필')
  })
})

describe('수정 r2 관찰 1 — 닫힌 숨은 worktree 로 가는 명시 이동: 열기 응답까지 그 프로필 안 자동 승격을 미룬다(코디 답 A)', () => {
  // 「회사」 에 열린 카드 e(we/pe)와 닫힌 카드 c 가 있다. 「개인」 에서 b 를 보다가 c 로 명시 이동 → 응답을 시험이 쥔다.
  const WORK = { ...PROFILES, userProfileRepos: { ...PROFILES.userProfileRepos, '/repo/e': 'work' } }
  const OPENED = { ok: true, workspaceId: 'wc', rejection: null, error: null, deduped: false, parentOpened: false }
  const REFUSED = { ok: false, workspaceId: null, rejection: null, error: 'fake open failed', deduped: false }
  const PATHS = [
    ['작업 화면 onOpenWorktree', () => captured.tasks.onOpenWorktree({ repoRoot: '/repo/c', path: '/repo/c' })],
    ['세션 히스토리 onActivateWorktree(inboxActivate)', () => captured.sessions.onActivateWorktree({ repoRoot: '/repo/c', worktreePath: '/repo/c' })],
  ]
  async function start(go) {
    const box = { respond: null }
    const repos = [...withRepo(REPOS(), '/repo/c', closeCard), repoRow({ root: '/repo/e', ws: 'we', paneId: 'pe' })]
    const app = await mount({ repos, profiles: WORK, openResponse: () => new Promise((resolve) => { box.respond = resolve }) })
    await app.click('[data-worktree="/repo/b"] [data-worktree-card-surface]')
    expect(app.selected()).toBe('pb')
    const points = []
    let seen = app.rec.calls.length
    const mark = (at) => {
      points.push({ at, profile: app.profileName(), selected: app.selected(), mainPanes: app.mainPanes(), calls: app.rec.calls.slice(seen).map((entry) => entry[0]).filter((name) => name !== 'setUiPrefs' && name !== 'reportRendered') })
      seen = app.rec.calls.length
      return points.at(-1)
    }
    mark('t0 개인 · b 선택')
    await act(async () => { go() })
    await app.settle()
    return { app, box, points, mark }
  }
  const record = ({ label, points }) => {
    const raw = process.env.C57_RAW_DIR
    if (raw !== undefined && raw.length > 0) fs.appendFileSync(path.join(raw, 'r2-obs1-timeline.jsonl'), JSON.stringify({ path: label, points }) + '\n')
  }
  for (const [label, go] of PATHS) {
    it(`관찰 1 — ${label}: 응답 전 활성 없음·selectPane 0 → 응답·도착 뒤 연 카드`, async () => {
      const { app, box, points, mark } = await start(go)
      const t1 = mark('t1 누름 뒤 · 열기 응답 전')
      expect(t1.profile).toBe('회사')
      expect(t1.selected).toBe(null)
      expect(t1.mainPanes).toEqual([])
      expect(t1.calls.filter((name) => name === 'selectPane')).toEqual([])
      await app.push({ revision: app.state.revision + 5 })
      const t1b = mark('t1b 응답 전 다음 상태')
      expect(t1b.selected).toBe(null)
      expect(t1b.calls.filter((name) => name === 'selectPane')).toEqual([])
      await act(async () => { box.respond(OPENED) })
      await app.settle()
      const t2 = mark('t2 응답(wc) 뒤 · wc 상태 도착 전')
      expect(t2.selected).toBe(null)
      expect(t2.calls.filter((name) => name === 'selectPane')).toEqual([])
      await app.push({ repos: withRepo(app.state.repos, '/repo/c', () => repoRow({ root: '/repo/c', ws: 'wc', paneId: 'pc' })) })
      mark('t3 wc 상태 도착 뒤')
      await app.push({ revision: app.state.revision + 10 })
      mark('t4 다음 상태')
      record({ label, points })
      for (const point of points.slice(1)) {
        expect(point.profile).toBe('회사')
        expect(['pa', 'pb', 'pe']).not.toContain(point.selected)
      }
      expect(points.at(-2).selected).toBe('pc')
      expect(points.at(-1).selected).toBe('pc')
    })
  }
  it('관찰 1 — 열기가 실패하면 그때 그 프로필 안에서 자동 승격(s1 「아니면」)', async () => {
    const { app, box, points, mark } = await start(PATHS[0][1])
    expect(mark('t1 응답 전').selected).toBe(null)
    await act(async () => { box.respond(REFUSED) })
    await app.settle()
    mark('t2 실패 응답 뒤')
    record({ label: '실패 응답', points })
    expect(app.profileName()).toBe('회사')
    expect(app.selected()).toBe('pe')
  })
  it('관찰 1 — 미룸 중 사용자가 다른 카드를 누르면 그 카드 · 늦은 응답이 활성을 빼앗지 않는다', async () => {
    const { app, box, points, mark } = await start(PATHS[1][1])
    expect(mark('t1 응답 전').selected).toBe(null)
    await app.click('[data-worktree="/repo/e"] [data-worktree-card-surface]')
    expect(mark('t2 e 누름').selected).toBe('pe')
    await act(async () => { box.respond(OPENED) })
    await app.settle()
    await app.push({ repos: withRepo(app.state.repos, '/repo/c', () => repoRow({ root: '/repo/c', ws: 'wc', paneId: 'pc' })) })
    mark('t3 늦은 응답·wc 도착 뒤')
    record({ label: '미룸 중 사용자 클릭', points })
    expect(app.selected()).toBe('pe')
  })
  it('관찰 1 — 미룸 중 사용자가 프로필을 바꾸면 미룸이 풀리고 그 프로필 규칙(기억 카드)을 따른다', async () => {
    const { app, box, points, mark } = await start(PATHS[0][1])
    expect(mark('t1 응답 전').selected).toBe(null)
    await app.switchTo('home')
    expect(mark('t2 개인으로 전환').selected).toBe('pb')
    await act(async () => { box.respond(OPENED) })
    await app.settle()
    await app.push({ repos: withRepo(app.state.repos, '/repo/c', () => repoRow({ root: '/repo/c', ws: 'wc', paneId: 'pc' })) })
    mark('t3 늦은 응답·wc 도착 뒤')
    record({ label: '미룸 중 프로필 전환', points })
    expect(app.profileName()).toBe('개인')
    expect(app.selected()).toBe('pb')
  })
  it('관찰 1 — 미룸 중 기억 카드가 없는 프로필로 바꿔도(자동 승격) 늦은 응답이 숨은 카드로 활성을 가져가지 않는다', async () => {
    const { app, box, points, mark } = await start(PATHS[0][1])
    expect(mark('t1 응답 전').selected).toBe(null)
    // 「개인」 의 기억 카드 b 가 그 사이 닫힌다 → 돌아가면 기억 복원 없이 자동 승격(a).
    await app.push({ repos: withRepo(app.state.repos, '/repo/b', closeCard) })
    await app.switchTo('home')
    expect(mark('t2 개인으로 전환(기억 카드 닫힘)').selected).toBe('pa')
    await act(async () => { box.respond(OPENED) })
    await app.settle()
    await app.push({ repos: withRepo(app.state.repos, '/repo/c', () => repoRow({ root: '/repo/c', ws: 'wc', paneId: 'pc' })) })
    await app.push({ revision: app.state.revision + 10 })
    mark('t3 늦은 응답·wc 도착 뒤')
    record({ label: '미룸 중 기억 없는 전환', points })
    expect(app.profileName()).toBe('개인')
    expect(app.selected()).toBe('pa')
  })
  it('대조 — 같은 프로필 안 닫힌 카드는 미루지 않는다(응답 전 지금 카드 그대로)', async () => {
    const box = { respond: null }
    const app = await mount({ repos: withRepo(REPOS(), '/repo/a', closeCard), openResponse: () => new Promise((resolve) => { box.respond = resolve }) })
    await app.click('[data-worktree="/repo/b"] [data-worktree-card-surface]')
    await act(async () => { captured.tasks.onOpenWorktree({ repoRoot: '/repo/a', path: '/repo/a' }) })
    await app.settle()
    expect(app.selected()).toBe('pb')
    await app.push({ revision: app.state.revision + 5 })
    expect(app.selected()).toBe('pb')
  })
})

describe('수정 r3 — 기다리는 열기의 목적지가 더는 현재가 아니면(사용자가 활성 프로필을 바꿈·대상 레포가 활성 프로필 밖으로) 그 의도·미룸을 버린다(R3-claude-1·2)', () => {
  // 관찰 1 과 같은 장면: 「회사」 에 열린 카드 e(we/pe)·닫힌 카드 c, 「개인」 에서 b 를 보다가 작업 화면으로 c 에 명시 이동 — 응답은 시험이 쥔다.
  const WORK = { ...PROFILES, userProfileRepos: { ...PROFILES.userProfileRepos, '/repo/e': 'work' } }
  const OPENED = { ok: true, workspaceId: 'wc', rejection: null, error: null, deduped: false, parentOpened: false }
  const arriveC = (app) => app.push({ repos: withRepo(app.state.repos, '/repo/c', () => repoRow({ root: '/repo/c', ws: 'wc', paneId: 'pc' })) })
  async function held({ profiles = WORK, extraRepos = [] } = {}) {
    const responders = []
    const repos = [...withRepo(REPOS(), '/repo/c', closeCard), repoRow({ root: '/repo/e', ws: 'we', paneId: 'pe' }), ...extraRepos]
    const app = await mount({ repos, profiles, openResponse: () => new Promise((resolve) => { responders.push(resolve) }) })
    await app.click('[data-worktree="/repo/b"] [data-worktree-card-surface]')
    expect(app.selected()).toBe('pb')
    await act(async () => { captured.tasks.onOpenWorktree({ repoRoot: '/repo/c', path: '/repo/c' }) })
    await app.settle()
    expect(app.profileName()).toBe('회사')
    expect(app.selected()).toBe(null)
    const respond = async (index, value) => { await act(async () => { responders[index](value) }); await app.settle() }
    return { app, respond, responders }
  }
  const openSettings = async (app) => { await app.openPopover(); await app.click('[data-user-profile-settings]') }
  const moveRepo = async (app, root, to) => {
    const toggle = app.q(`[data-repo-row-actions="${root}"] [data-repo-menu-toggle]`) ?? app.q(`[data-repo-menu-toggle="${root}"]`) ?? app.q(`[data-repo-toggle="${root}"] [data-repo-actions-menu]`)
    if (toggle === null) throw new Error('레포 ⋯ 단추 없음')
    await app.click(toggle)
    await app.click(`[data-repo-menu-move="${to}"]`)
  }

  it('r3 m2 미룸 중 새 프로필 만들기 — 빈 프로필·활성 없음(s2), 늦은 응답이 숨은 카드를 활성으로 가져가지 않는다(리뷰어 프로브)', async () => {
    const { app, respond } = await held()
    await app.openPopover()
    await app.click('[data-user-profile-new]')
    await app.typeName('기타')
    await app.key({ key: 'Enter' })
    expect(app.profileName()).toBe('기타')
    expect(app.selected()).toBe(null)
    await respond(0, OPENED)
    await arriveC(app)
    await app.push({ revision: app.state.revision + 10 })
    expect(app.profileName()).toBe('기타')
    expect(app.selected()).toBe(null)
  })
  it('r3 m3 미룸 중 활성 프로필 삭제(기억 카드 닫힘) — 남은 첫 프로필에서 곧바로 s1 규칙(자동 승격), 늦은 응답은 버림', async () => {
    const { app, respond } = await held()
    await app.push({ repos: withRepo(app.state.repos, '/repo/b', closeCard) })
    await openSettings(app)
    await app.click('[data-user-profile-delete="work"]')
    await app.click('[data-user-profile-delete-yes="work"]')
    await app.click('[data-settings-back]')
    expect(app.profileName()).toBe('개인')
    // 응답 전 — 기다리던 열기를 버렸으므로 미룸 없이 그 프로필 안 승격(옮겨 온 e 보다 앞의 a).
    expect(app.selected()).toBe('pa')
    await respond(0, OPENED)
    await arriveC(app)
    await app.push({ revision: app.state.revision + 10 })
    expect(app.profileName()).toBe('개인')
    expect(app.selected()).toBe('pa')
  })
  it('r3 m3 미룸 중 활성 프로필 삭제(기억 카드 열림) — s1 기억 카드, 늦은 응답은 버림', async () => {
    const { app, respond } = await held()
    await openSettings(app)
    await app.click('[data-user-profile-delete="work"]')
    await app.click('[data-user-profile-delete-yes="work"]')
    await app.click('[data-settings-back]')
    expect(app.profileName()).toBe('개인')
    expect(app.selected()).toBe('pb')
    await respond(0, OPENED)
    await arriveC(app)
    expect(app.selected()).toBe('pb')
  })
  it('r3 m4 미룸 중 숨은 프로필 삭제 — 활성 프로필·목적지 그대로, 미룸 유지 → 응답 뒤 연 카드', async () => {
    const profiles = { ...WORK, userProfiles: [...WORK.userProfiles, { id: 'etc', name: '기타' }] }
    const { app, respond } = await held({ profiles })
    await openSettings(app)
    await app.click('[data-user-profile-delete="etc"]')
    await app.click('[data-user-profile-delete-yes="etc"]')
    await app.click('[data-settings-back]')
    expect(app.lastProfilePatch().userProfiles.map((profile) => profile.id)).toEqual(['home', 'work'])
    expect(app.profileName()).toBe('회사')
    expect(app.selected()).toBe(null)
    await respond(0, OPENED)
    await arriveC(app)
    expect(app.selected()).toBe('pc')
  })
  it('r3 m5 미룸 중 대상 레포(c)를 다른 프로필로 옮김 — 곧바로 그 프로필 안 승격(e), 늦은 응답은 버림(E4)', async () => {
    const { app, respond } = await held()
    await moveRepo(app, '/repo/c', 'home')
    expect(app.repos()).toEqual(['/repo/e'])
    expect(app.profileName()).toBe('회사')
    expect(app.selected()).toBe('pe')
    await respond(0, OPENED)
    await arriveC(app)
    await app.push({ revision: app.state.revision + 10 })
    expect(app.selected()).toBe('pe')
  })
  it('r3 m5 대조 — 미룸 중 다른 레포(e)를 옮겨도 목적지 그대로, 응답 뒤 연 카드', async () => {
    const { app, respond } = await held()
    await moveRepo(app, '/repo/e', 'home')
    expect(app.repos()).toEqual(['/repo/c'])
    expect(app.selected()).toBe(null)
    await respond(0, OPENED)
    await arriveC(app)
    expect(app.selected()).toBe('pc')
  })
  it('r3 m6 미룸 중 이름 바꾸기 — 목적지 그대로, 응답 뒤 연 카드', async () => {
    const { app, respond } = await held()
    await openSettings(app)
    await app.click('[data-user-profile-rename="work"]')
    const input = app.q('[data-user-profile-rename-input="work"]')
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set
    await act(async () => { setter.call(input, '업무'); input.dispatchEvent(new Event('input', { bubbles: true })) })
    await app.click('[data-user-profile-rename-save="work"]')
    await app.click('[data-settings-back]')
    expect(app.profileName()).toBe('업무')
    expect(app.selected()).toBe(null)
    await respond(0, OPENED)
    await arriveC(app)
    expect(app.selected()).toBe('pc')
  })
  // R4-grok-1 코디 프로브(raw/coord/r4-probe) — 프로필 변경과 응답이 한 배치·같은 태스크에 와도 숨은 pane 에 selectPane 이 나가지 않는다.
  const selectPanesSince = (app, before) => app.rec.calls.slice(before).filter(([name]) => name === 'selectPane').map(([, arg]) => arg?.paneId)
  it('final 양성 대조 — 프로필 변경 없이 응답만(wc 이미 도착)이면 selectPane pc 가 나간다(아래 두 시험의 기록기 대조)', async () => {
    const { app, responders } = await held()
    await arriveC(app)
    const before = app.rec.calls.length
    await act(async () => { responders[0](OPENED) })
    await app.settle()
    expect(selectPanesSince(app, before)).toContain('pc')
  })
  it('final 새 프로필 만들기(Enter)와 열기 응답이 한 act 배치 — 숨은 pane selectPane 0 · 「기타」 · 선택 없음(R4-grok-1)', async () => {
    const { app, responders } = await held()
    await arriveC(app)
    await app.openPopover()
    await app.click('[data-user-profile-new]')
    await app.typeName('기타')
    const before = app.rec.calls.length
    const input = app.q('[data-user-profile-new-input]')
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); responders[0](OPENED) })
    await app.settle()
    expect(app.profileName()).toBe('기타')
    expect(app.selected()).toBe(null)
    expect(selectPanesSince(app, before)).not.toContain('pc')
  })
  it('final 새 프로필 만들기 — act 없이 실제 Enter keydown 직후 같은 태스크에서 응답 · 숨은 pane selectPane 0(R4-grok-1)', async () => {
    const { app, responders } = await held()
    await arriveC(app)
    await app.openPopover()
    await app.click('[data-user-profile-new]')
    await app.typeName('기타')
    const before = app.rec.calls.length
    const input = app.q('[data-user-profile-new-input]')
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', false)
    try {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      responders[0](OPENED)
      await new Promise((resolve) => setTimeout(resolve, 100))
    } finally {
      Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)
    }
    await app.settle()
    expect(app.profileName()).toBe('기타')
    expect(app.selected()).toBe(null)
    expect(selectPanesSince(app, before)).not.toContain('pc')
  })
  it('final 채택 뒤 도착 전(보류) 새 프로필 만들기 — 도착해도 숨은 카드가 활성으로 남지 않는다(R4-claude-2 P1)', async () => {
    const { app, respond } = await held()
    await respond(0, OPENED)
    expect(app.selected()).toBe(null)
    await app.openPopover()
    await app.click('[data-user-profile-new]')
    await app.typeName('기타')
    await app.key({ key: 'Enter' })
    expect(app.profileName()).toBe('기타')
    expect(app.selected()).toBe(null)
    await arriveC(app)
    await app.push({ revision: app.state.revision + 10 })
    expect(app.selected()).toBe(null)
  })
  it('final 채택 뒤 도착 전 프로필 A→B→A — 요청 뒤 사용자가 활성 프로필을 바꿨으므로 버림, 그 프로필 안 승격(R4-claude-2 P2)', async () => {
    const { app, respond } = await held()
    await respond(0, OPENED)
    await app.switchTo('home')
    await app.switchTo('work')
    expect(app.profileName()).toBe('회사')
    await arriveC(app)
    await app.push({ revision: app.state.revision + 10 })
    expect(app.selected()).toBe('pe')
  })
  it('r3 m7 미룸 없는 열기도 같은 규칙 — 보이는 닫힌 카드를 여는 중 새 프로필을 만들면 늦은 응답이 활성을 가져가지 않는다', async () => {
    const responders = []
    const app = await mount({ repos: withRepo(REPOS(), '/repo/a', closeCard), openResponse: () => new Promise((resolve) => { responders.push(resolve) }) })
    await app.click('[data-worktree="/repo/b"] [data-worktree-card-surface]')
    await act(async () => { captured.tasks.onOpenWorktree({ repoRoot: '/repo/a', path: '/repo/a' }) })
    await app.settle()
    expect(app.selected()).toBe('pb')
    await app.openPopover()
    await app.click('[data-user-profile-new]')
    await app.typeName('기타')
    await app.key({ key: 'Enter' })
    await act(async () => { responders[0]({ ...OPENED, workspaceId: 'wa' }) })
    await app.settle()
    await app.push({ repos: withRepo(app.state.repos, '/repo/a', () => repoRow({ root: '/repo/a', ws: 'wa', paneId: 'pa' })) })
    expect(app.profileName()).toBe('기타')
    expect(app.selected()).toBe(null)
  })
  it('r3 m8 미룸 중 다른 열기 — 새 의도가 앞 미룸을 무효로 한다(held 순번 가드): 그 프로필 안 승격이 다시 돈다', async () => {
    // 「회사」 에 닫힌 카드 f 가 하나 더 있다 — 미룸 중 f 를 (같은 프로필 안이라 미룸 없이) 연다.
    const profiles = { ...WORK, userProfileRepos: { ...WORK.userProfileRepos, '/repo/f': 'work' } }
    const { app, respond } = await held({ profiles, extraRepos: [closeCard(repoRow({ root: '/repo/f', ws: 'wf', paneId: 'pf' }))] })
    await act(async () => { captured.tasks.onOpenWorktree({ repoRoot: '/repo/f', path: '/repo/f' }) })
    await app.settle()
    await app.push({ revision: app.state.revision + 5 })
    // 앞 열기(c)의 미룸은 더는 지금 의도가 아니다 — 활성이 비면 그 프로필 안에서 승격한다.
    expect(app.selected()).toBe('pe')
    await respond(0, OPENED)
    await arriveC(app)
    expect(app.selected()).toBe('pe')
  })
  it('r3 m9 보이는 프로필의 닫힌 카드로 가는 이동은 미룸을 걸지 않는다 — 응답 전에 지금 카드가 닫히면 곧바로 그 프로필 안 승격', async () => {
    const responders = []
    const repos = [...withRepo(REPOS(), '/repo/a', closeCard), repoRow({ root: '/repo/d', ws: 'wd', paneId: 'pd' })]
    const profiles = { ...PROFILES, userProfileRepos: { ...PROFILES.userProfileRepos, '/repo/d': 'home' } }
    const app = await mount({ repos, profiles, openResponse: () => new Promise((resolve) => { responders.push(resolve) }) })
    await app.click('[data-worktree="/repo/b"] [data-worktree-card-surface]')
    await act(async () => { captured.tasks.onOpenWorktree({ repoRoot: '/repo/a', path: '/repo/a' }) })
    await app.settle()
    expect(app.selected()).toBe('pb')
    // 응답 전 b 가 닫힌다 — 미룸이 없으므로 「개인」 안 승격(d). 미룸이 걸렸다면 활성이 비었다.
    await app.push({ repos: withRepo(app.state.repos, '/repo/b', closeCard) })
    expect(app.selected()).toBe('pd')
  })
  it('r3 m10 기한 — 응답이 기한까지 안 오면 그 프로필 안 승격 · 그 뒤 늦은 성공은 목적지가 아직 현재라 연 카드로(s10·E4 — 프로필 그대로·c 보임)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    try {
      const { app, respond } = await held()
      expect(app.selected()).toBe(null)
      // 기한 = 2 × 레포 수(a·b·c·e 4) × 18초.
      await act(async () => { vi.advanceTimersByTime(2 * 4 * 18_000 + 1) })
      await app.settle()
      expect(app.profileName()).toBe('회사')
      expect(app.selected()).toBe('pe')
      await respond(0, OPENED)
      await arriveC(app)
      expect(app.profileName()).toBe('회사')
      expect(app.selected()).toBe('pc')
    } finally {
      vi.useRealTimers()
    }
  })
  it('r3 m10 대조 — 기한 직전에는 아직 미룸(활성 없음)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    try {
      const { app } = await held()
      await act(async () => { vi.advanceTimersByTime(2 * 4 * 18_000 - 5_000) })
      await app.settle()
      expect(app.selected()).toBe(null)
    } finally {
      vi.useRealTimers()
    }
  })
})
