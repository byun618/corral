// LIFE-861 C1·C2·C3ⓑ·C6ⓐ·C7·C8 — 실제 CLI 진입점(자식 프로세스)으로 `corral work …` 를 격리 런타임에 친다.
import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { startRuntime } from '../server.js'
import { LOCAL_WORK_COMMAND } from '../../shared/local-work.js'
import { LOCAL_DB_FILE, openLocalDb } from '../local-work/db.js'
import { LocalWorkStore } from '../local-work/store.js'
import { localWorkModule } from '../local-work/index.js'
import { jsonOf, runCorral } from './spawn-cli.js'
import { WORK_NOT_FOUND, workModule, type WorkAnswer } from './index.js'
import type { WorkCall } from '../../shared/work.js'
import { LOCAL_CAPABILITIES } from '../../shared/local-work.js'
import { cliCommands } from '../cli.js'

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

function userData(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'l861w-'))
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

/** 스페이스 심기 — 런타임이 뜨기 전에 같은 저장소 함수로(스페이스 만들기 연산은 LIFE-860). 일감 `count` 건도 같이. */
function seed({ data, prefix = 'DEMO', count = 0 }: { data: string; prefix?: string; count?: number }): string {
  const opened = openLocalDb({ file: path.join(data, LOCAL_DB_FILE) })
  try {
    const store = new LocalWorkStore({ db: opened.db, deviceId: opened.deviceId })
    const made = store.insertSpace({ prefix, name: `${prefix} space` })
    if (!made.ok) throw new Error(made.error.message)
    for (let n = 1; n <= count; n++) store.answer({ call: { op: 'createItem', spaceKey: made.space.key, parentId: null, kindKey: 'task', title: `Seed ${n}` }, writeId: null })
    return made.space.key
  } finally {
    opened.db.close()
  }
}

async function runtimeOn(data: string) {
  const registry = process.env.CORRAL_REGISTRY
  process.env.CORRAL_REGISTRY = path.join(data, 'repos.json')
  cleanups.push(() => { if (registry === undefined) delete process.env.CORRAL_REGISTRY; else process.env.CORRAL_REGISTRY = registry })
  const runtime = await startRuntime({ userData: data })
  cleanups.push(() => runtime.close())
  return runtime
}

const corral = (data: string, ...args: string[]) => runCorral({ args, userData: data })
const ok = async (data: string, ...args: string[]) => {
  const run = await corral(data, ...args, '--json')
  expect(run.code, run.stdout + run.stderr).toBe(0)
  const body = jsonOf(run)
  expect(body.ok).toBe(true)
  return body.result
}
const itemOf = (result: unknown): { id: string; key: string; title: string; body: string | null; priority: string | null; statusKey: string; resolution: string | null; version: string; parentId: string | null } => {
  if (typeof result !== 'object' || result === null || !('item' in result)) throw new Error('no item')
  const { item } = result
  if (typeof item !== 'object' || item === null) throw new Error('no item')
  return JSON.parse(JSON.stringify(item))
}

