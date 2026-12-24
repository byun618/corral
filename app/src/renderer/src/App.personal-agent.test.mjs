// @vitest-environment happy-dom
/* global window, document, requestAnimationFrame, setTimeout, KeyboardEvent, process */
// CORR-47 — 개인 에이전트 섹션·가운데 대화. 실제 App 마운트 + 진짜 `TerminalPane`(xterm 만 가짜 — App.reveal-cover.test.mjs 와 같은 걸음).
// 판정은 DOM 만이 아니라 원천에서도 읽는다: 가짜 `window.corral` 호출 기록(syncTermGroups·selectPane·setUiPrefs·openAgentChat·createRow …).
// 합성 state = 레포 worktree 둘(`/r` 탭 t1·t2, `/r-b` 탭 t3) + 에이전트 집(지어낸 경로) workspace wa(탭 ta·tb).
import { act, Component, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KeybindingStore } from '../../main/keybindings.js'
import { UiPrefsStore } from '../../main/ui-prefs.js'
import { EMPTY_SESSION_DIGEST } from '../../shared/types.js'
import { emptyAgentState } from '../../shared/agent-state.js'

const toasts = []
vi.mock('sonner', () => ({ toast: (message) => { toasts.push(message) }, Toaster: () => null }))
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

const HOME = '/Users/Shared/c47t/agents/default'
const pane = (paneId, tabId, workspaceId, extra = {}) => ({ paneId, tabId, workspaceId, title: '', agent: null, agentStatus: 'idle', agentState: emptyAgentState(0), cwd: null, focused: paneId === 'p1', agentSession: null, digest: EMPTY_SESSION_DIGEST, ...extra })
const tab = (tabId, workspaceId, number, panes) => ({ tabId, workspaceId, label: '', number, order: number - 1, agentStatus: 'idle', focused: tabId === 't1', panes, digest: EMPTY_SESSION_DIGEST })
const gitStatus = (branch) => ({ branch, upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, dirty: false })
const worktree = ({ path: worktreePath, branch, isLinked, workspaceId, number, tabs }) => ({
  path: worktreePath, branch, isLinked, openWorkspaceId: workspaceId, gitStatus: gitStatus(branch), displayName: null, comment: null, parentPath: isLinked ? '/r' : null,
  workspace: { workspaceId, label: branch, number, agentStatus: 'idle', focused: workspaceId === 'w1', tabs },
})
const agentPane = (paneId, tabId, status = 'idle', extra = {}) => pane(paneId, tabId, 'wa', { agent: 'claude', agentStatus: status, cwd: HOME, stableCwd: HOME, ...extra })
const agentTab = (tabId, number, panes) => tab(tabId, 'wa', number, panes)
const agentHome = (tabs) => ({ agentId: 'default', home: HOME, tool: { kind: 'ok', tool: 'claude' }, workspace: tabs === null ? null : { workspaceId: 'wa', label: 'default', number: 9, agentStatus: 'idle', focused: false, tabs } })
const AGENT_TABS = () => [agentTab('ta', 1, [agentPane('pa1', 'ta', 'working')]), agentTab('tb', 2, [agentPane('pb1', 'tb', 'done')])]

/** 원천 기록 — 호출 이름·인자. */
function recorder() {
  const calls = []
  const of = (name) => calls.filter((entry) => entry[0] === name).map((entry) => entry[1])
  return { calls, of }
}

