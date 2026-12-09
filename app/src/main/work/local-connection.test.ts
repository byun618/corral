// LIFE-859 C5·C6·C9 — 토큰 없는 출처의 연결(금고 0), 기본 로컬 연결(처음 한 번 · 지우면 다시 안 생김 · 기존 행 그대로), 브랜치 자동 연결 회귀.
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isRecord } from '../../shared/json.js'
import { resolveWorkLink } from '../../shared/work-link.js'
import type { Invocation, RpcResponse } from '../../runtime/contracts.js'
import { localWorkModule, type LocalWorkModule } from '../../runtime/local-work/index.js'
import { jiraSourceEntry } from './jira-source.js'
import { laSourceEntry } from './la-source.js'
import { LOCAL_DESCRIPTOR, WARM_RETRY_MS, localSourceEntry } from './local-source.js'
import { mockSourceEntry } from './mock-source.js'
import { WorkService } from './service.js'
import { WorkSourceRegistry, type WorkSourceEntry } from './source.js'
import { readWorkStore, WorkConnectionStore } from './store.js'
import { FAKE_LA_TOKEN, FAKE_MACHINE, FakeCipher, MemoryStore, workHarness } from './test-kit.js'
import { CredentialVault } from './vault.js'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l859m-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** 런타임 디스패처 대신 모듈을 바로 부른다 — 같은 명령 본문·같은 손검증. */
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

function localEntry({ prefixes = [] }: { prefixes?: string[] } = {}): WorkSourceEntry {
  const module = localWorkModule(tempDir())
  cleanups.push(() => module.close())
  for (const prefix of prefixes) {
    const inserted = module.store().insertSpace({ prefix, name: `${prefix} space` })
    if (!inserted.ok) throw new Error(inserted.error.message)
  }
  return localSourceEntry({ invoke: () => moduleInvoke(module) })
}

const LA_ENTRY = laSourceEntry({ url: 'http://127.0.0.1:9/mcp', clientVersion: 'test' })

function service({ store, cipher, entries }: { store: { get: MemoryStore['get']; write: MemoryStore['write'] }; cipher: FakeCipher; entries: WorkSourceEntry[] }): WorkService {
  let n = 0
  return new WorkService({ store, vault: new CredentialVault(cipher), sources: new WorkSourceRegistry(entries), repos: () => [], onChange: () => {}, newId: () => `id-${++n}`, now: () => 1_800_000_000_000, machine: async () => FAKE_MACHINE })
}

