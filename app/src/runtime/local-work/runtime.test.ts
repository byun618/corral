// LIFE-859 C1ⓑⓒ — 실서버(`startRuntime`)에서 쓰는 쪽 하나: 두 번째 런타임은 runtime_busy, DB 를 연 것은 모듈 하나, 닫고 다시 띄우면 같은 데이터.
import { afterEach, describe, expect, it } from 'vitest'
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

const env = { ...process.env }
const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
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
    return response.result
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
    await first.close()
    expect(fs.existsSync(path.join(data, 'runtime', 'owner.json'))).toBe(false)
    // 닫은 뒤의 호출은 다시 열지 않는다(닫히는 런타임이 파일을 다시 잡지 않게).
    expect((await first.invoke({ command: LOCAL_WORK_COMMAND, flags: {}, args: [], cwd: os.tmpdir(), stdin: JSON.stringify({ call: { op: 'listSpaces' }, writeId: null }) })).ok).toBe(false)
    const second = await startRuntime({ userData: data })
    cleanups.push(() => second.close())
    const found = await callOf(second.invoke)({ op: 'findByKey', key: 'demo-1' })
    expect(found).toMatchObject({ ok: true, result: { item: { title: '넘김 전', key: 'DEMO-1' } } })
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
