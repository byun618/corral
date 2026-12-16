// 종류 바꾸기 — 로컬 저장소 규칙(기준 C2·C3·C4·C5 로컬 변경 기록). 실제 SQLite 파일 위에서 본다. 거절은 사유 문구와 저장 0(판·행·변경 기록)을 같이 단언한다.
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { WorkCall, WorkItem } from '../../shared/work.js'
import { openLocalDb, type LocalDb } from './db.js'
import { LocalWorkStore, type LocalOutcome } from './store.js'

const dirs: string[] = []
const dbs: LocalDb[] = []
afterEach(() => {
  for (const opened of dbs.splice(0)) if (opened.db.isOpen) opened.db.close()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function open(): { db: LocalDb; store: LocalWorkStore } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kind-'))
  dirs.push(dir)
  const db = openLocalDb({ file: path.join(dir, 'corral-local.sqlite') })
  dbs.push(db)
  return { db, store: new LocalWorkStore({ db: db.db, deviceId: db.deviceId }) }
}

function space(store: LocalWorkStore): string {
  const inserted = store.insertSpace({ prefix: 'KC', name: 'kind change' })
  if (!inserted.ok) throw new Error(inserted.error.message)
  return inserted.space.key
}

function create({ store, spaceKey, kindKey, parentId = null }: { store: LocalWorkStore; spaceKey: string; kindKey: string; parentId?: string | null }): WorkItem {
  const outcome = store.answer({ call: { op: 'createItem', spaceKey, parentId, kindKey, title: `${kindKey} 하나` }, writeId: null })
  if (!outcome.ok || outcome.result.op !== 'createItem') throw new Error('createItem failed')
  return outcome.result.item
}

function get({ store, itemId }: { store: LocalWorkStore; itemId: string }): WorkItem {
  const outcome = store.answer({ call: { op: 'getItem', itemId }, writeId: null })
  if (!outcome.ok || outcome.result.op !== 'getItem') throw new Error('getItem failed')
  return outcome.result.item
}

function changeKind({ store, itemId, kindKey, ifVersion = null, writeId = null }: { store: LocalWorkStore; itemId: string; kindKey: string; ifVersion?: string | null; writeId?: string | null }): LocalOutcome {
  const call: WorkCall = { op: 'changeKind', itemId, kindKey, ifVersion }
  return store.answer({ call, writeId })
}

function kindRows({ db, itemId }: { db: LocalDb; itemId: string }): { field: unknown; from_value: unknown; to_value: unknown; write_id: unknown }[] {
  return db.db.prepare("SELECT field, from_value, to_value, write_id FROM changes WHERE item_id = ? AND field = 'kind' ORDER BY device_seq").all(itemId).map((row) => ({ field: row.field, from_value: row.from_value, to_value: row.to_value, write_id: row.write_id }))
}

function changeCount({ db }: { db: LocalDb }): number {
  return Number(db.db.prepare('SELECT COUNT(*) AS n FROM changes').get()?.n)
}

/** 저장 0 — 판·종류·변경 기록 행 수가 그대로. */
function expectUntouched({ store, db, before, changes }: { store: LocalWorkStore; db: LocalDb; before: WorkItem; changes: number }): void {
  const now = get({ store, itemId: before.id })
  expect(now.version).toBe(before.version)
  expect(now.kind.key).toBe(before.kind.key)
  expect(changeCount({ db })).toBe(changes)
}

describe('종류 바꾸기 — 통과 (C2)', () => {
  it('ⓐ 부모 없는 작업 → 체크포인트: 키·id·제목·본문·상태·부모·연결·코멘트·작업 링크 그대로, 종류만 바뀌고 판 +1', () => {
    const { store } = open()
    const spaceKey = space(store)
    const item = create({ store, spaceKey, kindKey: 'task' })
    const other = create({ store, spaceKey, kindKey: 'bug' })
    store.answer({ call: { op: 'updateItem', itemId: item.id, fields: { body: '본문 줄' }, ifVersion: null }, writeId: null })
    store.answer({ call: { op: 'changeStatus', itemId: item.id, statusKey: 'in_progress', ifVersion: null }, writeId: null })
    store.answer({ call: { op: 'addRelation', itemId: item.id, kind: 'relates_to', otherKey: other.key }, writeId: null })
    store.answer({ call: { op: 'addComment', itemId: item.id, body: '코멘트' }, writeId: null })
    store.answer({ call: { op: 'saveWorkLink', itemId: item.id, link: { kind: 'branch', name: 'feature/x', repoRoot: null }, machine: 'mac', repo: 'r' }, writeId: null })
    const before = get({ store, itemId: item.id })
    const outcome = changeKind({ store, itemId: item.id, kindKey: 'checkpoint', ifVersion: before.version })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok || outcome.result.op !== 'changeKind') throw new Error('changeKind')
    expect(outcome.result.changed).toBe(true)
    const after = outcome.result.item
    expect(after.kind).toEqual({ key: 'checkpoint', label: '체크포인트', childKinds: ['task', 'bug'] })
    expect(Number(after.version)).toBe(Number(before.version) + 1)
    const { kind: _beforeKind, version: _beforeVersion, updatedAt: _beforeAt, ...restBefore } = before
    const { kind: _afterKind, version: _afterVersion, updatedAt: _afterAt, ...restAfter } = after
    expect(restAfter).toEqual(restBefore)
    expect(after.relations?.map((relation) => relation.other.key)).toEqual([other.key])
    expect(after.workLinks.map((link) => link.link)).toEqual([{ kind: 'branch', name: 'feature/x', repoRoot: null }])
    const comments = store.answer({ call: { op: 'listComments', itemId: item.id }, writeId: null })
    expect(comments.ok && comments.result.op === 'listComments' ? comments.result.comments.map((comment) => comment.body) : null).toEqual(['코멘트'])
    // 단건 다시 읽기도 같은 정본.
    expect(get({ store, itemId: item.id })).toEqual(after)
  })

  it('ⓑ 부모가 허용하는 다른 종류로 — 에픽 아래 작업 → 버그', () => {
    const { store } = open()
    const spaceKey = space(store)
    const epic = create({ store, spaceKey, kindKey: 'epic' })
    const task = create({ store, spaceKey, kindKey: 'task', parentId: epic.id })
    const outcome = changeKind({ store, itemId: task.id, kindKey: 'bug' })
    expect(outcome).toMatchObject({ ok: true, result: { op: 'changeKind', item: { kind: { key: 'bug' }, parentId: epic.id } } })
  })

  it('ⓒ 자식이 있는 체크포인트 → 에픽(자식 작업·버그를 에픽이 받음)', () => {
    const { store } = open()
    const spaceKey = space(store)
    const checkpoint = create({ store, spaceKey, kindKey: 'checkpoint' })
    const task = create({ store, spaceKey, kindKey: 'task', parentId: checkpoint.id })
    const bug = create({ store, spaceKey, kindKey: 'bug', parentId: checkpoint.id })
    const outcome = changeKind({ store, itemId: checkpoint.id, kindKey: 'epic' })
    expect(outcome).toMatchObject({ ok: true, result: { item: { kind: { key: 'epic' } } } })
    expect(get({ store, itemId: task.id }).parentId).toBe(checkpoint.id)
    expect(get({ store, itemId: bug.id }).parentId).toBe(checkpoint.id)
  })
})

