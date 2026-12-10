// LIFE-859 C1ⓓ·C2·C3 — 로컬 저장소를 실제 SQLite 파일 위에서 본다(모의 없음). 스페이스는 저장소의 넣기 함수로 심는다(만들기 연산은 LIFE-860).
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { WorkCall, WorkItem, WorkResult } from '../../shared/work.js'
import { openLocalDb, transaction, type LocalDb } from './db.js'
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

function ok({ store, call, writeId = null }: { store: LocalWorkStore; call: WorkCall; writeId?: string | null }): WorkResult {
  const outcome = store.answer({ call, writeId })
  if (!outcome.ok) throw new Error(`${call.op}: ${outcome.error.kind} ${outcome.error.message}`)
  return outcome.result
}

function create({ store, input }: { store: LocalWorkStore; input: { spaceKey: string; title: string; parentId?: string | null; kindKey?: string } }): WorkItem {
  const result = ok({ store, call: { op: 'createItem', spaceKey: input.spaceKey, parentId: input.parentId ?? null, kindKey: input.kindKey ?? 'task', title: input.title } })
  if (result.op !== 'createItem') throw new Error(result.op)
  return result.item
}

function space({ store, prefix = 'DEMO' }: { store: LocalWorkStore; prefix?: string }): string {
  const inserted = store.insertSpace({ prefix, name: `${prefix} space` })
  if (!inserted.ok) throw new Error(inserted.error.message)
  return inserted.space.key
}

function list({ store, spaceKey }: { store: LocalWorkStore; spaceKey: string }): WorkItem[] {
  const items: WorkItem[] = []
  let cursor: string | null = null
  for (let page = 0; page < 1000; page += 1) {
    const result = ok({ store, call: { op: 'listItems', spaceKey, cursor } })
    if (result.op !== 'listItems') throw new Error(result.op)
    items.push(...result.items)
    cursor = result.nextCursor
    if (cursor === null) return items
  }
  throw new Error('cursor did not end')
}

function rows({ db, sql, params = [] }: { db: DatabaseSync; sql: string; params?: (string | number)[] }): Record<string, unknown>[] {
  return db.prepare(sql).all(...params)
}

