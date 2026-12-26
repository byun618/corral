// @vitest-environment happy-dom
/* global window, document, requestAnimationFrame, setTimeout */
// CORR-59 App 배선(r1 R1-claude-3) — 실제 App 마운트(xterm 만 가짜 — App.user-profile.test.mjs 와 같은 걸음).
// ① 지정이 든 ui-prefs 로 시작하면 작업 화면이 그 지정을 따른다(`profileSpaces.hydrate`·`spaceShown` prop) ② 프로필 삭제가 지정을 옮겨 저장한다(`removeUserProfile` → `moveFrom`)
// ③ 사용자 전환이 작업 화면에 순번·보기로 간다(`userProfileSwitch`·`spaceShown` prop — 상세 닫기 자체는 TasksPage.corr59 시험).
// ④ 설정 › 연결 선택지(`spaceProfiles` prop) ⑤ 삭제 확인 스페이스 수(`spaceCountOf`) ⑥ 활성 프로필 삭제 → 남은 첫 프로필로(`moveFrom` 의 `to`) — r2 R2-claude-1.
// 판정은 작업 화면이 받은 prop(실제 TasksPage 를 그대로 그리고 prop 만 잡아 둔다)과 가짜 `window.corral.setUiPrefs` 호출 기록에서 읽는다.
import { act, Component, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KeybindingStore } from '../../main/keybindings.js'
import { UiPrefsStore } from '../../main/ui-prefs.js'
import { resetSettingsStoreForTest } from './settings-store.js'

vi.mock('sonner', () => ({ toast: Object.assign(() => {}, { dismiss: () => 0 }), Toaster: () => null }))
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
const captured = vi.hoisted(() => ({ tasks: null }))
vi.mock('./components/TasksPage.js', async (importOriginal) => {
  const real = await importOriginal()
  const { createElement: h } = await import('react')
  return { ...real, TasksPage: (props) => { captured.tasks = props; return h(real.TasksPage, props) } }
})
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
  captured.tasks = null
})

const PROFILES = { userProfiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }], activeUserProfileId: 'home', userProfileRepos: {} }
/** 프로필 셋 — 「회사」 를 지워도 남는 프로필이 둘이라 「옮김」 과 「없는 id = 미지정」 이 갈린다. */
const PROFILES3 = { ...PROFILES, userProfiles: [...PROFILES.userProfiles, { id: 'side', name: '사이드' }] }
/** 「회사」 지정 B·D · 「개인」 지정 C · 미지정 A(지정 칸에 없음). */
const SPACES = { c1: { B: 'work', C: 'home', D: 'work' } }
const CAPS = { resolution: { state: 'on' }, querySearch: { state: 'hidden' }, spaceCreate: { state: 'hidden' }, itemArchive: { state: 'hidden' }, itemDelete: { state: 'hidden' }, spaceUpdate: { state: 'hidden' }, spaceArchive: { state: 'hidden' }, spaceDelete: { state: 'hidden' }, commentEdit: { state: 'hidden' }, kindChange: { state: 'hidden' }, bodySearch: { state: 'hidden' }, subtreeFilter: { state: 'hidden' },
  transition: { mode: 'any' }, placement: { state: 'on' }, relations: { state: 'on' }, parentChange: { state: 'on' }, order: { state: 'on' }, cursorPaging: { state: 'disabled', reason: 'x' },
  conflictCheck: { state: 'disabled', reason: 'x' }, comments: { state: 'disabled', reason: 'x' }, history: { state: 'disabled', reason: 'x' }, workLinkStore: { state: 'disabled', reason: 'x' } }
const space = (key) => ({ key, name: `스페이스 ${key}`, color: null, openCount: 1, hidden: false, capabilities: {} })
/** 작업 설정 — 연결 하나·스페이스 A~D. */
const WORK_SETTINGS = {
  sources: [{ accountFields: [], tokenHint: null, queryPattern: null, id: 'src-a', name: '출처 A', mono: 'SA', addLabel: '', formTitle: '', tokenLabel: '', tokenPrefix: null, keyPattern: 'K-\\d+' }],
  connections: [{ account: {}, id: 'c1', sourceId: 'src-a', name: '출처 A', mono: 'SA', tokenTail: 'aaaa', addedAt: 0, generation: 1, status: 'ok', pending: null, error: null, checkedAt: 0,
    spaces: [space('A'), space('B'), space('C'), space('D')], hiddenSpaceKeys: [], capabilities: CAPS }],
  repoDefaults: [],
}
const A = { connectionId: 'c1', spaceKey: 'A' }
const B = { connectionId: 'c1', spaceKey: 'B' }
const C = { connectionId: 'c1', spaceKey: 'C' }

