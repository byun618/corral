// CORR-39 C1·C5ⓒ·C7ⓐ — 머리 순서 정규화·더보기 배치·줄 이동 순수 함수.
import { describe, expect, it } from 'vitest'
import { type ActivityLayout, arrangeRightPanelOrder, DEFAULT_RIGHT_PANEL_ORDER, isDefaultRightPanelOrder, layoutActivity, moveStripView, storedRightPanelOrder } from './right-panel-order.js'
import type { RightPanelView } from './types.js'

const DEFAULT = [...DEFAULT_RIGHT_PANEL_ORDER]
const B = 36
const M = 32
/** 보기 6개가 다 들어가는 줄 안쪽 폭 = 6×36. */
const FULL = DEFAULT.length * B
const lay = (input: { width: number | null; active: RightPanelView; order?: RightPanelView[] }) => layoutActivity({ width: input.width, order: input.order ?? DEFAULT, active: input.active, button: B, more: M })

describe('C1 더보기 배치 layoutActivity', () => {
  it('ⓐ 필요한 폭 이상이면 넘침 0 — 줄 = 순서 그대로', () => {
    for (const width of [FULL, FULL + 1, 600]) expect(lay({ width, active: 'explorer' })).toEqual({ strip: DEFAULT, overflow: [] })
  })
  it('ⓑ 1px 모자라면 넘침 ≥1 + 더보기 자리를 뺀 칸만 줄에', () => {
    const result = lay({ width: FULL - 1, active: 'explorer' })
    expect(result.overflow.length).toBeGreaterThanOrEqual(1)
    // (215 − 32) / 36 = 5.08 → 5 칸. 줄 5 × 36 + 더보기 32 = 212 ≤ 215.
    expect(result.strip).toEqual(['explorer', 'scm', 'search', 'pr', 'sessions'])
    expect(result.overflow).toEqual(['detail'])
    expect(result.strip.length * B + M).toBeLessThanOrEqual(FULL - 1)
  })
  it('ⓑ 경계 — 더보기 자리를 정확히 채우는 폭과 1px 모자란 폭', () => {
    // 4 × 36 + 32 = 176 → 4 칸, 175 → 3 칸.
    expect(lay({ width: 176, active: 'explorer' }).strip).toHaveLength(4)
    expect(lay({ width: 175, active: 'explorer' }).strip).toHaveLength(3)
  })
  it('ⓒ 활성 보기는 순서상 어디 있든 줄에 남는다(넘칠 자리여도)', () => {
    const result = lay({ width: 176, active: 'detail' })
    expect(result.strip).toContain('detail')
    expect(result.overflow).not.toContain('detail')
    expect(result.strip).toHaveLength(4)
    // 아주 좁아도(칸 0) 활성 하나는 줄에.
    expect(lay({ width: 10, active: 'pr' })).toEqual({ strip: ['pr'], overflow: ['explorer', 'scm', 'search', 'sessions', 'detail'] })
  })
  it('ⓓ 줄 보기 순서 = 사용자 순서 — 활성 고정으로 섞이지 않는다', () => {
    const order: RightPanelView[] = ['sessions', 'detail', 'explorer', 'scm', 'search', 'pr']
    const result = lay({ width: 176, active: 'pr', order })
    expect(result.strip).toEqual(['sessions', 'detail', 'explorer', 'pr'])
    expect(result.overflow).toEqual(['scm', 'search'])
    // 줄 ∪ 넘침 = 전부, 겹침 0.
    expect([...result.strip, ...result.overflow].sort()).toEqual([...order].sort())
  })
  it('ⓔ 폭을 모르면(null·0·음수·NaN) 전부 줄', () => {
    for (const width of [null, 0, -5, Number.NaN]) expect(lay({ width, active: 'detail' })).toEqual({ strip: DEFAULT, overflow: [] })
  })
})

describe('C5ⓒ 줄 이동 moveStripView (Orca moveStripActivity)', () => {
  it('줄 이웃과 자리 바꿈, 넘친 보기는 뒤에 순서대로', () => {
    const layout: ActivityLayout = { strip: ['explorer', 'scm', 'detail', 'search'], overflow: ['pr', 'sessions'] }
    expect(moveStripView({ layout, view: 'detail', to: 1 })).toEqual(['explorer', 'detail', 'scm', 'search', 'pr', 'sessions'])
    expect(moveStripView({ layout, view: 'explorer', to: 3 })).toEqual(['scm', 'detail', 'search', 'explorer', 'pr', 'sessions'])
  })
  it('범위 밖 칸은 줄 끝으로 자르고, 같은 자리·줄에 없는 보기는 그대로(줄+넘침)', () => {
    const layout: ActivityLayout = { strip: ['explorer', 'scm'], overflow: ['search'] }
    expect(moveStripView({ layout, view: 'explorer', to: 99 })).toEqual(['scm', 'explorer', 'search'])
    expect(moveStripView({ layout, view: 'explorer', to: -3 })).toEqual(['explorer', 'scm', 'search'])
    expect(moveStripView({ layout, view: 'search', to: 0 })).toEqual(['explorer', 'scm', 'search'])
  })
})

describe('C7ⓐ 순서 정규화 arrangeRightPanelOrder', () => {
  it('칸 없음·배열 아님 → 기본 순서', () => {
    for (const stored of [undefined, null, 'scm', 3, { 0: 'scm' }, []]) expect(arrangeRightPanelOrder(stored)).toEqual(DEFAULT)
  })
  it('모르는 이름·문자열 아닌 값·중복은 버린다', () => {
    expect(arrangeRightPanelOrder(['detail', 'terminal', 7, 'detail', null, 'explorer', 'scm', 'search', 'pr', 'sessions'])).toEqual(['detail', 'explorer', 'scm', 'search', 'pr', 'sessions'])
  })
  it('빠진 보기는 기본 순서에서 바로 앞 보기 뒤에 끼운다 — 줄에서 사라지는 보기 0', () => {
    // 세션(LIFE-808) 이전 파일처럼 — 세션은 기본에서 PR 다음.
    expect(arrangeRightPanelOrder(['detail', 'pr', 'search', 'scm', 'explorer'])).toEqual(['detail', 'pr', 'sessions', 'search', 'scm', 'explorer'])
    // 기본에서 앞 보기가 하나도 없으면 맨 앞.
    expect(arrangeRightPanelOrder(['detail', 'scm'])).toEqual(['explorer', 'detail', 'scm', 'search', 'pr', 'sessions'])
    for (const stored of [['pr'], ['sessions', 'explorer'], ['detail']]) expect([...arrangeRightPanelOrder(stored)].sort()).toEqual([...DEFAULT].sort())
  })
  it('기본 순서면 저장값은 빈 목록, 아니면 그대로', () => {
    expect(isDefaultRightPanelOrder(DEFAULT)).toBe(true)
    expect(storedRightPanelOrder(DEFAULT)).toEqual([])
    const custom: RightPanelView[] = ['scm', 'explorer', 'search', 'pr', 'sessions', 'detail']
    expect(isDefaultRightPanelOrder(custom)).toBe(false)
    expect(storedRightPanelOrder(custom)).toEqual(custom)
  })
})