describe('C2 스키마 v1 — 실제 DB 조회', () => {
  it('ⓐⓑ 표 9개가 있고 모든 표의 기본 키는 TEXT PRIMARY KEY NOT NULL (정수 rowid 키 없음)', () => {
    const { db } = open({ file: tempFile() })
    const tables = rows({ db: db.db, sql: "SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY name" })
    expect(tables.map((table) => table.name)).toEqual(['changes', 'comments', 'items', 'kinds', 'meta', 'relations', 'spaces', 'statuses', 'work_links'])
    for (const table of tables) {
      const columns = rows({ db: db.db, sql: `PRAGMA table_info(${String(table.name)})` })
      const keys = columns.filter((column) => Number(column.pk) > 0)
      expect(keys, String(table.name)).toHaveLength(1)
      expect(keys[0], String(table.name)).toMatchObject({ type: 'TEXT', notnull: 1 })
      expect(String(table.sql)).toMatch(/PRIMARY KEY NOT NULL/)
      expect(String(table.sql)).toMatch(/\) STRICT$/)
    }
    // 일감 정체 uuid 와 사람 키는 다른 칸 — 키는 접두사 + 번호에서 나온다.
    const itemColumns = rows({ db: db.db, sql: 'PRAGMA table_info(items)' }).map((column) => column.name)
    expect(itemColumns).toEqual(expect.arrayContaining(['id', 'space_id', 'number']))
    expect(itemColumns).not.toContain('key')
  })

  it('ⓒ 스키마 버전(user_version)과 기기 id — 처음 한 번 만들고 다시 열어도 같다', () => {
    const file = tempFile()
    const first = open({ file })
    expect(rows({ db: first.db.db, sql: 'PRAGMA user_version' })[0]?.user_version).toBe(LOCAL_MIGRATIONS.length)
    const deviceId = rows({ db: first.db.db, sql: "SELECT value FROM meta WHERE key = 'device_id'" })[0]?.value
    expect(deviceId).toMatch(/^[0-9a-f-]{36}$/)
    first.db.db.close()
    const second = open({ file })
    expect(second.db.deviceId).toBe(deviceId)
    expect(rows({ db: second.db.db, sql: "SELECT COUNT(*) AS n FROM meta WHERE key = 'device_id'" })[0]?.n).toBe(1)
  })

  it('ⓓ 변경 기록 행 = 일감 id·필드·이전·새·시각·writeId·기기 id·기기 안 순번, 순번은 재기동을 넘겨 단조 증가', () => {
    const file = tempFile()
    const first = open({ file })
    const spaceKey = space({ store: first.store })
    const item = create({ store: first.store, input: { spaceKey, title: '하나' } })
    ok({ store: first.store, call: { op: 'updateItem', itemId: item.id, fields: { title: '둘' }, ifVersion: null }, writeId: 'write-1' })
    ok({ store: first.store, call: { op: 'changeStatus', itemId: item.id, statusKey: 'in_progress', ifVersion: null }, writeId: 'write-2' })
    first.db.db.close()
    const second = open({ file })
    ok({ store: second.store, call: { op: 'updateItem', itemId: item.id, fields: { title: '셋' }, ifVersion: null }, writeId: 'write-3' })
    const changes = rows({ db: second.db.db, sql: 'SELECT item_id, field, from_value, to_value, at, write_id, device_id, device_seq FROM changes ORDER BY device_seq' })
    expect(changes.map((row) => [row.field, row.from_value, row.to_value, row.write_id])).toEqual([['title', '하나', '둘', 'write-1'], ['status', '할 일', '진행 중', 'write-2'], ['title', '둘', '셋', 'write-3']])
    expect(changes.every((row) => row.item_id === item.id && row.device_id === second.db.deviceId && typeof row.at === 'string')).toBe(true)
    expect(changes.map((row) => row.device_seq)).toEqual([1, 2, 3])
  })

  it('ⓔ 같은 트랜잭션 — 기록 쓰기 직전에 실패하면 일감도 그대로(판·제목·순번)', () => {
    const { db, store } = open({ file: tempFile() })
    const item = create({ store, input: { spaceKey: space({ store }), title: '원래 제목' } })
    store.beforeChange = () => { throw new Error('injected before change') }
    const outcome = store.answer({ call: { op: 'updateItem', itemId: item.id, fields: { title: '바뀌면 안 됨' }, ifVersion: null }, writeId: 'w' })
    expect(outcome).toMatchObject({ ok: false, error: { kind: 'local_write' } })
    store.beforeChange = null
    expect(rows({ db: db.db, sql: 'SELECT title, version FROM items WHERE id = ?', params: [item.id] })).toEqual([{ title: '원래 제목', version: 1 }])
    expect(rows({ db: db.db, sql: 'SELECT COUNT(*) AS n FROM changes' })[0]?.n).toBe(0)
    expect(rows({ db: db.db, sql: "SELECT value FROM meta WHERE key = 'device_seq'" })[0]?.value).toBe('0')
  })

  it('ⓕ 전진 이전 — 현재 판 DB 에 시험용 판을 더하면 순서대로 오르고 행은 남는다, 코드보다 새 판 DB 는 아무것도 쓰지 않고 거절', () => {
    const file = tempFile()
    const v1 = open({ file })
    const spaceKey = space({ store: v1.store })
    create({ store: v1.store, input: { spaceKey, title: '이전 전' } })
    v1.db.db.close()
    const v2 = openLocalDb({ file, migrations: [...LOCAL_MIGRATIONS, { up: (db) => db.exec('ALTER TABLE items ADD COLUMN v2_note TEXT') }] })
    dbs.push(v2)
    expect(rows({ db: v2.db, sql: 'PRAGMA user_version' })[0]?.user_version).toBe(4)
    expect(rows({ db: v2.db, sql: 'SELECT title, v2_note FROM items' })).toEqual([{ title: '이전 전', v2_note: null }])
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
    expect(rows({ db: db.db, sql: 'PRAGMA table_info(spaces)' }).map((column) => column.name)).not.toEqual(expect.arrayContaining([expect.stringMatching(/repo/)]))
    expect(rows({ db: db.db, sql: 'SELECT prefix FROM spaces' })).toEqual([{ prefix: 'DEMO' }])
  })
})

