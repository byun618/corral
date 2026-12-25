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
import { onTerminalFind } from './terminal-search-controller.js'
import { LAYOUT_FORMAT } from './group-tree.js'
import { AGENT_CHAT_KEYS } from './agent-chat-keys.js'
import { DROP_BODY_SELECTOR } from './hooks/useTabDrag.js'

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

async function mount({ agentHomes = [agentHome(AGENT_TABS())], rightPanelOpen = false, retainedAgents = [], workLink = null, p3 = {}, groupLayouts = null, rightPanelView = 'scm', splitOk = false, closeTabsReply = null, prefsExtra = {} } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'c47-app-'))
  const store = new KeybindingStore(folder)
  store.load()
  const base = new UiPrefsStore(folder).get()
  const prefs = { ...base, sidebarCollapsed: false, rightPanelOpen, rightPanelView, groupLayouts: groupLayouts ?? base.groupLayouts, ...prefsExtra }
  let state = {
    revision: 1, sessions: [], sessionsError: null, selectedSession: null, sessionNote: null, link: { phase: 'live' }, backend: { kind: 'ok' },
    registry: { file: path.join(folder, 'registry'), roots: ['/r'], lastError: null }, registryGeneration: 0,
    repos: [{ root: '/r', name: 'r', error: null, worktrees: [
      worktree({ path: '/r', branch: 'main', isLinked: false, workspaceId: 'w1', number: 1, tabs: [tab('t1', 'w1', 1, [pane('p1', 't1', 'w1')]), tab('t2', 'w1', 2, [pane('p2', 't2', 'w1')])] }),
      { ...worktree({ path: '/r-b', branch: 'feat-b', isLinked: true, workspaceId: 'w2', number: 2, tabs: [tab('t3', 'w2', 1, [pane('p3', 't3', 'w2', p3)])] }), workLink },
    ] }],
    terminal: { paneId: null, phase: 'idle', cols: null, rows: null, lastError: null, mouseReporting: false }, terminalGroups: [], integrations: [],
    retainedAgents, diagnostics: false, home: folder, orchestrationLineage: { state: 'ready', entries: [] }, herdrTabIds: null,
    agentHomes,
  }
  const rec = recorder()
  const revealListeners = []
  const stateListeners = []
  const terminalFocusListeners = []
  const openQueue = []
  const api = {
    getState: async () => state,
    getUiPrefs: async () => prefs,
    getKeybindings: async () => store.get(),
    onRevealPane: (listener) => { revealListeners.push(listener); return () => { revealListeners.splice(revealListeners.indexOf(listener), 1) } },
    onState: (listener) => { stateListeners.push(listener); return () => { stateListeners.splice(stateListeners.indexOf(listener), 1) } },
    onTerminalFocus: (listener) => { terminalFocusListeners.push(listener); return () => { terminalFocusListeners.splice(terminalFocusListeners.indexOf(listener), 1) } },
    // 레포 화면 양성 대조용 — 분할은 거절로 답한다(화면은 그대로, 호출 기록만 남는다).
    // 시험이 건드리지 않는 조회·열기는 실패로 답한다(null 을 돌려주면 호출 쪽이 `.ok` 를 읽다 터진다).
    workRequest: async (input) => { rec.calls.push(['workRequest', input]); return { ok: false, error: 'fake' } },
    // 새 worktree 만들기 — 성공으로 답한다(그 worktree 의 workspace 는 w2 로 친다).
    createRow: async (input) => { rec.calls.push(['createRow', input]); return { ok: false, error: 'fake create refused' } },
    createWorktree: async (input) => { rec.calls.push(['createWorktree', input]); return { ok: true, workspaceId: 'w2', path: input.path, error: null } },
    // 파일 탭(편집기 MRU 항목 fixture)이 읽는다 — Monaco 를 띄우지 않는 binary 결과.
    readFile: async () => ({ ok: true, kind: 'binary', size: 1, bytesRead: 1, stamp: 's0' }),
    // 빠른 열기 목록 — 레포 루트에 파일 하나(지어낸 이름).
    // 탐색기 — 루트에 폴더 하나·파일 하나(지어낸 이름).
    explorerList: async (input) => (input.rel === ''
      ? { ok: true, dir: '', real: '', id: 'd0', stamp: 's0', entries: [{ name: 'src', kind: 'dir', link: 'none' }, { name: 'a.ts', kind: 'file', link: 'none' }] }
      : { ok: true, dir: input.rel, real: input.rel, id: `d-${input.rel}`, stamp: 's0', entries: [] }),
    fileList: async (input) => ({ ok: true, root: input.root, includeIgnored: input.includeIgnored, paths: 'a.ts', truncated: false, ms: 1 }),
    openWorktree: async (input) => { rec.calls.push(['openWorktree', input]); return { ok: false, error: 'fake open refused', rejection: null, deduped: false } },
    // `splitOk` — 분할 성공(새 pane p9, R4-claude-1). 기본은 거절.
    splitPane: async (input) => { rec.calls.push(['splitPane', input]); return splitOk ? { ok: true, paneId: 'p9', tabId: 't1', error: null } : { ok: false, error: 'fake split refused' } },
    // 탭 닫기 — 닫았다고 답한다(실제 제거는 시험이 push 로 한다, R4-claude-3).
    // CORR-50 — `closeTabsReply(input)` 가 있으면 그 답(확인 필요·거절·예외)을 쓴다.
    closeTabs: async (input) => { rec.calls.push(['closeTabs', input]); return closeTabsReply === null ? { outcome: 'closed', closed: input.tabIds } : closeTabsReply(input) },
    // CORR-51 — 대화 화면의 기록 구독·신뢰 창 판독. 이 파일은 기록을 보내지 않는다(빈 대화).
    agentTalkSubscribe: async (input) => { rec.calls.push(['agentTalkSubscribe', input]); return { ok: true, subId: input.subId } },
    agentTalkScreen: async () => ({ kind: 'none' }),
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
    terminalFocus: async (paneId) => { await act(async () => { for (const listener of terminalFocusListeners) listener({ id: 'tf1', paneId, deadlineAt: Date.now() + 5000 }) }); await settle() },
    keyUp: async (init) => {
      await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, cancelable: true, ...init })) })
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
        // CORR-51 — 가운데 기본은 [대화] 모드(`data-agent-talk` = 그 pane), [터미널] 모드면 터미널 상자. 어느 쪽이든 보이는 pane 을 읽는다.
        chatPane: page?.querySelector('[data-term-pane-box]')?.getAttribute('data-term-pane-box') ?? page?.querySelector('[data-agent-talk]')?.getAttribute('data-agent-talk') ?? null,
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
    // CORR-51 — 대화 모드의 포커스(입력창)는 그 pane 의 대화 화면 안이다.
    focusedPane: () => document.activeElement?.closest?.('[data-term-pane-box]')?.getAttribute('data-term-pane-box') ?? document.activeElement?.closest?.('[data-agent-talk]')?.getAttribute('data-agent-talk') ?? null,
    /** r1 R1-6·G5 — 위 폴백이 가리지 않는 S10 대상: 대화 입력창·카드·(터미널 모드의) 터미널. 숨긴 터미널에 간 포커스는 `hidden-terminal`. */
    focusTarget: () => {
      const active = document.activeElement
      if (active?.matches?.('[data-agent-talk-textarea]')) return 'talk-input'
      if (active?.closest?.('[data-agent-talk-question],[data-agent-talk-trust],[data-agent-talk-blocked]')) return 'talk-card'
      const box = active?.closest?.('[data-term-pane-box]')
      if (box) return box.closest('[inert]') ? 'hidden-terminal' : 'terminal'
      return null
    },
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
    // r1 R1-6 — 대화 모드(기본)의 포커스 대상은 입력창이다(숨긴 터미널이 아니다).
    expect(app.focusTarget()).toBe('talk-input')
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
    // R1-grok-2 — 빈 안내 동안에도 레포 영역은 활성이 아니다(herdr 포커스가 덮인 레포 pane 으로 가지 않는다).
    expect(app.lastSync().filter((group) => group.active)).toEqual([])
    expect(app.q('[data-agent-chat-row].is-active')).toBeNull()
  })
  it('S7·R1-claude-7(M2f) 선택 해제 — 같은 탭 id 가 다시 나타나도 낡은 선택이 되살아나지 않는다', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    await app.push({ agentHomes: [agentHome([agentTab('tb', 2, [agentPane('pb1', 'tb', 'done')])])] })
    await app.push({ agentHomes: [agentHome(AGENT_TABS())] })
    expect(app.view()).toMatchObject({ agent: true, chatPane: null, empty: true })
    expect(app.q('[data-agent-chat-row].is-active')).toBeNull()
  })
  it('S8 에이전트 workspace 가 null 이 되면 S7 과 같고 섹션은 빈 상태', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    await app.push({ agentHomes: [agentHome(null)] })
    expect(app.view()).toMatchObject({ agent: true, covered: true, chatPane: null, empty: true })
    expect(agentGroup(app.lastSync())).toBeNull()
    expect(app.lastSync().filter((group) => group.active)).toEqual([])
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
  // CORR-50 C1② — ⌘W 는 삼킴에서 「보는 대화 닫기」 로 바뀌었다(아래 「CORR-50」 시험) — 이 행에서 뺀다.
  it('단축키 표 대표 행 — ⌘T·⌘D·⌘⌥D·⌃PageDown(탭 순환)·⌃2 는 삼킴(레포 무변화), ⌘I 는 나가서 「작업」, ⌘K 는 에이전트 화면 위 팔레트', async () => {
    const app = await mount()
    await app.settle()
    const shape = app.repoShape()
    await app.click('[data-agent-chat-row="ta"]')
    const before = app.rec.calls.length
    await app.key({ key: 't', metaKey: true })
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

describe('수정 r1 — 리뷰 r1 채택', () => {
  const opened = (paneId, tabId) => ({ kind: 'opened', agentId: 'default', workspaceId: 'wa', tabId, paneId, createdWorkspace: false })

  it('R1-grok-1 사이드바 작업 줄 클릭은 나가는 길 — 에이전트 화면이 닫히고 레포 화면으로', async () => {
    const app = await mount({ workLink: { mode: 'explicit', sourceId: 'local', connectionId: 'c1', key: 'DEMO-1', itemId: 'i1', connected: true } })
    await app.click('[data-agent-chat-row="ta"]')
    expect(rightPanelWrites(app)).toEqual([])
    await app.click('[data-worktree="/r-b"] [data-worktree-issue="DEMO-1"]')
    expect(app.view()).toMatchObject({ agent: false, covered: false })
  })

  it('R1-grok-2 에이전트 화면 동안 레포 영역 선언의 active 는 0 — 에이전트 영역 하나만 활성', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    expect(app.lastSync().filter((group) => group.active).map((group) => group.groupId)).toEqual(['personal-agent'])
  })

  // R1-claude-1·C8④ — 덮인 레포 선택 pane 의 완료가 읽음으로 세지 않는다. 세 대조: 레포 화면(보고 있음 → 읽음) · 에이전트 화면 · 다른 worktree(안 읽음).
  for (const [mode, expected] of [['repo-screen', 'idle'], ['agent-screen', 'done'], ['other-worktree', 'done']]) {
    it(`R1-claude-1 ${mode} 에서 레포 선택 pane 이 끝나면 점 = ${expected}`, async () => {
      Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => true })
      cleanups.push(() => { delete document.hasFocus })
      const app = await mount()
      await app.settle()
      const T0 = Date.now() + 60_000
      const withP1 = (patch) => app.state.repos.map((repo) => ({ ...repo, worktrees: repo.worktrees.map((row) => (row.path === '/r' ? { ...row, workspace: { ...row.workspace, tabs: row.workspace.tabs.map((entry) => ({ ...entry, panes: entry.panes.map((candidate) => (candidate.paneId === 'p1' ? { ...candidate, ...patch } : candidate)) })) } } : row)) }))
      await app.push({ repos: withP1({ agent: 'claude', agentStatus: 'working', agentState: { ...emptyAgentState(0), observedAt: T0, observedVia: 'event', history: [{ status: 'idle', observedAt: T0 - 10 }] } }) })
      if (mode === 'agent-screen') await app.click('[data-agent-chat-row="ta"]')
      if (mode === 'other-worktree') await app.click('[data-worktree="/r-b"] [data-worktree-card-surface]')
      await app.push({ repos: withP1({ agent: 'claude', agentStatus: 'done', agentState: { ...emptyAgentState(0), observedAt: T0 + 1000, observedVia: 'event', enteredDoneAt: T0 + 1000, history: [{ status: 'working', observedAt: T0 }, { status: 'idle', observedAt: T0 - 10 }] } }) })
      expect(app.q('[data-repo-list] [data-agent-row="p1"] [data-agent-dot]')?.getAttribute('data-agent-dot')).toBe(expected)
    })
  }

  it('R1-claude-2 「작업」 이 열린 채 「새 대화」 응답 → 「작업」 이 닫히고 에이전트 화면(서로 배타)', async () => {
    const app = await mount()
    await app.click('[data-tasks-open]')
    await app.click('[data-agent-new-chat]')
    await app.answer(opened('pa1', 'ta'))
    expect(app.view()).toMatchObject({ agent: true, tasks: false, chatPane: 'pa1' })
  })

  it('R1-claude-3 응답 전 레포 탭 줄에서 다른 탭을 고르면 응답이 화면을 옮기지 않는다', async () => {
    const app = await mount()
    await app.settle()
    await app.click('[data-agent-new-chat]')
    await app.click('[data-main-area-content] [data-main-tab="t2"]')
    expect(app.repoShape().selected).toBe('p2')
    await app.answer(opened('pa1', 'ta'))
    expect(app.view().agent).toBe(false)
    expect(app.repoShape().selected).toBe('p2')
  })

  it('R1-claude-4 레포 선택 pane 이 없을 때 나가면 selectPane(null) — herdr 포커스는 main 몫(한계)', async () => {
    const app = await mount()
    await app.settle()
    await app.push({ repos: app.state.repos.map((repo) => ({ ...repo, worktrees: repo.worktrees.map((row) => ({ ...row, workspace: null, openWorkspaceId: null })) })) })
    await app.click('[data-agent-chat-row="ta"]')
    const before = app.selects().length
    await app.click('[data-tasks-open]')
    expect(app.view()).toMatchObject({ agent: false, tasks: true })
    expect(app.selects().slice(before)).toEqual([null])
  })

  it('R1-claude-5 ⌃Tab 은 에이전트 화면 위에 MRU 를 열고, Esc 취소면 머문다 · Control 놓아 확정하면 나간다', async () => {
    const app = await mount()
    await app.settle()
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'Tab', ctrlKey: true })
    expect(app.q('[data-mru]')).not.toBeNull()
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pa1' })
    await app.key({ key: 'Escape' })
    expect(app.q('[data-mru]')).toBeNull()
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pa1' })
    await app.key({ key: 'Tab', ctrlKey: true })
    await app.keyUp({ key: 'Control' })
    expect(app.view()).toMatchObject({ agent: false, covered: false })
  })

  it('R1-claude-5 ⌘P 는 에이전트 화면 위에 빠른 열기를 열고, 취소면 머문다', async () => {
    const app = await mount()
    await app.settle()
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'p', metaKey: true })
    expect(app.view().agent).toBe(true)
    expect(document.querySelector('.quick-open, [role="dialog"]')).not.toBeNull()
    await app.key({ key: 'Escape' })
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pa1' })
  })

  it('R1-claude-5 ⌘P 에서 항목을 고르면(확정) 에이전트 화면을 나가 레포 화면에 연다', async () => {
    const app = await mount()
    await app.settle()
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'p', metaKey: true })
    await app.settle()
    const row = document.querySelector('[data-quick-open-row="a.ts"]')
    if (row === null) throw new Error('빠른 열기 줄 없음')
    expect(app.view().agent).toBe(true)
    await act(async () => { row.click() })
    await app.settle()
    expect(app.view()).toMatchObject({ agent: false, covered: false })
  })

  it('R1-claude-6·R1-claude-7(M14) 받은 함의 닫힌 줄(「그 worktree 로」 길)이 에이전트 화면을 닫는다', async () => {
    Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => true })
    cleanups.push(() => { delete document.hasFocus })
    const app = await mount()
    await app.settle()
    const T0 = Date.now() + 60_000
    const withP3 = (patch) => app.state.repos.map((repo) => ({ ...repo, worktrees: repo.worktrees.map((row) => (row.path === '/r-b' ? { ...row, workspace: { ...row.workspace, tabs: row.workspace.tabs.map((entry) => ({ ...entry, panes: entry.panes.map((candidate) => (candidate.paneId === 'p3' ? { ...candidate, ...patch } : candidate)) })) } } : row)) }))
    // 다른 worktree 의 p3 가 끝난다(보고 있지 않음 → 안 읽음) → 그 탭이 닫혀 보존 행이 된다 → 받은 함의 닫힌 줄.
    await app.push({ repos: withP3({ agent: 'claude', agentStatus: 'working', agentState: { ...emptyAgentState(0), observedAt: T0, observedVia: 'event', history: [{ status: 'idle', observedAt: T0 - 10 }] } }) })
    await app.push({ repos: withP3({ agent: 'claude', agentStatus: 'done', agentState: { ...emptyAgentState(0), observedAt: T0 + 1000, observedVia: 'event', enteredDoneAt: T0 + 1000, history: [{ status: 'working', observedAt: T0 }, { status: 'idle', observedAt: T0 - 10 }] } }) })
    await app.push({
      // worktree 째 닫힌다 — 줄을 누르면 「그 worktree 열기」 길(revealPane 을 지나지 않는다 — 그 길의 나가기만 판별한다).
      repos: app.state.repos.map((repo) => ({ ...repo, worktrees: repo.worktrees.map((row) => (row.path === '/r-b' ? { ...row, workspace: null, openWorkspaceId: null } : row)) })),
      retainedAgents: [{ paneId: 'p3', tabId: 't3', workspaceId: 'w2', title: '', agent: 'claude', agentStatus: 'done', agentState: emptyAgentState(0), cwd: '/r-b', retainedAt: T0 + 2000 }],
    })
    await app.click('[data-agent-chat-row="ta"]')
    await app.click('[data-inbox-button]')
    const rowButton = document.querySelector('[data-inbox-row] .inbox-row-main')
    if (rowButton === null) throw new Error('받은 함 줄 없음')
    expect(document.querySelector('[data-inbox-row]')?.getAttribute('data-inbox-kind')).toBe('done')
    await act(async () => { rowButton.click() })
    await app.settle()
    expect(app.view()).toMatchObject({ agent: false, covered: false })
    expect(app.rec.of('openWorktree').map((input) => input.path)).toEqual(['/r-b'])
  })

  it('R1-claude-7(M13) main 의 터미널 포커스 요청은 에이전트 화면을 닫고 그 pane 으로', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    await app.terminalFocus('p2')
    expect(app.view()).toMatchObject({ agent: false, covered: false })
  })

  it('R1-claude-7(M16) ⌘F 는 키를 받은 에이전트 터미널에서 찾기를 연다', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    const finds = []
    const stop = onTerminalFind((paneId) => finds.push(paneId))
    cleanups.push(stop)
    // CORR-51 — 가운데 기본은 [대화] 모드라 키를 받는 터미널이 없다. [터미널] 로 바꾸면 그 터미널이 포커스를 받는다(S10).
    await app.click('[data-agent-chat-mode="terminal"]')
    expect(app.focusedPane()).toBe('pa1')
    // r1 G5 — 터미널 모드면 S10 대상은 보이는 터미널이다.
    expect(app.focusTarget()).toBe('terminal')
    await app.key({ key: 'f', metaKey: true })
    expect(finds).toEqual(['pa1'])
  })

  it('R1-claude-7(M17) 팔레트의 이동·생성 항목(worktree 전환)은 에이전트 화면을 나가 그 목적지로', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'k', metaKey: true })
    await app.click('[data-palette-entry="worktree.open:/r-b"]')
    expect(app.view()).toMatchObject({ agent: false, covered: false })
  })

  it('R1-claude-8 숨은 오른쪽 패널의 감시를 푼다 — 나오면 다시 건다, 영속값 무접촉', async () => {
    const app = await mount({ rightPanelOpen: true })
    await app.settle()
    const watches = () => app.rec.of('explorerWatch').map((input) => `${input.root}:${input.on}`)
    expect(watches().at(-1)).toBe('/r:true')
    await app.click('[data-agent-chat-row="ta"]')
    expect(watches().at(-1)).toBe('/r:false')
    await app.click('[data-worktree="/r"] [data-worktree-card-surface]')
    expect(watches().at(-1)).toBe('/r:true')
    expect(rightPanelWrites(app)).toEqual([])
  })

  it('R1-grok-3 레포 섹션 결과는 agentHomes 유무와 무관하게 같다(실제 사이드바 경로)', async () => {
    const withAgents = await mount({ retainedAgents: [{ paneId: 'p-gone', tabId: 't-gone', workspaceId: 'w-old', title: '', agent: 'claude', agentStatus: 'done', agentState: emptyAgentState(0), cwd: HOME, retainedAt: 1 }] })
    await withAgents.settle()
    const a = withAgents.q('[data-repo-list]').innerHTML
    for (const cleanup of cleanups.splice(0)) cleanup()
    const without = await mount({ agentHomes: [], retainedAgents: [{ paneId: 'p-gone', tabId: 't-gone', workspaceId: 'w-old', title: '', agent: 'claude', agentStatus: 'done', agentState: emptyAgentState(0), cwd: HOME, retainedAt: 1 }] })
    await without.settle()
    expect(withAgents.q('[data-personal-agent-section]')).toBeNull()
    expect(without.q('[data-repo-list]').innerHTML).toBe(a)
    expect(a).not.toContain('pa1')
  })

  it('R1-grok-4 팔레트 mru.open 항목(편집기 MRU 키)도 확정 시점에 에이전트 화면을 나간다', async () => {
    const FILE = 'file:a.ts'
    const app = await mount({ groupLayouts: [{ worktreePath: '/r', layoutFormat: LAYOUT_FORMAT, layout: { root: { kind: 'leaf', group: { groupId: 'g1', tabOrder: ['t1', FILE, 't2'], activeTabId: FILE } }, activeGroupId: 'g1' } }] })
    await app.settle()
    // 파일 탭(편집기 키)을 본 뒤 터미널 탭으로 — MRU 맨 앞 「다른 것」 이 편집기 키가 된다.
    await app.click('[data-main-area-content] [data-main-tab="t1"]')
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'k', metaKey: true })
    const entry = app.q('[data-palette-entry="mru.open:0"]')
    expect(entry?.getAttribute('aria-disabled')).toBe('false')
    await app.click('[data-palette-entry="mru.open:0"]')
    expect(app.view()).toMatchObject({ agent: false, covered: false })
  })
})

