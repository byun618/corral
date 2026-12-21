// @vitest-environment happy-dom
// CORR-42 C1 — 탐색기 트리 키: 글자 → 필터를 그 글자로 열기(ⓐ·ⓕ 한글 자모), `/` → 열고 전체 선택(ⓑ), 열지 않는 경우(ⓒ), 이어 치기(ⓓ), PageUp/PageDown(ⓔ),
// base 키 그대로(ⓖ). 키는 **포커스된 요소**에 보낸다(브라우저처럼) — 막히지 않은 keydown 이 입력칸에 오면 그 글자를 입력칸에 넣는 브라우저 기본 동작을 흉내 낸다.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ExplorerEntry } from '../../../shared/explorer.js'
import type { ExplorerApi, ExplorerRootState } from '../hooks/useExplorer.js'
import { Explorer, type ExplorerFileOps } from './Explorer.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

let host: HTMLDivElement
let root: Root
let worktree: string | null
let selected: string | null
let opened: { rel: string; preview: boolean }[]
let fileListCalls: number
/**
 * 목록 응답은 시험이 `answerLists` 로 act 안에서 준다(수정 r1 R1-07) — 가짜가 바로 풀리면 응답이 시험 끝 뒤 act 밖에서 상태를 바꿔 act 경고가 난다.
 * 응답을 받지 않은 시험의 필터는 「읽는 중」 그대로다(글자·포커스 판정은 목록과 무관).
 */
let pendingLists: (() => void)[]
const answerLists = async (): Promise<void> => {
  await act(async () => {
    for (const answer of pendingLists.splice(0)) answer()
    await pause(20)
  })
}
const entry = (name: string, kind: 'dir' | 'file'): ExplorerEntry => ({ name, kind, link: 'none' })
/** 루트 = 폴더 src + 파일 f00.ts … f19.ts (행 21개). */
const FILES = Array.from({ length: 20 }, (_, index) => `f${String(index).padStart(2, '0')}.ts`)

function state(): ExplorerRootState {
  return {
    listings: new Map([
      ['', [entry('src', 'dir'), ...FILES.map((name) => entry(name, 'file'))]],
      ['src', [entry('main.ts', 'file')]],
    ]),
    real: new Map(),
    ids: new Map(),
    invalid: new Set(),
    errors: new Map(),
    expanded: new Set(),
    selected,
    scrollTop: 0,
    git: null,
  }
}

function api(): ExplorerApi {
  const noop = (): void => {}
  return {
    root: worktree,
    state: worktree === null ? null : state(),
    filter: { showDotfiles: true, showIgnored: false },
    version: 0,
    toggle: noop,
    expand: noop,
    collapse: noop,
    select: (rel) => {
      selected = rel
      render()
    },
    reveal: () => false,
    setScrollTop: noop,
    collapseAll: noop,
    refresh: noop,
    setFilter: noop,
    reloadDirs: noop,
    remap: noop,
  }
}

const ops: ExplorerFileOps = { create: async () => null, rename: async () => null, move: async () => {}, trash: async () => {}, duplicate: async () => {} }

