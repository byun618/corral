// @vitest-environment happy-dom
// 작업 화면 배치 수정 — 일괄 막대 메뉴가 단추 위로(BD-19) · 리스트 열 머리·값 정렬(LS-04) · 좁은 목록에서 넘치지 않음(LS-08) · 상세 사이드 넘침(DT-01) ·
// 종류 메뉴 폭(DT-16). 메뉴 위치는 실제 이벤트 + 고정한 rect 로, 레이아웃은 tasks.css·task-detail.css·design-tokens.css 를 실제로 읽어 문서에 넣고
// (happy-dom 이 특이도·순서로 캐스케이드한다) 실제로 그린 행·메뉴의 계산 스타일을 단언한다. `LAYOUT_CSS_DIR` 를 주면 그 폴더의 같은 이름 CSS 를 읽는다 —
// 고치기 전 CSS 실패 대조(양성 대조) 원자료를 만들 때만 쓴다.
import { act, createElement } from 'react'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { kindOptions } from '../kind-change-model.js'
import { ContextMenu } from './ContextMenu.js'
import { KINDS, card, click, el, fx, install, mouse, pick, press, q, qa, render, rightClick, settle, teardown, writes } from './TasksPage.local-fixture.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

beforeEach(install)
afterEach(teardown)

describe('C5 일괄 막대 메뉴가 단추 위로 (BD-19)', () => {
  /** 막대 단추 rect 고정(top 722·bottom 746) · 메뉴 크기 200×160 · 창 1180×900. */
  function geometry(): void {
    Reflect.set(window, 'innerWidth', 1180)
    Reflect.set(window, 'innerHeight', 900)
    const real = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-bulk-action')) return DOMRect.fromRect({ x: 300, y: 722, width: 80, height: 24 })
      if (this.hasAttribute('data-context-menu') && !this.hasAttribute('data-context-submenu')) return DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 160 })
      if (this.hasAttribute('data-cell-edit')) return DOMRect.fromRect({ x: 500, y: 200, width: 96, height: 24 })
      return real.call(this)
    })
  }
  const menuBox = (selector: string): { top: number; left: number } => {
    const menu = el(selector)
    return { top: Number.parseFloat(menu.style.top), left: Number.parseFloat(menu.style.left) }
  }
  it('상태·우선순위·배치·부모 메뉴 각각 bottom(= top + 160) ≤ 단추 top 722 · 열린 채 같은 단추 다시 클릭 = 닫힘 · 쓰기 0', async () => {
    geometry()
    await render()
    pick(['K-1', 'K-2'])
    for (const name of ['status', 'priority', 'placement', 'parent']) {
      const button = el(`[data-bulk-action="${name}"]`)
      click(button)
      await settle(2)
      const box = menuBox(`[data-bulk-menu="${name}"]`)
      expect(box.top + 160, name).toBeLessThanOrEqual(722)
      expect(box.top, name).toBe(722 - 160)
      expect(box.left, name).toBe(300)
      mouse(button, 'mousedown')
      click(button)
      await settle(2)
      expect(q('[data-bulk-menu]'), name).toBeNull()
    }
    expect(writes()).toEqual([])
  })
  it('키(S)로 연 막대 고르기도 단추 위로', async () => {
    geometry()
    await render()
    pick(['K-1', 'K-2'])
    press(document.activeElement ?? document.body, { key: 's', code: 'KeyS' })
    await settle(2)
    expect(menuBox('[data-bulk-menu="status"]').top).toBe(722 - 160)
  })
  it('카드 우클릭 메뉴·리스트 칸 메뉴는 아래로(base 와 같다) · ContextMenu above 의 위치 규칙(사이드바 아래 도구 막대)도 그대로', async () => {
    geometry()
    await render()
    rightClick(card('K-1'), 40, 60)
    await settle(2)
    expect(menuBox('[data-item-menu]')).toEqual({ top: 60, left: 40 })
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    await settle(2)
    click('[data-tasks-view-tab="list"]')
    await settle()
    click(el('[data-issue-row="K-1"] [data-cell-edit="priority"]'))
    await settle(2)
    expect(menuBox('[data-item-menu]')).toEqual({ top: 224, left: 500 })
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    await settle(2)
    // 사이드바 아래 도구 막대 자리(`above`, 점 y) — 위로 = y − 높이.
    act(() => fx.root?.render(createElement(ContextMenu, { x: 20, y: 880, above: true, entries: [{ kind: 'item', action: 'a', label: 'A' }], onAction: () => {}, onClose: () => {} })))
    await settle(2)
    expect(menuBox('[data-context-menu]')).toEqual({ top: 880 - 160, left: 20 })
  })
})


