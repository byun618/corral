// 일괄 막대 모델 (CORR-31 C9·C10) — 순수 함수만. 상태·쓰기는 `useTaskBulk`.
//
// - 막힘은 **대상 전원 기준**(01-criteria R1): 한 건이라도 능력 `hidden`·`disabled`·아직 모름(null — r1 A)이거나 쓰기 잠금이면 그 동작은 흐림 + 이유(어느 키인지 포함). 우선순위는 능력 키가 없어 잠금만.
//   막대에서는 숨기지 않는다(대상이 바뀌면 다시 켜질 수 있어서). 일부만 보내는 길은 없다.
// - 상태는 대상이 한 스페이스이고 `transition any` 일 때만(결정 4), 부모는 한 스페이스일 때만(결정 5). 우선순위는 능력 키가 없어 잠금만 본다.
// - 같은 값인 대상은 보내지 않는다(결정 7) — `changes` 가 거른다.
import type { WorkCapabilities, WorkCapability, WorkItem, WorkPriority, WorkResolutionChoice } from '../../shared/work.js'
import { WORK_PRIORITIES } from '../../shared/work.js'
import type { MenuEntry } from './components/ContextMenu.js'
import { parentCandidates } from './parent-picker-model.js'
import { statusMenuRows } from './task-detail-model.js'
import { PRIORITY_LABEL, picksResolution, type TasksRow } from './tasks-model.js'

/** 일괄 대상 하나 — 받은 행 · 스페이스로 좁힌 능력 · 쓰기 잠금 이유. */
export type BulkTarget = { row: TasksRow; caps: WorkCapabilities | null; lock: string | null }

export type BulkAction = 'status' | 'priority' | 'placement' | 'parent' | 'archive'

export const BULK_ACTION_LABEL: Record<BulkAction, string> = { status: '상태', priority: '우선순위', placement: '배치', parent: '부모', archive: '보관' }

export type BulkGate = { state: 'on' } | { state: 'off'; reason: string }

/** 고른 값 하나 — 막대 고르기의 한 행. */
export type BulkPick =
  | { kind: 'status'; statusKey: string; resolution: WorkResolutionChoice | null; label: string }
  | { kind: 'priority'; priority: WorkPriority | null }
  | { kind: 'placement'; placement: 'board' | 'backlog' }
  | { kind: 'parent'; parent: { id: string; key: string } | null }
  | { kind: 'archive' }

/** 능력을 아직 받지 못한 대상 — 단건 메뉴(능력 없으면 숨김)와 같은 fail-closed 로 흐림(r1 A). */
const NO_CAPS = '이 출처의 능력을 아직 받지 못했습니다'

const spaceOf = (target: BulkTarget): string => `${target.row.space.connectionId}::${target.row.space.spaceKey}`

/** 능력 하나의 대상 전원 판정 — 첫 막힌 대상의 키와 이유. */
function capabilityGate({ targets, pick, unsupported }: { targets: BulkTarget[]; pick: (caps: WorkCapabilities) => WorkCapability; unsupported: string }): BulkGate {
  for (const target of targets) {
    if (target.caps === null) return { state: 'off', reason: `${target.row.item.key} — ${NO_CAPS}` }
    const capability = pick(target.caps)
    if (capability.state === 'hidden') return { state: 'off', reason: `${target.row.item.key} — ${unsupported}` }
    if (capability.state === 'disabled') return { state: 'off', reason: `${target.row.item.key} — ${capability.reason}` }
  }
  return { state: 'on' }
}

/** 동작 하나의 막힘 — 대상 0 · 스페이스 조건 · 능력 · 잠금 순. */
export function bulkGate({ targets, action }: { targets: BulkTarget[]; action: BulkAction }): BulkGate {
  if (targets.length === 0) return { state: 'off', reason: '고른 작업이 없습니다' }
  const spaces = new Set(targets.map(spaceOf)).size
  const capability = ((): BulkGate => {
    switch (action) {
      case 'status': {
        if (spaces > 1) return { state: 'off', reason: '여러 스페이스의 작업입니다 — 상태는 한 스페이스씩 바꿉니다' }
        const unknown = targets.find((target) => target.caps === null)
        if (unknown !== undefined) return { state: 'off', reason: `${unknown.row.item.key} — ${NO_CAPS}` }
        const allowed = targets.find((target) => target.caps?.transition.mode === 'allowed')
        if (allowed !== undefined) return { state: 'off', reason: `${allowed.row.item.key} — 허용 전이가 작업마다 달라 상태는 하나씩 바꿉니다` }
        return { state: 'on' }
      }
      case 'priority':
        return { state: 'on' }
      case 'placement':
        return capabilityGate({ targets, pick: (caps) => caps.placement, unsupported: '이 출처는 배치를 쓰지 않습니다' })
      case 'parent':
        if (spaces > 1) return { state: 'off', reason: '여러 스페이스의 작업입니다 — 부모는 한 스페이스씩 바꿉니다' }
        return capabilityGate({ targets, pick: (caps) => caps.parentChange, unsupported: '이 출처는 부모를 바꾸지 않습니다' })
      case 'archive':
        return capabilityGate({ targets, pick: (caps) => caps.itemArchive, unsupported: '이 출처는 보관을 쓰지 않습니다' })
    }
  })()
  if (capability.state === 'off') return capability
  const locked = targets.find((target) => target.lock !== null)
  return locked === undefined ? { state: 'on' } : { state: 'off', reason: `${locked.row.item.key} — ${locked.lock ?? ''}` }
}

