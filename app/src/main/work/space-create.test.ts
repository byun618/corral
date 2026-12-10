// LIFE-860 C1·C2·C4ⓓ·C9 — 스페이스 만들기 연산. 길은 앱과 같다: WorkService.request(렌더러 손검증·능력 문) → 로컬 클라이언트 → 런타임 로컬 모듈 → SQLite.
// 시험 데이터는 지어낸 이름(Home Renovation · Demo).
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { resolveWorkLink } from '../../shared/work-link.js'
import { LOCAL_CAPABILITIES } from '../../shared/local-work.js'
import { readWorkCall, type WorkCall, type WorkResponse, type WorkSpace } from '../../shared/work.js'
import type { Invocation, RpcResponse } from '../../runtime/contracts.js'
import { localDbPath } from '../../runtime/local-work/db.js'
import { localWorkModule, type LocalWorkModule } from '../../runtime/local-work/index.js'
import { startRuntime } from '../../runtime/server.js'
import { jiraSourceEntry } from './jira-source.js'
import { laSourceEntry } from './la-source.js'
import { localSourceEntry } from './local-source.js'
import type { WorkOutcome, WorkSourceClient, WorkSourceEntry } from './source.js'
import { FAKE_LA_TOKEN, workHarness } from './test-kit.js'

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l860-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** 런타임 디스패처 대신 모듈을 바로 부른다(local-connection.test 와 같은 꼴). */
function moduleInvoke(module: LocalWorkModule) {
  return async (invocation: Invocation): Promise<RpcResponse> => {
    try {
      const result = await module.execute(invocation, { runtimeId: 'rt', instanceId: 'in', userData: '', signal: new AbortController().signal, remote: false, deadlineAt: Date.now() + 10_000 })
      return { id: 'r', ok: true, result, _meta: { runtimeId: 'rt' } }
    } catch (error) {
      return { id: 'r', ok: false, error: { code: 'operation_failed', message: String(error) }, _meta: { runtimeId: 'rt' } }
    }
  }
}

function localSetup() {
  const dir = tempDir()
  const module = localWorkModule(dir)
  cleanups.push(() => module.close())
  const harness = workHarness({ entries: [localSourceEntry({ invoke: () => moduleInvoke(module) })] })
  const localId = harness.store.data.connections.find((row) => row.sourceId === 'local')?.id ?? ''
  let seq = 0
  /** 렌더러 IPC 입력은 unknown 이다 — 계약 타입 밖 모양도 그대로 실어 보낸다. */
  const raw = (call: unknown): Promise<WorkResponse> => harness.service.request({ requestId: `r-${++seq}`, connectionId: localId, call })
  const send = (call: WorkCall): Promise<WorkResponse> => raw(call)
  /** DB 를 읽기만 하는 따로 연 연결 — 판정은 연산 답이 아니라 저장된 행으로. */
  const query = (sql: string): Record<string, unknown>[] => {
    const db = new DatabaseSync(localDbPath(dir), { readOnly: true })
    try {
      return db.prepare(sql).all()
    } finally {
      db.close()
    }
  }
  return { dir, module, harness, localId, send, raw, query }
}

async function made(response: Promise<WorkResponse>) {
  const answer = await response
  if (!answer.ok || answer.result.op !== 'createSpace') throw new Error(`만들기 실패: ${answer.ok ? answer.result.op : `${answer.error.kind} ${answer.error.message}`}`)
  return answer.result.space
}