describe('C5 토큰 없는 출처', () => {
  it('ⓐ descriptor 의 자격 방식 — LA·Jira·Mock 은 토큰, 로컬은 없음', () => {
    expect([LA_ENTRY, jiraSourceEntry(), mockSourceEntry()].map((entry) => [entry.descriptor.id, entry.descriptor.credential])).toEqual([['la', 'token'], ['jira', 'token'], ['mock-jira', 'token']])
    expect(LOCAL_DESCRIPTOR.credential).toBe('none')
  })

  it('ⓑ addConnection 이 토큰 없이 연결을 만들고 금고(seal·unseal)를 부르지 않는다 — store 가 그 행을 쓰고 다시 읽는다, 요청은 unseal 없이 돈다', async () => {
    const dir = tempDir()
    const file = path.join(dir, 'work-connections.json')
    const previous = process.env.CORRAL_WORK_CONNECTIONS
    delete process.env.CORRAL_WORK_CONNECTIONS
    cleanups.push(() => { if (previous !== undefined) process.env.CORRAL_WORK_CONNECTIONS = previous })
    const store = new WorkConnectionStore(dir)
    const cipher = new FakeCipher()
    // 기본 연결을 이미 만든 뒤 지운 상태에서 사용자가 「+ 로컬」 로 다시 더한다.
    store.write({ connections: [], repoDefaults: {}, seededSources: ['local'] })
    const work = service({ store, cipher, entries: [localEntry()] })
    expect(store.get().connections).toEqual([])
    const added = await work.addConnection({ sourceId: 'local', replaceId: null })
    expect(added).toMatchObject({ ok: true, connection: { sourceId: 'local', tokenTail: '', status: 'ok' } })
    expect(await work.addConnection({ sourceId: 'local', token: '', replaceId: null })).toMatchObject({ ok: false, error: { kind: 'invalid_request' } })
    expect({ encrypts: cipher.encrypts, decrypts: cipher.decrypts }).toEqual({ encrypts: 0, decrypts: 0 })
    const raw: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    expect(readWorkStore(raw).connections).toEqual([{ id: 'id-1', sourceId: 'local', addedAt: 1_800_000_000_000, tokenTail: '', sealed: '', hiddenSpaceKeys: [], account: {}, credential: 'none' }])
    // 새 프로세스 — 파일에서 읽은 행으로 요청이 돈다(금고 0).
    const reloaded = new WorkConnectionStore(dir)
    reloaded.load()
    const again = service({ store: reloaded, cipher, entries: [localEntry()] })
    expect(await again.request({ requestId: 'q', connectionId: 'id-1', call: { op: 'listSpaces' } })).toMatchObject({ ok: true, result: { op: 'listSpaces' } })
    expect(again.settings().connections.map((connection) => connection.id)).toEqual(['id-1'])
    expect({ encrypts: cipher.encrypts, decrypts: cipher.decrypts }).toEqual({ encrypts: 0, decrypts: 0 })
  })

  it('ⓑ 빈 봉인 행은 자격 없음 표지가 있을 때만 읽힌다 — 토큰 출처의 빈 봉인 행은 여전히 버린다', () => {
    const data = readWorkStore({ connections: [
      { id: 'a', sourceId: 'la', addedAt: 1, tokenTail: '', sealed: '', hiddenSpaceKeys: [] },
      { id: 'b', sourceId: 'local', addedAt: 1, tokenTail: '', sealed: '', hiddenSpaceKeys: [], credential: 'none' },
      { id: 'c', sourceId: 'local', addedAt: 1, tokenTail: 'abcd', sealed: 'x', hiddenSpaceKeys: [], credential: 'none' },
    ], repoDefaults: {} })
    expect(data.connections.map((row) => row.id)).toEqual(['b'])
  })

  it('ⓒ 토큰 출처는 여전히 빈 토큰·접두사 불일치를 보내기 전에 거절한다(금고 0)', async () => {
    const harness = workHarness({ entries: [LA_ENTRY] })
    expect(await harness.service.addConnection({ sourceId: 'la', token: '   ', replaceId: null })).toMatchObject({ ok: false, error: { kind: 'invalid_request', message: '토큰을 붙여넣으세요.' } })
    expect(await harness.service.addConnection({ sourceId: 'la', token: 'ghp_wrongprefix', replaceId: null })).toMatchObject({ ok: false, error: { kind: 'invalid_request' } })
    expect(await harness.service.addConnection({ sourceId: 'la', replaceId: null })).toMatchObject({ ok: false, error: { kind: 'invalid_request', message: '연결 입력이 잘못됐습니다.' } })
    expect(harness.cipher.encrypts).toBe(0)
    expect(harness.store.data.connections).toEqual([])
  })
})