describe('C1 CLI 여섯 동사 — 실제 CLI · 격리 런타임', () => {
  it('ⓐ~ⓖ 스페이스·상태 목록 → 만들기(부모·자식) → 목록 → 조회(키·id) → 수정 → 상태 → 코멘트', async () => {
    const data = userData()
    const space = seed({ data })
    await runtimeOn(data)
    expect(await ok(data, 'work', 'spaces')).toMatchObject({ op: 'listSpaces', spaces: [{ key: space, name: 'DEMO space' }] })
    expect(await ok(data, 'work', 'statuses', '--space', space)).toMatchObject({ op: 'listStatuses', statuses: [{ key: 'todo' }, { key: 'in_progress' }, { key: 'done' }] })

    const parent = itemOf(await ok(data, 'work', 'create', '--space', space, '--kind', 'epic', '--title', 'Parent'))
    const child = itemOf(await ok(data, 'work', 'create', '--space', space, '--title', 'Child', '--parent', 'DEMO-1', '--priority', 'low', '--body', 'first'))
    expect([parent.key, child.key]).toEqual(['DEMO-1', 'DEMO-2'])
    expect(child.parentId).toBe(parent.id)

    expect(await ok(data, 'work', 'list', '--space', space)).toMatchObject({ op: 'listItems', items: [{ key: 'DEMO-1' }, { key: 'DEMO-2' }], nextCursor: null })

    const byKey = itemOf(await ok(data, 'work', 'get', 'demo-2'))
    const byId = itemOf(await ok(data, 'work', 'get', child.id))
    expect(byId).toEqual(byKey)
    expect(byKey).toMatchObject({ key: 'DEMO-2', title: 'Child', body: 'first', priority: 'low' })

    await ok(data, 'work', 'update', 'DEMO-2', '--title', 'Child renamed', '--priority', 'highest')
    const piped = await runCorral({ args: ['work', 'update', 'DEMO-2', '--stdin', '--json'], userData: data, input: 'body from stdin\nline 2' })
    expect(piped.code).toBe(0)
    expect(itemOf(await ok(data, 'work', 'get', 'DEMO-2'))).toMatchObject({ title: 'Child renamed', body: 'body from stdin\nline 2', priority: 'highest' })

    await ok(data, 'work', 'status', 'DEMO-2', '--to', 'done', '--resolution', 'cancelled')
    expect(itemOf(await ok(data, 'work', 'get', 'DEMO-2'))).toMatchObject({ statusKey: 'done', resolution: 'cancelled' })
    await ok(data, 'work', 'status', 'DEMO-2', '--to-category', 'in_progress')
    expect(itemOf(await ok(data, 'work', 'get', 'DEMO-2'))).toMatchObject({ statusKey: 'in_progress', resolution: null })
    await ok(data, 'work', 'status', 'DEMO-2', '--to-label', '완료')
    expect(itemOf(await ok(data, 'work', 'get', 'DEMO-2'))).toMatchObject({ statusKey: 'done', resolution: 'completed' })

    await ok(data, 'work', 'comment', 'DEMO-2', '--body', 'A note')
    expect(await ok(data, 'work', 'comments', child.id)).toMatchObject({ op: 'listComments', comments: [{ body: 'A note', author: null }] })

    // 사람 출력(--json 없음)도 exit 0.
    const human = await corral(data, 'work', 'get', 'DEMO-1')
    expect(human.code).toBe(0)
    expect(human.stdout).toContain('"key": "DEMO-1"')
  }, 60_000)

  it('ⓒ 101건 — 첫 쪽 100건 + nextCursor, --cursor 로 다음 쪽', async () => {
    const data = userData()
    const space = seed({ data, count: 101 })
    await runtimeOn(data)
    const first = await ok(data, 'work', 'list', '--space', space)
    if (typeof first !== 'object' || first === null || !('items' in first) || !Array.isArray(first.items) || !('nextCursor' in first) || typeof first.nextCursor !== 'string') throw new Error('first page shape')
    expect(first.items).toHaveLength(100)
    const second = await ok(data, 'work', 'list', '--space', space, '--cursor', first.nextCursor)
    expect(second).toMatchObject({ op: 'listItems', items: [{ key: 'DEMO-101' }], nextCursor: null })
  }, 60_000)

  it('--json 은 stdout 에 JSON 문서 하나다', async () => {
    const data = userData()
    seed({ data })
    await runtimeOn(data)
    const run = await corral(data, 'work', 'spaces', '--json')
    expect(run.stdout.trim().split('\n')).toHaveLength(1)
    expect(() => JSON.parse(run.stdout)).not.toThrow()
  }, 30_000)
})