describe('수정 r2 — 리뷰 r2 채택', () => {
  const opened = (paneId, tabId) => ({ kind: 'opened', agentId: 'default', workspaceId: 'wa', tabId, paneId, createdWorkspace: false })
  const withNewTab = () => ({ agentHomes: [agentHome([...AGENT_TABS(), agentTab('tc', 3, [agentPane('pc1', 'tc', 'idle')])])] })
  const withoutT1 = (app) => app.state.repos.map((repo) => ({ ...repo, worktrees: repo.worktrees.map((row) => (row.path === '/r' ? { ...row, workspace: { ...row.workspace, tabs: row.workspace.tabs.filter((entry) => entry.tabId !== 't1') } } : row)) }))

  it('R2-grok-1(P1) 응답 전 레포 탭이 상태 push 로 닫혀 자동 승격 — 사용자 제스처가 아니므로 새 대화를 띄운다', async () => {
    const app = await mount()
    await app.settle()
    await app.click('[data-agent-new-chat]')
    await app.push({ repos: withoutT1(app) })
    expect(app.repoShape().selected).toBe('p2')
    await app.answer(opened('pc1', 'tc'))
    await app.push(withNewTab())
    expect({ agent: app.view().agent, chatPane: app.view().chatPane, selected: app.repoShape().selected }).toEqual({ agent: true, chatPane: 'pc1', selected: 'p2' })
  })

  it('R2-grok-1(P2) 응답 전 에이전트 점만 바뀜 — 새 대화를 띄운다(양성 대조)', async () => {
    const app = await mount()
    await app.settle()
    await app.click('[data-agent-new-chat]')
    await app.push({ agentHomes: [agentHome([agentTab('ta', 1, [agentPane('pa1', 'ta', 'blocked', { agentState: { ...emptyAgentState(0), blockedReason: 'question' } })]), agentTab('tb', 2, [agentPane('pb1', 'tb', 'done')])])] })
    await app.answer(opened('pc1', 'tc'))
    await app.push(withNewTab())
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pc1' })
  })

  it('R2-grok-1(P3) 에이전트 화면에서 새 대화 대기 중 덮인 레포 탭 자동 승격 — 새 대화를 띄운다', async () => {
    const app = await mount()
    await app.settle()
    await app.click('[data-agent-chat-row="ta"]')
    await app.click('[data-agent-new-chat]')
    await app.push({ repos: withoutT1(app) })
    await app.answer(opened('pc1', 'tc'))
    await app.push(withNewTab())
    expect({ agent: app.view().agent, chatPane: app.view().chatPane }).toEqual({ agent: true, chatPane: 'pc1' })
  })

  it('R2-grok-1 응답 전 레포 화면 키(N번째 탭 ⌃2)로 탭을 고르면 응답이 화면을 옮기지 않는다', async () => {
    const app = await mount()
    await app.settle()
    await app.click('[data-agent-new-chat]')
    await app.key({ key: '2', code: 'Digit2', ctrlKey: true })
    expect(app.repoShape().selected).toBe('p2')
    await app.answer(opened('pc1', 'tc'))
    await app.push(withNewTab())
    expect(app.view().agent).toBe(false)
  })

  it('R2-claude-1 사이드바 카드 「+」(빈 탭)은 나가는 길 — 에이전트 화면이 닫히고 그 worktree 에 새 탭', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    await app.click('[data-worktree="/r-b"] [data-create-row="w2"]')
    expect(app.view()).toMatchObject({ agent: false, covered: false })
    expect(app.rec.of('createRow').map((input) => input.workspaceId)).toEqual(['w2'])
  })

  it('R2-claude-1 「새 worktree」 만들기가 성공하면 에이전트 화면이 닫힌다', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    // 사이드바 레포 머리의 「워크트리 생성」 — 모달이 열려도 에이전트 화면은 그대로(취소면 머문다), 만들기 성공 때 나간다.
    await app.click('[data-create-worktree="/r"]')
    expect(document.querySelector('[data-create-worktree-modal]')).not.toBeNull()
    expect(app.view().agent).toBe(true)
    const branch = document.querySelector('[data-create-worktree-modal] input')
    if (!(branch instanceof window.HTMLInputElement)) throw new Error('입력 없음')
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      setter.call(branch, 'feat-c')
      branch.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
    const submit = document.querySelector('[data-worktree-create-submit]')
    if (submit === null) throw new Error('만들기 단추 없음')
    await act(async () => { submit.click() })
    await app.settle()
    expect(app.rec.of('createWorktree')).toHaveLength(1)
    expect(app.view()).toMatchObject({ agent: false, covered: false })
  })

  it('R2-claude-2 숨은 작업 상세는 읽기를 멈추고, 나오면 다시 읽는다', async () => {
    const app = await mount({ rightPanelOpen: true, workLink: { mode: 'explicit', sourceId: 'local', connectionId: 'c1', key: 'DEMO-1', itemId: 'i1', connected: true } })
    await app.settle()
    await app.click('[data-worktree="/r-b"] [data-worktree-issue="DEMO-1"]')
    const reads = () => app.rec.of('workRequest').filter((input) => input.connectionId === 'c1' && input.call?.op === 'getItem').length
    expect(reads()).toBeGreaterThan(0)
    await app.click('[data-agent-chat-row="ta"]')
    const hidden = reads()
    await app.push({ revision: 2 })
    expect(reads()).toBe(hidden)
    await app.click('[data-worktree="/r-b"] [data-worktree-card-surface]')
    expect(reads()).toBeGreaterThan(hidden)
  })

  it('R2-claude-3(B1) 받은 함의 살아 있는 줄(revealPane 길)이 에이전트 화면을 닫는다', async () => {
    Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => true })
    cleanups.push(() => { delete document.hasFocus })
    const app = await mount()
    await app.settle()
    const T0 = Date.now() + 60_000
    const withP3 = (patch) => app.state.repos.map((repo) => ({ ...repo, worktrees: repo.worktrees.map((row) => (row.path === '/r-b' ? { ...row, workspace: { ...row.workspace, tabs: row.workspace.tabs.map((entry) => ({ ...entry, panes: entry.panes.map((candidate) => (candidate.paneId === 'p3' ? { ...candidate, ...patch } : candidate)) })) } } : row)) }))
    await app.push({ repos: withP3({ agent: 'claude', agentStatus: 'working', agentState: { ...emptyAgentState(0), observedAt: T0, observedVia: 'event', history: [{ status: 'idle', observedAt: T0 - 10 }] } }) })
    await app.push({ repos: withP3({ agent: 'claude', agentStatus: 'done', agentState: { ...emptyAgentState(0), observedAt: T0 + 1000, observedVia: 'event', enteredDoneAt: T0 + 1000, history: [{ status: 'working', observedAt: T0 }, { status: 'idle', observedAt: T0 - 10 }] } }) })
    await app.click('[data-agent-chat-row="ta"]')
    await app.click('[data-inbox-button]')
    const rowButton = document.querySelector('[data-inbox-row="p3"] .inbox-row-main') ?? document.querySelector('[data-inbox-row] .inbox-row-main')
    if (rowButton === null) throw new Error('받은 함 줄 없음')
    await act(async () => { rowButton.click() })
    await app.settle()
    expect(app.view()).toMatchObject({ agent: false, covered: false })
    expect(app.rec.of('openWorktree')).toEqual([])
    expect(app.repoShape().selected).toBe('p3')
  })

  it('R2-claude-3(B2) 응답 전 레포 화면에서 「작업」 을 열면(레포 선택은 그대로) 응답이 화면을 옮기지 않는다', async () => {
    const app = await mount()
    await app.settle()
    await app.click('[data-agent-new-chat]')
    await app.click('[data-tasks-open]')
    await app.answer(opened('pc1', 'tc'))
    await app.push(withNewTab())
    expect(app.view()).toMatchObject({ agent: false, tasks: true })
  })

  it('R2-claude-3(B25) 사이드바 세션 행 클릭은 나가는 길', async () => {
    const app = await mount({ p3: { agent: 'claude' } })
    await app.click('[data-agent-chat-row="ta"]')
    await app.click('[data-repo-list] [data-agent-row="p3"]')
    expect(app.view()).toMatchObject({ agent: false, covered: false })
  })

  it('R2-claude-3(B25) 닫힌 worktree 카드 클릭(revealPane 을 지나지 않는 사이드바 길)도 나가는 길', async () => {
    const app = await mount()
    await app.settle()
    await app.push({ repos: app.state.repos.map((repo) => ({ ...repo, worktrees: repo.worktrees.map((row) => (row.path === '/r-b' ? { ...row, workspace: null, openWorkspaceId: null } : row)) })) })
    await app.click('[data-agent-chat-row="ta"]')
    await app.click('[data-worktree="/r-b"] [data-worktree-card-surface]')
    expect(app.view()).toMatchObject({ agent: false, covered: false })
    expect(app.rec.of('openWorktree').map((input) => input.path)).toEqual(['/r-b'])
  })

  it('R2-claude-3(B8) 에이전트 화면의 MRU 는 덮개(inert) 밖에 그려지고 행을 누르면 확정', async () => {
    const app = await mount()
    await app.settle()
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'Tab', ctrlKey: true })
    const mru = app.q('[data-mru]')
    expect(mru).not.toBeNull()
    expect(mru.closest('[inert], .is-covered')).toBeNull()
    const row = app.q('[data-mru] [data-mru-row]')
    await act(async () => { row.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true })) })
    await app.settle()
    expect(app.view()).toMatchObject({ agent: false, covered: false })
  })

  it('R2-claude-3(B16) 에이전트 화면에서 팔레트 「세션 히스토리」 는 흐리고 눌러도 오른쪽 패널 영속 쓰기 0', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'k', metaKey: true })
    expect(app.q('[data-palette-entry="sessions.show"]')?.getAttribute('aria-disabled')).toBe('true')
    await app.click('[data-palette-entry="sessions.show"]')
    expect(rightPanelWrites(app)).toEqual([])
    expect(app.view().agent).toBe(true)
  })

  it('R2-claude-4 단축키 표 값은 agent·swallow 둘뿐', () => {
    expect([...new Set(Object.values(AGENT_CHAT_KEYS))].sort()).toEqual(['agent', 'swallow'])
  })

  it('R2-claude-5 main 의 터미널 포커스 요청이 레포 트리 밖(에이전트 pane)이면 에이전트 화면에 머문다', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    await app.terminalFocus('pa1')
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pa1' })
  })
})

