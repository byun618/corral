// 로컬 일감 저장소 (LIFE-859 ②③) — 계약 연산 22개를 SQLite 위에서 한다. 결과는 계약 모양(`WorkResult`) 그대로 — main 의 출처 클라이언트가 옮기기만 한다.
//
// - 쓰기는 한 트랜잭션: 일감 갱신과 그 변경 기록(`changes`)이 함께 커밋되거나 함께 없어진다(C2ⓔ). 기기 안 순번도 같은 트랜잭션에서 올린다.
// - 키 번호는 스페이스의 `next_number` — 개수로 세지 않는다(중간 일감이 빠져도 번호가 겹치지 않는다).
// - 순서는 분수 색인(`rank.ts`) — 끼워 넣기 한 번이 그 일감의 rank 하나만 쓴다.
// - 부모 바꾸기는 같은 스페이스 안만, 자기 자손 아래로는 못 간다(순환 거절).
// - 연결 기록은 양쪽 일감에 남는다(한쪽만 남기지 않는다).
// - 시각은 이 프로세스 안에서 늘 앞으로 간다(같은 밀리초의 연속 쓰기도 순서가 보이게).

import { randomUUID } from 'node:crypto'
import type { DatabaseSync, SQLInputValue, SQLOutputValue } from 'node:sqlite'
import {
  createFieldsProblem,
  readWorkPriority,
  readWorkRelationKind,
  WORK_HISTORY_FIELDS,
  type WorkCall,
  type WorkCategory,
  type WorkComment,
  type WorkCreateMeta,
  type WorkError,
  type WorkErrorKind,
  type WorkFieldPatch,
  type WorkHistoryEntry,
  type WorkHistoryField,
  type WorkItem,
  type WorkItemRef,
  type WorkKind,
  type WorkLink,
  type WorkLinkRecord,
  type WorkPlacement,
  type WorkPriority,
  type WorkRelation,
  type WorkRelationKind,
  type WorkResolution,
  type WorkResult,
  type WorkSpace,
  type WorkStatus,
} from '../../shared/work.js'
import { LOCAL_CAPABILITIES, localSpaceProblem, normalizeLocalPrefix, readWorkLinkValue, takenMessage, workLinkIdentity } from '../../shared/local-work.js'
import { isBusy, transaction } from './db.js'
import { isRank, rankBetween } from './rank.js'

export type LocalOutcome = { ok: true; result: WorkResult } | { ok: false; error: WorkError }
export type LocalSpaceInput = { prefix: string; name: string; color?: string | null; description?: string | null }
export type LocalSpaceResult = { ok: true; space: WorkSpace } | { ok: false; error: WorkError }
/** 목록 거르기·검색(LIFE-901) — 계약 밖 읽기. 준 칸은 모두 AND, 결과·쪽 나눔은 `listItems` 와 같은 모양. id 는 이미 푼 값(키 아님). */
export type LocalFilter = { spaceKey: string; cursor: string | null; kindKey?: string; parentId?: string; rootId?: string; category?: WorkCategory; placement?: WorkPlacement; query?: string }

export const LOCAL_PAGE_SIZE = 100
const KEY_SHAPE = /^([A-Za-z][A-Za-z0-9]*)-(\d{1,15})$/

const PAIR: Record<WorkRelationKind, WorkRelationKind> = {
  is_blocked_by: 'blocks',
  blocks: 'is_blocked_by',
  duplicates: 'is_duplicated_by',
  is_duplicated_by: 'duplicates',
  relates_to: 'relates_to',
}

/** 새 스페이스의 기본 상태·종류 — 스페이스마다 행으로 둔다(나중에 스페이스별로 고칠 수 있게). */
const DEFAULT_STATUSES: { key: string; label: string; category: WorkCategory }[] = [
  { key: 'todo', label: '할 일', category: 'todo' },
  { key: 'in_progress', label: '진행 중', category: 'in_progress' },
  { key: 'done', label: '완료', category: 'done' },
]
const DEFAULT_KINDS: WorkKind[] = [
  { key: 'epic', label: '에픽', childKinds: ['task', 'bug', 'checkpoint'] },
  { key: 'checkpoint', label: '체크포인트', childKinds: ['task', 'bug'] },
  { key: 'task', label: '작업', childKinds: [] },
  { key: 'bug', label: '버그', childKinds: ['task'] },
]

type Row = Record<string, SQLOutputValue>
type SpaceRow = { id: string; prefix: string; name: string; color: string | null; description: string | null; nextNumber: number }
type ItemRow = {
  id: string; spaceId: string; prefix: string; number: number; kindKey: string; title: string; body: string | null; statusKey: string
  resolution: WorkResolution | null; doneAt: string | null; priority: WorkPriority | null; dueAt: string | null; parentId: string | null
  placement: WorkPlacement; rank: string; version: number; updatedAt: string
}
type Change = { itemId: string; field: WorkHistoryField; from: string | null; to: string | null }

/** 계약 연산에서 오는 거절 — 트랜잭션 안에서 던지면 되돌리고 그 오류로 답한다. */
class Refusal extends Error {
  constructor(readonly error: WorkError) { super(error.message) }
}

function fail({ kind, message }: { kind: WorkErrorKind; message: string }): WorkError {
  return { kind, message, status: null }
}

function rejected(message: string): LocalOutcome {
  return { ok: false, error: fail({ kind: 'rejected', message }) }
}

function text({ row, column }: { row: Row; column: string }): string {
  const value = row[column]
  if (typeof value !== 'string') throw new Error(`local store: ${column} is not text`)
  return value
}

function nullableText({ row, column }: { row: Row; column: string }): string | null {
  const value = row[column]
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') throw new Error(`local store: ${column} is not text`)
  return value
}

function integer({ row, column }: { row: Row; column: string }): number {
  const value = row[column]
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (typeof value === 'bigint') return Number(value)
  throw new Error(`local store: ${column} is not an integer`)
}

