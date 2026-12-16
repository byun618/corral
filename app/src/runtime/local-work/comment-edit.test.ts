// 코멘트 수정·삭제(C2·C3) — 로컬 저장소를 실제 SQLite 파일 위에서 본다(모의 없음).
// 거절은 오류 갈래와 사유 문구를 리터럴로 단언하고, 「무변경」 은 모든 표의 행을 덤프해 전후를 견준다.
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { WorkCall, WorkComment, WorkItem, WorkResult } from '../../shared/work.js'
import { openLocalDb, type LocalDb } from './db.js'
import { LocalWorkStore } from './store.js'

const dirs: string[] = []
const dbs: LocalDb[] = []
afterEach(() => {
  for (const opened of dbs.splice(0)) if (opened.db.isOpen) opened.db.close()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const TABLES = ['meta', 'spaces', 'statuses', 'kinds', 'items', 'relations', 'comments', 'changes', 'work_links']

function open(): { db: DatabaseSync; store: LocalWorkStore } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c20s-'))
  dirs.push(dir)
  const opened = openLocalDb({ file: path.join(dir, 'corral-local.sqlite') })
  dbs.push(opened)
  return { db: opened.db, store: new LocalWorkStore({ db: opened.db, deviceId: opened.deviceId }) }
}

function dump(db: DatabaseSync): Record<string, unknown[]> {
  return Object.fromEntries(TABLES.map((table) => [table, db.prepare(`SELECT * FROM ${table} ORDER BY ${table === 'meta' ? 'key' : 'id'}`).all()]))
}

function ok({ store, call }: { store: LocalWorkStore; call: WorkCall }): WorkResult {
  const outcome = store.answer({ call, writeId: null })
  if (!outcome.ok) throw new Error(`${call.op}: ${outcome.error.kind} ${outcome.error.message}`)
  return outcome.result
}

/** DEMO 스페이스에 일감 둘(A·B), A 에 코멘트 셋, B 에 코멘트 하나. */
function stage(): { db: DatabaseSync; store: LocalWorkStore; a: WorkItem; b: WorkItem; comments: WorkComment[]; other: WorkComment } {
  const { db, store } = open()
  const inserted = store.insertSpace({ prefix: 'DEMO', name: 'Demo' })
  if (!inserted.ok) throw new Error(inserted.error.message)
  const create = (title: string): WorkItem => {
    const result = ok({ store, call: { op: 'createItem', spaceKey: inserted.space.key, parentId: null, kindKey: 'task', title } })
    if (result.op !== 'createItem') throw new Error(result.op)
    return result.item
  }
  const comment = (itemId: string, body: string): WorkComment => {
    const result = ok({ store, call: { op: 'addComment', itemId, body } })
    if (result.op !== 'addComment') throw new Error(result.op)
    return result.comment
  }
  const a = create('A')
  const b = create('B')
  const comments = [comment(a.id, 'first'), comment(a.id, 'second'), comment(a.id, 'third')]
  return { db, store, a, b, comments, other: comment(b.id, 'on B') }
}

function list({ store, itemId }: { store: LocalWorkStore; itemId: string }): WorkComment[] {
  const result = ok({ store, call: { op: 'listComments', itemId } })
  if (result.op !== 'listComments') throw new Error(result.op)
  return result.comments
}

function itemOf({ store, itemId }: { store: LocalWorkStore; itemId: string }): WorkItem {
  const result = ok({ store, call: { op: 'getItem', itemId } })
  if (result.op !== 'getItem') throw new Error(result.op)
  return result.item
}

describe('C2 로컬 저장소 — 코멘트 수정', () => {
  it('수정 → 같은 id·author·createdAt 에 새 본문, 직후 목록이 새 본문·같은 순서 · 변경 기록·일감 판 무변경', () => {
    const { db, store, a, comments } = stage()
    const [first, second, third] = comments
    if (first === undefined || second === undefined || third === undefined) throw new Error('stage')
    const changesBefore = db.prepare('SELECT * FROM changes ORDER BY id').all()
    const versionBefore = itemOf({ store, itemId: a.id }).version
    const result = ok({ store, call: { op: 'updateComment', itemId: a.id, commentId: second.id, body: '두 번째 — 고침' } })
    expect(result).toEqual({ op: 'updateComment', comment: { id: second.id, author: null, body: '두 번째 — 고침', createdAt: second.createdAt } })
    expect(list({ store, itemId: a.id })).toEqual([first, { ...second, body: '두 번째 — 고침' }, third])
    expect(db.prepare('SELECT * FROM changes ORDER BY id').all()).toEqual(changesBefore)
    expect(itemOf({ store, itemId: a.id }).version).toBe(versionBefore)
  })

  it('거절 — 공백뿐인 본문·없는 코멘트·다른 일감의 코멘트·없는 일감: rejected + 사유 · 모든 표 무변경', () => {
    const { db, store, a, b, comments, other } = stage()
    const first = comments[0]
    if (first === undefined) throw new Error('stage')
    const before = dump(db)
    const cases: { call: WorkCall; message: string }[] = [
      { call: { op: 'updateComment', itemId: a.id, commentId: first.id, body: ' \n\t ' }, message: '코멘트 본문이 비었습니다.' },
      { call: { op: 'updateComment', itemId: a.id, commentId: 'no-such-comment', body: 'x' }, message: '이 작업에 없는 코멘트입니다 — 이미 지워졌을 수 있습니다.' },
      // B 의 코멘트를 A 로 — 그 일감의 코멘트가 아니다.
      { call: { op: 'updateComment', itemId: a.id, commentId: other.id, body: 'x' }, message: '이 작업에 없는 코멘트입니다 — 이미 지워졌을 수 있습니다.' },
      { call: { op: 'updateComment', itemId: b.id, commentId: first.id, body: 'x' }, message: '이 작업에 없는 코멘트입니다 — 이미 지워졌을 수 있습니다.' },
      { call: { op: 'updateComment', itemId: 'no-such-item', commentId: first.id, body: 'x' }, message: '없는 작업입니다.' },
    ]
    for (const { call, message } of cases) {
      expect(store.answer({ call, writeId: null }), JSON.stringify(call)).toEqual({ ok: false, error: expect.objectContaining({ kind: 'rejected', message }) })
    }
    expect(dump(db)).toEqual(before)
    expect(list({ store, itemId: a.id }).map((comment) => comment.body)).toEqual(['first', 'second', 'third'])
    expect(list({ store, itemId: b.id }).map((comment) => comment.body)).toEqual(['on B'])
  })
})

describe('C3 로컬 저장소 — 코멘트 삭제', () => {
  it('삭제 → 그 행만 사라지고 다른 코멘트·일감·변경 기록·일감 판은 그대로', () => {
    const { db, store, a, b, comments, other } = stage()
    const [first, second, third] = comments
    if (first === undefined || second === undefined || third === undefined) throw new Error('stage')
    const before = dump(db)
    const versionBefore = itemOf({ store, itemId: a.id }).version
    expect(ok({ store, call: { op: 'deleteComment', itemId: a.id, commentId: second.id } })).toEqual({ op: 'deleteComment', itemId: a.id, commentId: second.id })
    expect(list({ store, itemId: a.id })).toEqual([first, third])
    expect(list({ store, itemId: b.id })).toEqual([other])
    const after = dump(db)
    // comments 표에서 그 행만 빠졌고 나머지 표는 바이트 그대로.
    for (const table of TABLES) {
      if (table === 'comments') expect(after.comments).toEqual((before.comments ?? []).filter((row) => typeof row === 'object' && row !== null && Reflect.get(row, 'id') !== second.id))
      else expect(after[table], table).toEqual(before[table])
    }
    expect(itemOf({ store, itemId: a.id }).version).toBe(versionBefore)
  })

  it('거절 — 같은 코멘트 다시 삭제·없는 코멘트·다른 일감의 코멘트·없는 일감: rejected + 사유 · 모든 표 무변경', () => {
    const { db, store, a, b, comments, other } = stage()
    const first = comments[0]
    if (first === undefined) throw new Error('stage')
    ok({ store, call: { op: 'deleteComment', itemId: a.id, commentId: first.id } })
    const before = dump(db)
    const cases: { call: WorkCall; message: string }[] = [
      { call: { op: 'deleteComment', itemId: a.id, commentId: first.id }, message: '이 작업에 없는 코멘트입니다 — 이미 지워졌을 수 있습니다.' },
      { call: { op: 'deleteComment', itemId: a.id, commentId: 'no-such-comment' }, message: '이 작업에 없는 코멘트입니다 — 이미 지워졌을 수 있습니다.' },
      { call: { op: 'deleteComment', itemId: a.id, commentId: other.id }, message: '이 작업에 없는 코멘트입니다 — 이미 지워졌을 수 있습니다.' },
      { call: { op: 'deleteComment', itemId: 'no-such-item', commentId: other.id }, message: '없는 작업입니다.' },
    ]
    for (const { call, message } of cases) {
      expect(store.answer({ call, writeId: null }), JSON.stringify(call)).toEqual({ ok: false, error: expect.objectContaining({ kind: 'rejected', message }) })
    }
    expect(dump(db)).toEqual(before)
    expect(list({ store, itemId: b.id })).toEqual([other])
  })

  it('일감 삭제(deleteItem)는 그 일감의 코멘트를 같이 지운다 — 수정한 코멘트도', () => {
    const { db, store, a, comments } = stage()
    const first = comments[0]
    if (first === undefined) throw new Error('stage')
    ok({ store, call: { op: 'updateComment', itemId: a.id, commentId: first.id, body: 'edited' } })
    ok({ store, call: { op: 'deleteItem', itemId: a.id, confirmKey: a.key } })
    expect(Number(db.prepare('SELECT COUNT(*) AS n FROM comments WHERE item_id = ?').get(a.id)?.n)).toBe(0)
    expect(Number(db.prepare('SELECT COUNT(*) AS n FROM comments').get()?.n)).toBe(1)
  })
})