function render(filterToken = 0): void {
  act(() =>
    root.render(
      createElement(Explorer, {
        explorer: api(),
        title: 'wt',
        focusToken: 0,
        filterToken,
        revealRequest: null,
        onOpenFile: (input) => opened.push(input),
        ops,
        notify: () => {},
      }),
    ),
  )
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const tree = (): HTMLElement => {
  const element = document.querySelector<HTMLElement>('[data-explorer-tree]')
  if (element === null) throw new Error('tree 없음')
  return element
}
const filterInput = (): HTMLInputElement | null => document.querySelector<HTMLInputElement>('[data-explorer-filter-input]')
const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set

/** 포커스된 요소에 keydown — 막히지 않았고 입력칸이면 글자를 커서 자리에 넣는다(브라우저 기본 동작). 막혔는지 돌려준다. */
function press(init: KeyboardEventInit & { key: string }): boolean {
  const target = document.activeElement ?? document.body
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  act(() => void target.dispatchEvent(event))
  if (!event.defaultPrevented && target instanceof HTMLInputElement && init.key.length === 1 && init.metaKey !== true && init.ctrlKey !== true) {
    const start = target.selectionStart ?? target.value.length
    const end = target.selectionEnd ?? target.value.length
    act(() => {
      valueSetter?.call(target, target.value.slice(0, start) + init.key + target.value.slice(end))
      target.setSelectionRange(start + 1, start + 1)
      target.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  return event.defaultPrevented
}
const focusTree = (): void => act(() => tree().focus())
const selection = (input: HTMLInputElement): [number | null, number | null] => [input.selectionStart, input.selectionEnd]
const isEditing = (): boolean => document.querySelector('[data-inline-rename], .explorer-row.is-editing') !== null

beforeEach(() => {
  worktree = '/wt'
  selected = null
  opened = []
  fileListCalls = 0
  pendingLists = []
  Reflect.set(window, 'corral', {
    onExplorerEvent: () => () => {},
    explorerFocus: () => {},
    activateWindow: () => {},
    explorerAction: async () => ({ ok: true, value: '' }),
    fileListCancel: () => {},
    fileList: (input: { root: string; includeIgnored: boolean }) =>
      new Promise((resolve) => {
        fileListCalls += 1
        pendingLists.push(() =>
          resolve({ ok: true, root: input.root, includeIgnored: input.includeIgnored, paths: ['xa.ts', 'xb.ts', 'xc.ts', 'xd.ts', 'xe.ts', 'readme.md'].join('\0'), count: 6, truncated: false, ms: 1 }),
        )
      }),
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  render()
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('C1ⓐ 글자 → 필터를 그 글자로', () => {
  it('트리 포커스 + s → 필터 열림·포커스 입력칸·글 「s」·커서 끝, 트리 동작 없음', () => {
    selected = 'f00.ts'
    render()
    focusTree()
    expect(filterInput()).toBeNull()
    expect(press({ key: 's' })).toBe(true)
    const input = filterInput()
    expect(input).not.toBeNull()
    expect(document.activeElement).toBe(input)
    expect(input?.value).toBe('s')
    expect(input === null ? null : selection(input)).toEqual([1, 1])
    expect(selected).toBe('f00.ts')
    expect(opened).toEqual([])
    expect(isEditing()).toBe(false)
  })
  it('⇧ 글자(대문자)도 연다', () => {
    focusTree()
    press({ key: 'S', shiftKey: true })
    expect(filterInput()?.value).toBe('S')
    expect(document.activeElement).toBe(filterInput())
  })
  it('필터가 글을 들고 있으면 그 글자로 바꾼다(결정 1) — 덧붙이지 않는다', () => {
    focusTree()
    press({ key: 'a' })
    press({ key: 'b' })
    expect(filterInput()?.value).toBe('ab')
    // 입력칸 ↓ → 트리로(base), 다시 글자
    press({ key: 'ArrowDown' })
    expect(document.activeElement).toBe(tree())
    press({ key: 'x' })
    expect(filterInput()?.value).toBe('x')
    expect(document.activeElement).toBe(filterInput())
    const input = filterInput()
    expect(input === null ? null : selection(input)).toEqual([1, 1])
  })
})

describe('C1ⓑ / → 열고 전체 선택', () => {
  it('닫힌 필터 — 열고 포커스, 글 없음', () => {
    focusTree()
    expect(press({ key: '/' })).toBe(true)
    expect(document.activeElement).toBe(filterInput())
    expect(filterInput()?.value).toBe('')
  })
  it('글이 있으면 그대로 두고 전체 선택 — / 는 들어가지 않는다', () => {
    focusTree()
    press({ key: 's' })
    press({ key: 'r' })
    press({ key: 'c' })
    press({ key: 'Enter' })
    expect(document.activeElement).toBe(tree())
    press({ key: '/' })
    const input = filterInput()
    expect(document.activeElement).toBe(input)
    expect(input?.value).toBe('src')
    expect(input === null ? null : selection(input)).toEqual([0, 3])
  })
})

describe('C1ⓒ 열지 않는 경우 — base 와 같다', () => {
  const cases: [string, KeyboardEventInit & { key: string }][] = [
    ['⌘s', { key: 's', metaKey: true }],
    ['⌃s', { key: 's', ctrlKey: true }],
    ['⌥s', { key: 's', altKey: true }],
    ['isComposing', { key: 'ㄱ', isComposing: true }],
    ['keyCode 229', { key: 'ㄱ', keyCode: 229 }],
    ['Process', { key: 'Process' }],
    ['Tab', { key: 'Tab' }],
    ['F2', { key: 'F2' }],
    ['Escape', { key: 'Escape' }],
  ]
  for (const [name, init] of cases) {
    it(name, () => {
      selected = 'f01.ts'
      render()
      focusTree()
      press(init)
      expect(filterInput()).toBeNull()
      expect(document.activeElement).toBe(tree())
      expect(selected).toBe('f01.ts')
      expect(opened).toEqual([])
      expect(isEditing()).toBe(false)
    })
  }
  it('이미 막힌(defaultPrevented) 키', () => {
    focusTree()
    const event = new KeyboardEvent('keydown', { key: 's', bubbles: true, cancelable: true })
    event.preventDefault()
    act(() => void tree().dispatchEvent(event))
    expect(filterInput()).toBeNull()
    expect(document.activeElement).toBe(tree())
  })
  it('여러 글자 키 — Enter = 이름 바꾸기, ↓ = 다음 행, Home·End 그대로', () => {
    selected = 'f01.ts'
    render()
    focusTree()
    press({ key: 'ArrowDown' })
    expect(selected).toBe('f02.ts')
    press({ key: 'Home' })
    expect(selected).toBe('src')
    press({ key: 'End' })
    expect(selected).toBe('f19.ts')
    press({ key: 'Home' })
    expect(filterInput()).toBeNull()
    press({ key: 'Enter' })
    expect(isEditing()).toBe(true)
    expect(filterInput()).toBeNull()
  })
  it('공백 — 파일 미리보기 열기(base), 필터 안 열림', () => {
    selected = 'f03.ts'
    render()
    focusTree()
    press({ key: ' ' })
    expect(opened).toEqual([{ rel: 'f03.ts', preview: true }])
    expect(filterInput()).toBeNull()
  })
  it('인라인 입력 행 안 글자 — 그 입력칸에 들어가고 필터는 안 열린다', () => {
    selected = 'f04.ts'
    render()
    focusTree()
    press({ key: 'Enter' })
    const rename = document.activeElement
    expect(rename instanceof HTMLInputElement).toBe(true)
    press({ key: 'z' })
    expect(filterInput()).toBeNull()
    expect(rename instanceof HTMLInputElement ? rename.value.includes('z') : false).toBe(true)
  })
  it('열린 worktree 없음 — 아무것도 안 한다', () => {
    worktree = null
    render()
    focusTree()
    press({ key: 's' })
    expect(filterInput()).toBeNull()
  })
})

describe('C1ⓒ B1 — 탐색기 메뉴가 열려 있으면 열지 않는다(수정 r1)', () => {
  const menu = (): Element | null => document.querySelector('[data-context-menu]')
  const expectUntouched = (focused: Element | null): void => {
    expect(filterInput()).toBeNull()
    expect(menu()).not.toBeNull()
    expect(document.activeElement).toBe(focused)
  }
  it('행 메뉴(⇧F10) — 글자·/ 로 필터가 안 열리고 메뉴·포커스 그대로, Esc 로 메뉴 닫힘', () => {
    selected = 'f02.ts'
    render()
    focusTree()
    press({ key: 'F10', shiftKey: true })
    expect(menu()).not.toBeNull()
    const focused = document.activeElement
    expect(press({ key: 's' })).toBe(false)
    expectUntouched(focused)
    press({ key: '/' })
    expectUntouched(focused)
    expect(selected).toBe('f02.ts')
    expect(isEditing()).toBe(false)
    press({ key: 'Escape' })
    expect(menu()).toBeNull()
    expect(filterInput()).toBeNull()
  })
  it('빈 영역 메뉴(우클릭) — 글자로 필터가 안 열린다', () => {
    focusTree()
    act(() => void tree().parentElement?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 500 })))
    expect(menu()).not.toBeNull()
    focusTree()
    press({ key: 's' })
    expectUntouched(tree())
  })
  it('보기 메뉴(… 단추) — 글자로 필터가 안 열린다', () => {
    act(() => document.querySelector<HTMLElement>('[data-explorer-view-menu]')?.click())
    expect(menu()).not.toBeNull()
    focusTree()
    press({ key: 's' })
    expectUntouched(tree())
  })
})

describe('B4 — 탐색기 메뉴가 열려 있으면 PageUp/PageDown 도 선택을 옮기지 않는다(수정 r2)', () => {
  const menu = (): Element | null => document.querySelector('[data-context-menu]')
  const viewport = (px: number): void => {
    const scroll = tree().parentElement
    if (scroll === null) throw new Error('scroll 없음')
    Object.defineProperty(scroll, 'clientHeight', { configurable: true, value: px })
  }
  it('행 메뉴(⇧F10) — PageDown·PageUp 선택 그대로·메뉴 유지, Esc 로 닫은 뒤엔 PageDown 이 다시 옮긴다', () => {
    viewport(110)
    selected = 'f02.ts'
    render()
    focusTree()
    press({ key: 'F10', shiftKey: true })
    expect(menu()).not.toBeNull()
    press({ key: 'PageDown' })
    expect(selected).toBe('f02.ts')
    expect(menu()).not.toBeNull()
    press({ key: 'PageUp' })
    expect(selected).toBe('f02.ts')
    expect(menu()).not.toBeNull()
    press({ key: 'Escape' })
    expect(menu()).toBeNull()
    focusTree()
    press({ key: 'PageDown' })
    expect(selected).toBe('f07.ts')
  })
  it('빈 영역 메뉴·보기 메뉴 — PageDown 선택 그대로', () => {
    viewport(110)
    selected = 'f02.ts'
    render()
    focusTree()
    act(() => void tree().parentElement?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 500 })))
    expect(menu()).not.toBeNull()
    focusTree()
    press({ key: 'PageDown' })
    expect(selected).toBe('f02.ts')
    press({ key: 'Escape' })
    act(() => document.querySelector<HTMLElement>('[data-explorer-view-menu]')?.click())
    expect(menu()).not.toBeNull()
    focusTree()
    press({ key: 'PageDown' })
    expect(selected).toBe('f02.ts')
  })
})

describe('C1ⓓ 이어 치기', () => {
  it('트리에서 a·b·c 를 프레임 없이 연달아 — 필터 글 abc', () => {
    focusTree()
    press({ key: 'a' })
    press({ key: 'b' })
    press({ key: 'c' })
    expect(filterInput()?.value).toBe('abc')
    expect(document.activeElement).toBe(filterInput())
  })
})

describe('C1ⓔ PageUp/PageDown', () => {
  /** 트리 스크롤 높이 = 5행(110px) — 한 번에 5행. */
  const viewport = (px: number): void => {
    const scroll = tree().parentElement
    if (scroll === null) throw new Error('scroll 없음')
    Object.defineProperty(scroll, 'clientHeight', { configurable: true, value: px })
    // 레이아웃이 없어 scrollTop 이 0 에 묶인다 — 쓴 값을 기록하는 칸으로(시험 틀은 렌더마다 새 상태라 저장 위치 복원(0)도 같이 쓰인다).
    let value = 0
    scrollWrites = []
    Object.defineProperty(scroll, 'scrollTop', {
      configurable: true,
      get: () => value,
      set: (next: number) => {
        value = next
        scrollWrites.push(next)
      },
    })
  }
  it('보이는 행 수만큼 이동·끝에서 멈춤', () => {
    viewport(110)
    selected = 'src'
    render()
    focusTree()
    press({ key: 'PageDown' })
    expect(selected).toBe('f04.ts')
    press({ key: 'PageDown' })
    expect(selected).toBe('f09.ts')
    press({ key: 'PageUp' })
    expect(selected).toBe('f04.ts')
    press({ key: 'PageUp' })
    expect(selected).toBe('src')
    press({ key: 'PageUp' })
    expect(selected).toBe('src')
    press({ key: 'End' })
    press({ key: 'PageDown' })
    expect(selected).toBe('f19.ts')
  })
  it('높이가 한 행보다 작으면 1행(최소 1)', () => {
    viewport(10)
    selected = 'src'
    render()
    focusTree()
    press({ key: 'PageDown' })
    expect(selected).toBe('f00.ts')
  })
  it('선택 없음 — PageDown = 첫 행, PageUp = 끝 행', () => {
    viewport(110)
    focusTree()
    press({ key: 'PageDown' })
    expect(selected).toBe('src')
    selected = null
    render()
    focusTree()
    press({ key: 'PageUp' })
    expect(selected).toBe('f19.ts')
  })
  let scrollWrites: number[] = []
  it('이동한 행이 보이게 스크롤', () => {
    viewport(110)
    selected = 'src'
    render()
    focusTree()
    scrollWrites = []
    press({ key: 'PageDown' })
    press({ key: 'PageDown' })
    // 행 순서 src(0)·f00(1)… — f04.ts = index 5 → 바닥 5×22+22 = 132 → scrollTop 132 − 110 = 22. f09.ts = index 10 → 바닥 242 → 132
    // (시험 틀은 렌더마다 저장 위치 0 으로 되돌리므로 그 0 쓰기가 사이에 낀다).
    expect(selected).toBe('f09.ts')
    expect(scrollWrites.filter((value) => value !== 0)).toEqual([22, 132])
  })
  it('필터 중(걸러진 행)에도 같다', async () => {
    viewport(44)
    focusTree()
    press({ key: 'x' })
    await answerLists()
    expect(fileListCalls).toBeGreaterThan(0)
    const rels = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-explorer-row]')].map((element) => element.dataset.explorerRow ?? '')
    expect(rels()).toEqual(['xa.ts', 'xb.ts', 'xc.ts', 'xd.ts', 'xe.ts'])
    press({ key: 'Enter' })
    expect(document.activeElement).toBe(tree())
    expect(selected).toBe('xa.ts')
    press({ key: 'PageDown' })
    expect(selected).toBe('xc.ts')
    press({ key: 'PageDown' })
    expect(selected).toBe('xe.ts')
    press({ key: 'PageDown' })
    expect(selected).toBe('xe.ts')
    press({ key: 'PageUp' })
    expect(selected).toBe('xc.ts')
  })
})

describe('C1ⓕ 한글 자모 첫 키(결정 6)', () => {
  it('key 「ㄱ」·keyCode 82·조합 아님 → 그 자모로 연다', () => {
    focusTree()
    expect(press({ key: 'ㄱ', keyCode: 82, code: 'KeyR' })).toBe(true)
    expect(filterInput()?.value).toBe('ㄱ')
    expect(document.activeElement).toBe(filterInput())
  })
})

describe('C1ⓖ base 키 그대로', () => {
  it('⌥⌘F 토큰 — 열고 다음 프레임 포커스·전체 선택', async () => {
    focusTree()
    press({ key: 'a' })
    press({ key: 'ArrowDown' })
    render(1)
    await act(async () => {
      await pause(30)
    })
    const input = filterInput()
    expect(document.activeElement).toBe(input)
    expect(input === null ? null : selection(input)).toEqual([0, 1])
  })
  it('필터 입력칸 Esc — 글 있으면 지우기, 없으면 닫고 트리로', () => {
    focusTree()
    press({ key: 'q' })
    press({ key: 'Escape' })
    expect(filterInput()?.value).toBe('')
    press({ key: 'Escape' })
    expect(filterInput()).toBeNull()
    expect(document.activeElement).toBe(tree())
  })
})