function readCategory(value: string): WorkCategory {
  if (value === 'todo' || value === 'in_progress' || value === 'done') return value
  throw new Error(`local store: category ${value}`)
}

function readResolution(value: string | null): WorkResolution | null {
  return value === 'completed' || value === 'cancelled' || value === 'other' ? value : null
}

function readPlacement(value: string): WorkPlacement {
  return value === 'backlog' ? 'backlog' : 'board'
}

function readHistoryField(value: string): WorkHistoryField | null {
  return WORK_HISTORY_FIELDS.find((field) => field === value) ?? null
}

function readChildKinds(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : []
  } catch {
    return []
  }
}

export class LocalWorkStore {
  private readonly db: DatabaseSync
  private readonly deviceId: string
  private readonly pageSize: number
  private lastAt = 0
  /** 시험용 — 변경 기록을 쓰기 직전에 부른다(던지면 그 쓰기 전체가 되돌아가는지 본다, C2ⓔ). */
  beforeChange: (() => void) | null = null

  constructor({ db, deviceId, pageSize = LOCAL_PAGE_SIZE }: { db: DatabaseSync; deviceId: string; pageSize?: number }) {
    this.db = db
    this.deviceId = deviceId
    this.pageSize = pageSize
  }

  /**
   * 스페이스 넣기 — 접두사는 대문자로 맞춘 뒤 모양(영대문자 시작, 영숫자 10자까지)·예약(`LIFE`)·전체 유일을 본다. 레포 칸은 없다.
   * 기본 상태·종류를 함께 넣는다. 만들기 연산(`createSpace`, LIFE-860)이 이 함수를 그대로 부른다 — 모양·예약·이름 검사는 폼 사전 검사와 같은 함수
   * (`localSpaceProblem`), 유일은 트랜잭션 안 DB 조회 + 스키마 유일 인덱스(`spaces_prefix` NOCASE — 같은 접두사 두 만들기는 하나만 성공하고 둘째는 거절된다).
   */
  insertSpace(input: LocalSpaceInput): LocalSpaceResult {
    const prefix = normalizeLocalPrefix(input.prefix)
    const name = input.name.trim()
    const problem = localSpaceProblem({ prefix, name, taken: [] })
    if (problem !== null) return { ok: false, error: fail({ kind: 'rejected', message: problem }) }
    try {
      const id = transaction({ db: this.db, run: () => {
        if (this.db.prepare('SELECT id FROM spaces WHERE prefix = ? COLLATE NOCASE').get(prefix) !== undefined) throw new Refusal(fail({ kind: 'rejected', message: takenMessage(prefix) }))
        const spaceId = randomUUID()
        this.db.prepare('INSERT INTO spaces (id, prefix, name, color, description, next_number, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)')
          .run(spaceId, prefix, name, input.color ?? null, input.description ?? null, this.now())
        DEFAULT_STATUSES.forEach((status, position) => {
          this.db.prepare('INSERT INTO statuses (id, space_id, key, label, category, position, color) VALUES (?, ?, ?, ?, ?, ?, NULL)').run(randomUUID(), spaceId, status.key, status.label, status.category, position)
        })
        DEFAULT_KINDS.forEach((kind, position) => {
          this.db.prepare('INSERT INTO kinds (id, space_id, key, label, child_kinds, position) VALUES (?, ?, ?, ?, ?, ?)').run(randomUUID(), spaceId, kind.key, kind.label, JSON.stringify(kind.childKinds), position)
        })
        return spaceId
      } })
      const space = this.spaceOf(id)
      if (space === null) throw new Error('local store: inserted space missing')
      return { ok: true, space: this.workSpace(space) }
    } catch (error) {
      return { ok: false, error: this.errorOf(error) }
    }
  }

  /** 지금 있는 스페이스 접두사 — main 이 로컬 키 모양(자동 연결·키 링크)을 만든다(r1 판정 A). */
  prefixes(): string[] {
    return this.db.prepare('SELECT prefix FROM spaces ORDER BY prefix').all().map((row) => text({ row, column: 'prefix' }))
  }

  answer({ call, writeId }: { call: WorkCall; writeId: string | null }): LocalOutcome {
    try {
      return this.decide({ call, writeId })
    } catch (error) {
      return { ok: false, error: this.errorOf(error) }
    }
  }

  /**
   * 거른 목록(LIFE-901) — 계약 연산 `searchItems`(능력 `querySearch`)와 별개다: 그 연산은 로컬에서 닫힌 채 두고(계약 묶음·화면 검색 경로 그대로)
   * CLI·MCP 만 이 읽기를 쓴다. 커서는 `listItems` 와 같은 (rank, id) — 커서 뒤 행을 읽어 걸러 한 쪽을 자른다(거른 결과 위에서 이어진다).
   * `rootId` = 그 일감의 자손 전부(깊이 무관, 루트 제외). `query` = 제목·본문·키, 대소문자 무시 부분 일치.
   */
  filterItems(filter: LocalFilter): LocalOutcome {
    try {
      return this.filtered(filter)
    } catch (error) {
      return { ok: false, error: this.errorOf(error) }
    }
  }

