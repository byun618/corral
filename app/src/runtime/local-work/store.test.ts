// LIFE-859 C1ⓓ·C2·C3 — 로컬 저장소를 실제 SQLite 파일 위에서 본다(모의 없음). 스페이스는 저장소의 넣기 함수로 심는다(만들기 연산은 LIFE-860).
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { WorkCall, WorkItem, WorkResult } from '../../shared/work.js'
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l859-'))
  dirs.push(dir)
  return path.join(dir, 'corral-local.sqlite')
}

function open({ file, busyTimeoutMs, pageSize }: { file: string; busyTimeoutMs?: number; pageSize?: number }): { db: LocalDb; store: LocalWorkStore } {
  const db = openLocalDb({ file, busyTimeoutMs })
  dbs.push(db)
  return { db, store: new LocalWorkStore({ db: db.db, deviceId: db.deviceId, pageSize }) }
}

function ok(store: LocalWorkStore, call: WorkCall, writeId: string | null = null): WorkResult {
  const outcome = store.answer({ call, writeId })
  if (!outcome.ok) throw new Error(`${call.op}: ${outcome.error.kind} ${outcome.error.message}`)
  return outcome.result
}

function create(store: LocalWorkStore, input: { spaceKey: string; title: string; parentId?: string | null; kindKey?: string }): WorkItem {
  const result = ok(store, { op: 'createItem', spaceKey: input.spaceKey, parentId: input.parentId ?? null, kindKey: input.kindKey ?? 'task', title: input.title })
  if (result.op !== 'createItem') throw new Error(result.op)
  return result.item
}

function space(store: LocalWorkStore, prefix = 'DEMO'): string {
  const inserted = store.insertSpace({ prefix, name: `${prefix} space` })
  if (!inserted.ok) throw new Error(inserted.error.message)
  return inserted.space.key
}

function list(store: LocalWorkStore, spaceKey: string): WorkItem[] {
  const items: WorkItem[] = []
  let cursor: string | null = null
  for (let page = 0; page < 1000; page += 1) {
    const result = ok(store, { op: 'listItems', spaceKey, cursor })
    if (result.op !== 'listItems') throw new Error(result.op)
    items.push(...result.items)
    cursor = result.nextCursor
    if (cursor === null) return items
  }
  throw new Error('cursor did not end')
}

function rows(db: DatabaseSync, sql: string, ...params: (string | number)[]): Record<string, unknown>[] {
  return db.prepare(sql).all(...params)
}