describe('수정 r3 — 리뷰 r3 채택(목적지 표 destination-table.md)', () => {
  const opened = (paneId, tabId) => ({ kind: 'opened', agentId: 'default', workspaceId: 'wa', tabId, paneId, createdWorkspace: false })
  const withNewTab = () => ({ agentHomes: [agentHome([...AGENT_TABS(), agentTab('tc', 3, [agentPane('pc1', 'tc', 'idle')])])] })
  const respond = async (app) => {
    await app.answer(opened('pc1', 'tc'))
    await app.push(withNewTab())
  }
  const fire = async (element, type, init = {}) => {
    const Ctor = type.startsWith('pointer') && typeof window.PointerEvent === 'function' ? window.PointerEvent : window.MouseEvent
    await act(async () => { element.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, button: 0, ...init })) })
  }
  const start = async (options) => {
    const app = await mount(options)
    await app.settle()
    await app.click('[data-agent-new-chat]')
    return app
  }

  // 목적지(표 28) — 레포 화면 팔레트 이동 항목.
  it('R3-claude-1(P1) 응답 전 레포 화면 팔레트 「worktree 전환」 → 응답이 화면을 옮기지 않는다', async () => {
    const app = await start()
    await app.key({ key: 'k', metaKey: true })
    await app.click('[data-palette-entry="worktree.open:/r-b"]')
    await respond(app)
    expect(app.view().agent).toBe(false)
  })
  it('R3-claude-1(P1b) 응답 전 레포 화면 팔레트 「pane 전환」 → 옮기지 않는다', async () => {
    const app = await start()
    await app.key({ key: 'k', metaKey: true })
    await app.click('[data-palette-entry="pane.switch:p3"]')
    await respond(app)
    expect(app.view().agent).toBe(false)
  })

  // 아님(표 15·24·8) — 선택을 안 바꾸는 동작은 응답을 버리지 않는다.
  it('R3-grok-1(P3) 드래그 띠 클릭은 목적지가 아니다 — 새 대화를 띄운다', async () => {
    const app = await start()
    const strip = app.q('[data-top-drag-strip]')
    await fire(strip, 'pointerdown')
    await app.click('[data-top-drag-strip]')
    await respond(app)
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pc1' })
  })
  it('R3-grok-1(P4) 가운데 빈 곳 클릭은 목적지가 아니다 — 새 대화를 띄운다', async () => {
    const app = await start()
    await fire(app.q('[data-main-area-content]'), 'pointerdown')
    await app.click('[data-main-area-content]')
    await respond(app)
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pc1' })
  })
  it('R3-grok-1(P6) pane 오른쪽 클릭은 목적지가 아니다 — 새 대화를 띄운다', async () => {
    const app = await start()
    const paneBox = app.q('[data-main-area-content] [data-term-pane-box="p1"]')
    await fire(paneBox, 'pointerdown', { button: 2 })
    await fire(paneBox, 'contextmenu', { button: 2 })
    await app.settle()
    await respond(app)
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pc1' })
  })
  it('R3-grok-1 사이드바 머리 클릭은 목적지가 아니다', async () => {
    const app = await start()
    await app.click('[data-personal-agent-header]')
    await respond(app)
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pc1' })
  })
  it('R3-claude-2 ⌘S(파일 저장 — 선택 그대로)는 목적지가 아니다 — 새 대화를 띄운다', async () => {
    const app = await start()
    await app.key({ key: 's', metaKey: true })
    await respond(app)
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pc1' })
  })

  // R3-claude-3 ① 실제 PointerEvent 경로 — 탭 줄을 누르기만(pointerdown) 하고 떼지 않으면 탭은 안 바뀌고 목적지도 아니다. 누르고 떼면(click) 목적지.
  it('R3-claude-3① 탭 줄 pointerdown 만으로는 목적지가 아니다 · 이어진 click 은 목적지', async () => {
    expect(typeof window.PointerEvent).toBe('function')
    const only = await start()
    await fire(only.q('[data-main-area-content] [data-main-tab="t2"]'), 'pointerdown')
    await only.settle()
    expect(only.repoShape().selected).toBe('p1')
    await respond(only)
    expect(only.view().agent).toBe(true)
    for (const cleanup of cleanups.splice(0)) cleanup()
    const full = await start()
    const tabEl = full.q('[data-main-area-content] [data-main-tab="t2"]')
    await fire(tabEl, 'pointerdown')
    await fire(tabEl, 'pointerup')
    await full.click('[data-main-area-content] [data-main-tab="t2"]')
    expect(full.repoShape().selected).toBe('p2')
    await respond(full)
    expect(full.view().agent).toBe(false)
  })

  // R3-claude-3 ② 오른쪽 패널 — 파일 열기(표 16)는 목적지, 폴더 펼치기(표 19)는 아니다.
  it('R3-claude-3② 탐색기 폴더 펼치기는 목적지가 아니다', async () => {
    const app = await start({ rightPanelOpen: true, rightPanelView: 'explorer' })
    await app.settle()
    await app.click('[data-explorer-row="src"]')
    await respond(app)
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pc1' })
  })
  it('R3-claude-3② 탐색기 파일 열기는 목적지 — 응답이 화면을 옮기지 않는다', async () => {
    const app = await start({ rightPanelOpen: true, rightPanelView: 'explorer' })
    await app.settle()
    await app.click('[data-explorer-row="a.ts"]')
    await respond(app)
    expect(app.view().agent).toBe(false)
  })

  // R3-claude-3 ③ 카드 「+」 에이전트 갈래(표 3).
  it('R3-claude-3③ 카드 메뉴 「새 에이전트」 갈래도 에이전트 화면을 나간다', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    await app.click('[data-worktree="/r-b"] [data-worktree-menu-toggle="/r-b"]')
    await app.click('[data-worktree-create-agent="/r-b"][data-kind="claude"]')
    expect(app.view()).toMatchObject({ agent: false, covered: false })
    expect(app.rec.of('createRow').map((input) => [input.workspaceId, input.kind])).toEqual([['w2', 'claude']])
  })

  it('R3-claude-4 에이전트 화면에서 팔레트 「새 worktree 만들기」 는 모달만 열고 머문다 — 취소면 그대로', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'k', metaKey: true })
    await app.click('[data-palette-entry="worktree.create:/r"]')
    expect(document.querySelector('[data-create-worktree-modal]')).not.toBeNull()
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pa1' })
    const cancel = document.querySelector('[data-create-worktree-cancel]')
    if (cancel === null) throw new Error('취소 단추 없음')
    await act(async () => { cancel.click() })
    await app.settle()
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pa1' })
  })

  it('R3-claude-5 단축키 표 머리 주석은 두 갈래', () => {
    const text = fs.readFileSync(path.join(process.cwd(), 'src/renderer/src/agent-chat-keys.ts'), 'utf8')
    expect(text).toContain('두 갈래')
    expect(text).not.toContain('세 갈래')
  })

  // 표의 목적지 부류별 대표 — 가운데 편집기 탭(표 11) · 키 새 탭(표 22).
  it('R3 목적지(표 11) 탭 줄에서 파일 탭으로 바꾸면 응답이 화면을 옮기지 않는다', async () => {
    const FILE = 'file:a.ts'
    const app = await start({ groupLayouts: [{ worktreePath: '/r', layoutFormat: LAYOUT_FORMAT, layout: { root: { kind: 'leaf', group: { groupId: 'g1', tabOrder: ['t1', FILE, 't2'], activeTabId: 't1' } }, activeGroupId: 'g1' } }] })
    const before = app.selects().length
    await app.click(`[data-main-area-content] [data-main-tab="${FILE}"]`)
    expect(app.selects().length).toBe(before)
    await respond(app)
    expect(app.view().agent).toBe(false)
  })
  it('R3 목적지(표 22) ⌘T 새 탭은 목적지 — 응답이 화면을 옮기지 않는다', async () => {
    const app = await start()
    await app.key({ key: 't', metaKey: true })
    expect(app.rec.of('createRow')).toHaveLength(1)
    await respond(app)
    expect(app.view().agent).toBe(false)
  })
})

