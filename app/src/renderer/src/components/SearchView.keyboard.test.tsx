// @vitest-environment happy-dom
// CORR-42 C2·C3 — 검색 보기 키보드: 입력칸 Esc(지우기 → 닫기 `onDismiss`)·IME 조합 중 Esc 무시·✕ 지우기 단추(C2),
// 결과 키보드 이동(입력칸 ↓ = 첫 행, 행 ↑↓·접힌 파일 건너뜀·끝에서 멈춤, 첫 행 ↑·Esc = 입력칸, Enter = 그 행 클릭, 보이게 스크롤)과 비동기 포커스 상태 표(C3ⓗ).
// 세션은 실제 `SearchSession` + 가짜 요청(응답을 시험이 손으로 준다). 키는 포커스된 요소에 보낸다.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SearchView, type SearchOpenInput } from './SearchView.js'
import { SearchSession } from '../content-search-session.js'
import type { ContentSearchLine, ContentSearchResult } from '../../../shared/content-search.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

let host: HTMLDivElement
let root: Root
let requests: { query: string; root: string; resolve: (result: ContentSearchResult) => void; cancelled: boolean }[] = []
let opened: SearchOpenInput[] = []
let dismissed = 0
let scrolled: string[] = []
let current: SearchSession

const line = (n: number): ContentSearchLine => ({ line: n, column: 2, preview: `x foo ${n}`, ranges: [{ start: 2, end: 5 }], matches: 1, matchesExact: true, clippedStart: false, clippedEnd: false })
const result = (input: { root: string; files: { rel: string; lines: number[] }[] }): ContentSearchResult => ({
  ok: true,
  root: input.root,
  files: input.files.map((file) => ({ rel: file.rel, lines: file.lines.map(line) })),
  lineCount: 5,
  matchCount: 5,
  matchCountExact: true,
  truncated: false,
  ms: 1,
})
const TWO_FILES = result({ root: '/w', files: [{ rel: 'a.ts', lines: [1, 2, 3] }, { rel: 'b.ts', lines: [5, 6] }] })

const session = (): SearchSession =>
  new SearchSession({
    request: (input) => {
      let resolve: (value: ContentSearchResult) => void = () => undefined
      const promise = new Promise<ContentSearchResult>((done) => {
        resolve = done
      })
      const entry = { query: input.query, root: input.root, resolve, cancelled: false }
      requests.push(entry)
      return {
        result: promise,
        cancel: () => {
          entry.cancelled = true
        },
      }
    },
    setTimer: () => null,
    clearTimer: () => undefined,
  })

function Harness({ value }: { value: SearchSession }): React.JSX.Element {
  return <SearchView api={{ session: value, state: value.state }} title="wt" focusToken={0} onOpen={(input) => opened.push(input)} onDismiss={() => (dismissed += 1)} />
}
const render = (): void => act(() => root.render(<Harness value={current} />))
const q = (selector: string): HTMLElement | null => host.querySelector<HTMLElement>(selector)
const input = (): HTMLInputElement => {
  const element = q('[data-search-input]')
  if (!(element instanceof HTMLInputElement)) throw new Error('input')
  return element
}
const type = (text: string): void => {
  act(() => input().focus())
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  act(() => {
    setter?.call(input(), text)
    input().dispatchEvent(new Event('input', { bubbles: true }))
  })
  render()
}
/** 포커스된 요소에 keydown. 막혔는지 돌려준다. */
const press = (init: KeyboardEventInit & { key: string }): boolean => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  act(() => void (document.activeElement ?? document.body).dispatchEvent(event))
  render()
  return event.defaultPrevented
}
const answer = async (index: number, value: ContentSearchResult): Promise<void> => {
  await act(async () => {
    requests[index]?.resolve(value)
    await new Promise((done) => setTimeout(done, 0))
  })
  render()
}
const ready = async (value: ContentSearchResult = TWO_FILES): Promise<void> => {
  render()
  type('foo')
  press({ key: 'Enter' })
  await answer(requests.length - 1, value)
}
const focused = (): string | null => (document.activeElement instanceof HTMLElement ? (document.activeElement.dataset.searchRow ?? (document.activeElement === input() ? 'input' : document.activeElement.tagName)) : null)

