// CORR-18 C1·C2·C8 — 순수 함수: 부모 후보(자기·자손 제외 · 종류 규칙 · 같은 스페이스) · 빈 이유 · 검색 · 이동 이력.
import { describe, expect, it } from 'vitest'
import type { WorkItem, WorkKind } from '../../shared/work.js'
import { acceptingKinds, emptyReason, filterParents, parentCandidates } from './parent-picker-model.js'
import { nextHistory } from './hooks/useDetailHistory.js'

const KINDS: WorkKind[] = [
  { key: 'initiative', label: 'Initiative', childKinds: ['epic'] },
  { key: 'epic', label: 'Epic', childKinds: ['epic', 'story'] },
  { key: 'story', label: 'Story', childKinds: [] },
]
const kind = (key: string): WorkKind => {
  const found = KINDS.find((entry) => entry.key === key)
  if (found === undefined) throw new Error(key)
  return found
}
const item = ({ id, kindKey, parentId = null, spaceKey = 'S', title = id }: { id: string; kindKey: string; parentId?: string | null; spaceKey?: string; title?: string }): WorkItem => ({
  id, key: `S-${id}`, spaceKey, title, body: null, kind: kind(kindKey), statusKey: 'todo', category: 'todo', resolution: null, doneAt: null, priority: null, dueAt: null,
  parentId, placement: 'board', rank: null, openBlockerCount: 0, openBlockers: [], relations: null, updatedAt: '2026-12-16T00:00:00.000Z', version: '1', workLinks: [], bodyLock: null,
})

describe('C1 parentCandidates', () => {
  // E1 ← E2 ← E3 (epic 사슬), I1(initiative), E4(다른 스페이스), S1(story)
  const e1 = item({ id: 'e1', kindKey: 'epic' })
  const e2 = item({ id: 'e2', kindKey: 'epic', parentId: 'e1' })
  const e3 = item({ id: 'e3', kindKey: 'epic', parentId: 'e2' })
  const i1 = item({ id: 'i1', kindKey: 'initiative' })
  const e4 = item({ id: 'e4', kindKey: 'epic', spaceKey: 'T' })
  const s1 = item({ id: 's1', kindKey: 'story', parentId: 'e3' })
  const all = [e1, e2, e3, i1, e4, s1]
  it('자기 자신과 자손(parentId 사슬)은 뺀다 — e1 의 후보에 e2·e3 없음', () => {
    expect(parentCandidates({ item: e1, items: all }).map((entry) => entry.id)).toEqual(['i1'])
  })
  it('종류 규칙 — e3(epic) 의 후보 = epic 을 받는 epic·initiative 중 자손 아닌 것, 다른 스페이스 제외', () => {
    expect(parentCandidates({ item: e3, items: all }).map((entry) => entry.id)).toEqual(['e1', 'e2', 'i1'])
  })
  it('story 의 후보 = story 를 받는 epic 만', () => {
    expect(parentCandidates({ item: s1, items: all }).map((entry) => entry.id)).toEqual(['e1', 'e2', 'e3'])
  })
})

describe('C2 빈 이유 · 검색', () => {
  it('받는 종류 이름 — 스페이스 종류 정의 순서', () => {
    expect(acceptingKinds({ kindKey: 'epic', kinds: KINDS })).toEqual(['Initiative', 'Epic'])
    expect(emptyReason({ kind: kind('story'), kinds: KINDS })).toBe('이 종류(Story)를 자식으로 받는 작업이 받아 둔 목록에 없습니다 — 받는 종류: Epic')
  })
  it('받는 종류가 없으면 「받는 종류 없음」', () => {
    expect(emptyReason({ kind: kind('initiative'), kinds: KINDS })).toContain('이 종류(Initiative)')
    expect(emptyReason({ kind: kind('initiative'), kinds: KINDS })).toContain('받는 종류 없음')
  })
  it('검색은 키·제목 글 거름(대소문자 무시)', () => {
    const rows = [item({ id: 'a', kindKey: 'epic', title: 'Payments' }), item({ id: 'b', kindKey: 'epic', title: '환불' })]
    expect(filterParents({ candidates: rows, query: 'pay' }).map((entry) => entry.id)).toEqual(['a'])
    expect(filterParents({ candidates: rows, query: 'S-B' }).map((entry) => entry.id)).toEqual(['b'])
    expect(filterParents({ candidates: rows, query: '  ' })).toHaveLength(2)
  })
})

describe('C8 nextHistory (상태 표 H1–H6 의 이력 계산)', () => {
  it('H1 처음 = [A]·0 · H2 다른 것 = 끝에 붙음 · H3/H4 가던 위치면 위치만 · H5 뒤 위치에서 새로 = 앞쪽 잘림', () => {
    const h1 = nextHistory({ history: { entries: [], index: -1 }, selected: 'A', going: null })
    expect(h1).toEqual({ entries: ['A'], index: 0 })
    const h2 = nextHistory({ history: h1, selected: 'B', going: null })
    expect(h2).toEqual({ entries: ['A', 'B'], index: 1 })
    const h3 = nextHistory({ history: h2, selected: 'A', going: 0 })
    expect(h3).toEqual({ entries: ['A', 'B'], index: 0 })
    const h4 = nextHistory({ history: h3, selected: 'B', going: 1 })
    expect(h4).toEqual({ entries: ['A', 'B'], index: 1 })
    const h5 = nextHistory({ history: h3, selected: 'C', going: null })
    expect(h5).toEqual({ entries: ['A', 'C'], index: 1 })
  })
  it('같은 것을 다시 고르면 그대로 · ← 없이 이전 것을 다시 고르면(H6 상세 밖) 끝에 붙는다', () => {
    const h = { entries: ['A', 'B'], index: 1 }
    expect(nextHistory({ history: h, selected: 'B', going: null })).toBe(h)
    expect(nextHistory({ history: h, selected: 'A', going: null })).toEqual({ entries: ['A', 'B', 'A'], index: 2 })
  })
})
