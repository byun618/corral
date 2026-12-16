// 종류 바꾸기 — main 층(기준 C5 corral 활동 기록 · C9 이력 칸 이름 공간). 길은 앱과 같다: WorkService → 로컬 클라이언트 → 런타임 → SQLite.
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startRuntime } from '../../runtime/server.js'
import { LOCAL_DB_FILE, openLocalDb } from '../../runtime/local-work/db.js'
import { LocalWorkStore } from '../../runtime/local-work/store.js'
import type { WorkActivityRecord, WorkCall, WorkHistoryEntry, WorkItem, WorkResponse } from '../../shared/work.js'
import { changesOf } from './service.js'
import { localSourceEntry, type LocalInvoke } from './local-source.js'
import { FAKE_JIRA_TOKEN, JIRA_ACCOUNT, jiraFixtureHarness, workHarness } from './test-kit.js'

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

const item = (kind: { key: string; label: string }): WorkItem => ({
  id: 'i1', key: 'DEMO-1', spaceKey: 's', title: 't', body: '', kind: { ...kind, childKinds: [] }, statusKey: 'todo', category: 'todo', resolution: null, doneAt: null, priority: null, dueAt: null,
  parentId: null, placement: 'board', rank: 'a', openBlockerCount: 0, openBlockers: [], updatedAt: 'x', version: '2', relations: [], workLinks: [], bodyLock: null,
})

describe('활동 기록 갈래 changesOf (C5 · 리뷰 r1 A)', () => {
  const call: WorkCall = { op: 'changeKind', itemId: 'i1', kindKey: 'bug', ifVersion: null }
  it('출처가 바꿨으면(changed) 한 줄 — 쓰기 결과의 종류(키·이름), 화면이 본 값과 무관', () => {
    for (const seen of [null, item({ key: 'bug', label: '버그' })]) {
      expect(changesOf({ call, result: { op: 'changeKind', item: item({ key: 'bug', label: '버그' }), changed: true }, statusLabel: () => null, seen: () => seen }))
        .toEqual([{ itemId: 'i1', change: { field: 'kind', kindKey: 'bug', kindLabel: '버그' } }])
    }
  })
  it('출처가 바꾸지 않았으면(같은 종류 — 저장 0) 남기지 않는다 — 본 값이 없거나 낡아도', () => {
    for (const seen of [null, item({ key: 'task', label: '작업' })]) {
      expect(changesOf({ call, result: { op: 'changeKind', item: item({ key: 'bug', label: '버그' }), changed: false }, statusLabel: () => null, seen: () => seen })).toEqual([])
    }
  })
})

/** 로컬 런타임 + 그 위 WorkService 하나(더 만들 수 있다 — 다른 창·다른 클라이언트 흉내). DEMO-1 task · DEMO-2 checkpoint ─ DEMO-3 bug. */
async function localWorld({ dropChanged = false }: { dropChanged?: boolean } = {}): Promise<{ taskId: string; checkpointId: string; service: () => { send: (call: WorkCall) => Promise<WorkResponse>; kindRecords: () => WorkActivityRecord[] } }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kcs-'))
  const file = path.join(root, LOCAL_DB_FILE)
  const opened = openLocalDb({ file })
  let taskId = ''
  let checkpointId = ''
  try {
    const store = new LocalWorkStore({ db: opened.db, deviceId: opened.deviceId })
    const made = store.insertSpace({ prefix: 'DEMO', name: 'Demo' })
    if (!made.ok) throw new Error(made.error.message)
    const create = (kindKey: string, parentId: string | null): string => {
      const outcome = store.answer({ call: { op: 'createItem', spaceKey: made.space.key, parentId, kindKey, title: kindKey }, writeId: null })
      if (!outcome.ok || outcome.result.op !== 'createItem') throw new Error('seed')
      return outcome.result.item.id
    }
    taskId = create('task', null)
    checkpointId = create('checkpoint', null)
    create('bug', checkpointId)
  } finally {
    opened.db.close()
  }
  const env = { socket: process.env.CORRAL_RUNTIME_SOCKET, session: process.env.CORRAL_SESSION, backend: process.env.CORRAL_BACKEND_SOCKET, registry: process.env.CORRAL_REGISTRY }
  delete process.env.CORRAL_RUNTIME_SOCKET
  delete process.env.CORRAL_SESSION
  delete process.env.CORRAL_BACKEND_SOCKET
  process.env.CORRAL_REGISTRY = path.join(root, 'repos.json')
  const runtime = await startRuntime({ userData: root })
  cleanups.push(async () => {
    await runtime.close()
    for (const [key, value] of Object.entries({ CORRAL_RUNTIME_SOCKET: env.socket, CORRAL_SESSION: env.session, CORRAL_BACKEND_SOCKET: env.backend, CORRAL_REGISTRY: env.registry })) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    fs.rmSync(root, { recursive: true, force: true })
  })
  const service = () => {
    // `dropChanged` — 저장 여부 칸을 싣지 않는 출처(옛 런타임) 흉내: 종류 바꾸기 결과에서 `changed` 를 뺀다.
    const invoke: LocalInvoke = async (invocation, timeoutMs) => {
      const response = await runtime.invoke(invocation, timeoutMs)
      if (!dropChanged || !response.ok) return response
      const outcome = Reflect.get(Object(response.result), 'outcome')
      const result = outcome === undefined ? undefined : Reflect.get(Object(outcome), 'result')
      if (result !== undefined && Reflect.get(Object(result), 'op') === 'changeKind') Reflect.deleteProperty(Object(result), 'changed')
      return response
    }
    const harness = workHarness({ entries: [localSourceEntry({ invoke: () => invoke })] })
    const connectionId = harness.store.data.connections.find((row) => row.sourceId === 'local')?.id
    if (connectionId === undefined) throw new Error('no local connection')
    let n = 0
    return {
      send: (call: WorkCall): Promise<WorkResponse> => harness.service.request({ requestId: `k-${++n}`, connectionId, call }),
      kindRecords: () => harness.activity.records.filter((record) => record.change.field === 'kind'),
    }
  }
  return { taskId, checkpointId, service }
}