  private filtered({ spaceKey, cursor, kindKey, parentId, rootId, category, placement, query }: LocalFilter): LocalOutcome {
    const space = this.spaceOf(spaceKey)
    if (space === null) return rejected('없는 스페이스입니다.')
    const after = cursor === null ? null : readCursor(cursor)
    if (cursor !== null && after === null) return rejected('잘못된 커서입니다.')
    const rows = after === null
      ? this.items({ where: 'items.space_id = ?', params: [space.id] })
      : this.items({ where: 'items.space_id = ? AND (items.rank > ? OR (items.rank = ? AND items.id > ?))', params: [space.id, after.rank, after.rank, after.id] })
    const descendants = rootId === undefined ? null : this.descendantsOf(rootId)
    const categories = new Map(this.statuses(space.id).map((status) => [status.key, status.category]))
    const needle = query?.toLowerCase()
    const matched = rows.filter((row) => (kindKey === undefined || row.kindKey === kindKey)
      && (parentId === undefined || row.parentId === parentId)
      && (descendants === null || descendants.has(row.id))
      && (category === undefined || (categories.get(row.statusKey) ?? 'todo') === category)
      && (placement === undefined || row.placement === placement)
      && (needle === undefined || [row.title, row.body ?? '', this.keyOf(row)].some((value) => value.toLowerCase().includes(needle))))
    const page = matched.slice(0, this.pageSize)
    const last = page.at(-1)
    const nextCursor = matched.length > this.pageSize && last !== undefined ? `${last.rank}|${last.id}` : null
    return { ok: true, result: { op: 'listItems', items: page.map((item) => this.view({ item, withRelations: false })), nextCursor, truncated: false } }
  }

  /** 자손 id 전부 — 부모 사슬을 따라 내려간다(UNION 이 이미 본 행을 다시 넣지 않아 사슬이 돌아도 멈춘다). 루트는 뺀다. */
  private descendantsOf(rootId: string): Set<string> {
    const rows = this.db.prepare('WITH RECURSIVE tree(id) AS (SELECT id FROM items WHERE parent_id = ? UNION SELECT items.id FROM items JOIN tree ON items.parent_id = tree.id) SELECT id FROM tree').all(rootId)
    const ids = new Set(rows.map((row) => text({ row, column: 'id' })))
    ids.delete(rootId)
    return ids
  }

  private errorOf(error: unknown): WorkError {
    if (error instanceof Refusal) return error.error
    if (isBusy(error)) return fail({ kind: 'local_write', message: '로컬 저장소를 다른 쪽이 잠그고 있어 처리하지 못했습니다 — 잠시 뒤 다시 시도하세요.' })
    return fail({ kind: 'local_write', message: `로컬 저장소가 요청을 처리하지 못했습니다 (${error instanceof Error ? error.name : '알 수 없는 오류'}).` })
  }

  private decide({ call, writeId }: { call: WorkCall; writeId: string | null }): LocalOutcome {
    switch (call.op) {
      case 'listSpaces':
        return { ok: true, result: { op: 'listSpaces', spaces: this.spaces().map((space) => this.workSpace(space)), capabilities: LOCAL_CAPABILITIES } }
      case 'listStatuses': {
        const space = this.spaceOf(call.spaceKey)
        if (space === null) return rejected('없는 스페이스입니다.')
        return { ok: true, result: { op: 'listStatuses', statuses: this.statuses(space.id), kinds: this.kinds(space.id) } }
      }
      case 'listItems':
        return this.listItems({ spaceKey: call.spaceKey, cursor: call.cursor })
      case 'getItem': {
        const item = this.item(call.itemId)
        return item === null ? rejected('없는 작업입니다.') : { ok: true, result: { op: 'getItem', item: this.view({ item, withRelations: true }) } }
      }
      case 'findByKey': {
        const item = this.itemByKey(call.key)
        return { ok: true, result: { op: 'findByKey', item: item === null ? null : this.view({ item, withRelations: true }) } }
      }
      case 'listTransitions': {
        const item = this.item(call.itemId)
        if (item === null) return rejected('없는 작업입니다.')
        return { ok: true, result: { op: 'listTransitions', statusKeys: this.statuses(item.spaceId).map((status) => status.key), blocked: [] } }
      }
      case 'changeStatus':
        return this.changeStatus({ call, writeId })
      case 'updateItem':
        return this.write({ itemId: call.itemId, ifVersion: call.ifVersion, op: 'updateItem', apply: (item) => this.updateFields({ item, fields: call.fields, writeId }) })
      case 'listChildren': {
        const item = this.item(call.itemId)
        if (item === null) return rejected('없는 작업입니다.')
        const children = this.items({ where: 'items.parent_id = ?', params: [item.id] })
        return { ok: true, result: { op: 'listChildren', items: children.map((row) => this.view({ item: row, withRelations: false })) } }
      }
      case 'getCreateMeta': {
        const meta = this.createMeta({ spaceKey: call.spaceKey, kindKey: call.kindKey })
        return meta.ok ? { ok: true, result: { op: 'getCreateMeta', meta: meta.meta } } : { ok: false, error: meta.error }
      }
      case 'createItem':
        return this.createItem({ call, writeId })
      case 'listHistory': {
        if (this.item(call.itemId) === null) return rejected('없는 작업입니다.')
        return { ok: true, result: { op: 'listHistory', entries: this.history(call.itemId) } }
      }
      case 'searchItems':
        return { ok: false, error: fail({ kind: 'unsupported', message: '로컬 출처에는 질의 검색이 없습니다.' }) }
      case 'setPlacement': {
        const placement = call.placement
        return this.write({ itemId: call.itemId, ifVersion: call.ifVersion, op: 'setPlacement', apply: (item) => {
          if (item.placement === placement) return
          this.db.prepare('UPDATE items SET placement = ? WHERE id = ?').run(placement, item.id)
          this.touch({ item, writeId, changes: [{ itemId: item.id, field: 'placement', from: item.placement, to: placement }] })
        } })
      }
      case 'setParent':
        return this.setParent({ call, writeId })
      case 'reorder':
        return this.reorder({ itemId: call.itemId, afterId: call.afterId })
      case 'addRelation':
        return this.addRelation({ itemId: call.itemId, kind: call.kind, otherKey: call.otherKey, writeId })
      case 'removeRelation':
        return this.removeRelation({ itemId: call.itemId, relationId: call.relationId, writeId })
      case 'listComments': {
        if (this.item(call.itemId) === null) return rejected('없는 작업입니다.')
        const comments = this.db.prepare('SELECT id, author, body, created_at FROM comments WHERE item_id = ? ORDER BY created_at, id').all(call.itemId).map((row): WorkComment => ({ id: text({ row, column: 'id' }), author: nullableText({ row, column: 'author' }), body: text({ row, column: 'body' }), createdAt: text({ row, column: 'created_at' }) }))
        return { ok: true, result: { op: 'listComments', comments } }
      }
      case 'addComment': {
        const item = this.item(call.itemId)
        if (item === null) return rejected('없는 작업입니다.')
        const comment: WorkComment = { id: randomUUID(), author: null, body: call.body, createdAt: this.now() }
        transaction({ db: this.db, run: () => {
          this.db.prepare('INSERT INTO comments (id, item_id, author, body, created_at) VALUES (?, ?, NULL, ?, ?)').run(comment.id, item.id, comment.body, comment.createdAt)
        } })
        return { ok: true, result: { op: 'addComment', comment } }
      }
      case 'saveWorkLink':
      case 'removeWorkLink':
        return this.storeWorkLink({ call })
      case 'createSpace': {
        const made = this.insertSpace({ prefix: call.prefix, name: call.name })
        return made.ok ? { ok: true, result: { op: 'createSpace', space: made.space } } : { ok: false, error: made.error }
      }
    }
  }