beforeEach(() => {
  requests = []
  opened = []
  dismissed = 0
  scrolled = []
  current = session()
  current.setRoot('/w')
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value(this: HTMLElement) {
      scrolled.push(this.dataset.searchRow ?? this.tagName)
    },
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('C2ⓐ 검색어 있음 + Esc → 지우기', () => {
  it('검색어·결과·요약이 사라지고 idle, 포커스는 입력칸', async () => {
    await ready()
    act(() => input().focus())
    expect(q('[data-search-summary]')).not.toBeNull()
    expect(press({ key: 'Escape' })).toBe(true)
    expect(input().value).toBe('')
    expect(current.state.query).toBe('')
    expect(current.state.status).toBe('idle')
    expect(q('[data-search-line]')).toBeNull()
    expect(q('[data-search-summary]')).toBeNull()
    expect(document.activeElement).toBe(input())
    expect(dismissed).toBe(0)
  })
  it('진행 중 요청을 버린다 — 늦게 온 앞 응답은 그려지지 않는다', async () => {
    render()
    type('foo')
    press({ key: 'Enter' })
    act(() => input().focus())
    expect(current.state.status).toBe('searching')
    press({ key: 'Escape' })
    expect(requests[0]?.cancelled).toBe(true)
    await answer(0, TWO_FILES)
    expect(current.state.files).toEqual([])
    expect(q('[data-search-line]')).toBeNull()
    expect(current.state.status).toBe('idle')
  })
})

describe('C2ⓑ 검색어 없음 + Esc → 닫기', () => {
  it('onDismiss 1회, 검색어 그대로 빈 값', () => {
    render()
    act(() => input().focus())
    expect(press({ key: 'Escape' })).toBe(true)
    expect(dismissed).toBe(1)
    expect(current.state.query).toBe('')
  })
  it('지우기 → 닫기 두 단계', async () => {
    await ready()
    act(() => input().focus())
    press({ key: 'Escape' })
    expect(dismissed).toBe(0)
    press({ key: 'Escape' })
    expect(dismissed).toBe(1)
  })
})

describe('C2ⓒ IME 조합 중 Esc', () => {
  it('isComposing·keyCode 229 — 지우지도 닫지도 않는다', async () => {
    await ready()
    act(() => input().focus())
    press({ key: 'Escape', isComposing: true })
    press({ key: 'Escape', keyCode: 229 })
    expect(current.state.query).toBe('foo')
    expect(dismissed).toBe(0)
    type('')
    press({ key: 'Escape', isComposing: true })
    expect(dismissed).toBe(0)
  })
})

describe('C2ⓓ ✕ 지우기 단추', () => {
  it('검색어가 있을 때만 보이고(접근 이름), 누르면 지우고 입력칸 포커스', async () => {
    render()
    expect(q('[data-search-clear]')).toBeNull()
    await ready()
    const clear = q('[data-search-clear]')
    expect(clear?.getAttribute('aria-label')).toBe('검색어 지우기')
    expect(clear?.tagName).toBe('BUTTON')
    act(() => clear?.focus())
    act(() => clear?.click())
    render()
    expect(current.state.query).toBe('')
    expect(current.state.status).toBe('idle')
    expect(q('[data-search-line]')).toBeNull()
    expect(document.activeElement).toBe(input())
    expect(q('[data-search-clear]')).toBeNull()
  })
  it('worktree 없음(입력칸 비활성) — 없다', () => {
    current.setQuery('foo')
    current.setRoot(null)
    render()
    expect(input().disabled).toBe(true)
    expect(q('[data-search-clear]')).toBeNull()
  })
})

describe('C3 결과 키보드 이동', () => {
  it('ⓐⓑ 입력칸 ↓ = 첫 행(첫 파일 머리), 행 ↓ = 화면 순서, 마지막에서 멈춤', async () => {
    await ready()
    act(() => input().focus())
    expect(press({ key: 'ArrowDown' })).toBe(true)
    expect(focused()).toBe('head:a.ts')
    const order: (string | null)[] = []
    for (let index = 0; index < 7; index += 1) {
      press({ key: 'ArrowDown' })
      order.push(focused())
    }
    expect(order).toEqual(['line:a.ts:1', 'line:a.ts:2', 'line:a.ts:3', 'head:b.ts', 'line:b.ts:5', 'line:b.ts:6', 'line:b.ts:6'])
  })
  it('ⓑ ↑ = 이전 행, 접힌 파일의 줄은 건너뛴다', async () => {
    await ready()
    act(() => q('[data-search-file="a.ts"] .search-file-head')?.click())
    render()
    act(() => input().focus())
    press({ key: 'ArrowDown' })
    expect(focused()).toBe('head:a.ts')
    press({ key: 'ArrowDown' })
    expect(focused()).toBe('head:b.ts')
    press({ key: 'ArrowDown' })
    expect(focused()).toBe('line:b.ts:5')
    press({ key: 'ArrowUp' })
    expect(focused()).toBe('head:b.ts')
    press({ key: 'ArrowUp' })
    expect(focused()).toBe('head:a.ts')
  })
  it('ⓒ 첫 행에서 ↑ = 입력칸', async () => {
    await ready()
    act(() => input().focus())
    press({ key: 'ArrowDown' })
    press({ key: 'ArrowUp' })
    expect(document.activeElement).toBe(input())
  })
  it('ⓓ 줄 행 Enter = 그 행 클릭(onOpen 미리보기 1회), 파일 머리 Enter = 접기/펴기', async () => {
    await ready()
    act(() => input().focus())
    press({ key: 'ArrowDown' })
    press({ key: 'ArrowDown' })
    press({ key: 'ArrowDown' })
    expect(focused()).toBe('line:a.ts:2')
    expect(press({ key: 'Enter' })).toBe(true)
    expect(opened).toEqual([{ rel: 'a.ts', line: 2, column: 2, preview: true }])
    press({ key: 'ArrowUp' })
    press({ key: 'ArrowUp' })
    expect(focused()).toBe('head:a.ts')
    press({ key: 'Enter' })
    expect(current.state.collapsed.has('a.ts')).toBe(true)
    expect(focused()).toBe('head:a.ts')
    press({ key: 'Enter' })
    expect(current.state.collapsed.has('a.ts')).toBe(false)
    expect(opened).toHaveLength(1)
  })
  it('ⓔ 행에서 Esc = 입력칸(검색어·결과 그대로)', async () => {
    await ready()
    act(() => input().focus())
    press({ key: 'ArrowDown' })
    press({ key: 'ArrowDown' })
    press({ key: 'Escape' })
    expect(document.activeElement).toBe(input())
    expect(current.state.query).toBe('foo')
    expect(q('[data-search-line]')).not.toBeNull()
    expect(dismissed).toBe(0)
  })
  it('ⓕ 포커스를 받은 행은 보이게 스크롤', async () => {
    await ready()
    act(() => input().focus())
    press({ key: 'ArrowDown' })
    press({ key: 'ArrowDown' })
    expect(scrolled).toEqual(['head:a.ts', 'line:a.ts:1'])
  })
  it('ⓖ 결과 없음·검색 중(결과 0) — 입력칸 ↓ 는 막지 않는다', async () => {
    render()
    type('foo')
    act(() => input().focus())
    expect(current.state.status).toBe('searching')
    expect(press({ key: 'ArrowDown' })).toBe(false)
    expect(document.activeElement).toBe(input())
    press({ key: 'Enter' })
    await answer(requests.length - 1, result({ root: '/w', files: [] }))
    expect(current.state.status).toBe('done')
    act(() => input().focus())
    expect(press({ key: 'ArrowDown' })).toBe(false)
    expect(document.activeElement).toBe(input())
  })
  it('수식 키 ↓(⇧↓ 선택 늘리기)는 결과로 가지 않는다', async () => {
    await ready()
    act(() => input().focus())
    expect(press({ key: 'ArrowDown', shiftKey: true })).toBe(false)
    expect(document.activeElement).toBe(input())
  })
})

describe('C3ⓗ 비동기 포커스 상태 표 — 결과 행 포커스', () => {
  it('새 응답에 같은 rel:line 행이 남아 있으면 포커스 유지', async () => {
    await ready()
    act(() => input().focus())
    press({ key: 'ArrowDown' })
    press({ key: 'ArrowDown' })
    press({ key: 'ArrowDown' })
    expect(focused()).toBe('line:a.ts:2')
    // 요청 없이 세션이 다시 찾음(토글) — 응답에 a.ts:2 가 남아 있다
    act(() => current.setOption('caseSensitive', true))
    render()
    await answer(requests.length - 1, result({ root: '/w', files: [{ rel: 'a.ts', lines: [2, 9] }] }))
    expect(focused()).toBe('line:a.ts:2')
  })
  it('포커스된 행이 새 응답에서 사라지면 입력칸으로(body 에 떨어뜨리지 않는다)', async () => {
    await ready()
    act(() => input().focus())
    press({ key: 'ArrowDown' })
    press({ key: 'ArrowDown' })
    expect(focused()).toBe('line:a.ts:1')
    act(() => current.setOption('wholeWord', true))
    render()
    await answer(requests.length - 1, result({ root: '/w', files: [{ rel: 'b.ts', lines: [5] }] }))
    expect(document.activeElement).toBe(input())
  })
  it('worktree 전환으로 결과가 비면 입력칸으로', async () => {
    await ready()
    act(() => input().focus())
    press({ key: 'ArrowDown' })
    expect(focused()).toBe('head:a.ts')
    act(() => current.setRoot('/other'))
    render()
    expect(q('[data-search-line]')).toBeNull()
    expect(document.activeElement).toBe(input())
  })
  it('사용자가 다른 곳으로 옮긴 뒤 행이 사라지면 뺏지 않는다', async () => {
    await ready()
    const elsewhere = document.createElement('button')
    document.body.append(elsewhere)
    act(() => input().focus())
    press({ key: 'ArrowDown' })
    expect(focused()).toBe('head:a.ts')
    act(() => elsewhere.focus())
    act(() => current.setRoot('/other'))
    render()
    expect(document.activeElement).toBe(elsewhere)
    elsewhere.remove()
  })
  it('행 제거로 생긴 blur(relatedTarget 없음)는 기록을 지우지 않는다 — 그 뒤 행이 사라지면 입력칸으로(수정 r1 R1-05)', async () => {
    await ready()
    act(() => input().focus())
    press({ key: 'ArrowDown' })
    press({ key: 'ArrowDown' })
    const row = document.activeElement
    expect(focused()).toBe('line:a.ts:1')
    // Chromium 이 포커스된 요소를 지울 때처럼 relatedTarget 없는 blur 가 먼저 온 경우
    act(() => void row?.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null })))
    act(() => current.setOption('regex', true))
    render()
    await answer(requests.length - 1, result({ root: '/w', files: [{ rel: 'b.ts', lines: [5] }] }))
    expect(document.activeElement).toBe(input())
  })
  it('다른 곳으로 실제로 옮긴 뒤(relatedTarget 있음) 그곳이 사라져 body 가 돼도 입력칸이 뺏지 않는다(수정 r1 R1-05)', async () => {
    await ready()
    const elsewhere = document.createElement('button')
    document.body.append(elsewhere)
    act(() => input().focus())
    press({ key: 'ArrowDown' })
    expect(focused()).toBe('head:a.ts')
    act(() => elsewhere.focus())
    act(() => elsewhere.remove())
    const left = document.activeElement
    if (left instanceof HTMLElement && left !== document.body) act(() => left.blur())
    expect(document.activeElement).toBe(document.body)
    act(() => current.setRoot('/other'))
    render()
    expect(document.activeElement).toBe(document.body)
  })
  it('파일 머리 접기로 포커스된 줄이 사라지면 입력칸으로', async () => {
    await ready()
    act(() => input().focus())
    press({ key: 'ArrowDown' })
    press({ key: 'ArrowDown' })
    expect(focused()).toBe('line:a.ts:1')
    act(() => current.toggleCollapsed('a.ts'))
    render()
    expect(document.activeElement).toBe(input())
  })
})