async function kindHistory({ send, itemId }: { send: (call: WorkCall) => Promise<WorkResponse>; itemId: string }): Promise<WorkHistoryEntry[]> {
  const history = await send({ op: 'listHistory', itemId })
  if (!history.ok || history.result.op !== 'listHistory') throw new Error('history')
  return history.result.entries.filter((entry) => entry.field === 'kind')
}

async function versionOf({ send, itemId }: { send: (call: WorkCall) => Promise<WorkResponse>; itemId: string }): Promise<string | null> {
  const got = await send({ op: 'getItem', itemId })
  if (!got.ok || got.result.op !== 'getItem') throw new Error('getItem')
  return got.result.item.version
}

describe('로컬 연결 — 성공한 종류 바꾸기마다 활동 1줄 · 출처 이력 kind 1줄 · 같은 writeId (C5)', () => {
  it('바꾸기 1줄 · 같은 종류 0줄 · 거절 0줄', async () => {
    const world = await localWorld()
    const { send, kindRecords } = world.service()
    const { taskId, checkpointId } = world
    await send({ op: 'getItem', itemId: taskId })
    expect(await send({ op: 'changeKind', itemId: taskId, kindKey: 'checkpoint', ifVersion: null })).toMatchObject({ ok: true, result: { item: { kind: { key: 'checkpoint' } }, changed: true } })
    expect(kindRecords()).toMatchObject([{ itemId: taskId, change: { field: 'kind', kindKey: 'checkpoint', kindLabel: '체크포인트' } }])
    const writeId = kindRecords()[0]?.writeId
    // 출처 이력의 kind 줄이 같은 쓰기 id — 화면은 둘을 한 번만 보인다(짝짓기).
    expect(await kindHistory({ send, itemId: taskId })).toMatchObject([{ from: '작업', to: '체크포인트', writeId }])

    // 같은 종류 — 활동 0줄 더.
    await send({ op: 'getItem', itemId: taskId })
    expect(await send({ op: 'changeKind', itemId: taskId, kindKey: 'checkpoint', ifVersion: null })).toMatchObject({ ok: true, result: { changed: false } })
    expect(kindRecords()).toHaveLength(1)
    // 거절(자식 버그를 작업이 받지 않음) — 0줄.
    expect(await send({ op: 'changeKind', itemId: checkpointId, kindKey: 'task', ifVersion: null })).toMatchObject({ ok: false, error: { kind: 'rejected' } })
    expect(kindRecords()).toHaveLength(1)
  }, 60_000)
})