describe('종류 바꾸기 — 거절은 저장 0 (C3)', () => {
  it('ⓐ 스페이스에 없는 종류', () => {
    const { db, store } = open()
    const item = create({ store, spaceKey: space(store), kindKey: 'task' })
    const changes = changeCount({ db })
    expect(changeKind({ store, itemId: item.id, kindKey: 'story' })).toMatchObject({ ok: false, error: { kind: 'rejected', message: '이 스페이스에 없는 종류입니다.' } })
    expectUntouched({ store, db, before: item, changes })
  })

  it('ⓑ 부모 종류의 childKinds 밖 — 체크포인트 아래 작업 → 에픽, 사유에 부모 키·종류', () => {
    const { db, store } = open()
    const spaceKey = space(store)
    const checkpoint = create({ store, spaceKey, kindKey: 'checkpoint' })
    const task = create({ store, spaceKey, kindKey: 'task', parentId: checkpoint.id })
    const before = get({ store, itemId: task.id })
    const changes = changeCount({ db })
    expect(changeKind({ store, itemId: task.id, kindKey: 'epic' })).toMatchObject({ ok: false, error: { kind: 'rejected', message: `「에픽」 종류는 부모 ${checkpoint.key}(체크포인트) 아래에 둘 수 없습니다 — 먼저 부모를 떼거나 바꾼 뒤 종류를 바꾸세요.` } })
    expectUntouched({ store, db, before, changes })
  })

  it('ⓒ 자식이 새 종류 아래 못 옴 — 자식 있는 체크포인트 → 작업, 사유에 위반 자식 키 목록', () => {
    const { db, store } = open()
    const spaceKey = space(store)
    const checkpoint = create({ store, spaceKey, kindKey: 'checkpoint' })
    const task = create({ store, spaceKey, kindKey: 'task', parentId: checkpoint.id })
    const bug = create({ store, spaceKey, kindKey: 'bug', parentId: checkpoint.id })
    const before = get({ store, itemId: checkpoint.id })
    const changes = changeCount({ db })
    expect(changeKind({ store, itemId: checkpoint.id, kindKey: 'task' })).toMatchObject({ ok: false, error: { kind: 'rejected', message: `「작업」 종류 아래에 둘 수 없는 자식이 있습니다: ${task.key}, ${bug.key} — 먼저 그 자식의 부모를 바꾸세요.` } })
    expectUntouched({ store, db, before, changes })
  })

  it('ⓓ ⓒ 의 자식이 보관된 자식뿐이어도 거절', () => {
    const { db, store } = open()
    const spaceKey = space(store)
    const checkpoint = create({ store, spaceKey, kindKey: 'checkpoint' })
    const task = create({ store, spaceKey, kindKey: 'task', parentId: checkpoint.id })
    expect(store.answer({ call: { op: 'archiveItem', itemId: task.id }, writeId: null }).ok).toBe(true)
    const listed = store.answer({ call: { op: 'listChildren', itemId: checkpoint.id }, writeId: null })
    expect(listed.ok && listed.result.op === 'listChildren' ? listed.result.items : null).toEqual([])
    const before = get({ store, itemId: checkpoint.id })
    const changes = changeCount({ db })
    expect(changeKind({ store, itemId: checkpoint.id, kindKey: 'task' })).toMatchObject({ ok: false, error: { kind: 'rejected', message: `「작업」 종류 아래에 둘 수 없는 자식이 있습니다: ${task.key} — 먼저 그 자식의 부모를 바꾸세요.` } })
    expectUntouched({ store, db, before, changes })
  })

  it('ⓔ 없는 작업', () => {
    const { db, store } = open()
    space(store)
    const changes = changeCount({ db })
    expect(changeKind({ store, itemId: 'no-such-item', kindKey: 'task' })).toMatchObject({ ok: false, error: { kind: 'rejected', message: '없는 작업입니다.' } })
    expect(changeCount({ db })).toBe(changes)
  })

  it('ⓕ 낡은 ifVersion → conflict + 지금 값 실음', () => {
    const { db, store } = open()
    const item = create({ store, spaceKey: space(store), kindKey: 'task' })
    store.answer({ call: { op: 'updateItem', itemId: item.id, fields: { title: '바뀜' }, ifVersion: null }, writeId: null })
    const before = get({ store, itemId: item.id })
    const changes = changeCount({ db })
    const outcome = changeKind({ store, itemId: item.id, kindKey: 'checkpoint', ifVersion: item.version })
    expect(outcome).toMatchObject({ ok: false, error: { kind: 'conflict', conflict: { current: { id: item.id, title: '바뀜', version: before.version, kind: { key: 'task' } } } } })
    expectUntouched({ store, db, before, changes })
  })
})