  // --- 읽기 ---

  private spaces(): SpaceRow[] {
    return this.db.prepare('SELECT id, prefix, name, color, description, next_number FROM spaces ORDER BY created_at, prefix').all().map((row) => this.spaceRow(row))
  }

  private spaceOf(id: string): SpaceRow | null {
    const row = this.db.prepare('SELECT id, prefix, name, color, description, next_number FROM spaces WHERE id = ?').get(id)
    return row === undefined ? null : this.spaceRow(row)
  }

  private spaceRow(row: Row): SpaceRow {
    return { id: text({ row, column: 'id' }), prefix: text({ row, column: 'prefix' }), name: text({ row, column: 'name' }), color: nullableText({ row, column: 'color' }), description: nullableText({ row, column: 'description' }), nextNumber: integer({ row, column: 'next_number' }) }
  }

  private workSpace(space: SpaceRow): WorkSpace {
    const open = this.db.prepare(
      'SELECT COUNT(*) AS open FROM items JOIN statuses ON statuses.space_id = items.space_id AND statuses.key = items.status_key WHERE items.space_id = ? AND statuses.category <> \'done\'',
    ).get(space.id)
    return { key: space.id, name: space.name, color: space.color, description: space.description, openCount: open === undefined ? 0 : integer({ row: open, column: 'open' }), role: 'regular', capabilities: {}, keyPrefix: space.prefix }
  }

  private statuses(spaceId: string): WorkStatus[] {
    return this.db.prepare('SELECT key, label, category, position, color FROM statuses WHERE space_id = ? ORDER BY position').all(spaceId)
      .map((row) => ({ key: text({ row, column: 'key' }), label: text({ row, column: 'label' }), category: readCategory(text({ row, column: 'category' })), order: integer({ row, column: 'position' }), color: nullableText({ row, column: 'color' }) }))
  }

  private kinds(spaceId: string): WorkKind[] {
    return this.db.prepare('SELECT key, label, child_kinds FROM kinds WHERE space_id = ? ORDER BY position').all(spaceId)
      .map((row) => ({ key: text({ row, column: 'key' }), label: text({ row, column: 'label' }), childKinds: readChildKinds(text({ row, column: 'child_kinds' })) }))
  }

  private items({ where, params, limit }: { where: string; params: SQLInputValue[]; limit?: number }): ItemRow[] {
    const sql = `SELECT items.id, items.space_id, spaces.prefix, items.number, items.kind_key, items.title, items.body, items.status_key, items.resolution, items.done_at,
      items.priority, items.due_at, items.parent_id, items.placement, items.rank, items.version, items.updated_at
      FROM items JOIN spaces ON spaces.id = items.space_id WHERE ${where} ORDER BY items.rank, items.id${limit === undefined ? '' : ` LIMIT ${limit}`}`
    return this.db.prepare(sql).all(...params).map((row) => ({
      id: text({ row, column: 'id' }), spaceId: text({ row, column: 'space_id' }), prefix: text({ row, column: 'prefix' }), number: integer({ row, column: 'number' }), kindKey: text({ row, column: 'kind_key' }), title: text({ row, column: 'title' }),
      body: nullableText({ row, column: 'body' }), statusKey: text({ row, column: 'status_key' }), resolution: readResolution(nullableText({ row, column: 'resolution' })), doneAt: nullableText({ row, column: 'done_at' }),
      priority: readWorkPriority(nullableText({ row, column: 'priority' })), dueAt: nullableText({ row, column: 'due_at' }), parentId: nullableText({ row, column: 'parent_id' }), placement: readPlacement(text({ row, column: 'placement' })),
      rank: text({ row, column: 'rank' }), version: integer({ row, column: 'version' }), updatedAt: text({ row, column: 'updated_at' }),
    }))
  }

  private item(id: string): ItemRow | null {
    return this.items({ where: 'items.id = ?', params: [id] })[0] ?? null
  }

  /** 키로 찾기 — 접두사는 대소문자 무시, 모양 밖은 null. */
  private itemByKey(key: string): ItemRow | null {
    const match = KEY_SHAPE.exec(key.trim())
    const prefix = match?.[1]
    const number = match?.[2]
    if (prefix === undefined || number === undefined) return null
    return this.items({ where: 'spaces.prefix = ? COLLATE NOCASE AND items.number = ?', params: [prefix, Number(number)] })[0] ?? null
  }

  private keyOf(item: Pick<ItemRow, 'prefix' | 'number'>): string {
    return `${item.prefix}-${item.number}`
  }