describe('수정 r4 — 리뷰 r4 채택(목적지 표 22·23·15·24)', () => {
  const opened = (paneId, tabId) => ({ kind: 'opened', agentId: 'default', workspaceId: 'wa', tabId, paneId, createdWorkspace: false })
  const withNewTab = (extra = {}) => ({ agentHomes: [agentHome([...AGENT_TABS(), agentTab('tc', 3, [agentPane('pc1', 'tc', 'idle')])])], ...extra })
  const respond = async (app, extra = {}) => {
    await app.answer(opened('pc1', 'tc'))
    await app.push(withNewTab(extra))
  }
  const fire = async (element, type, init = {}) => {
    await act(async () => { element.dispatchEvent(new window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init })) })
  }
  const start = async (options) => {
    const app = await mount(options)
    await app.settle()
    await app.click('[data-agent-new-chat]')
    return app
  }
  const reposWith = (app, edit) => {
    const repos = JSON.parse(JSON.stringify(app.state.repos))
    edit(repos[0].worktrees[0].workspace)
    return repos
  }
  const twoGroups = { root: { kind: 'split', direction: 'row', ratio: 0.5, first: { kind: 'leaf', group: { groupId: 'g1', tabOrder: ['t1'], activeTabId: 't1' } }, second: { kind: 'leaf', group: { groupId: 'g2', tabOrder: ['t2'], activeTabId: 't2' } } }, activeGroupId: 'g1' }
  const activeGroup = (app) => app.q('[data-tab-group].is-active-group')?.getAttribute('data-tab-group') ?? null

  it('R4-claude-1 PR9 ⌘D 분할 성공은 목적지 — 새 pane 이 도착해도 응답이 화면을 옮기지 않는다', async () => {
    const app = await start({ splitOk: true })
    await app.key({ key: 'd', metaKey: true })
    expect(app.rec.of('splitPane')).toHaveLength(1)
    const repos = reposWith(app, (workspace) => { workspace.tabs[0].panes.push({ ...workspace.tabs[0].panes[0], paneId: 'p9', focused: false }) })
    await app.push({ repos })
    await respond(app, { repos })
    expect(app.view().agent).toBe(false)
  })
  it('R4-claude-1 PR9 대조 — 분할이 거절되면 표지가 없다(응답이 화면을 띄운다)', async () => {
    const app = await start()
    await app.key({ key: 'd', metaKey: true })
    expect(app.rec.of('splitPane')).toHaveLength(1)
    await respond(app)
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pc1' })
  })
  it('R4-claude-1 PR10 ⌘⌥D 영역 분할은 목적지 — 응답이 화면을 옮기지 않는다', async () => {
    const app = await start()
    expect(activeGroup(app)).not.toBeNull()
    const before = activeGroup(app)
    await app.key({ key: 'd', metaKey: true, altKey: true })
    expect(app.all('[data-tab-group]')).toHaveLength(2)
    expect(activeGroup(app)).not.toBe(before)
    await respond(app)
    expect(app.view().agent).toBe(false)
  })
  it('R4-grok-1 P-split-group 영역 분할 뒤 응답 — 에이전트 화면이 열리지 않는다(새 대화 행은 목록에)', async () => {
    const app = await start()
    await app.key({ key: 'd', metaKey: true, altKey: true })
    await respond(app)
    expect(app.view().agent).toBe(false)
    expect(app.q('[data-agent-chat-row="tc"]')).not.toBeNull()
  })
  it('R4-claude-1 탭 메뉴 「영역으로 옮기기」 는 목적지 — 응답이 화면을 옮기지 않는다', async () => {
    const app = await start()
    await fire(app.q('[data-main-area-content] [data-main-tab="t2"]'), 'contextmenu', { button: 2, clientX: 40, clientY: 10 })
    await app.settle()
    const move = document.querySelector('[data-tab-menu="t2"] [data-tab-menu-move-right]')
    if (move === null) throw new Error('「영역으로 옮기기」 항목 없음')
    await act(async () => { move.click() })
    await app.settle()
    expect(app.all('[data-tab-group]')).toHaveLength(2)
    await respond(app)
    expect(app.view().agent).toBe(false)
  })
  it('R4-claude-1 탭 메뉴 「다른 영역으로 옮기기」(병합)는 목적지 — 응답이 화면을 옮기지 않는다', async () => {
    const app = await start({ groupLayouts: [{ worktreePath: '/r', layoutFormat: LAYOUT_FORMAT, layout: twoGroups }] })
    await fire(app.q('[data-tab-group="g2"] [data-main-tab="t2"]'), 'contextmenu', { button: 2, clientX: 40, clientY: 10 })
    await app.settle()
    const merge = document.querySelector('[data-tab-menu="t2"] [data-tab-menu-move-other="g1"]')
    if (merge === null) throw new Error('「다른 영역으로 옮기기」 항목 없음')
    await act(async () => { merge.click() })
    await app.settle()
    expect(app.all('[data-tab-group]')).toHaveLength(1)
    await respond(app)
    expect(app.view().agent).toBe(false)
  })

  // 탭 끌기 — 레이아웃이 없으니 영역 사각형을 씌운다(App.drag-open.test.mjs 와 같은 걸음): 헤더 0~32(탭 100px 씩), 본문 y 40~440 · x 0~400.
  const dragTab = async (app, { tabId, groupId, x, y }) => {
    const original = window.Element.prototype.getBoundingClientRect
    const rect = (left, top, width, height) => window.DOMRect.fromRect({ x: left, y: top, width, height })
    window.Element.prototype.getBoundingClientRect = function () {
      if (this.matches('[data-group-header]')) return rect(0, 0, 400, 32)
      if (this.matches('[data-main-tab]')) {
        const header = this.closest('[data-group-header]')
        const index = header === null ? 0 : [...header.querySelectorAll('[data-main-tab]')].indexOf(this)
        return rect(index * 100, 0, 100, 32)
      }
      if (this.matches(DROP_BODY_SELECTOR)) return rect(0, 40, 400, 400)
      return original.call(this)
    }
    Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => { const group = document.querySelector(`[data-tab-group="${groupId}"]`); return group === null ? [] : [group] } })
    cleanups.push(() => { window.Element.prototype.getBoundingClientRect = original; Reflect.deleteProperty(document, 'elementsFromPoint') })
    const source = app.q(`[data-main-area-content] [data-main-tab="${tabId}"]`)
    if (source === null) throw new Error(`탭 없음: ${tabId}`)
    // 탭 끌기는 마우스 이벤트로 판정한다(`useTabDrag` — mousedown 으로 무장, document mousemove·mouseup).
    const mouse = async (type, target, px, py) => {
      await act(async () => { target.dispatchEvent(new window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: px, clientY: py })) })
    }
    await mouse('mousedown', source, 50, 10)
    await mouse('mousemove', document, x + 30, y + 30)
    await mouse('mousemove', document, x, y)
    await mouse('mouseup', document, x, y)
    await app.settle()
  }
  // 끄는 탭은 활성 영역의 활성 **파일** 탭이다 — 터미널 탭을 누르면 영역 mousedown 이 그 pane 을 다시 고르며(의도 순번) 끌기 표지와 섞인다.
  const FILE_A = 'file:a.ts'
  const fileFirst = (second) => [{ worktreePath: '/r', layoutFormat: LAYOUT_FORMAT, layout: second === null
    ? { root: { kind: 'leaf', group: { groupId: 'g1', tabOrder: [FILE_A, 't1', 't2'], activeTabId: FILE_A } }, activeGroupId: 'g1' }
    : { root: { kind: 'split', direction: 'row', ratio: 0.5, first: { kind: 'leaf', group: { groupId: 'g1', tabOrder: [FILE_A, 't1'], activeTabId: FILE_A } }, second: { kind: 'leaf', group: { groupId: 'g2', tabOrder: second, activeTabId: second[0] } } }, activeGroupId: 'g1' } }]
  it('R4-claude-1 탭 끌어 나누기(본문 오른쪽 가장자리)는 목적지 — 응답이 화면을 옮기지 않는다', async () => {
    const app = await start({ groupLayouts: fileFirst(null) })
    const before = app.selects().length
    await dragTab(app, { tabId: FILE_A, groupId: 'g1', x: 390, y: 240 })
    expect(app.all('[data-tab-group]')).toHaveLength(2)
    expect(app.selects().length).toBe(before)
    await respond(app)
    expect(app.view().agent).toBe(false)
  })
  it('R4-claude-1 탭 끌어 다른 영역 본문 가운데에 놓기(병합)는 목적지 — 응답이 화면을 옮기지 않는다', async () => {
    const app = await start({ groupLayouts: fileFirst(['t2']) })
    const before = app.selects().length
    await dragTab(app, { tabId: FILE_A, groupId: 'g2', x: 200, y: 240 })
    expect(app.q(`[data-tab-group="g2"] [data-main-tab="${FILE_A}"]`)).not.toBeNull()
    expect(app.selects().length).toBe(before)
    await respond(app)
    expect(app.view().agent).toBe(false)
  })
  it('R4-claude-1 탭 끌어 다른 영역 탭바에 놓기(옮기기)는 목적지 — 응답이 화면을 옮기지 않는다', async () => {
    const app = await start({ groupLayouts: fileFirst(['t2']) })
    const before = app.selects().length
    await dragTab(app, { tabId: FILE_A, groupId: 'g2', x: 150, y: 16 })
    expect(app.q(`[data-tab-group="g2"] [data-main-tab="${FILE_A}"]`)).not.toBeNull()
    expect(app.selects().length).toBe(before)
    await respond(app)
    expect(app.view().agent).toBe(false)
  })
  it('R4-claude-1 변이 G — 다른 영역(파일 탭 영역)을 누르면(activateGroup 영역 바뀜, pane 고르기 없음) 응답이 화면을 옮기지 않는다', async () => {
    const FILE = 'file:a.ts'
    const app = await start({ groupLayouts: [{ worktreePath: '/r', layoutFormat: LAYOUT_FORMAT, layout: { root: { kind: 'split', direction: 'row', ratio: 0.5, first: { kind: 'leaf', group: { groupId: 'g1', tabOrder: ['t1', 't2'], activeTabId: 't1' } }, second: { kind: 'leaf', group: { groupId: 'g2', tabOrder: [FILE], activeTabId: FILE } } }, activeGroupId: 'g1' } }] })
    expect(activeGroup(app)).toBe('g1')
    const before = app.selects().length
    const bar = app.q('[data-tab-group="g2"] [data-main-tabbar]')
    if (bar === null) throw new Error('g2 탭바 없음')
    await fire(bar, 'mousedown')
    await app.settle()
    expect(activeGroup(app)).toBe('g2')
    expect(app.selects().length).toBe(before)
    await respond(app)
    expect(app.view().agent).toBe(false)
  })

  it('R4-claude-2 · R4-grok-2 탭바 우클릭 메뉴를 Esc 로 닫으면 목적지가 아니다 — 응답이 화면을 띄운다', async () => {
    const app = await start()
    const bar = app.q('[data-main-area-content] [data-main-tabbar]')
    await fire(bar, 'mousedown', { button: 2 })
    await fire(bar, 'contextmenu', { button: 2, clientX: 300, clientY: 20 })
    await app.settle()
    await app.key({ key: 'Escape' })
    await respond(app)
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pc1' })
  })
  it('R4-claude-2 · R4-grok-2 검색 보기 빈 검색어 Esc 는 목적지가 아니다 — 응답이 화면을 띄운다', async () => {
    const app = await start({ rightPanelOpen: true, rightPanelView: 'search' })
    const input = app.q('[data-search-input]')
    if (input === null) throw new Error('검색 입력칸 없음')
    await act(async () => { input.focus() })
    await app.key({ key: 'Escape' })
    expect(app.repoShape().selected).toBe('p1')
    await respond(app)
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pc1' })
  })
  it('R4-claude-2 · R4-grok-2 영역 2 최대화(⌘⌥Enter)는 목적지가 아니다 — 응답이 화면을 띄운다', async () => {
    const app = await start({ groupLayouts: [{ worktreePath: '/r', layoutFormat: LAYOUT_FORMAT, layout: twoGroups }] })
    await app.key({ key: 'Enter', metaKey: true, altKey: true })
    expect(app.q('[data-pane-grid]')?.getAttribute('data-maximized-group')).toBe('g1')
    await respond(app)
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pc1' })
  })

  it('R4-claude-3 PR1 활성 탭 ✕ 닫기는 목적지가 아니다(이웃 선택은 자동 승격) — 응답이 화면을 띄운다', async () => {
    const app = await start()
    await app.click('[data-main-area-content] [data-main-tab-close="t1"]')
    expect(app.rec.of('closeTabs')).toEqual([expect.objectContaining({ tabIds: ['t1'] })])
    const repos = reposWith(app, (workspace) => { workspace.tabs = workspace.tabs.filter((row) => row.tabId !== 't1') })
    await app.push({ repos })
    expect(app.repoShape().selected).toBe('p2')
    await respond(app, { repos })
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pc1' })
  })
  it('R4-claude-3 활성 영역 닫기(⌘⌥W)는 목적지가 아니다(탭은 이웃 영역으로, 선택 그대로) — 응답이 화면을 띄운다', async () => {
    const app = await start({ groupLayouts: [{ worktreePath: '/r', layoutFormat: LAYOUT_FORMAT, layout: twoGroups }] })
    await app.key({ key: 'w', metaKey: true, altKey: true })
    expect(app.all('[data-tab-group]')).toHaveLength(1)
    expect(app.repoShape().selected).toBe('p1')
    await respond(app)
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pc1' })
  })
})