describe('종류 바꾸기 — 같은 종류 (C4)', () => {
  it('지금과 같은 종류 → 성공 응답, 저장 0, 판 그대로, 변경 기록 0줄', () => {
    const { db, store } = open()
    const item = create({ store, spaceKey: space(store), kindKey: 'task' })
    const changes = changeCount({ db })
    const outcome = changeKind({ store, itemId: item.id, kindKey: 'task', ifVersion: item.version, writeId: 'same' })
    expect(outcome).toMatchObject({ ok: true, result: { op: 'changeKind', changed: false, item: { id: item.id, version: item.version, kind: { key: 'task' } } } })
    expectUntouched({ store, db, before: item, changes })
    expect(kindRows({ db, itemId: item.id })).toEqual([])
  })
})

describe('종류 바꾸기 — 변경 기록 (C5 로컬)', () => {
  it('성공마다 kind 줄 1개(바뀌기 전·뒤 종류 이름, writeId) · listHistory 에 보인다', () => {
    const { db, store } = open()
    const item = create({ store, spaceKey: space(store), kindKey: 'task' })
    changeKind({ store, itemId: item.id, kindKey: 'checkpoint', writeId: 'w-1' })
    changeKind({ store, itemId: item.id, kindKey: 'epic', writeId: 'w-2' })
    expect(kindRows({ db, itemId: item.id })).toEqual([
      { field: 'kind', from_value: '작업', to_value: '체크포인트', write_id: 'w-1' },
      { field: 'kind', from_value: '체크포인트', to_value: '에픽', write_id: 'w-2' },
    ])
    const history = store.answer({ call: { op: 'listHistory', itemId: item.id }, writeId: null })
    expect(history.ok && history.result.op === 'listHistory' ? history.result.entries.filter((entry) => entry.field === 'kind').map((entry) => [entry.from, entry.to, entry.writeId]) : null)
      .toEqual([['작업', '체크포인트', 'w-1'], ['체크포인트', '에픽', 'w-2']])
  })
})