/** 받은 목록 기준 부모 후보 — 대상마다의 `parentCandidates` 교집합(대상 모든 종류를 받고, 대상 전원과 그 자손 제외). */
export function bulkParentCandidates(targets: BulkTarget[]): WorkItem[] {
  const first = targets[0]
  if (first === undefined) return []
  const items = first.row.space.items
  const sets = targets.map((target) => new Set(parentCandidates({ item: target.row.item, items }).map((item) => item.id)))
  const ids = new Set(targets.map((target) => target.row.item.id))
  return items.filter((item) => !ids.has(item.id) && sets.every((set) => set.has(item.id)))
}

/** 고르기 행 — 메뉴 항목과 action → 고른 값. */
export type BulkMenu = { entries: MenuEntry<string>[]; pickOf: (action: string) => BulkPick | null }

export function bulkMenu({ targets, action }: { targets: BulkTarget[]; action: Exclude<BulkAction, 'archive'> }): BulkMenu {
  const picks: [string, BulkPick][] = []
  const entry = ({ id, label, pick }: { id: string; label: string; pick: BulkPick }): MenuEntry<string> => {
    picks.push([id, pick])
    return { kind: 'item', action: id, label }
  }
  const entries = ((): MenuEntry<string>[] => {
    switch (action) {
      case 'status': {
        const first = targets[0]
        if (first === undefined) return []
        // 상태 행은 메뉴와 같은 `statusMenuRows` — 갈래 켜진 출처는 완료 상태가 완료함·취소함 두 행. 대상마다 지금 상태가 달라 ✓ 는 없다.
        const rows = statusMenuRows({ statuses: first.row.space.statuses, item: { statusKey: '', category: 'todo', resolution: null }, allowed: null, picks: picksResolution(first.caps) })
        return rows.map((row, index) => entry({ id: `status:${index}`, label: row.label, pick: { kind: 'status', statusKey: row.statusKey, resolution: row.resolution, label: row.label } }))
      }
      case 'priority':
        return [...WORK_PRIORITIES, null].map((priority) => entry({ id: `priority:${priority ?? 'none'}`, label: priority === null ? '우선순위 없음' : PRIORITY_LABEL[priority], pick: { kind: 'priority', priority } }))
      case 'placement':
        return [entry({ id: 'placement:board', label: '보드', pick: { kind: 'placement', placement: 'board' } }), entry({ id: 'placement:backlog', label: '백로그', pick: { kind: 'placement', placement: 'backlog' } })]
      case 'parent': {
        const candidates = bulkParentCandidates(targets)
        const rows = [entry({ id: 'parent:none', label: '부모 없음(떼기)', pick: { kind: 'parent', parent: null } }), ...candidates.map((item) => entry({ id: `parent:${item.id}`, label: `${item.key} ${item.title}`, pick: { kind: 'parent', parent: { id: item.id, key: item.key } } }))]
        return candidates.length > 0 ? rows : [...rows, { kind: 'label', key: 'parent-empty', label: '대상 모든 종류를 자식으로 받는 작업이 받아 둔 목록에 없습니다' }]
      }
    }
  })()
  const map = new Map(picks)
  return { entries, pickOf: (id) => map.get(id) ?? null }
}

/** 고른 값과 같은 대상은 뺀다(쓰기 0, 결정 7). */
export function changes({ targets, pick }: { targets: BulkTarget[]; pick: BulkPick }): BulkTarget[] {
  return targets.filter(({ row }) => {
    const { item } = row
    switch (pick.kind) {
      case 'status': return !(item.statusKey === pick.statusKey && (pick.resolution === null || pick.resolution === item.resolution))
      case 'priority': return item.priority !== pick.priority
      case 'placement': return (item.placement ?? 'board') !== pick.placement
      case 'parent': return item.parentId !== (pick.parent?.id ?? null)
      case 'archive': return true
    }
  })
}

/** 결과 토스트의 동작 글 — 「N건 <동작>」. */
export function pickLabel(pick: BulkPick): string {
  switch (pick.kind) {
    case 'status': return `상태 → ${pick.label}`
    case 'priority': return `우선순위 → ${pick.priority === null ? '없음' : PRIORITY_LABEL[pick.priority]}`
    case 'placement': return `배치 → ${pick.placement === 'board' ? '보드' : '백로그'}`
    case 'parent': return pick.parent === null ? '부모 뗌' : `부모 → ${pick.parent.key}`
    case 'archive': return '보관했습니다'
  }
}
