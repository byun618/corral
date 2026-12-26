// @vitest-environment happy-dom
/* global window, document, requestAnimationFrame, setTimeout */
// CORR-59 App 배선(r1 R1-claude-3) — 실제 App 마운트(xterm 만 가짜 — App.user-profile.test.mjs 와 같은 걸음).
// ① 지정이 든 ui-prefs 로 시작하면 작업 화면이 그 지정을 따른다(`profileSpaces.hydrate`·`spaceShown` prop) ② 프로필 삭제가 지정을 옮겨 저장한다(`removeUserProfile` → `moveFrom`)
// ③ 사용자 전환이 작업 화면에 순번·보기로 간다(`userProfileSwitch`·`spaceShown` prop — 상세 닫기 자체는 TasksPage.corr59 시험).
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
/** 「회사」 지정 B · 「개인」 지정 C · 미지정 A(지정 칸에 없음). */
const SPACES = { c1: { B: 'work', C: 'home' } }
const A = { connectionId: 'c1', spaceKey: 'A' }
const B = { connectionId: 'c1', spaceKey: 'B' }
const C = { connectionId: 'c1', spaceKey: 'C' }

async function mount({ prefsExtra = {} } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'c59-app-'))
  const store = new KeybindingStore(folder)
  store.load()
  const prefs = { ...new UiPrefsStore(folder).get(), sidebarCollapsed: false, ...PROFILES, ...prefsExtra }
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
  return { q, click, settle, writes, spaceWrites: () => writes.filter((patch) => 'userProfileSpaces' in patch).map((patch) => patch.userProfileSpaces) }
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
  it('② 「회사」 삭제 → setUiPrefs 에 옮겨진 지정(B → 「개인」)이 실리고 작업 화면 보기가 따른다', async () => {
    const app = await mount({ prefsExtra: { userProfileSpaces: SPACES } })
    await app.click('[data-user-profile-toggle]')
    await app.click('[data-user-profile-settings]')
    await app.click('[data-user-profile-delete="work"]')
    await app.click('[data-user-profile-delete-yes="work"]')
    expect(app.spaceWrites().at(-1)).toEqual({ c1: { B: 'home', C: 'home' } })
    expect(tasks().spaceShown(B)).toBe(true)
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
})
