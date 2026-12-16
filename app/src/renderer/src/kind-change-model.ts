// 종류 바꾸기 모델 (CORR-19 C10·C13) — 상세 사이드바 「종류」 칸과 뒤의 우클릭 「종류 바꾸기…」(CORR-31)가 같이 쓰는 순수 함수.
//
// - 후보 = 스페이스 종류 정의 전부(정의 순서). 지금 종류는 표시만(고르면 쓰기 0 — 부르는 쪽이 거른다).
// - 막힘 사유는 편의다 — 규칙의 권위는 출처(로컬 저장소)이고 거절 사유는 그 칸에 보인다. 아는 것만으로 흐린다:
//   부모 종류의 `childKinds` 밖이면 「부모가 받지 않음」, 받아 둔 자식 중 새 종류 아래 못 오는 것이 있으면 그 자식 키.
//   보관된 자식은 받아 두지 않으므로 여기서 모른다 — 출처가 거절한다.
import type { WorkCall, WorkItem, WorkKind } from '../../shared/work.js'

export type KindOption = { kind: WorkKind; current: boolean; blocked: string | null }

/** 부모 — 키와 종류 키. 부모가 없거나 그 종류를 모르면 null(부모 쪽 흐림 없음). */
export type KindParent = { key: string; kindKey: string }

/** 종류 후보와 막힘 사유. `children` 이 null 이면(아직 못 받음) 자식 쪽은 흐리지 않는다. */
export function kindOptions({ item, kinds, parent, children }: {
  item: Pick<WorkItem, 'kind'>
  kinds: WorkKind[]
  parent: KindParent | null
  children: Pick<WorkItem, 'key' | 'kind'>[] | null
}): KindOption[] {
  const parentKind = parent === null ? null : kinds.find((kind) => kind.key === parent.kindKey) ?? null
  return kinds.map((kind) => {
    const current = kind.key === item.kind.key
    return { kind, current, blocked: current ? null : blockedReason({ kind, parent, parentKind, children }) }
  })
}

function blockedReason({ kind, parent, parentKind, children }: { kind: WorkKind; parent: KindParent | null; parentKind: WorkKind | null; children: Pick<WorkItem, 'key' | 'kind'>[] | null }): string | null {
  if (parent !== null && parentKind !== null && !parentKind.childKinds.includes(kind.key)) return `부모 ${parent.key}(${parentKind.label})가 ${kind.label} 를 받지 않음`
  const refused = (children ?? []).filter((child) => !kind.childKinds.includes(child.kind.key)).map((child) => child.key)
  return refused.length === 0 ? null : `받을 수 없는 자식: ${refused.join(', ')}`
}

/** 쓰기 연산 하나 — 상세 밖(우클릭 메뉴)에서도 같은 모양으로. */
export function kindChangeCall({ item, kindKey, ifVersion }: { item: Pick<WorkItem, 'id'>; kindKey: string; ifVersion: string | null }): Extract<WorkCall, { op: 'changeKind' }> {
  return { op: 'changeKind', itemId: item.id, kindKey, ifVersion }
}