  private statusOf(item: Pick<ItemRow, 'spaceId' | 'statusKey'>): WorkStatus | null {
    return this.statuses(item.spaceId).find((status) => status.key === item.statusKey) ?? null
  }

  private listItems({ spaceKey, cursor }: { spaceKey: string; cursor: string | null }): LocalOutcome {
    const space = this.spaceOf(spaceKey)
    if (space === null) return rejected('없는 스페이스입니다.')
    // 커서 = 앞 쪽 마지막 행의 (rank, id) — 그 뒤부터. 중간에 끼우거나 지워도 쪽이 밀리지 않는다.
    const after = cursor === null ? null : readCursor(cursor)
    if (cursor !== null && after === null) return rejected('잘못된 커서입니다.')
    const rows = after === null
      ? this.items({ where: 'items.space_id = ?', params: [space.id], limit: this.pageSize + 1 })
      : this.items({ where: 'items.space_id = ? AND (items.rank > ? OR (items.rank = ? AND items.id > ?))', params: [space.id, after.rank, after.rank, after.id], limit: this.pageSize + 1 })
    const page = rows.slice(0, this.pageSize)
    const last = page.at(-1)
    const nextCursor = rows.length > this.pageSize && last !== undefined ? `${last.rank}|${last.id}` : null
    return { ok: true, result: { op: 'listItems', items: page.map((item) => this.view({ item, withRelations: false })), nextCursor, truncated: false } }
  }

  private relationsOf(item: ItemRow): WorkRelation[] {
    const rows = this.db.prepare('SELECT id, from_id, to_id, kind FROM relations WHERE from_id = ? OR to_id = ? ORDER BY created_at, id').all(item.id, item.id)
    return rows.flatMap((row) => {
      const kind = readWorkRelationKind(text({ row, column: 'kind' }))
      const outgoing = text({ row, column: 'from_id' }) === item.id
      const other = this.item(outgoing ? text({ row, column: 'to_id' }) : text({ row, column: 'from_id' }))
      if (kind === null || other === null) return []
      return [{ id: text({ row, column: 'id' }), kind: outgoing ? kind : PAIR[kind], other: this.refOf(other) }]
    })
  }

  private refOf(item: ItemRow): WorkItemRef {
    const status = this.statusOf(item)
    return { id: item.id, key: this.keyOf(item), title: item.title, statusLabel: status?.label ?? item.statusKey, category: status?.category ?? 'todo', spaceKey: item.spaceId }
  }

  private workLinksOf(itemId: string): WorkLinkRecord[] {
    return this.db.prepare('SELECT link, machine, repo, created_at FROM work_links WHERE item_id = ? ORDER BY created_at, id').all(itemId).flatMap((row) => {
      let parsed: unknown = null
      try {
        parsed = JSON.parse(text({ row, column: 'link' }))
      } catch {
        return []
      }
      const link = readWorkLinkValue(parsed)
      return link === null ? [] : [{ link, machine: nullableText({ row, column: 'machine' }), repo: nullableText({ row, column: 'repo' }), createdAt: text({ row, column: 'created_at' }) }]
    })
  }

  private view({ item, withRelations }: { item: ItemRow; withRelations: boolean }): WorkItem {
    const relations = this.relationsOf(item)
    const openBlockers = relations.filter((relation) => relation.kind === 'is_blocked_by' && relation.other.category !== 'done').map((relation) => ({ id: relation.other.id, key: relation.other.key, title: relation.other.title }))
    const kind = this.kinds(item.spaceId).find((entry) => entry.key === item.kindKey) ?? { key: item.kindKey, label: item.kindKey, childKinds: [] }
    return {
      id: item.id,
      key: this.keyOf(item),
      spaceKey: item.spaceId,
      title: item.title,
      body: withRelations ? item.body : null,
      kind,
      statusKey: item.statusKey,
      category: this.statusOf(item)?.category ?? 'todo',
      resolution: item.resolution,
      doneAt: item.doneAt,
      priority: item.priority,
      dueAt: item.dueAt,
      parentId: item.parentId,
      placement: item.placement,
      rank: item.rank,
      openBlockerCount: openBlockers.length,
      openBlockers,
      updatedAt: item.updatedAt,
      version: String(item.version),
      relations: withRelations ? relations : null,
      workLinks: withRelations ? this.workLinksOf(item.id) : [],
      bodyLock: null,
    }
  }

  private history(itemId: string): WorkHistoryEntry[] {
    return this.db.prepare('SELECT id, field, from_value, to_value, at, write_id FROM changes WHERE item_id = ? ORDER BY at, device_id, device_seq').all(itemId).flatMap((row) => {
      const field = readHistoryField(text({ row, column: 'field' }))
      return field === null ? [] : [{ id: text({ row, column: 'id' }), at: text({ row, column: 'at' }), author: null, field, from: nullableText({ row, column: 'from_value' }), to: nullableText({ row, column: 'to_value' }), writeId: nullableText({ row, column: 'write_id' }) }]
    })
  }

  private createMeta({ spaceKey, kindKey }: { spaceKey: string; kindKey: string }): { ok: true; meta: WorkCreateMeta } | { ok: false; error: WorkError } {
    const space = this.spaceOf(spaceKey)
    if (space === null) return { ok: false, error: fail({ kind: 'rejected', message: '없는 스페이스입니다.' }) }
    if (!this.kinds(space.id).some((kind) => kind.key === kindKey)) return { ok: false, error: fail({ kind: 'rejected', message: '없는 종류입니다.' }) }
    const open = this.statuses(space.id).filter((status) => status.category !== 'done')
    const first = open.find((status) => status.category === 'todo') ?? open[0]
    if (first === undefined) return { ok: false, error: fail({ kind: 'rejected', message: '만들 수 있는 상태가 없는 스페이스입니다.' }) }
    return { ok: true, meta: { spaceKey, kindKey, statusKeys: open.map((status) => status.key), defaultStatusKey: first.key, placement: 'applies', accepts: { body: true, priority: true }, fields: [] } }
  }

