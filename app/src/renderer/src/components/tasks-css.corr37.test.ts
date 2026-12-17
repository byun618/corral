// CORR-37 — 넓은 창에서 작업 화면 내용 덩어리가 가운데에 오고, 넘치면 왼쪽부터(start) 가로 스크롤하는 규칙을 tasks.css 규칙 수준으로 잠근다.
// jsdom·happy-dom 은 배치를 계산하지 않는다 — 실제 위치(가운데 대칭·넘침 시 왼쪽 잘림 없음)는 실엔진 측정(corral-specs CORR-37 scripts/c37-*)이 판정한다.
// 이 시험은 알려진 우회(safe 없는 center, 상한·auto 여백 빠짐)만 막는 방어선이다. LAYOUT_CSS_DIR 를 주면 그 폴더의 tasks.css 를 읽는다(base 대조).
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const css = readFileSync(path.join(process.env.LAYOUT_CSS_DIR ?? HERE, 'tasks.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
/** 그 선택자(정확히 같은 글)의 규칙 전부를 합친 선언 — 뒤 규칙이 이긴다. */
function decls(selector: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (match[1]?.trim() !== selector) continue
    for (const part of (match[2] ?? '').split(';')) {
      const at = part.indexOf(':')
      if (at < 0) continue
      out.set(part.slice(0, at).trim(), part.slice(at + 1).trim().replace(/\s+/g, ' '))
    }
  }
  return out
}

const BOARD = '[data-tasks-scroll="board"]'
describe('CORR-37 가운데 정렬 — 넘치면 start', () => {
  it('보드 그릇 = 격자 한 열 + safe center(넘치면 start) · 위로 붙음 · 크기 그릇 그대로(LIFE-746)', () => {
    const board = decls(BOARD)
    expect(board.get('display')).toBe('grid')
    expect(board.get('justify-content')).toBe('safe center')
    expect(board.get('align-content')).toBe('start')
    expect(board.get('container-type')).toBe('inline-size')
    expect(board.has('grid-template-columns')).toBe(false)
  })
  it('보드의 키 일치·「더 불러오기」 줄은 열 폭에 기여하지 않고 보드 폭을 채우되, 보이는 폭(100cqi)을 넘지 않는다(r2 R2-1)', () => {
    const lines = decls(`${BOARD} > :is(.tasks-key-hits, .tasks-list-more)`)
    expect([lines.get('contain'), lines.get('max-width')]).toEqual(['inline-size', '100cqi'])
  })
  it('덩어리가 좁아도 줄은 읽을 수 있는 하한(min(480, 보이는 폭))을 열 폭에 기여하고, 덩어리는 그 열 가운데에 남는다(r3 R3-1)', () => {
    expect(decls(`${BOARD} > :is(.tasks-key-hits, .tasks-list-more)`).get('min-width')).toBe('min(480px, 100cqi)')
    expect(decls(`${BOARD} > :is(.tasks-board, .tasks-lanes)`).get('justify-self')).toBe('center')
  })
  it('키 일치 줄의 부모 칩이 행 몫을 깎지 않는다 — 행 하한 min(390, 줄 폭) · 칩 상한 240(r4 R4-1)', () => {
    expect(decls('.tasks-key-hit-line > .tasks-key-hit-row').get('min-width')).toBe('min(390px, 100%)')
    expect(decls('.tasks-key-hit-line > .tasks-parent-chip').get('max-width')).toBe('240px')
  })
  it('덩어리가 비면(빈 레인 묶음 · 빈 칸 묶음) 그 줄들이 min(980, 그릇 안쪽) 폭으로 열을 정한다 — 열 폭 0 으로 접히지 않는다(r1 H1 · r2 R2-4)', () => {
    expect(decls(`${BOARD}:has(> :is(.tasks-lanes, .tasks-board):empty) > :is(.tasks-key-hits, .tasks-list-more)`).get('width')).toBe('min(980px, 100cqi)')
  })
  it('백로그·작업 중 = 상한 980 + auto 여백, 백로그 min-content 하한 그대로(LIFE-670 L-B)', () => {
    const backlog = decls('.tasks-backlog')
    expect([backlog.get('max-width'), backlog.get('min-width'), backlog.get('margin-inline')]).toEqual(['980px', 'min-content', 'auto'])
    const working = decls('.tasks-working')
    expect([working.get('max-width'), working.get('margin-inline')]).toEqual(['980px', 'auto'])
    const hits = decls(':is([data-tasks-scroll="backlog"], [data-tasks-scroll="working"]) > :is(.tasks-key-hits, .tasks-list-more)')
    expect([hits.get('max-width'), hits.get('margin-inline')]).toEqual(['980px', 'auto'])
  })
  it('리스트 = 안쪽 래퍼 상한 1280 + auto 여백, min-content 하한 그대로(LIFE-670 L-F) · 툴바 내용이 같은 가로 범위', () => {
    const inner = decls('.tasks-list-inner')
    expect([inner.get('min-width'), inner.get('max-width'), inner.get('margin-inline')]).toEqual(['min-content', '1280px', 'auto'])
    expect(decls('.tasks-list-tools').get('padding-inline')).toBe('max(12px, calc((100% - 1280px) / 2 + 12px))')
  })
  it('보관된 작업 = 행 폭 상한 980(좌우 안쪽 16 밖) + auto 여백 · 받는 중 골격 = safe center', () => {
    const archived = decls('.tasks-archived-list')
    expect([archived.get('max-width'), archived.get('margin-inline')]).toEqual(['calc(980px + 32px)', 'auto'])
    const note = decls('[data-tasks-scroll="archived"] > .tasks-archived-note')
    expect([note.get('max-width'), note.get('margin-inline')]).toEqual(['980px', 'auto'])
    // 목록 안 오류 줄은 행 범위를 채운다 — 상한·auto 여백은 그릇 직속에만(r4 R4-2).
    expect([decls('.tasks-archived-note').get('max-width'), decls('.tasks-archived-note').get('margin-inline')]).toEqual([undefined, undefined])
    expect(decls('.tasks-loading').get('justify-content')).toBe('safe center')
  })
  it('가운데 수단에 safe 없는 center 를 쓰지 않는다 — 넘친 왼쪽을 스크롤로 못 간다', () => {
    for (const selector of [BOARD, '.tasks-loading', '.tasks-scroll', '.tasks-list-scroll', '.tasks-list-inner', '.tasks-backlog', '.tasks-working', '.tasks-archived-list']) {
      const value = decls(selector).get('justify-content')
      if (value !== undefined) expect(value, selector).toMatch(/^safe /)
    }
  })
})