describe('C1 계약 — 연산·능력 칸', () => {
  it('ⓑ 능력: 로컬 on (LA·Jira·모의 hidden 은 계약 묶음이 선언과 대조)', () => {
    expect(LOCAL_CAPABILITIES.spaceCreate).toEqual({ state: 'on' })
  })

  it('ⓒ 능력을 모르는 첫 요청이어도(클라이언트를 이 요청이 만든다) hidden 출처의 만들기는 unsupported 이고 출처 클라이언트 호출 0', async () => {
    let calls = 0
    const capabilities = { ...LOCAL_CAPABILITIES, spaceCreate: { state: 'hidden' as const } }
    const client: WorkSourceClient = { capabilities: () => capabilities, close: () => {}, call: async () => { calls += 1; return { ok: true, result: { op: 'listSpaces', spaces: [], capabilities } } } }
    const entry: WorkSourceEntry = { descriptor: { id: 'closed-local', name: 'x', mono: 'X', addLabel: '+', formTitle: 'x', accountFields: [], tokenLabel: 't', tokenHint: null, tokenPrefix: null, keyPattern: null, queryPattern: null, credential: 'none' }, create: () => client, defaultConnection: true }
    const harness = workHarness({ entries: [entry] })
    const connectionId = harness.store.data.connections[0]?.id ?? ''
    const response = await harness.service.request({ requestId: 'c1', connectionId, call: { op: 'createSpace', name: 'Demo', prefix: 'DEMO' } })
    expect(response).toMatchObject({ ok: false, error: { kind: 'unsupported', message: '이 출처에는 spaceCreate 능력이 없습니다.' } })
    expect(calls).toBe(0)
    // 두 번째(능력 앎 — 앞 문)도 같다.
    expect(await harness.service.request({ requestId: 'c2', connectionId, call: { op: 'createSpace', name: 'Demo', prefix: 'DEMO' } })).toMatchObject({ ok: false, error: { kind: 'unsupported' } })
    expect(calls).toBe(0)
  })

  it('ⓔ 렌더러 손검증 — 이름·접두사가 글이 아니거나 길이 상한을 넘으면 출처 전에 invalid_request(저장소를 열지 않는다)', async () => {
    const { raw, module } = localSetup()
    const bad: unknown[] = [
      { op: 'createSpace', name: 3, prefix: 'DEMO' },
      { op: 'createSpace', name: 'Demo', prefix: null },
      { op: 'createSpace', prefix: 'DEMO' },
      { op: 'createSpace', name: 'x'.repeat(1001), prefix: 'DEMO' },
      { op: 'createSpace', name: 'Demo', prefix: 'D'.repeat(65) },
    ]
    for (const call of bad) {
      expect(readWorkCall(call), JSON.stringify(call).slice(0, 60)).toBeNull()
      expect(await raw(call)).toMatchObject({ ok: false, error: { kind: 'invalid_request' } })
    }
    expect(module.opens()).toBe(0)
    // 상한 안이면 받는다(규칙 위반은 출처가 이유로 거절 — C2).
    expect(readWorkCall({ op: 'createSpace', name: 'x'.repeat(201), prefix: '' })).toEqual({ op: 'createSpace', name: 'x'.repeat(201), prefix: '' })
  })
})