describe('C2 CLI 실패 경로', () => {
  it('ⓐ 없는 키 → exit 1 · not_found · 저장소 변화 0', async () => {
    const data = userData()
    const space = seed({ data })
    await runtimeOn(data)
    await ok(data, 'work', 'create', '--space', space, '--title', 'Only')
    const before = await ok(data, 'work', 'list', '--space', space)
    for (const args of [['get', 'DEMO-9'], ['comment', 'DEMO-9', '--body', 'x'], ['update', 'NOPE-1', '--title', 'x'], ['get', 'not-a-real-id'], ['list', '--space', 'missing']]) {
      const run = await corral(data, 'work', ...args, '--json')
      expect(run.code, args.join(' ')).toBe(1)
      expect(jsonOf(run)).toMatchObject({ ok: false, error: { code: WORK_NOT_FOUND }, _meta: { outcome: 'not_started' } })
    }
    expect(await ok(data, 'work', 'list', '--space', space)).toEqual(before)
    expect(await ok(data, 'work', 'comments', 'DEMO-1')).toMatchObject({ comments: [] })
  }, 60_000)

  it('ⓑ 모르는 플래그·빠진 필수 플래그 → 연결 전 invalid_argument (런타임이 없어도 같은 거절)', async () => {
    const data = userData()
    for (const args of [['list', '--space', 'x', '--bogus', '1'], ['create', '--title', 't'], ['create', '--space', 'x'], ['status', 'DEMO-1'], ['status', 'DEMO-1', '--to', 'a', '--to-category', 'done'], ['comment', 'DEMO-1'], ['update', 'DEMO-1'], ['get'], ['get', 'a', 'b'], ['create', '--space', 'x', '--title', 't', '--priority', 'urgent'], ['spaces', 'extra']]) {
      const run = await corral(data, 'work', ...args, '--json')
      expect(run.code, args.join(' ')).toBe(1)
      expect(jsonOf(run), args.join(' ')).toMatchObject({ ok: false, error: { code: 'invalid_argument' }, _meta: { outcome: 'not_started' } })
    }
    expect(fs.readdirSync(data)).toEqual([])
  }, 60_000)

  it('ⓒ 낡은 --if-version → work_conflict + 지금 값, 저장 0', async () => {
    const data = userData()
    const space = seed({ data })
    await runtimeOn(data)
    await ok(data, 'work', 'create', '--space', space, '--title', 'Versioned')
    await ok(data, 'work', 'update', 'DEMO-1', '--title', 'Second')
    const before = itemOf(await ok(data, 'work', 'get', 'DEMO-1'))
    for (const args of [['update', 'DEMO-1', '--title', 'Lost', '--if-version', '1'], ['status', 'DEMO-1', '--to', 'done', '--if-version', '1']]) {
      const run = await corral(data, 'work', ...args, '--json')
      expect(run.code).toBe(1)
      expect(jsonOf(run)).toMatchObject({ ok: false, error: { code: 'work_conflict', resources: { current: { key: 'DEMO-1', title: 'Second', version: before.version } } }, _meta: { outcome: 'not_started' } })
    }
    expect(itemOf(await ok(data, 'work', 'get', 'DEMO-1'))).toEqual(before)
  }, 60_000)

  it('ⓓ 계약이 거절한 입력 → 계약 오류 kind 가 code 로(work_rejected·work_invalid_request), exit 1', async () => {
    const data = userData()
    const space = seed({ data })
    await runtimeOn(data)
    await ok(data, 'work', 'create', '--space', space, '--title', 'Target')
    const cases: [string[], string][] = [
      [['status', 'DEMO-1', '--to', 'nope'], 'work_rejected'],
      [['create', '--space', space, '--title', 'x', '--status', 'nope'], 'work_rejected'],
      [['create', '--space', space, '--title', 'x', '--kind', 'nope'], 'work_rejected'],
      [['create', '--space', space, '--title', '   '], 'work_invalid_request'],
      [['update', 'DEMO-1', '--title', ''], 'work_invalid_request'],
      [['update', 'DEMO-1', '--due', 'tomorrow'], 'work_invalid_request'],
    ]
    for (const [args, code] of cases) {
      const run = await corral(data, 'work', ...args, '--json')
      expect(run.code, args.join(' ')).toBe(1)
      const body = jsonOf(run)
      expect(body, args.join(' ')).toMatchObject({ ok: false, error: { code }, _meta: { outcome: 'not_started' } })
      expect(body.error?.message.length).toBeGreaterThan(0)
    }
    const human = await corral(data, 'work', 'status', 'DEMO-1', '--to', 'nope')
    expect(human.stderr).toMatch(/^work_rejected: /)
    expect(await ok(data, 'work', 'list', '--space', space)).toMatchObject({ items: [{ key: 'DEMO-1', title: 'Target' }] })
  }, 60_000)
})