describe('C2 스키마 v1 — 실제 DB 조회', () => {
  it('ⓐⓑ 표 9개가 있고 모든 표의 기본 키는 TEXT PRIMARY KEY NOT NULL (정수 rowid 키 없음)', () => {
    const { db } = open({ file: tempFile() })
    const tables = rows(db.db, "SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY name")
    expect(tables.map((table) => table.name)).toEqual(['changes', 'comments', 'items', 'kinds', 'meta', 'relations', 'spaces', 'statuses', 'work_links'])
    for (const table of tables) {
      const columns = rows(db.db, `PRAGMA table_info(${String(table.name)})`)
      const keys = columns.filter((column) => Number(column.pk) > 0)
      expect(keys, String(table.name)).toHaveLength(1)
      expect(keys[0], String(table.name)).toMatchObject({ type: 'TEXT', notnull: 1 })
      expect(String(table.sql)).toMatch(/PRIMARY KEY NOT NULL/)
      expect(String(table.sql)).toMatch(/\) STRICT$/)
    }
    // 일감 정체 uuid 와 사람 키는 다른 칸 — 키는 접두사 + 번호에서 나온다.
    const itemColumns = rows(db.db, 'PRAGMA table_info(items)').map((column) => column.name)
    expect(itemColumns).toEqual(expect.arrayContaining(['id', 'space_id', 'number']))
    expect(itemColumns).not.toContain('key')
  })

  it('ⓒ 스키마 버전(user_version)과 기기 id — 처음 한 번 만들고 다시 열어도 같다', () => {
    const file = tempFile()
    const first = open({ file })
    expect(rows(first.db.db, 'PRAGMA user_version')[0]?.user_version).toBe(LOCAL_MIGRATIONS.length)
    const deviceId = rows(first.db.db, "SELECT value FROM meta WHERE key = 'device_id'")[0]?.value
    expect(deviceId).toMatch(/^[0-9a-f-]{36}$/)
    first.db.db.close()
    const second = open({ file })
    expect(second.db.deviceId).toBe(deviceId)
    expect(rows(second.db.db, "SELECT COUNT(*) AS n FROM meta WHERE key = 'device_id'")[0]?.n).toBe(1)
  })

  it('ⓓ 변경 기록 행 = 일감 id·필드·이전·새·시각·writeId·기기 id·기기 안 순번, 순번은 재기동을 넘겨 단조 증가', () => {
    const file = tempFile()
    const first = open({ file })
    const spaceKey = space(first.store)
    const item = create(first.store, { spaceKey, title: '하나' })
    ok(first.store, { op: 'updateItem', itemId: item.id, fields: { title: '둘' }, ifVersion: null }, 'write-1')
    ok(first.store, { op: 'changeStatus', itemId: item.id, statusKey: 'in_progress', ifVersion: null }, 'write-2')
    first.db.db.close()
    const second = open({ file })
    ok(second.store, { op: 'updateItem', itemId: item.id, fields: { title: '셋' }, ifVersion: null }, 'write-3')
    const changes = rows(second.db.db, 'SELECT item_id, field, from_value, to_value, at, write_id, device_id, device_seq FROM changes ORDER BY device_seq')
    expect(changes.map((row) => [row.field, row.from_value, row.to_value, row.write_id])).toEqual([['title', '하나', '둘', 'write-1'], ['status', '할 일', '진행 중', 'write-2'], ['title', '둘', '셋', 'write-3']])
    expect(changes.every((row) => row.item_id === item.id && row.device_id === second.db.deviceId && typeof row.at === 'string')).toBe(true)
    expect(changes.map((row) => row.device_seq)).toEqual([1, 2, 3])
  })

  it('ⓔ 같은 트랜잭션 — 기록 쓰기 직전에 실패하면 일감도 그대로(판·제목·순번)', () => {
    const { db, store } = open({ file: tempFile() })
    const item = create(store, { spaceKey: space(store), title: '원래 제목' })
    store.beforeChange = () => { throw new Error('injected before change') }
    const outcome = store.answer({ call: { op: 'updateItem', itemId: item.id, fields: { title: '바뀌면 안 됨' }, ifVersion: null }, writeId: 'w' })
    expect(outcome).toMatchObject({ ok: false, error: { kind: 'local_write' } })
    store.beforeChange = null
    expect(rows(db.db, 'SELECT title, version FROM items WHERE id = ?', item.id)).toEqual([{ title: '원래 제목', version: 1 }])
    expect(rows(db.db, 'SELECT COUNT(*) AS n FROM changes')[0]?.n).toBe(0)
    expect(rows(db.db, "SELECT value FROM meta WHERE key = 'device_seq'")[0]?.value).toBe('0')
  })

  it('ⓕ 전진 이전 — v1 DB 에 시험용 v2 를 더하면 순서대로 오르고 행은 남는다, 코드보다 새 판 DB 는 아무것도 쓰지 않고 거절', () => {
    const file = tempFile()
    const v1 = open({ file })
    const spaceKey = space(v1.store)
    create(v1.store, { spaceKey, title: '이전 전' })
    v1.db.db.close()
    const v2 = openLocalDb({ file, migrations: [...LOCAL_MIGRATIONS, { up: (db) => db.exec('ALTER TABLE items ADD COLUMN v2_note TEXT') }] })
    dbs.push(v2)
    expect(rows(v2.db, 'PRAGMA user_version')[0]?.user_version).toBe(2)
    expect(rows(v2.db, 'SELECT title, v2_note FROM items')).toEqual([{ title: '이전 전', v2_note: null }])
    v2.db.close()
    for (const suffix of ['-wal', '-shm']) fs.rmSync(`${file}${suffix}`, { force: true })
    const before = fs.readFileSync(file)
    expect(() => openLocalDb({ file })).toThrow(/새 판/)
    expect(fs.readFileSync(file).equals(before)).toBe(true)
    expect(fs.existsSync(`${file}-wal`)).toBe(false)
  })

  it('ⓖ 접두사 전체 유일(대소문자 무시) + LIFE 예약(대소문자 무관) — 스페이스 행에 레포 칸이 없다', () => {
    const { db, store } = open({ file: tempFile() })
    expect(store.insertSpace({ prefix: 'demo', name: 'Demo' })).toMatchObject({ ok: true })
    expect(store.insertSpace({ prefix: 'DEMO', name: 'Again' })).toMatchObject({ ok: false, error: { kind: 'rejected' } })
    for (const prefix of ['LIFE', 'life', 'Life']) expect(store.insertSpace({ prefix, name: 'Reserved' })).toMatchObject({ ok: false, error: { kind: 'rejected' } })
    expect(() => db.db.prepare("INSERT INTO spaces (id, prefix, name, next_number, created_at) VALUES ('x', 'Demo', 'dup', 1, 'now')").run()).toThrow(/UNIQUE/)
    expect(rows(db.db, 'PRAGMA table_info(spaces)').map((column) => column.name)).not.toEqual(expect.arrayContaining([expect.stringMatching(/repo/)]))
    expect(rows(db.db, 'SELECT prefix FROM spaces')).toEqual([{ prefix: 'DEMO' }])
  })
})

