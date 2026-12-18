// @vitest-environment happy-dom
// CORR-39 C2(구조)·C3·C5·C6ⓐ·C8 — 머리 더보기·신호·순서 메뉴·끌기·키보드 메뉴. 치수·실제 레이아웃·실제 좌표 입력은 실제 Chromium 하네스(최종 관문)가 본다.
// happy-dom 은 레이아웃이 없다 — 줄·단추·머리의 getBoundingClientRect 만 스텁해 「줄 안쪽 폭」 과 단추 자리를 준다(단추 36 · 줄 왼쪽 여백 8).
// 줄 안쪽 폭 = 패널 폭 − 45(줄 여백 8 · 닫기 32 · 머리 오른쪽 여백 4 · 패널 border-left 1 — 01-criteria B1). 안쪽 216 = 패널 261, 패널 220 = 안쪽 175.
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { RightPanelView } from '../../../shared/types.js'
import { DEFAULT_RIGHT_PANEL_ORDER } from '../../../shared/right-panel-order.js'
import { badgeText, NO_SIGNAL, RightPanel, scmSignal, type ViewSignal } from './RightPanel.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const PAD = 8
const BTN = 36
// 머리는 창(happy-dom 1024×768) 안 — 창 밖 놓기 판정이 창 크기를 본다.
const HEAD = { left: 600, top: 0, height: 36 }

let host: HTMLDivElement
let root: Root
let selected: RightPanelView[]
let reorders: RightPanelView[][]
/** 줄 안쪽 폭(패딩 뺀 값) — 마운트 때 잰다. */
let stripInner: number
let restore: (() => void)[] = []

function define(target: object, key: string, value: PropertyDescriptor): void {
  const before = Object.getOwnPropertyDescriptor(target, key)
  Object.defineProperty(target, key, { configurable: true, ...value })
  restore.push(() => {
    if (before === undefined) Reflect.deleteProperty(target, key)
    else Object.defineProperty(target, key, before)
  })
}

function rect({ left, top, width, height }: { left: number; top: number; width: number; height: number }): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }
}

beforeEach(() => {
  restore = []
  selected = []
  reorders = []
  stripInner = 216
  Reflect.set(window, 'corral', { activateWindow: () => {} })
  const real = HTMLElement.prototype.getBoundingClientRect
  define(HTMLElement.prototype, 'getBoundingClientRect', {
    value(this: HTMLElement): DOMRect {
      // happy-dom 은 CSS 를 싣지 않아 줄 padding 이 0 으로 읽힌다 — 줄 상자 폭 = 안쪽 폭.
      if (this.hasAttribute('data-right-panel-activity')) return rect({ left: HEAD.left, top: HEAD.top, width: stripInner, height: HEAD.height })
      if (this.hasAttribute('data-right-panel-head')) return rect({ left: HEAD.left, top: HEAD.top, width: stripInner + PAD + 36, height: HEAD.height })
      if (this.hasAttribute('data-right-panel-view-btn') || this.hasAttribute('data-right-panel-more')) {
        const index = [...(this.parentElement?.children ?? [])].indexOf(this)
        return rect({ left: HEAD.left + PAD + index * BTN, top: HEAD.top, width: BTN, height: BTN })
      }
      return real.call(this)
    },
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  for (const undo of restore.reverse()) undo()
})

const BODIES = { explorer: null, scm: null, search: null, pr: null, sessions: null, detail: null }

let external: { setOpen: (open: boolean) => void; setView: (view: RightPanelView) => void } | null = null

function Harness({ initialView, initialOrder, signals }: { initialView: RightPanelView; initialOrder: RightPanelView[]; signals: Partial<Record<RightPanelView, ViewSignal>> }): React.JSX.Element {
  const [view, setView] = useState(initialView)
  const [order, setOrder] = useState(initialOrder)
  const [open, setOpen] = useState(true)
  // 바깥 상태 변화(토글 단축키·보기 단축키 — 요청 없이 상태가 오감)를 시험이 일으킨다.
  external = { setOpen, setView }
  return createElement(RightPanel, {
    open,
    view,
    order,
    shortcutOf: (id) => (id === 'explorer' ? '⌘⇧E' : null),
    signalOf: (id) => signals[id] ?? NO_SIGNAL,
    onSelectView: (id) => {
      selected.push(id)
      setView(id)
    },
    onReorder: (next) => {
      reorders.push(next)
      setOrder(next)
    },
    panelRef: null,
    toggleShortcut: null,
    onToggle: () => {},
    onResizeStart: () => {},
    bodies: BODIES,
  })
}

function mount({ view = 'explorer', order = [...DEFAULT_RIGHT_PANEL_ORDER], width = 216, signals = {} }: { view?: RightPanelView; order?: RightPanelView[]; width?: number; signals?: Partial<Record<RightPanelView, ViewSignal>> } = {}): void {
  stripInner = width
  act(() => root.render(createElement(Harness, { key: Math.random(), initialView: view, initialOrder: order, signals })))
}

const q = (selector: string): HTMLElement | null => document.querySelector<HTMLElement>(selector)
const strip = (): string[] => [...host.querySelectorAll<HTMLElement>('[data-right-panel-view-btn]')].map((button) => button.dataset.rightPanelViewBtn ?? '')
const more = (): HTMLElement | null => q('[data-right-panel-more]')
const menuItems = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-context-menu] [role="menuitem"]')].map((item) => item.textContent ?? '')
const menuItem = (action: string): HTMLElement | null => q(`[data-context-menu] [data-menu-action="${action}"]`)
const key = (target: EventTarget, init: KeyboardEventInit): void => act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })))
const flush = async (): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}
const btn = (view: RightPanelView): HTMLElement => {
  const element = q(`[data-right-panel-view-btn="${view}"]`)
  if (element === null) throw new Error(`단추 없음 ${view}`)
  return element
}
const rightClick = (target: HTMLElement): void =>
  act(() => void target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 1010, clientY: 20 })))

