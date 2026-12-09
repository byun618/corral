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
import { keyRange, seedTree } from './fixture.js'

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
    const work = ['work spaces', 'work statuses', 'work list', 'work get', 'work create', 'work update', 'work status', 'work comment', 'work comments',
      'work relate', 'work unrelate', 'work link-add', 'work link-remove', 'work links', 'work history', 'work parent', 'work placement']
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
    const outcome = await workModule({ answer }).execute({ command: 'work statuses', flags: { space }, args: [], cwd: '/' }, context).then(() => 'ok', (error: unknown) => error)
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

// LIFE-901 C10: 새 명령 여덟 — 쓰기 여섯(relate·unrelate·link-add·link-remove·parent·placement), 읽기 둘(links·history).
const WORK_COMMANDS = ['work spaces', 'work statuses', 'work list', 'work get', 'work comments', 'work create', 'work update', 'work status', 'work comment',
  'work relate', 'work unrelate', 'work link-add', 'work link-remove', 'work links', 'work history', 'work parent', 'work placement']
const WRITE_COMMANDS = ['work create', 'work update', 'work status', 'work comment', 'work relate', 'work unrelate', 'work link-add', 'work link-remove', 'work parent', 'work placement']
const invocationOf = (command: string) => ({ command, flags: {}, args: [], cwd: '/' })

