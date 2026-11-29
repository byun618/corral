// LIFE-859 C1ⓑⓒ — 실서버(`startRuntime`)에서 쓰는 쪽 하나: 두 번째 런타임은 runtime_busy, DB 를 연 것은 모듈 하나, 닫고 다시 띄우면 같은 데이터.
import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startRuntime } from '../server.js'
import { CommandRegistry } from '../registry.js'
import { RuntimeError, type RpcResponse } from '../contracts.js'
import { LOCAL_WORK_COMMAND } from '../../shared/local-work.js'
import type { WorkCall } from '../../shared/work.js'
import { LOCAL_DB_FILE } from './db.js'
import { localWorkModule } from './index.js'
import { DatabaseSync } from 'node:sqlite'

const env = { ...process.env }
const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
  process.env = { ...env }
})

function userData(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'l859r-'))
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
  delete process.env.CORRAL_RUNTIME_SOCKET
  delete process.env.CORRAL_SESSION
  delete process.env.CORRAL_BACKEND_SOCKET
  process.env.CORRAL_REGISTRY = path.join(root, 'repos.json')
  return root
}

function callOf(invoke: (invocation: { command: string; flags: Record<string, string | boolean>; args: string[]; cwd: string; stdin?: string }) => Promise<RpcResponse>) {
  return async (call: WorkCall): Promise<unknown> => {
    const response = await invoke({ command: LOCAL_WORK_COMMAND, flags: {}, args: [], cwd: os.tmpdir(), stdin: JSON.stringify({ call, writeId: null }) })
    if (!response.ok) throw new Error(`${response.error?.code}: ${response.error?.message}`)
    const reply = response.result
    return typeof reply === 'object' && reply !== null && 'outcome' in reply ? reply.outcome : reply
  }
}