describe('C1·C2 더보기 — 실제 줄 폭으로', () => {
  it('넉넉하면(안쪽 216 = 패널 261px) 더보기 없음, 줄 = 기본 순서, 닫기는 머리 끝', () => {
    mount({ width: 216 })
    expect(strip()).toEqual([...DEFAULT_RIGHT_PANEL_ORDER])
    expect(more()).toBeNull()
    expect(q('[data-right-panel-head]')?.lastElementChild?.getAttribute('data-right-panel-toggle')).toBe('head')
  })
  it('1px 모자라면(안쪽 215 = 패널 260px) 더보기 단추가 줄 끝에 서고, 줄 ∪ 메뉴 = 보기 전부(겹침 0)', () => {
    mount({ width: 215 })
    expect(strip()).toEqual(['explorer', 'scm', 'search', 'pr', 'sessions'])
    expect(more()?.parentElement?.lastElementChild).toBe(more())
    expect(more()?.getAttribute('aria-label')).toBe('더보기')
    act(() => more()?.click())
    expect(menuItems()).toEqual(['작업 상세'])
  })
  it('안쪽 176(패널 221px) — 줄 4 + 더보기, 메뉴에서 고르면 그 보기가 활성이 되고 줄에 선다(사용자 순서대로)', () => {
    mount({ width: 176 })
    expect(strip()).toEqual(['explorer', 'scm', 'search', 'pr'])
    act(() => more()?.click())
    expect(menuItems()).toEqual(['세션', '작업 상세'])
    act(() => menuItem('detail')?.click())
    expect(selected).toEqual(['detail'])
    expect(strip()).toEqual(['explorer', 'scm', 'search', 'detail'])
    expect(btn('detail').getAttribute('aria-pressed')).toBe('true')
    expect(q('[data-context-menu]')).toBeNull()
  })
  it('패널 220px(안쪽 175) — 줄 3 + 더보기, 줄 ∪ 메뉴 = 보기 전부', () => {
    mount({ width: 175 })
    expect(strip()).toEqual(['explorer', 'scm', 'search'])
    act(() => more()?.click())
    expect(menuItems()).toEqual(['PR', '세션', '작업 상세'])
  })
  it('더보기 단추를 다시 누르면 닫힌다(토글)', () => {
    mount({ width: 176 })
    act(() => more()?.click())
    expect(q('[data-right-panel-menu="more"]')).not.toBeNull()
    act(() => more()?.click())
    expect(q('[data-right-panel-menu="more"]')).toBeNull()
  })
})

