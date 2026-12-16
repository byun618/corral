// CORR-30 C13·C14 — 리스트 보기 설정(정렬 방향·끈 열) 읽기와 정렬 방향. 옛 설정(칸 없음)은 오름·전부 보임, 다른 칸 영향 0.
import { describe, expect, it } from 'vitest'
import type { WorkItem, WorkStatus } from '../../shared/work.js'
import { DEFAULT_TASKS_PREFS, listPrefsOf, readTasksPrefs, rowsOf, sortRows, type SpaceData } from './tasks-model.js'
import { dueQuick } from './item-ops-model.js'

const STATUSES: WorkStatus[] = [{ key: 'todo', label: 'To Do', category: 'todo', order: 0, color: null }]
const item = (over: Partial<WorkItem> & { id: string; key: string }): WorkItem => ({
  bodyLock: null, doneAt: null, spaceKey: 's', title: over.key, body: null, kind: { key: 'task', label: 'Task', childKinds: [] }, statusKey: 'todo', category: 'todo', priority: null, dueAt: null,
  parentId: null, placement: 'board', rank: over.key, resolution: null, openBlockerCount: 0, openBlockers: [], updatedAt: '', version: null, relations: null, workLinks: [], ...over,
})
const data = (items: WorkItem[]): SpaceData => ({ connectionId: 'c', spaceKey: 's', spaceName: 'S', color: null, colorIndex: 1, statuses: STATUSES, kinds: [], items, nextCursor: null, truncated: false })

describe('C13·C14 리스트 설정 읽기', () => {
  it('옛 설정(칸 없음) = 칸 자체가 없고 기본값(오름·전부 보임)으로 읽힌다 — 다른 칸은 그대로', () => {
    const old = { view: 'list', sort: 'due', group: 'none' }
    const read = readTasksPrefs(old)
    expect('list' in read).toBe(false)
    expect(listPrefsOf(read)).toEqual({ sortDir: 'asc', hidden: [] })
    expect(read).toMatchObject({ view: 'list', sort: 'due', group: 'none' })
    expect(readTasksPrefs(undefined)).toEqual(DEFAULT_TASKS_PREFS)
  })
  it('저장한 방향·끈 열은 왕복한다 · 모르는 값은 오름 · 모르는 열은 버린다', () => {
    const prefs = { ...DEFAULT_TASKS_PREFS, list: { sortDir: 'desc' as const, hidden: ['status' as const, 'parent' as const] } }
    expect(readTasksPrefs(JSON.parse(JSON.stringify(prefs)))).toEqual({ ...prefs, list: { sortDir: 'desc', hidden: ['parent', 'status'] } })
    expect(readTasksPrefs({ list: { sortDir: 'up', hidden: ['status', 'nope', 3] } }).list).toEqual({ sortDir: 'asc', hidden: ['status'] })
  })
})

describe('C13 정렬 방향', () => {
  const rows = rowsOf([data([
    item({ id: '1', key: 'K-1', priority: 'low', dueAt: '2027-01-03T00:00:00.000Z' }),
    item({ id: '2', key: 'K-2', priority: 'high', dueAt: null }),
    item({ id: '3', key: 'K-10', priority: null, dueAt: '2027-01-01T00:00:00.000Z' }),
  ])])
  const keys = (sorted: typeof rows): string[] => sorted.map((row) => row.item.key)
  it('내림은 값 순서만 뒤집고 값 없는 행은 방향과 무관하게 끝', () => {
    expect(keys(sortRows({ rows, sort: 'priority' }))).toEqual(['K-2', 'K-1', 'K-10'])
    expect(keys(sortRows({ rows, sort: 'priority', dir: 'desc' }))).toEqual(['K-1', 'K-2', 'K-10'])
    expect(keys(sortRows({ rows, sort: 'due', dir: 'asc' }))).toEqual(['K-10', 'K-1', 'K-2'])
    expect(keys(sortRows({ rows, sort: 'due', dir: 'desc' }))).toEqual(['K-1', 'K-10', 'K-2'])
    expect(keys(sortRows({ rows, sort: 'key', dir: 'desc' }))).toEqual(['K-10', 'K-2', 'K-1'])
  })
  it('기본 순서(rank)는 방향이 없다', () => {
    expect(keys(sortRows({ rows, sort: 'rank', dir: 'desc' }))).toEqual(keys(sortRows({ rows, sort: 'rank' })))
  })
})

describe('C3 마감 빠른 값', () => {
  it('다음 주 월요일 — 월요일이면 7일 뒤, 일요일이면 다음 날', () => {
    const monday = new Date(2026, 11, 14, 10).getTime()
    const sunday = new Date(2026, 11, 20, 10).getTime()
    const day = (iso: string | null): string => (iso === null ? '' : `${new Date(iso).getMonth() + 1}/${new Date(iso).getDate()}`)
    expect(dueQuick(monday).map((entry) => day(entry.dueAt))).toEqual(['12/14', '12/15', '12/21'])
    expect(day(dueQuick(sunday)[2]?.dueAt ?? null)).toBe('12/21')
  })
})