describe('C1 쓰는 쪽 하나 — 실서버', () => {
  it('ⓑ 모듈을 만들고 등록만 해서는(CLI 파싱 쪽 모양) DB 파일이 생기지 않는다', () => {
    const data = userData()
    const parser = new CommandRegistry()
    const module = localWorkModule(data)
    parser.register(module)
    expect(parser.spec(LOCAL_WORK_COMMAND)?.command).toBe(LOCAL_WORK_COMMAND)
    expect(module.opens()).toBe(0)
    expect(fs.readdirSync(data).filter((name) => name.startsWith(LOCAL_DB_FILE))).toEqual([])
    module.close()
    // CLI 클라이언트는 이 모듈을 등록하지 않는다 — `agent-context` 에 나오지 않는다(LIFE-861 이 표면을 정한다).
    const cli = fs.readFileSync(path.join(import.meta.dirname, '..', 'cli.ts'), 'utf8')
    expect(cli).not.toMatch(/local-work/)
  })

  it('ⓑ 같은 userData 로 두 번째 startRuntime 은 runtime_busy 로 거절되고, 그동안 DB 를 연 것은 하나뿐이다', async () => {
    const data = userData()
    const localWork = { pageSize: 50 }
    const runtime = await startRuntime({ userData: data, localWork })
    cleanups.push(() => runtime.close())
    const call = callOf(runtime.invoke)
    expect(await call({ op: 'listSpaces' })).toMatchObject({ ok: true, result: { op: 'listSpaces', spaces: [] } })
    expect(fs.existsSync(path.join(data, LOCAL_DB_FILE))).toBe(true)
    const second = startRuntime({ userData: data, localWork })
    await expect(second).rejects.toBeInstanceOf(RuntimeError)
    await expect(second).rejects.toMatchObject({ code: 'runtime_busy' })
    // 두 번째 런타임은 잠금에서 멈춰 모듈 등록·DB 열기에 닿지 않았다 — 첫 런타임이 그대로 답한다.
    expect(await call({ op: 'listSpaces' })).toMatchObject({ ok: true })
    expect(runtime.localWorkOpens()).toBe(1)
    const status = runtime.status()
    expect(status.runtime.capabilities).toContain(LOCAL_WORK_COMMAND)
  })

  it('ⓒ close 가 DB 를 닫은 뒤 잠금을 푼다 — 같은 userData 로 새 런타임을 띄우면 같은 데이터가 읽힌다(serve → 앱 넘김 모형)', async () => {
    const data = userData()
    const first = await startRuntime({ userData: data })
    const call = callOf(first.invoke)
    await call({ op: 'listSpaces' })
    const seeded = await seedSpace(data)
    const created = await call({ op: 'createItem', spaceKey: seeded, parentId: null, kindKey: 'task', title: '넘김 전' })
    expect(created).toMatchObject({ ok: true, result: { item: { key: 'DEMO-1' } } })
    // C1ⓕ — 잠금 파일을 지우는 그 순간에 DB 가 이미 닫혀 있다: WAL 은 마지막 연결이 닫힐 때 걷힌다(-wal·-shm 이 사라진다).
    const wal = path.join(data, `${LOCAL_DB_FILE}-wal`)
    const shm = path.join(data, `${LOCAL_DB_FILE}-shm`)
    expect(fs.existsSync(wal) && fs.existsSync(shm)).toBe(true)
    const owner = path.join(data, 'runtime', 'owner.json')
    const atUnlock: { wal: boolean; shm: boolean }[] = []
    const unlink = fs.unlinkSync
    vi.spyOn(fs, 'unlinkSync').mockImplementation((target) => {
      if (target === owner) atUnlock.push({ wal: fs.existsSync(wal), shm: fs.existsSync(shm) })
      unlink(target)
    })
    await first.close()
    expect(atUnlock).toEqual([{ wal: false, shm: false }])
    expect(fs.existsSync(wal) || fs.existsSync(shm)).toBe(false)
    vi.restoreAllMocks()
    expect(fs.existsSync(owner)).toBe(false)
    // 닫은 뒤의 호출은 다시 열지 않는다(닫히는 런타임이 파일을 다시 잡지 않게).
    expect((await first.invoke({ command: LOCAL_WORK_COMMAND, flags: {}, args: [], cwd: os.tmpdir(), stdin: JSON.stringify({ call: { op: 'listSpaces' }, writeId: null }) })).ok).toBe(false)
    const second = await startRuntime({ userData: data })
    cleanups.push(() => second.close())
    const found = await callOf(second.invoke)({ op: 'findByKey', key: 'demo-1' })
    expect(found).toMatchObject({ ok: true, result: { item: { title: '넘김 전', key: 'DEMO-1' } } })
  })
})

describe('C1ⓕⓖ 닫기 실패·SQLite 없음', () => {
  it('ⓕ 닫기가 던져도 잠금은 풀린다(다음 런타임이 뜬다)', async () => {
    const data = userData()
    const runtime = await startRuntime({ userData: data })
    await callOf(runtime.invoke)({ op: 'listSpaces' })
    const close = vi.spyOn(DatabaseSync.prototype, 'close').mockImplementation(() => { throw new Error('injected close failure') })
    await expect(runtime.close()).rejects.toThrow(/injected close failure/)
    expect(close).toHaveBeenCalled()
    expect(fs.existsSync(path.join(data, 'runtime', 'owner.json'))).toBe(false)
    vi.restoreAllMocks()
    const next = await startRuntime({ userData: data })
    cleanups.push(() => next.close())
    expect(next.status().runtime.state).toBe('ready')
  })

  it('ⓖ node:sqlite 가 없는 실행 파일 — 런타임은 뜨고 status 는 답하며, 로컬 명령만 오류(DB 파일 0)', async () => {
    const data = userData()
    const builtin = process.getBuiltinModule.bind(process)
    vi.spyOn(process, 'getBuiltinModule').mockImplementation((id: string) => (id === 'node:sqlite' ? undefined : builtin(id)))
    const runtime = await startRuntime({ userData: data })
    cleanups.push(() => runtime.close())
    expect((await runtime.invoke({ command: 'status', flags: {}, args: [], cwd: os.tmpdir() })).ok).toBe(true)
    const local = await runtime.invoke({ command: LOCAL_WORK_COMMAND, flags: {}, args: [], cwd: os.tmpdir(), stdin: JSON.stringify({ call: { op: 'listSpaces' }, writeId: null }) })
    expect(local).toMatchObject({ ok: false, error: { code: 'local_store_unavailable' } })
    expect(fs.existsSync(path.join(data, LOCAL_DB_FILE))).toBe(false)
    expect(runtime.localWorkOpens()).toBe(0)
  })

  it('C2ⓗ DB 파일(본파일·-wal·-shm) 권한 0600', async () => {
    const data = userData()
    const runtime = await startRuntime({ userData: data })
    cleanups.push(() => runtime.close())
    await callOf(runtime.invoke)({ op: 'listSpaces' })
    for (const suffix of ['', '-wal', '-shm']) expect((fs.statSync(path.join(data, `${LOCAL_DB_FILE}${suffix}`)).mode & 0o777).toString(8), suffix || 'main').toBe('600')
  })
})