describe('C2 저장 규칙 — 연산을 거쳐', () => {
  it('ⓐ 소문자 접두사는 대문자로 저장 ⓔ 이름 앞뒤 공백 제거 ⓗ 스페이스 행에 레포·경로 칸이 없다', async () => {
    const { send, query } = localSetup()
    const space = await made(send({ op: 'createSpace', name: '  Home Renovation  ', prefix: 'hr' }))
    expect(space).toMatchObject({ name: 'Home Renovation', keyPrefix: 'HR' })
    expect(query('SELECT prefix, name, next_number FROM spaces')).toEqual([{ prefix: 'HR', name: 'Home Renovation', next_number: 1 }])
    const columns = query('PRAGMA table_info(spaces)').map((row) => String(row.name))
    expect(columns.filter((name) => /repo|path|root|dir/i.test(name))).toEqual([])
  })

  it('ⓑ 모양 밖 ⓒ 예약 ⓓ 이미 있는 접두사(대소문자 무시) ⓔ 빈 이름·201자 → rejected · ⓕ 거절 뒤 스페이스 수·next_number 그대로', async () => {
    const { send, query } = localSetup()
    await made(send({ op: 'createSpace', name: 'Demo', prefix: 'DEMO' }))
    const snapshot = () => query('SELECT prefix, next_number FROM spaces ORDER BY prefix')
    const before = snapshot()
    const cases: { name: string; prefix: string; message: RegExp }[] = [
      { name: 'Digits', prefix: '1AB', message: /영문 대문자로 시작/ },
      { name: 'Too long', prefix: 'ABCDEFGHIJK', message: /1~10자/ },
      { name: 'Symbol', prefix: 'A-B', message: /영숫자/ },
      { name: 'Empty', prefix: '', message: /영문 대문자로 시작/ },
      { name: 'Reserved', prefix: 'LIFE', message: /예약/ },
      { name: 'Reserved', prefix: 'life', message: /예약/ },
      { name: 'Reserved', prefix: 'Life', message: /예약/ },
      { name: 'Twin', prefix: 'demo', message: /이미 쓰고/ },
      { name: 'Twin', prefix: 'Demo', message: /이미 쓰고/ },
      { name: '   ', prefix: 'BLANK', message: /이름을 1~200자/ },
      { name: 'x'.repeat(201), prefix: 'LONGN', message: /이름을 1~200자/ },
    ]
    for (const entry of cases) {
      const response = await send({ op: 'createSpace', name: entry.name, prefix: entry.prefix })
      expect(response, `${entry.prefix}/${entry.name.slice(0, 10)}`).toMatchObject({ ok: false, error: { kind: 'rejected', message: expect.stringMatching(entry.message) } })
    }
    expect(snapshot()).toEqual(before)
    expect(query('SELECT COUNT(*) AS n FROM statuses')).toEqual([{ n: 3 }])
    // 200자 이름은 받는다(경계).
    expect((await made(send({ op: 'createSpace', name: 'y'.repeat(200), prefix: 'EDGE' }))).name).toHaveLength(200)
  })

  it('ⓓ 대소문자 무시 유일은 저장된 행 쪽에도 — 소문자로 이미 있는 행(직접 넣음)에 대문자 요청은 rejected (r2 P · COLLATE NOCASE)', async () => {
    const { send, module, dir, query } = localSetup()
    module.store()
    const db = new DatabaseSync(localDbPath(dir), { timeout: 2000 })
    try {
      db.prepare('INSERT INTO spaces (id, prefix, name, color, description, next_number, created_at) VALUES (?, ?, ?, NULL, NULL, 1, ?)').run('legacy-space', 'demo', 'Legacy demo', '2026-11-30T00:00:00.000Z')
    } finally {
      db.close()
    }
    expect(await send({ op: 'createSpace', name: 'Demo', prefix: 'DEMO' })).toMatchObject({ ok: false, error: { kind: 'rejected', message: expect.stringMatching(/이미 쓰고/) } })
    expect(query('SELECT prefix FROM spaces')).toEqual([{ prefix: 'demo' }])
  })

  it('ⓖ 번호는 스페이스별 — A 에 둘 → A-1·A-2, 그 뒤 B 첫 일감 → B-1', async () => {
    const { send } = localSetup()
    const a = await made(send({ op: 'createSpace', name: 'Alpha', prefix: 'A' }))
    const b = await made(send({ op: 'createSpace', name: 'Beta', prefix: 'B' }))
    const key = async (spaceKey: string): Promise<string> => {
      const response = await send({ op: 'createItem', spaceKey, parentId: null, kindKey: 'task', title: '일' })
      if (!response.ok || response.result.op !== 'createItem') throw new Error('createItem')
      return response.result.item.key
    }
    expect([await key(a.key), await key(a.key), await key(b.key)]).toEqual(['A-1', 'A-2', 'B-1'])
  })

  it('ⓘ 두 만들기가 같은 접두사로 겹쳐 와도 하나만 성공 — 실서버 런타임에서 트랜잭션 안 조회·유일 인덱스가 둘째를 rejected 로', async () => {
    const root = tempDir()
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
    })
    const harness = workHarness({ entries: [localSourceEntry({ invoke: () => runtime.invoke })] })
    const connectionId = harness.store.data.connections[0]?.id ?? ''
    const [first, second] = await Promise.all([
      harness.service.request({ requestId: 'x1', connectionId, call: { op: 'createSpace', name: 'Demo', prefix: 'DEMO' } }),
      harness.service.request({ requestId: 'x2', connectionId, call: { op: 'createSpace', name: 'Demo again', prefix: 'demo' } }),
    ])
    expect([first.ok, second.ok].filter(Boolean)).toHaveLength(1)
    expect([first, second].find((response) => !response.ok)).toMatchObject({ ok: false, error: { kind: 'rejected', message: expect.stringMatching(/이미 쓰고/) } })
    const listed = await harness.service.request({ requestId: 'x3', connectionId, call: { op: 'listSpaces' } })
    expect(listed.ok && listed.result.op === 'listSpaces' ? listed.result.spaces.map((space) => space.keyPrefix) : null).toEqual(['DEMO'])
  })
})