async function mount({ agentHomes = [agentHome(AGENT_TABS())], rightPanelOpen = false, retainedAgents = [] } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'c47-app-'))
  const store = new KeybindingStore(folder)
  store.load()
  const prefs = { ...new UiPrefsStore(folder).get(), sidebarCollapsed: false, rightPanelOpen, rightPanelView: 'scm' }
  let state = {
    revision: 1, sessions: [], sessionsError: null, selectedSession: null, sessionNote: null, link: { phase: 'live' }, backend: { kind: 'ok' },
    registry: { file: path.join(folder, 'registry'), roots: ['/r'], lastError: null }, registryGeneration: 0,
    repos: [{ root: '/r', name: 'r', error: null, worktrees: [
      worktree({ path: '/r', branch: 'main', isLinked: false, workspaceId: 'w1', number: 1, tabs: [tab('t1', 'w1', 1, [pane('p1', 't1', 'w1')]), tab('t2', 'w1', 2, [pane('p2', 't2', 'w1')])] }),
      worktree({ path: '/r-b', branch: 'feat-b', isLinked: true, workspaceId: 'w2', number: 2, tabs: [tab('t3', 'w2', 1, [pane('p3', 't3', 'w2')])] }),
    ] }],
    terminal: { paneId: null, phase: 'idle', cols: null, rows: null, lastError: null, mouseReporting: false }, terminalGroups: [], integrations: [],
    retainedAgents, diagnostics: false, home: folder, orchestrationLineage: { state: 'ready', entries: [] }, herdrTabIds: null,
    agentHomes,
  }
  const rec = recorder()
  const revealListeners = []
  const stateListeners = []
  const openQueue = []
  const api = {
    getState: async () => state,
    getUiPrefs: async () => prefs,
    getKeybindings: async () => store.get(),
    onRevealPane: (listener) => { revealListeners.push(listener); return () => { revealListeners.splice(revealListeners.indexOf(listener), 1) } },
    onState: (listener) => { stateListeners.push(listener); return () => { stateListeners.splice(stateListeners.indexOf(listener), 1) } },
    // 레포 화면 양성 대조용 — 분할은 거절로 답한다(화면은 그대로, 호출 기록만 남는다).
    splitPane: async (input) => { rec.calls.push(['splitPane', input]); return { ok: false, error: 'fake split refused' } },
    openAgentChat: () => {
      rec.calls.push(['openAgentChat', null])
      return new Promise((resolve, reject) => openQueue.push({ resolve, reject }))
    },
  }
  const record = (key) => (...args) => { rec.calls.push([key, args[0]]); return Promise.resolve(null) }
  const syncRecord = (key) => (...args) => { rec.calls.push([key, args[0]]) }
  Reflect.set(window, 'corral', new Proxy(api, {
    get: (target, key) => {
      if (typeof key === 'string' && key in target) return target[key]
      if (String(key).startsWith('on')) return () => () => {}
      if (key === 'syncTermGroups' || key === 'setUiPrefs') return syncRecord(String(key))
      return record(String(key))
    },
  }))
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
    const element = q(selector)
    if (element === null) throw new Error(`없음: ${selector}`)
    await act(async () => { element.click() })
    await settle()
  }
  return {
    q, all, click, settle, rec,
    get state() { return state },
    push: async (patch) => {
      state = { ...state, revision: state.revision + 1, ...patch }
      await act(async () => { for (const listener of stateListeners) listener(state) })
      await settle()
    },
    reveal: async (paneId) => { await act(async () => { for (const listener of revealListeners) listener(paneId) }); await settle() },
    key: async (init) => {
      await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })) })
      await settle()
    },
    /** 가장 오래 기다리는 「새 대화」 요청에 답한다. */
    answer: async (result) => {
      const pending = openQueue.shift()
      if (pending === undefined) throw new Error('대기 중인 openAgentChat 없음')
      await act(async () => { if (result instanceof Error) pending.reject(result); else pending.resolve(result) })
      await settle()
    },
    /** 덮개·가운데·선택을 한 값으로. */
    view: () => {
      const content = q('[data-main-area-content]')
      const page = q('[data-agent-chat-page]')
      return {
        agent: page !== null,
        covered: content.classList.contains('is-covered') && (content.inert === true || content.hasAttribute('inert')),
        chatPane: page?.querySelector('[data-term-pane-box]')?.getAttribute('data-term-pane-box') ?? null,
        empty: page?.querySelector('[data-agent-chat-empty]') !== null && page !== null,
        tasks: q('[data-tasks-page]') !== null && !q('[data-tasks-page]').classList.contains('is-closed'),
        rightPanel: q('[data-right-panel]')?.getAttribute('data-right-panel') ?? null,
      }
    },
    /** 레포 화면의 모양(선택 pane·탭·영역) — 에이전트 화면 동안 바뀌면 안 된다. */
    repoShape: () => ({
      selected: q('[data-main-area-content] [data-term-pane-box].is-selected')?.getAttribute('data-term-pane-box') ?? null,
      panes: all('[data-main-area-content] [data-term-pane-box]').map((element) => element.getAttribute('data-term-pane-box')),
      tabs: all('[data-main-area-content] [data-main-tab]').map((element) => element.getAttribute('data-main-tab')),
    }),
    lastSync: () => rec.of('syncTermGroups').at(-1) ?? [],
    selects: () => rec.of('selectPane').map((input) => input.paneId),
    focusedPane: () => document.activeElement?.closest?.('[data-term-pane-box]')?.getAttribute('data-term-pane-box') ?? null,
  }
}