describe('r3 C2ⓘ 닫힌 모듈 · 쓰기 표지', () => {
  it('닫힌 모듈은 저장소를 다시 열지 않는다 — runtime_closing, 연 횟수 그대로', async () => {
    const data = userData()
    const module = localWorkModule(data)
    const context = { runtimeId: 'rt', instanceId: 'in', userData: data, signal: new AbortController().signal, remote: false, deadlineAt: Date.now() + 10_000 }
    const invocation = { command: LOCAL_WORK_COMMAND, flags: {}, args: [], cwd: os.tmpdir(), stdin: JSON.stringify({ call: { op: 'listSpaces' }, writeId: null }) }
    await module.execute(invocation, context)
    expect(module.opens()).toBe(1)
    module.close()
    await expect(module.execute(invocation, context)).rejects.toMatchObject({ code: 'runtime_closing' })
    expect(module.opens()).toBe(1)
  })

  it('저장소를 못 연 실패의 결과 표지 — 쓰기 연산은 unknown(효과가 났을 수 있음), 읽기는 not_started', async () => {
    const builtin = process.getBuiltinModule.bind(process)
    vi.spyOn(process, 'getBuiltinModule').mockImplementation((id: string) => (id === 'node:sqlite' ? undefined : builtin(id)))
    const runtime = await startRuntime({ userData: userData() })
    cleanups.push(() => runtime.close())
    const send = (call: WorkCall) => runtime.invoke({ command: LOCAL_WORK_COMMAND, flags: {}, args: [], cwd: os.tmpdir(), stdin: JSON.stringify({ call, writeId: 'w' }) })
    expect(await send({ op: 'createItem', spaceKey: 's', parentId: null, kindKey: 'task', title: 't' })).toMatchObject({ ok: false, _meta: { outcome: 'unknown' } })
    expect(await send({ op: 'listSpaces' })).toMatchObject({ ok: false, _meta: { outcome: 'not_started' } })
  })
})

/** 런타임이 쥔 DB 에 스페이스 하나 — 시험 전용으로 같은 파일을 따로 열어 넣는다(런타임은 WAL·busy timeout 으로 기다린다). */
async function seedSpace(data: string): Promise<string> {
  const { openLocalDb } = await import('./db.js')
  const { LocalWorkStore } = await import('./store.js')
  const opened = openLocalDb({ file: path.join(data, LOCAL_DB_FILE) })
  try {
    const inserted = new LocalWorkStore({ db: opened.db, deviceId: opened.deviceId }).insertSpace({ prefix: 'DEMO', name: 'Demo' })
    if (!inserted.ok) throw new Error(inserted.error.message)
    return inserted.space.key
  } finally {
    opened.db.close()
  }
}