describe('C3 신호', () => {
  it('ⓐ 변경 수 N>0 이면 비활성 소스 제어 단추에 N 배지, 0·모름이면 없음, 활성이면 숨김 · ⓔ aria-label 에 개수, 툴팁 글은 그대로', () => {
    mount({ signals: { scm: { count: 5, dot: null } } })
    expect(btn('scm').querySelector('[data-right-panel-badge]')?.textContent).toBe('5')
    expect(btn('scm').getAttribute('aria-label')).toBe('소스 제어 — 변경 5개')
    act(() => void btn('scm').dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
    expect(q('[data-tooltip]')?.textContent).toBe('소스 제어')
    for (const count of [0, null]) {
      mount({ signals: { scm: { count, dot: null } } })
      expect(btn('scm').querySelector('[data-right-panel-badge]')).toBeNull()
      expect(btn('scm').getAttribute('aria-label')).toBe('소스 제어')
    }
    mount({ view: 'scm', signals: { scm: { count: 5, dot: null } } })
    expect(btn('scm').querySelector('[data-right-panel-badge]')).toBeNull()
  })
  it('ⓑ 원격 동작 진행 중이면 점(활성이어도) — 끝나면 사라짐', () => {
    for (const view of ['explorer', 'scm'] as const) {
      mount({ view, signals: { scm: scmSignal({ count: null, remote: 'push' }) } })
      expect(btn('scm').querySelector('[data-right-panel-dot]')).not.toBeNull()
      expect(btn('scm').getAttribute('aria-label')).toBe('소스 제어 — 밀어넣기 진행 중')
    }
    mount({ signals: { scm: scmSignal({ count: 3, remote: null }) } })
    expect(btn('scm').querySelector('[data-right-panel-dot]')).toBeNull()
  })
  it('ⓒ 신호가 있는 보기가 넘치면 더보기에 점, 신호 없는 보기만 넘치면 점 없음 · ⓓ 메뉴 항목에도 배지·점 · ⓔ 더보기 aria-label', () => {
    const order: RightPanelView[] = ['explorer', 'search', 'pr', 'sessions', 'detail', 'scm']
    mount({ width: 176, order, signals: { scm: { count: 12, dot: '가져오기 진행 중' } } })
    expect(strip()).not.toContain('scm')
    expect(more()?.querySelector('[data-right-panel-dot]')).not.toBeNull()
    expect(more()?.getAttribute('aria-label')).toBe('더보기 — 소스 제어 — 변경 12개, 가져오기 진행 중')
    act(() => more()?.click())
    expect(menuItem('scm')?.querySelector('[data-menu-badge]')?.textContent).toBe('12')
    expect(menuItem('scm')?.querySelector('[data-menu-dot]')).not.toBeNull()
    // r2 M — 메뉴 항목 접근 이름 = 단추 aria-label 과 같은 문구(점은 글자가 없어 여기서만 읽힌다).
    expect(menuItem('scm')?.getAttribute('aria-label')).toBe('소스 제어 — 변경 12개, 가져오기 진행 중')
    expect(menuItem('detail')?.getAttribute('aria-label')).toBe('작업 상세')
    expect(menuItem('detail')?.querySelector('[data-menu-badge]')).toBeNull()
    mount({ width: 176, signals: { scm: { count: 12, dot: '가져오기 진행 중' } } })
    expect(strip()).toContain('scm')
    expect(more()?.querySelector('[data-right-panel-dot]')).toBeNull()
    expect(more()?.getAttribute('aria-label')).toBe('더보기')
  })
  it('ⓕ 큰 수는 99+ 로 줄인다', () => {
    expect([1, 99, 100, 1000, 100000].map(badgeText)).toEqual(['1', '99', '99+', '99+', '99+'])
    mount({ signals: { scm: { count: 1001, dot: null } } })
    expect(btn('scm').querySelector('[data-right-panel-badge]')?.textContent).toBe('99+')
    expect(btn('scm').getAttribute('aria-label')).toBe('소스 제어 — 변경 1001개')
  })
})

describe('C5 순서 — 메뉴', () => {
  it('ⓐⓑ 우클릭 → 왼쪽·오른쪽 이동·순서 초기화, 첫 단추 왼쪽·끝 단추 오른쪽 비활성 · ⓓ 기본 순서면 초기화 비활성', () => {
    mount()
    rightClick(btn('explorer'))
    expect(menuItems()).toEqual(['왼쪽으로 이동', '오른쪽으로 이동', '순서 초기화'])
    expect(menuItem('left')?.getAttribute('aria-disabled')).toBe('true')
    expect(menuItem('right')?.getAttribute('aria-disabled')).toBeNull()
    expect(menuItem('reset')?.getAttribute('aria-disabled')).toBe('true')
    key(window, { key: 'Escape' })
    rightClick(btn('detail'))
    expect(menuItem('left')?.getAttribute('aria-disabled')).toBeNull()
    expect(menuItem('right')?.getAttribute('aria-disabled')).toBe('true')
  })
  it('ⓒ 이동은 줄 이웃과 자리 바꿈 — 넘친 보기는 뒤에 순서대로 · ⓓ 초기화하면 기본 순서', () => {
    // 줄 4(explorer·scm·search·detail — 활성 detail 고정) + 넘침 pr·sessions.
    mount({ width: 176, view: 'detail' })
    expect(strip()).toEqual(['explorer', 'scm', 'search', 'detail'])
    rightClick(btn('detail'))
    expect(menuItem('right')?.getAttribute('aria-disabled')).toBe('true')
    act(() => menuItem('left')?.click())
    expect(reorders.at(-1)).toEqual(['explorer', 'scm', 'detail', 'search', 'pr', 'sessions'])
    expect(strip()).toEqual(['explorer', 'scm', 'detail', 'search'])
    rightClick(btn('explorer'))
    expect(menuItem('reset')?.getAttribute('aria-disabled')).toBeNull()
    act(() => menuItem('reset')?.click())
    expect(reorders.at(-1)).toEqual([...DEFAULT_RIGHT_PANEL_ORDER])
  })
  it('ⓔ 순서를 바꿔도 활성 보기·몸통 마운트·단축키 툴팁이 그대로', () => {
    mount({ view: 'search' })
    rightClick(btn('explorer'))
    act(() => menuItem('right')?.click())
    expect(strip()).toEqual(['scm', 'explorer', 'search', 'pr', 'sessions', 'detail'])
    expect(btn('search').getAttribute('aria-pressed')).toBe('true')
    expect(btn('explorer').getAttribute('aria-label')).toBe('탐색기 (⌘⇧E)')
    expect([...host.querySelectorAll('[data-right-panel-body]')].map((body) => body.getAttribute('data-right-panel-body'))).toEqual([...DEFAULT_RIGHT_PANEL_ORDER])
    expect(q('[data-right-panel-body="search"]')?.hidden).toBe(false)
    expect(selected).toEqual([])
  })
})

describe('C6ⓐ 순서 — 끌기(pointer 이벤트)', () => {
  const pointer = (target: EventTarget, type: string, init: { x: number; y?: number }): void =>
    act(() => void target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX: init.x, clientY: init.y ?? 18 })))
  /** 단추 index 의 가운데 x. */
  const centerX = (index: number): number => HEAD.left + PAD + index * BTN + BTN / 2
  const clickAfter = (target: HTMLElement): void => act(() => void target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })))

  it('문턱 아래 움직임은 클릭 — 보기 선택, 순서 그대로', () => {
    mount()
    const target = btn('scm')
    pointer(target, 'pointerdown', { x: centerX(1) })
    pointer(window, 'pointermove', { x: centerX(1) + 3 })
    pointer(window, 'pointerup', { x: centerX(1) + 3 })
    clickAfter(target)
    expect(selected).toEqual(['scm'])
    expect(reorders).toEqual([])
  })
  it('문턱을 넘긴 끌기는 선택 없이 재정렬 — 놓은 자리로(미리보기도 같은 자리)', () => {
    mount()
    const target = btn('explorer')
    pointer(target, 'pointerdown', { x: centerX(0) })
    pointer(window, 'pointermove', { x: centerX(2) + 5 })
    expect(strip()).toEqual(['scm', 'search', 'explorer', 'pr', 'sessions', 'detail'])
    expect(btn('explorer').classList.contains('is-dragging')).toBe(true)
    pointer(window, 'pointerup', { x: centerX(2) + 5 })
    clickAfter(target)
    expect(reorders).toEqual([['scm', 'search', 'explorer', 'pr', 'sessions', 'detail']])
    expect(selected).toEqual([])
    expect(btn('explorer').classList.contains('is-dragging')).toBe(false)
  })
  it('B3 ⓓ 머리 아래(창 안)에 놓아도 마지막 칸으로 확정 — 재정렬', () => {
    mount()
    const target = btn('explorer')
    pointer(target, 'pointerdown', { x: centerX(0) })
    pointer(window, 'pointermove', { x: centerX(3) + 5, y: 300 })
    pointer(window, 'pointerup', { x: centerX(3) + 5, y: 300 })
    clickAfter(target)
    expect(reorders).toEqual([['scm', 'search', 'pr', 'explorer', 'sessions', 'detail']])
    expect(selected).toEqual([])
  })
  it('B3 ⓒ 활성이 넘침 자리인 순서에서 제자리 끌기(문턱 넘김 → 원래 칸에 놓기) → 저장 0', () => {
    // 줄 explorer·scm·search·detail(활성 고정) + 넘침 pr·sessions — 줄 + 넘침은 저장 순서와 다르다.
    mount({ width: 176, view: 'detail' })
    const target = btn('scm')
    pointer(target, 'pointerdown', { x: centerX(1) })
    pointer(window, 'pointermove', { x: centerX(2) + 5 })
    expect(strip()).toEqual(['explorer', 'search', 'scm', 'detail'])
    pointer(window, 'pointermove', { x: centerX(1) })
    pointer(window, 'pointerup', { x: centerX(1) })
    clickAfter(target)
    expect(reorders).toEqual([])
    expect(selected).toEqual([])
    expect(strip()).toEqual(['explorer', 'scm', 'search', 'detail'])
  })
  it('B3 ⓔ 끌기 중 Esc·창 blur 로 접거나 창 밖에서 놓으면 순서 그대로(선택도 없음)', () => {
    for (const end of ['escape', 'blur', 'outside-x', 'outside-y'] as const) {
      mount()
      const target = btn('explorer')
      pointer(target, 'pointerdown', { x: centerX(0) })
      pointer(window, 'pointermove', { x: centerX(3) })
      if (end === 'escape') key(window, { key: 'Escape' })
      if (end === 'blur') act(() => void window.dispatchEvent(new Event('blur')))
      expect(strip()[0]).toBe(end === 'escape' || end === 'blur' ? 'explorer' : 'scm')
      const at = end === 'outside-x' ? { x: window.innerWidth + 20 } : end === 'outside-y' ? { x: centerX(3), y: -10 } : { x: centerX(3) }
      pointer(window, 'pointerup', at)
      clickAfter(target)
      expect(reorders).toEqual([])
      expect(selected).toEqual([])
      expect(strip()).toEqual([...DEFAULT_RIGHT_PANEL_ORDER])
    }
  })
  it('r2 L 끌기 중 줄 배치가 바뀌면(활성 보기가 넘침에서 줄로) 끌기를 접는다 — 미리보기 해제, 놓아도 순서 그대로', () => {
    mount({ width: 176 })
    const target = btn('explorer')
    pointer(target, 'pointerdown', { x: centerX(0) })
    pointer(window, 'pointermove', { x: centerX(2) + 5 })
    expect(strip()).toEqual(['scm', 'search', 'explorer', 'pr'])
    // 단축키로 넘친 보기(세션)가 활성이 된다 — 줄 explorer·scm·search·sessions.
    act(() => external?.setView('sessions'))
    expect(strip()).toEqual(['explorer', 'scm', 'search', 'sessions'])
    expect(btn('explorer').classList.contains('is-dragging')).toBe(false)
    pointer(window, 'pointermove', { x: centerX(3) + 5 })
    expect(strip()).toEqual(['explorer', 'scm', 'search', 'sessions'])
    pointer(window, 'pointerup', { x: centerX(3) + 5 })
    clickAfter(target)
    expect(reorders).toEqual([])
    expect(selected).toEqual([])
  })
  it('r4 N 문턱을 넘긴 끌기 동안 머리 툴팁 0 — 떠 있던 것은 닫히고 다른 단추에 들어가도 안 뜬다, 끝나면 평소대로', () => {
    mount()
    const tips = (): number => document.querySelectorAll('[data-tooltip]').length
    const target = btn('explorer')
    act(() => void target.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
    expect(tips()).toBe(1)
    pointer(target, 'pointerdown', { x: centerX(0) })
    pointer(window, 'pointermove', { x: centerX(2) + 5 })
    expect(tips()).toBe(0)
    for (const id of ['scm', 'search', 'explorer'] as const) {
      act(() => void btn(id).dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
      expect(tips()).toBe(0)
    }
    pointer(window, 'pointerup', { x: centerX(2) + 5 })
    act(() => void btn('pr').dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
    expect(tips()).toBe(1)
  })
  it('오른쪽 단추(button 2)는 끌기를 시작하지 않는다 · 끌기 뒤에도 키보드 click(detail 0)은 막지 않는다', () => {
    mount()
    act(() => void btn('scm').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, button: 2, clientX: centerX(1), clientY: 18 })))
    pointer(window, 'pointermove', { x: centerX(4) })
    expect(strip()).toEqual([...DEFAULT_RIGHT_PANEL_ORDER])
    pointer(btn('scm'), 'pointerdown', { x: centerX(1) })
    pointer(window, 'pointermove', { x: centerX(4) })
    pointer(window, 'pointerup', { x: centerX(4), y: -10 })
    act(() => btn('scm').click())
    expect(selected).toEqual(['scm'])
  })
})