const agentGroup = (groups) => groups.find((group) => group.groupId === 'personal-agent') ?? null
const rightPanelWrites = (app) => app.rec.of('setUiPrefs').filter((patch) => 'rightPanelOpen' in patch)

describe('C1 섹션·행', () => {
  it('레포 섹션과 따로 머리가 있는 섹션 — 대화 행 탭마다, 에이전트 pane 은 레포 섹션에 0행', async () => {
    const app = await mount()
    expect(app.q('[data-render-error]')).toBeNull()
    expect(app.q('[data-personal-agent-header]')?.textContent).toBe('개인 에이전트')
    expect(app.q('[data-repos-header]')).not.toBeNull()
    expect(app.all('[data-agent-chat-row]').map((row) => row.getAttribute('data-agent-chat-row'))).toEqual(['ta', 'tb'])
    expect(app.q('[data-agent-new-chat]')?.getAttribute('aria-label')).toBe('새 대화')
    const repoList = app.q('[data-repo-list]')
    expect(repoList.innerHTML).not.toContain('pa1')
    expect(repoList.innerHTML).not.toContain('pb1')
  })
  it('agentHomes 가 빈 배열이면 섹션 없음 — 렌더 오류 0', async () => {
    const app = await mount({ agentHomes: [] })
    expect(app.q('[data-render-error]')).toBeNull()
    expect(app.q('[data-personal-agent-section]')).toBeNull()
    expect(app.q('[data-repo-list]')).not.toBeNull()
  })
})

describe('C2 가운데 대화', () => {
  it('대화 행 → 레포 화면이 덮이고 그 pane 터미널이 마운트 · 영역 선언·selectPane 이 그 pane · 다른 대화로 바뀜 · 레포 모양 그대로', async () => {
    const app = await mount()
    await app.settle()
    const before = app.repoShape()
    expect(before.selected).toBe('p1')
    await app.click('[data-agent-chat-row="ta"]')
    expect(app.view()).toMatchObject({ agent: true, covered: true, chatPane: 'pa1' })
    expect(agentGroup(app.lastSync())).toMatchObject({ tabId: 'ta', activePaneId: 'pa1', active: true })
    expect(app.lastSync().filter((group) => group.active)).toHaveLength(1)
    expect(app.selects()).toContain('pa1')
    expect(app.focusedPane()).toBe('pa1')
    await app.click('[data-agent-chat-row="tb"]')
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pb1' })
    expect(agentGroup(app.lastSync())).toMatchObject({ tabId: 'tb', activePaneId: 'pb1' })
    expect(app.selects().at(-1)).toBe('pb1')
    expect(app.repoShape()).toEqual(before)
  })
})

