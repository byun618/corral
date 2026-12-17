// @vitest-environment happy-dom
// CORR-39 C7ⓑⓒ — 머리 순서 렌더러 왕복: 순서 바꿈 → `setUiPrefs` patch 에 새 순서 → 그 prefs 로 다시 띄우면 같은 순서 · 초기화 → 저장값 빈 목록.
import { act, createElement, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { RightPanelView, UiPrefs } from '../../../shared/types.js'
import { RightPanel } from '../components/RightPanel.js'
import { useRightPanel } from './useRightPanel.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

let host: HTMLDivElement
let root: Root
/** main 이 준 prefs — 손상 칸을 넣어 보려고 형을 묶지 않는다. */
let stored: Record<string, unknown>
let patches: Partial<UiPrefs>[]

function Probe(): React.JSX.Element {
  const ref = useRef<HTMLDivElement | null>(null)
  const panel = useRightPanel({ panelRef: ref, sidebarWidth: 0 })
  return createElement(RightPanel, {
    open: panel.open,
    view: panel.view,
    order: panel.order,
    onReorder: panel.setOrder,
    shortcutOf: () => null,
    onSelectView: panel.select,
    panelRef: ref,
    toggleShortcut: null,
    onToggle: panel.toggle,
    onResizeStart: panel.onHandleMouseDown,
    bodies: { explorer: null, scm: null, search: null, pr: null, sessions: null, detail: null },
  })
}

beforeEach(() => {
  stored = { rightPanelOpen: true, rightPanelView: 'pr', rightPanelWidth: 330, rightPanelDetailWidth: null }
  patches = []
  Reflect.set(window, 'corral', {
    getUiPrefs: async () => ({ ...stored }),
    setUiPrefs: (patch: Partial<UiPrefs>) => {
      patches.push(patch)
      stored = { ...stored, ...patch }
    },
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

const boot = async (): Promise<void> => {
  act(() => root.unmount())
  root = createRoot(host)
  await act(async () => {
    root.render(createElement(Probe))
    await Promise.resolve()
  })
}
const strip = (): string[] => [...host.querySelectorAll<HTMLElement>('[data-right-panel-view-btn]')].map((button) => button.dataset.rightPanelViewBtn ?? '')
const menuAction = (view: RightPanelView, action: string): void => {
  act(() => void host.querySelector(`[data-right-panel-view-btn="${view}"]`)?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })))
  act(() => document.querySelector<HTMLElement>(`[data-context-menu] [data-menu-action="${action}"]`)?.click())
}

describe('C7 순서 영속 — 렌더러 왕복', () => {
  it('ⓑ 순서 바꿈 → patch 에 새 순서 → 다시 띄우면 같은 순서, 다른 칸(열림·보기)은 그대로', async () => {
    await boot()
    expect(strip()).toEqual(['explorer', 'scm', 'search', 'pr', 'sessions', 'detail'])
    menuAction('detail', 'left')
    expect(patches).toEqual([{ rightPanelOrder: ['explorer', 'scm', 'search', 'pr', 'detail', 'sessions'] }])
    await boot()
    expect(strip()).toEqual(['explorer', 'scm', 'search', 'pr', 'detail', 'sessions'])
    expect(host.querySelector('[data-right-panel]')?.getAttribute('data-right-panel')).toBe('open')
    expect(host.querySelector('[data-right-panel-view-btn="pr"]')?.getAttribute('aria-pressed')).toBe('true')
  })
  it('ⓒ 초기화 → 저장값은 빈 목록(기본)', async () => {
    stored = { ...stored, rightPanelOrder: ['scm', 'explorer', 'search', 'pr', 'sessions', 'detail'] }
    await boot()
    expect(strip()).toEqual(['scm', 'explorer', 'search', 'pr', 'sessions', 'detail'])
    menuAction('scm', 'reset')
    expect(patches).toEqual([{ rightPanelOrder: [] }])
    await boot()
    expect(strip()).toEqual(['explorer', 'scm', 'search', 'pr', 'sessions', 'detail'])
  })
  it('이동해 기본 순서로 돌아와도 빈 목록으로 저장', async () => {
    stored = { ...stored, rightPanelOrder: ['scm', 'explorer', 'search', 'pr', 'sessions', 'detail'] }
    await boot()
    menuAction('scm', 'right')
    expect(patches).toEqual([{ rightPanelOrder: [] }])
  })
  it('옛 렌더러 prefs(칸 없음)·손상 칸 → 기본 순서로 그린다', async () => {
    await boot()
    expect(strip()).toEqual(['explorer', 'scm', 'search', 'pr', 'sessions', 'detail'])
    stored = { ...stored, rightPanelOrder: ['detail', 'nope', 'detail', 3, 'scm'] }
    await boot()
    expect(strip()).toEqual(['explorer', 'detail', 'scm', 'search', 'pr', 'sessions'])
  })
})
