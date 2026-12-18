// 오른쪽 패널 머리 순서·더보기 배치 (CORR-39) — main 파서(`ui-prefs.ts`)와 렌더러 머리(`RightPanel.tsx`)가 같이 쓰는 순수 함수.
//   · 순서 — 저장값은 보기 이름 목록, 빈 목록 = 기본 순서. 모르는 이름·중복은 버리고 빠진 보기는 기본 자리에 끼운다(Orca `arrangeActivityItems` —
//     새 보기가 생겨도 줄에서 사라지지 않게)
//   · 더보기 — Orca `getTopActivityBarLayout`(activity-bar-overflow.ts) 아이콘 단추 경로. 넘치면 더보기 단추 자리를 잡고 활성 보기를 먼저 넣은 뒤
//     순서대로 채운다. 줄 보기의 순서는 사용자 순서 그대로(활성 고정으로 섞이지 않는다)
//   · 이동 — Orca `moveStripActivity`: 줄 칸끼리 바꾸고 넘친 보기는 뒤에 순서대로
import type { RightPanelView } from './types.js'

export const DEFAULT_RIGHT_PANEL_ORDER: readonly RightPanelView[] = ['explorer', 'scm', 'search', 'pr', 'sessions', 'detail']

function isView(value: unknown): value is RightPanelView {
  return DEFAULT_RIGHT_PANEL_ORDER.some((view) => view === value)
}

/** 저장값 → 보기 전부의 순서. 빠진 보기는 기본 순서에서 바로 앞 보기 뒤(앞 보기가 없으면 맨 앞)에 끼운다. */
export function arrangeRightPanelOrder(stored: unknown): RightPanelView[] {
  const order = Array.isArray(stored) ? [...new Set(stored.filter(isView))] : []
  DEFAULT_RIGHT_PANEL_ORDER.forEach((view, index) => {
    if (order.includes(view)) return
    const before = DEFAULT_RIGHT_PANEL_ORDER.slice(0, index).findLast((candidate) => order.includes(candidate))
    order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, view)
  })
  return order
}

export function isDefaultRightPanelOrder(order: readonly RightPanelView[]): boolean {
  return order.length === DEFAULT_RIGHT_PANEL_ORDER.length && order.every((view, index) => view === DEFAULT_RIGHT_PANEL_ORDER[index])
}

/** 영속 모양 — 기본 순서면 빈 목록(옛 빌드·초기화와 같은 값). */
export function storedRightPanelOrder(order: readonly RightPanelView[]): RightPanelView[] {
  return isDefaultRightPanelOrder(order) ? [] : [...order]
}

export type ActivityLayout = { strip: RightPanelView[]; overflow: RightPanelView[] }

/**
 * 줄 보기 / 넘친 보기. `width` = 단추가 놓일 줄 안쪽 폭(px, 패딩 뺀 값) — 모르면(null·0 이하) 전부 줄.
 * 다 들어가면 더보기 없음. 아니면 더보기 단추(`more`) 자리를 뺀 칸 수만큼(최소 1 — 활성 보기) 줄에 둔다.
 */
export function layoutActivity({ width, order, active, button, more }: { width: number | null; order: readonly RightPanelView[]; active: RightPanelView; button: number; more: number }): ActivityLayout {
  if (width === null || !(width > 0) || order.length * button <= width) return { strip: [...order], overflow: [] }
  const slots = Math.max(1, Math.floor((width - more) / button))
  const chosen = new Set<RightPanelView>(order.includes(active) ? [active] : [])
  for (const view of order) {
    if (chosen.size >= slots) break
    chosen.add(view)
  }
  return { strip: order.filter((view) => chosen.has(view)), overflow: order.filter((view) => !chosen.has(view)) }
}

/** 줄 안에서 `view` 를 `to`(줄 칸 index)로 옮긴다 — 새 전체 순서 = 바뀐 줄 + 넘친 보기(순서대로). 줄에 없는 보기·같은 자리면 그대로. */
export function moveStripView({ layout, view, to }: { layout: ActivityLayout; view: RightPanelView; to: number }): RightPanelView[] {
  const from = layout.strip.indexOf(view)
  const target = Math.max(0, Math.min(layout.strip.length - 1, to))
  if (from < 0 || from === target) return [...layout.strip, ...layout.overflow]
  const strip = layout.strip.filter((candidate) => candidate !== view)
  strip.splice(target, 0, view)
  return [...strip, ...layout.overflow]
}