describe('C8 키보드 메뉴', () => {
  it('ⓐ 포커스 + ⇧F10 / ContextMenu 키 → 같은 메뉴가 단추 왼쪽 아래에 · ⓑ Esc 로 닫으면 포커스가 그 단추로', async () => {
    for (const init of [{ key: 'F10', shiftKey: true }, { key: 'ContextMenu' }]) {
      mount()
      const target = btn('search')
      act(() => target.focus())
      key(target, init)
      const menu = q('[data-right-panel-menu="view"]')
      expect(menu?.getAttribute('data-right-panel-menu-view')).toBe('search')
      expect(menuItems()).toEqual(['왼쪽으로 이동', '오른쪽으로 이동', '순서 초기화'])
      const anchor = target.getBoundingClientRect()
      expect(menu?.style.left).toBe(`${Math.min(anchor.left, window.innerWidth - 4)}px`)
      expect(menu?.style.top).toBe(`${anchor.bottom}px`)
      // 닫힘 사이 포커스가 body 로 떨어진 경우에도 돌아온다.
      act(() => target.blur())
      key(window, { key: 'Escape' })
      expect(q('[data-context-menu]')).toBeNull()
      await flush()
      expect(document.activeElement).toBe(btn('search'))
    }
  })
  it('ⓐⓒ 키로 「오른쪽으로 이동」 을 고르면 순서가 바뀌고 포커스는 옮겨진 그 보기 단추로', async () => {
    mount()
    const target = btn('scm')
    act(() => target.focus())
    key(target, { key: 'F10', shiftKey: true })
    key(window, { key: 'ArrowDown' })
    key(window, { key: 'ArrowDown' })
    expect(q('[data-menu-active]')?.getAttribute('data-menu-action')).toBe('right')
    act(() => target.blur())
    key(window, { key: 'Enter' })
    expect(reorders).toEqual([['explorer', 'search', 'scm', 'pr', 'sessions', 'detail']])
    await flush()
    expect(document.activeElement).toBe(btn('scm'))
    expect(strip().indexOf('scm')).toBe(2)
  })
  it('B3 ⓐ 메뉴 A 가 열린 채 단추 B 우클릭으로 갈아타고 Esc → 포커스 B(앞 메뉴의 닫힘이 B 의 목적지를 지우지 않는다)', async () => {
    mount()
    act(() => btn('search').focus())
    key(btn('search'), { key: 'F10', shiftKey: true })
    expect(q('[data-right-panel-menu-view]')?.getAttribute('data-right-panel-menu-view')).toBe('search')
    // 같은 입력의 mousedown(메뉴 A 바깥 닫기) → contextmenu(메뉴 B 열기).
    act(() => void btn('pr').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 2 })))
    rightClick(btn('pr'))
    expect(q('[data-right-panel-menu-view]')?.getAttribute('data-right-panel-menu-view')).toBe('pr')
    // 앞 메뉴의 닫힘 타이머가 돈 뒤, 포커스가 body 로 떨어진 상태에서 B 를 닫는다.
    await flush()
    act(() => {
      btn('search').blur()
      btn('pr').blur()
    })
    key(window, { key: 'Escape' })
    await flush()
    expect(document.activeElement).toBe(btn('pr'))
  })
  it('r2 K 메뉴(우클릭·더보기)를 연 채 패널이 닫히면 메뉴가 닫힌다', () => {
    for (const kind of ['view', 'more'] as const) {
      mount({ width: 176 })
      if (kind === 'view') rightClick(btn('scm'))
      else act(() => more()?.click())
      expect(q(`[data-right-panel-menu="${kind}"]`)).not.toBeNull()
      act(() => external?.setOpen(false))
      expect(q('[data-context-menu]')).toBeNull()
      expect(q('[data-right-panel]')?.getAttribute('data-right-panel')).toBe('closed')
    }
  })
  it('r4 B5 패널을 다시 여는 커밋에서 줄 폭을 다시 잰다 — 닫힌 동안 폭이 바뀌어도 열린 첫 렌더부터 그 폭의 배치', () => {
    mount({ width: 176 })
    expect(strip()).toEqual(['explorer', 'scm', 'search', 'pr'])
    // 닫히면 줄 폭 0 — 마지막 잰 배치를 둔다(더보기 유지).
    stripInner = 0
    act(() => external?.setOpen(false))
    expect(more()).not.toBeNull()
    expect(strip()).toEqual(['explorer', 'scm', 'search', 'pr'])
    // 닫힌 동안 패널 폭이 바뀌었다(안쪽 215) — 여는 커밋에서 다시 재 5칸.
    stripInner = 215
    act(() => external?.setOpen(true))
    expect(strip()).toEqual(['explorer', 'scm', 'search', 'pr', 'sessions'])
    expect(more()).not.toBeNull()
  })
  it('B3 ⓑ 포커스가 다른 곳(입력란)으로 옮겨 갔으면 닫힌 뒤 뺏지 않는다', async () => {
    mount()
    const input = document.createElement('input')
    document.body.append(input)
    act(() => btn('pr').focus())
    key(btn('pr'), { key: 'ContextMenu' })
    act(() => input.focus())
    key(window, { key: 'Escape' })
    await flush()
    expect(document.activeElement).toBe(input)
    input.remove()
  })
  it('ⓓ 더보기: 열고(Enter = click) ↑↓·Enter 로 보기 선택 → 포커스는 고른 보기 단추로 · Esc 면 더보기 단추로', async () => {
    mount({ width: 176 })
    act(() => more()?.focus())
    act(() => more()?.click())
    expect(more()?.getAttribute('aria-expanded')).toBe('true')
    key(window, { key: 'Escape' })
    await flush()
    expect(document.activeElement).toBe(more())
    act(() => more()?.click())
    key(window, { key: 'ArrowDown' })
    key(window, { key: 'ArrowDown' })
    key(window, { key: 'Enter' })
    expect(selected).toEqual(['detail'])
    await flush()
    expect(document.activeElement).toBe(btn('detail'))
  })
  it('ⓔ 다른 키(그냥 F10·문자·⇧ 문자)는 메뉴를 열지 않는다', () => {
    mount()
    const target = btn('explorer')
    act(() => target.focus())
    for (const init of [{ key: 'F10' }, { key: 'a' }, { key: 'A', shiftKey: true }, { key: 'F9', shiftKey: true }]) {
      key(target, init)
      expect(q('[data-context-menu]')).toBeNull()
    }
  })
})