describe('C6 기본 로컬 연결', () => {
  function fileStore(dir: string): WorkConnectionStore {
    const previous = process.env.CORRAL_WORK_CONNECTIONS
    delete process.env.CORRAL_WORK_CONNECTIONS
    cleanups.push(() => { if (previous !== undefined) process.env.CORRAL_WORK_CONNECTIONS = previous })
    const store = new WorkConnectionStore(dir)
    store.load()
    return store
  }

  it('ⓐ 연결 파일이 없는 userData 로 처음 띄우면 로컬 연결이 하나 생긴다(사용자 손 없이)', () => {
    const dir = tempDir()
    const cipher = new FakeCipher()
    service({ store: fileStore(dir), cipher, entries: [LA_ENTRY, localEntry()] })
    const data = readWorkStore(JSON.parse(fs.readFileSync(path.join(dir, 'work-connections.json'), 'utf8')))
    expect(data.connections.map((row) => [row.sourceId, row.credential])).toEqual([['local', 'none']])
    expect(data.seededSources).toEqual(['local'])
    // 다시 띄워도 하나.
    service({ store: fileStore(dir), cipher, entries: [LA_ENTRY, localEntry()] })
    expect(readWorkStore(JSON.parse(fs.readFileSync(path.join(dir, 'work-connections.json'), 'utf8'))).connections).toHaveLength(1)
    expect(cipher.encrypts + cipher.decrypts).toBe(0)
  })

  it('ⓑ 사용자가 그 연결을 지우면 재기동 뒤 다시 생기지 않는다', () => {
    const dir = tempDir()
    const cipher = new FakeCipher()
    const first = service({ store: fileStore(dir), cipher, entries: [localEntry()] })
    const id = first.settings().connections[0]?.id ?? ''
    expect(first.removeConnection({ connectionId: id })).toEqual({ ok: true })
    const second = service({ store: fileStore(dir), cipher, entries: [localEntry()] })
    expect(second.settings().connections).toEqual([])
    expect(readWorkStore(JSON.parse(fs.readFileSync(path.join(dir, 'work-connections.json'), 'utf8'))).seededSources).toEqual(['local'])
  })

  it('ⓒ 기존 LA·Jira 행이 있는 파일 — 로컬 행만 더하고 기존 행 내용(봉인 글·꼬리·계정 칸)은 바이트로 그대로', () => {
    const dir = tempDir()
    const la = { id: 'la-1', sourceId: 'la', addedAt: 1_790_000_000_000, tokenTail: 'ab12', sealed: 'c2VhbGVkLWxhLWZpeHR1cmU=', hiddenSpaceKeys: ['s-hidden'], account: {} }
    const jira = { id: 'jira-1', sourceId: 'jira', addedAt: 1_790_000_000_001, tokenTail: 'cd34', sealed: 'c2VhbGVkLWppcmEtZml4dHVyZQ==', hiddenSpaceKeys: [], account: { site: 'demo.atlassian.net', email: 'demo@example.invalid' } }
    fs.writeFileSync(path.join(dir, 'work-connections.json'), JSON.stringify({ version: 1, connections: [la, jira], repoDefaults: { 'repo-1': { connectionId: 'la-1', spaceKey: 's1' } } }, null, 2) + '\n')
    service({ store: fileStore(dir), cipher: new FakeCipher(), entries: [LA_ENTRY, jiraSourceEntry(), localEntry()] })
    const after: { connections: unknown[]; repoDefaults: unknown } = JSON.parse(fs.readFileSync(path.join(dir, 'work-connections.json'), 'utf8'))
    expect(after.connections.slice(0, 2).map((row) => JSON.stringify(row))).toEqual([JSON.stringify(la), JSON.stringify(jira)])
    expect(after.connections).toHaveLength(3)
    expect(after.connections[2]).toMatchObject({ sourceId: 'local', sealed: '', tokenTail: '', credential: 'none' })
    expect(after.repoDefaults).toEqual({ 'repo-1': { connectionId: 'la-1', spaceKey: 's1' } })
  })
})

describe('C6ⓔ 연결 파일 읽기가 깨끗하지 않으면 심지 않고 쓰지 않는다', () => {
  const cases: [string, string][] = [
    ['파싱 실패', '{ "version": 1, "connections": [ broken'],
    ['판 다름', JSON.stringify({ version: 2, connections: [], repoDefaults: {} })],
    ['버린 행', JSON.stringify({ version: 1, connections: [{ id: 'la-1', sourceId: 'la', addedAt: 1, tokenTail: 'ab12', sealed: '', hiddenSpaceKeys: [] }], repoDefaults: {} })],
    ['판 없음', JSON.stringify({ connections: [], repoDefaults: {} })],
    ['버린 레포 기본(r2 Z — M23)', JSON.stringify({ version: 1, connections: [], repoDefaults: { 'repo-1': { connectionId: 7, spaceKey: 's' } } })],
  ]
  for (const [name, text] of cases) {
    it(name, () => {
      const dir = tempDir()
      const file = path.join(dir, 'work-connections.json')
      fs.writeFileSync(file, text)
      const before = fs.readFileSync(file)
      const previous = process.env.CORRAL_WORK_CONNECTIONS
      delete process.env.CORRAL_WORK_CONNECTIONS
      cleanups.push(() => { if (previous !== undefined) process.env.CORRAL_WORK_CONNECTIONS = previous })
      const store = new WorkConnectionStore(dir)
      store.load()
      expect(store.clean()).toBe(false)
      const work = service({ store, cipher: new FakeCipher(), entries: [LA_ENTRY, localEntry()] })
      expect(work.settings().connections.some((connection) => connection.sourceId === 'local')).toBe(false)
      expect(fs.readFileSync(file).equals(before)).toBe(true)
      expect(fs.readdirSync(dir)).toEqual(['work-connections.json'])
    })
  }

  it('깨끗한 파일(기존 행 그대로 읽힘)은 심는다 — 대조', () => {
    const dir = tempDir()
    fs.writeFileSync(path.join(dir, 'work-connections.json'), JSON.stringify({ version: 1, connections: [], repoDefaults: {} }))
    const previous = process.env.CORRAL_WORK_CONNECTIONS
    delete process.env.CORRAL_WORK_CONNECTIONS
    cleanups.push(() => { if (previous !== undefined) process.env.CORRAL_WORK_CONNECTIONS = previous })
    const store = new WorkConnectionStore(dir)
    store.load()
    expect(store.clean()).toBe(true)
    expect(service({ store, cipher: new FakeCipher(), entries: [localEntry()] }).settings().connections.map((connection) => connection.sourceId)).toEqual(['local'])
  })
})