// --- 레이아웃 (C6~C9) — CSS 를 실제로 읽어 적용한 결과 ---
const HERE = path.dirname(fileURLToPath(import.meta.url))
const CSS_DIR = process.env.LAYOUT_CSS_DIR
const cssOf = (name: 'tasks.css' | 'task-detail.css' | 'design-tokens.css'): string =>
  fs.readFileSync(CSS_DIR !== undefined ? path.join(CSS_DIR, name) : name === 'design-tokens.css' ? path.join(HERE, '..', name) : path.join(HERE, name), 'utf8')
function loadCss(): void {
  for (const name of ['design-tokens.css', 'tasks.css', 'task-detail.css'] as const) {
    const style = document.createElement('style')
    style.setAttribute('data-fixture-css', name)
    style.textContent = cssOf(name)
    document.head.append(style)
  }
}
/** `var(--x)` 를 design-tokens.css 값으로 푼다(happy-dom 은 사용자 속성을 풀지 않는 칸이 있다). */
function px(value: string): number {
  const token = /^var\((--[a-z0-9-]+)\)$/.exec(value.trim())
  if (token !== null) {
    const defined = new RegExp(`^\\s*${token[1]}:\\s*([^;]+);`, 'm').exec(cssOf('design-tokens.css'))?.[1]
    if (defined === undefined) throw new Error(`토큰 없음 ${value}`)
    return px(defined)
  }
  const number = Number.parseFloat(value)
  return Number.isNaN(number) ? 0 : number
}
/**
 * 가로 정렬 — 플렉스 상자면 justify-content, 아니면 text-align. 빈 값·`inherit` 는 부모를 따르고, 단추는 author 규칙이 없으면 브라우저 기본(가운데).
 */
function alignOf(element: Element): 'left' | 'center' | 'right' {
  const style = getComputedStyle(element)
  if (style.display === 'flex' || style.display === 'inline-flex') {
    const justify = style.justifyContent
    return justify === 'center' ? 'center' : justify === 'flex-end' || justify === 'end' || justify === 'right' ? 'right' : 'left'
  }
  const value = style.textAlign
  if (value === 'center') return 'center'
  if (value === 'right' || value === 'end') return 'right'
  if (value === 'left' || value === 'start') return 'left'
  if (value === '' && element.tagName === 'BUTTON') return 'center'
  const parent = element.parentElement
  return parent === null ? 'left' : alignOf(parent)
}
/**
 * 그 행이 줄어들 수 있는 최소 폭 — 줄지 않는 칸은 기본 폭, 줄어드는 칸은 min-width(둘 다 CSS 계산값), + gap + 좌우 안쪽 여백.
 * 기본 폭 = 명시 width, 없으면 flex-basis(CORR-35 — 리스트의 줄어드는 칸은 width 대신 flex-basis), 그것도 없으면 width 속성(svg).
 * `minContent` (CORR-35) = 안쪽 래퍼(`.tasks-list-inner { min-width: min-content }`)의 하한에 그 행이 기여하는 폭 — 실엔진(Chromium)은 칸마다 명시 width 가
 * 있으면 그 width(줄임 하한 min-width 가 아니다)를, width 가 없고 contain: inline-size 면 min-width 를 쓴다. 래퍼가 이 폭으로 넓어지면 행은 넘침이 없다고 보고
 * 줄지 않는다(CORR-34 C7 이 `min` 만 봐서 통과·실창 미달로 갈린 칸).
 */
