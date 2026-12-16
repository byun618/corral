// 카드·행 조작 모델 (CORR-30) — 우클릭(키) 메뉴 항목·리스트 칸 편집기 항목·마감 빠른 값. 순수 함수만 — 상태·쓰기는 `useItemOps`.
//
// - 메뉴 항목은 `itemMenu` **한 곳**에서 나온다(C1). 항목 하나를 더하는 변경(CORR-31 — 부모·종류)은 이 함수의 `entries` 에 한 덩이를 더하는 것이다.
//   리스트 칸 편집기(C5)는 같은 덩이(`statusEntries`·`priorityEntries`)를 그대로 쓴다 — 메뉴와 칸이 같은 행·같은 막힘을 보인다.
// - 막힘(R1): 능력 `hidden` = 항목 없음 · `disabled` = 흐림(`disabled`) + 이유(`title`, 맨 위 항목은 이유 줄도) · `on` = 동작.
//   상태는 `transition`(any/allowed — allowed 는 받은 `listTransitions`), 갈래는 `resolution`(`picks`), 보관은 `itemArchive`. 우선순위·마감은 능력 키가 없어 늘 켜짐.
//   쓰기 잠금(연결 막힘·앞 변경 확인 중·상세 읽는 중 — `lock`)이 있으면 쓰기 항목 전부가 흐림 + 그 이유다(보내지 않는다 — R2).
// - 메뉴의 동작은 글자 action 으로 싣고 `opOf` 로 되찾는다(ContextMenu 가 action 을 React key 로 쓴다) — 문자열을 해석하지 않는다.
import type { WorkCapability, WorkItem, WorkPriority, WorkResolutionChoice, WorkStatus } from '../../shared/work.js'
import { WORK_PRIORITIES } from '../../shared/work.js'
import type { MenuEntry } from './components/ContextMenu.js'
import type { KindOption } from './kind-change-model.js'
import { dueFromInput, dueInputValue, statusMenuRows } from './task-detail-model.js'
import { PRIORITY_LABEL } from './tasks-model.js'

/** 메뉴·칸 편집기에서 고른 동작 하나. */
export type ItemOp =
  | { kind: 'status'; statusKey: string; resolution: WorkResolutionChoice | null }
  | { kind: 'priority'; priority: WorkPriority | null }
  | { kind: 'due'; dueAt: string | null }
  /** 「날짜 고르기…」 — 날짜 칸을 연다(쓰기는 그 칸에서). */
  | { kind: 'duePick' }
  | { kind: 'start' }
  | { kind: 'open'; path: string }
  | { kind: 'archive' }
  /** 「부모 바꾸기…」 — 부모 피커를 연다(쓰기는 피커에서, CORR-31 C12). */
  | { kind: 'parentPick' }
  /** 「종류 바꾸기 ▸」 의 한 행(CORR-31 C13). */
  | { kind: 'kind'; kindKey: string }

/**
 * 상태 목록의 출처 — 받은 목록(전이 제한·막힌 전이 포함) · 허용 전이 받는 중 · 받지 못함 · 이 작업의 상태 목록 없음(다른 스페이스의 키 일치 결과).
 * `allowed` null = 모든 상태(`transition any`).
 */
export type StatusSource =
  | { state: 'ready'; statuses: WorkStatus[]; allowed: string[] | null; blocked: { statusKey: string; reason: string }[] }
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'none'; reason: string }

/** worktree 하나 — 「열기」 항목·「열기 ▾」 목록. */
export type ItemTree = { path: string; label: string }

export type ItemMenuInput = {
  item: Pick<WorkItem, 'statusKey' | 'category' | 'resolution' | 'priority' | 'dueAt'>
  status: StatusSource
  /** 완료 갈래를 고를 수 있나(능력 `resolution` on). */
  picks: boolean
  /** 쓰기 잠금 이유 — 있으면 쓰기 항목이 흐림 + 이유. */
  lock: string | null
  trees: ItemTree[]
  archive: WorkCapability
  now: number
  /** 부모 바꾸기 능력(CORR-31 C12) — 스페이스로 좁힌 `parentChange`. */
  parentChange: WorkCapability
  /** 종류 바꾸기 능력(C13) — `kindChange`. */
  kindChange: WorkCapability
  /** 종류 후보(`kindOptions`) — 받은 목록에 없는 작업이면 비어 있다. */
  kinds: KindOption[]
  /** 받은 행이 아닌 작업(다른 스페이스의 키 일치 결과)이면 그 이유 — 부모·종류 항목이 흐림 + 이유. */
  elsewhere: string | null
}