describe('r1 fix1 A3 — 같은 lane · 쓰기 표지', () => {
  it('C3ⓑ 새 명령 모듈의 serialKey 가 work local 모듈의 serialKey 와 같다(명령마다)', () => {
    const data = userData()
    const local = localWorkModule(data)
    cleanups.push(() => local.close())
    const lane = local.serialKey?.(invocationOf(LOCAL_WORK_COMMAND))
    expect(lane).toBe('local-work')
    const module = workModule({ answer: () => ({ ok: false, error: { kind: 'unsupported', message: 'x', status: null } }) })
    for (const command of WORK_COMMANDS) expect(module.serialKey?.(invocationOf(command)), command).toBe(lane)
  })

  it('C8 isMutation 표 — 쓰기 열 명령만 true, 읽기 일곱은 false (LIFE-901 C10)', () => {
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
      await expect(workModule({ answer: failing('local_write') }).execute({ command: 'work get', flags: {}, args: [ref], cwd: '/' }, context), ref).rejects.toMatchObject({ code: 'work_local_write' })
    }
    await expect(workModule({ answer: failing('rejected') }).execute({ command: 'work get', flags: {}, args: ['5f0c0c0e-0000-4000-8000-000000000001'], cwd: '/' }, context)).rejects.toMatchObject({ code: WORK_NOT_FOUND })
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

// ---- LIFE-901 — 연결·작업 링크·이력·부모·배치·거르기·쓰기 id (실제 CLI · 격리 런타임) ----

const refuse = async ({ data, args, code }: { data: string; args: string[]; code: string }) => {
  const run = await corral(data, 'work', ...args, '--json')
  expect(run.code, args.join(' ')).toBe(1)
  const body = jsonOf(run)
  expect(body, args.join(' ')).toMatchObject({ ok: false, error: { code }, _meta: { outcome: 'not_started' } })
  return body
}
type HistoryRow = { field: string; from: string | null; to: string | null; writeId: string | null }
const historyOf = async (data: string, ref: string): Promise<HistoryRow[]> => {
  const result = JSON.parse(JSON.stringify(await ok(data, 'work', 'history', ref)))
  expect(result.op).toBe('listHistory')
  return result.entries.map((entry: HistoryRow) => ({ field: entry.field, from: entry.from, to: entry.to, writeId: entry.writeId }))
}
const relationsOf = async (data: string, ref: string): Promise<{ id: string; kind: string; key: string }[]> => {
  const item = JSON.parse(JSON.stringify(await ok(data, 'work', 'get', ref))).item
  return item.relations.map((relation: { id: string; kind: string; other: { key: string } }) => ({ id: relation.id, kind: relation.kind, key: relation.other.key }))
}
const keysOf = (result: unknown): string[] => JSON.parse(JSON.stringify(result)).items.map((item: { key: string }) => item.key)

describe('LIFE-901 C1 연결 — CLI work relate · unrelate', () => {
  it('ⓐ~ⓕ 5종 만들기·양쪽 보임·양쪽 이력 · 중복·거울·자기·없는 상대 거절 · 지우기 · 없는/남의 연결 id 거절', async () => {
    const data = userData()
    const space = seed({ data, count: 3 })
    await runtimeOn(data)
    const kinds = ['is_blocked_by', 'blocks', 'duplicates', 'is_duplicated_by', 'relates_to']
    for (const kind of kinds) expect(await ok(data, 'work', 'relate', 'DEMO-1', '--relation', kind, '--other', 'DEMO-2')).toMatchObject({ op: 'addRelation', relation: { kind, other: { key: 'DEMO-2' } } })
    expect((await relationsOf(data, 'DEMO-1')).map(({ kind, key }) => [kind, key])).toEqual([['is_blocked_by', 'DEMO-2'], ['blocks', 'DEMO-2'], ['duplicates', 'DEMO-2'], ['is_duplicated_by', 'DEMO-2'], ['relates_to', 'DEMO-2']])
    expect((await relationsOf(data, 'DEMO-2')).map(({ kind, key }) => [kind, key])).toEqual([['blocks', 'DEMO-1'], ['is_blocked_by', 'DEMO-1'], ['is_duplicated_by', 'DEMO-1'], ['duplicates', 'DEMO-1'], ['relates_to', 'DEMO-1']])
    expect((await historyOf(data, 'DEMO-1')).map((row) => [row.field, row.from, row.to])).toEqual([['relation', null, 'is_blocked_by DEMO-2'], ['relation', null, 'blocks DEMO-2'], ['relation', null, 'duplicates DEMO-2'], ['relation', null, 'is_duplicated_by DEMO-2'], ['relation', null, 'relates_to DEMO-2']])
    expect((await historyOf(data, 'DEMO-2')).map((row) => row.to)).toEqual(['blocks DEMO-1', 'is_blocked_by DEMO-1', 'is_duplicated_by DEMO-1', 'duplicates DEMO-1', 'relates_to DEMO-1'])

    // ⓒ 같은 연결·거울 · ⓓ 자기 자신·없는 상대 — 저장 0.
    await refuse({ data, args: ['relate', 'DEMO-1', '--relation', 'blocks', '--other', 'DEMO-2'], code: 'work_rejected' })
    await refuse({ data, args: ['relate', 'DEMO-2', '--relation', 'is_blocked_by', '--other', 'DEMO-1'], code: 'work_rejected' })
    await refuse({ data, args: ['relate', 'DEMO-2', '--relation', 'relates_to', '--other', 'DEMO-1'], code: 'work_rejected' })
    await refuse({ data, args: ['relate', 'DEMO-1', '--relation', 'relates_to', '--other', 'DEMO-1'], code: 'work_rejected' })
    await refuse({ data, args: ['relate', 'DEMO-1', '--relation', 'relates_to', '--other', 'DEMO-404'], code: WORK_NOT_FOUND })
    await refuse({ data, args: ['relate', 'DEMO-1', '--relation', 'causes', '--other', 'DEMO-2'], code: 'invalid_argument' })
    expect(await historyOf(data, 'DEMO-1')).toHaveLength(5)
    expect(await relationsOf(data, 'DEMO-2')).toHaveLength(5)

    // ⓔ 지우기 — 양쪽에서 사라지고 양쪽 이력.
    const relates = (await relationsOf(data, 'DEMO-1')).find((relation) => relation.kind === 'relates_to')
    expect(await ok(data, 'work', 'unrelate', 'DEMO-1', '--relation-id', relates?.id ?? '')).toEqual({ op: 'removeRelation', relationId: relates?.id })
    expect((await relationsOf(data, 'DEMO-1')).map((relation) => relation.kind)).not.toContain('relates_to')
    expect((await relationsOf(data, 'DEMO-2')).map((relation) => relation.kind)).not.toContain('relates_to')
    expect((await historyOf(data, 'DEMO-1')).at(-1)).toMatchObject({ field: 'relation', from: 'relates_to DEMO-2', to: null })
    expect((await historyOf(data, 'DEMO-2')).at(-1)).toMatchObject({ field: 'relation', from: 'relates_to DEMO-1', to: null })

    // ⓕ 없는 연결 id · 다른 일감의 연결 id — 저장 0.
    const other = JSON.parse(JSON.stringify(await ok(data, 'work', 'relate', 'DEMO-2', '--relation', 'relates_to', '--other', 'DEMO-3'))).relation.id
    await refuse({ data, args: ['unrelate', 'DEMO-1', '--relation-id', 'no-such-relation'], code: 'work_rejected' })
    await refuse({ data, args: ['unrelate', 'DEMO-1', '--relation-id', other], code: 'work_rejected' })
    await refuse({ data, args: ['unrelate', 'DEMO-1'], code: 'invalid_argument' })
    expect(await relationsOf(data, 'DEMO-3')).toEqual([{ id: other, kind: 'relates_to', key: 'DEMO-2' }])
    expect(await historyOf(data, 'DEMO-1')).toHaveLength(6)
    expect(space.length).toBeGreaterThan(0)
  }, 120_000)
})

describe('LIFE-901 C2 작업 링크 — CLI work link-add · link-remove · links', () => {
  it('ⓐ~ⓓ 4종 추가·목록·get · 같은 링크 한 행(repo 만 새 값) · 값으로 제거·없는 링크 제거는 오류 없음 · 다른 machine 은 남는다', async () => {
    const data = userData()
    seed({ data, count: 1 })
    await runtimeOn(data)
    const add = (...flags: string[]) => ok(data, 'work', 'link-add', 'DEMO-1', '--machine', 'Mac One', ...flags)
    await add('--worktree', '/work/tree', '--repo-root', '/work/repo')
    await add('--branch', 'feature/a', '--repo', 'first')
    await add('--pr', 'https://example.com/pr/1', '--state', 'open')
    expect(await add('--session', 'session-1', '--agent', 'claude')).toMatchObject({ op: 'saveWorkLink', workLinks: [{}, {}, {}, {}] })
    const links = JSON.parse(JSON.stringify(await ok(data, 'work', 'links', 'DEMO-1')))
    expect(links.op).toBe('listWorkLinks')
    expect(links.workLinks.map((row: { link: unknown; machine: string; repo: string | null }) => [row.link, row.machine, row.repo])).toEqual([
      [{ kind: 'worktree', path: '/work/tree', repoRoot: '/work/repo' }, 'Mac One', null],
      [{ kind: 'branch', name: 'feature/a', repoRoot: null }, 'Mac One', 'first'],
      [{ kind: 'pull_request', url: 'https://example.com/pr/1', state: 'open' }, 'Mac One', null],
      [{ kind: 'agent_session', sessionId: 'session-1', agent: 'claude' }, 'Mac One', null],
    ])
    expect(itemOf(await ok(data, 'work', 'get', 'DEMO-1'))).toMatchObject({ version: '1' })
    expect(JSON.parse(JSON.stringify(await ok(data, 'work', 'get', 'DEMO-1'))).item.workLinks).toEqual(links.workLinks)

    // ⓑ 같은 링크 다시 — 한 행, repo 만 새 값.
    const again = JSON.parse(JSON.stringify(await add('--branch', 'feature/a', '--repo', 'second'))).workLinks
    expect(again).toHaveLength(4)
    expect(again[1]).toMatchObject({ link: { name: 'feature/a' }, repo: 'second', createdAt: links.workLinks[1].createdAt })

    // ⓒ 값으로 제거 · 없는 링크 제거.
    expect(JSON.parse(JSON.stringify(await ok(data, 'work', 'link-remove', 'DEMO-1', '--machine', 'Mac One', '--branch', 'feature/a'))).workLinks).toHaveLength(3)
    expect(JSON.parse(JSON.stringify(await ok(data, 'work', 'link-remove', 'DEMO-1', '--machine', 'Mac One', '--branch', 'feature/a'))).workLinks).toHaveLength(3)
    // r1 G — 지우기는 부가 값을 검사하지 않는다(짝 아닌·잘못된 부가 값도 무시하고 값으로 찾는다).
    await add('--branch', 'feature/b')
    expect(JSON.parse(JSON.stringify(await ok(data, 'work', 'link-remove', 'DEMO-1', '--machine', 'Mac One', '--branch', 'feature/b', '--state', 'draft', '--agent', 'x'))).workLinks).toHaveLength(3)

    // ⓓ 다른 machine 의 같은 경로는 지우지 않는다.
    await ok(data, 'work', 'link-add', 'DEMO-1', '--machine', 'Mac Two', '--worktree', '/work/tree')
    const left = JSON.parse(JSON.stringify(await ok(data, 'work', 'link-remove', 'DEMO-1', '--machine', 'Mac One', '--worktree', '/work/tree'))).workLinks
    expect(left.map((row: { link: { kind: string }; machine: string }) => [row.link.kind, row.machine])).toEqual([['pull_request', 'Mac One'], ['agent_session', 'Mac One'], ['worktree', 'Mac Two']])
    // r2 N ⓑ — 잘못된 부가 값(--state draft)을 줘도 값으로 찾아 지운다(부가 값은 링크에 싣지 않는다).
    const afterPr = JSON.parse(JSON.stringify(await ok(data, 'work', 'link-remove', 'DEMO-1', '--machine', 'Mac One', '--pr', 'https://example.com/pr/1', '--state', 'draft'))).workLinks
    expect(afterPr.map((row: { link: { kind: string }; machine: string }) => [row.link.kind, row.machine])).toEqual([['agent_session', 'Mac One'], ['worktree', 'Mac Two']])
  }, 120_000)

  it('ⓔ machine 생략 = 앱이 남긴 work-machine.json 값 — 앱이 같은 값으로 남긴 행과 한 행', async () => {
    const data = userData()
    seed({ data, count: 1 })
    // 앱(main)이 쓰는 파일 모양 그대로 심고, 앱이 그 이름으로 남긴 링크 행을 저장소에 미리 넣는다.
    fs.writeFileSync(path.join(data, 'work-machine.json'), `${JSON.stringify({ version: 1, machine: '  Test Mac  ' })}\n`)
    const opened = openLocalDb({ file: path.join(data, LOCAL_DB_FILE) })
    const store = new LocalWorkStore({ db: opened.db, deviceId: opened.deviceId })
    const found = store.answer({ call: { op: 'findByKey', key: 'DEMO-1' }, writeId: null })
    const itemId = found.ok && found.result.op === 'findByKey' ? found.result.item?.id ?? '' : ''
    expect(store.answer({ call: { op: 'saveWorkLink', itemId, link: { kind: 'worktree', path: '/app/tree', repoRoot: null }, machine: 'Test Mac', repo: 'by-app' }, writeId: null }).ok).toBe(true)
    opened.db.close()
    await runtimeOn(data)
    const rows = JSON.parse(JSON.stringify(await ok(data, 'work', 'link-add', 'DEMO-1', '--worktree', '/app/tree', '--repo', 'by-cli'))).workLinks
    expect(rows.map((row: { machine: string; repo: string }) => [row.machine, row.repo])).toEqual([['Test Mac', 'by-cli']])
    const removed = JSON.parse(JSON.stringify(await ok(data, 'work', 'link-remove', 'DEMO-1', '--worktree', '/app/tree'))).workLinks
    expect(removed).toEqual([])
  }, 60_000)

  it('ⓕ work-machine.json 이 없거나 깨졌고 --machine 도 없으면 invalid_argument · 저장 0 · 파일을 만들지 않는다', async () => {
    const data = userData()
    seed({ data, count: 1 })
    await runtimeOn(data)
    const file = path.join(data, 'work-machine.json')
    const body = await refuse({ data, args: ['link-add', 'DEMO-1', '--branch', 'feature/x'], code: 'invalid_argument' })
    expect(body.error?.message).toMatch(/--machine/)
    expect(fs.existsSync(file)).toBe(false)
    for (const broken of ['{ not json', JSON.stringify({ version: 2, machine: 'Test Mac' }), JSON.stringify({ version: 1, machine: '   ' }), JSON.stringify({ version: 1 })]) {
      fs.writeFileSync(file, broken)
      await refuse({ data, args: ['link-add', 'DEMO-1', '--branch', 'feature/x'], code: 'invalid_argument' })
      await refuse({ data, args: ['link-remove', 'DEMO-1', '--branch', 'feature/x'], code: 'invalid_argument' })
      expect(fs.readFileSync(file, 'utf8')).toBe(broken)
    }
    expect(JSON.parse(JSON.stringify(await ok(data, 'work', 'links', 'DEMO-1'))).workLinks).toEqual([])
  }, 90_000)

  it('ⓖ 잘못된 링크 — 종류 없음·둘·빈 핵심 값·http(s) 아닌 PR·짝 아닌 부가 값·잘못된 state → 거절 · 저장 0', async () => {
    const data = userData()
    seed({ data, count: 1 })
    await runtimeOn(data)
    const cases: [string[], string][] = [
      [['--machine', 'M'], 'invalid_argument'],
      [['--machine', 'M', '--branch', 'a', '--pr', 'https://example.com/1'], 'invalid_argument'],
      [['--machine', 'M', '--pr', 'ftp://example.com/1'], 'invalid_argument'],
      [['--machine', 'M', '--pr', 'example.com/1'], 'invalid_argument'],
      [['--machine', 'M', '--branch', 'a', '--state', 'open'], 'invalid_argument'],
      [['--machine', 'M', '--pr', 'https://example.com/1', '--state', 'draft'], 'invalid_argument'],
      [['--machine', 'M', '--worktree', '/t', '--agent', 'x'], 'invalid_argument'],
      [['--machine', '   ', '--branch', 'a'], 'invalid_argument'],
      [['--machine', 'M', '--branch', ''], 'work_invalid_request'],
      // r2 M — machine 상한 100자(life-assistant·앱과 같다).
      [['--machine', 'm'.repeat(101), '--branch', 'a'], 'invalid_argument'],
    ]
    for (const [flags, code] of cases) await refuse({ data, args: ['link-add', 'DEMO-1', ...flags], code })
    expect(JSON.parse(JSON.stringify(await ok(data, 'work', 'links', 'DEMO-1'))).workLinks).toEqual([])
    expect(JSON.parse(JSON.stringify(await ok(data, 'work', 'link-add', 'DEMO-1', '--machine', 'm'.repeat(100), '--branch', 'a'))).workLinks).toMatchObject([{ machine: 'm'.repeat(100) }])
    // r3 U — trim 뒤 길이(앞 공백 1 + 100자 = 통과, 뗀 값으로 저장) · 제어 문자 거절(LA parseOptionalText 와 같다).
    expect(JSON.parse(JSON.stringify(await ok(data, 'work', 'link-add', 'DEMO-1', '--machine', ` ${'n'.repeat(100)}`, '--branch', 'b'))).workLinks.at(-1)).toMatchObject({ machine: 'n'.repeat(100) })
    for (const machine of ['Mac\nName', 'Mac\tName', 'Mac\u007fName']) {
      await refuse({ data, args: ['link-add', 'DEMO-1', '--machine', machine, '--branch', 'c'], code: 'invalid_argument' })
      await refuse({ data, args: ['link-remove', 'DEMO-1', '--machine', machine, '--branch', 'a'], code: 'invalid_argument' })
    }
    expect(JSON.parse(JSON.stringify(await ok(data, 'work', 'links', 'DEMO-1'))).workLinks).toHaveLength(2)
    // r4 V — 뗀 값 100자 이하·원문 513자 이상(앞뒤 공백)도 통과하고 뗀 값으로 저장된다.
    const padded = `${' '.repeat(300)}${'p'.repeat(100)}${' '.repeat(113)}`
    expect(padded.length).toBe(513)
    expect(JSON.parse(JSON.stringify(await ok(data, 'work', 'link-add', 'DEMO-1', '--machine', padded, '--branch', 'd'))).workLinks.at(-1)).toMatchObject({ link: { name: 'd' }, machine: 'p'.repeat(100) })
  }, 90_000)
})

describe('LIFE-901 C3 이력 — CLI work history', () => {
  it('상태·제목·부모·배치·연결 쓰기 뒤 그 순서(오래된 것부터)로 field·from·to · 없는 일감 not_found', async () => {
    const data = userData()
    const space = seed({ data })
    await runtimeOn(data)
    await ok(data, 'work', 'create', '--space', space, '--kind', 'epic', '--title', 'Parent epic')
    await ok(data, 'work', 'create', '--space', space, '--title', 'Subject')
    await ok(data, 'work', 'create', '--space', space, '--title', 'Other')
    await ok(data, 'work', 'status', 'DEMO-2', '--to-category', 'done')
    await ok(data, 'work', 'update', 'DEMO-2', '--title', 'Subject renamed')
    await ok(data, 'work', 'parent', 'DEMO-2', '--to', 'DEMO-1')
    await ok(data, 'work', 'placement', 'DEMO-2', '--to', 'backlog')
    await ok(data, 'work', 'relate', 'DEMO-2', '--relation', 'blocks', '--other', 'DEMO-3')
    expect(await historyOf(data, 'DEMO-2')).toEqual([
      { field: 'status', from: '할 일', to: '완료', writeId: null },
      { field: 'title', from: 'Subject', to: 'Subject renamed', writeId: null },
      { field: 'parent', from: null, to: 'DEMO-1', writeId: null },
      { field: 'placement', from: 'board', to: 'backlog', writeId: null },
      { field: 'relation', from: null, to: 'blocks DEMO-3', writeId: null },
    ])
    await refuse({ data, args: ['history', 'DEMO-404'], code: WORK_NOT_FOUND })
    await refuse({ data, args: ['history', 'not-a-real-id'], code: WORK_NOT_FOUND })
  }, 90_000)
})

describe('LIFE-901 C4·C5 부모 · 배치 — CLI work parent · placement', () => {
  it('C4 ⓐ 키·id 로 지정 + 이력 ⓑ none 으로 떼기 ⓒ 순환 ⓓ 종류 규칙 ⓔ 다른 스페이스 ⓕ 낡은 판 ⓖ 같은 부모 = 판 그대로', async () => {
    const data = userData()
    const space = seed({ data })
    seed({ data, prefix: 'OTHER', count: 1 })
    await runtimeOn(data)
    const epic = itemOf(await ok(data, 'work', 'create', '--space', space, '--kind', 'epic', '--title', 'Epic'))
    await ok(data, 'work', 'create', '--space', space, '--kind', 'checkpoint', '--title', 'Checkpoint')
    await ok(data, 'work', 'create', '--space', space, '--kind', 'task', '--title', 'Task')
    await ok(data, 'work', 'create', '--space', space, '--kind', 'epic', '--title', 'Epic two')

    expect(itemOf(await ok(data, 'work', 'parent', 'DEMO-2', '--to', 'DEMO-1'))).toMatchObject({ key: 'DEMO-2', parentId: epic.id, version: '2' })
    const checkpoint = itemOf(await ok(data, 'work', 'parent', 'DEMO-3', '--to', itemOf(await ok(data, 'work', 'get', 'DEMO-2')).id))
    expect(checkpoint).toMatchObject({ key: 'DEMO-3', version: '2' })
    expect(await historyOf(data, 'DEMO-3')).toEqual([{ field: 'parent', from: null, to: 'DEMO-2', writeId: null }])

    // ⓖ 같은 부모로 다시 — 판 그대로.
    expect(itemOf(await ok(data, 'work', 'parent', 'DEMO-3', '--to', 'demo-2'))).toMatchObject({ version: '2' })
    // ⓒ 순환 · ⓓ 종류 규칙 · ⓔ 다른 스페이스 · 자기 자신 · 없는 부모.
    expect((await refuse({ data, args: ['parent', 'DEMO-2', '--to', 'DEMO-3'], code: 'work_rejected' })).error?.message).toMatch(/순환/)
    expect((await refuse({ data, args: ['parent', 'DEMO-4', '--to', 'DEMO-3'], code: 'work_rejected' })).error?.message).toMatch(/종류/)
    await refuse({ data, args: ['parent', 'DEMO-3', '--to', 'OTHER-1'], code: 'work_rejected' })
    await refuse({ data, args: ['parent', 'DEMO-3', '--to', 'DEMO-3'], code: 'work_rejected' })
    await refuse({ data, args: ['parent', 'DEMO-3', '--to', 'DEMO-404'], code: WORK_NOT_FOUND })
    await refuse({ data, args: ['parent', 'DEMO-3'], code: 'invalid_argument' })
    // ⓕ 낡은 판 — 충돌 + 지금 값.
    const stale = await refuse({ data, args: ['parent', 'DEMO-3', '--to', 'none', '--if-version', '1'], code: 'work_conflict' })
    expect(stale.error?.resources).toMatchObject({ current: { key: 'DEMO-3', version: '2' } })
    expect(await historyOf(data, 'DEMO-3')).toHaveLength(1)
    // ⓑ 떼기.
    // r2 N ⓒ — 떼기 표기는 대소문자 무시(NONE).
    expect(itemOf(await ok(data, 'work', 'parent', 'DEMO-3', '--to', 'NONE', '--if-version', '2'))).toMatchObject({ parentId: null, version: '3' })
    expect((await historyOf(data, 'DEMO-3')).at(-1)).toEqual({ field: 'parent', from: 'DEMO-2', to: null, writeId: null })
  }, 120_000)

  it('C5 board ↔ backlog · 이력 placement · 같은 값 = 판 그대로 · 낡은 판 = 충돌', async () => {
    const data = userData()
    seed({ data, count: 1 })
    await runtimeOn(data)
    expect(JSON.parse(JSON.stringify(await ok(data, 'work', 'placement', 'DEMO-1', '--to', 'backlog')))).toMatchObject({ op: 'setPlacement', item: { placement: 'backlog', version: '2' } })
    expect(JSON.parse(JSON.stringify(await ok(data, 'work', 'placement', 'DEMO-1', '--to', 'backlog')))).toMatchObject({ item: { placement: 'backlog', version: '2' } })
    await refuse({ data, args: ['placement', 'DEMO-1', '--to', 'board', '--if-version', '1'], code: 'work_conflict' })
    await refuse({ data, args: ['placement', 'DEMO-1', '--to', 'shelf'], code: 'invalid_argument' })
    expect(JSON.parse(JSON.stringify(await ok(data, 'work', 'placement', 'DEMO-1', '--to', 'board', '--if-version', '2')))).toMatchObject({ item: { placement: 'board', version: '3' } })
    expect(await historyOf(data, 'DEMO-1')).toEqual([
      { field: 'placement', from: 'board', to: 'backlog', writeId: null },
      { field: 'placement', from: 'backlog', to: 'board', writeId: null },
    ])
  }, 60_000)
})

describe('LIFE-901 C7 목록 거르기·검색 — CLI work list', () => {
  it('ⓐ~ⓗ 필터 6종·조합 · 자손 · 검색 · 거른 결과 쪽 나눔 · parent+root 거절 · 필터 없는 목록은 그대로', async () => {
    const data = userData()
    const space = seedTree({ data })
    await runtimeOn(data)
    const list = async (...flags: string[]) => keysOf(await ok(data, 'work', 'list', '--space', space, ...flags))
    const even = keyRange({ from: 8, to: 160, step: 2 })
    // ⓐ 하나씩.
    expect(await list('--kind', 'epic')).toEqual(['DEMO-1', 'DEMO-6'])
    expect(await list('--kind', 'bug')).toEqual(['DEMO-3', 'DEMO-7'])
    expect(await list('--parent', 'DEMO-2')).toEqual(['DEMO-3', 'DEMO-5'])
    expect(await list('--category', 'in_progress')).toEqual(['DEMO-5', ...keyRange({ from: 61, to: 100 })])
    expect(await list('--placement', 'backlog')).toEqual(['DEMO-3', ...even])
    // ⓑ 자손 — 깊이 3, 루트 제외.
    expect(await list('--root', 'DEMO-1')).toEqual(['DEMO-2', 'DEMO-3', 'DEMO-4', 'DEMO-5'])
    // ⓒ 검색 — 제목(대소문자 무시)·본문만·키.
    expect(await list('--query', 'ALPHA')).toEqual(['DEMO-2'])
    expect(await list('--query', 'needle-WORD')).toEqual(['DEMO-3'])
    expect(await list('--query', 'demo-15')).toEqual(['DEMO-15', ...keyRange({ from: 150, to: 159 })])
    // ⓐ 두 개 조합(AND).
    expect(await list('--root', 'DEMO-1', '--category', 'done')).toEqual(['DEMO-4'])
    expect(await list('--kind', 'task', '--category', 'todo')).toEqual(keyRange({ from: 8, to: 60 }))
    expect(await list('--kind', 'bug', '--placement', 'board')).toEqual(['DEMO-7'])
    // ⓓ 거른 결과 100건 넘김 — 이어 받은 합이 기대 집합, 겹침·빠짐 0.
    const first = JSON.parse(JSON.stringify(await ok(data, 'work', 'list', '--space', space, '--kind', 'task')))
    expect(first.items).toHaveLength(100)
    expect(typeof first.nextCursor).toBe('string')
    const second = JSON.parse(JSON.stringify(await ok(data, 'work', 'list', '--space', space, '--kind', 'task', '--cursor', first.nextCursor)))
    expect(second.nextCursor).toBeNull()
    expect([...keysOf(first), ...keysOf(second)]).toEqual(['DEMO-4', 'DEMO-5', ...keyRange({ from: 8, to: 160 })])
    // ⓔ parent + root · ⓗ 없는 부모·루트.
    await refuse({ data, args: ['list', '--space', space, '--parent', 'DEMO-1', '--root', 'DEMO-1'], code: 'invalid_argument' })
    await refuse({ data, args: ['list', '--space', space, '--parent', 'DEMO-404'], code: WORK_NOT_FOUND })
    await refuse({ data, args: ['list', '--space', space, '--root', 'DEMO-404'], code: WORK_NOT_FOUND })
    await refuse({ data, args: ['list', '--space', space, '--category', 'later'], code: 'invalid_argument' })
    await refuse({ data, args: ['list', '--space', space, '--limit', '10'], code: 'invalid_argument' })
    // r1 F — 빈 거르기 값은 연결 전 거절(MCP minLength 1 과 같다).
    for (const name of ['--kind', '--parent', '--root', '--query']) await refuse({ data, args: ['list', '--space', space, name, ''], code: 'invalid_argument' })
    // ⓖ 필터 없는 목록 — 지금 모양(첫 쪽 1..100, 본문·연결 없음, 커서 rank|id).
    const plain = JSON.parse(JSON.stringify(await ok(data, 'work', 'list', '--space', space)))
    expect(keysOf(plain)).toEqual(keyRange({ from: 1, to: 100 }))
    expect(plain.items[2]).toMatchObject({ key: 'DEMO-3', body: null, relations: null, workLinks: [], placement: 'backlog' })
    expect(plain.nextCursor).toBe(`${plain.items[99].rank}|${plain.items[99].id}`)
    expect(Object.keys(plain)).toEqual(['op', 'items', 'nextCursor', 'truncated'])
  }, 120_000)
})

describe('LIFE-901 C8 쓰기 id — CLI --write-id', () => {
  it('ⓐ 쓰기 명령의 --write-id 가 그 쓰기의 이력 행 전부에(연결은 양쪽) ⓑ 안 주면 null ⓒ 모양 밖은 invalid_argument · 저장 0', async () => {
    const data = userData()
    const space = seed({ data })
    await runtimeOn(data)
    await ok(data, 'work', 'create', '--space', space, '--kind', 'epic', '--title', 'Epic')
    await ok(data, 'work', 'create', '--space', space, '--title', 'Child', '--parent', 'DEMO-1', '--write-id', 'w-create')
    await ok(data, 'work', 'create', '--space', space, '--title', 'Loose')
    await ok(data, 'work', 'update', 'DEMO-2', '--title', 'Child 2', '--priority', 'high', '--write-id', 'w_update')
    await ok(data, 'work', 'status', 'DEMO-2', '--to-category', 'in_progress', '--write-id', 'W-STATUS')
    await ok(data, 'work', 'placement', 'DEMO-2', '--to', 'backlog', '--write-id', 'w-place')
    await ok(data, 'work', 'parent', 'DEMO-2', '--to', 'none', '--write-id', 'w-parent')
    const relation = JSON.parse(JSON.stringify(await ok(data, 'work', 'relate', 'DEMO-2', '--relation', 'relates_to', '--other', 'DEMO-3', '--write-id', 'w-relate'))).relation.id
    await ok(data, 'work', 'unrelate', 'DEMO-2', '--relation-id', relation, '--write-id', 'w-unrelate')
    await ok(data, 'work', 'update', 'DEMO-2', '--title', 'No id')
    expect((await historyOf(data, 'DEMO-1')).map((row) => [row.field, row.writeId])).toEqual([['child', 'w-create']])
    expect((await historyOf(data, 'DEMO-2')).map((row) => [row.field, row.writeId])).toEqual([
      ['title', 'w_update'], ['priority', 'w_update'], ['status', 'W-STATUS'], ['placement', 'w-place'], ['parent', 'w-parent'], ['relation', 'w-relate'], ['relation', 'w-unrelate'], ['title', null],
    ])
    expect((await historyOf(data, 'DEMO-3')).map((row) => [row.field, row.writeId])).toEqual([['relation', 'w-relate'], ['relation', 'w-unrelate']])
    const before = itemOf(await ok(data, 'work', 'get', 'DEMO-3'))
    for (const bad of ['x'.repeat(65), 'has space', 'a/b', '']) {
      await refuse({ data, args: ['update', 'DEMO-3', '--title', 'Bad', '--write-id', bad], code: 'invalid_argument' })
      await refuse({ data, args: ['relate', 'DEMO-3', '--relation', 'blocks', '--other', 'DEMO-1', '--write-id', bad], code: 'invalid_argument' })
    }
    expect(itemOf(await ok(data, 'work', 'get', 'DEMO-3'))).toEqual(before)
    expect(await historyOf(data, 'DEMO-3')).toHaveLength(2)
    expect(itemOf(await ok(data, 'work', 'update', 'DEMO-3', '--title', 'Max id', '--write-id', 'x'.repeat(64)))).toMatchObject({ title: 'Max id' })
  }, 120_000)
})