// CORR-50 — 대화 닫기(C1·S-C1~S-C5)·카드 강조(C2)·요청 없는 상태 오감(S-N2)·레포 쪽 그대로(C9).
describe('CORR-50', () => {
  const THREE = () => [agentHome([agentTab('ta', 1, [agentPane('pa1', 'ta', 'working')]), agentTab('tb', 2, [agentPane('pb1', 'tb', 'done')]), agentTab('tc', 3, [agentPane('pc1', 'tc', 'idle')])])]
  const without = (app, tabId) => app.state.agentHomes.map((row) => ({ ...row, workspace: { ...row.workspace, tabs: row.workspace.tabs.filter((entry) => entry.tabId !== tabId) } }))
  const closes = (app) => app.rec.of('closeTabs').map((input) => input.tabIds)
  const cardMarks = (app) => app.all('[data-repo-list] [data-worktree-card-active]').length + app.all('[data-repo-list] .worktree-block.is-selected').length

  it('C1① 대화 행마다 「대화 닫기」 단추 — 누르면 그 탭 id 로 닫기 요청 1회, 들어가기(enter)는 안 부른다', async () => {
    const app = await mount()
    await app.settle()
    const close = app.q('[data-agent-chat-close="tb"]')
    expect(close?.getAttribute('aria-label')).toContain('대화 닫기')
    expect(app.all('[data-agent-chat-close]').map((element) => element.getAttribute('data-agent-chat-close'))).toEqual(['ta', 'tb'])
    const selectsBefore = app.selects().length
    await app.click('[data-agent-chat-close="tb"]')
    expect(closes(app)).toEqual([['tb']])
    expect(app.rec.of('closeTabs')[0]).toMatchObject({ confirmed: false })
    expect(app.view().agent).toBe(false)
    expect(app.selects().slice(selectsBefore)).toEqual([])
  })

  it('C1② 에이전트 화면의 ⌘W 는 보는 대화를 닫는다 · S-C1 그 탭이 사라지면 목록의 다음 대화로', async () => {
    const app = await mount({ agentHomes: THREE() })
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'w', metaKey: true })
    expect(closes(app)).toEqual([['ta']])
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pa1' })
    await app.push({ agentHomes: without(app, 'ta') })
    expect(app.view()).toMatchObject({ agent: true, covered: true, chatPane: 'pb1' })
    expect(agentGroup(app.lastSync())).toMatchObject({ tabId: 'tb', activePaneId: 'pb1', active: true })
  })

  it('S-C1 마지막 줄 대화를 닫으면 앞 대화로', async () => {
    const app = await mount({ agentHomes: THREE() })
    await app.click('[data-agent-chat-row="tc"]')
    await app.click('[data-agent-chat-close="tc"]')
    await app.push({ agentHomes: without(app, 'tc') })
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pb1' })
  })

  it('S-C1 닫기 요청 뒤 사라지기 전에 다른 대화를 고르면 그 대화가 그대로(이웃으로 옮기지 않는다)', async () => {
    const app = await mount({ agentHomes: THREE() })
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'w', metaKey: true })
    await app.click('[data-agent-chat-row="tc"]')
    await app.push({ agentHomes: without(app, 'ta') })
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pc1' })
  })

  it('S-C1 닫기 요청 뒤 사라지기 전에 나가면(레포 카드) 나간 그대로', async () => {
    const app = await mount({ agentHomes: THREE() })
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'w', metaKey: true })
    await app.click('[data-worktree="/r-b"] [data-worktree-card-surface]')
    await app.push({ agentHomes: without(app, 'ta') })
    expect(app.view().agent).toBe(false)
  })

  it('C1② 보는 대화가 없으면(빈 안내) ⌘W 는 아무 요청도 안 낸다 · 덮인 레포 탭도 안 닫는다', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="ta"]')
    await app.push({ agentHomes: without(app, 'ta') })
    // 다른 길(S7)로 사라졌다 — 이웃으로 옮기지 않고 빈 안내.
    expect(app.view()).toMatchObject({ agent: true, empty: true })
    await app.key({ key: 'w', metaKey: true })
    expect(closes(app)).toEqual([])
  })

  it('S-C2 보지 않는 대화를 닫으면 화면·보는 대화·레포 선택 무변화 — 그 행만 사라진다', async () => {
    const app = await mount({ agentHomes: THREE() })
    await app.click('[data-agent-chat-row="ta"]')
    const shape = app.repoShape()
    const selects = app.selects().length
    await app.click('[data-agent-chat-close="tb"]')
    await app.push({ agentHomes: without(app, 'tb') })
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pa1' })
    expect(app.all('[data-agent-chat-row]').map((row) => row.getAttribute('data-agent-chat-row'))).toEqual(['ta', 'tc'])
    expect(app.repoShape()).toEqual(shape)
    expect(app.selects().slice(selects)).toEqual([])
  })

  it('S-C2 레포 화면에서 대화를 닫아도 레포 화면 그대로', async () => {
    const app = await mount()
    await app.settle()
    const shape = app.repoShape()
    await app.click('[data-agent-chat-close="ta"]')
    await app.push({ agentHomes: without(app, 'ta') })
    expect(app.view().agent).toBe(false)
    expect(app.repoShape()).toEqual(shape)
  })

  it('S-C3 마지막 대화를 닫으면 에이전트 화면에 머물고 빈 상태 — 레포 화면으로 튀지 않는다', async () => {
    const app = await mount({ agentHomes: [agentHome([agentTab('ta', 1, [agentPane('pa1', 'ta', 'idle')])])] })
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'w', metaKey: true })
    await app.push({ agentHomes: without(app, 'ta') })
    expect(app.view()).toMatchObject({ agent: true, covered: true, empty: true })
    expect(app.q('[data-personal-agent-empty]')).not.toBeNull()
  })

  it('C1③·S-C4 확인 규칙은 레포 탭 닫기와 같다 — 같은 답(실행 중)에 둘 다 확인을 묻고, 취소면 요청 1회·화면 무변화', async () => {
    const running = (input) => ({ outcome: 'needs-confirm', closed: [], running: input.tabIds.map((tabId) => ({ tabId, paneId: `p-${tabId}`, foreground: ['claude'] })) })
    const app = await mount({ closeTabsReply: (input) => (input.confirmed ? { outcome: 'closed', closed: input.tabIds } : running(input)) })
    await app.settle()
    // 레포 화면 ⌘W(선택 탭 t1) — 확인이 뜬다.
    await app.key({ key: 'w', metaKey: true })
    expect(app.q('[data-confirm-close-modal]')).not.toBeNull()
    await app.click('[data-close-confirm-cancel]')
    expect(app.q('[data-confirm-close-modal]')).toBeNull()
    // 에이전트 화면 ⌘W(보는 대화 ta) — 같은 답이면 같은 확인.
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'w', metaKey: true })
    expect(app.q('[data-confirm-close-modal]')).not.toBeNull()
    await app.click('[data-close-confirm-cancel]')
    expect(closes(app)).toEqual([['t1'], ['ta']])
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pa1' })
    expect(app.all('[data-agent-chat-row]').map((row) => row.getAttribute('data-agent-chat-row'))).toEqual(['ta', 'tb'])
  })

  it('S-C4 닫기 거절·예외 — 처리되지 않은 rejection 0, 화면·보는 대화·행 무변화, 안내', async () => {
    const unhandled = []
    const onUnhandled = (reason) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    cleanups.push(() => process.off('unhandledRejection', onUnhandled))
    let reply = 'rejected'
    const app = await mount({ closeTabsReply: async () => {
      if (reply === 'throw') throw new Error('fake ipc closed')
      return { outcome: 'rejected', closed: [], rejection: { code: 'fake', message: 'fake refused' } }
    } })
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'w', metaKey: true })
    expect(app.q('[data-lifecycle-notice]')?.textContent).toContain('fake refused')
    reply = 'throw'
    await app.click('[data-agent-chat-close="ta"]')
    await app.settle()
    expect(closes(app)).toEqual([['ta'], ['ta']])
    expect(unhandled).toEqual([])
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pa1' })
    expect(app.all('[data-agent-chat-row]').map((row) => row.getAttribute('data-agent-chat-row'))).toEqual(['ta', 'tb'])
    expect(app.q('[data-lifecycle-notice]')).not.toBeNull()
  })

  // r1 F4 — 닫힘 확인이 오지 않은 닫기(확인 취소·거절·예외·안 나간 요청)는 이웃 이동을 허가하지 않는다: 그 뒤 그 탭이 외부로 사라지면 CORR-47 S7(선택만 비움).
  const running = (input) => ({ outcome: 'needs-confirm', closed: [], running: input.tabIds.map((tabId) => ({ tabId, paneId: `p-${tabId}`, foreground: ['claude'] })) })
  it('S-C4 확인 취소 뒤 그 탭이 외부로 사라짐 → 이웃이 아니라 S7(빈 상태) — 리뷰 재현 RV1-claude-08', async () => {
    const app = await mount({ agentHomes: THREE(), closeTabsReply: (input) => (input.confirmed ? { outcome: 'closed', closed: input.tabIds } : running(input)) })
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'w', metaKey: true })
    await app.click('[data-close-confirm-cancel]')
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pa1' })
    await app.push({ agentHomes: without(app, 'ta') })
    expect(app.view()).toMatchObject({ agent: true, empty: true })
  })

  it('S-C4 거절·예외 뒤 그 탭이 외부로 사라짐 → S7(빈 상태)', async () => {
    let reply = 'rejected'
    const app = await mount({ agentHomes: THREE(), closeTabsReply: async () => {
      if (reply === 'throw') throw new Error('fake ipc closed')
      return { outcome: 'rejected', closed: [], rejection: { code: 'fake', message: 'fake refused' } }
    } })
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'w', metaKey: true })
    await app.push({ agentHomes: without(app, 'ta') })
    expect(app.view()).toMatchObject({ agent: true, empty: true })
    reply = 'throw'
    await app.click('[data-agent-chat-row="tb"]')
    await app.click('[data-agent-chat-close="tb"]')
    await app.settle()
    await app.push({ agentHomes: without(app, 'tb') })
    expect(app.view()).toMatchObject({ agent: true, empty: true })
  })

  it('S-C4 확인 창이 떠 있어 요청이 안 나간 닫기 뒤 그 탭이 외부로 사라짐 → S7(빈 상태)', async () => {
    const app = await mount({ agentHomes: THREE(), closeTabsReply: (input) => (input.confirmed ? { outcome: 'closed', closed: input.tabIds } : running(input)) })
    await app.click('[data-agent-chat-row="ta"]')
    await app.click('[data-agent-chat-close="tb"]')
    expect(app.q('[data-confirm-close-modal]')).not.toBeNull()
    await app.click('[data-agent-chat-close="ta"]')
    expect(closes(app)).toEqual([['tb']])
    await app.click('[data-close-confirm-cancel]')
    await app.push({ agentHomes: without(app, 'ta') })
    expect(app.view()).toMatchObject({ agent: true, empty: true })
  })

  it('S-C1 닫힘 확인보다 상태 push 가 먼저 와도 — 확인이 오면 이웃으로(두 사건 도착 순서 무관)', async () => {
    let finish = () => undefined
    const app = await mount({ agentHomes: THREE(), closeTabsReply: (input) => new Promise((resolve) => { finish = () => resolve({ outcome: 'closed', closed: input.tabIds }) }) })
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'w', metaKey: true })
    await app.push({ agentHomes: without(app, 'ta') })
    expect(app.view()).toMatchObject({ agent: true, empty: true })
    await act(async () => { finish() })
    await app.settle()
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pb1' })
  })

  it('r2 G1 닫힘 응답 전 ⌘W 두 번(같은 대화) — 첫 요청이 닫히면 이웃으로(두 번째 요청은 빈 닫힘)', async () => {
    const finishes = []
    const app = await mount({ agentHomes: THREE(), closeTabsReply: (input) => new Promise((resolve) => { const first = finishes.length === 0; finishes.push(() => resolve({ outcome: 'closed', closed: first ? input.tabIds : [] })) }) })
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'w', metaKey: true })
    await app.key({ key: 'w', metaKey: true })
    expect(closes(app)).toEqual([['ta'], ['ta']])
    await act(async () => { for (const finish of finishes) finish() })
    await app.settle()
    await app.push({ agentHomes: without(app, 'ta') })
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pb1' })
  })

  it('r2 G1 확인 창이 떠 있는 동안 같은 대화를 또 닫아도(요청 안 나감) — 확인하면 이웃으로', async () => {
    const app = await mount({ agentHomes: THREE(), closeTabsReply: (input) => (input.confirmed ? { outcome: 'closed', closed: input.tabIds } : running(input)) })
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'w', metaKey: true })
    expect(app.q('[data-confirm-close-modal]')).not.toBeNull()
    await app.click('[data-agent-chat-close="ta"]')
    await app.click('[data-close-confirm-ok]')
    await app.settle()
    await app.push({ agentHomes: without(app, 'ta') })
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pb1' })
  })

  it('r1 F7 · CORR-51 C7③ 대화 모드에서 ⌘W 로 닫은 뒤 이웃 대화로 옮기면 입력 포커스가 그 대화 입력창에 있다(행 클릭과 같은 길)', async () => {
    const app = await mount({ agentHomes: THREE() })
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'w', metaKey: true })
    await app.push({ agentHomes: without(app, 'ta') })
    await app.settle()
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pb1' })
    expect(app.focusedPane()).toBe('pb1')
    expect(app.focusTarget()).toBe('talk-input')
  })

  it('S-C5 「새 대화」 응답 대기 중 보던 대화를 닫아도 — 이웃으로 갔다가 응답이 오면 새 대화로(닫기는 다른 목적지가 아니다)', async () => {
    const app = await mount({ agentHomes: THREE() })
    await app.click('[data-agent-chat-row="ta"]')
    await app.click('[data-agent-new-chat]')
    await app.key({ key: 'w', metaKey: true })
    await app.push({ agentHomes: without(app, 'ta') })
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pb1' })
    await app.answer({ kind: 'opened', agentId: 'default', workspaceId: 'wa', tabId: 'tn', paneId: 'pn1', createdWorkspace: false })
    await app.push({ agentHomes: app.state.agentHomes.map((row) => ({ ...row, workspace: { ...row.workspace, tabs: [...row.workspace.tabs, agentTab('tn', 4, [agentPane('pn1', 'tn', 'working')])] } })) })
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pn1' })
  })

  it('S-C5 「새 대화」 응답 대기 중 보지 않는 대화를 닫아도 응답이 오면 새 대화로', async () => {
    const app = await mount({ agentHomes: THREE() })
    await app.click('[data-agent-chat-row="ta"]')
    await app.click('[data-agent-new-chat]')
    await app.click('[data-agent-chat-close="tc"]')
    await app.push({ agentHomes: without(app, 'tc') })
    await app.answer({ kind: 'opened', agentId: 'default', workspaceId: 'wa', tabId: 'tn', paneId: 'pn1', createdWorkspace: false })
    await app.push({ agentHomes: app.state.agentHomes.map((row) => ({ ...row, workspace: { ...row.workspace, tabs: [...row.workspace.tabs, agentTab('tn', 4, [agentPane('pn1', 'tn', 'working')])] } })) })
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pn1' })
  })

  it('S-N2 요청 없이 재배치·다른 workspace 탭 생성이 와도 보는 대화·에이전트 화면 열림 무변화 · 행은 새 순서', async () => {
    const app = await mount({ agentHomes: THREE() })
    await app.click('[data-agent-chat-row="tb"]')
    const reordered = app.state.agentHomes.map((row) => ({ ...row, workspace: { ...row.workspace, tabs: [agentTab('tc', 1, [agentPane('pc1', 'tc', 'idle')]), agentTab('ta', 2, [agentPane('pa1', 'ta', 'working')]), agentTab('tb', 3, [agentPane('pb1', 'tb', 'done')])] } }))
    const repos = app.state.repos.map((repo) => ({ ...repo, worktrees: repo.worktrees.map((row) => row.workspace?.workspaceId === 'w2' ? { ...row, workspace: { ...row.workspace, tabs: [...row.workspace.tabs, tab('t9', 'w2', 2, [pane('p9', 't9', 'w2')])] } } : row) }))
    await app.push({ agentHomes: reordered, repos })
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pb1' })
    expect(app.all('[data-agent-chat-row]').map((row) => row.getAttribute('data-agent-chat-row'))).toEqual(['tc', 'ta', 'tb'])
    expect(app.q('[data-agent-chat-row="tb"]')?.getAttribute('aria-current')).toBe('true')
  })

  it('C2 에이전트 화면 동안 레포 카드 강조·선택 세션 행 0 — 레포 활성 값은 그대로, 나오면 돌아온다', async () => {
    const app = await mount()
    await app.push({ repos: app.state.repos.map((repo) => ({ ...repo, worktrees: repo.worktrees.map((row) => row.workspace?.workspaceId === 'w1' ? { ...row, workspace: { ...row.workspace, tabs: [tab('t1', 'w1', 1, [pane('p1', 't1', 'w1', { agent: 'claude' })]), ...row.workspace.tabs.slice(1)] } } : row) })) })
    expect(cardMarks(app)).toBeGreaterThan(0)
    expect(app.q('[data-worktree="/r"] [data-worktree-card-active]')).not.toBeNull()
    expect(app.all('[data-repo-list] [data-focused-agent-pane]').length).toBe(1)
    const shape = app.repoShape()
    const repoGroups = app.lastSync().filter((group) => group.groupId !== 'personal-agent').map((group) => group.tabId)
    await app.click('[data-agent-chat-row="ta"]')
    expect(cardMarks(app)).toBe(0)
    expect(app.all('[data-repo-list] [data-focused-agent-pane]').length).toBe(0)
    expect(app.repoShape()).toEqual(shape)
    expect(app.lastSync().filter((group) => group.groupId !== 'personal-agent').map((group) => group.tabId)).toEqual(repoGroups)
    expect(app.rec.of('activateWorkspace')).toEqual([])
    // 나가는 길(「작업」 열기) — 강조가 돌아오고(「작업」 페이지 동안 강조 유지는 base 그대로), 닫아도 그대로.
    await app.click('[data-tasks-open]')
    expect(app.view()).toMatchObject({ agent: false, tasks: true })
    expect(cardMarks(app)).toBeGreaterThan(0)
    expect(app.all('[data-repo-list] [data-focused-agent-pane]').length).toBe(1)
  })

  it('C2 r1 F6 — full-list(카드 에이전트 3줄 행 AgentFullRow)의 선택 세션 행도 에이전트 화면 동안 0, 나오면 돌아온다', async () => {
    const app = await mount({ prefsExtra: { sidebarAgentActivityLayout: 'full' } })
    await app.push({ repos: app.state.repos.map((repo) => ({ ...repo, worktrees: repo.worktrees.map((row) => row.workspace?.workspaceId === 'w1' ? { ...row, workspace: { ...row.workspace, tabs: [tab('t1', 'w1', 1, [pane('p1', 't1', 'w1', { agent: 'claude' })]), ...row.workspace.tabs.slice(1)] } } : row) })) })
    const focusedRows = () => app.all('[data-repo-list] [data-focused-agent-pane]')
    expect(focusedRows().length).toBe(1)
    expect(focusedRows()[0].hasAttribute('data-agent-full-row')).toBe(true)
    await app.click('[data-agent-chat-row="ta"]')
    expect(focusedRows().length).toBe(0)
    await app.click('[data-tasks-open]')
    expect(focusedRows().length).toBe(1)
  })

  it('C9① 레포 화면의 ⌘W 는 레포 탭을 닫는다 — 대화를 닫지 않는다', async () => {
    const app = await mount()
    await app.settle()
    await app.key({ key: 'w', metaKey: true })
    expect(closes(app)).toEqual([['t1']])
  })
})

