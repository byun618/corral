// 작업 화면 키 이동·범위 선택 모델 (CORR-31 C1·C2·C6) — 순수 함수만. 상태·포커스는 `useTaskSelection`·TasksPage 키 처리기.
//
// - 이동 순서는 **지금 그려진** 배치(`NavLayout`)에서 키를 받을 때마다 계산한다 — 페이지가 렌더마다 보기 자료(보드 레인·칸, 백로그 섹션, 리스트 그룹)로
//   새로 만든다(캐시하지 않는다, 01-criteria R4 「키 이동」). 접힌 레인·숨긴 완료·필터로 빠진 작업은 그려지지 않아 배치에 없다.
// - 보드는 2차원: ↑↓ = 같은 칸(같은 레인 × 같은 상태 칸) 안, ←→ = 같은 레인의 카드 있는 가장 가까운 옆 칸(높이는 지금 순번에 가장 가까운 카드),
//   J·K = 읽기 순서 전체(레인 → 칸 → 카드). 백로그·리스트는 한 줄 — J·↓ 다음, K·↑ 이전, ←→ 없음. 끝에서 멈춘다(돌지 않는다).
// - 글자 키는 자판 배열과 무관하게 물리 키(`event.code`)로도 받는다(한글 자판이면 `key` 가 `ㅓ` — 기존 `C` 관례).

/** 지금 그려진 배치 — 보드는 레인 × 칸 × 카드 uid, 그 밖은 한 줄 순서. */
export type NavLayout = { kind: 'board'; lanes: string[][][] } | { kind: 'flat'; order: string[] }

export type NavMove = 'next' | 'prev' | 'up' | 'down' | 'left' | 'right'

/** 페이지 새 키 하나 — 이동(Shift = 지나간 항목을 선택에 더함) · Enter 열기 · X 토글 · S·P·D 메뉴 갈래. */
export type TaskKey =
  | { kind: 'move'; move: NavMove; extend: boolean }
  | { kind: 'open' }
  | { kind: 'toggle' }
  | { kind: 'menu'; field: 'status' | 'priority' | 'due' }

/** 읽기 순서(J·K·Shift 클릭 범위) — 보드는 레인 → 칸 → 카드. */
export function readingOrder(layout: NavLayout): string[] {
  return layout.kind === 'board' ? layout.lanes.flatMap((lane) => lane.flatMap((column) => column)) : layout.order
}

const LETTER: Record<string, 'j' | 'k' | 'x' | 's' | 'p' | 'd'> = { KeyJ: 'j', KeyK: 'k', KeyX: 'x', KeyS: 's', KeyP: 'p', KeyD: 'd' }

/** 키 → 페이지 새 키. 수정키(⌘·Ctrl·Alt)·IME 는 부르는 쪽이 먼저 거른다. 글자는 `key`(라틴) 또는 물리 키 `code`. */
export function taskKeyOf(event: { key: string; code: string; shiftKey: boolean }): TaskKey | null {
  const arrow: Record<string, NavMove> = { ArrowDown: 'down', ArrowUp: 'up', ArrowLeft: 'left', ArrowRight: 'right' }
  const moveByArrow = arrow[event.key]
  if (moveByArrow !== undefined) return { kind: 'move', move: moveByArrow, extend: event.shiftKey }
  if (event.key === 'Enter') return event.shiftKey ? null : { kind: 'open' }
  const latin = event.key.length === 1 ? event.key.toLowerCase() : ''
  const letter = ['j', 'k', 'x', 's', 'p', 'd'].includes(latin) ? latin : (LETTER[event.code] ?? null)
  switch (letter) {
    case 'j': return { kind: 'move', move: 'next', extend: event.shiftKey }
    case 'k': return { kind: 'move', move: 'prev', extend: event.shiftKey }
    case 'x': return event.shiftKey ? null : { kind: 'toggle' }
    case 's': return event.shiftKey ? null : { kind: 'menu', field: 'status' }
    case 'p': return event.shiftKey ? null : { kind: 'menu', field: 'priority' }
    case 'd': return event.shiftKey ? null : { kind: 'menu', field: 'due' }
    default: return null
  }
}

/** 칸 안 자리 — 보드에서 그 uid 가 있는 레인·칸·번호. */
function cellOf({ lanes, uid }: { lanes: string[][][]; uid: string }): { lane: number; column: number; index: number } | null {
  for (const [lane, columns] of lanes.entries()) {
    for (const [column, cards] of columns.entries()) {
      const index = cards.indexOf(uid)
      if (index >= 0) return { lane, column, index }
    }
  }
  return null
}

/**
 * 이동 대상 — `from` 이 배치에 없으면(포커스가 페이지 몸통) 첫 항목. 끝이면 null(멈춤). 한 줄 배치의 ←→ 는 null.
 */
export function navTarget({ layout, from, move }: { layout: NavLayout; from: string | null; move: NavMove }): string | null {
  const order = readingOrder(layout)
  const at = from === null ? -1 : order.indexOf(from)
  if (at < 0) return order[0] ?? null
  if (move === 'next' || (layout.kind === 'flat' && move === 'down')) return order[at + 1] ?? null
  if (move === 'prev' || (layout.kind === 'flat' && move === 'up')) return at === 0 ? null : (order[at - 1] ?? null)
  if (layout.kind === 'flat' || from === null) return null
  const cell = cellOf({ lanes: layout.lanes, uid: from })
  const columns = cell === null ? undefined : layout.lanes[cell.lane]
  if (cell === null || columns === undefined) return null
  const cards = columns[cell.column] ?? []
  switch (move) {
    case 'down': return cards[cell.index + 1] ?? null
    case 'up': return cell.index === 0 ? null : (cards[cell.index - 1] ?? null)
    case 'left':
    case 'right': {
      const step = move === 'right' ? 1 : -1
      for (let column = cell.column + step; column >= 0 && column < columns.length; column += step) {
        const next = columns[column] ?? []
        if (next.length > 0) return next[Math.min(cell.index, next.length - 1)] ?? null
      }
      return null
    }
  }
}

/** Shift 클릭 범위 — 읽기 순서에서 `from`(기준점)부터 `to` 까지(양 끝 포함). 기준점이 배치에 없으면 `to` 하나. */
export function rangeBetween({ order, from, to }: { order: string[]; from: string | null; to: string }): string[] {
  const end = order.indexOf(to)
  const start = from === null ? -1 : order.indexOf(from)
  if (end < 0) return []
  if (start < 0) return [to]
  return order.slice(Math.min(start, end), Math.max(start, end) + 1)
}
