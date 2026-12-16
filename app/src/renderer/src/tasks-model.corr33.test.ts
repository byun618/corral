// CORR-33 C8 — 부모 필터 갈래(직계·아래 전체)의 영속 모양. 칸이 없는 옛 설정은 직계, 직계는 칸을 쓰지 않는다(옛 모양 그대로).
import { describe, expect, it } from 'vitest'
import type { WorkItem } from '../../shared/work.js'
import { NO_FILTERS, parentScopeOf, readTasksPrefs, withParentScope, type SpaceData } from './tasks-model.js'
import { progressData, shownData, type ServerResult, type ServerSpec } from './server-filter-model.js'

describe('CORR-33 부모 필터 갈래', () => {
  it('갈래 칸이 없는 옛 설정 → 직계(칸 없음 · 옛 모양 그대로)', () => {
    const prefs = readTasksPrefs({ filters: { parent: 'c1::x' } })
    expect(parentScopeOf(prefs.filters)).toBe('direct')
    expect('parentScope' in prefs.filters).toBe(false)
  })

  it('아래 전체는 저장·복원된다 · 부모 없이 남은 아래 전체·모르는 값은 직계', () => {
    expect(parentScopeOf(readTasksPrefs({ filters: { parent: 'c1::x', parentScope: 'subtree' } }).filters)).toBe('subtree')
    expect(readTasksPrefs({ filters: { parent: null, parentScope: 'subtree' } }).filters).toEqual(NO_FILTERS)
    expect(parentScopeOf(readTasksPrefs({ filters: { parent: 'c1::x', parentScope: 'deep' } }).filters)).toBe('direct')
  })

  it('withParentScope — 직계는 칸을 지우고, 부모가 없으면 아래 전체도 직계', () => {
    const on = withParentScope({ filters: { ...NO_FILTERS, parent: 'c1::x' }, scope: 'subtree' })
    expect(on.parentScope).toBe('subtree')
    expect('parentScope' in withParentScope({ filters: on, scope: 'direct' })).toBe(false)
    expect(withParentScope({ filters: NO_FILTERS, scope: 'subtree' })).toEqual(NO_FILTERS)
  })
})

describe('CORR-33 리뷰 r2 SC2-5·SC2-1 — 화면 자료', () => {
  const item = (id: string, parentId: string | null = null): WorkItem => ({
    id, key: `S-${id}`, bodyLock: null, doneAt: null, spaceKey: 'S', title: id, body: null, kind: { key: 'task', label: 'Task', childKinds: [] }, statusKey: 'todo', category: 'todo',
    priority: null, dueAt: null, parentId, placement: 'board', rank: id, resolution: null, openBlockerCount: 0, openBlockers: [], updatedAt: '', version: '1', relations: null, workLinks: [],
  })
  const space: SpaceData = { connectionId: 'c', spaceKey: 'S', spaceName: 'S', color: null, colorIndex: 1, statuses: [], kinds: [], items: [item('a'), item('b', 'a')], nextCursor: 'more', truncated: false }
  const spec = (filter: ServerSpec['filter'], key: string): ServerSpec => ({ uid: 'c::S', connectionId: 'c', spaceKey: 'S', filter, key })
  const ready = (key: string, items: WorkItem[]): ReadonlyMap<string, ServerResult> => new Map([['c::S', { key, phase: 'ready', items, partial: false }]])

  it('shownData — 결과 키가 지금 필터와 다르면 쓰지 않는다(받아 둔 목록)', () => {
    const results = ready('old', [item('z', 'a')])
    expect(shownData({ data: [space], results, specs: [spec({ text: 'new' }, 'new')] })).toEqual([space])
    expect(shownData({ data: [space], results, specs: [] })).toEqual([space])
    expect(shownData({ data: [space], results, specs: [spec({ text: 'old' }, 'old')] })[0]).toMatchObject({ items: [item('z', 'a')], nextCursor: null, truncated: false })
  })

  it('progressData — 본문 검색은 받아 둔 행 ∪ 결과(받아 둔 쪽 부분이면 부분) · 아래 전체는 결과 그대로 · 키가 다르면 받아 둔 목록', () => {
    const results = ready('k', [item('z', 'a'), item('b', 'a')])
    const text = progressData({ data: [space], results, specs: [spec({ text: 'z' }, 'k')] })[0]
    expect(text?.items.map((entry) => entry.id).sort()).toEqual(['a', 'b', 'z'])
    expect(text?.nextCursor).toBe('more')
    const tree = progressData({ data: [space], results, specs: [spec({ rootId: 'a' }, 'k')] })[0]
    expect(tree).toMatchObject({ nextCursor: null, truncated: false })
    expect(tree?.items.map((entry) => entry.id)).toEqual(['z', 'b'])
    expect(progressData({ data: [space], results, specs: [spec({ text: 'z' }, 'other')] })).toEqual([space])
    // 리뷰 r3 SC3-2 — 받아 둔 쪽이 커서 없이 잘렸으면(truncated) 결과가 끝까지 와도 진행은 부분.
    const cut: SpaceData = { ...space, nextCursor: null, truncated: true }
    expect(progressData({ data: [cut], results, specs: [spec({ text: 'z' }, 'k')] })[0]).toMatchObject({ nextCursor: null, truncated: true })
    expect(progressData({ data: [{ ...cut, truncated: false }], results, specs: [spec({ text: 'z' }, 'k')] })[0]).toMatchObject({ truncated: false })
  })
})