// CORR-50 C6ⓐ 재현 시도 — 「클릭 없이 가운데 대화가 바뀜」. 보는 대화를 바꾸는 길(view-writers.md)은 행 클릭(enter)·「새 대화」 응답 적용뿐이다.
// 각 장면에서 보는 대화의 흐름을 단계마다 적어 단언한다 — 요청·클릭 밖에서 바뀌면 재현이다.
describe('CORR-50 C6 재현 시도', () => {
  const sleep = (ms) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
  const addTab = (app, tabId, paneId, order) => app.state.agentHomes.map((row) => ({ ...row, workspace: { ...row.workspace, tabs: [...row.workspace.tabs, { ...agentTab(tabId, order + 1, [agentPane(paneId, tabId, 'working')]), order }] } }))
  const reorder = (app, ids) => app.state.agentHomes.map((row) => ({ ...row, workspace: { ...row.workspace, tabs: ids.map((id, index) => ({ ...row.workspace.tabs.find((entry) => entry.tabId === id), order: index })) } }))

  it('C6 장면1 — 200ms 간격 「새 대화」 3회(새 탭이 처음엔 앞 자리로 왔다가 재동기로 끝으로 — base main 모양): 보는 대화는 응답 순서대로만 바뀐다', async () => {
    const app = await mount()
    const trail = []
    for (const [index, id] of ['n1', 'n2', 'n3'].entries()) {
      await app.click('[data-agent-new-chat]')
      await app.answer({ kind: 'opened', agentId: 'default', workspaceId: 'wa', tabId: `t${id}`, paneId: `p${id}`, createdWorkspace: false })
      await app.push({ agentHomes: addTab(app, `t${id}`, `p${id}`, -1) })
      trail.push(app.view().chatPane)
      await app.push({ agentHomes: reorder(app, ['ta', 'tb', ...['n1', 'n2', 'n3'].slice(0, index + 1).map((value) => `t${value}`)]) })
      trail.push(app.view().chatPane)
      await sleep(200)
      trail.push(app.view().chatPane)
    }
    expect(trail).toEqual(['pn1', 'pn1', 'pn1', 'pn2', 'pn2', 'pn2', 'pn3', 'pn3', 'pn3'])
  })

  it('C6 장면2 — 행 클릭 직후 재배치 push: 누른 대화가 그대로', async () => {
    const app = await mount({ agentHomes: [agentHome([agentTab('ta', 1, [agentPane('pa1', 'ta')]), agentTab('tb', 2, [agentPane('pb1', 'tb')]), agentTab('tc', 3, [agentPane('pc1', 'tc')])])] })
    await app.click('[data-agent-chat-row="tc"]')
    await app.push({ agentHomes: reorder(app, ['tc', 'ta', 'tb']) })
    expect(app.view().chatPane).toBe('pc1')
    await app.click('[data-agent-chat-row="ta"]')
    await app.push({ agentHomes: reorder(app, ['tb', 'tc', 'ta']) })
    await app.push({ agentHomes: reorder(app, ['ta', 'tb', 'tc']) })
    expect(app.view().chatPane).toBe('pa1')
  })

  it('C6 장면3 — 「새 대화」 응답 대기 중 재동기·재배치 push 가 와도 보는 대화 무변화, 응답이 오면 새 대화로', async () => {
    const app = await mount()
    await app.click('[data-agent-chat-row="tb"]')
    await app.click('[data-agent-new-chat]')
    await app.push({ agentHomes: reorder(app, ['tb', 'ta']) })
    await app.push({ agentHomes: reorder(app, ['ta', 'tb']) })
    expect(app.view().chatPane).toBe('pb1')
    await app.push({ agentHomes: addTab(app, 'tn', 'pn1', 2) })
    expect(app.view().chatPane).toBe('pb1')
    await app.answer({ kind: 'opened', agentId: 'default', workspaceId: 'wa', tabId: 'tn', paneId: 'pn1', createdWorkspace: false })
    expect(app.view().chatPane).toBe('pn1')
  })

  it('C6 장면4 — 창 포커스 되찾음(window focus 이벤트) 뒤 재동기 push 가 연달아 와도 보는 대화 무변화', async () => {
    const app = await mount({ agentHomes: [agentHome([agentTab('ta', 1, [agentPane('pa1', 'ta')]), agentTab('tb', 2, [agentPane('pb1', 'tb')]), agentTab('tc', 3, [agentPane('pc1', 'tc')])])] })
    await app.click('[data-agent-chat-row="tc"]')
    const trail = []
    for (let round = 0; round < 3; round += 1) {
      await act(async () => { window.dispatchEvent(new window.Event('blur')); window.dispatchEvent(new window.Event('focus')) })
      await app.push({ agentHomes: reorder(app, ['ta', 'tb', 'tc']) })
      await sleep(100)
      trail.push(app.view().chatPane)
    }
    expect(trail).toEqual(['pc1', 'pc1', 'pc1'])
  })
})