/** 메뉴 항목 + action → 동작. */
export type ItemMenu = { entries: MenuEntry<string>[]; opOf: (action: string) => ItemOp | null }

type Built = { entries: MenuEntry<string>[]; ops: [string, ItemOp][] }

export const STATUS_LOADING = '허용 전이를 받는 중…'
const NO_TRANSITION = '워크플로에 이 전이가 없습니다'

function menuOf(built: Built): ItemMenu {
  const ops = new Map(built.ops)
  return { entries: built.entries, opOf: (action) => ops.get(action) ?? null }
}

/** 상태 행 — 상세와 같은 `statusMenuRows`(지금 상태 ✓, 갈래 켜진 출처는 완료 상태가 완료함·취소함 두 행). 허용 전이 밖의 막힌 전이는 흐림 + 출처 이유. */
export function statusEntries({ item, status, picks, lock }: Pick<ItemMenuInput, 'item' | 'status' | 'picks' | 'lock'>): Built {
  switch (status.state) {
    case 'loading':
      return { entries: [{ kind: 'label', key: 'status-loading', label: STATUS_LOADING }], ops: [] }
    case 'error':
      return { entries: [{ kind: 'label', key: 'status-error', label: `허용 전이를 받지 못했습니다 — ${status.message}` }], ops: [] }
    case 'none':
      return { entries: [{ kind: 'label', key: 'status-none', label: status.reason }], ops: [] }
    case 'ready':
      break
  }
  const blockedKeys = status.blocked.map((entry) => entry.statusKey)
  const allowed = status.allowed === null ? null : [...status.allowed, ...blockedKeys]
  const rows = statusMenuRows({ statuses: status.statuses, item, allowed, picks })
  const ops: [string, ItemOp][] = []
  const entries = rows.map((row, index): MenuEntry<string> => {
    const action = `status:${index}`
    const refused = !row.current && status.allowed !== null && !status.allowed.includes(row.statusKey)
    const reason = lock ?? (refused ? (status.blocked.find((entry) => entry.statusKey === row.statusKey)?.reason ?? NO_TRANSITION) : null)
    if (reason === null) ops.push([action, { kind: 'status', statusKey: row.statusKey, resolution: row.resolution }])
    return { kind: 'item', action, label: `${row.current ? '✓ ' : ''}${row.label}`, disabled: reason !== null, title: reason ?? undefined }
  })
  return { entries, ops }
}

/** 우선순위 행 — 출처 우선순위 값 전부 + 없음, 지금 값 ✓. */
export function priorityEntries({ item, lock }: Pick<ItemMenuInput, 'item' | 'lock'>): Built {
  const values: (WorkPriority | null)[] = [...WORK_PRIORITIES, null]
  const ops: [string, ItemOp][] = []
  const entries = values.map((priority): MenuEntry<string> => {
    const action = `priority:${priority ?? 'none'}`
    if (lock === null) ops.push([action, { kind: 'priority', priority }])
    return { kind: 'item', action, label: `${item.priority === priority ? '✓ ' : ''}${priority === null ? '우선순위 없음' : PRIORITY_LABEL[priority]}`, disabled: lock !== null, title: lock ?? undefined }
  })
  return { entries, ops }
}

/** 로컬 날짜(YYYY-MM-DD) — `now` 에서 `days` 날 뒤. */
function localDay({ now, days }: { now: number; days: number }): string {
  const date = new Date(now)
  date.setDate(date.getDate() + days)
  return dueInputValue(date.toISOString())
}

/** 마감 빠른 값 — 오늘 · 내일 · 다음 주 월요일(오늘이 월요일이면 7일 뒤). 날짜 변환은 상세와 같은 `dueFromInput`(그날 로컬 23:59:59). */
export function dueQuick(now: number): { id: 'today' | 'tomorrow' | 'monday'; label: string; dueAt: string | null }[] {
  const day = new Date(now).getDay()
  const toMonday = ((1 - day + 7) % 7) || 7
  const at = (days: number): string | null => dueFromInput(localDay({ now, days })) ?? null
  return [
    { id: 'today', label: '오늘', dueAt: at(0) },
    { id: 'tomorrow', label: '내일', dueAt: at(1) },
    { id: 'monday', label: '다음 주 월요일', dueAt: at(toMonday) },
  ]
}

