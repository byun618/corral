// @vitest-environment happy-dom
// 「안 읽음으로 표시」 한 pane 의 창 포커스 장면을 실제 `useUnread` 로 (LIFE-853 r2 P — r1 D 의 훅 배선 `selectedSince`).
// 되돌린 pane 을 고른 채 창 포커스만 잃었다 돌아오면 남고, 다른 pane 을 골랐다 돌아오면 확인된다. 상태 묶음은 요청 없이 계속 온다(coding.md 「요청 없이 상태가 오갔다」).
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inboxState, pane, repo, worktree } from '../../../shared/inbox.fixture.js'
import type { UiPrefs } from '../../../shared/types.js'
import { useUnread, type UnreadLedger } from './useUnread.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const A = '/fx/repo/.wt/a'
type State = ReturnType<typeof inboxState>
const stateOf = (): State => inboxState({ repos: [repo([worktree({ path: A, branch: 'a', panes: [pane('p1', 'claude'), pane('p2', 'claude')] })])] })

const probe: { ledger: UnreadLedger | null; setState: (state: State) => void; setViewed: (paneId: string | null) => void } = { ledger: null, setState: () => undefined, setViewed: () => undefined }
function Harness(): null {
  const [state, setState] = useState(stateOf)
  const [viewed, setViewed] = useState<string | null>('p1')
  probe.setState = setState
  probe.setViewed = setViewed
  probe.ledger = useUnread({ state, viewedPaneId: viewed, activeWorktree: A })
  return null
}

let root: Root
let focused = true
beforeEach(() => {
  focused = true
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
  const prefs: Pick<UiPrefs, 'unreadWorktrees'> = { unreadWorktrees: [] }
  Reflect.set(window, 'corral', { getUiPrefs: () => Promise.resolve(prefs), setUiPrefs: () => undefined })
  root = createRoot(document.createElement('div'))
})
afterEach(() => {
  act(() => root.unmount())
  vi.restoreAllMocks()
})

/** 시계를 조금 움직이며 효과·읽기를 흘린다 — 선택·보기 시각이 같은 ms 에 겹치지 않게. */
const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5))
  })
}
const fresh = async (): Promise<void> => {
  act(() => probe.setState(stateOf()))
  await settle()
}
const window_ = async (kind: 'blur' | 'focus'): Promise<void> => {
  focused = kind === 'focus'
  act(() => {
    window.dispatchEvent(new Event(kind))
  })
  await settle()
}
const marked = (): boolean => probe.ledger?.entries.has('p1') === true

describe('useUnread — 되돌린 pane 의 창 포커스 장면 (r2 P)', () => {
  it('고른 채 창 포커스만 잃었다 돌아오면 남는다 · 다른 pane 을 골랐다 돌아오면 확인', async () => {
    await act(async () => {
      root.render(createElement(Harness))
    })
    await settle()
    act(() => probe.ledger?.markPaneUnread({ paneId: 'p1', worktreePath: A, at: 1 }))
    await fresh()
    expect(marked()).toBe(true)
    expect(probe.ledger?.worktrees.has(A)).toBe(true)
    await window_('blur')
    await fresh()
    await window_('focus')
    await fresh()
    expect(marked()).toBe(true)
    expect(probe.ledger?.worktrees.has(A)).toBe(true)
    act(() => probe.setViewed('p2'))
    await settle()
    act(() => probe.setViewed('p1'))
    await settle()
    await fresh()
    expect(marked()).toBe(false)
  })
  it('창 밖에 있는 동안 다른 pane 을 골랐다 돌아와도(선택이 바뀜) 확인된다', async () => {
    await act(async () => {
      root.render(createElement(Harness))
    })
    await settle()
    act(() => probe.ledger?.markPaneUnread({ paneId: 'p1', worktreePath: A, at: 1 }))
    await fresh()
    await window_('blur')
    act(() => probe.setViewed('p2'))
    await settle()
    act(() => probe.setViewed('p1'))
    await settle()
    await window_('focus')
    await fresh()
    expect(marked()).toBe(false)
  })
})