describe('본 값이 없거나 낡아도 활동은 출처의 저장 여부대로 (리뷰 r1 A)', () => {
  it('ⓐ 본 값 없음 + 같은 종류 → 활동 0 · 이력 0 · 판 그대로', async () => {
    const world = await localWorld()
    const { send, kindRecords } = world.service()
    const version = await world.service().send({ op: 'getItem', itemId: world.taskId }).then((got) => (got.ok && got.result.op === 'getItem' ? got.result.item.version : ''))
    expect(await send({ op: 'changeKind', itemId: world.taskId, kindKey: 'task', ifVersion: null })).toMatchObject({ ok: true, result: { changed: false, item: { version } } })
    expect(kindRecords()).toEqual([])
    expect(await kindHistory({ send, itemId: world.taskId })).toEqual([])
    expect(await versionOf({ send, itemId: world.taskId })).toBe(version)
  }, 60_000)

  it('ⓑ 본 값 없음 + 실제 변경 → 활동 1 · writeId 가 출처 이력과 짝', async () => {
    const world = await localWorld()
    const { send, kindRecords } = world.service()
    expect(await send({ op: 'changeKind', itemId: world.taskId, kindKey: 'bug', ifVersion: null })).toMatchObject({ ok: true, result: { changed: true } })
    expect(kindRecords()).toMatchObject([{ itemId: world.taskId, change: { kindKey: 'bug', kindLabel: '버그' } }])
    expect(await kindHistory({ send, itemId: world.taskId })).toMatchObject([{ from: '작업', to: '버그', writeId: kindRecords()[0]?.writeId }])
  }, 60_000)

  it('ⓒ 본 값이 낡음(옛 종류) + 판 없이(덮기) + 출처는 이미 그 종류 → 활동 0', async () => {
    const world = await localWorld()
    const mine = world.service()
    await mine.send({ op: 'getItem', itemId: world.taskId })
    // 다른 클라이언트(다른 WorkService — 이 서비스의 본 값은 그대로 작업)가 먼저 버그로 바꾼다.
    const other = world.service()
    expect(await other.send({ op: 'changeKind', itemId: world.taskId, kindKey: 'bug', ifVersion: null })).toMatchObject({ ok: true, result: { changed: true } })
    const version = await versionOf({ send: other.send, itemId: world.taskId })
    expect(await mine.send({ op: 'changeKind', itemId: world.taskId, kindKey: 'bug', ifVersion: null })).toMatchObject({ ok: true, result: { changed: false, item: { version } } })
    expect(mine.kindRecords()).toEqual([])
    expect(await kindHistory({ send: mine.send, itemId: world.taskId })).toHaveLength(1)
  }, 60_000)
})

describe('결과 손검증 — 저장 여부 칸이 없는 종류 바꾸기 결과 (리뷰 r1 A)', () => {
  it('changed 가 없으면 invalid_response + 적용됐을 수 있음, 활동 0', async () => {
    const world = await localWorld({ dropChanged: true })
    const { send, kindRecords } = world.service()
    expect(await send({ op: 'changeKind', itemId: world.taskId, kindKey: 'bug', ifVersion: null })).toMatchObject({ ok: false, error: { kind: 'invalid_response', maybeApplied: true } })
    expect(kindRecords()).toEqual([])
    // 다른 쓰기는 그대로 통과한다.
    expect(await send({ op: 'setPlacement', itemId: world.taskId, placement: 'backlog', ifVersion: null })).toMatchObject({ ok: true })
  }, 60_000)
})

describe('이력 칸 이름 공간 — Jira 는 kind 를 내지 않는다 (C9)', () => {
  it('Jira changelog 의 이슈 유형(issuetype) 변경은 이력에 싣지 않는다 — 로컬 kind 칸과 섞이지 않는다', async () => {
    const harness = await jiraFixtureHarness()
    cleanups.push(() => harness.fixture.stop())
    const added = await harness.service.addConnection({ sourceId: 'jira', token: FAKE_JIRA_TOKEN, account: JIRA_ACCOUNT, replaceId: null })
    if (!added.ok) throw new Error('connect')
    harness.fixture.faults.push({ match: (request) => request.path === '/rest/api/3/issue/20002/changelog', status: 200, once: true, body: { values: [{ id: '1', created: '2026-10-10T00:00:00.000+0000', items: [{ field: 'issuetype', fieldId: 'issuetype', fromString: 'Task', toString: 'Bug' }, { field: 'summary', fieldId: 'summary', fromString: 'a', toString: 'b' }] }], isLast: true, startAt: 0, maxResults: 100, total: 1 } })
    const history = await harness.service.request({ requestId: 'h', connectionId: added.connection.id, call: { op: 'listHistory', itemId: '20002' } })
    if (!history.ok || history.result.op !== 'listHistory') throw new Error('history')
    expect(history.result.entries.map((entry) => entry.field)).toEqual(['title'])
  })
})