describe('C3 상태 표', () => {
  const opened = (paneId, tabId) => ({ kind: 'opened', agentId: 'default', workspaceId: 'wa', tabId, paneId, createdWorkspace: false })
  const withNewTab = () => ({ agentHomes: [agentHome([...AGENT_TABS(), agentTab('tc', 3, [agentPane('pc1', 'tc', 'idle')])])] })

  it('S1 「새 대화」 — openAgentChat 1회, 응답 전 두 번째 요청 없음', async () => {
    const app = await mount()
    await app.click('[data-agent-new-chat]')
    expect(app.q('[data-agent-new-chat]').disabled).toBe(true)
    await act(async () => { app.q('[data-agent-new-chat]').click() })
    expect(app.rec.of('openAgentChat')).toHaveLength(1)
    await app.answer(opened('pa1', 'ta'))
    expect(app.q('[data-agent-new-chat]').disabled).toBe(false)
  })
  it('S2 opened — pane 이 이미 있으면 그 대화, 아직 없으면 push 로 나타날 때 띄운다', async () => {
    const app = await mount()
    await app.click('[data-agent-new-chat]')
    await app.answer(opened('pc1', 'tc'))
    expect(app.view().agent).toBe(false)
    await app.push(withNewTab())
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pc1' })
    expect(agentGroup(app.lastSync())).toMatchObject({ tabId: 'tc', activePaneId: 'pc1' })
  })
  it('S3 응답 전 다른 목적지(레포 카드)를 고르면 화면을 옮기지 않는다 — 새 대화 행만 나타난다', async () => {
    const app = await mount()
    await app.click('[data-agent-new-chat]')
    await app.click('[data-worktree="/r-b"] [data-worktree-card-surface]')
    await app.answer(opened('pc1', 'tc'))
    await app.push(withNewTab())
    expect(app.view().agent).toBe(false)
    expect(app.all('[data-agent-chat-row]').map((row) => row.getAttribute('data-agent-chat-row'))).toEqual(['ta', 'tb', 'tc'])
  })
  it('S3 응답 뒤 pane 이 나타나기 전 다른 대화를 고르면 그 대화가 그대로', async () => {
    const app = await mount()
    await app.click('[data-agent-new-chat]')
    await app.answer(opened('pc1', 'tc'))
    await app.click('[data-agent-chat-row="tb"]')
    await app.push(withNewTab())
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pb1' })
  })
  it('S4 not_ready — 「잠시 뒤 다시」 안내, 화면·선택 무변화, 재시도 없음', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    const selects = app.selects().length
    await app.click('[data-agent-new-chat]')
    await app.answer({ kind: 'rejected', reason: 'not_ready', message: 'link not live' })
    expect(toasts.at(-1)).toContain('잠시 뒤 다시')
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pa1' })
    expect(app.selects().length).toBe(selects)
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
    expect(app.rec.of('openAgentChat')).toHaveLength(1)
    expect(app.q('[data-agent-new-chat]').disabled).toBe(false)
  })
  it('S5 그 밖의 거절 — 사유 안내, 화면 무변화, 단추 다시 활성', async () => {
    const app = await mount()
    await app.click('[data-agent-new-chat]')
    await app.answer({ kind: 'rejected', reason: 'launch_failed', message: 'herdr refused' })
    expect(toasts.at(-1)).toContain('herdr refused')
    expect(app.view().agent).toBe(false)
    expect(app.q('[data-agent-new-chat]').disabled).toBe(false)
  })
  it('S6 IPC reject — 처리되지 않은 rejection 0, 실패 안내, 단추 다시 활성', async () => {
    const unhandled = []
    const onUnhandled = (reason) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    cleanups.push(() => process.off('unhandledRejection', onUnhandled))
    const app = await mount()
    await app.click('[data-agent-new-chat]')
    await app.answer(new Error('request timed out'))
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    expect(unhandled).toEqual([])
    expect(toasts.at(-1)).toContain('새 대화를 열지 못했습니다')
    expect(app.view().agent).toBe(false)
    expect(app.q('[data-agent-new-chat]').disabled).toBe(false)
  })
  it('S7 보던 대화의 탭이 사라지면 에이전트 화면에 머물고 빈 안내 · 영역 선언에서 빠진다', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    await app.push({ agentHomes: [agentHome([agentTab('tb', 2, [agentPane('pb1', 'tb', 'done')])])] })
    expect(app.view()).toMatchObject({ agent: true, covered: true, chatPane: null, empty: true })
    expect(agentGroup(app.lastSync())).toBeNull()
    expect(app.q('[data-agent-chat-row].is-active')).toBeNull()
  })
  it('S8 에이전트 workspace 가 null 이 되면 S7 과 같고 섹션은 빈 상태', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    await app.push({ agentHomes: [agentHome(null)] })
    expect(app.view()).toMatchObject({ agent: true, covered: true, chatPane: null, empty: true })
    expect(agentGroup(app.lastSync())).toBeNull()
    expect(app.q('[data-personal-agent-empty]')).not.toBeNull()
  })
  it('S9 레포 화면에서 에이전트 상태가 바뀌면(요청 없음) 점만 바뀐다 — 선택·화면·selectPane 무변화', async () => {
    const app = await mount()
    await app.settle()
    const shape = app.repoShape()
    const selects = app.selects().length
    expect(app.q('[data-agent-chat-row="ta"] [data-agent-dot]').getAttribute('data-agent-dot')).toBe('working')
    await app.push({ agentHomes: [agentHome([agentTab('ta', 1, [agentPane('pa1', 'ta', 'blocked', { agentState: { ...emptyAgentState(0), blockedReason: 'question' } })]), agentTab('tb', 2, [agentPane('pb1', 'tb', 'done')])])] })
    expect(app.q('[data-agent-chat-row="ta"] [data-agent-dot]').getAttribute('data-agent-dot')).toBe('waiting')
    expect(app.view().agent).toBe(false)
    expect(app.repoShape()).toEqual(shape)
    expect(app.selects().length).toBe(selects)
  })
  it('S9 에이전트 화면 동안 레포 쪽 선택이 저절로 바뀌어도(선택 탭 닫힘 → 승격) herdr 포커스는 에이전트 pane 에 남는다', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    const selects = app.selects().length
    const repos = app.state.repos.map((repo) => ({ ...repo, worktrees: repo.worktrees.map((row) => (row.path === '/r' ? { ...row, workspace: { ...row.workspace, tabs: row.workspace.tabs.filter((entry) => entry.tabId !== 't1') } } : row)) }))
    await app.push({ repos })
    expect(app.repoShape().selected).toBe('p2')
    expect(app.selects().slice(selects)).toEqual([])
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pa1' })
    await app.click('[data-worktree="/r"] [data-worktree-card-surface]')
    expect(app.selects().slice(selects)).toContain('p2')
  })
  it('S10 나가면 오른쪽 패널은 들어가기 전, herdr 포커스는 레포 선택 pane, 레포 터미널 포커스 복귀', async () => {
    const app = await mount({ rightPanelOpen: true })
    await app.click('[data-agent-chat-row="ta"]')
    await app.click('[data-worktree="/r"] [data-worktree-card-surface]')
    expect(app.view()).toMatchObject({ agent: false, covered: false, rightPanel: 'open' })
    expect(app.selects().slice(app.selects().lastIndexOf('pa1') + 1)[0]).toBe('p1')
    expect(app.focusedPane()).toBe('p1')
  })
})

