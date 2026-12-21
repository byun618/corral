// @vitest-environment happy-dom
// CORR-39 C4 신호 신선도 — App 과 같은 배선(`useScm({ active: 소스 제어 보기, watch: 패널 열림 })` → `scmSignal` → 머리)으로,
// 실제 상태 발행 경로(main 의 git push·원격 알림 구독)에 요청 없이 상태를 흘려 본다(coding.md — 「요청 없이 상태가 오갔다」 장면).
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ExplorerPush } from '../../../shared/explorer.js'
import type { ScmRemoteAction } from '../../../shared/scm-remote.js'
import type { RightPanelView } from '../../../shared/types.js'
import { useScm } from '../hooks/useScm.js'
import { NO_SIGNAL, RightPanel, scmSignal } from './RightPanel.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

let host: HTMLDivElement
let root: Root
let watchCalls: { root: string; on: boolean }[]
let refreshCalls: string[]
let gitListener: ((event: ExplorerPush) => void) | null
let remoteListener: ((event: { root: string; action: ScmRemoteAction | null }) => void) | null

function Harness({ open, view, worktree }: { open: boolean; view: RightPanelView; worktree: string | null }): React.JSX.Element {
  const scm = useScm({ root: worktree, active: open && view === 'scm', watch: open })
  return createElement(RightPanel, {
    open,
    view,
    shortcutOf: () => null,
    signalOf: (id) => (id === 'scm' ? scmSignal({ count: scm.headCount, remote: scm.remote }) : NO_SIGNAL),
    onSelectView: () => {},
    panelRef: null,
    toggleShortcut: null,
    onToggle: () => {},
    onResizeStart: () => {},
    bodies: { explorer: null, scm: null, search: null, pr: null, sessions: null, detail: null },
  })
}

