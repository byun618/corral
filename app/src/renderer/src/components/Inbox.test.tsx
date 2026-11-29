// @vitest-environment happy-dom
// 받은 함 버튼·패널 (LIFE-853) — C6ⓑ 라벨(수 포함) · ⓒ 빈 화면 · ⓓ Escape 로 닫고 벨로 포커스 · 줄 누름·모두 읽음·되돌리기가 훅 함수를 부른다.
// 실제 창 회차(접힌 머리·캡처)는 최종 관문 몫.
import { act, createElement, Fragment, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InboxRow } from '../../../shared/inbox.js'
import type { Inbox } from '../hooks/useInbox.js'
import type { InboxViewRow } from '../inbox-model.js'
import { InboxButton } from './Inbox.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const NOW = Date.now()
const done: InboxRow = { kind: 'done', key: 'd', paneId: 'd', repoRoot: '/fx', worktreePath: '/fx/a', worktreeName: 'a', agent: 'claude', title: '끝난 일', at: NOW - 120_000, result: 'failed', closed: false }
const waiting: InboxRow = { kind: 'waiting', key: 'q', paneId: 'q', repoRoot: '/fx', worktreePath: '/fx/b', worktreeName: 'b', agent: 'codex', title: '묻는 일', at: NOW - 30_000, wait: 'permission' }

let root: Root | null = null
let host: HTMLElement | null = null
beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  document.body.innerHTML = ''
})

const calls = { pick: vi.fn(), markAllRead: vi.fn(), markUnread: vi.fn() }

