// @vitest-environment happy-dom
/* global document, window -- happy-dom 환경 */
// CORR-57 R4-claude-1·R4-grok-3 — 열기·만들기 요청 때 기록한 목적지(대상 레포·활성 프로필 바뀜 순번)가 `rescope` 때 더는 현재가 아니면
// 늦은 응답이 활성을 가져가지 않는다. 훅만 돌리고 목적지 재료(`destinationRef`)는 손으로 채운다(App 이 렌더마다 채우는 자리).
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLifecycleActions } from './useLifecycleActions.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const ws = (workspaceId, focused = false) => ({ workspaceId, focused, tabs: [] })
const row = (path, workspace, isLinked = true) => ({ path, isLinked, workspace, openWorkspaceId: workspace?.workspaceId ?? null })
const STATE = { home: '/h', repos: [{ root: '/r', worktrees: [row('/r', ws('w1', true), false), row('/r-a', null)] }] }

let host
let root
let hook = null
let opens
let creates
function Harness({ state }) {
  hook = useLifecycleActions(state)
  return null
}
const deferred = (list) => () => new Promise((resolve) => list.push(resolve))
/** 활성 프로필 바뀜 순번과 보이는 레포 — 시험이 바꾼다. */
const world = (profile) => ({ stamp: () => profile.stamp, visible: (repoRoot) => profile.visible.has(repoRoot) })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  opens = []
  creates = []
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  Reflect.set(window, 'corral', { openWorktree: deferred(opens), createWorktree: deferred(creates) })
  act(() => root.render(createElement(Harness, { state: STATE })))
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

describe('CORR-57 목적지 기록 — 만들기·열기 응답', () => {
  it('만들기 중 사용자가 활성 프로필을 바꾸면(rescope) 늦은 성공 응답이 활성을 가져가지 않고 adopted=false', async () => {
    const profile = { stamp: 0, visible: new Set(['/r']) }
    hook.destinationRef.current = world(profile)
    expect(hook.activeWorkspaceId).toBe('w1')
    let pending
    act(() => { pending = hook.createWorktree({ repoRoot: '/r', branch: 'x', path: '/r-x' }) })
    profile.stamp = 1
    act(() => hook.rescope())
    let result
    await act(async () => { creates[0]({ ok: true, workspaceId: 'w9', error: null, rejection: null }); result = await pending })
    expect(hook.activeWorkspaceId).not.toBe('w9')
    expect(result.adopted).toBe(false)
  })
  it('대조 — 만들기 중 프로필이 그대로면 응답을 채택하고 adopted=true', async () => {
    const profile = { stamp: 0, visible: new Set(['/r']) }
    hook.destinationRef.current = world(profile)
    let pending
    act(() => { pending = hook.createWorktree({ repoRoot: '/r', branch: 'x', path: '/r-x' }) })
    act(() => hook.rescope())
    let result
    await act(async () => { creates[0]({ ok: true, workspaceId: 'w9', error: null, rejection: null }); result = await pending })
    expect(hook.activeWorkspaceId).toBe('w9')
    expect(result.adopted).toBe(true)
  })
  it('열기도 같다 — 열기 중 프로필이 바뀌면 늦은 응답 버림', async () => {
    const profile = { stamp: 0, visible: new Set(['/r']) }
    hook.destinationRef.current = world(profile)
    act(() => hook.actions.openWorktree('/r', STATE.repos[0].worktrees[1]))
    profile.stamp = 1
    act(() => hook.rescope())
    await act(async () => { opens[0]({ ok: true, workspaceId: 'w9', error: null, rejection: null, deduped: false, parentOpened: false }) })
    expect(hook.activeWorkspaceId).not.toBe('w9')
  })
})
