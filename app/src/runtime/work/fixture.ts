// 시험 도구 (LIFE-901) — 런타임을 띄우기 전에 같은 저장소 함수로 일감 나무를 심는다. 시험만 쓴다(제품 번들에 들지 않는다).
//
// 나무(번호 = 만든 차례 = 키 번호):
//   1 epic 「Root epic」 ─ 2 checkpoint 「Checkpoint Alpha」 ─ 3 bug 「Bug beta」(본문에 needle-word · 백로그) ─ 4 task 「Deep task」(완료)
//                                                         └ 5 task 「Mid task」(진행 중)
//   6 epic 「Other epic」 ─ 7 bug 「Bug gamma」
//   8..160 task 「Bulk N」 — 8..60 할 일 · 61..100 진행 중 · 101..160 완료, 짝수 번호는 백로그

import path from 'node:path'
import { LOCAL_DB_FILE, openLocalDb } from '../local-work/db.js'
import { LocalWorkStore } from '../local-work/store.js'

export const TREE_SIZE = 160

export function seedTree({ data, prefix = 'DEMO' }: { data: string; prefix?: string }): string {
  const opened = openLocalDb({ file: path.join(data, LOCAL_DB_FILE) })
  try {
    const store = new LocalWorkStore({ db: opened.db, deviceId: opened.deviceId })
    const made = store.insertSpace({ prefix, name: `${prefix} space` })
    if (!made.ok) throw new Error(made.error.message)
    const spaceKey = made.space.key
    const ids: string[] = []
    const create = ({ kind, title, parent, body, status, backlog }: { kind: string; title: string; parent?: number; body?: string; status?: string; backlog?: boolean }) => {
      const answer = store.answer({ call: { op: 'createItem', spaceKey, parentId: parent === undefined ? null : ids[parent - 1] ?? null, kindKey: kind, title, body, statusKey: status, placement: backlog ? 'backlog' : undefined }, writeId: null })
      if (!answer.ok || answer.result.op !== 'createItem') throw new Error(answer.ok ? 'unexpected result' : answer.error.message)
      ids.push(answer.result.item.id)
      return answer.result.item.id
    }
    const done = (id: string) => {
      const answer = store.answer({ call: { op: 'changeStatus', itemId: id, statusKey: 'done', ifVersion: null, resolution: null }, writeId: null })
      if (!answer.ok) throw new Error(answer.error.message)
    }
    create({ kind: 'epic', title: 'Root epic' })
    create({ kind: 'checkpoint', title: 'Checkpoint Alpha', parent: 1 })
    create({ kind: 'bug', title: 'Bug beta', parent: 2, body: 'This body contains the needle-word only.', backlog: true })
    done(create({ kind: 'task', title: 'Deep task', parent: 3 }))
    create({ kind: 'task', title: 'Mid task', parent: 2, status: 'in_progress' })
    create({ kind: 'epic', title: 'Other epic' })
    create({ kind: 'bug', title: 'Bug gamma', parent: 6 })
    for (let n = 8; n <= TREE_SIZE; n++) {
      const id = create({ kind: 'task', title: `Bulk ${n}`, status: n >= 61 && n <= 100 ? 'in_progress' : undefined, backlog: n % 2 === 0 })
      if (n >= 101) done(id)
    }
    return spaceKey
  } finally {
    opened.db.close()
  }
}

/** 키 목록 `DEMO-from` … `DEMO-to` — 기대값을 리터럴 범위로 적는다. */
export function keyRange({ from, to, prefix = 'DEMO', step = 1 }: { from: number; to: number; prefix?: string; step?: number }): string[] {
  const keys: string[] = []
  for (let n = from; n <= to; n += step) keys.push(`${prefix}-${n}`)
  return keys
}