async function mount({ prefsExtra = {}, profiles = PROFILES } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'c59-app-'))
  const store = new KeybindingStore(folder)
  store.load()
  const prefs = { ...new UiPrefsStore(folder).get(), sidebarCollapsed: false, ...profiles, ...prefsExtra }
  const state = {
    revision: 1, sessions: [], sessionsError: null, selectedSession: null, sessionNote: null, link: { phase: 'live' }, backend: { kind: 'ok' },
    registry: { file: path.join(folder, 'registry'), roots: [], lastError: null }, registryGeneration: 0, repos: [],
    terminal: { paneId: null, phase: 'idle', cols: null, rows: null, lastError: null, mouseReporting: false }, terminalGroups: [], integrations: [],
    retainedAgents: [], diagnostics: false, home: folder, orchestrationLineage: { state: 'ready', entries: [] }, herdrTabIds: null, agentHomes: [],
  }
  const writes = []
  const api = {
    getState: async () => state,
    getUiPrefs: async () => prefs,
    getKeybindings: async () => store.get(),
    setUiPrefs: (patch) => { writes.push(patch) },
    getWorkSettings: async () => WORK_SETTINGS,
    workRequest: async (request) => ({ requestId: request.requestId, connectionId: request.connectionId, ok: false, error: { kind: 'unsupported', message: 'x', status: null } }),
  }
  Reflect.set(window, 'corral', new Proxy(api, {
    get: (target, key) => {
      if (typeof key === 'string' && key in target) return target[key]
      if (String(key).startsWith('on')) return () => () => {}
      if (key === 'syncTermGroups' || key === 'desktopNotify' || key === 'notifyLog' || key === 'phoneNotify' || key === 'reportRendered') return () => {}
      return () => Promise.resolve(null)
    },
  }))
  resetSettingsStoreForTest(null)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => { root.render(createElement(Boundary, null, createElement(App))) })
  cleanups.push(() => { act(() => root.unmount()); host.remove(); fs.rmSync(folder, { recursive: true, force: true }) })
  const q = (selector) => host.querySelector(selector)
  const settle = async () => {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
    await act(async () => { await new Promise((resolve) => requestAnimationFrame(() => resolve(null))) })
  }
  const click = async (selector) => {
    const element = q(selector)
    if (element === null) throw new Error(`없음: ${selector}`)
    await act(async () => { element.click() })
    await settle()
  }
  await settle()
  /** 설정 › 프로필(팝오버 「프로필 설정…」) — 그 뒤 내비로 설정 › 연결. */
  const openProfiles = async () => { await click('[data-user-profile-toggle]'); await click('[data-user-profile-settings]') }
  const openConnections = async () => { await openProfiles(); await click('[data-settings-nav-item="connections"]') }
  const spaceSelect = (key) => q(`[data-space-profile="${key}"]`)
  return { q, click, settle, openProfiles, openConnections, spaceSelect, writes, spaceWrites: () => writes.filter((patch) => 'userProfileSpaces' in patch).map((patch) => patch.userProfileSpaces) }
}
const tasks = () => {
  if (captured.tasks === null) throw new Error('작업 화면이 그려지지 않음')
  return captured.tasks
}

