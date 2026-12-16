// 종류 바꾸기 모델 (기준 C13 · C5 상세 활동 문구 · C9 LA 이력 문구) — 상세 hook 에 기대지 않는 순수 함수.
import { describe, expect, it } from 'vitest'
import type { WorkActivityRecord, WorkHistoryEntry, WorkKind } from '../../shared/work.js'
import { kindChangeCall, kindOptions } from './kind-change-model.js'
import { activityRows, describeChange } from './task-detail-model.js'

const KINDS: WorkKind[] = [
  { key: 'epic', label: '에픽', childKinds: ['task', 'bug', 'checkpoint'] },
  { key: 'checkpoint', label: '체크포인트', childKinds: ['task', 'bug'] },
  { key: 'task', label: '작업', childKinds: [] },
  { key: 'bug', label: '버그', childKinds: ['task'] },
]
const kind = (key: string): WorkKind => {
  const found = KINDS.find((entry) => entry.key === key)
  if (found === undefined) throw new Error(key)
  return found
}

describe('kindOptions (C13)', () => {
  it('부모·자식 없으면 전부 고를 수 있고 지금 종류만 표시', () => {
    expect(kindOptions({ item: { kind: kind('task') }, kinds: KINDS, parent: null, children: [] }).map((option) => [option.kind.key, option.current, option.blocked]))
      .toEqual([['epic', false, null], ['checkpoint', false, null], ['task', true, null], ['bug', false, null]])
  })
  it('부모 종류의 childKinds 밖은 「부모가 받지 않음」 · 받을 수 없는 자식은 그 키 목록', () => {
    const options = kindOptions({
      item: { kind: kind('checkpoint') }, kinds: KINDS, parent: { key: 'DEMO-1', kindKey: 'epic' },
      children: [{ key: 'DEMO-3', kind: kind('task') }, { key: 'DEMO-4', kind: kind('bug') }],
    })
    expect(options.map((option) => [option.kind.key, option.blocked])).toEqual([
      ['epic', '부모 DEMO-1(에픽)가 에픽 를 받지 않음'],
      ['checkpoint', null],
      ['task', '받을 수 없는 자식: DEMO-3, DEMO-4'],
      ['bug', '받을 수 없는 자식: DEMO-4'],
    ])
  })
  it('자식을 아직 못 받았거나(null) 부모 종류를 모르면 그쪽은 흐리지 않는다 — 출처가 권위', () => {
    const options = kindOptions({ item: { kind: kind('checkpoint') }, kinds: KINDS, parent: { key: 'X-1', kindKey: 'unknown' }, children: null })
    expect(options.every((option) => option.blocked === null)).toBe(true)
  })
  it('쓰기 연산 한 건 — 상세 밖에서도 같은 모양', () => {
    expect(kindChangeCall({ item: { id: 'i1' }, kindKey: 'bug', ifVersion: '4' })).toEqual({ op: 'changeKind', itemId: 'i1', kindKey: 'bug', ifVersion: '4' })
  })
})

describe('활동·이력 문구 (C5 · C9)', () => {
  const base = { id: 'a', connectionId: 'c', itemId: 'i1', at: 2000, writeId: 'w-1' }
  const history = (entry: Partial<WorkHistoryEntry>): WorkHistoryEntry => ({ id: 'h', at: new Date(1000).toISOString(), author: null, field: 'kind', from: '작업', to: '체크포인트', writeId: null, ...entry })

  it('corral 기록 「종류 → 새 이름」 · 같은 writeId 의 출처 kind 줄은 한 번만', () => {
    const record: WorkActivityRecord = { ...base, change: { field: 'kind', kindKey: 'checkpoint', kindLabel: '체크포인트' } }
    expect(describeChange({ change: record.change, statuses: [] })).toBe('종류 → 체크포인트')
    const rows = activityRows({ records: [record], history: [history({ writeId: 'w-1' })], comments: [], statuses: [], sourceName: '로컬' })
    expect(rows.filter((row) => row.kind === 'change').map((row) => (row.kind === 'change' ? row.text : ''))).toEqual(['종류 → 체크포인트'])
  })
  it('출처만 있는 kind 줄(로컬 CLI·LA) 문구 — 「종류: 전 → 뒤」, 한쪽이 없어도 깨지지 않는다', () => {
    const rows = activityRows({ records: [], history: [history({ id: 'h1' }), history({ id: 'h2', from: null, to: 'x' })], comments: [], statuses: [], sourceName: 'LA' })
    expect(rows.map((row) => (row.kind === 'change' ? row.text : ''))).toEqual(expect.arrayContaining(['종류: 작업 → 체크포인트', '종류 · x']))
  })
})
