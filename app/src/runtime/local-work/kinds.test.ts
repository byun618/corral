// LIFE-897 C1·C2·C4ⓐ~ⓓ — 로컬 기본 종류(체크포인트 추가·버그 아래 작업)와 이전 V2 를 실제 SQLite 파일 위에서 본다. 기대값은 리터럴(제품 상수를 참조하지 않는다).
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { WorkItem } from '../../shared/work.js'
import { openLocalDb, type LocalDb } from './db.js'
import { LOCAL_MIGRATIONS } from './schema.js'
import { LocalWorkStore } from './store.js'

const dirs: string[] = []
const dbs: LocalDb[] = []
afterEach(() => {
  for (const opened of dbs.splice(0)) if (opened.db.isOpen) opened.db.close()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function tempFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l897-'))
  dirs.push(dir)
  return path.join(dir, 'corral-local.sqlite')
}

/** `upTo` — 그 판까지만 올린다(LIFE-862 가 V3 를 더해 V2 시험은 V2 까지만 연다). 없으면 전부. */
function open({ file, v1Only = false, upTo }: { file: string; v1Only?: boolean; upTo?: number }): { db: LocalDb; store: LocalWorkStore } {
  const db = openLocalDb({ file, migrations: v1Only ? LOCAL_MIGRATIONS.slice(0, 1) : LOCAL_MIGRATIONS.slice(0, upTo ?? LOCAL_MIGRATIONS.length) })
  dbs.push(db)
  return { db, store: new LocalWorkStore({ db: db.db, deviceId: db.deviceId }) }
}

function rows({ db, sql, params = [] }: { db: DatabaseSync; sql: string; params?: string[] }): Record<string, unknown>[] {
  return db.prepare(sql).all(...params)
}

function space({ store, prefix }: { store: LocalWorkStore; prefix: string }): string {
  const inserted = store.insertSpace({ prefix, name: `${prefix} space` })
  if (!inserted.ok) throw new Error(inserted.error.message)
  return inserted.space.key
}

function create({ store, input }: { store: LocalWorkStore; input: { spaceKey: string; kindKey: string; parentId?: string | null } }): WorkItem {
  const outcome = store.answer({ call: { op: 'createItem', spaceKey: input.spaceKey, parentId: input.parentId ?? null, kindKey: input.kindKey, title: input.kindKey }, writeId: null })
  if (!outcome.ok) throw new Error(`createItem: ${outcome.error.message}`)
  if (outcome.result.op !== 'createItem') throw new Error(outcome.result.op)
  return outcome.result.item
}

const NEW_KINDS = [
  { key: 'epic', label: '에픽', childKinds: ['task', 'bug', 'checkpoint'] },
  { key: 'checkpoint', label: '체크포인트', childKinds: ['task', 'bug'] },
  { key: 'task', label: '작업', childKinds: [] },
  { key: 'bug', label: '버그', childKinds: ['task'] },
]
const NEW_KIND_ROWS = [
  { key: 'epic', label: '에픽', child_kinds: '["task","bug","checkpoint"]', position: 0 },
  { key: 'checkpoint', label: '체크포인트', child_kinds: '["task","bug"]', position: 1 },
  { key: 'task', label: '작업', child_kinds: '[]', position: 2 },
  { key: 'bug', label: '버그', child_kinds: '["task"]', position: 3 },
]
const KIND_ROWS_SQL = 'SELECT key, label, child_kinds, position FROM kinds WHERE space_id = ? ORDER BY position'
const ALLOWED = new Set(['epic>task', 'epic>bug', 'epic>checkpoint', 'checkpoint>task', 'checkpoint>bug', 'bug>task'])
const KINDS = ['epic', 'checkpoint', 'task', 'bug']
const LABELS: Record<string, string> = { epic: '에픽', checkpoint: '체크포인트', task: '작업', bug: '버그' }

describe('LIFE-897 C1 새 스페이스 종류', () => {
  it('listStatuses kinds 와 DB kinds 행이 종류 표와 순서·라벨·childKinds 까지 같다', () => {
    const { db, store } = open({ file: tempFile() })
    const spaceKey = space({ store, prefix: 'DEMO' })
    const outcome = store.answer({ call: { op: 'listStatuses', spaceKey }, writeId: null })
    expect(outcome).toMatchObject({ ok: true })
    if (!outcome.ok || outcome.result.op !== 'listStatuses') throw new Error('listStatuses')
    expect(outcome.result.kinds).toEqual(NEW_KINDS)
    expect(rows({ db: db.db, sql: KIND_ROWS_SQL, params: [spaceKey] })).toEqual(NEW_KIND_ROWS)
  })
})

describe('LIFE-897 C2 부모 규칙 행렬 — 16쌍 × createItem·setParent', () => {
  it('허용 쌍만 성공, 나머지는 rejected 와 그 문구 · 부모 없는 만들기는 4종 모두 성공', () => {
    const { store } = open({ file: tempFile() })
    const spaceKey = space({ store, prefix: 'DEMO' })
    for (const kindKey of KINDS) expect(create({ store, input: { spaceKey, kindKey } }).parentId).toBeNull()
    for (const parentKind of KINDS) {
      for (const childKind of KINDS) {
        const pair = `${parentKind}>${childKind}`
        const parent = create({ store, input: { spaceKey, kindKey: parentKind } })
        const made = store.answer({ call: { op: 'createItem', spaceKey, parentId: parent.id, kindKey: childKind, title: pair }, writeId: null })
        const loose = create({ store, input: { spaceKey, kindKey: childKind } })
        const moved = store.answer({ call: { op: 'setParent', itemId: loose.id, spaceKey, parentId: parent.id, ifVersion: null }, writeId: null })
        if (ALLOWED.has(pair)) {
          expect(made, pair).toMatchObject({ ok: true, result: { op: 'createItem', item: { parentId: parent.id, kind: { key: childKind } } } })
          expect(moved, pair).toMatchObject({ ok: true })
        } else {
          expect(made, pair).toMatchObject({ ok: false, error: { kind: 'rejected', message: `${LABELS[parentKind]} 아래에는 ${LABELS[childKind]} 를 만들 수 없습니다.` } })
          expect(moved, pair).toMatchObject({ ok: false, error: { kind: 'rejected', message: '이 종류 아래에는 옮길 수 없습니다.' } })
        }
      }
    }
    expect(ALLOWED.size).toBe(6)
  })
})

/** V1 시절 기본 종류 행 — 스페이스의 kinds 를 지우고 이 행들로 다시 넣는다(id 는 리터럴). `change` 로 한 칸만 바꾼 변종을 만든다. */
type KindRow = { id: string; key: string; label: string; childKinds: string; position: number }
function oldKindRows(spaceKey: string): KindRow[] {
  return [
    { id: `${spaceKey}-epic`, key: 'epic', label: '에픽', childKinds: '["task","bug"]', position: 0 },
    { id: `${spaceKey}-task`, key: 'task', label: '작업', childKinds: '[]', position: 1 },
    { id: `${spaceKey}-bug`, key: 'bug', label: '버그', childKinds: '[]', position: 2 },
  ]
}
function plantKinds({ db, spaceKey, kinds }: { db: DatabaseSync; spaceKey: string; kinds: KindRow[] }): void {
  db.prepare('DELETE FROM kinds WHERE space_id = ?').run(spaceKey)
  for (const kind of kinds) db.prepare('INSERT INTO kinds (id, space_id, key, label, child_kinds, position) VALUES (?, ?, ?, ?, ?, ?)').run(kind.id, spaceKey, kind.key, kind.label, kind.childKinds, kind.position)
}
const ALL_KINDS_SQL = 'SELECT id, space_id, key, label, child_kinds, position FROM kinds WHERE space_id = ? ORDER BY id'

/** V1 만으로 연 DB — 옛 기본값 스페이스(일감·부모 포함) + 한 축씩 다른 스페이스 4개. */
function v1Fixture(file: string): { oldSpace: string; variants: Record<string, string> } {
  const { db, store } = open({ file, v1Only: true })
  expect(rows({ db: db.db, sql: 'PRAGMA user_version' })[0]?.user_version).toBe(1)
  // 지금 저장소 코드는 V3 보관 칸(LIFE-862)을 읽는다 — 심는 동안만 그 칸을 붙였다가 닫기 전에 떼어 V1 모양으로 되돌린다.
  db.db.exec('ALTER TABLE items ADD COLUMN archived_at TEXT; ALTER TABLE spaces ADD COLUMN archived_at TEXT')
  const oldSpace = space({ store, prefix: 'OLD' })
  plantKinds({ db: db.db, spaceKey: oldSpace, kinds: oldKindRows(oldSpace) })
  const epic = create({ store, input: { spaceKey: oldSpace, kindKey: 'epic' } })
  create({ store, input: { spaceKey: oldSpace, kindKey: 'task', parentId: epic.id } })
  create({ store, input: { spaceKey: oldSpace, kindKey: 'bug', parentId: epic.id } })
  const loose = create({ store, input: { spaceKey: oldSpace, kindKey: 'task' } })
  expect(store.answer({ call: { op: 'changeStatus', itemId: loose.id, statusKey: 'in_progress', ifVersion: null }, writeId: null })).toMatchObject({ ok: true })
  const change = ({ spaceKey, edit }: { spaceKey: string; edit: (kinds: KindRow[]) => KindRow[] }): void => plantKinds({ db: db.db, spaceKey, kinds: edit(oldKindRows(spaceKey)) })
  const variants: Record<string, string> = { label: space({ store, prefix: 'LBL' }), childKinds: space({ store, prefix: 'CHD' }), position: space({ store, prefix: 'POS' }), extraRow: space({ store, prefix: 'EXT' }), key: space({ store, prefix: 'KEY' }) }
  change({ spaceKey: variants.label ?? '', edit: (kinds) => kinds.map((kind) => (kind.key === 'task' ? { ...kind, label: '할 일' } : kind)) })
  change({ spaceKey: variants.childKinds ?? '', edit: (kinds) => kinds.map((kind) => (kind.key === 'epic' ? { ...kind, childKinds: '["task"]' } : kind)) })
  change({ spaceKey: variants.position ?? '', edit: (kinds) => kinds.map((kind) => (kind.key === 'bug' ? { ...kind, position: 3 } : kind)) })
  change({ spaceKey: variants.extraRow ?? '', edit: (kinds) => [...kinds, { id: `${variants.extraRow}-story`, key: 'story', label: '스토리', childKinds: '[]', position: 3 }] })
  change({ spaceKey: variants.key ?? '', edit: (kinds) => kinds.map((kind) => (kind.key === 'bug' ? { ...kind, key: 'defect' } : kind)) })
  db.db.exec('ALTER TABLE items DROP COLUMN archived_at; ALTER TABLE spaces DROP COLUMN archived_at')
  db.db.close()
  return { oldSpace, variants }
}

function snapshot({ db, spaceKeys }: { db: DatabaseSync; spaceKeys: string[] }) {
  return {
    items: rows({ db, sql: 'SELECT * FROM items ORDER BY id' }),
    spaces: rows({ db, sql: 'SELECT id, prefix, next_number FROM spaces ORDER BY id' }),
    changes: rows({ db, sql: 'SELECT COUNT(*) AS n FROM changes' }),
    statuses: rows({ db, sql: 'SELECT * FROM statuses ORDER BY id' }),
    kinds: Object.fromEntries(spaceKeys.map((spaceKey) => [spaceKey, rows({ db, sql: ALL_KINDS_SQL, params: [spaceKey] })])),
  }
}

describe('LIFE-897 C4 이전 V2 — 옛 기본값 그대로인 스페이스만 올린다', () => {
  it('ⓐⓑ V1 DB 를 V2 로 열면 user_version 2, 옛 기본값 스페이스만 새 4행(기존 3행 id 유지), 일감·번호·변경 기록 수는 그대로, 한 축씩 다른 스페이스 다섯은 바이트 동일', () => {
    const file = tempFile()
    const { oldSpace, variants } = v1Fixture(file)
    const variantKeys = Object.values(variants)
    const raw = new DatabaseSync(file)
    const before = snapshot({ db: raw, spaceKeys: [oldSpace, ...variantKeys] })
    raw.close()
    expect(before.items).toHaveLength(4)
    expect(before.items.filter((item) => item.parent_id !== null)).toHaveLength(2)
    expect(Number(before.changes[0]?.n)).toBeGreaterThan(0)

    const { db } = open({ file, upTo: 2 })
    expect(rows({ db: db.db, sql: 'PRAGMA user_version' })[0]?.user_version).toBe(2)
    expect(rows({ db: db.db, sql: KIND_ROWS_SQL, params: [oldSpace] })).toEqual(NEW_KIND_ROWS)
    const upgraded = rows({ db: db.db, sql: 'SELECT id, key FROM kinds WHERE space_id = ? ORDER BY position', params: [oldSpace] })
    expect(upgraded.filter((kind) => kind.key !== 'checkpoint')).toEqual([{ id: `${oldSpace}-epic`, key: 'epic' }, { id: `${oldSpace}-task`, key: 'task' }, { id: `${oldSpace}-bug`, key: 'bug' }])
    expect(upgraded.find((kind) => kind.key === 'checkpoint')?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)

    const after = snapshot({ db: db.db, spaceKeys: [oldSpace, ...variantKeys] })
    expect(after.items).toEqual(before.items)
    expect(after.spaces).toEqual(before.spaces)
    expect(after.changes).toEqual(before.changes)
    expect(after.statuses).toEqual(before.statuses)
    expect(after.kinds[variants.label ?? '']).toEqual(before.kinds[variants.label ?? ''])
    expect(after.kinds[variants.childKinds ?? '']).toEqual(before.kinds[variants.childKinds ?? ''])
    expect(after.kinds[variants.position ?? '']).toEqual(before.kinds[variants.position ?? ''])
    expect(after.kinds[variants.extraRow ?? '']).toEqual(before.kinds[variants.extraRow ?? ''])
    expect(after.kinds[variants.key ?? '']).toEqual(before.kinds[variants.key ?? ''])
  })

  it('ⓑ 한 축씩 다른 스페이스는 각자 따로 봐도 그대로 — 라벨', () => expectUntouched('label'))
  it('ⓑ 한 축씩 다른 스페이스는 각자 따로 봐도 그대로 — child_kinds', () => expectUntouched('childKinds'))
  it('ⓑ 한 축씩 다른 스페이스는 각자 따로 봐도 그대로 — position', () => expectUntouched('position'))
  it('ⓑ 한 축씩 다른 스페이스는 각자 따로 봐도 그대로 — 행 하나 더', () => expectUntouched('extraRow'))
  it('ⓑ 한 축씩 다른 스페이스는 각자 따로 봐도 그대로 — 키', () => expectUntouched('key'))

  it('ⓕ V2 가 중간에 던지면 열기는 거절되고 user_version 1·kinds 3행·기존 id 그대로·checkpoint 0', () => {
    const file = tempFile()
    const v1 = open({ file, v1Only: true })
    // 심는 동안만 V3 보관 칸을 붙인다(v1Fixture 와 같은 까닭).
    v1.db.db.exec('ALTER TABLE items ADD COLUMN archived_at TEXT; ALTER TABLE spaces ADD COLUMN archived_at TEXT')
    const spaceKeys = [space({ store: v1.store, prefix: 'ONE' }), space({ store: v1.store, prefix: 'TWO' })]
    for (const spaceKey of spaceKeys) plantKinds({ db: v1.db.db, spaceKey, kinds: oldKindRows(spaceKey) })
    v1.db.db.exec('ALTER TABLE items DROP COLUMN archived_at; ALTER TABLE spaces DROP COLUMN archived_at')
    v1.db.db.close()
    const [first, second] = LOCAL_MIGRATIONS
    if (first === undefined || second === undefined) throw new Error('migrations')
    const failing = { up: (db: DatabaseSync) => { second.up(db); throw new Error('injected after V2') } }
    expect(() => openLocalDb({ file, migrations: [first, failing] })).toThrow(/injected after V2/)
    const raw = new DatabaseSync(file)
    try {
      expect(rows({ db: raw, sql: 'PRAGMA user_version' })[0]?.user_version).toBe(1)
      for (const spaceKey of spaceKeys) {
        expect(rows({ db: raw, sql: 'SELECT id, key, label, child_kinds, position FROM kinds WHERE space_id = ? ORDER BY position', params: [spaceKey] })).toEqual([
          { id: `${spaceKey}-epic`, key: 'epic', label: '에픽', child_kinds: '["task","bug"]', position: 0 },
          { id: `${spaceKey}-task`, key: 'task', label: '작업', child_kinds: '[]', position: 1 },
          { id: `${spaceKey}-bug`, key: 'bug', label: '버그', child_kinds: '[]', position: 2 },
        ])
      }
      expect(rows({ db: raw, sql: "SELECT COUNT(*) AS n FROM kinds WHERE key = 'checkpoint'" })[0]?.n).toBe(0)
    } finally {
      raw.close()
    }
  })

  it('ⓒ 다시 열기는 아무것도 바꾸지 않는다', () => {
    const file = tempFile()
    const { oldSpace, variants } = v1Fixture(file)
    const spaceKeys = [oldSpace, ...Object.values(variants)]
    const first = open({ file })
    const once = { ...snapshot({ db: first.db.db, spaceKeys }), version: rows({ db: first.db.db, sql: 'PRAGMA user_version' }) }
    first.db.db.close()
    const second = open({ file })
    expect({ ...snapshot({ db: second.db.db, spaceKeys }), version: rows({ db: second.db.db, sql: 'PRAGMA user_version' }) }).toEqual(once)
  })

  it('ⓓ 올라간 스페이스에서 버그 아래 작업·체크포인트 아래 버그 만들기 성공', () => {
    const file = tempFile()
    const { oldSpace } = v1Fixture(file)
    const { store } = open({ file })
    const checkpoint = create({ store, input: { spaceKey: oldSpace, kindKey: 'checkpoint' } })
    const bug = create({ store, input: { spaceKey: oldSpace, kindKey: 'bug', parentId: checkpoint.id } })
    const task = create({ store, input: { spaceKey: oldSpace, kindKey: 'task', parentId: bug.id } })
    expect([bug.parentId, task.parentId]).toEqual([checkpoint.id, bug.id])
    expect(task.key).toBe('OLD-7')
  })
})

/** 변종 하나의 kinds 행이 이전 전후 같은지 — 변이 시험(C4ⓔ)이 축마다 이 시험 하나를 깨뜨리게 따로 둔다. */
function expectUntouched(variant: string): void {
  const file = tempFile()
  const { variants } = v1Fixture(file)
  const spaceKey = variants[variant] ?? ''
  const raw = new DatabaseSync(file)
  const before = rows({ db: raw, sql: ALL_KINDS_SQL, params: [spaceKey] })
  raw.close()
  expect(before.length).toBeGreaterThanOrEqual(3)
  const { db } = open({ file })
  expect(rows({ db: db.db, sql: ALL_KINDS_SQL, params: [spaceKey] })).toEqual(before)
}
