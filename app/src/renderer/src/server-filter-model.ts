// 작업 페이지 서버 필터 (CORR-33) — 본문 검색·「X 아래 전체」 를 출처에 맡기는 규칙. 순수 함수만 — 상태·요청은 `useTasksPage`.
//
// - 스페이스마다 정한다: 검색어가 그 연결의 키 모양도 출처 질의 모양도 아니고 연결 능력 `bodySearch` 가 켜졌으면 본문 검색,
//   부모 필터가 「아래 전체」 이고 그 부모가 이 연결의 작업이며 능력 `subtreeFilter` 가 켜졌으면 아래 전체. 둘 다면 AND.
// - 결과는 받아 둔 목록(`load.data`)을 덮지 않는다(R2) — 화면에 보일 때만 그 스페이스의 행을 결과로 바꾼 사본을 쓴다.
//   부모 피커·일괄 부모 후보·부모 필터 선택지·상세는 받아 둔 목록 그대로다.
// - 끝까지 받은 결과(커서 끝 · 상한 안 · 출처가 자르지 않음)만 정확한 수다. 아니면 그 스페이스는 부분 결과(`truncated`)로 그려 수 자리마다 「받은 것」.

import type { WorkCapability, WorkError, WorkItem, WorkListFilter, WorkSettingsState } from '../../shared/work.js'
import { parentScopeOf, parseUid, searchKey, type SpaceData, type TasksFilters } from './tasks-model.js'

/** 검색어가 출처 질의 모양인가 — 모양 글이 잘못된 정규식이면 질의로 보지 않는다(글로 거른다). */
export function looksLikeQuery({ query, pattern }: { query: string; pattern: string | null }): boolean {
  if (pattern === null || query.trim().length === 0) return false
  try {
    return new RegExp(pattern, 'i').test(query)
  } catch {
    return false
  }
}

/** 서버 필터 결과 하나 — `key` = 그 결과를 낸 필터(세대·검색어·루트). 찾는 중 · 받음 · 실패. */
export type ServerResult =
  | { key: string; phase: 'loading' }
  | { key: string; phase: 'ready'; items: WorkItem[]; partial: boolean }
  | { key: string; phase: 'error'; error: WorkError }

/** 서버 필터 결과가 상한·출처에서 잘렸을 때 「더 불러오기」 자리의 이유(C10ⓑ). */
export const SERVER_PARTIAL = '결과가 많아 앞부분만 받았습니다 — 수는 받은 것 기준입니다. 검색어나 범위를 좁히세요.'

/** 스페이스 하나의 서버 필터 — `uid` = `연결::스페이스`, `key` = 결과 대조용(세대 포함). */
export type ServerSpec = { uid: string; connectionId: string; spaceKey: string; filter: WorkListFilter; key: string }

/** 막힌 출처 안내 한 줄 — 그 연결의 출처 이름과 이유(묶음 B3). */
export type ServerBlock = { connectionId: string; text: string }

export function spaceUid({ connectionId, spaceKey }: { connectionId: string; spaceKey: string }): string {
  return `${connectionId}::${spaceKey}`
}

function connectionOf({ settings, connectionId }: { settings: WorkSettingsState; connectionId: string }) {
  return settings.connections.find((entry) => entry.id === connectionId)
}

/** 검색어가 그 연결에서 본문 검색 대상인가 — 비어 있지 않고 키 모양·출처 질의 모양(기존 경로)이 아니다. 능력은 보지 않는다. */
export function wantsBodySearch({ settings, connectionId, query }: { settings: WorkSettingsState; connectionId: string; query: string }): boolean {
  const text = query.trim()
  if (text.length === 0) return false
  const connection = connectionOf({ settings, connectionId })
  if (connection === undefined) return false
  const source = settings.sources.find((entry) => entry.id === connection.sourceId)
  if (searchKey({ query: text, pattern: source?.keyPattern ?? null }) !== null) return false
  const queryPattern = connection.capabilities?.querySearch.state === 'on' ? (source?.queryPattern ?? null) : null
  return !looksLikeQuery({ query: text, pattern: queryPattern })
}

/** 「아래 전체」 루트 — 부모 필터가 아래 전체이고 그 부모가 이 연결의 작업일 때 그 id. */
export function subtreeRoot({ connectionId, filters }: { connectionId: string; filters: TasksFilters }): string | null {
  if (parentScopeOf(filters) !== 'subtree' || filters.parent === null) return null
  const parent = parseUid(filters.parent)
  return parent !== null && parent.connectionId === connectionId ? parent.itemId : null
}

/** 그 스페이스에 보낼 서버 필터 — 능력이 켜진 칸만. 없으면 null(받아 둔 목록을 글·직계로 거른다). */
export function serverFilterOf({ settings, connectionId, query, filters }: { settings: WorkSettingsState; connectionId: string; query: string; filters: TasksFilters }): WorkListFilter | null {
  const capabilities = connectionOf({ settings, connectionId })?.capabilities ?? null
  if (capabilities === null) return null
  const filter: WorkListFilter = {}
  if (capabilities.bodySearch.state === 'on' && wantsBodySearch({ settings, connectionId, query })) filter.text = query.trim()
  const root = subtreeRoot({ connectionId, filters })
  if (capabilities.subtreeFilter.state === 'on' && root !== null) filter.rootId = root
  return filter.text === undefined && filter.rootId === undefined ? null : filter
}