  // --- 쓰기 ---

  /** 낡은 판이면 충돌(지금 값을 싣는다, 저장 0). 맞으면 `apply` 를 한 트랜잭션에서 하고 단건을 다시 읽어 답한다. */
  private write({ itemId, ifVersion, op, apply }: { itemId: string; ifVersion: string | null; op: 'changeStatus' | 'setPlacement' | 'setParent' | 'updateItem'; apply: (item: ItemRow) => void }): LocalOutcome {
    transaction({ db: this.db, run: () => {
      const item = this.item(itemId)
      if (item === null) throw new Refusal(fail({ kind: 'rejected', message: '없는 작업입니다.' }))
      if (ifVersion !== null && ifVersion !== String(item.version)) {
        throw new Refusal({ ...fail({ kind: 'conflict', message: `${this.keyOf(item)} 이(가) 연 뒤에 바뀌었습니다 — 새로 불러오거나 덮어쓰세요.` }), conflict: { current: this.view({ item, withRelations: true }), by: null } })
      }
      apply(item)
    } })
    const after = this.item(itemId)
    if (after === null) return rejected('없는 작업입니다.')
    return { ok: true, result: { op, item: this.view({ item: after, withRelations: true }) } }
  }

  /** 판을 올리고 시각을 새로 하고 변경 기록을 남긴다 — 부르는 쪽 트랜잭션 안에서. */
  private touch({ item, writeId, changes }: { item: Pick<ItemRow, 'id' | 'updatedAt'>; writeId: string | null; changes: Change[] }): void {
    this.db.prepare('UPDATE items SET version = version + 1, updated_at = ? WHERE id = ?').run(this.now(), item.id)
    for (const change of changes) this.record({ change, writeId })
  }

  /** 변경 기록 한 줄 — 기기 안 순번을 메타에서 받아 올린다(같은 트랜잭션). */
  private record({ change, writeId }: { change: Change; writeId: string | null }): void {
    this.beforeChange?.()
    const current = this.db.prepare("SELECT value FROM meta WHERE key = 'device_seq'").get()
    const seq = Number(current === undefined ? '0' : text({ row: current, column: 'value' })) + 1
    this.db.prepare("UPDATE meta SET value = ? WHERE key = 'device_seq'").run(String(seq))
    this.db.prepare('INSERT INTO changes (id, item_id, field, from_value, to_value, at, write_id, device_id, device_seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), change.itemId, change.field, change.from, change.to, this.now(), writeId, this.deviceId, seq)
  }

  private statusText({ spaceId, statusKey, resolution }: { spaceId: string; statusKey: string; resolution: WorkResolution | null }): string {
    const label = this.statusOf({ spaceId, statusKey })?.label ?? statusKey
    return resolution === 'cancelled' ? `${label} · 취소함` : label
  }

  private changeStatus({ call, writeId }: { call: Extract<WorkCall, { op: 'changeStatus' }>; writeId: string | null }): LocalOutcome {
    return this.write({ itemId: call.itemId, ifVersion: call.ifVersion, op: 'changeStatus', apply: (item) => {
      const target = this.statusOf({ spaceId: item.spaceId, statusKey: call.statusKey })
      if (target === null) throw new Refusal(fail({ kind: 'rejected', message: '이 스페이스에 없는 상태입니다.' }))
      const same = call.statusKey === item.statusKey
      // 완료 분류로 가면 고른 갈래, 없으면 같은 상태의 지금 갈래, 그것도 없으면 완료함. 완료 분류가 아니면 갈래 없음.
      const resolution: WorkResolution | null = target.category !== 'done' ? null : call.resolution ?? (same ? item.resolution : null) ?? 'completed'
      if (same && resolution === item.resolution) return
      const from = this.categoryOf(item)
      const doneAt = target.category !== 'done' ? null : from === 'done' && item.doneAt !== null ? item.doneAt : this.now()
      this.db.prepare('UPDATE items SET status_key = ?, resolution = ?, done_at = ? WHERE id = ?').run(call.statusKey, resolution, doneAt, item.id)
      this.touch({ item, writeId, changes: [{ itemId: item.id, field: 'status', from: this.statusText(item), to: this.statusText({ spaceId: item.spaceId, statusKey: call.statusKey, resolution }) }] })
    } })
  }

  private categoryOf(item: Pick<ItemRow, 'spaceId' | 'statusKey'>): WorkCategory {
    return this.statusOf(item)?.category ?? 'todo'
  }

  private updateFields({ item, fields, writeId }: { item: ItemRow; fields: WorkFieldPatch; writeId: string | null }): void {
    const changes: Change[] = []
    if (fields.title !== undefined && fields.title !== item.title) {
      this.db.prepare('UPDATE items SET title = ? WHERE id = ?').run(fields.title, item.id)
      changes.push({ itemId: item.id, field: 'title', from: item.title, to: fields.title })
    }
    if (fields.body !== undefined && fields.body !== item.body) {
      this.db.prepare('UPDATE items SET body = ? WHERE id = ?').run(fields.body, item.id)
      changes.push({ itemId: item.id, field: 'body', from: null, to: null })
    }
    if (fields.priority !== undefined && fields.priority !== item.priority) {
      this.db.prepare('UPDATE items SET priority = ? WHERE id = ?').run(fields.priority, item.id)
      changes.push({ itemId: item.id, field: 'priority', from: item.priority, to: fields.priority })
    }
    if (fields.dueAt !== undefined && fields.dueAt !== item.dueAt) {
      this.db.prepare('UPDATE items SET due_at = ? WHERE id = ?').run(fields.dueAt, item.id)
      changes.push({ itemId: item.id, field: 'dueAt', from: item.dueAt, to: fields.dueAt })
    }
    if (changes.length > 0) this.touch({ item, writeId, changes })
  }