describe('C4 행 상태 점', () => {
  it('세 점(작업중·완료·입력 대기)이 상태 push 만으로 바뀐다', async () => {
    const app = await mount()
    const dots = () => app.all('[data-agent-chat-row] [data-agent-dot]').map((dot) => dot.getAttribute('data-agent-dot'))
    expect(dots()).toEqual(['working', 'done'])
    await app.push({ agentHomes: [agentHome([agentTab('ta', 1, [agentPane('pa1', 'ta', 'done')]), agentTab('tb', 2, [agentPane('pb1', 'tb', 'blocked', { digest: { ...EMPTY_SESSION_DIGEST, pendingQuestions: [{ question: 'q?', header: null, options: [], multiSelect: false }] } })])])] })
    expect(dots()).toEqual(['done', 'waiting'])
  })
})

describe('C5 오른쪽 패널', () => {
  for (const rightPanelOpen of [true, false]) {
    it(`${rightPanelOpen ? '열림' : '닫힘'}에서 들어가기 → 안 보임 → 나오면 그대로 · rightPanelOpen 쓰기 0 · 토글 키도 영속값 불변`, async () => {
      const app = await mount({ rightPanelOpen })
      await app.settle()
      const viewBefore = app.q('[data-right-panel]')?.getAttribute('data-right-panel-view')
      expect([viewBefore, app.view().rightPanel]).toEqual(['scm', rightPanelOpen ? 'open' : 'closed'])
      await app.click('[data-agent-chat-row="ta"]')
      expect(app.view().rightPanel).toBe('closed')
      await app.key({ key: 'l', metaKey: true })
      await app.key({ key: 'E', metaKey: true, shiftKey: true })
      expect(app.view().rightPanel).toBe('closed')
      await app.reveal('p2')
      expect(app.view()).toMatchObject({ agent: false, rightPanel: rightPanelOpen ? 'open' : 'closed' })
      expect(app.q('[data-right-panel]')?.getAttribute('data-right-panel-view')).toBe(viewBefore)
      expect(rightPanelWrites(app)).toEqual([])
    })
  }
})