function reasonOf({ capability, fallback }: { capability: WorkCapability; fallback: string }): string | null {
  switch (capability.state) {
    case 'on': return null
    case 'disabled': return capability.reason
    case 'hidden': return fallback
  }
}

/** 「아래 전체」 갈래를 못 쓰는 이유 — 고른 부모의 연결 능력. 쓸 수 있으면 null. */
export function subtreeBlocked({ settings, parentUid }: { settings: WorkSettingsState | null; parentUid: string | null }): string | null {
  const parent = parentUid === null ? null : parseUid(parentUid)
  if (settings === null || parent === null) return null
  const capability = connectionOf({ settings, connectionId: parent.connectionId })?.capabilities?.subtreeFilter
  return capability === undefined ? null : reasonOf({ capability, fallback: '이 출처는 「아래 전체」 를 찾지 않습니다 — 직계 자식만 거릅니다.' })
}

/** 필터 줄 안내 — 본문 검색을 원했지만 능력이 막힌 연결마다 한 줄(출처 이름 · 이유). 「아래 전체」 의 막힘은 갈래 칩이 보인다(`subtreeBlocked`). */
export function serverBlocks({ settings, connectionIds, query }: { settings: WorkSettingsState; connectionIds: string[]; query: string }): ServerBlock[] {
  const out: ServerBlock[] = []
  for (const connectionId of new Set(connectionIds)) {
    const connection = connectionOf({ settings, connectionId })
    if (connection === undefined || connection.capabilities === null) continue
    const name = settings.sources.find((entry) => entry.id === connection.sourceId)?.name ?? connection.name
    const body = reasonOf({ capability: connection.capabilities.bodySearch, fallback: '본문 검색을 하지 않습니다 — 받아 둔 작업의 키·제목만 거릅니다.' })
    if (body !== null && wantsBodySearch({ settings, connectionId, query })) out.push({ connectionId, text: `${name} — ${body}` })
  }
  return out
}

/** 화면에 그릴 스페이스 자료 — 받은 서버 결과가 **지금 필터의 결과**인 스페이스만 그 결과로 바꾼 사본(키가 다르면 받아 둔 목록 — 리뷰 r2 SC2-5). 부분 결과면 `truncated`(수 자리의 「받은 것」). 받아 둔 목록은 그대로다. */
export function shownData({ data, results, specs }: { data: SpaceData[]; results: ReadonlyMap<string, ServerResult>; specs: ServerSpec[] }): SpaceData[] {
  return data.map((space) => {
    const result = readyResult({ uid: spaceUid(space), results, specs })
    return result === null ? space : { ...space, items: result.items, nextCursor: null, truncated: result.partial }
  })
}

/**
 * 진행(레인 머리·카드 — 부모의 자식 진행)을 셀 자료(리뷰 r2 SC2-1). 진행은 맞은 자식만이 아니라 부모의 자식 전부다:
 * - 본문 검색이 걸린 스페이스 = 받아 둔 행 ∪ 서버 결과(같은 작업은 결과 쪽) · 받아 둔 쪽이 부분이거나 결과가 부분이면 부분(「받은 것」).
 * - 아래 전체만 = 서버 결과 그대로(자손이 끝까지 왔다 — 정확한 진행, 결과가 부분이면 부분).
 * - 서버 결과가 없는 스페이스 = 받아 둔 행(base 규칙).
 */
export function progressData({ data, results, specs }: { data: SpaceData[]; results: ReadonlyMap<string, ServerResult>; specs: ServerSpec[] }): SpaceData[] {
  return data.map((space) => {
    const uid = spaceUid(space)
    const result = readyResult({ uid, results, specs })
    if (result === null) return space
    const text = specs.find((spec) => spec.uid === uid)?.filter.text
    if (text === undefined) return { ...space, items: result.items, nextCursor: null, truncated: result.partial }
    const found = new Set(result.items.map((item) => item.id))
    return { ...space, items: [...space.items.filter((item) => !found.has(item.id)), ...result.items], truncated: space.truncated || result.partial }
  })
}

function readyResult({ uid, results, specs }: { uid: string; results: ReadonlyMap<string, ServerResult>; specs: ServerSpec[] }): Extract<ServerResult, { phase: 'ready' }> | null {
  const result = results.get(uid)
  if (result?.phase !== 'ready') return null
  return specs.some((spec) => spec.uid === uid && spec.key === result.key) ? result : null
}

/** 이 자료의 수가 받은 것만의 집계인가 — 다음 쪽이 남았거나 상한·출처에서 잘렸다(C10). */
export function partialData(data: SpaceData[]): boolean {
  return data.some((space) => space.nextCursor !== null || space.truncated)
}