  private createItem({ call, writeId }: { call: Extract<WorkCall, { op: 'createItem' }>; writeId: string | null }): LocalOutcome {
    const meta = this.createMeta({ spaceKey: call.spaceKey, kindKey: call.kindKey })
    if (!meta.ok) return { ok: false, error: meta.error }
    const problem = createFieldsProblem({ call, meta: meta.meta })
    if (problem !== null) return rejected(problem)
    const id = randomUUID()
    transaction({ db: this.db, run: () => {
      const space = this.spaceOf(call.spaceKey)
      if (space === null) throw new Refusal(fail({ kind: 'rejected', message: '없는 스페이스입니다.' }))
      const kinds = this.kinds(space.id)
      const parent = call.parentId === null ? null : this.item(call.parentId)
      if (call.parentId !== null && (parent === null || parent.spaceId !== space.id)) throw new Refusal(fail({ kind: 'rejected', message: '부모로 쓸 수 없는 작업입니다.' }))
      if (parent !== null && !(kinds.find((kind) => kind.key === parent.kindKey)?.childKinds ?? []).includes(call.kindKey)) {
        const label = (key: string): string => kinds.find((kind) => kind.key === key)?.label ?? key
        throw new Refusal(fail({ kind: 'rejected', message: `${label(parent.kindKey)} 아래에는 ${label(call.kindKey)} 를 만들 수 없습니다.` }))
      }
      const statusKey = call.statusKey ?? meta.meta.defaultStatusKey
      const category = this.statusOf({ spaceId: space.id, statusKey })?.category ?? 'todo'
      const last = this.db.prepare('SELECT MAX(rank) AS rank FROM items WHERE space_id = ?').get(space.id)
      const lastRank = last === undefined ? null : nullableText({ row: last, column: 'rank' })
      const at = this.now()
      this.db.prepare('UPDATE spaces SET next_number = next_number + 1 WHERE id = ?').run(space.id)
      this.db.prepare(`INSERT INTO items (id, space_id, number, kind_key, title, body, status_key, resolution, done_at, priority, due_at, parent_id, placement, rank, version, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 1, ?, ?)`)
        .run(id, space.id, space.nextNumber, call.kindKey, call.title, call.body ?? '', statusKey, category === 'done' ? 'completed' : null, category === 'done' ? at : null, call.priority ?? null, call.parentId, call.placement ?? 'board', rankBetween({ before: lastRank, after: null }), at, at)
      if (parent !== null) this.touch({ item: parent, writeId, changes: [{ itemId: parent.id, field: 'child', from: null, to: `${space.prefix}-${space.nextNumber} ${call.title}` }] })
    } })
    const created = this.item(id)
    if (created === null) return rejected('만든 작업을 다시 읽지 못했습니다.')
    return { ok: true, result: { op: 'createItem', item: this.view({ item: created, withRelations: true }) } }
  }

  private setParent({ call, writeId }: { call: Extract<WorkCall, { op: 'setParent' }>; writeId: string | null }): LocalOutcome {
    return this.write({ itemId: call.itemId, ifVersion: call.ifVersion, op: 'setParent', apply: (item) => {
      if (call.spaceKey !== item.spaceId) throw new Refusal(fail({ kind: 'rejected', message: '다른 스페이스로는 옮길 수 없습니다 — 같은 스페이스 안에서만 부모를 바꿉니다.' }))
      if (call.parentId === item.parentId) return
      const parent = call.parentId === null ? null : this.item(call.parentId)
      if (call.parentId !== null) {
        if (parent === null || parent.spaceId !== item.spaceId || parent.id === item.id) throw new Refusal(fail({ kind: 'rejected', message: '부모로 쓸 수 없는 작업입니다.' }))
        if (this.isDescendant({ ancestorId: item.id, itemId: parent.id })) throw new Refusal(fail({ kind: 'rejected', message: '자기 아래 작업을 부모로 둘 수 없습니다 (순환).' }))
        const kinds = this.kinds(item.spaceId)
        if (!(kinds.find((kind) => kind.key === parent.kindKey)?.childKinds ?? []).includes(item.kindKey)) throw new Refusal(fail({ kind: 'rejected', message: '이 종류 아래에는 옮길 수 없습니다.' }))
      }
      const previous = item.parentId === null ? null : this.item(item.parentId)
      this.db.prepare('UPDATE items SET parent_id = ? WHERE id = ?').run(call.parentId, item.id)
      this.touch({ item, writeId, changes: [{ itemId: item.id, field: 'parent', from: previous === null ? null : this.keyOf(previous), to: parent === null ? null : this.keyOf(parent) }] })
    } })
  }

  /** `itemId` 가 `ancestorId` 의 자손인가 — 부모 사슬을 거슬러 올라간다(사슬이 깨져 돌아도 멈춘다). */
  private isDescendant({ ancestorId, itemId }: { ancestorId: string; itemId: string }): boolean {
    const seen = new Set<string>()
    let current: string | null = itemId
    while (current !== null && !seen.has(current)) {
      if (current === ancestorId) return true
      seen.add(current)
      const row: Row | undefined = this.db.prepare('SELECT parent_id FROM items WHERE id = ?').get(current)
      current = row === undefined ? null : nullableText({ row, column: 'parent_id' })
    }
    return false
  }

