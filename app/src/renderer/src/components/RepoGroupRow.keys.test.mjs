// @vitest-environment happy-dom
/* global document, window, KeyboardEvent, setTimeout */
// CORR-58 B6④ — 그룹 이름 입력(새 그룹·이름 바꾸기)이 열린 동안 새로 들이는 키 전부가 사이드바·터미널·전역 단축키로 새지 않는다
// (표: specs raw/claude/input-keys.md). 실제 `useKeybindings`(문서 capture 리스너 + main 메뉴 키 길 `onShortcut`)와 실제 `RepoGroupNameInput` 을 같이 띄운다.
// ShortcutHandlers 는 ActionId 전부를 요구해 `as` 없이 채우기 어렵다 — 이 파일은 .mjs 로 둔다(`useKeybindings.menu-scope.test.mjs` 와 같다).
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useKeybindings } from '../hooks/useKeybindings.js'
import { RepoGroupNameInput } from './RepoGroupRow.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

let host
let root
/** 돈 전역 단축키(액션 id). */
const ran = []
/** 입력의 확정·취소. */
const events = []
/** main 메뉴 키 길(`onShortcut`) 리스너 — 시험이 직접 부른다. */
let shortcutListener = null
const handlers = new Proxy({}, { get: (_, action) => () => ran.push(String(action)) })

function Harness() {
  const [open, setOpen] = useState(true)
  useKeybindings(handlers, false, () => false)
  return open
    ? createElement(RepoGroupNameInput, {
        initial: '묶음',
        label: '그룹 이름',
        onSubmit: (name) => {
          events.push(`submit:${name}`)
          return { kind: 'rejected', reason: '거절' }
        },
        onCancel: () => {
          events.push('cancel')
          setOpen(false)
        },
      })
    : null
}

async function mount() {
  await act(async () => {
    root.render(createElement(Harness))
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
  const input = host.querySelector('[data-repo-group-name-input]')
  if (input === null) throw new Error('입력 없음')
  return input
}

/** 문서·창의 bubble 리스너(사이드바·목록·터미널 쪽 키 처리)가 그 키를 받았나. */
async function press(target, init) {
  const leaked = []
  const onDoc = (event) => leaked.push(`document:${event.key}`)
  const onWin = (event) => leaked.push(`window:${event.key}`)
  document.addEventListener('keydown', onDoc)
  window.addEventListener('keydown', onWin)
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  try {
    await act(async () => target.dispatchEvent(event))
  } finally {
    document.removeEventListener('keydown', onDoc)
    window.removeEventListener('keydown', onWin)
  }
  return { leaked, event }
}

beforeEach(() => {
  ran.length = 0
  events.length = 0
  shortcutListener = null
  Reflect.set(window, 'corral', {
    getKeybindings: async () => ({}),
    onShortcut: (listener) => {
      shortcutListener = listener
      return () => {}
    },
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const KEYS = [
  ['↑', { key: 'ArrowUp' }],
  ['↓', { key: 'ArrowDown' }],
  ['Tab', { key: 'Tab' }],
  ['글자', { key: 'k', code: 'KeyK' }],
  ['⌫', { key: 'Backspace', code: 'Backspace' }],
  ['/', { key: '/', code: 'Slash' }],
  ['PageUp', { key: 'PageUp' }],
  ['PageDown', { key: 'PageDown' }],
  ['Home', { key: 'Home' }],
  ['End', { key: 'End' }],
  ['⌘J(검색 팔레트)', { key: 'j', code: 'KeyJ', metaKey: true }],
  ['⌘K(팔레트)', { key: 'k', code: 'KeyK', metaKey: true }],
  ['⌘B(사이드바)', { key: 'b', code: 'KeyB', metaKey: true }],
  ['⌘⌥R(카드 이름 바꾸기)', { key: 'r', code: 'KeyR', metaKey: true, altKey: true }],
  ['⌘⇧⌫(카드 삭제)', { key: 'Backspace', code: 'Backspace', metaKey: true, shiftKey: true }],
  ['⌘1(탭 번호)', { key: '1', code: 'Digit1', metaKey: true }],
]

describe('B6④ 그룹 이름 입력이 열린 동안 키가 새지 않는다', () => {
  for (const [label, init] of KEYS) {
    it(`「${label}」 — 문서·창 리스너에 닿지 않고 전역 단축키가 돌지 않는다, 입력은 열린 채`, async () => {
      const input = await mount()
      act(() => input.focus())
      const { leaked } = await press(input, init)
      expect(leaked).toEqual([])
      expect(ran).toEqual([])
      expect(events).toEqual([])
      expect(host.querySelector('[data-repo-group-name-input]')).not.toBeNull()
    })
  }
  it('「Tab」 — 기본 동작(포커스 이동)을 막는다', async () => {
    const input = await mount()
    act(() => input.focus())
    const { event } = await press(input, { key: 'Tab' })
    expect(event.defaultPrevented).toBe(true)
  })
  it('「Enter」 — 확정만(거절이면 이유가 보이고 입력 유지), 밖으로 새지 않는다', async () => {
    const input = await mount()
    act(() => input.focus())
    const { leaked } = await press(input, { key: 'Enter' })
    expect(leaked).toEqual([])
    expect(ran).toEqual([])
    expect(events).toEqual(['submit:묶음'])
    expect(host.querySelector('[data-repo-group-name-error]')?.textContent).toBe('거절')
    expect(host.querySelector('[data-repo-group-name-input]')).not.toBeNull()
  })
  it('「Esc」 — 취소만, 밖으로 새지 않는다(열린 메뉴·모달 닫기로 가지 않음)', async () => {
    const input = await mount()
    act(() => input.focus())
    const { leaked } = await press(input, { key: 'Escape' })
    expect(leaked).toEqual([])
    expect(ran).toEqual([])
    expect(events).toEqual(['cancel'])
  })
  it('IME 조합 중 Enter 는 확정하지 않는다', async () => {
    const input = await mount()
    act(() => input.focus())
    await press(input, { key: 'Enter', isComposing: true })
    expect(events).toEqual([])
  })
  it('main 메뉴 키 길(⌘W 등 `onShortcut`) — 입력에 포커스가 있으면 돌지 않는다', async () => {
    const input = await mount()
    act(() => input.focus())
    expect(shortcutListener).not.toBeNull()
    act(() => shortcutListener({ id: 'palette.search', variant: 0 }))
    expect(ran).toEqual([])
  })
  it('양성 대조 — 입력 밖(문서)의 ⌘J 와 main 키 길은 전역 단축키로 간다', async () => {
    const input = await mount()
    act(() => input.blur())
    await press(document.body, { key: 'j', code: 'KeyJ', metaKey: true })
    act(() => shortcutListener({ id: 'palette.search', variant: 0 }))
    expect(ran).toEqual(['palette.search', 'palette.search'])
  })
})