describe('C3 로컬 출처 — Mock 의 단순화를 옮기지 않았다', () => {
  it('ⓒ 키 = <접두사>-<n>, 스페이스별 1부터, 단조(중간 일감과 개수에 기대지 않음)', () => {
    const { db, store } = open({ file: tempFile() })
    const demo = space({ store, prefix: 'DEMO' })
    const other = space({ store, prefix: 'ALT' })
    const keys = [create({ store, input: { spaceKey: demo, title: 'a' } }), create({ store, input: { spaceKey: demo, title: 'b' } }), create({ store, input: { spaceKey: other, title: 'c' } })].map((item) => item.key)
    expect(keys).toEqual(['DEMO-1', 'DEMO-2', 'ALT-1'])
    // 중간 일감을 DB 에서 빼도(개수가 줄어도) 다음 번호는 겹치지 않는다.
    db.db.prepare("DELETE FROM items WHERE number = 1 AND space_id = ?").run(demo)
    expect(create({ store, input: { spaceKey: demo, title: 'd' } }).key).toBe('DEMO-3')
  })

  it('ⓓ 실제 rank — 같은 자리에 200번 끼워도 순서대로·모두 다름, reorder 한 번은 다른 rank 를 다시 쓰지 않는다', () => {
    const { db, store } = open({ file: tempFile(), pageSize: 7 })
    const spaceKey = space({ store })
    const head = create({ store, input: { spaceKey, title: 'head' } })
    const tail = create({ store, input: { spaceKey, title: 'tail' } })
    // 매번 head 바로 뒤에 — 새로 끼운 것이 늘 head 다음, 그 앞 것들은 한 칸씩 밀린다.
    const inserted: string[] = []
    for (let index = 0; index < 200; index += 1) {
      const item = create({ store, input: { spaceKey, title: `n${index}` } })
      const before = rows({ db: db.db, sql: 'SELECT id, rank FROM items' })
      ok({ store, call: { op: 'reorder', itemId: item.id, afterId: head.id } })
      const after = rows({ db: db.db, sql: 'SELECT id, rank FROM items' })
      const changed = after.filter((row) => before.find((entry) => entry.id === row.id)?.rank !== row.rank).map((row) => row.id)
      expect(changed).toEqual([item.id])
      inserted.push(item.id)
    }
    const order = list({ store, spaceKey }).map((item) => item.id)
    expect(order).toEqual([head.id, ...[...inserted].reverse(), tail.id])
    const ranks = rows({ db: db.db, sql: 'SELECT rank FROM items' }).map((row) => String(row.rank))
    expect(new Set(ranks).size).toBe(ranks.length)
    expect([...ranks].sort()).toEqual(list({ store, spaceKey }).map((item) => item.rank))
  })

  it('ⓔ conflictCheck — 낡은 ifVersion 은 conflict{current} 로 거절되고 DB 는 그대로', () => {
    const { db, store } = open({ file: tempFile() })
    const item = create({ store, input: { spaceKey: space({ store }), title: '판' } })
    const before = rows({ db: db.db, sql: 'SELECT * FROM items' })
    const outcome = store.answer({ call: { op: 'changeStatus', itemId: item.id, statusKey: 'done', ifVersion: '0' }, writeId: null })
    expect(outcome).toMatchObject({ ok: false, error: { kind: 'conflict', conflict: { current: { id: item.id, version: '1', statusKey: 'todo' } } } })
    expect(rows({ db: db.db, sql: 'SELECT * FROM items' })).toEqual(before)
    expect(rows({ db: db.db, sql: 'SELECT COUNT(*) AS n FROM changes' })[0]?.n).toBe(0)
  })

  it('ⓕ setParent — 같은 스페이스 안만, 순환 거절', () => {
    const { store } = open({ file: tempFile() })
    const demo = space({ store, prefix: 'DEMO' })
    const alt = space({ store, prefix: 'ALT' })
    const top = create({ store, input: { spaceKey: demo, title: 'top', kindKey: 'epic' } })
    const mid = create({ store, input: { spaceKey: demo, title: 'mid', kindKey: 'epic' } })
    const leaf = create({ store, input: { spaceKey: demo, title: 'leaf', parentId: top.id } })
    const foreign = create({ store, input: { spaceKey: alt, title: 'foreign', kindKey: 'epic' } })
    expect(store.answer({ call: { op: 'setParent', itemId: leaf.id, spaceKey: demo, parentId: foreign.id, ifVersion: null }, writeId: null })).toMatchObject({ ok: false, error: { kind: 'rejected' } })
    expect(store.answer({ call: { op: 'setParent', itemId: leaf.id, spaceKey: alt, parentId: null, ifVersion: null }, writeId: null })).toMatchObject({ ok: false, error: { kind: 'rejected' } })
    expect(store.answer({ call: { op: 'setParent', itemId: top.id, spaceKey: demo, parentId: top.id, ifVersion: null }, writeId: null })).toMatchObject({ ok: false, error: { kind: 'rejected' } })
    expect(ok({ store, call: { op: 'setParent', itemId: leaf.id, spaceKey: demo, parentId: mid.id, ifVersion: null } })).toMatchObject({ item: { parentId: mid.id } })
  })

  it('ⓕ 순환 — 자기 자손을 부모로 두면 거절(종류 규칙이 허락해도)', () => {
    const file = tempFile()
    const { db, store } = open({ file })
    const demo = space({ store, prefix: 'DEMO' })
    db.db.prepare("UPDATE kinds SET child_kinds = '[\"task\",\"bug\",\"epic\"]' WHERE key = 'epic'").run()
    const a = create({ store, input: { spaceKey: demo, title: 'a', kindKey: 'epic' } })
    const b = create({ store, input: { spaceKey: demo, title: 'b', kindKey: 'epic', parentId: a.id } })
    const c = create({ store, input: { spaceKey: demo, title: 'c', kindKey: 'epic', parentId: b.id } })
    const refused = store.answer({ call: { op: 'setParent', itemId: a.id, spaceKey: demo, parentId: c.id, ifVersion: null }, writeId: null })
    expect(refused).toMatchObject({ ok: false, error: { kind: 'rejected', message: expect.stringMatching(/순환/) } })
    expect(rows({ db: db.db, sql: 'SELECT parent_id FROM items WHERE id = ?', params: [a.id] })).toEqual([{ parent_id: null }])
  })

  it('ⓖ 재기동(닫고 다시 열기) 뒤 일감·코멘트·연결·작업 링크·이력이 그대로', () => {
    const file = tempFile()
    const first = open({ file })
    const spaceKey = space({ store: first.store })
    const a = create({ store: first.store, input: { spaceKey, title: 'a' } })
    const b = create({ store: first.store, input: { spaceKey, title: 'b' } })
    ok({ store: first.store, call: { op: 'addComment', itemId: a.id, body: '코멘트' } })
    ok({ store: first.store, call: { op: 'addRelation', itemId: a.id, kind: 'blocks', otherKey: b.key }, writeId: 'rel' })
    ok({ store: first.store, call: { op: 'saveWorkLink', itemId: a.id, link: { kind: 'branch', name: 'DEMO-1-x', repoRoot: null }, machine: 'demo-mac', repo: 'demo' } })
    ok({ store: first.store, call: { op: 'updateItem', itemId: a.id, fields: { body: '본문' }, ifVersion: null }, writeId: 'body' })
    const snapshot = (store: LocalWorkStore) => ({
      item: ok({ store, call: { op: 'getItem', itemId: a.id } }),
      other: ok({ store, call: { op: 'getItem', itemId: b.id } }),
      comments: ok({ store, call: { op: 'listComments', itemId: a.id } }),
      history: ok({ store, call: { op: 'listHistory', itemId: a.id } }),
      list: list({ store, spaceKey }),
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
    const item = create({ store, input: { spaceKey: space({ store }), title: '잠금 전' } })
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
    expect(rows({ db: db.db, sql: 'SELECT title, version FROM items' })).toEqual([{ title: '잠금 전', version: 1 }])
    // busy timeout 을 WAL 전환 전에 건다 — 열기 순서를 소스에서 본다(시험이 함께 지킨다).
    const source = fs.readFileSync(path.join(import.meta.dirname, 'db.ts'), 'utf8')
    expect(source.indexOf('new DatabaseSync(file, { timeout: busyTimeoutMs })')).toBeGreaterThan(0)
    expect(source.indexOf('new DatabaseSync(file, { timeout: busyTimeoutMs })')).toBeLessThan(source.indexOf("db.exec('PRAGMA journal_mode=WAL')"))
  })
})

describe('r2 Y 트랜잭션은 db.isTransaction 에 기대지 않는다', () => {
  it('isTransaction 이 없는(Node 22.16 미만 모양) DB 에서도 run 이 던지면 되돌리고, 다음 BEGIN 이 산다', () => {
    const { db } = open({ file: tempFile() })
    // isTransaction 은 인스턴스의 고칠 수 없는 칸이다 — 그 칸만 undefined 로 보이는 프록시로 감싼다(메서드는 원래 DB 에 묶는다).
    const old = new Proxy(db.db, { get: (target, key) => {
      if (key === 'isTransaction') return undefined
      const value: unknown = Reflect.get(target, key)
      return typeof value === 'function' ? value.bind(target) : value
    } })
    expect(old.isTransaction).toBeUndefined()
    expect(() => transaction({ db: old, run: () => {
      db.db.prepare("INSERT INTO meta (key, value) VALUES ('probe', 'x')").run()
      throw new Error('injected')
    } })).toThrow('injected')
    expect(rows({ db: db.db, sql: "SELECT value FROM meta WHERE key = 'probe'" })).toEqual([])
    transaction({ db: db.db, run: () => db.db.prepare("INSERT INTO meta (key, value) VALUES ('probe', 'y')").run() })
    expect(rows({ db: db.db, sql: "SELECT value FROM meta WHERE key = 'probe'" })).toEqual([{ value: 'y' }])
  })

  it('SQLite 가 이미 되돌린 뒤의 ROLLBACK 실패는 삼키고 원래 오류를 던진다', () => {
    const { db } = open({ file: tempFile() })
    expect(() => transaction({ db: db.db, run: () => {
      db.db.exec('ROLLBACK')
      throw new Error('original')
    } })).toThrow('original')
  })
})

describe('r3 C2ⓘ 방어선 — FK 강제·연결 이력 양쪽', () => {
  it('외래 키가 강제된다 — 없는 스페이스·일감을 가리키는 행은 들어가지 않는다', () => {
    const { db, store } = open({ file: tempFile() })
    const spaceKey = space({ store })
    const a = create({ store, input: { spaceKey, title: 'a' } })
    expect(rows({ db: db.db, sql: 'PRAGMA foreign_keys' })).toEqual([{ foreign_keys: 1 }])
    expect(() => db.db.prepare('INSERT INTO comments (id, item_id, body, created_at) VALUES (?, ?, ?, ?)').run('c-x', 'no-such-item', 'x', '2026-01-01T00:00:00Z')).toThrow(/FOREIGN KEY/)
    expect(() => db.db.prepare('UPDATE items SET space_id = ? WHERE id = ?').run('no-such-space', a.id)).toThrow(/FOREIGN KEY/)
  })

  it('연결을 걸고 풀면 이력이 양쪽 일감에 남는다(짝 종류로)', () => {
    const { store } = open({ file: tempFile() })
    const spaceKey = space({ store })
    const a = create({ store, input: { spaceKey, title: 'a' } })
    const b = create({ store, input: { spaceKey, title: 'b' } })
    ok({ store, call: { op: 'addRelation', itemId: a.id, kind: 'blocks', otherKey: b.key }, writeId: 'add' })
    const history = (itemId: string) => ok({ store, call: { op: 'listHistory', itemId } })
    expect(history(a.id)).toMatchObject({ entries: [{ field: 'relation', from: null, to: `blocks ${b.key}`, writeId: 'add' }] })
    expect(history(b.id)).toMatchObject({ entries: [{ field: 'relation', from: null, to: `is_blocked_by ${a.key}`, writeId: 'add' }] })
    const got = ok({ store, call: { op: 'getItem', itemId: a.id } })
    const relationId = got.op === 'getItem' ? got.item?.relations?.[0]?.id ?? '' : ''
    expect(relationId).not.toBe('')
    ok({ store, call: { op: 'removeRelation', itemId: a.id, relationId }, writeId: 'rm' })
    expect(history(a.id)).toMatchObject({ entries: [{ writeId: 'add' }, { field: 'relation', from: `blocks ${b.key}`, to: null, writeId: 'rm' }] })
    expect(history(b.id)).toMatchObject({ entries: [{ writeId: 'add' }, { field: 'relation', from: `is_blocked_by ${a.key}`, to: null, writeId: 'rm' }] })
  })
})

describe('LIFE-901 r1 K — filterItems 성질(리팩터 회귀 막기)', () => {
  const keys = ({ store, filter }: { store: LocalWorkStore; filter: Parameters<LocalWorkStore['filterItems']>[0] }): string[] => {
    const outcome = store.filterItems(filter)
    if (!outcome.ok || outcome.result.op !== 'listItems') throw new Error(outcome.ok ? outcome.result.op : outcome.error.message)
    return outcome.result.items.map((item) => item.key)
  }

  it('q — 비ASCII 대소문자 무시(Ä↔ä·Δ↔δ)·한글 부분 일치·% 와 _ 는 글자 그대로(와일드카드 아님)', () => {
    const { store } = open({ file: tempFile() })
    const spaceKey = space({ store })
    for (const title of ['Ärger mit Öl', 'Δelta plan', '한글 제목 하나', '100% done', 'plain 100 done', 'snake_case', 'snakeXcase']) create({ store, input: { spaceKey, title } })
    const query = (text: string) => keys({ store, filter: { spaceKey, cursor: null, query: text } })
    expect(query('äRGER MIT öl')).toEqual(['DEMO-1'])
    expect(query('δELTA')).toEqual(['DEMO-2'])
    expect(query('글 제')).toEqual(['DEMO-3'])
    expect(query('%')).toEqual(['DEMO-4'])
    expect(query('_')).toEqual(['DEMO-6'])
    expect(query("' OR 1=1 --")).toEqual([])
  })

  it('rootId — 부모 사슬이 돌아도(DB 를 직접 고친 순환) 멈추고 루트는 빠진다', () => {
    const { db, store } = open({ file: tempFile() })
    const spaceKey = space({ store })
    const a = create({ store, input: { spaceKey, title: 'A', kindKey: 'epic' } })
    const b = create({ store, input: { spaceKey, title: 'B', kindKey: 'checkpoint', parentId: a.id } })
    const c = create({ store, input: { spaceKey, title: 'C', kindKey: 'bug', parentId: b.id } })
    // 쓰기 경로로는 순환을 못 만든다(setParent 가 거절) — 깨진 DB 를 흉내 내 직접 고친다.
    db.db.prepare('UPDATE items SET parent_id = ? WHERE id = ?').run(c.id, a.id)
    expect(keys({ store, filter: { spaceKey, cursor: null, rootId: a.id } })).toEqual(['DEMO-2', 'DEMO-3'])
    expect(keys({ store, filter: { spaceKey, cursor: null, rootId: b.id } })).toEqual(['DEMO-1', 'DEMO-3'])
  })
})

describe('LIFE-901 r2 N ⓐ — filterItems 쪽 경계(listItems 의 +1 규칙과 같다)', () => {
  it('거른 결과가 정확히 100건이면 nextCursor null, 101건이면 첫 쪽 100 + 다음 쪽 1', () => {
    const { store } = open({ file: tempFile() })
    const spaceKey = space({ store })
    create({ store, input: { spaceKey, title: 'Not a task', kindKey: 'epic' } })
    for (let n = 1; n <= 100; n++) create({ store, input: { spaceKey, title: `Task ${n}` } })
    const page = (cursor: string | null) => {
      const outcome = store.filterItems({ spaceKey, cursor, kindKey: 'task' })
      if (!outcome.ok || outcome.result.op !== 'listItems') throw new Error('filter')
      return outcome.result
    }
    const exact = page(null)
    expect(exact.items).toHaveLength(100)
    expect(exact.nextCursor).toBeNull()
    create({ store, input: { spaceKey, title: 'Task 101' } })
    const first = page(null)
    expect(first.items).toHaveLength(100)
    expect(first.nextCursor).not.toBeNull()
    const second = page(first.nextCursor)
    expect(second.items.map((item) => item.title)).toEqual(['Task 101'])
    expect(second.nextCursor).toBeNull()
  })
})
