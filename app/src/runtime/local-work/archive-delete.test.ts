// LIFE-862 C1·C3~C7 — 로컬 저장소의 보관·꺼내기·삭제·스페이스 수정을 실제 SQLite 파일 위에서 본다(모의 없음).
// 기대값은 리터럴, 거절은 오류 갈래와 사유 문구를 같이 단언한다. 「무변경」 은 모든 표의 행을 덤프해 전후를 견준다.
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { WorkCall, WorkItem, WorkResult, WorkSpace } from '../../shared/work.js'
import { openLocalDb, type LocalDb } from './db.js'
import { LOCAL_MIGRATIONS } from './schema.js'
import { LocalWorkStore, workLinkRow } from './store.js'

const dirs: string[] = []
const dbs: LocalDb[] = []
afterEach(() => {
  for (const opened of dbs.splice(0)) if (opened.db.isOpen) opened.db.close()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const TABLES = ['meta', 'spaces', 'statuses', 'kinds', 'items', 'relations', 'comments', 'changes', 'work_links']

function tempFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l862-'))
  dirs.push(dir)
  return path.join(dir, 'corral-local.sqlite')
}

function open({ file, upTo }: { file: string; upTo?: number }): { db: LocalDb; store: LocalWorkStore } {
  const db = openLocalDb({ file, migrations: LOCAL_MIGRATIONS.slice(0, upTo ?? LOCAL_MIGRATIONS.length) })
  dbs.push(db)
  return { db, store: new LocalWorkStore({ db: db.db, deviceId: db.deviceId }) }
}

function rows({ db, sql, params = [] }: { db: DatabaseSync; sql: string; params?: string[] }): Record<string, unknown>[] {
  return db.prepare(sql).all(...params)
}

/** 모든 표의 모든 행(정렬) — 「무변경」 대조용. */
function dump(db: DatabaseSync): Record<string, Record<string, unknown>[]> {
  return Object.fromEntries(TABLES.map((table) => [table, rows({ db, sql: `SELECT * FROM ${table} ORDER BY ${table === 'meta' ? 'key' : 'id'}` })]))
}

function count({ db, sql, params = [] }: { db: DatabaseSync; sql: string; params?: string[] }): number {
  return Number(rows({ db, sql, params })[0]?.n)
}

function answer({ store, call, writeId = null }: { store: LocalWorkStore; call: WorkCall; writeId?: string | null }) {
  return store.answer({ call, writeId })
}

function ok({ store, call, writeId = null }: { store: LocalWorkStore; call: WorkCall; writeId?: string | null }): WorkResult {
  const outcome = store.answer({ call, writeId })
  if (!outcome.ok) throw new Error(`${call.op}: ${outcome.error.kind} ${outcome.error.message}`)
  return outcome.result
}

function item(result: WorkResult): WorkItem {
  if (!('item' in result) || result.item === null) throw new Error(result.op)
  return result.item
}

function spaceOf(result: WorkResult): WorkSpace {
  if (!('space' in result)) throw new Error(result.op)
  return result.space
}

function space({ store, prefix }: { store: LocalWorkStore; prefix: string }): string {
  const inserted = store.insertSpace({ prefix, name: `${prefix} space` })
  if (!inserted.ok) throw new Error(inserted.error.message)
  return inserted.space.key
}

function create({ store, spaceKey, title, parentId = null, kindKey = 'task' }: { store: LocalWorkStore; spaceKey: string; title: string; parentId?: string | null; kindKey?: string }): WorkItem {
  return item(ok({ store, call: { op: 'createItem', spaceKey, parentId, kindKey, title } }))
}

function listKeys({ store, spaceKey, archived }: { store: LocalWorkStore; spaceKey: string; archived?: 'exclude' | 'only' | 'all' }): string[] {
  const result = ok({ store, call: archived === undefined ? { op: 'listItems', spaceKey, cursor: null } : { op: 'listItems', spaceKey, cursor: null, archived } })
  if (result.op !== 'listItems') throw new Error(result.op)
  return result.items.map((entry) => entry.key)
}

function spaceKeys({ store, archived }: { store: LocalWorkStore; archived?: 'exclude' | 'only' | 'all' }): string[] {
  const result = ok({ store, call: archived === undefined ? { op: 'listSpaces' } : { op: 'listSpaces', archived } })
  if (result.op !== 'listSpaces') throw new Error(result.op)
  return result.spaces.map((entry) => entry.keyPrefix ?? '?')
}

/**
 * 두 스페이스 무대 — DEMO: 에픽 DEMO-1 아래 작업 DEMO-2, 작업 DEMO-3(코멘트·작업 링크·상태 변경), 버그 DEMO-4. ALT: 작업 ALT-1.
 * 연결: DEMO-3 blocks DEMO-4 · DEMO-3 relates_to ALT-1(스페이스 넘김) · DEMO-1 relates_to ALT-1 · ALT-1 relates_to DEMO-2(다른 스페이스가 `from` — 스페이스 삭제가 양 방향을 지우는지).
 */
function stage({ store, db }: { store: LocalWorkStore; db: DatabaseSync }) {
  const demo = space({ store, prefix: 'DEMO' })
  const alt = space({ store, prefix: 'ALT' })
  const epic = create({ store, spaceKey: demo, title: '에픽', kindKey: 'epic' })
  const child = create({ store, spaceKey: demo, title: '자식', parentId: epic.id })
  const loose = create({ store, spaceKey: demo, title: '혼자', kindKey: 'task' })
  const bug = create({ store, spaceKey: demo, title: '버그', kindKey: 'bug' })
  const other = create({ store, spaceKey: alt, title: '다른 스페이스' })
  ok({ store, call: { op: 'addRelation', itemId: loose.id, kind: 'blocks', otherKey: 'DEMO-4' } })
  ok({ store, call: { op: 'addRelation', itemId: loose.id, kind: 'relates_to', otherKey: 'ALT-1' } })
  ok({ store, call: { op: 'addRelation', itemId: epic.id, kind: 'relates_to', otherKey: 'ALT-1' } })
  ok({ store, call: { op: 'addRelation', itemId: other.id, kind: 'relates_to', otherKey: 'DEMO-2' } })
  ok({ store, call: { op: 'addComment', itemId: loose.id, body: '코멘트 하나' } })
  ok({ store, call: { op: 'changeStatus', itemId: loose.id, statusKey: 'in_progress', ifVersion: null } })
  ok({ store, call: { op: 'saveWorkLink', itemId: loose.id, link: { kind: 'branch', name: 'feature/demo-3', repoRoot: null }, machine: 'test-mac', repo: 'demo' } })
  // 다른 기기가 남긴 링크(같은 일감) — 삭제가 기기와 상관없이 지우는지.
  const planted = workLinkRow({ link: { kind: 'branch', name: 'feature/demo-3', repoRoot: null }, machine: 'other-mac' })
  db.prepare('INSERT INTO work_links (id, item_id, identity, link, machine, repo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('planted-link', loose.id, planted.identity, planted.link, 'other-mac', null, '2026-01-01T00:00:00.000Z')
  return { demo, alt, epic, child, loose, bug, other }
}

describe('LIFE-862 C1 이전 V3', () => {
  /** V2 DB — 지금 저장소 코드로 심는 동안만 V3 칸을 붙였다가 떼어 V2 모양으로 닫는다. */
  function v2Database(file: string): Record<string, Record<string, unknown>[]> {
    const { db, store } = open({ file, upTo: 2 })
    db.db.exec('ALTER TABLE items ADD COLUMN archived_at TEXT; ALTER TABLE spaces ADD COLUMN archived_at TEXT')
    stage({ store, db: db.db })
    db.db.exec('ALTER TABLE items DROP COLUMN archived_at; ALTER TABLE spaces DROP COLUMN archived_at')
    expect(rows({ db: db.db, sql: 'PRAGMA user_version' })[0]?.user_version).toBe(2)
    const before = dump(db.db)
    db.db.close()
    return before
  }

  const columns = ({ db, table }: { db: DatabaseSync; table: string }): string[] => rows({ db, sql: `PRAGMA table_info(${table})` }).map((row) => String(row.name))

  it('ⓐ V2 DB 를 열면 user_version 3, 기존 행은 같은 값(새 칸 null)·같은 행 수 · ⓑ 다시 열기는 아무것도 안 바꾼다', () => {
    const file = tempFile()
    const before = v2Database(file)
    expect(before.spaces).toHaveLength(2)
    expect(before.items).toHaveLength(5)
    expect(before.relations).toHaveLength(4)
    expect(before.comments).toHaveLength(1)
    expect(before.work_links).toHaveLength(2)
    expect(before.items?.filter((row) => row.parent_id !== null)).toHaveLength(1)
    expect(before.changes?.length).toBeGreaterThan(0)
    const first = open({ file })
    expect(rows({ db: first.db.db, sql: 'PRAGMA user_version' })[0]?.user_version).toBe(3)
    const after = dump(first.db.db)
    for (const table of TABLES) {
      const expected = (before[table] ?? []).map((row) => (table === 'items' || table === 'spaces' ? { ...row, archived_at: null } : row))
      expect(after[table], table).toEqual(expected)
    }
    first.db.db.close()
    const second = open({ file })
    expect(rows({ db: second.db.db, sql: 'PRAGMA user_version' })[0]?.user_version).toBe(3)
    expect(dump(second.db.db)).toEqual(after)
  })

  it('ⓒ V3 가 중간에 던지면 열기는 거절되고 user_version 2·스키마(칸 없음)·행 그대로', () => {
    const file = tempFile()
    const before = v2Database(file)
    const [v1, v2, v3] = LOCAL_MIGRATIONS
    if (v1 === undefined || v2 === undefined || v3 === undefined) throw new Error('migrations')
    const failing = { up: (db: DatabaseSync) => { v3.up(db); throw new Error('injected after V3') } }
    expect(() => openLocalDb({ file, migrations: [v1, v2, failing] })).toThrow(/injected after V3/)
    const raw = new DatabaseSync(file)
    try {
      expect(rows({ db: raw, sql: 'PRAGMA user_version' })[0]?.user_version).toBe(2)
      expect(columns({ db: raw, table: 'items' })).not.toContain('archived_at')
      expect(columns({ db: raw, table: 'spaces' })).not.toContain('archived_at')
      expect(dump(raw)).toEqual(before)
    } finally {
      raw.close()
    }
  })

  it('ⓓ V1 DB 도 V3 까지 한 번에 오른다', () => {
    const file = tempFile()
    const v1 = open({ file, upTo: 1 })
    expect(rows({ db: v1.db.db, sql: 'PRAGMA user_version' })[0]?.user_version).toBe(1)
    v1.db.db.close()
    const opened = open({ file })
    expect(rows({ db: opened.db.db, sql: 'PRAGMA user_version' })[0]?.user_version).toBe(3)
    expect(columns({ db: opened.db.db, table: 'items' })).toContain('archived_at')
    expect(columns({ db: opened.db.db, table: 'spaces' })).toContain('archived_at')
    expect(rows({ db: opened.db.db, sql: "SELECT COUNT(*) AS n FROM kinds WHERE key = 'checkpoint'" })[0]?.n).toBe(0)
  })
})

describe('LIFE-862 C3 일감 보관·꺼내기', () => {
  it('ⓐ 기본 읽기 전부에서 빠지고 단건·키로 찾기는 보관 표시와 함께 · ⓑ 보관만 읽기에 그 일감만 · ⓒ 꺼내면 같은 자리 · ⓓ 이력 한 줄씩', () => {
    const { db, store } = open({ file: tempFile() })
    const { demo, loose } = stage({ store, db: db.db })
    ok({ store, call: { op: 'setPlacement', itemId: loose.id, placement: 'backlog', ifVersion: null } })
    const placed = item(ok({ store, call: { op: 'getItem', itemId: loose.id } }))
    const openBefore = ok({ store, call: { op: 'listSpaces' } })
    expect(openBefore.op === 'listSpaces' ? openBefore.spaces.find((entry) => entry.key === demo)?.openCount : null).toBe(4)

    const archived = item(ok({ store, call: { op: 'archiveItem', itemId: loose.id }, writeId: 'w-archive' }))
    expect(archived).toMatchObject({ key: 'DEMO-3', archived: true })
    expect(listKeys({ store, spaceKey: demo })).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-4'])
    expect(store.filterItems({ spaceKey: demo, cursor: null, query: '혼자' })).toMatchObject({ ok: true, result: { items: [] } })
    const opened = ok({ store, call: { op: 'listSpaces' } })
    expect(opened.op === 'listSpaces' ? opened.spaces.find((entry) => entry.key === demo)?.openCount : null).toBe(3)
    expect(item(ok({ store, call: { op: 'getItem', itemId: loose.id } }))).toMatchObject({ key: 'DEMO-3', archived: true })
    expect(item(ok({ store, call: { op: 'findByKey', key: 'demo-3' } }))).toMatchObject({ id: loose.id, archived: true })
    expect(listKeys({ store, spaceKey: demo, archived: 'only' })).toEqual(['DEMO-3'])
    expect(listKeys({ store, spaceKey: demo, archived: 'all' })).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-3', 'DEMO-4'])
    expect(store.filterItems({ spaceKey: demo, cursor: null, query: '혼자', archived: 'only' })).toMatchObject({ ok: true, result: { items: [{ key: 'DEMO-3' }] } })

    const back = item(ok({ store, call: { op: 'unarchiveItem', itemId: loose.id }, writeId: 'w-unarchive' }))
    expect(back.archived).toBeUndefined()
    expect(listKeys({ store, spaceKey: demo })).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-3', 'DEMO-4'])
    expect({ rank: back.rank, placement: back.placement, statusKey: back.statusKey, parentId: back.parentId }).toEqual({ rank: placed.rank, placement: 'backlog', statusKey: 'in_progress', parentId: null })
    expect(listKeys({ store, spaceKey: demo, archived: 'only' })).toEqual([])
    const history = ok({ store, call: { op: 'listHistory', itemId: loose.id } })
    const lines = history.op === 'listHistory' ? history.entries.filter((entry) => entry.field === 'archive') : []
    expect(lines.map((entry) => ({ from: entry.from, to: entry.to, writeId: entry.writeId }))).toEqual([
      { from: null, to: '보관함', writeId: 'w-archive' },
      { from: '보관함', to: null, writeId: 'w-unarchive' },
    ])
  })

  it('ⓔ 자식이 있는 부모를 보관해도 자식은 기본 읽기에 그대로, parent 는 그 부모', () => {
    const { db, store } = open({ file: tempFile() })
    const { demo, epic, child } = stage({ store, db: db.db })
    ok({ store, call: { op: 'archiveItem', itemId: epic.id } })
    expect(listKeys({ store, spaceKey: demo })).toEqual(['DEMO-2', 'DEMO-3', 'DEMO-4'])
    expect(item(ok({ store, call: { op: 'getItem', itemId: child.id } })).parentId).toBe(epic.id)
    expect(listKeys({ store, spaceKey: demo }).includes('DEMO-2')).toBe(true)
    // 보관된 자식은 자식 목록에서 빠진다(기본 읽기).
    ok({ store, call: { op: 'unarchiveItem', itemId: epic.id } })
    ok({ store, call: { op: 'archiveItem', itemId: child.id } })
    expect(ok({ store, call: { op: 'listChildren', itemId: epic.id } })).toMatchObject({ op: 'listChildren', items: [] })
  })

  it('ⓕ 겹친 보관·안 보관된 꺼내기는 거절(사유), 행 무변경', () => {
    const { db, store } = open({ file: tempFile() })
    const { loose, bug } = stage({ store, db: db.db })
    ok({ store, call: { op: 'archiveItem', itemId: loose.id } })
    const before = dump(db.db)
    expect(answer({ store, call: { op: 'archiveItem', itemId: loose.id } })).toEqual({ ok: false, error: { kind: 'rejected', message: 'DEMO-3 은(는) 이미 보관된 작업입니다.', status: null } })
    expect(answer({ store, call: { op: 'unarchiveItem', itemId: bug.id } })).toEqual({ ok: false, error: { kind: 'rejected', message: 'DEMO-4 은(는) 보관된 작업이 아닙니다.', status: null } })
    expect(answer({ store, call: { op: 'archiveItem', itemId: 'no-such-item' } })).toEqual({ ok: false, error: { kind: 'rejected', message: '없는 작업입니다.', status: null } })
    expect(dump(db.db)).toEqual(before)
  })
})

describe('LIFE-862 C4 일감 삭제', () => {
  it('ⓐ 딸린 행이 한 트랜잭션에서 사라지고 FK·무결성 검사 통과 · ⓑ 상대 일감 이력에 연결 제거 줄 · 다른 행은 그대로', () => {
    const { db, store } = open({ file: tempFile() })
    const { loose, bug, other, epic } = stage({ store, db: db.db })
    const before = dump(db.db)
    expect(count({ db: db.db, sql: 'SELECT COUNT(*) AS n FROM work_links WHERE item_id = ?', params: [loose.id] })).toBe(2)
    const result = ok({ store, call: { op: 'deleteItem', itemId: loose.id, confirmKey: 'demo-3' }, writeId: 'w-delete' })
    expect(result).toEqual({ op: 'deleteItem', itemId: loose.id, key: 'DEMO-3' })
    for (const sql of ['SELECT COUNT(*) AS n FROM items WHERE id = ?', 'SELECT COUNT(*) AS n FROM comments WHERE item_id = ?', 'SELECT COUNT(*) AS n FROM changes WHERE item_id = ?', 'SELECT COUNT(*) AS n FROM work_links WHERE item_id = ?']) {
      expect(count({ db: db.db, sql, params: [loose.id] }), sql).toBe(0)
    }
    expect(count({ db: db.db, sql: 'SELECT COUNT(*) AS n FROM relations WHERE from_id = ? OR to_id = ?', params: [loose.id, loose.id] })).toBe(0)
    expect(rows({ db: db.db, sql: 'PRAGMA foreign_key_check' })).toEqual([])
    expect(rows({ db: db.db, sql: 'PRAGMA integrity_check' })).toEqual([{ integrity_check: 'ok' }])
    const relationLines = (itemId: string) => {
      const history = ok({ store, call: { op: 'listHistory', itemId } })
      return history.op === 'listHistory' ? history.entries.filter((entry) => entry.field === 'relation').map((entry) => ({ from: entry.from, to: entry.to, writeId: entry.writeId })) : []
    }
    expect(relationLines(bug.id).at(-1)).toEqual({ from: 'is_blocked_by DEMO-3', to: null, writeId: 'w-delete' })
    expect(relationLines(other.id).at(-1)).toEqual({ from: 'relates_to DEMO-3', to: null, writeId: 'w-delete' })
    expect(item(ok({ store, call: { op: 'getItem', itemId: bug.id } })).relations).toEqual([])
    expect(item(ok({ store, call: { op: 'getItem', itemId: other.id } })).relations?.map((relation) => relation.other.key)).toEqual(['DEMO-1', 'DEMO-2'])
    // 지운 일감 몫이 아닌 행은 그대로(상대 이력에 더한 두 줄과 meta 순번 말고).
    const after = dump(db.db)
    expect(after.items).toEqual(before.items?.filter((row) => row.id !== loose.id))
    expect(after.spaces).toEqual(before.spaces)
    expect(after.changes?.filter((row) => row.write_id !== 'w-delete')).toEqual(before.changes?.filter((row) => row.item_id !== loose.id))
    expect(after.relations).toEqual(before.relations?.filter((row) => row.from_id !== loose.id && row.to_id !== loose.id))
    expect(item(ok({ store, call: { op: 'getItem', itemId: epic.id } })).key).toBe('DEMO-1')
    expect(answer({ store, call: { op: 'getItem', itemId: loose.id } })).toEqual({ ok: false, error: { kind: 'rejected', message: '없는 작업입니다.', status: null } })
    expect(ok({ store, call: { op: 'findByKey', key: 'DEMO-3' } })).toEqual({ op: 'findByKey', item: null })
  })

  it('ⓒ 자식이 있으면 거절(자식 수) — 보관된 자식도 센다, 모든 표 무변경', () => {
    const { db, store } = open({ file: tempFile() })
    const { demo, epic, child } = stage({ store, db: db.db })
    create({ store, spaceKey: demo, title: '둘째 자식', parentId: epic.id })
    ok({ store, call: { op: 'archiveItem', itemId: child.id } })
    const before = dump(db.db)
    expect(answer({ store, call: { op: 'deleteItem', itemId: epic.id, confirmKey: 'DEMO-1' } })).toEqual({ ok: false, error: { kind: 'rejected', message: '하위 작업 2개를 먼저 옮기거나 지우세요 — DEMO-1 을(를) 지우지 않았습니다.', status: null } })
    expect(dump(db.db)).toEqual(before)
  })

  it('ⓓ 확인 키가 다르거나 비면 거절, 무변경', () => {
    const { db, store } = open({ file: tempFile() })
    const { loose } = stage({ store, db: db.db })
    const before = dump(db.db)
    expect(answer({ store, call: { op: 'deleteItem', itemId: loose.id, confirmKey: 'DEMO-4' } })).toEqual({ ok: false, error: { kind: 'rejected', message: '확인 키가 지울 작업의 키(DEMO-3)와 다릅니다 — 아무것도 지우지 않았습니다.', status: null } })
    expect(answer({ store, call: { op: 'deleteItem', itemId: loose.id, confirmKey: ' ' } })).toEqual({ ok: false, error: { kind: 'rejected', message: '확인 키가 지울 작업의 키(DEMO-3)와 다릅니다 — 아무것도 지우지 않았습니다.', status: null } })
    expect(dump(db.db)).toEqual(before)
  })

  it('ⓔ 보관된 일감도 지운다 · ⓕ 지운 뒤 새 일감은 다음 번호(지운 번호를 다시 쓰지 않음)', () => {
    const { db, store } = open({ file: tempFile() })
    const { demo, bug } = stage({ store, db: db.db })
    ok({ store, call: { op: 'archiveItem', itemId: bug.id } })
    expect(ok({ store, call: { op: 'deleteItem', itemId: bug.id, confirmKey: 'DEMO-4' } })).toEqual({ op: 'deleteItem', itemId: bug.id, key: 'DEMO-4' })
    expect(listKeys({ store, spaceKey: demo, archived: 'all' })).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-3'])
    expect(create({ store, spaceKey: demo, title: '새 일감' }).key).toBe('DEMO-5')
  })

  it('ⓖ 트랜잭션 중간 실패(표마다 주입) 시 무변경', () => {
    const { db, store } = open({ file: tempFile() })
    const { loose } = stage({ store, db: db.db })
    const before = dump(db.db)
    for (const table of ['relations', 'comments', 'changes', 'work_links', 'items']) {
      store.beforeRemove = (name) => { if (name === table) throw new Error(`injected before ${table}`) }
      const outcome = answer({ store, call: { op: 'deleteItem', itemId: loose.id, confirmKey: 'DEMO-3' } })
      expect(outcome, table).toMatchObject({ ok: false, error: { kind: 'local_write' } })
      expect(dump(db.db), table).toEqual(before)
    }
    // 상대 이력 줄을 쓰는 중 실패도 같다.
    store.beforeRemove = null
    store.beforeChange = () => { throw new Error('injected history') }
    expect(answer({ store, call: { op: 'deleteItem', itemId: loose.id, confirmKey: 'DEMO-3' } })).toMatchObject({ ok: false, error: { kind: 'local_write' } })
    expect(dump(db.db)).toEqual(before)
  })
})

describe('LIFE-862 C5 스페이스 수정', () => {
  it('ⓐ 이름·설명이 목록에 반영, 일감 키·접두사·스페이스 키 무변경 · ⓑ 빈 이름·상한 초과 거절', () => {
    const { db, store } = open({ file: tempFile() })
    const { demo } = stage({ store, db: db.db })
    const updated = spaceOf(ok({ store, call: { op: 'updateSpace', spaceKey: demo, name: '  새 이름  ', description: '설명 글' } }))
    expect(updated).toMatchObject({ key: demo, name: '새 이름', description: '설명 글', keyPrefix: 'DEMO' })
    const listed = ok({ store, call: { op: 'listSpaces' } })
    expect(listed.op === 'listSpaces' ? listed.spaces.map((entry) => ({ key: entry.key, name: entry.name, description: entry.description, keyPrefix: entry.keyPrefix })) : null).toEqual([
      { key: demo, name: '새 이름', description: '설명 글', keyPrefix: 'DEMO' },
      { key: expect.any(String), name: 'ALT space', description: null, keyPrefix: 'ALT' },
    ])
    expect(listKeys({ store, spaceKey: demo })).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-3', 'DEMO-4'])
    expect(spaceOf(ok({ store, call: { op: 'updateSpace', spaceKey: demo, description: null } })).description).toBeNull()
    const before = dump(db.db)
    expect(answer({ store, call: { op: 'updateSpace', spaceKey: demo, name: '   ' } })).toEqual({ ok: false, error: { kind: 'rejected', message: '스페이스 이름을 1~200자로 쓰세요.', status: null } })
    expect(answer({ store, call: { op: 'updateSpace', spaceKey: demo, name: 'x'.repeat(201) } })).toEqual({ ok: false, error: { kind: 'rejected', message: '스페이스 이름을 1~200자로 쓰세요.', status: null } })
    expect(answer({ store, call: { op: 'updateSpace', spaceKey: demo, description: 'x'.repeat(1001) } })).toEqual({ ok: false, error: { kind: 'rejected', message: '스페이스 설명은 1000자까지 씁니다.', status: null } })
    expect(answer({ store, call: { op: 'updateSpace', spaceKey: 'no-such-space', name: 'x' } })).toEqual({ ok: false, error: { kind: 'rejected', message: '없는 스페이스입니다.', status: null } })
    expect(dump(db.db)).toEqual(before)
  })
})

describe('LIFE-862 C6 스페이스 보관', () => {
  it('ⓐ 기본 목록에서 빠지고 보관 포함 읽기엔 표시와 함께 · ⓑ 만들기 거절 · ⓒ 안의 일감 읽기 · ⓓ 꺼내면 원래대로 · ⓔ 겹친 보관·꺼내기 거절', () => {
    const { db, store } = open({ file: tempFile() })
    const { demo, loose } = stage({ store, db: db.db })
    expect(spaceOf(ok({ store, call: { op: 'archiveSpace', spaceKey: demo } }))).toMatchObject({ key: demo, archived: true })
    expect(spaceKeys({ store })).toEqual(['ALT'])
    expect(spaceKeys({ store, archived: 'only' })).toEqual(['DEMO'])
    expect(spaceKeys({ store, archived: 'all' })).toEqual(['DEMO', 'ALT'])
    const all = ok({ store, call: { op: 'listSpaces', archived: 'all' } })
    expect(all.op === 'listSpaces' ? all.spaces.map((entry) => entry.archived ?? false) : null).toEqual([true, false])
    const before = dump(db.db)
    expect(answer({ store, call: { op: 'createItem', spaceKey: demo, parentId: null, kindKey: 'task', title: '안 됨' } })).toEqual({ ok: false, error: { kind: 'rejected', message: '보관된 스페이스에는 작업을 만들 수 없습니다 — 먼저 스페이스를 꺼내세요.', status: null } })
    expect(dump(db.db)).toEqual(before)
    expect(item(ok({ store, call: { op: 'findByKey', key: 'DEMO-3' } })).id).toBe(loose.id)
    expect(item(ok({ store, call: { op: 'getItem', itemId: loose.id } })).key).toBe('DEMO-3')
    expect(listKeys({ store, spaceKey: demo })).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-3', 'DEMO-4'])
    expect(answer({ store, call: { op: 'archiveSpace', spaceKey: demo } })).toEqual({ ok: false, error: { kind: 'rejected', message: 'DEMO 스페이스는 이미 보관됐습니다.', status: null } })
    const back = spaceOf(ok({ store, call: { op: 'unarchiveSpace', spaceKey: demo } }))
    expect(back.archived).toBeUndefined()
    expect(spaceKeys({ store })).toEqual(['DEMO', 'ALT'])
    expect(create({ store, spaceKey: demo, title: '다시 됨' }).key).toBe('DEMO-5')
    expect(answer({ store, call: { op: 'unarchiveSpace', spaceKey: demo } })).toEqual({ ok: false, error: { kind: 'rejected', message: 'DEMO 스페이스는 보관된 스페이스가 아닙니다.', status: null } })
  })
})

describe('LIFE-862 C7 스페이스 삭제', () => {
  it('ⓐ 그 스페이스 소속 행이 모든 표에서 0, 다른 스페이스 행은 같은 값, FK 0행 · ⓑ 상대 이력 줄 · ⓓ 같은 접두사로 다시 만들면 첫 번호 1', () => {
    const { db, store } = open({ file: tempFile() })
    const { demo, alt, other, child, bug } = stage({ store, db: db.db })
    ok({ store, call: { op: 'archiveItem', itemId: bug.id } })
    ok({ store, call: { op: 'addComment', itemId: child.id, body: '자식 코멘트' } })
    const before = dump(db.db)
    const demoItemIds = (before.items ?? []).filter((row) => row.space_id === demo).map((row) => String(row.id))
    expect(demoItemIds).toHaveLength(4)
    // 무대에 두 방향이 다 있다 — 이 스페이스가 `from` 인 줄과 다른 스페이스가 `from` 인 줄.
    expect((before.relations ?? []).some((row) => row.from_id === other.id && demoItemIds.includes(String(row.to_id)))).toBe(true)
    expect((before.relations ?? []).some((row) => demoItemIds.includes(String(row.from_id)) && row.to_id === other.id)).toBe(true)
    const result = ok({ store, call: { op: 'deleteSpace', spaceKey: demo, confirmPrefix: 'demo' }, writeId: 'w-space' })
    expect(result.op === 'deleteSpace' ? { spaceKey: result.spaceKey, keys: result.removedItems.map((entry) => entry.key).sort() } : null).toEqual({ spaceKey: demo, keys: ['DEMO-1', 'DEMO-2', 'DEMO-3', 'DEMO-4'] })
    const after = dump(db.db)
    expect(after.spaces?.map((row) => row.prefix)).toEqual(['ALT'])
    expect(after.statuses?.filter((row) => row.space_id === demo)).toEqual([])
    expect(after.kinds?.filter((row) => row.space_id === demo)).toEqual([])
    expect(after.items?.filter((row) => row.space_id === demo)).toEqual([])
    for (const table of ['comments', 'changes', 'work_links']) expect(after[table]?.filter((row) => demoItemIds.includes(String(row.item_id))), table).toEqual([])
    expect(after.relations).toEqual([])
    expect(rows({ db: db.db, sql: 'PRAGMA foreign_key_check' })).toEqual([])
    expect(rows({ db: db.db, sql: 'PRAGMA integrity_check' })).toEqual([{ integrity_check: 'ok' }])
    for (const table of ['spaces', 'statuses', 'kinds', 'items']) expect(after[table], table).toEqual(before[table]?.filter((row) => (table === 'spaces' ? row.id : row.space_id) === alt))
    expect(after.changes?.filter((row) => row.write_id !== 'w-space')).toEqual(before.changes?.filter((row) => row.item_id === other.id))
    const history = ok({ store, call: { op: 'listHistory', itemId: other.id } })
    const removed = history.op === 'listHistory' ? history.entries.filter((entry) => entry.writeId === 'w-space').map((entry) => ({ field: entry.field, from: entry.from, to: entry.to })) : []
    expect(removed.sort((a, b) => String(a.from).localeCompare(String(b.from)))).toEqual([
      { field: 'relation', from: 'relates_to DEMO-1', to: null },
      { field: 'relation', from: 'relates_to DEMO-2', to: null },
      { field: 'relation', from: 'relates_to DEMO-3', to: null },
    ])
    expect(store.prefixes()).toEqual(['ALT'])
    expect(ok({ store, call: { op: 'findByKey', key: 'DEMO-1' } })).toEqual({ op: 'findByKey', item: null })
    const again = space({ store, prefix: 'DEMO' })
    expect(again).not.toBe(demo)
    expect(create({ store, spaceKey: again, title: '새 시작' }).key).toBe('DEMO-1')
  })

  it('ⓒ 확인 접두사가 다르거나 없으면 거절, 무변경', () => {
    const { db, store } = open({ file: tempFile() })
    const { demo } = stage({ store, db: db.db })
    const before = dump(db.db)
    expect(answer({ store, call: { op: 'deleteSpace', spaceKey: demo, confirmPrefix: 'ALT' } })).toEqual({ ok: false, error: { kind: 'rejected', message: '확인 접두사가 지울 스페이스의 접두사(DEMO)와 다릅니다 — 아무것도 지우지 않았습니다.', status: null } })
    expect(answer({ store, call: { op: 'deleteSpace', spaceKey: demo, confirmPrefix: '' } })).toEqual({ ok: false, error: { kind: 'rejected', message: '확인 접두사가 지울 스페이스의 접두사(DEMO)와 다릅니다 — 아무것도 지우지 않았습니다.', status: null } })
    expect(answer({ store, call: { op: 'deleteSpace', spaceKey: 'no-such', confirmPrefix: 'DEMO' } })).toEqual({ ok: false, error: { kind: 'rejected', message: '없는 스페이스입니다.', status: null } })
    expect(dump(db.db)).toEqual(before)
  })

  it('ⓔ 트랜잭션 중간 실패(표마다 주입) 시 무변경', () => {
    const { db, store } = open({ file: tempFile() })
    const { demo } = stage({ store, db: db.db })
    const before = dump(db.db)
    for (const table of ['relations', 'comments', 'changes', 'work_links', 'items', 'statuses', 'kinds', 'spaces']) {
      store.beforeRemove = (name) => { if (name === table) throw new Error(`injected before ${table}`) }
      expect(answer({ store, call: { op: 'deleteSpace', spaceKey: demo, confirmPrefix: 'DEMO' } }), table).toMatchObject({ ok: false, error: { kind: 'local_write' } })
      expect(dump(db.db), table).toEqual(before)
    }
  })
})
