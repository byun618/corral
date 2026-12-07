// @vitest-environment happy-dom
// 기다리는 카드 모양 (LIFE-868 C2ⓐ~ⓓ) — 표지 속성 하나만 더해지고(나머지 DOM 은 그대로), 선택·안 읽음·Compact·드롭 강조·삭제 중과 겹칠 때.
// (happy-dom 의 전역 URL 은 file 경로를 못 읽어 node:url 을 쓴다.) 계산된 스타일은 GUI 관문이 본다 — 여기서는 마크업과 규칙 문구(styles.css·design-tokens.css)를 본다.
import { readFileSync } from 'node:fs'
import { URL as FileUrl } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { NOW, pane, worktree } from '../../../shared/inbox.fixture.js'
import type { SidebarCardLayout } from '../../../shared/sidebar-view.js'
import { NO_CARD_ACTIONS, NO_NEST, WorktreeBlock, type CardNest } from './WorktreeBlock.js'

const css = readFileSync(new FileUrl('../styles.css', import.meta.url), 'utf8')
const tokens = readFileSync(new FileUrl('../design-tokens.css', import.meta.url), 'utf8')
const noop = (): void => {}
const PATH = '/fx/repo/.wt/a'
const ROW = worktree({ path: PATH, branch: 'a', panes: [pane('q', 'claude', { agentStatus: 'blocked', agentState: { blockedReason: 'question', observedAt: NOW - 1000 } }), pane('d', 'claude', { agentStatus: 'done' })] })

function card(input: { waiting?: boolean; selected?: boolean; unread?: boolean; deleting?: boolean; layout?: SidebarCardLayout; nest?: Partial<CardNest> }): string {
  const props = {
    worktree: ROW, reordering: false, dragging: false, onCardMouseDown: noop, selected: input.selected ?? false, selectedPane: null, groupGlyph: null,
    integrations: [], home: '/fx/home', now: NOW, retained: [], lineage: { state: 'ready' as const, entries: [] }, livePaneIds: new Set(['q', 'd']),
    unreadPanes: new Set(input.unread === true ? ['d'] : []), groupExpanded: true,
    onToggleGroup: noop, onSelectBlock: noop, onSelectSession: noop, onCloseSession: noop, onCloseWorktree: noop, onCreateShell: noop, onCreateAgent: noop,
    layout: input.layout ?? 'detailed',
    card: { ...NO_CARD_ACTIONS, unread: input.unread ?? false, deleting: input.deleting ?? false },
    nest: { ...NO_NEST, ...input.nest },
  }
  return renderToStaticMarkup(input.waiting === undefined ? createElement(WorktreeBlock, props) : createElement(WorktreeBlock, { ...props, waiting: input.waiting }))
}
const MARK = ' data-worktree-waiting=""'
const dom = (html: string): HTMLElement => {
  const host = document.createElement('div')
  host.innerHTML = html
  return host
}
/** 규칙 한 줄(선택자 → 본문)을 찾는다. */
const rule = (selector: string): string | null => {
  const at = css.indexOf(`${selector} {`)
  if (at < 0) return null
  return css.slice(at, css.indexOf('}', at) + 1)
}

describe('C2ⓐ 기다리는 카드에만 표지 하나', () => {
  it('waiting=false 와 prop 없음은 같은 마크업(옛 카드 그대로)', () => {
    expect(card({ waiting: false })).toBe(card({}))
    expect(card({})).not.toContain('data-worktree-waiting')
  })
  for (const layout of ['detailed', 'compact'] as const)
    it(`기다리는 카드 = 옛 마크업 + 표면 표지 속성 하나 (${layout} — Compact 에도 선다)`, () => {
      const base = card({ layout })
      const waiting = card({ waiting: true, layout })
      expect(waiting.split(MARK).length).toBe(2)
      expect(waiting.replace(MARK, '')).toBe(base)
      expect(dom(waiting).querySelector('[data-worktree-card-surface]')?.hasAttribute('data-worktree-waiting')).toBe(true)
    })
  it('규칙 — 표지가 있는 카드만 테두리·칠(드롭 강조 중은 빼고)', () => {
    expect(rule(".worktree-block[data-worktree-waiting]:not(.is-lineage-drop-target)")).toBe(
      '.worktree-block[data-worktree-waiting]:not(.is-lineage-drop-target) { border-color: var(--card-waiting-border); background: var(--card-waiting-fill); }',
    )
  })
  it('토큰 — 입력 대기 주황의 color-mix(테두리 45% · 칠 8%), 새 색상 0', () => {
    expect(tokens).toContain('--card-waiting-border: color-mix(in srgb, var(--agent-dot-question) 45%, transparent);')
    expect(tokens).toContain('--card-waiting-fill: color-mix(in srgb, var(--agent-dot-question) 8%, transparent);')
    expect(tokens).toMatch(/--card-waiting-text: color-mix\(in srgb, var\(--agent-dot-question\) \d+%, var\(--fg\)\);/)
  })
})