describe('C3ⓑ 쓰는 쪽 하나 — work local 과 같은 저장소 인스턴스·같은 lane', () => {
  it('work local(main 경로)과 새 CLI 명령을 섞어도 DB 를 연 횟수 1, 동시 쓰기 둘 다 저장·changes 순번 겹침 0', async () => {
    const data = userData()
    const space = seed({ data })
    const runtime = await runtimeOn(data)
    const local = (call: unknown) => runtime.invoke({ command: LOCAL_WORK_COMMAND, flags: {}, args: [], cwd: os.tmpdir(), stdin: JSON.stringify({ call, writeId: null }) })
    await ok(data, 'work', 'create', '--space', space, '--title', 'A')
    expect(await local({ op: 'createItem', spaceKey: space, parentId: null, kindKey: 'task', title: 'B' })).toMatchObject({ ok: true })
    const b = itemOf(await ok(data, 'work', 'get', 'DEMO-2'))
    const rounds = 5
    for (let n = 0; n < rounds; n++) {
      const [cli, viaLocal] = await Promise.all([
        corral(data, 'work', 'update', 'DEMO-1', '--title', `A${n}`, '--json'),
        local({ op: 'updateItem', itemId: b.id, fields: { title: `B${n}` }, ifVersion: null }),
      ])
      expect(cli.code).toBe(0)
      expect(viaLocal.ok).toBe(true)
    }
    expect(itemOf(await ok(data, 'work', 'get', 'DEMO-1')).title).toBe(`A${rounds - 1}`)
    expect(itemOf(await ok(data, 'work', 'get', 'DEMO-2')).title).toBe(`B${rounds - 1}`)
    expect(runtime.localWorkOpens()).toBe(1)
    await runtime.close()
    const db = new DatabaseSync(path.join(data, LOCAL_DB_FILE), { readOnly: true })
    const seqs = db.prepare("SELECT device_seq FROM changes WHERE field = 'title' ORDER BY device_seq").all().map((row) => Number(row.device_seq))
    db.close()
    expect(seqs).toHaveLength(rounds * 2)
    expect(new Set(seqs).size).toBe(seqs.length)
  }, 90_000)
})

describe('C6ⓐ 앱이 꺼졌을 때 — 거절과 안내', () => {
  it('런타임 없음 → exit 1 · runtime_unavailable · not_started · corral open/serve 안내 · DB 파일 0', async () => {
    const data = userData()
    for (const args of [['spaces'], ['get', 'DEMO-1'], ['create', '--space', 'x', '--title', 't'], ['comment', 'DEMO-1', '--body', 'b']]) {
      const run = await corral(data, 'work', ...args, '--json')
      expect(run.code).toBe(1)
      const body = jsonOf(run)
      expect(body).toMatchObject({ ok: false, error: { code: 'runtime_unavailable' }, _meta: { outcome: 'not_started' } })
      expect(body.error?.message).toContain('`corral open`')
      expect(body.error?.message).toContain('`corral serve`')
    }
    expect(fs.existsSync(path.join(data, LOCAL_DB_FILE))).toBe(false)
  }, 60_000)
})