describe('C4ⓓ 접두사를 바꾸는 경로가 없다 (정적)', () => {
  it('계약 연산에 스페이스 수정 연산이 없고, 저장소·런타임에 UPDATE spaces 문이 없다', () => {
    const shared = fs.readFileSync(path.join(import.meta.dirname, '../../shared/work.ts'), 'utf8')
    const ops = [...shared.matchAll(/\| \{ op: '([A-Za-z]+)'/g)].map((match) => match[1] ?? '')
    expect(ops).toContain('createSpace')
    // LIFE-862 이 스페이스 수정·보관·삭제를 더했다 — 수정은 이름·설명만이고 접두사 칸을 받지 않는다(D7, 아래 readWorkCall 단언).
    expect(ops.filter((op) => /space/i.test(op) && !['createSpace', 'listSpaces', 'updateSpace', 'archiveSpace', 'unarchiveSpace', 'deleteSpace'].includes(op))).toEqual([])
    expect(readWorkCall({ op: 'updateSpace', spaceKey: 'space-1', name: 'Renamed', prefix: 'NEW' })).toBeNull()
    expect(readWorkCall({ op: 'updateSpace', spaceKey: 'space-1', prefix: 'NEW' })).toBeNull()
    const runtimeDir = path.join(import.meta.dirname, '../../runtime/local-work')
    for (const file of fs.readdirSync(runtimeDir).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))) {
      const text = fs.readFileSync(path.join(runtimeDir, file), 'utf8')
      expect(/UPDATE\s+spaces\s+SET[^;'`]*prefix/i.test(text), file).toBe(false)
    }
  })
})

describe('C5 만들기 뒤 연결 요약 — 연결 테스트 없이 새 행', () => {
  it('목록을 알던 연결: 만든 스페이스가 요약 끝에 보이고 숨김 아님, 설정 상태를 다시 낸다 · 실패하면 요약 그대로', async () => {
    const { harness, localId, send } = localSetup()
    await send({ op: 'listSpaces' })
    expect(harness.service.settings().connections[0]?.spaces).toEqual([])
    const emitted = harness.emitted.length
    const space = await made(send({ op: 'createSpace', name: 'Home Renovation', prefix: 'HR' }))
    expect(harness.emitted.length).toBeGreaterThan(emitted)
    const summary = harness.service.settings().connections.find((connection) => connection.id === localId)
    expect(summary?.spaces).toEqual([expect.objectContaining({ key: space.key, name: 'Home Renovation', hidden: false, keyPrefix: 'HR' })])
    expect(await send({ op: 'createSpace', name: 'Again', prefix: 'hr' })).toMatchObject({ ok: false, error: { kind: 'rejected' } })
    expect(harness.service.settings().connections.find((connection) => connection.id === localId)?.spaces).toHaveLength(1)
  })

  it('목록을 아직 모르던 연결: 만들기 뒤 목록을 받아 와 새 스페이스가 보인다', async () => {
    const { harness, localId, send } = localSetup()
    expect(harness.service.settings().connections[0]?.spaces).toBeNull()
    await made(send({ op: 'createSpace', name: 'Demo', prefix: 'DEMO' }))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(harness.service.settings().connections.find((connection) => connection.id === localId)?.spaces?.map((space) => space.keyPrefix)).toEqual(['DEMO'])
  })
})

describe('C5 늦은 목록 읽기 — 만들기보다 먼저 시작한 목록이 새 스페이스를 덮지 않는다 (r1 E)', () => {
  it('목록 읽기(새 스페이스 없음)가 만들기 뒤에 도착해도 요약에 새 스페이스가 남는다', async () => {
    const deferred: ((outcome: WorkOutcome) => void)[] = []
    let lists = 0
    const space: WorkSpace = { key: 'new', name: 'New', color: null, description: null, openCount: 0, role: 'regular', capabilities: {}, keyPrefix: 'NEW' }
    const client: WorkSourceClient = {
      capabilities: () => LOCAL_CAPABILITIES,
      close: () => {},
      call: (call: WorkCall): Promise<WorkOutcome> => {
        if (call.op === 'listSpaces') {
          lists += 1
          if (lists === 1) return Promise.resolve({ ok: true, result: { op: 'listSpaces', spaces: [], capabilities: LOCAL_CAPABILITIES } })
          return new Promise((resolve) => { deferred.push(resolve) })
        }
        if (call.op === 'createSpace') return Promise.resolve({ ok: true, result: { op: 'createSpace', space } })
        return Promise.resolve({ ok: false, error: { kind: 'unsupported', message: 'x', status: null } })
      },
    }
    const entry: WorkSourceEntry = { descriptor: { id: 'race-local', name: 'x', mono: 'X', addLabel: '+', formTitle: 'x', accountFields: [], tokenLabel: 't', tokenHint: null, tokenPrefix: null, keyPattern: null, queryPattern: null, credential: 'none' }, create: () => client, defaultConnection: true }
    const harness = workHarness({ entries: [entry] })
    const connectionId = harness.store.data.connections[0]?.id ?? ''
    const keys = () => harness.service.settings().connections[0]?.spaces?.map((entry) => entry.key)
    await harness.service.request({ requestId: 'a', connectionId, call: { op: 'listSpaces' } })
    const stale = harness.service.request({ requestId: 'b', connectionId, call: { op: 'listSpaces' } })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(await harness.service.request({ requestId: 'c', connectionId, call: { op: 'createSpace', name: 'New', prefix: 'NEW' } })).toMatchObject({ ok: true })
    expect(keys()).toEqual(['new'])
    deferred[0]?.({ ok: true, result: { op: 'listSpaces', spaces: [], capabilities: LOCAL_CAPABILITIES } })
    await stale
    expect(keys(), '만들기보다 먼저 시작한 목록이 새 스페이스를 지웠다(spacesTicket)').toEqual(['new'])
  })
})

describe('C5 이미 목록에 있으면 그대로 — 새 스페이스를 담은 목록이 만들기 답보다 먼저 와도 한 줄 (r2 M)', () => {
  it('만들기 시작 뒤 시작한 목록 읽기(새 스페이스 있음)가 먼저 오고 만들기 답이 뒤에 와도 요약에 같은 스페이스가 두 번 들지 않는다', async () => {
    const space: WorkSpace = { key: 'new', name: 'New', color: null, description: null, openCount: 0, role: 'regular', capabilities: {}, keyPrefix: 'NEW' }
    let lists = 0
    const pending: { answer: ((outcome: WorkOutcome) => void) | null } = { answer: null }
    const client: WorkSourceClient = {
      capabilities: () => LOCAL_CAPABILITIES,
      close: () => {},
      call: (call: WorkCall): Promise<WorkOutcome> => {
        if (call.op === 'listSpaces') {
          lists += 1
          return Promise.resolve({ ok: true, result: { op: 'listSpaces', spaces: lists === 1 ? [] : [space], capabilities: LOCAL_CAPABILITIES } })
        }
        if (call.op === 'createSpace') return new Promise((resolve) => { pending.answer = resolve })
        return Promise.resolve({ ok: false, error: { kind: 'unsupported', message: 'x', status: null } })
      },
    }
    const entry: WorkSourceEntry = { descriptor: { id: 'dup-local', name: 'x', mono: 'X', addLabel: '+', formTitle: 'x', accountFields: [], tokenLabel: 't', tokenHint: null, tokenPrefix: null, keyPattern: null, queryPattern: null, credential: 'none' }, create: () => client, defaultConnection: true }
    const harness = workHarness({ entries: [entry] })
    const connectionId = harness.store.data.connections[0]?.id ?? ''
    const keys = () => harness.service.settings().connections[0]?.spaces?.map((entry) => entry.key)
    await harness.service.request({ requestId: 'a', connectionId, call: { op: 'listSpaces' } })
    const making = harness.service.request({ requestId: 'b', connectionId, call: { op: 'createSpace', name: 'New', prefix: 'NEW' } })
    await new Promise((resolve) => setTimeout(resolve, 5))
    await harness.service.request({ requestId: 'c', connectionId, call: { op: 'listSpaces' } })
    expect(keys()).toEqual(['new'])
    const resolve = pending.answer
    if (resolve === null) throw new Error('만들기 요청이 안 갔다')
    resolve({ ok: true, result: { op: 'createSpace', space } })
    expect(await making).toMatchObject({ ok: true })
    expect(keys(), '만들기 답이 이미 목록에 있는 스페이스를 또 붙였다').toEqual(['new'])
  })
})

describe('C9 키 모양 재방송 · 자동 연결 (H1 = A)', () => {
  it('ⓐ 만들기 직후 재기동 없이 keyPattern 이 새 접두사를 포함하고 설정·트리를 다시 낸다 ⓑ 로컬뿐: NEWP-1-x 는 만들기 전 null → 뒤 자동 연결', async () => {
    const { harness, localId, send } = localSetup()
    await send({ op: 'listSpaces' })
    const resolve = () => resolveWorkLink({ branch: 'NEWP-1-x', explicit: null, suppressed: false, defaultConnectionId: null, connections: harness.service.linkConnections() })
    expect(harness.service.settings().sources.find((source) => source.id === 'local')?.keyPattern).toBeNull()
    expect(resolve()).toBeNull()
    const before = { settings: harness.emitted.length, tree: harness.treeEmits.count }
    await made(send({ op: 'createSpace', name: 'New Project', prefix: 'NEWP' }))
    expect(harness.treeEmits.count).toBe(before.tree + 1)
    expect(harness.emitted.length).toBeGreaterThan(before.settings)
    expect(harness.emitted.at(-1)?.sources.find((source) => source.id === 'local')?.keyPattern).toMatch(/NEWP/)
    expect(resolve()).toMatchObject({ mode: 'auto', connectionId: localId, key: 'NEWP-1' })
  })

  it('ⓒ Jira + 로컬 + 레포 기본 없음 → null 그대로(859 C9ⓕ 와 같은 규칙), 레포 기본이 로컬 스페이스면 로컬로', async () => {
    const dir = tempDir()
    const module = localWorkModule(dir)
    cleanups.push(() => module.close())
    const harness = workHarness({ entries: [jiraSourceEntry(), localSourceEntry({ invoke: () => moduleInvoke(module) })] })
    harness.store.data.connections.push({ id: 'jira-conn', sourceId: 'jira', addedAt: 1, tokenTail: 'ab12', sealed: 'eA==', hiddenSpaceKeys: [], account: {} })
    const localId = harness.store.data.connections.find((row) => row.sourceId === 'local')?.id ?? ''
    expect(await harness.service.request({ requestId: 'm', connectionId: localId, call: { op: 'createSpace', name: 'Demo', prefix: 'DEMO' } })).toMatchObject({ ok: true })
    const resolve = ({ branch, defaultConnectionId }: { branch: string; defaultConnectionId: string | null }) => resolveWorkLink({ branch, explicit: null, suppressed: false, defaultConnectionId, connections: harness.service.linkConnections() })
    expect(resolve({ branch: 'DEMO-3-x', defaultConnectionId: null })).toBeNull()
    expect(resolve({ branch: 'DEMO-3-x', defaultConnectionId: localId })).toMatchObject({ connectionId: localId, key: 'DEMO-3' })
  })

  it('ⓓ LA + 로컬: 만들기 뒤에도 LIFE-… 브랜치는 LA 로(base 와 같음) — 로컬은 LIFE 접두사를 가질 수 없다', async () => {
    const module = localWorkModule(tempDir())
    cleanups.push(() => module.close())
    const harness = workHarness({ entries: [laSourceEntry({ url: 'http://127.0.0.1:9/mcp', clientVersion: 'test' }), localSourceEntry({ invoke: () => moduleInvoke(module) })] })
    harness.store.data.connections.push({ id: 'la-conn', sourceId: 'la', addedAt: 1, tokenTail: FAKE_LA_TOKEN.slice(-4), sealed: 'eA==', hiddenSpaceKeys: [], account: {} })
    const localId = harness.store.data.connections.find((row) => row.sourceId === 'local')?.id ?? ''
    expect(await harness.service.request({ requestId: 'm', connectionId: localId, call: { op: 'createSpace', name: 'Life', prefix: 'LIFE' } })).toMatchObject({ ok: false, error: { kind: 'rejected' } })
    expect(await harness.service.request({ requestId: 'n', connectionId: localId, call: { op: 'createSpace', name: 'Life', prefix: 'LIFE2' } })).toMatchObject({ ok: true })
    const resolve = (branch: string) => resolveWorkLink({ branch, explicit: null, suppressed: false, defaultConnectionId: null, connections: harness.service.linkConnections() })
    expect(resolve('LIFE-4242-demo-branch')).toMatchObject({ connectionId: 'la-conn', key: 'LIFE-4242' })
    expect(resolve('LIFE2-1-x')).toMatchObject({ connectionId: localId, key: 'LIFE2-1' })
  })
})