describe('CORR-59 App 배선', () => {
  it('① 지정이 든 ui-prefs 로 시작 → 작업 화면 보기가 그 지정을 따른다(활성 「개인」 — B 가림 · A·C 보임) · 읽기만으로는 쓰지 않는다', async () => {
    const app = await mount({ prefsExtra: { userProfileSpaces: SPACES } })
    expect(app.q('[data-render-error]')).toBeNull()
    expect(tasks().spaceShown(A)).toBe(true)
    expect(tasks().spaceShown(B)).toBe(false)
    expect(tasks().spaceShown(C)).toBe(true)
    expect(app.spaceWrites()).toEqual([])
  })
  it('① 대조 — 지정 칸이 없으면 모두 보인다', async () => {
    await mount()
    expect(tasks().spaceShown(B)).toBe(true)
    expect(tasks().spaceShown(C)).toBe(true)
  })
  it('② 프로필 셋에서 비활성 「회사」 삭제 → 지정이 활성 「개인」 으로 옮겨진다(미지정이 아니다) — 저장·작업 화면·설정 › 연결 선택지 값', async () => {
    const app = await mount({ profiles: PROFILES3, prefsExtra: { userProfileSpaces: SPACES } })
    await app.openProfiles()
    await app.click('[data-user-profile-delete="work"]')
    await app.click('[data-user-profile-delete-yes="work"]')
    expect(app.spaceWrites().at(-1)).toEqual({ c1: { B: 'home', C: 'home', D: 'home' } })
    expect(tasks().spaceShown(B)).toBe(true)
    await app.click('[data-settings-nav-item="connections"]')
    // 옮기지 않았으면 남은 지정이 없는 id 를 가리켜 「모든 프로필」(값 '') 로 읽힌다.
    expect(app.spaceSelect('B')?.value).toBe('home')
    // 「사이드」 로 전환해도 B 는 「개인」 지정이라 가린다(미지정이면 보인다).
    await app.click('[data-settings-back]')
    await app.click('[data-user-profile-toggle]')
    await app.click('[data-user-profile-item="side"]')
    expect(tasks().spaceShown(B)).toBe(false)
  })
  it('③ 사용자 전환 → 작업 화면에 오른 순번과 새 프로필 보기가 간다', async () => {
    const app = await mount({ prefsExtra: { userProfileSpaces: SPACES } })
    const before = tasks().userProfileSwitch
    expect(typeof before).toBe('number')
    await app.click('[data-user-profile-toggle]')
    await app.click('[data-user-profile-item="work"]')
    expect(tasks().userProfileSwitch).toBeGreaterThan(before)
    expect(tasks().spaceShown(B)).toBe(true)
    expect(tasks().spaceShown(C)).toBe(false)
  })
  it('④ 설정 › 연결 — 스페이스 행마다 지정 선택지가 있고 저장된 지정이 값으로 보인다', async () => {
    const app = await mount({ prefsExtra: { userProfileSpaces: SPACES } })
    await app.openConnections()
    expect(app.q('[data-settings-nav-item="connections"]')?.getAttribute('aria-current')).toBe('page')
    expect(['A', 'B', 'C', 'D'].map((key) => app.spaceSelect(key)?.value ?? null)).toEqual(['', 'work', 'home', 'work'])
    expect([...(app.spaceSelect('B')?.options ?? [])].map((option) => option.textContent)).toEqual(['모든 프로필', '개인', '회사'])
  })
  it('⑤ 설정 › 프로필 삭제 확인 — 옮길 스페이스 수 = 그 프로필 지정 수(「회사」 B·D 둘)', async () => {
    const app = await mount({ prefsExtra: { userProfileSpaces: SPACES } })
    await app.openProfiles()
    await app.click('[data-user-profile-delete="work"]')
    expect(app.q('[data-user-profile-delete-spaces="work"]')?.textContent).toContain('스페이스 2개')
  })
  it('⑥ 활성 「회사」 삭제 → 지정이 삭제 뒤 활성(남은 첫 프로필 「개인」)으로 옮겨진다', async () => {
    const app = await mount({ profiles: { ...PROFILES3, activeUserProfileId: 'work' }, prefsExtra: { userProfileSpaces: SPACES } })
    await app.openProfiles()
    await app.click('[data-user-profile-delete="work"]')
    await app.click('[data-user-profile-delete-yes="work"]')
    expect(app.spaceWrites().at(-1)).toEqual({ c1: { B: 'home', C: 'home', D: 'home' } })
    await app.click('[data-settings-nav-item="connections"]')
    expect(app.spaceSelect('B')?.value).toBe('home')
  })
})
