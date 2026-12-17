// 작업 부모 피커 모델 (CORR-18 C1·C2) — 상세 사이드바 「부모」 칸과 뒤의 우클릭 「부모 바꾸기…」(CORR-31)가 같이 쓰는 순수 함수.
//
// - 후보 = 같은 연결·같은 스페이스의 **받아 둔** 작업 중 그 작업 종류를 `childKinds` 로 받는 것 — 자기 자신과 자손(받아 둔 목록의 parentId 사슬)은 뺀다(순환).
//   받지 않은 쪽(다음 쪽)의 작업은 후보에 없다 — 서버 검색 후보는 CORR-33.
// - 후보가 비면 이유 — 그 종류를 받는 종류 이름(스페이스 종류 정의에서). 받는 종류가 없으면 「받는 종류 없음」.
import type { WorkItem, WorkKind } from '../../shared/work.js'

/** 자손 id — 받아 둔 목록의 parentId 사슬로(목록에 없는 중간 작업 아래는 모른다). */
function descendantsOf({ itemId, items }: { itemId: string; items: WorkItem[] }): Set<string> {
  const found = new Set<string>()
  let frontier = [itemId]
  while (frontier.length > 0) {
    const next: string[] = []
    for (const item of items) {
      if (item.parentId !== null && frontier.includes(item.parentId) && !found.has(item.id) && item.id !== itemId) {
        found.add(item.id)
        next.push(item.id)
      }
    }
    frontier = next
  }
  return found
}

/** 부모 후보 — 받아 둔 목록 순서대로. `items` 는 같은 연결·같은 스페이스의 목록이어야 한다. */
export function parentCandidates({ item, items }: { item: WorkItem; items: WorkItem[] }): WorkItem[] {
  const below = descendantsOf({ itemId: item.id, items })
  return items.filter((candidate) => candidate.id !== item.id && !below.has(candidate.id) && candidate.spaceKey === item.spaceKey && candidate.kind.childKinds.includes(item.kind.key))
}

/** 이 종류를 자식으로 받는 종류 이름(스페이스 종류 정의 순서). */
export function acceptingKinds({ kindKey, kinds }: { kindKey: string; kinds: WorkKind[] }): string[] {
  return kinds.filter((kind) => kind.childKinds.includes(kindKey)).map((kind) => kind.label)
}

/** 후보가 빈 이유 — 종류 이름과 받는 종류 이름. */
export function emptyReason({ kind, kinds }: { kind: WorkKind; kinds: WorkKind[] }): string {
  const accepting = acceptingKinds({ kindKey: kind.key, kinds })
  const by = accepting.length === 0 ? '받는 종류 없음' : `받는 종류: ${accepting.join(' · ')}`
  return `이 종류(${kind.label})를 자식으로 받는 작업이 받아 둔 목록에 없습니다 — ${by}`
}

/** 검색 거름 — 키·제목에 그 글이 들어 있는가(대소문자 무시). 빈 글이면 전부. */
export function filterParents({ candidates, query }: { candidates: WorkItem[]; query: string }): WorkItem[] {
  const needle = query.trim().toLowerCase()
  if (needle.length === 0) return candidates
  return candidates.filter((candidate) => candidate.key.toLowerCase().includes(needle) || candidate.title.toLowerCase().includes(needle))
}