describe('C6 나가는 길·단축키', () => {
  it('레포 카드 클릭 → 에이전트 화면 닫힘 + selectPane(레포 선택 pane)', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    await app.click('[data-worktree="/r-b"] [data-worktree-card-surface]')
    expect(app.view()).toMatchObject({ agent: false, covered: false })
    expect(app.selects().slice(app.selects().lastIndexOf('pa1') + 1)[0]).toBe('p1')
  })
  it('「작업」 열기 → 에이전트 화면 닫힘(서로 배타) · 대화 행 → 「작업」 닫힘', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    await app.click('[data-tasks-open]')
    expect(app.view()).toMatchObject({ agent: false, tasks: true })
    await app.click('[data-agent-chat-row="tb"]')
    expect(app.view()).toMatchObject({ agent: true, tasks: false, chatPane: 'pb1' })
  })
  it('main onRevealPane → 에이전트 화면 닫고 그 pane 으로', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    await app.reveal('p3')
    expect(app.view()).toMatchObject({ agent: false, covered: false })
    expect(app.q('[data-main-area-content] [data-term-pane-box].is-selected')?.getAttribute('data-term-pane-box')).toBe('p3')
  })
  it('팔레트 pane 전환 → 에이전트 화면 닫고 그 pane 으로', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'k', metaKey: true })
    await app.click('[data-palette-entry="pane.switch:p3"]')
    expect(app.view()).toMatchObject({ agent: false, covered: false })
    expect(app.q('[data-main-area-content] [data-term-pane-box].is-selected')?.getAttribute('data-term-pane-box')).toBe('p3')
  })
  it('양성 대조 — 레포 화면에서는 ⌘D 가 split, ⌘L 이 rightPanelOpen 을 쓰고, ⌃PageDown 이 탭을 바꾼다', async () => {
    const app = await mount()
    await app.settle()
    const shape = app.repoShape()
    await app.key({ key: 'd', metaKey: true })
    expect(app.rec.calls.some((entry) => entry[0] === 'splitPane')).toBe(true)
    await app.key({ key: 'l', metaKey: true })
    expect(rightPanelWrites(app)).toEqual([{ rightPanelOpen: true }])
    await app.key({ key: 'PageDown', ctrlKey: true })
    expect(app.repoShape()).not.toEqual(shape)
  })
  it('단축키 표 대표 행 — ⌘T·⌘W·⌘D·⌘⌥D·⌃PageDown(탭 순환)·⌃2 는 삼킴(레포 무변화), ⌘I 는 나가서 「작업」, ⌘K 는 에이전트 화면 위 팔레트', async () => {
    const app = await mount()
    await app.settle()
    const shape = app.repoShape()
    await app.click('[data-agent-chat-row="ta"]')
    const before = app.rec.calls.length
    await app.key({ key: 't', metaKey: true })
    await app.key({ key: 'w', metaKey: true })
    await app.key({ key: 'd', metaKey: true })
    await app.key({ key: 'd', metaKey: true, altKey: true })
    await app.key({ key: 'PageDown', ctrlKey: true })
    await app.key({ key: '2', ctrlKey: true })
    const touched = app.rec.calls.slice(before).map((entry) => entry[0]).filter((name) => ['createRow', 'closeTabs', 'closePane', 'splitPane', 'launchAgent'].includes(name))
    expect(touched).toEqual([])
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pa1' })
    expect(app.repoShape()).toEqual(shape)
    await app.key({ key: 'k', metaKey: true })
    expect(app.q('[data-command-palette]')).not.toBeNull()
    expect(app.view().agent).toBe(true)
    expect(app.q('[data-palette-entry="terminal.new:0"]')?.getAttribute('aria-disabled')).toBe('true')
    await app.key({ key: 'Escape' })
    await app.key({ key: 'i', metaKey: true })
    expect(app.view()).toMatchObject({ agent: false, tasks: true })
  })
})

describe('C9 끝난 대화 행', () => {
  it('집 안 보존 행이 에이전트 섹션에 「끝난 대화」 — ✕ 가 dismissRetained({paneId}) · 레포 섹션 0행', async () => {
    const retainedAgents = [
      { paneId: 'p-gone', tabId: 't-gone', workspaceId: 'w-old', title: '', agent: 'claude', agentStatus: 'done', agentState: emptyAgentState(0), cwd: HOME, retainedAt: 1 },
      { paneId: 'p-repo', tabId: 't-x', workspaceId: 'w1', title: '', agent: 'claude', agentStatus: 'done', agentState: emptyAgentState(0), cwd: '/r', retainedAt: 1 },
    ]
    const app = await mount({ retainedAgents })
    expect(app.all('[data-agent-retained-row]').map((row) => row.getAttribute('data-agent-retained-row'))).toEqual(['p-gone'])
    expect(app.q('[data-repo-list]').innerHTML).not.toContain('p-gone')
    await app.click('[data-agent-retained-dismiss="p-gone"]')
    expect(app.rec.of('dismissRetained')).toEqual([{ paneId: 'p-gone' }])
  })
})