describe('C3 로컬 출처 — Mock 의 단순화를 옮기지 않았다', () => {
  it('ⓒ 키 = <접두사>-<n>, 스페이스별 1부터, 단조(중간 일감과 개수에 기대지 않음)', () => {
    const { db, store } = open({ file: tempFile() })
    const demo = space(store, 'DEMO')
    const other = space(store, 'ALT')
    const keys = [create(store, { spaceKey: demo, title: 'a' }), create(store, { spaceKey: demo, title: 'b' }), create(store, { spaceKey: other, title: 'c' })].map((item) => item.key)
    expect(keys).toEqual(['DEMO-1', 'DEMO-2', 'ALT-1'])
    // 중간 일감을 DB 에서 빼도(개수가 줄어도) 다음 번호는 겹치지 않는다.
    db.db.prepare("DELETE FROM items WHERE number = 1 AND space_id = ?").run(demo)
    expect(create(store, { spaceKey: demo, title: 'd' }).key).toBe('DEMO-3')
  })

  it('ⓓ 실제 rank — 같은 자리에 200번 끼워도 순서대로·모두 다름, reorder 한 번은 다른 rank 를 다시 쓰지 않는다', () => {
    const { db, store } = open({ file: tempFile(), pageSize: 7 })
    const spaceKey = space(store)
    const head = create(store, { spaceKey, title: 'head' })
    const tail = create(store, { spaceKey, title: 'tail' })
    // 매번 head 바로 뒤에 — 새로 끼운 것이 늘 head 다음, 그 앞 것들은 한 칸씩 밀린다.
    const inserted: string[] = []
    for (let index = 0; index < 200; index += 1) {
      const item = create(store, { spaceKey, title: `n${index}` })
      const before = rows(db.db, 'SELECT id, rank FROM items')
      ok(store, { op: 'reorder', itemId: item.id, afterId: head.id })
      const after = rows(db.db, 'SELECT id, rank FROM items')
      const changed = after.filter((row) => before.find((entry) => entry.id === row.id)?.rank !== row.rank).map((row) => row.id)
      expect(changed).toEqual([item.id])
      inserted.push(item.id)
    }
    const order = list(store, spaceKey).map((item) => item.id)
    expect(order).toEqual([head.id, ...[...inserted].reverse(), tail.id])
    const ranks = rows(db.db, 'SELECT rank FROM items').map((row) => String(row.rank))
    expect(new Set(ranks).size).toBe(ranks.length)
    expect([...ranks].sort()).toEqual(list(store, spaceKey).map((item) => item.rank))
  })

  it('ⓔ conflictCheck — 낡은 ifVersion 은 conflict{current} 로 거절되고 DB 는 그대로', () => {
    const { db, store } = open({ file: tempFile() })
    const item = create(store, { spaceKey: space(store), title: '판' })
    const before = rows(db.db, 'SELECT * FROM items')
    const outcome = store.answer({ call: { op: 'changeStatus', itemId: item.id, statusKey: 'done', ifVersion: '0' }, writeId: null })
    expect(outcome).toMatchObject({ ok: false, error: { kind: 'conflict', conflict: { current: { id: item.id, version: '1', statusKey: 'todo' } } } })
    expect(rows(db.db, 'SELECT * FROM items')).toEqual(before)
    expect(rows(db.db, 'SELECT COUNT(*) AS n FROM changes')[0]?.n).toBe(0)
  })

  it('ⓕ setParent — 같은 스페이스 안만, 순환 거절', () => {
    const { store } = open({ file: tempFile() })
    const demo = space(store, 'DEMO')
    const alt = space(store, 'ALT')
    const top = create(store, { spaceKey: demo, title: 'top', kindKey: 'epic' })
    const mid = create(store, { spaceKey: demo, title: 'mid', kindKey: 'epic' })
    const leaf = create(store, { spaceKey: demo, title: 'leaf', parentId: top.id })
    const foreign = create(store, { spaceKey: alt, title: 'foreign', kindKey: 'epic' })
    expect(store.answer({ call: { op: 'setParent', itemId: leaf.id, spaceKey: demo, parentId: foreign.id, ifVersion: null }, writeId: null })).toMatchObject({ ok: false, error: { kind: 'rejected' } })
    expect(store.answer({ call: { op: 'setParent', itemId: leaf.id, spaceKey: alt, parentId: null, ifVersion: null }, writeId: null })).toMatchObject({ ok: false, error: { kind: 'rejected' } })
    expect(store.answer({ call: { op: 'setParent', itemId: top.id, spaceKey: demo, parentId: top.id, ifVersion: null }, writeId: null })).toMatchObject({ ok: false, error: { kind: 'rejected' } })
    expect(ok(store, { op: 'setParent', itemId: leaf.id, spaceKey: demo, parentId: mid.id, ifVersion: null })).toMatchObject({ item: { parentId: mid.id } })
  })

  it('ⓕ 순환 — 자기 자손을 부모로 두면 거절(종류 규칙이 허락해도)', () => {
    const file = tempFile()
    const { db, store } = open({ file })
    const demo = space(store, 'DEMO')
    db.db.prepare("UPDATE kinds SET child_kinds = '[\"task\",\"bug\",\"epic\"]' WHERE key = 'epic'").run()
    const a = create(store, { spaceKey: demo, title: 'a', kindKey: 'epic' })
    const b = create(store, { spaceKey: demo, title: 'b', kindKey: 'epic', parentId: a.id })
    const c = create(store, { spaceKey: demo, title: 'c', kindKey: 'epic', parentId: b.id })
    const refused = store.answer({ call: { op: 'setParent', itemId: a.id, spaceKey: demo, parentId: c.id, ifVersion: null }, writeId: null })
    expect(refused).toMatchObject({ ok: false, error: { kind: 'rejected', message: expect.stringMatching(/순환/) } })
    expect(rows(db.db, 'SELECT parent_id FROM items WHERE id = ?', a.id)).toEqual([{ parent_id: null }])
  })

  it('ⓖ 재기동(닫고 다시 열기) 뒤 일감·코멘트·연결·작업 링크·이력이 그대로', () => {
    const file = tempFile()
    const first = open({ file })
    const spaceKey = space(first.store)
    const a = create(first.store, { spaceKey, title: 'a' })
    const b = create(first.store, { spaceKey, title: 'b' })
    ok(first.store, { op: 'addComment', itemId: a.id, body: '코멘트' })
    ok(first.store, { op: 'addRelation', itemId: a.id, kind: 'blocks', otherKey: b.key }, 'rel')
    ok(first.store, { op: 'saveWorkLink', itemId: a.id, link: { kind: 'branch', name: 'DEMO-1-x', repoRoot: null }, machine: 'demo-mac', repo: 'demo' })
    ok(first.store, { op: 'updateItem', itemId: a.id, fields: { body: '본문' }, ifVersion: null }, 'body')
    const snapshot = (store: LocalWorkStore) => ({
      item: ok(store, { op: 'getItem', itemId: a.id }),
      other: ok(store, { op: 'getItem', itemId: b.id }),
      comments: ok(store, { op: 'listComments', itemId: a.id }),
      history: ok(store, { op: 'listHistory', itemId: a.id }),
      list: list(store, spaceKey),
    })
    const before = snapshot(first.store)
    first.db.db.close()
    const second = open({ file })
    expect(snapshot(second.store)).toEqual(before)
    expect(before.history).toMatchObject({ entries: [{ field: 'relation', writeId: 'rel' }, { field: 'body', writeId: 'body' }] })
  })
})