function minRowWidth(row: Element): { min: number; minContent: number; cells: { name: string; shrink: number; basis: number; min: number; contribution: number; inner: number }[] } {
  const style = getComputedStyle(row)
  const children = [...row.children].filter((child) => getComputedStyle(child).position !== 'absolute')
  const definite = (value: string): boolean => value !== '' && value !== 'auto' && !value.includes('%')
  const cells = children.map((child) => {
    const cell = getComputedStyle(child)
    const name = String(child.getAttribute('class') ?? child.tagName)
    const shrink = cell.flexShrink === '' ? 1 : Number(cell.flexShrink)
    const attribute = child.getAttribute('width')
    const basis = definite(cell.width) ? px(cell.width) : definite(cell.flexBasis) ? px(cell.flexBasis) : Number(attribute ?? '0')
    const min = cell.minWidth === '' || cell.minWidth === 'auto' ? 0 : px(cell.minWidth)
    // 인라인 크기 봉쇄 = 토큰 `inline-size`·`size`·`strict` 중 하나(`block-size`·`content`·`layout` 은 아니다 — 정규식 \b 는 `block-size` 의 size 에 맞는다).
    const contained = cell.contain.split(/\s+/).some((token) => token === 'inline-size' || token === 'size' || token === 'strict')
    const contribution = definite(cell.width) ? px(cell.width) : contained ? min : attribute !== null ? Number(attribute) : Number.NaN
    if (Number.isNaN(contribution)) throw new Error(`래퍼 기여 폭을 모르는 칸 ${name}`)
    // 안쪽 기본 폭(basis − 좌우 안쪽 여백, border-box) — flex 줄임 분배는 이 값에 비례한다(CORR-35 r2 F). happy-dom 은 padding-inline 을 좌우로 풀지 않아 직접 읽는다.
    const inline = cell.getPropertyValue('padding-inline').trim().split(/\s+/).filter((value) => value !== '')
    const [start, end] = inline.length > 0 ? [px(inline[0] ?? ''), px(inline[1] ?? inline[0] ?? '')] : [px(cell.paddingLeft), px(cell.paddingRight)]
    return { name, shrink, basis, min, contribution, inner: basis - start - end }
  })
  const gap = px(style.columnGap === '' ? style.gap : style.columnGap)
  const around = gap * Math.max(0, cells.length - 1) + px(style.paddingLeft) + px(style.paddingRight)
  const sum = cells.reduce((total, cell) => total + (cell.shrink === 0 ? cell.basis : cell.min), 0)
  return { min: sum + around, minContent: cells.reduce((total, cell) => total + cell.contribution, 0) + around, cells }
}
async function renderList({ all }: { all: boolean }): Promise<void> {
  loadCss()
  fx.stored = { space: all ? { kind: 'all' } : { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'list', list: { sortDir: 'asc', hidden: [] } }
  await render()
}
const listRow = (key: string): HTMLElement => el(`.tasks-list-row[data-issue-row="${key}"]`)
const head = (): HTMLElement => el('[data-list-head]')
const cellIn = (row: HTMLElement, className: string): HTMLElement => {
  const found = [...row.children].find((child) => child.classList.contains(className))
  if (!(found instanceof HTMLElement)) throw new Error(`칸 없음 ${className}`)
  return found
}

describe('C6 리스트 열 머리·값 같은 정렬 (LS-04)', () => {
  it('키·부모·스페이스·상태·우선순위·마감 — 머리 칸과 값 칸(편집 단추·읽기 전용 span)의 정렬과 가로 안쪽 여백이 같다', async () => {
    await renderList({ all: true })
    const row = listRow('K-4')
    // 읽기 전용 span 행 — EditCell 이 조작 없을 때 그리는 모양 그대로(같은 클래스).
    const plain = document.createElement('div')
    plain.className = 'tasks-row tasks-list-row'
    plain.innerHTML = '<span class="tasks-row-key">K-9</span><span class="tasks-row-status">할 일</span><span class="tasks-row-prio">-</span><span class="tasks-row-due">-</span>'
    fx.host.append(plain)
    const columns = ['tasks-row-key', 'tasks-row-parent', 'tasks-row-space', 'tasks-row-status', 'tasks-row-prio', 'tasks-row-due']
    const valueOf = (className: string): HTMLElement => (className === 'tasks-row-parent' ? (row.querySelector<HTMLElement>(':scope > .tasks-parent-chip') ?? cellIn(row, className)) : cellIn(row, className))
    const result = columns.map((className) => ({ className, head: alignOf(cellIn(head(), className)), value: alignOf(valueOf(className)) }))
    expect(result.filter((entry) => entry.head !== entry.value)).toEqual([])
    for (const className of ['tasks-row-status', 'tasks-row-prio', 'tasks-row-due']) {
      const button = cellIn(row, className)
      expect(button.tagName, className).toBe('BUTTON')
      expect(alignOf(cellIn(plain, className)), className).toBe(alignOf(cellIn(head(), className)))
      const pad = (element: HTMLElement): string => `${px(getComputedStyle(element).paddingLeft)}/${px(getComputedStyle(element).paddingRight)}`
      expect([pad(cellIn(head(), className)), pad(cellIn(plain, className))], className).toEqual([pad(button), pad(button)])
    }
    expect(alignOf(cellIn(plain, 'tasks-row-key'))).toBe(alignOf(cellIn(head(), 'tasks-row-key')))
    // 고른 정렬 값 — 키·상태 왼쪽 · 우선순위 가운데 · 마감 오른쪽(머리·값 같음은 위에서 봤다).
    expect(['tasks-row-key', 'tasks-row-status', 'tasks-row-prio', 'tasks-row-due'].map((className) => alignOf(cellIn(head(), className)))).toEqual(['left', 'left', 'center', 'right'])
  })
  it('열 머리 정렬 클릭·▲▼ 는 그대로', async () => {
    await renderList({ all: false })
    click('[data-list-head-sort="due"]')
    await settle(2)
    expect(q('[data-list-head-dir]')?.getAttribute('data-list-head-dir')).toBe('asc')
    click('[data-list-head-sort="due"]')
    await settle(2)
    expect(q('[data-list-head-dir]')?.getAttribute('data-list-head-dir')).toBe('desc')
  })
})

describe('C7 사이드바 연 기본 창(목록 899)에서 리스트가 넘치지 않음 (LS-08)', () => {
  const FIXED = ['tasks-row-key', 'tasks-row-status', 'tasks-row-prio', 'tasks-row-due', 'tasks-row-work']
  const BASE_WIDTH: Record<string, number> = { 'tasks-row-key': 72, 'tasks-row-parent': 180, 'tasks-parent-chip': 180, 'tasks-row-badges': 180, 'tasks-row-status': 96, 'tasks-row-prio': 52, 'tasks-row-due': 52, 'tasks-row-work': 56, 'tasks-row-space': 110 }
  for (const all of [false, true]) {
    it(`${all ? '「전체」 보기(스페이스 열)' : '스페이스 보기'} — 모든 열 켠 행·머리의 최소 폭 ≤ 899 · 키·상태·우선순위·마감·시작은 줄지 않음 · 제목 하한 ≥ 48 · 1179 에선 base 폭`, async () => {
      await renderList({ all })
      const row = minRowWidth(listRow('K-4'))
      const header = minRowWidth(head())
      expect(row.min, JSON.stringify(row.cells)).toBeLessThanOrEqual(899)
      expect(header.min).toBeLessThanOrEqual(899)
      // CORR-35 — 래퍼 min-content 하한(명시 폭 기여)도 목록 clientWidth 890 안. 넘으면 래퍼가 넓어져 줄임 규칙이 발동하지 않는다(「전체」 base 988).
      expect(row.minContent, JSON.stringify(row.cells)).toBeLessThanOrEqual(890)
      expect(header.minContent, JSON.stringify(header.cells)).toBeLessThanOrEqual(890)
      // 칸마다 — 줄어드는 칸(제목·부모·배지·스페이스)의 래퍼 기여 = 하한(min-width). 합만 보면 한 칸이 명시 폭으로 돌아가도 890 안이면 통과한다(CORR-35 r1 C).
      const offMin = (cells: typeof row.cells): string[] => cells.filter((cell) => cell.shrink > 0 && cell.contribution !== cell.min).map((cell) => `${cell.name} ${cell.contribution}≠${cell.min}`)
      expect(row.cells.filter((cell) => cell.shrink > 0).length).toBe(all ? 4 : 3)
      expect(offMin(row.cells), '행').toEqual([])
      expect(offMin(header.cells), '머리').toEqual([])
      // 같은 열의 안쪽 기본 폭이 머리·칩 행(K-4)·빈 부모 칸 행(K-1)에서 같다 — 다르면 줄어드는 폭에서 줄임 분배가 달라 열이 어긋난다(CORR-35 r1 B, 칩 padding 0 6px).
      const innerOf = (cells: typeof row.cells, column: string): number | undefined => cells.find((cell) => (column === 'parent' ? /^(tasks-row-parent|tasks-parent-chip)\b/ : new RegExp(`^${column}\\b`)).test(cell.name))?.inner
      const empty = minRowWidth(listRow('K-1'))
      expect(q('.tasks-list-row[data-issue-row="K-1"] > .tasks-row-parent')).not.toBeNull()
      for (const column of ['parent', 'tasks-row-badges', ...(all ? ['tasks-row-space'] : [])]) {
        const inners = [innerOf(header.cells, column), innerOf(row.cells, column), innerOf(empty.cells, column)]
        expect(inners.every((value) => value !== undefined && value === inners[0]), `${column} 안쪽 기본 폭 머리·칩·빈 칸 ${JSON.stringify(inners)}`).toBe(true)
      }
      for (const className of FIXED) {
        expect(getComputedStyle(cellIn(listRow('K-4'), className)).flexShrink, className).toBe('0')
        expect(getComputedStyle(cellIn(head(), className)).flexShrink, `머리 ${className}`).toBe('0')
      }
      const title = getComputedStyle(cellIn(listRow('K-4'), 'tasks-row-title'))
      expect(px(title.minWidth)).toBeGreaterThanOrEqual(48)
      expect(px(getComputedStyle(cellIn(head(), 'tasks-row-title')).minWidth)).toBe(px(title.minWidth))
      // 줄어드는 칸은 CSS 에서 읽는다 — 제목 밖은 부모·배지(·스페이스)뿐.
      const shrinking = row.cells.filter((cell) => cell.shrink > 0).map((cell) => cell.name.split(' ')[0])
      expect(shrinking.sort()).toEqual([...(all ? ['tasks-row-space'] : []), 'tasks-parent-chip', 'tasks-row-badges', 'tasks-row-title'].sort())
      // 넉넉한 폭(1179) — 기본 폭 합 + 제목 하한이 들어가 줄어드는 칸이 줄지 않는다 = 제목 밖 열 폭은 base 그대로.
      const bases = row.cells.reduce((total, cell) => total + (cell.name.startsWith('tasks-row-title') ? cell.min : cell.basis), 0)
      const gaps = 8 * (row.cells.length - 1) + 24
      expect(bases + gaps).toBeLessThanOrEqual(1179)
      // 스페이스 보기(899) — 고정 열 + 간격·여백 + 부모 180 + 배지 180 + 제목 하한이 들어간다 = 제목만 줄고 부모·배지는 base 를 지킨다(제목 하한 ≤ 93).
      if (!all) expect(bases + gaps, JSON.stringify(row.cells)).toBeLessThanOrEqual(899)
      for (const cell of row.cells) {
        const name = cell.name.split(' ')[0] ?? ''
        if (BASE_WIDTH[name] !== undefined) expect(cell.basis, name).toBe(BASE_WIDTH[name])
      }
    })
  }
})

describe('C8 상세 사이드 가로 넘침 없음 (DT-01)', () => {
  async function renderDetail({ full }: { full: boolean }): Promise<void> {
    loadCss()
    fx.stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'board', detailFull: full, detail: { connectionId: 'c1', itemId: 'i4' } }
    await render()
    await settle(16)
  }
  /** 사이드 안 자손의 오른쪽 음수 여백 중 가장 큰 것 — 그만큼 사이드 내용 폭 밖으로 나간다. */
  const rightBleed = (side: HTMLElement): number => Math.max(0, ...[...side.querySelectorAll('*')].map((child) => -px(getComputedStyle(child).marginRight)))
  it('넓은 모드 — 사이드 안 연결 행의 오른쪽 내밂(−6) ≤ 사이드 오른쪽 안쪽 여백 · overflow-x 로 가리지 않음', async () => {
    await renderDetail({ full: true })
    const side = el('.issue-detail.is-full .issue-detail-side')
    expect(side.querySelector('.issue-link-row')).not.toBeNull()
    const bleed = rightBleed(side)
    expect(bleed).toBe(6)
    expect(px(getComputedStyle(side).paddingRight)).toBeGreaterThanOrEqual(bleed)
    expect(getComputedStyle(side).overflowX).not.toBe('hidden')
  })
  it('좁은 패널·가운데 열의 행 모양(hover 배경 폭 = 좌우 −6 내밂)은 그대로', async () => {
    await renderDetail({ full: false })
    const row = el('.issue-detail-side .issue-link-row')
    expect([getComputedStyle(row).marginLeft, getComputedStyle(row).marginRight, getComputedStyle(row).paddingLeft]).toEqual(['-6px', '-6px', '6px'])
    expect(px(getComputedStyle(el('.issue-detail-side')).paddingRight)).toBe(0)
  })
})