describe('C9 브랜치 자동 연결 회귀 0 — 기본 연결 없음, 로컬 키 모양 = 지금 있는 스페이스 접두사', () => {
  const JIRA_ENTRY = jiraSourceEntry()
  /** 하네스 + 토큰 출처 행(파일에 있는 모양 그대로 — 자동 연결 해석은 금고·네트워크를 쓰지 않는다) + 로컬 접두사 캐시를 채운 연결 목록. */
  async function linkSetup({ token, prefixes }: { token: ('la' | 'jira')[]; prefixes: string[] }) {
    const entries = [...token.map((id) => (id === 'la' ? LA_ENTRY : JIRA_ENTRY)), localEntry({ prefixes })]
    const harness = workHarness({ entries })
    for (const id of token) harness.store.data.connections.push({ id: `${id}-conn`, sourceId: id, addedAt: 1, tokenTail: FAKE_LA_TOKEN.slice(-4), sealed: 'eA==', hiddenSpaceKeys: [], account: {} })
    const localId = harness.store.data.connections.find((row) => row.sourceId === 'local')?.id ?? ''
    // 로컬 연산 한 번 — 답에 실린 접두사로 키 모양 캐시가 찬다.
    expect(await harness.service.request({ requestId: 'warm', connectionId: localId, call: { op: 'listSpaces' } })).toMatchObject({ ok: true })
    const connections = harness.service.linkConnections()
    const resolve = (branch: string) => resolveWorkLink({ branch, explicit: null, suppressed: false, defaultConnectionId: null, connections })
    return { harness, connections, localId, resolve }
  }

  it('ⓐ LIFE-… 브랜치는 LA 로(base 와 같음) ⓑ 로컬 키 모양 브랜치는 로컬로', async () => {
    const { connections, localId, resolve } = await linkSetup({ token: ['la'], prefixes: ['DEMO'] })
    expect(connections.map((row) => row.sourceId).sort()).toEqual(['la', 'local'])
    expect(resolve('LIFE-859-local-store')).toMatchObject({ mode: 'auto', connectionId: 'la-conn', key: 'LIFE-859' })
    expect(resolve('DEMO-3-x')).toMatchObject({ mode: 'auto', connectionId: localId, key: 'DEMO-3' })
    // base 동작 대조 — LA 하나만 있을 때도 같은 결과(work-link.ts 「유일 일치」).
    expect(resolveWorkLink({ branch: 'LIFE-859-local-store', explicit: null, suppressed: false, defaultConnectionId: null, connections: connections.filter((row) => row.sourceId === 'la') })).toMatchObject({ connectionId: 'la-conn' })
  })

  it('ⓓ① Jira + 로컬(DEMO): CORE-12-x 는 Jira CORE-12 (base 와 같음) ④ PROJ_X-1-y 는 Jira PROJ_X-1 — 로컬이 X-1 을 집지 않는다', async () => {
    const { resolve } = await linkSetup({ token: ['jira'], prefixes: ['DEMO', 'X'] })
    expect(resolve('CORE-12-x')).toMatchObject({ connectionId: 'jira-conn', key: 'CORE-12' })
    expect(resolve('PROJ_X-1-y')).toMatchObject({ connectionId: 'jira-conn', key: 'PROJ_X-1' })
  })

  it('ⓓ② LA + 로컬(DEMO): CORE-12-x 는 null (base 와 같음) ③ 로컬만: PR·CVE·V2 브랜치는 null', async () => {
    expect((await linkSetup({ token: ['la'], prefixes: ['DEMO'] })).resolve('CORE-12-x')).toBeNull()
    const { resolve } = await linkSetup({ token: [], prefixes: ['DEMO'] })
    for (const branch of ['fix/PR-123-typo', 'hotfix/CVE-2024-12345', 'feature/V2-3-x']) expect(resolve(branch), branch).toBeNull()
    expect(resolve('feature/DEMO-7-x')).toMatchObject({ key: 'DEMO-7' })
  })

  it('ⓓ⑤ 로컬 스페이스 0 개면 로컬은 어떤 브랜치에도 붙지 않는다 — 키 모양 null', async () => {
    const { connections, resolve } = await linkSetup({ token: [], prefixes: [] })
    expect(connections.find((row) => row.sourceId === 'local')?.keyPattern).toBeNull()
    for (const branch of ['DEMO-1-x', 'CORE-12-x', 'A-1']) expect(resolve(branch), branch).toBeNull()
  })

  it('ⓓ 스페이스 목록이 바뀌면 다음 해석에 반영된다 — 설정 상태도 다시 알린다', async () => {
    const dir = tempDir()
    const module = localWorkModule(dir)
    cleanups.push(() => module.close())
    const harness = workHarness({ entries: [localSourceEntry({ invoke: () => moduleInvoke(module) })] })
    const localId = harness.store.data.connections[0]?.id ?? ''
    await harness.service.request({ requestId: 'a', connectionId: localId, call: { op: 'listSpaces' } })
    expect(harness.service.linkConnections()[0]?.keyPattern).toBeNull()
    const emitted = harness.emitted.length
    module.store().insertSpace({ prefix: 'NEW', name: 'New' })
    await harness.service.request({ requestId: 'b', connectionId: localId, call: { op: 'listSpaces' } })
    expect(harness.emitted.length).toBeGreaterThan(emitted)
    expect(harness.service.settings().sources.find((source) => source.id === 'local')?.keyPattern).toMatch(/NEW/)
    expect(resolveWorkLink({ branch: 'NEW-2-x', explicit: null, suppressed: false, defaultConnectionId: null, connections: harness.service.linkConnections() })).toMatchObject({ key: 'NEW-2' })
  })

  it('ⓓ 기동 직후(캐시 모름) 키 모양을 물으면 한 번 읽어 채운다 — 그동안은 null', async () => {
    const harness = workHarness({ entries: [localEntry({ prefixes: ['DEMO'] })] })
    expect(harness.service.linkConnections()[0]?.keyPattern).toBeNull()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(harness.service.linkConnections()[0]?.keyPattern).toMatch(/DEMO/)
  })
})