beforeEach(() => {
  watchCalls = []
  refreshCalls = []
  gitListener = null
  remoteListener = null
  Reflect.set(window, 'corral', {
    explorerWatch: async (input: { root: string; on: boolean }) => {
      watchCalls.push(input)
      return { ok: true }
    },
    explorerRefreshGit: (target: string) => refreshCalls.push(target),
    scmRemoteState: async () => ({ action: null }),
    onScmRemoteEvent: (next: (event: { root: string; action: ScmRemoteAction | null }) => void) => {
      remoteListener = next
      return () => {}
    },
    onExplorerEvent: (next: (event: ExplorerPush) => void) => {
      gitListener = next
      return () => {}
    },
    getUiPrefs: async () => ({}),
    setUiPrefs: () => {},
    scmBaseMode: () => {},
    activateWindow: () => {},
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const render = (props: { open: boolean; view: RightPanelView; worktree: string | null }): void => act(() => root.render(createElement(Harness, props)))
const push = (target: string, total: number): void =>
  act(() => gitListener?.({ kind: 'git', root: target, git: { marks: [], ignored: [] }, error: null, changes: [], changesTotal: total, seq: 0 }))
const badge = (): string | null => host.querySelector('[data-right-panel-view-btn="scm"] [data-right-panel-badge]')?.textContent ?? null
const dot = (): boolean => host.querySelector('[data-right-panel-view-btn="scm"] [data-right-panel-dot]') !== null
/** 감시 참조 셈의 해제는 같은 틱 끝(microtask)에 off 를 보낸다. */
const settle = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve()
  })
}

describe('C4 신호 신선도', () => {
  it('ⓐ 패널이 검색·PR·세션·작업 상세 보기에 열려 있어도 감시가 붙고, git push 가 오면 배지가 바뀐다', async () => {
    for (const view of ['search', 'pr', 'sessions', 'detail'] as const) {
      watchCalls = []
      render({ open: true, view, worktree: `/w/${view}` })
      expect(watchCalls).toEqual([{ root: `/w/${view}`, on: true }])
      // 감시 전 push 는 없다 — 아직 신호 없음.
      expect(badge()).toBeNull()
      push(`/w/${view}`, 3)
      expect(badge()).toBe('3')
      push(`/w/${view}`, 7)
      expect(badge()).toBe('7')
      push(`/w/${view}`, 0)
      expect(badge()).toBeNull()
      render({ open: false, view, worktree: `/w/${view}` })
      await settle()
    }
  })
  it('ⓐ 원격 진행 점은 main 알림으로 서고 끝 알림에 사라진다(보기 무관)', () => {
    render({ open: true, view: 'search', worktree: '/a' })
    act(() => remoteListener?.({ root: '/a', action: 'fetch' }))
    expect(dot()).toBe(true)
    expect(host.querySelector('[data-right-panel-view-btn="scm"]')?.getAttribute('aria-label')).toBe('소스 제어 — 가져오기 진행 중')
    act(() => remoteListener?.({ root: '/a', action: null }))
    expect(dot()).toBe(false)
  })
  it('ⓑ 활성 worktree 가 바뀌면 앞 루트의 개수·점이 남지 않는다 — 새 루트 push 가 올 때까지 없음, 전에 받아 둔 낡은 개수도 쓰지 않는다', async () => {
    render({ open: true, view: 'search', worktree: '/a' })
    push('/a', 4)
    act(() => remoteListener?.({ root: '/a', action: 'push' }))
    // 감시 밖에서 /b 의 push 가 와 있었다(탐색기 등) — 낡은 값.
    push('/b', 9)
    expect(badge()).toBe('4')
    expect(dot()).toBe(true)
    render({ open: true, view: 'search', worktree: '/b' })
    await settle()
    expect(badge()).toBeNull()
    expect(dot()).toBe(false)
    expect(watchCalls).toEqual([{ root: '/a', on: true }, { root: '/b', on: true }, { root: '/a', on: false }])
    push('/b', 2)
    expect(badge()).toBe('2')
    // 돌아가면 /a 도 새 push 까지 없음.
    render({ open: true, view: 'search', worktree: '/a' })
    await settle()
    expect(badge()).toBeNull()
  })
  it('ⓒ 패널을 닫으면 이 일감이 붙인 감시가 풀린다 — on/off 짝이 맞고 base 와 같은 상태(구독 0)', async () => {
    render({ open: true, view: 'pr', worktree: '/a' })
    render({ open: true, view: 'scm', worktree: '/a' })
    render({ open: true, view: 'detail', worktree: '/a' })
    // 보기를 바꿔도 감시는 한 벌 — 끊었다 다시 맺지 않는다.
    expect(watchCalls).toEqual([{ root: '/a', on: true }])
    render({ open: false, view: 'detail', worktree: '/a' })
    await settle()
    expect(watchCalls).toEqual([{ root: '/a', on: true }, { root: '/a', on: false }])
    // 닫힌 동안 push 가 와도 다시 열면 그 뒤 push 부터.
    push('/a', 5)
    render({ open: true, view: 'detail', worktree: '/a' })
    expect(badge()).toBeNull()
    push('/a', 6)
    expect(badge()).toBe('6')
  })
  it('ⓐ 탐색기 보기가 같은 루트를 이미 감시 중이면 참조 셈으로 한 벌 — 새로 붙은 구독은 다시 읽기를 한 번 요청한다', () => {
    // 탐색기 보기 몫의 구독을 흉내 낸다(같은 참조 셈 모듈).
    return import('../explorer-watch-refs.js').then(async ({ acquireExplorerWatch }) => {
      const release = acquireExplorerWatch('/a')
      expect(watchCalls).toEqual([{ root: '/a', on: true }])
      render({ open: true, view: 'explorer', worktree: '/a' })
      expect(watchCalls).toEqual([{ root: '/a', on: true }])
      expect(refreshCalls).toEqual(['/a'])
      push('/a', 1)
      expect(badge()).toBe('1')
      render({ open: false, view: 'explorer', worktree: '/a' })
      release()
      await settle()
      expect(watchCalls).toEqual([{ root: '/a', on: true }, { root: '/a', on: false }])
    })
  })
})