/** 마감 행 — 빠른 값 · 날짜 고르기… · 지우기(지금 값이 있을 때). */
export function dueEntries({ item, lock, now }: Pick<ItemMenuInput, 'item' | 'lock' | 'now'>): Built {
  const ops: [string, ItemOp][] = []
  const entry = ({ action, label, op }: { action: string; label: string; op: ItemOp }): MenuEntry<string> => {
    if (lock === null) ops.push([action, op])
    return { kind: 'item', action, label, disabled: lock !== null, title: lock ?? undefined }
  }
  const entries = dueQuick(now).map((quick) => entry({ action: `due:${quick.id}`, label: quick.label, op: { kind: 'due', dueAt: quick.dueAt } }))
  entries.push(entry({ action: 'due:pick', label: '날짜 고르기…', op: { kind: 'duePick' } }))
  if (item.dueAt !== null) entries.push(entry({ action: 'due:clear', label: '지우기', op: { kind: 'due', dueAt: null } }))
  return { entries, ops }
}

/** 시작/열기 항목 — 연결된 worktree 0 = 「▶ 작업 시작」, 1 = 「열기 · 브랜치」, 2+ = 「열기 ▸」 목록(카드 버튼과 같은 판정 — C6). */
function workEntries(trees: ItemTree[]): Built {
  const first = trees[0]
  if (first === undefined) return { entries: [{ kind: 'item', action: 'start', label: '▶ 작업 시작' }], ops: [['start', { kind: 'start' }]] }
  if (trees.length === 1) return { entries: [{ kind: 'item', action: 'open', label: `열기 · ${first.label}` }], ops: [['open', { kind: 'open', path: first.path }]] }
  const ops: [string, ItemOp][] = trees.map((tree, index) => [`open:${index}`, { kind: 'open', path: tree.path }])
  return { entries: [{ kind: 'item', action: 'menu:open', label: '열기', submenu: trees.map((tree, index) => ({ kind: 'item', action: `open:${index}`, label: tree.label })) }], ops }
}

/** 보관 — `hidden` 이면 항목 없음, `disabled` 면 흐림 + 이유 줄, 쓰기 잠금이면 흐림 + 잠금 이유. */
function archiveEntries({ archive, lock }: Pick<ItemMenuInput, 'archive' | 'lock'>): Built {
  if (archive.state === 'hidden') return { entries: [], ops: [] }
  const reason = archive.state === 'disabled' ? archive.reason : lock
  if (reason === null) return { entries: [{ kind: 'sep', key: 'sep-archive' }, { kind: 'item', action: 'archive', label: '보관' }], ops: [['archive', { kind: 'archive' }]] }
  return { entries: [{ kind: 'sep', key: 'sep-archive' }, { kind: 'item', action: 'archive', label: '보관', disabled: true, title: reason }, { kind: 'label', key: 'archive-reason', label: reason }], ops: [] }
}

/** 능력·받은 행·잠금 순으로 막힘 이유 — 없으면 null(켜짐). `hidden` 은 부르는 쪽이 항목을 빼고 여기 오지 않는다. */
function gateReason({ capability, elsewhere, lock }: { capability: WorkCapability; elsewhere: string | null; lock: string | null }): string | null {
  if (capability.state === 'disabled') return capability.reason
  return elsewhere ?? lock
}

/** 「부모 바꾸기…」(C12) — `hidden` 이면 없음, 막히면 흐림 + 이유, 켜짐이면 피커를 연다. */
function parentEntries(input: Pick<ItemMenuInput, 'parentChange' | 'elsewhere' | 'lock'>): Built {
  if (input.parentChange.state === 'hidden') return { entries: [], ops: [] }
  const reason = gateReason({ capability: input.parentChange, elsewhere: input.elsewhere, lock: input.lock })
  const entry: MenuEntry<string> = { kind: 'item', action: 'menu:parent', label: '부모 바꾸기…', disabled: reason !== null, title: reason ?? undefined }
  return { entries: [entry], ops: reason === null ? [['menu:parent', { kind: 'parentPick' }]] : [] }
}

