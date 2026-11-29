// LIFE-859 C5·C6·C9 — 토큰 없는 출처의 연결(금고 0), 기본 로컬 연결(처음 한 번 · 지우면 다시 안 생김 · 기존 행 그대로), 브랜치 자동 연결 회귀.
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveWorkLink } from '../../shared/work-link.js'
import type { Invocation, RpcResponse } from '../../runtime/contracts.js'
import { localWorkModule, type LocalWorkModule } from '../../runtime/local-work/index.js'
import { jiraSourceEntry } from './jira-source.js'
import { laSourceEntry } from './la-source.js'
import { LOCAL_DESCRIPTOR, localSourceEntry } from './local-source.js'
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

function localEntry(): WorkSourceEntry {
  const module = localWorkModule(tempDir())
  cleanups.push(() => module.close())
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

describe('C9 브랜치 자동 연결 회귀 0 — LA + 로컬, 기본 연결 없음', () => {
  it('ⓐ LIFE-… 브랜치는 LA 로(base 와 같음) ⓑ 로컬 키 모양 브랜치는 로컬로', async () => {
    const harness = workHarness({ entries: [LA_ENTRY, localEntry()] })
    // LA 행은 파일에 있는 모양 그대로 둔다(자동 연결 해석은 금고·네트워크를 쓰지 않는다).
    harness.store.data.connections.push({ id: 'la-conn', sourceId: 'la', addedAt: 1, tokenTail: FAKE_LA_TOKEN.slice(-4), sealed: 'eA==', hiddenSpaceKeys: [], account: {} })
    const connections = harness.service.linkConnections()
    const localId = connections.find((row) => row.sourceId === 'local')?.id ?? ''
    expect(connections.map((row) => row.sourceId).sort()).toEqual(['la', 'local'])
    const resolve = (branch: string) => resolveWorkLink({ branch, explicit: null, suppressed: false, defaultConnectionId: null, connections })
    expect(resolve('LIFE-859-local-store')).toMatchObject({ mode: 'auto', connectionId: 'la-conn', key: 'LIFE-859' })
    expect(resolve('DEMO-3-x')).toMatchObject({ mode: 'auto', connectionId: localId, key: 'DEMO-3' })
    // base 동작 대조 — LA 하나만 있을 때도 같은 결과(work-link.ts 「유일 일치」).
    expect(resolveWorkLink({ branch: 'LIFE-859-local-store', explicit: null, suppressed: false, defaultConnectionId: null, connections: connections.filter((row) => row.sourceId === 'la') })).toMatchObject({ connectionId: 'la-conn' })
  })
})
