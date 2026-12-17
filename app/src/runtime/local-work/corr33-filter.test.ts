// CORR-33 C3 — 화면 서버 필터(`listItems` 의 `filter`)가 CLI·MCP 의 거른 목록(`filterItems`)과 **같은 판정**이다(제목·본문·키, 대소문자 무시 · 자손 전부 · 커서는 거른 결과 위).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { WorkCall, WorkItem } from '../../shared/work.js'
import { openLocalDb } from './db.js'
import { LocalWorkStore } from './store.js'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

function seeded(): { store: LocalWorkStore; space: string; ids: { epic: WorkItem; mid: WorkItem; leaf: WorkItem; loose: WorkItem } } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'c33s-'))
  roots.push(root)
  const opened = openLocalDb({ file: path.join(root, 'work.db') })
  const store = new LocalWorkStore({ db: opened.db, deviceId: opened.deviceId, pageSize: 2 })
  const inserted = store.insertSpace({ prefix: 'ZOO', name: 'Zoo' })
  if (!inserted.ok) throw new Error(inserted.error.message)
  const space = inserted.space.key
  const write = (call: WorkCall): WorkItem => {
    const outcome = store.answer({ call, writeId: null })
    if (!outcome.ok || !('item' in outcome.result) || outcome.result.item === null) throw new Error(`seed ${call.op}`)
    return outcome.result.item
  }
  const epic = write({ op: 'createItem', spaceKey: space, parentId: null, kindKey: 'epic', title: 'Zebra 정리' })
  const mid = write({ op: 'createItem', spaceKey: space, parentId: epic.id, kindKey: 'checkpoint', title: '검토', body: '본문의 zebra' })
  const leaf = write({ op: 'createItem', spaceKey: space, parentId: mid.id, kindKey: 'task', title: '마감', body: 'ZEBRA' })
  const loose = write({ op: 'createItem', spaceKey: space, parentId: null, kindKey: 'task', title: '떨어진 일' })
  return { store, space, ids: { epic, mid, leaf, loose } }
}

function pages({ store, call }: { store: LocalWorkStore; call: (cursor: string | null) => WorkCall }): string[][] {
  const out: string[][] = []
  let cursor: string | null = null
  for (let page = 0; page < 10; page += 1) {
    const outcome = store.answer({ call: call(cursor), writeId: null })
    if (!outcome.ok || outcome.result.op !== 'listItems') throw new Error('listItems 실패')
    out.push(outcome.result.items.map((item) => item.key))
    cursor = outcome.result.nextCursor
    if (cursor === null) return out
  }
  throw new Error('커서가 끝나지 않는다')
}

function filterPages({ store, filter }: { store: LocalWorkStore; filter: Parameters<LocalWorkStore['filterItems']>[0] }): string[][] {
  const out: string[][] = []
  let cursor: string | null = null
  for (let page = 0; page < 10; page += 1) {
    const outcome = store.filterItems({ ...filter, cursor })
    if (!outcome.ok || outcome.result.op !== 'listItems') throw new Error('filterItems 실패')
    out.push(outcome.result.items.map((item) => item.key))
    cursor = outcome.result.nextCursor
    if (cursor === null) return out
  }
  throw new Error('커서가 끝나지 않는다')
}

describe('CORR-33 로컬 서버 필터 = filterItems 판정', () => {
  it('본문 검색 — 제목·본문·키, 대소문자 무시 · 쪽마다 같은 결과(CLI·MCP 거른 목록과 같다)', () => {
    const { store, space, ids } = seeded()
    for (const text of ['zebra', 'ZEBRA', '본문의', ids.leaf.key.toLowerCase()]) {
      const viaCall = pages({ store, call: (cursor) => ({ op: 'listItems', spaceKey: space, cursor, filter: { text } }) })
      expect(viaCall).toEqual(filterPages({ store, filter: { spaceKey: space, cursor: null, query: text } }))
    }
    expect(pages({ store, call: (cursor) => ({ op: 'listItems', spaceKey: space, cursor, filter: { text: 'zebra' } }) }).flat().sort()).toEqual([ids.epic.key, ids.mid.key, ids.leaf.key].sort())
    // 쪽 크기 2 — 거른 결과 3건이 두 쪽으로 이어진다.
    expect(pages({ store, call: (cursor) => ({ op: 'listItems', spaceKey: space, cursor, filter: { text: 'zebra' } }) }).length).toBe(2)
  })

  it('아래 전체 — 손자까지, 루트 제외 · 본문 검색과 함께면 AND', () => {
    const { store, space, ids } = seeded()
    const tree = pages({ store, call: (cursor) => ({ op: 'listItems', spaceKey: space, cursor, filter: { rootId: ids.epic.id } }) })
    expect(tree.flat().sort()).toEqual([ids.mid.key, ids.leaf.key].sort())
    expect(tree).toEqual(filterPages({ store, filter: { spaceKey: space, cursor: null, rootId: ids.epic.id } }))
    const both = pages({ store, call: (cursor) => ({ op: 'listItems', spaceKey: space, cursor, filter: { rootId: ids.epic.id, text: 'zebra' } }) })
    expect(both).toEqual(filterPages({ store, filter: { spaceKey: space, cursor: null, rootId: ids.epic.id, query: 'zebra' } }))
    expect(both.flat()).not.toContain(ids.epic.key)
  })

  it('필터 없는 목록은 그대로(받아 둔 쪽 크기·순서)', () => {
    const { store, space } = seeded()
    expect(pages({ store, call: (cursor) => ({ op: 'listItems', spaceKey: space, cursor }) }).flat()).toHaveLength(4)
  })
})