/** 「종류 바꾸기 ▸」(C13) — 행 = `kindOptions`(지금 종류 ✓, 규칙에 걸리면 흐림 + 이유). 막히면 부모 항목이 흐림 + 이유(서브메뉴 없음). */
function kindEntries(input: Pick<ItemMenuInput, 'kindChange' | 'elsewhere' | 'lock' | 'kinds'>): Built {
  if (input.kindChange.state === 'hidden') return { entries: [], ops: [] }
  const reason = gateReason({ capability: input.kindChange, elsewhere: input.elsewhere, lock: input.lock })
  if (reason !== null) return { entries: [{ kind: 'item', action: 'menu:kind', label: '종류 바꾸기', disabled: true, title: reason }], ops: [] }
  const ops: [string, ItemOp][] = []
  const rows = input.kinds.map((option): MenuEntry<string> => {
    const action = `kind:${option.kind.key}`
    if (option.blocked === null) ops.push([action, { kind: 'kind', kindKey: option.kind.key }])
    return { kind: 'item', action, label: `${option.current ? '✓ ' : ''}${option.kind.label}`, disabled: option.blocked !== null, title: option.blocked ?? undefined }
  })
  return { entries: [{ kind: 'item', action: 'menu:kind', label: '종류 바꾸기', submenu: rows }], ops }
}

/** 서브메뉴 하나 — 쓰기 잠금이면 부모에 이유(title). 안의 행은 각자 흐림 + 이유다. */
function submenu({ action, label, built, reason }: { action: string; label: string; built: Built; reason: string | null }): MenuEntry<string> {
  return { kind: 'item', action, label, submenu: built.entries, title: reason ?? undefined }
}

/**
 * 우클릭(키) 메뉴 — 상태 ▸ · 우선순위 ▸ · 마감 ▸ · 부모 바꾸기… · 종류 바꾸기 ▸(CORR-31) · 작업 시작/열기 · 보관(C1 순서). **항목은 여기 한 곳에서만 만든다** — 새 항목은 `parts` 에 한 덩이.
 */
export function itemMenu(input: ItemMenuInput): ItemMenu {
  const status = statusEntries(input)
  const priority = priorityEntries(input)
  const due = dueEntries(input)
  const work = workEntries(input.trees)
  const parts: Built[] = [
    { entries: [submenu({ action: 'menu:status', label: '상태', built: status, reason: input.lock })], ops: status.ops },
    { entries: [submenu({ action: 'menu:priority', label: '우선순위', built: priority, reason: input.lock })], ops: priority.ops },
    { entries: [submenu({ action: 'menu:due', label: '마감', built: due, reason: input.lock })], ops: due.ops },
    parentEntries(input),
    kindEntries(input),
    { entries: [{ kind: 'sep', key: 'sep-work' }, ...work.entries], ops: work.ops },
    archiveEntries(input),
  ]
  return menuOf({ entries: parts.flatMap((part) => part.entries), ops: parts.flatMap((part) => part.ops) })
}

/** 리스트 칸 편집기(C5) — 상태 칸 = 상태 행, 우선순위 칸 = 우선순위 행(메뉴와 같은 덩이). */
export function cellMenu(input: Pick<ItemMenuInput, 'item' | 'status' | 'picks' | 'lock' | 'now'> & { field: 'status' | 'priority' }): ItemMenu {
  return menuOf(input.field === 'status' ? statusEntries(input) : priorityEntries(input))
}

/** 「열기 ▾」(worktree 2+) 목록. */
export function treeMenu(trees: ItemTree[]): ItemMenu {
  return menuOf({ entries: trees.map((tree, index) => ({ kind: 'item', action: `open:${index}`, label: tree.label })), ops: trees.map((tree, index) => [`open:${index}`, { kind: 'open', path: tree.path }]) })
}

/** 완료 칸 놓기의 갈래 고르기(C12). */
export function resolutionMenu(): MenuEntry<WorkResolutionChoice>[] {
  return [{ kind: 'item', action: 'completed', label: '완료함' }, { kind: 'item', action: 'cancelled', label: '취소함' }]
}