function Harness({ rows, initialOpen = false }: { rows: InboxViewRow[]; initialOpen?: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(initialOpen)
  const inbox: Inbox = { open, rows, count: rows.filter((item) => !item.read).length, setOpen, ...calls }
  return createElement(InboxButton, { inbox })
}

/** App.tsx 머리 삼항 모양 — 접힘이면 div, 펼침이면 Fragment 라 ⌘B 때 버튼이 새로 마운트된다(fix2-remount-probe). */
function ShapeHarness({ rows, collapsed }: { rows: InboxViewRow[]; collapsed: boolean }): React.JSX.Element {
  const inbox: Inbox = { open: true, rows, count: rows.length, setOpen: () => undefined, ...calls }
  const button = createElement(InboxButton, { inbox })
  // 뒤에 형제(main-area)가 있어야 한다 — 형제 없는 맨 위 Fragment 는 React 가 풀어 같은 div 로 재사용한다.
  return createElement('div', null, collapsed ? createElement('div', { className: 'is-collapsed' }, button) : createElement(Fragment, null, createElement('div', null, button)), createElement('div', { className: 'main-area' }))
}

function CountHarness({ count }: { count: number }): React.JSX.Element {
  const inbox: Inbox = { open: false, rows: [], count, setOpen: () => undefined, ...calls }
  return createElement(InboxButton, { inbox })
}

function mount(rows: InboxViewRow[]): HTMLButtonElement {
  act(() => root?.render(createElement(Harness, { rows })))
  const button = document.querySelector<HTMLButtonElement>('[data-inbox-button]')
  if (button === null) throw new Error('버튼 없음')
  return button
}

describe('받은 함 버튼·패널', () => {
  it('C6ⓑ 라벨에 수 · 0 이면 수 배지 없음', () => {
    const button = mount([{ row: waiting, current: false, read: false }, { row: done, current: false, read: false }])
    expect(button.getAttribute('aria-label')).toBe('받은 함 2건')
    expect(document.querySelector('[data-inbox-badge]')?.textContent).toBe('2')
    act(() => root?.render(createElement(Harness, { rows: [] })))
    expect(button.getAttribute('aria-label')).toBe('받은 함')
    expect(document.querySelector('[data-inbox-badge]')).toBeNull()
  })
  it('C6ⓒ 빈 화면 문구 · 모두 읽음 비활성', () => {
    const button = mount([])
    act(() => button.click())
    expect(document.querySelector('[data-inbox-empty]')?.textContent).toBe('확인할 것이 없습니다')
    expect(document.querySelector<HTMLButtonElement>('[data-inbox-mark-all]')?.disabled).toBe(true)
  })
  it('줄 = 할 일 배지·사유·결과·시각 · 누르면 pick · 모두 읽음', () => {
    const button = mount([{ row: waiting, current: false, read: false }, { row: done, current: false, read: false }])
    act(() => button.click())
    const rows = [...document.querySelectorAll('[data-inbox-row]')]
    expect(rows.map((row) => row.getAttribute('data-inbox-kind'))).toEqual(['waiting', 'done'])
    expect(rows[0]?.querySelector('[data-inbox-todo]')?.textContent).toBe('할 일')
    expect(rows[0]?.textContent).toContain('권한 승인')
    expect(rows[1]?.textContent).toContain('실패')
    expect(rows[1]?.textContent).toContain('2분 전')
    act(() => rows[1]?.querySelector<HTMLButtonElement>('.inbox-row-main')?.click())
    expect(calls.pick).toHaveBeenCalledWith(done)
    act(() => document.querySelector<HTMLButtonElement>('[data-inbox-mark-all]')?.click())
    expect(calls.markAllRead).toHaveBeenCalledTimes(1)
  })
  it('방금 연 줄(읽음 표시)에만 「안 읽음으로 표시」', () => {
    const button = mount([{ row: done, current: true, read: true }])
    act(() => button.click())
    const unread = document.querySelectorAll<HTMLButtonElement>('[data-inbox-mark-unread]')
    expect(unread.length).toBe(1)
    expect(unread[0]?.textContent).toBe('안 읽음으로 표시')
    act(() => unread[0]?.click())
    expect(calls.markUnread).toHaveBeenCalledWith(done)
  })
  it('(r1 N) 읽음 표시 줄만 남은 목록 — 모두 읽음 비활성', () => {
    const button = mount([{ row: done, current: true, read: true }])
    act(() => button.click())
    expect(document.querySelector<HTMLButtonElement>('[data-inbox-mark-all]')?.disabled).toBe(true)
  })
  it('(r1 O) 포커스가 있던 줄이 요청 없이 빠지면 이웃 줄로 — 다 빠지면 패널로', () => {
    const other: InboxRow = { ...done, key: 'e', paneId: 'e', title: '다른 일' }
    const button = mount([{ row: waiting, current: false, read: false }, { row: done, current: false, read: false }, { row: other, current: false, read: false }])
    act(() => button.click())
    const second = document.querySelector<HTMLButtonElement>('[data-inbox-row="d"] .inbox-row-main')
    act(() => second?.focus())
    expect(document.activeElement).toBe(second)
    act(() => root?.render(createElement(Harness, { rows: [{ row: waiting, current: false, read: false }, { row: other, current: false, read: false }], initialOpen: true })))
    expect(document.activeElement).toBe(document.querySelector('[data-inbox-row="e"] .inbox-row-main'))
    act(() => root?.render(createElement(Harness, { rows: [], initialOpen: true })))
    expect(document.activeElement).toBe(document.querySelector('[data-inbox-panel]'))
  })
  it('(r2 Q) 포커스가 패널 밖(터미널 입력 칸)이면 Escape 를 가로채지 않는다 — 패널 그대로, 기본 동작 그대로', () => {
    const button = mount([{ row: done, current: false, read: false }])
    act(() => button.click())
    const term = document.createElement('textarea')
    term.className = 'xterm-helper-textarea'
    document.body.append(term)
    act(() => term.focus())
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    act(() => {
      term.dispatchEvent(event)
    })
    expect(event.defaultPrevented).toBe(false)
    expect(document.querySelector('[data-inbox-panel]')).not.toBeNull()
    expect(document.activeElement).toBe(term)
  })
  it('(r2 Q) 수가 99 를 넘으면 배지 「99+」, 라벨은 실제 수', () => {
    act(() => root?.render(createElement(CountHarness, { count: 100 })))
    expect(document.querySelector('[data-inbox-badge]')?.textContent).toBe('99+')
    expect(document.querySelector('[data-inbox-button]')?.getAttribute('aria-label')).toBe('받은 함 100건')
    act(() => root?.render(createElement(CountHarness, { count: 99 })))
    expect(document.querySelector('[data-inbox-badge]')?.textContent).toBe('99')
  })
  it('(r2 R) 패널이 열린 채 새로 마운트돼도 포커스를 가져가지 않는다 — 처음 열 때만', () => {
    const term = document.createElement('textarea')
    document.body.append(term)
    act(() => term.focus())
    act(() => root?.render(createElement(Harness, { rows: [], initialOpen: true })))
    expect(document.querySelector('[data-inbox-panel]')).not.toBeNull()
    expect(document.activeElement).toBe(term)
    // 닫았다 다시 열면(false → true) 그때는 패널로.
    const button = document.querySelector<HTMLButtonElement>('[data-inbox-button]')
    act(() => button?.click())
    act(() => button?.click())
    expect(document.activeElement).toBe(document.querySelector('[data-inbox-panel]'))
  })
  it('(r3 Y) 패널 안 포커스 중 새로 마운트되면(⌘B 머리 바뀜) 새 패널로 포커스 — 터미널 포커스면 그대로(r2 R)', () => {
    const rows: InboxViewRow[] = [{ row: done, current: false, read: false }]
    act(() => root?.render(createElement(ShapeHarness, { rows, collapsed: false })))
    const first = document.querySelector<HTMLButtonElement>('.inbox-row-main')
    act(() => first?.focus())
    expect(document.activeElement).toBe(first)
    act(() => root?.render(createElement(ShapeHarness, { rows, collapsed: true })))
    const panel = document.querySelector('[data-inbox-panel]')
    expect(panel).not.toBeNull()
    expect(document.activeElement).toBe(panel)
    // 터미널 포커스 중이면 다시 바꿔 마운트돼도 터미널 그대로.
    const term = document.createElement('textarea')
    document.body.append(term)
    act(() => term.focus())
    act(() => root?.render(createElement(ShapeHarness, { rows, collapsed: false })))
    expect(document.querySelector('[data-inbox-panel]')).not.toBeNull()
    expect(document.activeElement).toBe(term)
  })
  it('(r3 X) 머리가 inert 로 덮이면(팔레트·빠른 열기) 패널이 닫힌다', async () => {
    const button = mount([{ row: done, current: false, read: false }])
    act(() => button.click())
    expect(document.querySelector('[data-inbox-panel]')).not.toBeNull()
    await act(async () => {
      host?.setAttribute('inert', '')
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(document.querySelector('[data-inbox-panel]')).toBeNull()
  })
  it('(r3 X) 열린 동안 창 크기가 바뀌면 자리를 다시 잡는다', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => DOMRect.fromRect({ x: 600, y: 10, width: 24, height: 24 }))
    const width = window.innerWidth
    try {
      Reflect.set(window, 'innerWidth', 1024)
      const button = mount([{ row: done, current: false, read: false }])
      act(() => button.click())
      const panel = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-inbox-panel]')
      expect(panel()?.style.left).toBe('600px')
      act(() => {
        Reflect.set(window, 'innerWidth', 700)
        window.dispatchEvent(new Event('resize'))
      })
      expect(panel()?.style.left).toBe('312px')
    } finally {
      Reflect.set(window, 'innerWidth', width)
      vi.restoreAllMocks()
    }
  })
  it('(r3 AA) 30초 시계는 패널이 열린 동안만 돈다', () => {
    vi.useFakeTimers()
    try {
      const button = mount([{ row: done, current: false, read: false }])
      expect(vi.getTimerCount()).toBe(0)
      act(() => button.click())
      expect(vi.getTimerCount()).toBe(1)
      act(() => button.click())
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
  it('C6ⓓ Escape 로 닫고 포커스는 벨로 · 바깥 누름으로도 닫힌다', () => {
    const button = mount([{ row: done, current: false, read: false }])
    act(() => button.click())
    const panel = document.querySelector<HTMLElement>('[data-inbox-panel]')
    expect(document.activeElement).toBe(panel)
    act(() => panel?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(document.querySelector('[data-inbox-panel]')).toBeNull()
    expect(document.activeElement).toBe(button)
    act(() => button.click())
    act(() => document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })))
    expect(document.querySelector('[data-inbox-panel]')).toBeNull()
  })
})