describe('C2ⓑ 선택 + 대기 (Q2 (a))', () => {
  it('선택 표지와 대기 표지가 함께 선다', () => {
    const surface = dom(card({ waiting: true, selected: true })).querySelector('[data-worktree-card-surface]')
    expect(surface?.getAttribute('data-worktree-card-active')).toBe('primary')
    expect(surface?.hasAttribute('data-worktree-waiting')).toBe(true)
    expect(card({ waiting: true, selected: true }).replace(MARK, '')).toBe(card({ selected: true }))
  })
  it('규칙 — 테두리는 대기 색(선택 규칙보다 구체적), 바탕은 선택 칠 위에 대기 칠', () => {
    const selected = rule(".worktree-block[data-worktree-waiting][data-worktree-card-active='primary']:not(.is-lineage-drop-target)")
    expect(selected).toContain('background: linear-gradient(var(--card-waiting-fill), var(--card-waiting-fill)), color-mix(in srgb, var(--fg) 10%, transparent);')
    // 선택 규칙의 바탕(fg 10%)과 같은 값을 밑에 깐다 — 선택 칠이 사라지지 않는다.
    expect(rule(".worktree-block[data-worktree-card-active='primary']")).toContain('background: color-mix(in srgb, var(--fg) 10%, transparent);')
  })
})

describe('C2ⓒ 대기 + 안 읽음 (Q4 (a)) — 슬롯 벨·행 점은 그대로', () => {
  it('슬롯·에이전트 행 마크업이 대기 여부와 무관하다', () => {
    const plain = dom(card({ unread: true }))
    const waiting = dom(card({ unread: true, waiting: true }))
    const part = (host: HTMLElement, selector: string): string => host.querySelector(selector)?.outerHTML ?? '(없음)'
    expect(part(waiting, '.worktree-card-content')).toBe(part(plain, '.worktree-card-content'))
    expect(plain.querySelector('.worktree-card-content')?.innerHTML).toContain('unread')
  })
  it('규칙 — 대기 규칙은 슬롯·벨·행 점 선택자를 건드리지 않는다', () => {
    const added = css.split('\n').filter((line) => line.includes('card-waiting') || line.includes('data-worktree-waiting'))
    expect(added.length).toBeGreaterThan(0)
    for (const line of added) expect(line).not.toMatch(/status-slot|unread|bell|agent-dot-|session-row/)
  })
})

describe('C2ⓓ hover · 드롭 강조 · 삭제 중', () => {
  it('hover 중에도 대기 칠 — hover 칠 위에 대기 칠, 끌기 중 hover 도 대기 칠', () => {
    expect(rule('.worktree-block[data-worktree-waiting].worktree-card-hover:not(.is-lineage-drop-target):hover')).toContain(
      'background: linear-gradient(var(--card-waiting-fill), var(--card-waiting-fill)), color-mix(in srgb, var(--bg-sidebar-hover) 40%, transparent);',
    )
    expect(rule('.sidebar.is-reordering .worktree-block[data-worktree-waiting].worktree-card-hover:not(.is-lineage-drop-target):hover')).toContain('background: var(--card-waiting-fill);')
  })
  it('드롭 강조가 이긴다 — 대기 규칙은 전부 드롭 대상을 뺀다, 드롭 대상 카드에도 표지는 남는다(끌기 끝나면 대기 표시로)', () => {
    const selectors = css.split('\n').filter((line) => line.includes('[data-worktree-waiting]') && line.includes('{'))
    expect(selectors.length).toBe(4)
    for (const line of selectors) expect(line).toContain(':not(.is-lineage-drop-target)')
    const surface = dom(card({ waiting: true, nest: { dropTarget: true } })).querySelector('[data-worktree-card-surface]')
    expect(surface?.classList.contains('is-lineage-drop-target')).toBe(true)
    expect(surface?.hasAttribute('data-worktree-waiting')).toBe(true)
  })
  it('삭제 중 카드 — 기존 흐림 그대로(삭제 중 규칙 불변), 표지 외 마크업 같음', () => {
    expect(card({ waiting: true, deleting: true }).replace(MARK, '')).toBe(card({ deleting: true }))
    expect(rule('.worktree-block.is-deleting')).toBe('.worktree-block.is-deleting { opacity: .5; filter: grayscale(1); cursor: not-allowed; }')
  })
})

describe('C3 칩 — 「● N 대기」 는 접혔고 N>0 일 때만', () => {
  it('접힘 + N=2 → 칩 옆 꼬리 · aria-label 에 수', () => {
    const host = dom(card({ nest: { childCount: 3, collapsed: true, hiddenWaiting: 2 } }))
    expect(host.querySelector('[data-lineage-waiting]')?.textContent).toBe('2 대기')
    expect(host.querySelector('[data-lineage-toggle]')?.getAttribute('aria-label')).toBe('하위 워크트리 3개 펼치기 · 입력 대기 2개')
  })
  it('펼침이면 수가 와도 그리지 않는다 · N=0 이면 옛 칩 그대로', () => {
    expect(card({ nest: { childCount: 3, collapsed: false, hiddenWaiting: 2 } })).toBe(card({ nest: { childCount: 3, collapsed: false } }))
    expect(card({ nest: { childCount: 3, collapsed: true, hiddenWaiting: 0 } })).toBe(card({ nest: { childCount: 3, collapsed: true } }))
  })
  it('규칙 — 꼬리는 줄지 않는 칸, 칩은 꼬리가 있을 때만 줄어든다', () => {
    expect(rule('.worktree-lineage-waiting')).toContain('flex: 0 0 auto;')
    expect(rule('.worktree-lineage-chip-row:has(.worktree-lineage-waiting) .worktree-lineage-chip')).toContain('min-width: 0;')
  })
})