  /** 순서 — `afterId` 바로 뒤(null 이면 맨 앞)에 놓는다. 그 일감의 rank 하나만 새로 쓴다. */
  private reorder({ itemId, afterId }: { itemId: string; afterId: string | null }): LocalOutcome {
    transaction({ db: this.db, run: () => {
      const item = this.item(itemId)
      if (item === null) throw new Refusal(fail({ kind: 'rejected', message: '없는 작업입니다.' }))
      const others = this.items({ where: 'items.space_id = ? AND items.id <> ?', params: [item.spaceId, item.id] })
      const at = afterId === null ? -1 : others.findIndex((row) => row.id === afterId)
      if (afterId !== null && at < 0) throw new Refusal(fail({ kind: 'rejected', message: '기준 작업이 같은 스페이스에 없습니다.' }))
      const before = at < 0 ? null : others[at]?.rank ?? null
      const after = others[at + 1]?.rank ?? null
      const rank = rankBetween({ before, after })
      if (!isRank(rank)) throw new Error('local store: bad rank')
      this.db.prepare('UPDATE items SET rank = ? WHERE id = ?').run(rank, item.id)
      this.touch({ item, writeId: null, changes: [] })
    } })
    const after = this.item(itemId)
    if (after === null) return rejected('없는 작업입니다.')
    return { ok: true, result: { op: 'reorder', item: this.view({ item: after, withRelations: true }) } }
  }

  private addRelation({ itemId, kind, otherKey, writeId }: { itemId: string; kind: WorkRelationKind; otherKey: string; writeId: string | null }): LocalOutcome {
    const relationId = randomUUID()
    transaction({ db: this.db, run: () => {
      const item = this.item(itemId)
      const other = this.itemByKey(otherKey)
      if (item === null || other === null) throw new Refusal(fail({ kind: 'rejected', message: '없는 작업입니다.' }))
      if (other.id === item.id) throw new Refusal(fail({ kind: 'rejected', message: '자기 자신과는 연결할 수 없습니다.' }))
      // 같은 연결 = 같은 방향·같은 종류, 또는 반대 방향의 짝 종류(A blocks B ≡ B is_blocked_by A).
      const existing = this.db.prepare('SELECT id FROM relations WHERE (from_id = ? AND to_id = ? AND kind = ?) OR (from_id = ? AND to_id = ? AND kind = ?)').get(item.id, other.id, kind, other.id, item.id, PAIR[kind])
      if (existing !== undefined) throw new Refusal(fail({ kind: 'rejected', message: '이미 연결됐습니다.' }))
      this.db.prepare('INSERT INTO relations (id, from_id, to_id, kind, created_at) VALUES (?, ?, ?, ?, ?)').run(relationId, item.id, other.id, kind, this.now())
      this.record({ change: { itemId: item.id, field: 'relation', from: null, to: `${kind} ${this.keyOf(other)}` }, writeId })
      this.record({ change: { itemId: other.id, field: 'relation', from: null, to: `${PAIR[kind]} ${this.keyOf(item)}` }, writeId })
    } })
    const item = this.item(itemId)
    const relation = item === null ? undefined : this.relationsOf(item).find((entry) => entry.id === relationId)
    if (relation === undefined) return rejected('만든 연결을 다시 읽지 못했습니다.')
    return { ok: true, result: { op: 'addRelation', relation } }
  }

  private removeRelation({ itemId, relationId, writeId }: { itemId: string; relationId: string; writeId: string | null }): LocalOutcome {
    transaction({ db: this.db, run: () => {
      const item = this.item(itemId)
      const relation = item === null ? undefined : this.relationsOf(item).find((entry) => entry.id === relationId)
      if (item === null || relation === undefined) throw new Refusal(fail({ kind: 'rejected', message: '없는 연결입니다.' }))
      this.db.prepare('DELETE FROM relations WHERE id = ?').run(relationId)
      this.record({ change: { itemId: item.id, field: 'relation', from: `${relation.kind} ${relation.other.key}`, to: null }, writeId })
      this.record({ change: { itemId: relation.other.id, field: 'relation', from: `${PAIR[relation.kind]} ${this.keyOf(item)}`, to: null }, writeId })
    } })
    return { ok: true, result: { op: 'removeRelation', relationId } }
  }

  private storeWorkLink({ call }: { call: Extract<WorkCall, { op: 'saveWorkLink' | 'removeWorkLink' }> }): LocalOutcome {
    const item = this.item(call.itemId)
    if (item === null) return rejected('없는 작업입니다.')
    const identity = workLinkIdentity({ link: call.link, machine: call.machine })
    transaction({ db: this.db, run: () => {
      if (call.op === 'removeWorkLink') {
        this.db.prepare('DELETE FROM work_links WHERE item_id = ? AND identity = ?').run(item.id, identity)
        return
      }
      // 같은 링크 재저장 = 한 행(링크·repo 를 덮고 처음 저장 시각은 둔다).
      this.db.prepare(`INSERT INTO work_links (id, item_id, identity, link, machine, repo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (item_id, identity) DO UPDATE SET link = excluded.link, repo = excluded.repo`)
        .run(randomUUID(), item.id, identity, JSON.stringify(call.link), call.machine.trim(), call.repo, this.now())
    } })
    return { ok: true, result: { op: call.op, workLinks: this.workLinksOf(item.id) } }
  }

  /** 이 프로세스 안에서 늘 앞으로 가는 시각(ISO). */
  private now(): string {
    this.lastAt = Math.max(Date.now(), this.lastAt + 1)
    return new Date(this.lastAt).toISOString()
  }
}

function readCursor(cursor: string): { rank: string; id: string } | null {
  const bar = cursor.indexOf('|')
  if (bar <= 0) return null
  const rank = cursor.slice(0, bar)
  const id = cursor.slice(bar + 1)
  return isRank(rank) && id.length > 0 ? { rank, id } : null
}

/** 다른 기기 링크를 심는 시험·관문용 — 저장소 안에서 쓰는 모양과 같은 판별 키. */
export function workLinkRow({ link, machine }: { link: WorkLink; machine: string | null }): { identity: string; link: string } {
  return { identity: workLinkIdentity({ link, machine }), link: JSON.stringify(link) }
}