/** 부른 횟수를 세는 invoke — `answer` 가 없으면 모듈에 넘긴다. */
function countingInvoke({ module, answer }: { module?: LocalWorkModule; answer?: RpcResponse }) {
  const counter = { calls: 0 }
  const forward = module === undefined ? null : moduleInvoke(module)
  const invoke = async (invocation: Invocation): Promise<RpcResponse> => {
    counter.calls += 1
    if (forward !== null) return forward(invocation)
    return answer ?? { id: 'r', ok: false, error: { code: 'local_store_unavailable', message: 'x' }, _meta: { runtimeId: 'rt' } }
  }
  return { counter, invoke }
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('r2 C9ⓔⓕⓖ — 접두사 재방송·현재 규칙 고정·데우기 조건', () => {
  it('ⓔ 요청 없이(데우기만) 접두사를 알게 되면 설정과 트리를 둘 다 다시 낸다 — 이미 스페이스가 있는 DB 로 기동한 장면', async () => {
    const harness = workHarness({ entries: [localEntry({ prefixes: ['DEMO'] })] })
    const before = { settings: harness.emitted.length, tree: harness.treeEmits.count }
    expect(harness.service.linkConnections()[0]?.keyPattern).toBeNull()
    await tick()
    // 이 사이에 서비스 요청은 없다 — 다시 낸 것은 리스너 경로뿐이다.
    expect(harness.treeEmits.count).toBe(before.tree + 1)
    expect(harness.emitted.length).toBe(before.settings + 1)
    expect(harness.emitted.at(-1)?.sources.find((source) => source.id === 'local')?.keyPattern).toMatch(/DEMO/)
    expect(resolveWorkLink({ branch: 'DEMO-3-x', explicit: null, suppressed: false, defaultConnectionId: null, connections: harness.service.linkConnections() })).toMatchObject({ key: 'DEMO-3' })
  })

  it('ⓔ 로컬 연산 답으로 접두사가 바뀌면 트리를 다시 낸다 — 같은 접두사면 다시 내지 않는다', async () => {
    const module = localWorkModule(tempDir())
    cleanups.push(() => module.close())
    const harness = workHarness({ entries: [localSourceEntry({ invoke: () => moduleInvoke(module) })] })
    const localId = harness.store.data.connections[0]?.id ?? ''
    await harness.service.request({ requestId: 'a', connectionId: localId, call: { op: 'listSpaces' } })
    const tree = harness.treeEmits.count
    module.store().insertSpace({ prefix: 'NEW', name: 'New' })
    await harness.service.request({ requestId: 'b', connectionId: localId, call: { op: 'listSpaces' } })
    expect(harness.treeEmits.count).toBe(tree + 1)
    await harness.service.request({ requestId: 'c', connectionId: localId, call: { op: 'listSpaces' } })
    expect(harness.treeEmits.count).toBe(tree + 1)
  })

  it('ⓕ 현재 규칙 고정 — Jira + 로컬 DEMO, 기본 연결 없음: DEMO-3-x 는 null(둘 다 맞으면 추측하지 않음 · 바꾸는 것은 LIFE-860)', async () => {
    const harness = workHarness({ entries: [jiraSourceEntry(), localEntry({ prefixes: ['DEMO'] })] })
    harness.store.data.connections.push({ id: 'jira-conn', sourceId: 'jira', addedAt: 1, tokenTail: 'ab12', sealed: 'eA==', hiddenSpaceKeys: [], account: {} })
    const localId = harness.store.data.connections.find((row) => row.sourceId === 'local')?.id ?? ''
    await harness.service.request({ requestId: 'w', connectionId: localId, call: { op: 'listSpaces' } })
    expect(resolveWorkLink({ branch: 'DEMO-3-x', explicit: null, suppressed: false, defaultConnectionId: null, connections: harness.service.linkConnections() })).toBeNull()
  })

  it('ⓖ 로컬 연결이 없으면(사용자가 지움) 데우기를 하지 않고 DB 를 열지 않는다', async () => {
    const dir = tempDir()
    const module = localWorkModule(dir)
    cleanups.push(() => module.close())
    const { counter, invoke } = countingInvoke({ module })
    const harness = workHarness({ entries: [localSourceEntry({ invoke: () => invoke })] })
    const localId = harness.store.data.connections[0]?.id ?? ''
    expect(harness.service.removeConnection({ connectionId: localId })).toMatchObject({ ok: true })
    for (let index = 0; index < 5; index += 1) {
      harness.service.linkConnections()
      harness.service.settings()
      await tick()
    }
    expect(counter.calls).toBe(0)
    expect(module.opens()).toBe(0)
    expect(fs.existsSync(path.join(dir, 'corral-local.sqlite'))).toBe(false)
  })

  it('ⓖ 저장소를 못 열면 다음 로컬 연산까지 다시 부르지 않는다(20 회 읽어도 1 회) — 로컬 연산 뒤 한 번 더 데운다', async () => {
    const { counter, invoke } = countingInvoke({})
    const harness = workHarness({ entries: [localSourceEntry({ invoke: () => invoke })] })
    const localId = harness.store.data.connections[0]?.id ?? ''
    for (let index = 0; index < 20; index += 1) {
      harness.service.linkConnections()
      harness.service.settings()
      await tick()
    }
    expect(counter.calls).toBe(1)
    // 로컬 연산 1 회(+1) 가 데우기를 다시 허용한다 — 그 뒤 읽기가 많아도 데우기는 한 번(+1)이고 또 멈춘다.
    await harness.service.request({ requestId: 'u', connectionId: localId, call: { op: 'listSpaces' } })
    for (let index = 0; index < 20; index += 1) {
      harness.service.linkConnections()
      harness.service.settings()
      await tick()
    }
    expect(counter.calls).toBe(3)
  })

  it('Z(M15) 데우기는 겹치지 않는다 — 같은 틱에 여러 번 물어도 한 번', async () => {
    const dir = tempDir()
    const module = localWorkModule(dir)
    cleanups.push(() => module.close())
    const { counter, invoke } = countingInvoke({ module })
    const harness = workHarness({ entries: [localSourceEntry({ invoke: () => invoke })] })
    for (let index = 0; index < 5; index += 1) harness.service.linkConnections()
    expect(counter.calls).toBe(1)
    await tick()
  })
})

describe('r3 — 데우기 시간 상한(AD · C9ⓗ) · 답 모양 읽기(AH)', () => {
  it('ⓗ 데우기 실패 뒤 로컬 연산이 없어도 WARM_RETRY_MS 가 지나면 다음 읽기가 다시 데운다 — 그 전에는 안 부른다', async () => {
    const { counter, invoke } = countingInvoke({})
    const clock = { now: 1_000 }
    const harness = workHarness({ entries: [localSourceEntry({ invoke: () => invoke, now: () => clock.now })] })
    harness.service.linkConnections()
    await tick()
    expect(counter.calls).toBe(1)
    clock.now += WARM_RETRY_MS - 1
    harness.service.linkConnections()
    await tick()
    expect(counter.calls).toBe(1)
    clock.now += 1
    harness.service.linkConnections()
    await tick()
    expect(counter.calls).toBe(2)
  })

  it('ⓗ 저장소가 회복되면 시간 상한 뒤 데우기로 접두사를 얻는다(로컬 연산 없이) — 트리 재방송', async () => {
    const module = localWorkModule(tempDir())
    cleanups.push(() => module.close())
    module.store().insertSpace({ prefix: 'DEMO', name: 'Demo' })
    const healthy = moduleInvoke(module)
    const state = { broken: true }
    const clock = { now: 1_000 }
    const invoke = async (invocation: Invocation): Promise<RpcResponse> => (state.broken ? { id: 'r', ok: false, error: { code: 'local_store_unavailable', message: 'x' }, _meta: { runtimeId: 'rt' } } : healthy(invocation))
    const harness = workHarness({ entries: [localSourceEntry({ invoke: () => invoke, now: () => clock.now })] })
    harness.service.linkConnections()
    await tick()
    state.broken = false
    clock.now += WARM_RETRY_MS
    const tree = harness.treeEmits.count
    harness.service.linkConnections()
    await tick()
    expect(harness.service.linkConnections()[0]?.keyPattern).toMatch(/DEMO/)
    expect(harness.treeEmits.count).toBe(tree + 1)
  })

  it('AH 모르는 결과 op(WorkService 의 op 대조)·모르는 오류 분류(오류 갈래 읽기)는 invalid_response — 아는 오류는 칸을 옮겨 그대로', async () => {
    // 데우기(listSpaces)는 따로 실패로 답한다 — 시험 답은 getItem 의 itemId 로 고른다.
    const answers: Record<string, unknown> = {
      op: { outcome: { ok: true, result: { op: 'dropTables' } }, prefixes: [] },
      kind: { outcome: { ok: false, error: { kind: 'boom', message: 'x' } }, prefixes: [] },
      known: { outcome: { ok: false, error: { kind: 'rejected', message: '거절', status: null, extra: 'drop' } }, prefixes: [] },
    }
    const invoke = async (invocation: Invocation): Promise<RpcResponse> => {
      const body: unknown = JSON.parse(invocation.stdin ?? '{}')
      const itemId = isRecord(body) && isRecord(body.call) && typeof body.call.itemId === 'string' ? body.call.itemId : ''
      return itemId in answers ? { id: 'r', ok: true, result: answers[itemId], _meta: { runtimeId: 'rt' } } : { id: 'r', ok: false, error: { code: 'local_store_unavailable', message: 'x' }, _meta: { runtimeId: 'rt' } }
    }
    const harness = workHarness({ entries: [localSourceEntry({ invoke: () => invoke })] })
    const localId = harness.store.data.connections[0]?.id ?? ''
    const send = (itemId: string) => harness.service.request({ requestId: 'x', connectionId: localId, call: { op: 'getItem', itemId } })
    expect(await send('op')).toMatchObject({ ok: false, error: { kind: 'invalid_response' } })
    expect(await send('kind')).toMatchObject({ ok: false, error: { kind: 'invalid_response' } })
    const known = await send('known')
    expect(known).toMatchObject({ ok: false, error: { kind: 'rejected', message: '거절' } })
    expect(known.ok ? null : Object.keys(known.error)).not.toContain('extra')
  })
})