// CORR-52 — 대화 닫기 확인(T1 · C1) · 「+ 새 대화」 잠김(T5 · C6). 상태·경로는 지어낸 것.
describe('CORR-52', () => {
  const withReason = (reason) => ({ agentState: { ...emptyAgentState(0), blockedReason: reason } })
  const homesOf = (tabs) => [agentHome(tabs)]
  const without = (app, tabId) => app.state.agentHomes.map((row) => ({ ...row, workspace: { ...row.workspace, tabs: row.workspace.tabs.filter((entry) => entry.tabId !== tabId) } }))
  const replace = (app, tabId, panes) => app.state.agentHomes.map((row) => ({ ...row, workspace: { ...row.workspace, tabs: row.workspace.tabs.map((entry) => (entry.tabId === tabId ? { ...entry, panes } : entry)) } }))
  const modal = (app) => app.q('[data-confirm-close-modal]') !== null
  /**
   * main 게이트 흉내(`closeTabsGated` 모양) — 모든 pane 은 포그라운드가 셸이 아니다(쉬는 claude 도 claude·MCP 서버가 실행 중 — 묶음 재확인 r2-rowclose).
   * `quietPaneIds` 에 든 pane 은 묻지 않는다. 확인 뒤에는 닫기 직전 재판정 — `confirmedPaneIds`·`quietPaneIds` 밖의 실행 중이 있으면 다시 묻는다(fix1 R1-05).
   */
  const gate = (paneIdsOf) => (input) => {
    const running = input.tabIds.flatMap((tabId) => paneIdsOf(tabId).filter((paneId) => !input.quietPaneIds.includes(paneId) && !(input.confirmed && input.confirmedPaneIds.includes(paneId))).map((paneId) => ({ tabId, paneId, foreground: ['claude'] })))
    return running.length > 0 ? { outcome: 'needs-confirm', closed: [], running } : { outcome: 'closed', closed: input.tabIds }
  }
  let liveApp = null
  const livePanes = (tabId) => {
    const home = liveApp?.state.agentHomes[0]
    const agentTabs = home?.workspace?.tabs ?? []
    const repoTabs = (liveApp?.state.repos ?? []).flatMap((repo) => repo.worktrees.flatMap((row) => row.workspace?.tabs ?? []))
    return [...agentTabs, ...repoTabs].find((entry) => entry.tabId === tabId)?.panes.map((entry) => entry.paneId) ?? []
  }
  const mountGated = async (tabs) => {
    liveApp = await mount({ agentHomes: homesOf(tabs), closeTabsReply: gate(livePanes) })
    return liveApp
  }

  it('C1ⓐ idle·done·unknown 대화 닫기(⌘W·✕) — 확인 창 0, 그 탭 닫힘 요청 1, 이웃 이동(CORR-50 S-C1) 그대로', async () => {
    const app = await mountGated([agentTab('ta', 1, [agentPane('pa1', 'ta', 'idle')]), agentTab('tb', 2, [agentPane('pb1', 'tb', 'done')]), agentTab('tc', 3, [agentPane('pc1', 'tc', 'unknown')])])
    await app.click('[data-agent-chat-row="ta"]')
    await app.key({ key: 'w', metaKey: true })
    expect(modal(app)).toBe(false)
    expect(app.rec.of('closeTabs')).toEqual([expect.objectContaining({ tabIds: ['ta'], confirmed: false, confirmedPaneIds: [], quietPaneIds: ['pa1'] })])
    await app.push({ agentHomes: without(app, 'ta') })
    expect(app.view()).toMatchObject({ agent: true, chatPane: 'pb1' })
    await app.click('[data-agent-chat-close="tb"]')
    expect(modal(app)).toBe(false)
    await app.push({ agentHomes: without(app, 'tb') })
    await app.click('[data-agent-chat-close="tc"]')
    expect(modal(app)).toBe(false)
    expect(app.rec.of('closeTabs').map((input) => input.tabIds)).toEqual([['ta'], ['tb'], ['tc']])
  })

  it('C1ⓑ working·blocked(질문·권한·신뢰·사유 없음) — 확인 창 1(문구 그대로), 취소면 그대로', async () => {
    const cases = [['working', {}], ['blocked', withReason('question')], ['blocked', withReason('permission')], ['blocked', withReason('trust')], ['blocked', withReason(null)]]
    for (const [status, extra] of cases) {
      const app = await mountGated([agentTab('ta', 1, [agentPane('pa1', 'ta', status, extra)]), agentTab('tb', 2, [agentPane('pb1', 'tb', 'idle')])])
      await app.click('[data-agent-chat-close="ta"]')
      expect(modal(app)).toBe(true)
      expect(app.rec.of('closeTabs').at(-1)).toMatchObject({ tabIds: ['ta'], quietPaneIds: [] })
      await app.click('[data-close-confirm-cancel]')
      expect(modal(app)).toBe(false)
      expect(app.all('[data-agent-chat-row]').map((row) => row.getAttribute('data-agent-chat-row'))).toEqual(['ta', 'tb'])
    }
  })

  it('C1ⓓ 요청 없이 상태가 오감 — idle 발행 → working 발행 → 닫기 = 확인 1 · working → idle → 닫기 = 확인 0', async () => {
    const app = await mountGated([agentTab('ta', 1, [agentPane('pa1', 'ta', 'idle')]), agentTab('tb', 2, [agentPane('pb1', 'tb', 'working')])])
    await app.push({ agentHomes: replace(app, 'ta', [agentPane('pa1', 'ta', 'working')]) })
    await app.click('[data-agent-chat-close="ta"]')
    expect(modal(app)).toBe(true)
    await app.click('[data-close-confirm-cancel]')
    await app.push({ agentHomes: replace(app, 'tb', [agentPane('pb1', 'tb', 'idle')]) })
    await app.click('[data-agent-chat-close="tb"]')
    expect(modal(app)).toBe(false)
    expect(app.rec.of('closeTabs').map((input) => [input.tabIds[0], input.quietPaneIds])).toEqual([['ta', []], ['tb', ['pb1']]])
  })

  it('C1 확인 창에서 「멈추고 닫기」 — 확인 뒤 닫기에도 쉬는 pane 을 묻지 않을 pane 으로 이어 넘긴다(다시 묻지 않음)', async () => {
    const app = await mountGated([agentTab('ta', 1, [agentPane('pa1', 'ta', 'working'), agentPane('pa2', 'ta', 'idle', { focused: false })])])
    await app.click('[data-agent-chat-close="ta"]')
    expect(modal(app)).toBe(true)
    await app.click('[data-close-confirm-ok]')
    expect(modal(app)).toBe(false)
    expect(app.rec.of('closeTabs').map((input) => [input.confirmed, input.confirmedPaneIds, input.quietPaneIds])).toEqual([[false, [], ['pa2']], [true, ['pa1'], ['pa2']]])
  })

  it('r1 R1-grok-1 확인 창이 떠 있는 동안 쉬던 pane 이 working 발행 → 「멈추고 닫기」 의 요청은 그 pane 을 묻지 않을 pane 에서 빼고 다시 묻는다', async () => {
    const app = await mountGated([agentTab('ta', 1, [agentPane('pa1', 'ta', 'working'), agentPane('pa2', 'ta', 'idle', { focused: false })])])
    await app.click('[data-agent-chat-close="ta"]')
    expect(modal(app)).toBe(true)
    await app.push({ agentHomes: replace(app, 'ta', [agentPane('pa1', 'ta', 'working'), agentPane('pa2', 'ta', 'working', { focused: false })]) })
    await app.click('[data-close-confirm-ok]')
    expect(app.rec.of('closeTabs').map((input) => [input.confirmed, input.confirmedPaneIds, input.quietPaneIds])).toEqual([[false, [], ['pa2']], [true, ['pa1'], []]])
    expect(modal(app)).toBe(true)
    expect(app.all('[data-agent-chat-row]').map((row) => row.getAttribute('data-agent-chat-row'))).toEqual(['ta'])
  })

  it('r1 R1-grok-1 반대 — 확인 창 동안 작업 중이던 pane 이 쉬게 돼도 닫힘이 막히지 않는다', async () => {
    const app = await mountGated([agentTab('ta', 1, [agentPane('pa1', 'ta', 'working'), agentPane('pa2', 'ta', 'idle', { focused: false })])])
    await app.click('[data-agent-chat-close="ta"]')
    await app.push({ agentHomes: replace(app, 'ta', [agentPane('pa1', 'ta', 'idle'), agentPane('pa2', 'ta', 'idle', { focused: false })]) })
    await app.click('[data-close-confirm-ok]')
    expect(app.rec.of('closeTabs').map((input) => [input.confirmed, input.quietPaneIds])).toEqual([[false, ['pa2']], [true, ['pa1', 'pa2']]])
    expect(modal(app)).toBe(false)
  })

  it('r2 R2-03 셸이 첫 pane 인 대화 탭(명령이 돎 — agent 없음·unknown) 닫기 — 확인 1(그 셸은 묻지 않을 pane 이 아니다)', async () => {
    const shell = pane('ps', 'ta', 'wa', { agentStatus: 'unknown', focused: false })
    const app = await mountGated([agentTab('ta', 1, [shell, agentPane('pa1', 'ta', 'idle')])])
    await app.click('[data-agent-chat-close="ta"]')
    expect(modal(app)).toBe(true)
    expect(app.rec.of('closeTabs').at(-1)).toMatchObject({ tabIds: ['ta'], quietPaneIds: ['pa1'] })
  })

  it('C1ⓔ 레포 탭 닫기 — 쉬는 에이전트가 포그라운드여도 지금처럼 확인 1(묻지 않을 pane 0)', async () => {
    const app = await mountGated(AGENT_TABS())
    await app.settle()
    await app.key({ key: 'w', metaKey: true })
    expect(modal(app)).toBe(true)
    expect(app.rec.of('closeTabs').at(-1)).toMatchObject({ tabIds: ['t1'], confirmed: false, confirmedPaneIds: [], quietPaneIds: [] })
  })

  describe('C6·T5 「+ 새 대화」 잠김 — 누름을 쌓지 않는다', () => {
    const opened = (paneId, tabId) => ({ kind: 'opened', agentId: 'default', workspaceId: 'wa', tabId, paneId, createdWorkspace: false })
    const button = (app) => app.q('[data-agent-new-chat]')
    it('ⓐ 첫 누름과 같은 렌더에 잠김(disabled·aria-busy)·「여는 중…」 · ⓑ 잠금 반영 전 같은 틱 연속 누름 + 잠긴 단추 누름 → 요청 1회 · 행 1개', async () => {
      const app = await mount()
      await act(async () => {
        button(app).click()
        button(app).click()
        button(app).click()
      })
      expect(button(app).disabled).toBe(true)
      expect(button(app).getAttribute('aria-busy')).toBe('true')
      expect(button(app).textContent).toContain('여는 중…')
      await act(async () => { button(app).click() })
      expect(app.rec.of('openAgentChat')).toHaveLength(1)
      await app.answer(opened('pc1', 'tc'))
      await app.push({ agentHomes: [agentHome([...AGENT_TABS(), agentTab('tc', 3, [agentPane('pc1', 'tc', 'idle')])])] })
      expect(app.all('[data-agent-chat-row]')).toHaveLength(3)
      expect(button(app).disabled).toBe(false)
      expect(button(app).textContent).not.toContain('여는 중')
    })
    it('ⓒ·ⓓ 성공·거절·예외 각각 — 끝나면 원래 글자·풀림, 거절·예외는 안내 1회', async () => {
      const replies = [opened('pa1', 'ta'), { kind: 'rejected', reason: 'launch_failed', message: 'fake refused' }, new Error('fake timeout')]
      const app = await mount()
      const counts = []
      for (const reply of replies) {
        const before = toasts.length
        await app.click('[data-agent-new-chat]')
        expect(button(app).textContent).toContain('여는 중…')
        await app.answer(reply)
        expect(button(app).disabled).toBe(false)
        expect(button(app).getAttribute('aria-busy')).toBe('false')
        expect(button(app).textContent).not.toContain('여는 중')
        counts.push(toasts.length - before)
      }
      expect(counts).toEqual([0, 1, 1])
      expect(app.rec.of('openAgentChat')).toHaveLength(3)
    })
  })
})