/** 길이 하나를 기준 폭 `whole` 로 푼다 — `Npx` · `N%` · `calc(N% - Mpx)`(happy-dom 은 calc 를 풀지 않는다). 모르는 모양이면 던진다. */
function resolveLength(value: string, whole: number): number {
  const percent = /^(\d+(?:\.\d+)?)%$/.exec(value)
  if (percent !== null) return (whole * Number(percent[1])) / 100
  const calc = /^calc\((\d+(?:\.\d+)?)% - (\d+(?:\.\d+)?)px\)$/.exec(value)
  if (calc !== null) return (whole * Number(calc[1])) / 100 - Number(calc[2])
  if (/^\d+(?:\.\d+)?px$/.test(value)) return px(value)
  throw new Error(`길이 모양 모름 ${value}`)
}

describe('C9 종류 「바꾸기」 메뉴가 사이드 폭 안 (DT-16)', () => {
  for (const full of [true, false]) {
    it(`${full ? '넓은 모드' : '좁은 패널'} — 부모 피커와 같은 폭 규칙 · 흐린 행 이유 전문이 감겨 보인다`, async () => {
      loadCss()
      fx.stored = { space: { kind: 'space', connectionId: 'c1', spaceKey: 's1' }, view: 'board', detailFull: full, detail: { connectionId: 'c1', itemId: 'i4' } }
      await render()
      await settle(16)
      click('[data-kind-change]')
      await settle(2)
      const menu = el('[data-kind-menu="K-4"]')
      const picker = document.createElement('div')
      picker.className = 'tasks-menu work-parent-picker'
      menu.parentElement?.append(picker)
      const rule = (element: HTMLElement): string[] => { const style = getComputedStyle(element); return [style.position, style.top, style.left, style.width, style.minWidth, style.maxWidth] }
      expect(rule(menu)).toEqual(rule(picker))
      // 폭 상한 = min(100%, 창 폭 − 32) — happy-dom 은 100vw 를 창 폭(px)으로 풀어 둔다.
      expect(getComputedStyle(menu).maxWidth).toMatch(/^min\(100%, calc\(\d+px - 32px\)\)$/)
      // 연 칸 = 값 칸 전체 폭(앵커가 칸 폭으로 늘어난다 — 100% 의 기준).
      expect(getComputedStyle(el('.issue-kind-field')).flexGrow).toBe('1')
      const k4 = fx.items.find((entry) => entry.id === 'i4')
      if (k4 === undefined) throw new Error('K-4 없음')
      const expected = kindOptions({ item: k4, kinds: KINDS, parent: { key: 'K-3', kindKey: 'epic' }, children: [] }).flatMap((option) => (option.blocked === null ? [] : [option.blocked]))
      const shown = qa('[data-kind-menu="K-4"] [data-kind-blocked]')
      expect(shown.map((entry) => entry.textContent)).toEqual(expected)
      expect(shown.length).toBeGreaterThan(0)
      for (const reason of shown) {
        const style = getComputedStyle(reason)
        expect([style.whiteSpace, style.textOverflow]).toEqual(['normal', 'clip'])
      }
      // CORR-35 — 감긴 이유 박스(기본 폭 + 좌우 여백)가 행 안쪽 폭을 넘지 않는다(넘으면 메뉴에 가로 막대 — base `100% + 20`). 메뉴 clientWidth 179·298 두 값.
      const row = shown[0]?.closest('.tasks-menu-row')
      if (!(row instanceof HTMLElement)) throw new Error('이유 행 없음')
      for (const menuWidth of [179, 298]) {
        const inner = menuWidth - px(getComputedStyle(menu).paddingLeft) - px(getComputedStyle(menu).paddingRight) - px(getComputedStyle(row).paddingLeft) - px(getComputedStyle(row).paddingRight)
        for (const reason of shown) {
          const style = getComputedStyle(reason)
          const outer = resolveLength(style.flexBasis, inner) + px(style.marginLeft) + px(style.marginRight)
          const shrinksToFit = Number(style.flexShrink) > 0 && px(style.minWidth) === 0 && style.minWidth !== 'auto' && style.minWidth !== ''
          expect(outer <= inner || shrinksToFit, `${menuWidth} ${style.flexBasis} + ${style.marginLeft} > ${inner}`).toBe(true)
        }
      }
    })
  }
})
