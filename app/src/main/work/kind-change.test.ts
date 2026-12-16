// 종류 바꾸기 — main 층(기준 C5 corral 활동 기록 · C9 이력 칸 이름 공간). 길은 앱과 같다: WorkService → 로컬 클라이언트 → 런타임 → SQLite.
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startRuntime } from '../../runtime/server.js'
import { LOCAL_DB_FILE, openLocalDb } from '../../runtime/local-work/db.js'
import { LocalWorkStore } from '../../runtime/local-work/store.js'
import type { WorkCall, WorkItem, WorkResponse } from '../../shared/work.js'
import { changesOf } from './service.js'
import { localSourceEntry } from './local-source.js'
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

describe('활동 기록 갈래 changesOf (C5)', () => {
  const call: WorkCall = { op: 'changeKind', itemId: 'i1', kindKey: 'bug', ifVersion: null }
  it('바뀐 종류 한 줄 — 쓰기 결과의 종류(키·이름)', () => {
    expect(changesOf({ call, result: { op: 'changeKind', item: item({ key: 'bug', label: '버그' }) }, statusLabel: () => null, seen: () => item({ key: 'task', label: '작업' }) }))
      .toEqual([{ itemId: 'i1', change: { field: 'kind', kindKey: 'bug', kindLabel: '버그' } }])
  })
  it('쓰기 전에 본 종류가 이미 그 종류면(같은 종류 — 저장 0) 남기지 않는다', () => {
    expect(changesOf({ call, result: { op: 'changeKind', item: item({ key: 'bug', label: '버그' }) }, statusLabel: () => null, seen: () => item({ key: 'bug', label: '버그' }) })).toEqual([])
  })
})

describe('로컬 연결 — 성공한 종류 바꾸기마다 활동 1줄 · 출처 이력 kind 1줄 · 같은 writeId (C5)', () => {
  it('바꾸기 1줄 · 같은 종류 0줄 · 거절 0줄', async () => {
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
    const harness = workHarness({ entries: [localSourceEntry({ invoke: () => runtime.invoke })] })
    const connectionId = harness.store.data.connections.find((row) => row.sourceId === 'local')?.id
    if (connectionId === undefined) throw new Error('no local connection')
    let n = 0
    const send = (call: WorkCall): Promise<WorkResponse> => harness.service.request({ requestId: `k-${++n}`, connectionId, call })
    const kindRecords = () => harness.activity.records.filter((record) => record.change.field === 'kind')

    await send({ op: 'getItem', itemId: taskId })
    expect(await send({ op: 'changeKind', itemId: taskId, kindKey: 'checkpoint', ifVersion: null })).toMatchObject({ ok: true, result: { item: { kind: { key: 'checkpoint' } } } })
    expect(kindRecords()).toMatchObject([{ itemId: taskId, change: { field: 'kind', kindKey: 'checkpoint', kindLabel: '체크포인트' } }])
    const writeId = kindRecords()[0]?.writeId
    const history = await send({ op: 'listHistory', itemId: taskId })
    if (!history.ok || history.result.op !== 'listHistory') throw new Error('history')
    // 출처 이력의 kind 줄이 같은 쓰기 id — 화면은 둘을 한 번만 보인다(짝짓기).
    expect(history.result.entries.filter((entry) => entry.field === 'kind')).toMatchObject([{ from: '작업', to: '체크포인트', writeId }])

    // 같은 종류 — 활동 0줄 더.
    await send({ op: 'getItem', itemId: taskId })
    expect((await send({ op: 'changeKind', itemId: taskId, kindKey: 'checkpoint', ifVersion: null })).ok).toBe(true)
    expect(kindRecords()).toHaveLength(1)
    // 거절(자식 버그를 작업이 받지 않음) — 0줄.
    expect(await send({ op: 'changeKind', itemId: checkpointId, kindKey: 'task', ifVersion: null })).toMatchObject({ ok: false, error: { kind: 'rejected' } })
    expect(kindRecords()).toHaveLength(1)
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