describe('C8 재시도 규칙 — 연결 뒤 실패는 outcome unknown', () => {
  it('런타임이 요청을 받고 답하기 전에 끊으면 쓰기 명령은 outcome_unknown · unknown', async () => {
    const data = userData()
    const dir = path.join(data, 'runtime')
    fs.mkdirSync(dir, { mode: 0o700 })
    let received = 0
    const server = net.createServer((socket) => socket.once('data', () => { received += 1; socket.destroy() }))
    await new Promise<void>((resolve) => server.listen(path.join(dir, 'rpc.sock'), resolve))
    fs.chmodSync(path.join(dir, 'rpc.sock'), 0o600)
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
    const run = await corral(data, 'work', 'create', '--space', 'x', '--title', 't', '--json')
    expect(run.code).toBe(1)
    expect(jsonOf(run)).toMatchObject({ ok: false, error: { code: 'outcome_unknown' }, _meta: { outcome: 'unknown' } })
    expect(received).toBe(1)
  }, 30_000)

  it('notes 에 재시도 규칙(다시 보내지 말고 조회)이 있다', async () => {
    const run = await corral(userData(), 'agent-context', '--json')
    const schema = JSON.parse(run.stdout)
    for (const name of ['work create', 'work update', 'work status', 'work comment']) {
      const spec = schema.commands.find((entry: { command: string }) => entry.command === name)
      expect(spec.notes.join(' ')).toMatch(/not idempotent.*do not resend.*work get/)
    }
  }, 30_000)
})

