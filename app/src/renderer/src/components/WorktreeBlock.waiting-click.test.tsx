// @vitest-environment happy-dom
// 「● N 대기」 꼬리 누름 (LIFE-868 C3ⓔ · r1 B) — 칩과 같은 펼치기, 카드 선택·끌기 시작·더블클릭 상세 0. 실제 DOM 이벤트로 넣는다.
// 양성 대조: 같은 이벤트를 카드 제목에 넣으면 선택·끌기 무장·상세가 선다(이벤트가 위로 올라가는 길이 살아 있다).
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NOW, pane, worktree } from '../../../shared/inbox.fixture.js'
import { NO_CARD_ACTIONS, NO_NEST, WorktreeBlock } from './WorktreeBlock.js'

const noop = (): void => {}
const ROW = worktree({ path: '/fx/repo/.wt/p', branch: 'p', panes: [pane('a', 'claude', { agentStatus: 'working' })] })

let root: Root
let container: HTMLElement
let calls: string[]

async function show(): Promise<void> {
  const element = createElement(WorktreeBlock, {
    worktree: ROW, reordering: false, dragging: false, onCardMouseDown: () => calls.push('drag'), selected: false, selectedPane: null, groupGlyph: null,
    integrations: [], home: '/fx/home', now: NOW, retained: [], lineage: { state: 'ready', entries: [] }, livePaneIds: new Set(['a']), groupExpanded: false,
    onToggleGroup: noop, onSelectBlock: () => calls.push('select'), onSelectSession: noop, onCloseSession: noop, onCloseWorktree: noop, onCreateShell: noop, onCreateAgent: noop,
    card: { ...NO_CARD_ACTIONS, onOpenDetails: () => calls.push('details') },
    nest: { ...NO_NEST, childCount: 2, collapsed: true, hiddenWaiting: 1, onToggle: () => calls.push('toggle') },
  })
  await act(async () => root.render(element))
}
const fire = async (target: Element, type: 'mousedown' | 'click' | 'dblclick'): Promise<void> => {
  await act(async () => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }))
  })
}

beforeEach(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)
  calls = []
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

describe('C3ⓔ 꼬리 누름 = 칩과 같은 펼치기', () => {
  it('mousedown → click → dblclick 을 꼬리에 — 펼치기만(두 번 눌러 두 번 토글), 선택·끌기·상세 0', async () => {
    await show()
    const tail = container.querySelector('[data-lineage-waiting]')
    if (tail === null) throw new Error('꼬리가 없다')
    expect(tail.getAttribute('aria-hidden')).toBe('true')
    expect(tail.closest('button')).toBeNull()
    await fire(tail, 'mousedown')
    await fire(tail, 'click')
    await fire(tail, 'mousedown')
    await fire(tail, 'click')
    await fire(tail, 'dblclick')
    expect(calls).toEqual(['toggle', 'toggle'])
  })
  it('칩을 누른 것과 같은 손잡이를 부른다', async () => {
    await show()
    const chip = container.querySelector('[data-lineage-toggle]')
    if (chip === null) throw new Error('칩이 없다')
    await fire(chip, 'click')
    expect(calls).toEqual(['toggle'])
  })
  it('양성 대조 — 카드 제목에 같은 이벤트면 끌기 무장·선택·상세가 선다', async () => {
    await show()
    const name = container.querySelector('.worktree-block-line2') ?? container.querySelector('[data-worktree-card-surface]')
    if (name === null) throw new Error('카드 표면이 없다')
    await fire(name, 'mousedown')
    await fire(name, 'click')
    await fire(name, 'dblclick')
    expect(calls).toEqual(['drag', 'select', 'details'])
  })
})