describe('C1ⓓ busy timeout 과 BEGIN IMMEDIATE', () => {
  it('두 번째 연결이 쓰기 잠금을 쥔 채면 timeout 만큼 기다린 뒤 local_write 로 실패하고 DB 는 그대로', () => {
    const file = tempFile()
    const { db, store } = open({ file, busyTimeoutMs: 300 })
    const item = create(store, { spaceKey: space(store), title: '잠금 전' })
    const holder = new DatabaseSync(file)
    holder.exec('BEGIN IMMEDIATE')
    try {
      const started = Date.now()
      const outcome = store.answer({ call: { op: 'updateItem', itemId: item.id, fields: { title: '잠금 중' }, ifVersion: null }, writeId: null })
      const waited = Date.now() - started
      expect(outcome).toMatchObject({ ok: false, error: { kind: 'local_write', message: expect.stringMatching(/잠그고/) } })
      expect(waited).toBeGreaterThanOrEqual(250)
    } finally {
      holder.exec('ROLLBACK')
      holder.close()
    }
    expect(rows(db.db, 'SELECT title, version FROM items')).toEqual([{ title: '잠금 전', version: 1 }])
    // busy timeout 을 WAL 전환 전에 건다 — 열기 순서를 소스에서 본다(시험이 함께 지킨다).
    const source = fs.readFileSync(path.join(import.meta.dirname, 'db.ts'), 'utf8')
    expect(source.indexOf('new DatabaseSync(file, { timeout: busyTimeoutMs })')).toBeGreaterThan(0)
    expect(source.indexOf('new DatabaseSync(file, { timeout: busyTimeoutMs })')).toBeLessThan(source.indexOf("db.exec('PRAGMA journal_mode=WAL')"))
  })
})