describe('C7 agent-context 등록', () => {
  it('ⓐⓒ 새 명령이 모두 있고(usage·flags·notes) work local 은 없다 · corral mcp 도 agent-context·--help 에 있다', async () => {
    const data = userData()
    const run = await corral(data, 'agent-context', '--json')
    expect(run.code).toBe(0)
    const schema: { commandCount: number; commands: { command: string; usage: string; flags: string[]; notes: string[] }[] } = JSON.parse(run.stdout)
    const names = schema.commands.map((spec) => spec.command)
    const work = ['work spaces', 'work statuses', 'work list', 'work get', 'work create', 'work update', 'work status', 'work comment', 'work comments']
    for (const name of [...work, 'mcp']) expect(names).toContain(name)
    expect(names).not.toContain(LOCAL_WORK_COMMAND)
    for (const spec of schema.commands.filter((entry) => work.includes(entry.command))) {
      expect(spec.usage).toMatch(/^corral work /)
      expect(spec.flags).toContain('json')
      const notes = spec.notes.join(' ')
      expect(notes).toMatch(/key \(DEMO-1/)
      expect(notes).toContain('runtime_unavailable')
      expect(notes).toContain('`corral open`')
    }
    expect(schema.commandCount).toBe(names.length)
    const help = await corral(data, '--help')
    expect(help.stdout).toContain('corral mcp')
    expect(help.stdout).toContain('corral work create')
  }, 30_000)

  it('ⓑ CLI 레지스트리의 명령 ⊆ 서버 레지스트리의 명령', async () => {
    const data = userData()
    const runtime = await runtimeOn(data)
    const server = new Set(runtime.status().runtime.capabilities)
    // 양성 대조(LIFE-861 C7ⓑ 원자료): L861_PLANT_CLI_ONLY 를 주면 CLI 에만 있는 가짜 명령을 더해 이 시험이 실패해야 한다.
    const cli = [...cliCommands(), ...(process.env.L861_PLANT_CLI_ONLY ? ['work planted-only'] : [])]
    expect(cli.filter((name) => !server.has(name))).toEqual([])
    expect(cli.length).toBeGreaterThan(30)
  })
})

describe('스페이스 이름 — id, 그리고 keyPrefix 칸이 있는 출처의 접두사', () => {
  // 지금 base 의 로컬 저장소는 스페이스에 접두사 칸을 싣지 않는다 — 그 칸이 있는 출처를 가짜 답으로 세워 접두사 경로를 고정한다.
  const base = { name: 'DEMO space', color: null, description: null, openCount: 0, role: 'regular', capabilities: {} }
  const run = async ({ spaces, space }: { spaces: Record<string, unknown>[]; space: string }) => {
    const calls: WorkCall[] = []
    const listed = JSON.parse(JSON.stringify(spaces))
    const answer: WorkAnswer = ({ call }) => {
      calls.push(call)
      if (call.op === 'listSpaces') return { ok: true, result: { op: 'listSpaces', spaces: listed, capabilities: LOCAL_CAPABILITIES } }
      if (call.op === 'listStatuses') return { ok: true, result: { op: 'listStatuses', statuses: [], kinds: [] } }
      return { ok: false, error: { kind: 'unsupported', message: 'not in this fake', status: null } }
    }
    const context = { runtimeId: 'rt', instanceId: 'in', userData: '/nonexistent', signal: new AbortController().signal, remote: false, deadlineAt: Date.now() + 10_000 }
    const outcome = await workModule(answer).execute({ command: 'work statuses', flags: { space }, args: [], cwd: '/' }, context).then(() => 'ok', (error: unknown) => error)
    return { outcome, statusesFor: calls.flatMap((call) => (call.op === 'listStatuses' ? [call.spaceKey] : [])) }
  }

  it('keyPrefix 칸이 있으면 접두사(대소문자 무시)로 그 스페이스 id 를 고른다', async () => {
    const spaces = [{ ...base, key: 'id-alt', keyPrefix: 'ALT' }, { ...base, key: 'id-demo', keyPrefix: 'DEMO' }]
    for (const space of ['DEMO', 'demo', 'Demo']) expect(await run({ spaces, space })).toEqual({ outcome: 'ok', statusesFor: ['id-demo'] })
    expect(await run({ spaces, space: 'id-alt' })).toEqual({ outcome: 'ok', statusesFor: ['id-alt'] })
  })

  it('없는 접두사 → not_found, 저장소에 스페이스 연산을 보내지 않는다', async () => {
    const spaces = [{ ...base, key: 'id-demo', keyPrefix: 'DEMO' }]
    const missing = await run({ spaces, space: 'NOPE' })
    expect(missing.outcome).toMatchObject({ code: WORK_NOT_FOUND })
    expect(missing.statusesFor).toEqual([])
  })

  it('keyPrefix 칸이 없는 출처(지금 base)는 id 로만 — 접두사를 추측하지 않는다', async () => {
    const spaces = [{ ...base, key: 'id-demo' }, { ...base, key: 'id-num', keyPrefix: 7 }]
    expect((await run({ spaces, space: 'DEMO' })).outcome).toMatchObject({ code: WORK_NOT_FOUND })
    expect((await run({ spaces, space: '7' })).outcome).toMatchObject({ code: WORK_NOT_FOUND })
    expect(await run({ spaces, space: 'id-demo' })).toEqual({ outcome: 'ok', statusesFor: ['id-demo'] })
  })
})

const WORK_COMMANDS = ['work spaces', 'work statuses', 'work list', 'work get', 'work comments', 'work create', 'work update', 'work status', 'work comment']
const WRITE_COMMANDS = ['work create', 'work update', 'work status', 'work comment']
const invocationOf = (command: string) => ({ command, flags: {}, args: [], cwd: '/' })

describe('r1 fix1 A3 — 같은 lane · 쓰기 표지', () => {
  it('C3ⓑ 새 명령 모듈의 serialKey 가 work local 모듈의 serialKey 와 같다(명령마다)', () => {
    const data = userData()
    const local = localWorkModule(data)
    cleanups.push(() => local.close())
    const lane = local.serialKey?.(invocationOf(LOCAL_WORK_COMMAND))
    expect(lane).toBe('local-work')
    const module = workModule(() => ({ ok: false, error: { kind: 'unsupported', message: 'x', status: null } }))
    for (const command of WORK_COMMANDS) expect(module.serialKey?.(invocationOf(command)), command).toBe(lane)
  })

  it('C8 isMutation 표 — 쓰기 네 명령만 true, 읽기 다섯은 false', () => {
    const module = workModule()
    expect(Object.fromEntries(WORK_COMMANDS.map((command) => [command, module.isMutation?.(invocationOf(command)) === true]))).toEqual(Object.fromEntries(WORK_COMMANDS.map((command) => [command, WRITE_COMMANDS.includes(command)])))
  })

  it('C8 쓰기 중 저장소가 예기치 않게 던지면 outcome unknown, 읽기는 not_started', async () => {
    const data = userData()
    const space = seed({ data })
    const runtime = await runtimeOn(data)
    const invoke = (command: string, flags: Record<string, string>, args: string[] = []) => runtime.invoke({ command, flags, args, cwd: '/' })
    expect((await invoke('work create', { space, title: 'Before' })).ok).toBe(true)
    vi.spyOn(LocalWorkStore.prototype, 'answer').mockImplementation(() => { throw new Error('injected store failure') })
    const writes: [string, Record<string, string>, string[]][] = [['work create', { space, title: 'x' }, []], ['work comment', { body: 'x' }, ['DEMO-1']], ['work update', { title: 'x' }, ['DEMO-1']], ['work status', { to: 'done' }, ['DEMO-1']]]
    for (const [command, flags, args] of writes) {
      expect(await invoke(command, flags, args), command).toMatchObject({ ok: false, _meta: { outcome: 'unknown' } })
    }
    const reads: [string, Record<string, string>, string[]][] = [['work spaces', {}, []], ['work get', {}, ['DEMO-1']], ['work list', { space }, []]]
    for (const [command, flags, args] of reads) {
      expect(await invoke(command, flags, args), command).toMatchObject({ ok: false, _meta: { outcome: 'not_started' } })
    }
  }, 30_000)
})

describe('r1 fix1 A4 — id 경로도 저장소 오류를 그 kind 로', () => {
  const context = { runtimeId: 'rt', instanceId: 'in', userData: '/nonexistent', signal: new AbortController().signal, remote: false, deadlineAt: Date.now() + 10_000 }
  const failing = (kind: 'local_write' | 'rejected'): WorkAnswer => ({ call }) => (call.op === 'getItem' || call.op === 'findByKey' ? { ok: false, error: { kind, message: `${kind} injected`, status: null } } : { ok: false, error: { kind: 'unsupported', message: 'x', status: null } })
  it('getItem 이 local_write 로 실패하면 work_local_write(키 경로와 같다), rejected 만 not_found', async () => {
    for (const ref of ['5f0c0c0e-0000-4000-8000-000000000001', 'DEMO-1']) {
      await expect(workModule(failing('local_write')).execute({ command: 'work get', flags: {}, args: [ref], cwd: '/' }, context), ref).rejects.toMatchObject({ code: 'work_local_write' })
    }
    await expect(workModule(failing('rejected')).execute({ command: 'work get', flags: {}, args: ['5f0c0c0e-0000-4000-8000-000000000001'], cwd: '/' }, context)).rejects.toMatchObject({ code: WORK_NOT_FOUND })
  })
})

describe('r1 fix1 A9·A10 — 같은 이름 칸의 뜻 · 오류 문구', () => {
  it('A9a 공백만 코멘트 → invalid_argument(연결 전 --body · 서버 쪽 --stdin), 저장 0 · A9d done 아닌 이동의 --resolution → invalid_argument, 이동 0', async () => {
    const data = userData()
    const space = seed({ data })
    await runtimeOn(data)
    await ok(data, 'work', 'create', '--space', space, '--title', 'Target')
    const blank = await corral(data, 'work', 'comment', 'DEMO-1', '--body', '   ', '--json')
    expect(blank.code).toBe(1)
    expect(jsonOf(blank)).toMatchObject({ error: { code: 'invalid_argument' }, _meta: { runtimeId: 'unknown', outcome: 'not_started' } })
    const piped = await runCorral({ args: ['work', 'comment', 'DEMO-1', '--stdin', '--json'], userData: data, input: ' \n\t' })
    expect(piped.code).toBe(1)
    expect(jsonOf(piped)).toMatchObject({ error: { code: 'invalid_argument' }, _meta: { outcome: 'not_started' } })
    expect(await ok(data, 'work', 'comments', 'DEMO-1')).toMatchObject({ comments: [] })
    for (const args of [['--to', 'todo', '--resolution', 'cancelled'], ['--to-category', 'in_progress', '--resolution', 'completed']]) {
      const run = await corral(data, 'work', 'status', 'DEMO-1', ...args, '--json')
      expect(run.code, args.join(' ')).toBe(1)
      expect(jsonOf(run)).toMatchObject({ error: { code: 'invalid_argument' }, _meta: { outcome: 'not_started' } })
    }
    expect(itemOf(await ok(data, 'work', 'get', 'DEMO-1'))).toMatchObject({ statusKey: 'todo', version: '1' })
    expect(itemOf(await ok(data, 'work', 'status', 'DEMO-1', '--to', 'done', '--resolution', 'cancelled'))).toMatchObject({ statusKey: 'done', resolution: 'cancelled' })
  }, 60_000)

  it('A10 계약 손검증 거절 문구는 연산에 맞다 — 코멘트에 제목·마감 이야기를 하지 않는다', async () => {
    const data = userData()
    const space = seed({ data })
    await runtimeOn(data)
    await ok(data, 'work', 'create', '--space', space, '--title', 'Target')
    const long = await corral(data, 'work', 'comment', 'DEMO-1', '--body', 'x'.repeat(65_537), '--json')
    expect(jsonOf(long)).toMatchObject({ error: { code: 'work_invalid_request' } })
    expect(jsonOf(long).error?.message).toContain('comment')
    expect(jsonOf(long).error?.message).not.toMatch(/title|due/)
    const title = jsonOf(await corral(data, 'work', 'update', 'DEMO-1', '--title', '', '--json'))
    expect(title.error?.message).toMatch(/empty title/)
  }, 30_000)
})

describe('LIFE-897 C3 새 기본 종류 — 실제 CLI · 격리 런타임', () => {
  it('체크포인트 → 버그 → 작업 사슬 성공, 버그 아래 체크포인트는 work_rejected', async () => {
    const data = userData()
    const space = seed({ data })
    await runtimeOn(data)
    const checkpoint = itemOf(await ok(data, 'work', 'create', '--space', space, '--kind', 'checkpoint', '--title', 'Checkpoint'))
    const bug = itemOf(await ok(data, 'work', 'create', '--space', space, '--kind', 'bug', '--title', 'Bug', '--parent', 'DEMO-1'))
    const task = itemOf(await ok(data, 'work', 'create', '--space', space, '--kind', 'task', '--title', 'Task', '--parent', 'DEMO-2'))
    expect([checkpoint.key, bug.key, task.key]).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-3'])
    expect([bug.parentId, task.parentId]).toEqual([checkpoint.id, bug.id])
    const run = await corral(data, 'work', 'create', '--space', space, '--kind', 'checkpoint', '--title', 'x', '--parent', 'DEMO-2', '--json')
    expect(run.code).toBe(1)
    expect(jsonOf(run)).toMatchObject({ ok: false, error: { code: 'work_rejected', message: '버그 아래에는 체크포인트 를 만들 수 없습니다.' } })
    expect(await ok(data, 'work', 'list', '--space', space)).toMatchObject({ items: [{ key: 'DEMO-1' }, { key: 'DEMO-2' }, { key: 'DEMO-3' }], nextCursor: null })
  }, 60_000)
})
