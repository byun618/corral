// CORR-32 C1·C2·R1 — 로컬 저장소 변경 신호. 실서버(`startRuntime`)에 시드한 저장소로 잰다.
// C1: 쓰기 연산 목록(`WRITES`)을 코드에서 읽어 연산마다 성공 1번 → 신호 1, 실패 1번 → 신호 0. 연산이 늘면 표에 없는 연산이 실패로 난다.
// C2: 같은 런타임에 ① in-process `invoke`(데스크톱) ② 실제 소켓 CLI `corral work …` ③ 실제 `corral mcp` 도구 호출 — 각각 쓰기 1건 → 신호 1건, 길 표시가 갈린다.
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startRuntime } from '../server.js'
import { LOCAL_WORK_COMMAND, type LocalWorkChange } from '../../shared/local-work.js'
import type { WorkCall, WorkResult } from '../../shared/work.js'
import type { RpcResponse } from '../contracts.js'
import { seedTree } from '../work/fixture.js'
import { runCorral, startCorral } from '../work/spawn-cli.js'
import { WRITES, localWorkModule, type LocalReply } from './index.js'
import type { LocalOutcome } from './store.js'
import { localCall, request, socketPath } from '../transport.js'
import { isRecord } from '../../shared/json.js'

/** 런타임 답 모양 — 시험 쪽 좁히기(값을 단언하지 않는다). */
function isReply(value: unknown): value is LocalReply {
  return isRecord(value) && isRecord(value.outcome) && typeof value.outcome.ok === 'boolean'
}

const env = { ...process.env }
const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
  process.env = { ...env }
})

function userData(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'c32l-'))
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
  delete process.env.CORRAL_RUNTIME_SOCKET
  delete process.env.CORRAL_SESSION
  delete process.env.CORRAL_BACKEND_SOCKET
  process.env.CORRAL_REGISTRY = path.join(root, 'repos.json')
  return root
}

/** 시드한 저장소 위의 실서버 — 받은 신호를 모은다. */
async function seeded({ listener }: { listener?: (change: LocalWorkChange) => void } = {}) {
  const data = userData()
  const spaceKey = seedTree({ data })
  const changes: LocalWorkChange[] = []
  const runtime = await startRuntime({ userData: data, onLocalWorkChange: (change) => { changes.push(change); listener?.(change) } })
  cleanups.push(() => runtime.close())
  const send = async (call: WorkCall): Promise<LocalOutcome> => {
    const response: RpcResponse = await runtime.invoke({ command: LOCAL_WORK_COMMAND, flags: {}, args: [], cwd: os.tmpdir(), stdin: JSON.stringify({ call, writeId: null }) })
    if (!response.ok || !isReply(response.result)) throw new Error(`${response.error?.code}: ${response.error?.message}`)
    return response.result.outcome
  }
  const byKey = async (key: string) => {
    const found = await send({ op: 'findByKey', key })
    if (!found.ok || found.result.op !== 'findByKey' || found.result.item === null) throw new Error(`no ${key}`)
    return found.result.item
  }
  return { data, spaceKey, runtime, changes, send, byKey }
}

type Kit = Awaited<ReturnType<typeof seeded>>
/** 연산마다 성공 하나 · 실패 하나(연산에 맞는 것). 순서대로 돈다 — 뒤 칸은 앞 칸이 만든 것(관계·코멘트·스페이스)을 쓴다. */
type Case = { ok: (kit: Kit, made: Map<string, string>) => Promise<WorkCall>; fail: (kit: Kit, made: Map<string, string>) => Promise<WorkCall>; remember?: (result: WorkResult, made: Map<string, string>) => void }
const link = { kind: 'branch' as const, name: 'feature/live', repoRoot: null }
const CASES: [WorkCall['op'], Case][] = [
  ['changeStatus', { ok: async (k) => ({ op: 'changeStatus', itemId: (await k.byKey('DEMO-5')).id, statusKey: 'done', ifVersion: null, resolution: null }),
    fail: async (k) => ({ op: 'changeStatus', itemId: (await k.byKey('DEMO-5')).id, statusKey: 'todo', ifVersion: '0', resolution: null }) }],
  ['updateItem', { ok: async (k) => ({ op: 'updateItem', itemId: (await k.byKey('DEMO-8')).id, fields: { title: 'Bulk 8 renamed' }, ifVersion: null }),
    fail: async () => ({ op: 'updateItem', itemId: 'no-such-item', fields: { title: 'x' }, ifVersion: null }) }],
  ['createItem', { ok: async (k) => ({ op: 'createItem', spaceKey: k.spaceKey, parentId: null, kindKey: 'task', title: 'Made outside' }),
    fail: async () => ({ op: 'createItem', spaceKey: 'no-such-space', parentId: null, kindKey: 'task', title: 'x' }) }],
  ['setPlacement', { ok: async (k) => ({ op: 'setPlacement', itemId: (await k.byKey('DEMO-10')).id, placement: 'board', ifVersion: null }),
    fail: async () => ({ op: 'setPlacement', itemId: 'no-such-item', placement: 'board', ifVersion: null }) }],
  ['setParent', { ok: async (k) => ({ op: 'setParent', itemId: (await k.byKey('DEMO-9')).id, spaceKey: k.spaceKey, parentId: (await k.byKey('DEMO-2')).id, ifVersion: null }),
    fail: async (k) => ({ op: 'setParent', itemId: (await k.byKey('DEMO-9')).id, spaceKey: k.spaceKey, parentId: null, ifVersion: '0' }) }],
  ['changeKind', { ok: async (k) => ({ op: 'changeKind', itemId: (await k.byKey('DEMO-11')).id, kindKey: 'bug', ifVersion: null }),
    fail: async () => ({ op: 'changeKind', itemId: 'no-such-item', kindKey: 'bug', ifVersion: null }) }],
  ['reorder', { ok: async (k) => ({ op: 'reorder', itemId: (await k.byKey('DEMO-12')).id, afterId: (await k.byKey('DEMO-13')).id }),
    fail: async () => ({ op: 'reorder', itemId: 'no-such-item', afterId: null }) }],
  ['addRelation', { ok: async (k) => ({ op: 'addRelation', itemId: (await k.byKey('DEMO-14')).id, kind: 'blocks', otherKey: 'DEMO-15' }),
    fail: async (k) => ({ op: 'addRelation', itemId: (await k.byKey('DEMO-14')).id, kind: 'blocks', otherKey: 'DEMO-9999' }),
    remember: (result, made) => { if (result.op === 'addRelation') made.set('relation', result.relation.id) } }],
  ['removeRelation', { ok: async (k, made) => ({ op: 'removeRelation', itemId: (await k.byKey('DEMO-14')).id, relationId: made.get('relation') ?? '' }),
    fail: async (k) => ({ op: 'removeRelation', itemId: (await k.byKey('DEMO-14')).id, relationId: 'no-such-relation' }) }],
  ['addComment', { ok: async (k) => ({ op: 'addComment', itemId: (await k.byKey('DEMO-16')).id, body: 'outside comment' }),
    fail: async () => ({ op: 'addComment', itemId: 'no-such-item', body: 'x' }),
    remember: (result, made) => { if (result.op === 'addComment') made.set('comment', result.comment.id) } }],
  ['updateComment', { ok: async (k, made) => ({ op: 'updateComment', itemId: (await k.byKey('DEMO-16')).id, commentId: made.get('comment') ?? '', body: 'edited' }),
    fail: async (k) => ({ op: 'updateComment', itemId: (await k.byKey('DEMO-16')).id, commentId: 'no-such-comment', body: 'x' }) }],
  ['deleteComment', { ok: async (k, made) => ({ op: 'deleteComment', itemId: (await k.byKey('DEMO-16')).id, commentId: made.get('comment') ?? '' }),
    fail: async (k) => ({ op: 'deleteComment', itemId: (await k.byKey('DEMO-16')).id, commentId: 'no-such-comment' }) }],
  ['saveWorkLink', { ok: async (k) => ({ op: 'saveWorkLink', itemId: (await k.byKey('DEMO-17')).id, link, machine: 'mac', repo: null }),
    fail: async () => ({ op: 'saveWorkLink', itemId: 'no-such-item', link, machine: 'mac', repo: null }) }],
  ['removeWorkLink', { ok: async (k) => ({ op: 'removeWorkLink', itemId: (await k.byKey('DEMO-17')).id, link, machine: 'mac' }),
    fail: async () => ({ op: 'removeWorkLink', itemId: 'no-such-item', link, machine: 'mac' }) }],
  ['createSpace', { ok: async () => ({ op: 'createSpace', name: 'Other', prefix: 'OTH' }),
    fail: async () => ({ op: 'createSpace', name: 'Taken', prefix: 'DEMO' }),
    remember: (result, made) => { if (result.op === 'createSpace') made.set('space', result.space.key) } }],
  ['archiveItem', { ok: async (k) => ({ op: 'archiveItem', itemId: (await k.byKey('DEMO-18')).id }),
    fail: async (k) => ({ op: 'archiveItem', itemId: (await k.byKey('DEMO-18')).id }) }],
  ['unarchiveItem', { ok: async (k) => ({ op: 'unarchiveItem', itemId: (await k.byKey('DEMO-18')).id }),
    fail: async (k) => ({ op: 'unarchiveItem', itemId: (await k.byKey('DEMO-19')).id }) }],
  ['deleteItem', { ok: async (k) => ({ op: 'deleteItem', itemId: (await k.byKey('DEMO-20')).id, confirmKey: 'DEMO-20' }),
    fail: async (k) => ({ op: 'deleteItem', itemId: (await k.byKey('DEMO-21')).id, confirmKey: 'DEMO-20' }) }],
  ['updateSpace', { ok: async (k) => ({ op: 'updateSpace', spaceKey: k.spaceKey, name: 'Renamed' }),
    fail: async () => ({ op: 'updateSpace', spaceKey: 'no-such-space', name: 'x' }) }],
  ['archiveSpace', { ok: async (_k, made) => ({ op: 'archiveSpace', spaceKey: made.get('space') ?? '' }),
    fail: async () => ({ op: 'archiveSpace', spaceKey: 'no-such-space' }) }],
  ['unarchiveSpace', { ok: async (_k, made) => ({ op: 'unarchiveSpace', spaceKey: made.get('space') ?? '' }),
    fail: async (k) => ({ op: 'unarchiveSpace', spaceKey: k.spaceKey }) }],
  ['deleteSpace', { ok: async (_k, made) => ({ op: 'deleteSpace', spaceKey: made.get('space') ?? '', confirmPrefix: 'OTH' }),
    fail: async (k) => ({ op: 'deleteSpace', spaceKey: k.spaceKey, confirmPrefix: 'NOPE' }) }],
]

describe('C1 연산 전부 — 성공 1번 = 신호 1, 실패 = 0', () => {
  it('표가 `WRITES` 와 같은 집합이다(연산이 늘면 여기서 빠진 연산이 실패로 난다)', () => {
    expect(new Set(CASES.map(([op]) => op))).toEqual(new Set(WRITES))
    expect(WRITES.size).toBe(22)
  })

  it('연산마다 성공 → 신호 1(그 연산·스페이스·작업), 실패 → 0 · 읽기 연산 → 0', async () => {
    const kit = await seeded()
    const made = new Map<string, string>()
    const rows: { op: string; okSignals: number; failSignals: number }[] = []
    for (const [op, entry] of CASES) {
      const before = kit.changes.length
      const ok = await kit.send(await entry.ok(kit, made))
      expect(ok.ok, `${op} 성공 호출`).toBe(true)
      if (ok.ok) entry.remember?.(ok.result, made)
      const okSignals = kit.changes.length - before
      const signal = kit.changes.at(-1)
      expect(signal?.op, op).toBe(op)
      expect(signal?.origin, op).toBe('app')
      // 표의 성공 입력은 실제로 무언가를 바꾼다(r1 I).
      expect(signal?.changed, op).toBe(true)
      const middle = kit.changes.length
      const failed = await kit.send(await entry.fail(kit, made))
      expect(failed.ok, `${op} 실패 호출`).toBe(false)
      rows.push({ op, okSignals, failSignals: kit.changes.length - middle })
    }
    expect(rows).toEqual(CASES.map(([op]) => ({ op, okSignals: 1, failSignals: 0 })))
    const before = kit.changes.length
    const demo5 = await kit.byKey('DEMO-5')
    for (const call of [{ op: 'listSpaces' }, { op: 'listStatuses', spaceKey: kit.spaceKey }, { op: 'listItems', spaceKey: kit.spaceKey, cursor: null }, { op: 'getItem', itemId: demo5.id },
      { op: 'findByKey', key: 'DEMO-5' }, { op: 'listChildren', itemId: demo5.id }, { op: 'listComments', itemId: demo5.id }, { op: 'listHistory', itemId: demo5.id }] satisfies WorkCall[]) await kit.send(call)
    expect(kit.changes.length - before).toBe(0)
  })

  it('신호가 싣는 것 — 스페이스·작업 키·연산, 상태면 새 상태 키, 칸 바꾸기면 칸 이름, 부모·관계 상대(related), 지운 작업은 지우기 전 키', async () => {
    const kit = await seeded()
    const demo5 = await kit.byKey('DEMO-5')
    const demo2 = await kit.byKey('DEMO-2')
    const demo3 = await kit.byKey('DEMO-3')
    await kit.send({ op: 'changeStatus', itemId: demo5.id, statusKey: 'done', ifVersion: null, resolution: null })
    await kit.send({ op: 'updateItem', itemId: demo5.id, fields: { title: 'T', priority: 'high' }, ifVersion: null })
    await kit.send({ op: 'createItem', spaceKey: kit.spaceKey, parentId: demo2.id, kindKey: 'task', title: 'child' })
    await kit.send({ op: 'setParent', itemId: demo5.id, spaceKey: kit.spaceKey, parentId: null, ifVersion: null })
    await kit.send({ op: 'addRelation', itemId: demo5.id, kind: 'relates_to', otherKey: 'DEMO-3' })
    await kit.send({ op: 'deleteItem', itemId: demo5.id, confirmKey: 'DEMO-5' })
    expect(kit.changes).toEqual([
      // 칸·상태 연산은 그 작업의 부모(DEMO-2)도 닿는다(r1 A — 부모 상세의 자식 진행 수).
      { op: 'changeStatus', origin: 'app', spaceKey: kit.spaceKey, item: { id: demo5.id, key: 'DEMO-5' }, related: [demo2.id], statusKey: 'done', fields: [], changed: true },
      { op: 'updateItem', origin: 'app', spaceKey: kit.spaceKey, item: { id: demo5.id, key: 'DEMO-5' }, related: [demo2.id], statusKey: null, fields: ['title', 'priority'], changed: true },
      { op: 'createItem', origin: 'app', spaceKey: kit.spaceKey, item: { id: expect.any(String), key: 'DEMO-161' }, related: [demo2.id], statusKey: null, fields: [], changed: true },
      { op: 'setParent', origin: 'app', spaceKey: kit.spaceKey, item: { id: demo5.id, key: 'DEMO-5' }, related: [demo2.id], statusKey: null, fields: [], changed: true },
      { op: 'addRelation', origin: 'app', spaceKey: kit.spaceKey, item: { id: demo5.id, key: 'DEMO-5' }, related: [demo3.id], statusKey: null, fields: [], changed: true },
      { op: 'deleteItem', origin: 'app', spaceKey: kit.spaceKey, item: { id: demo5.id, key: 'DEMO-5' }, related: [demo3.id], statusKey: null, fields: [], changed: true },
    ])
  })

  it('r1 I 바뀐 것 없는 성공 쓰기 — 신호는 나지만 changed: false (같은 제목·같은 상태·없는 링크 삭제) · 양성 대조: 다른 값이면 true', async () => {
    const kit = await seeded()
    const demo5 = await kit.byKey('DEMO-5')
    await kit.send({ op: 'updateItem', itemId: demo5.id, fields: { title: demo5.title }, ifVersion: null })
    await kit.send({ op: 'changeStatus', itemId: demo5.id, statusKey: demo5.statusKey, ifVersion: null, resolution: null })
    await kit.send({ op: 'removeWorkLink', itemId: demo5.id, link, machine: 'mac' })
    await kit.send({ op: 'updateItem', itemId: demo5.id, fields: { title: 'different' }, ifVersion: null })
    expect(kit.changes.map((change) => [change.op, change.changed])).toEqual([['updateItem', false], ['changeStatus', false], ['removeWorkLink', false], ['updateItem', true]])
  })

  it('r2 S 같은 본문 코멘트 수정·같은 링크 재저장·같은 이름(설명) 스페이스 수정 = changed: false · 양성 대조: 다른 값이면 true · 저장 값 그대로', async () => {
    const kit = await seeded()
    const demo5 = await kit.byKey('DEMO-5')
    const made = await kit.send({ op: 'addComment', itemId: demo5.id, body: 'same' })
    if (!made.ok || made.result.op !== 'addComment') throw new Error('addComment')
    const commentId = made.result.comment.id
    await kit.send({ op: 'saveWorkLink', itemId: demo5.id, link, machine: 'mac', repo: null })
    await kit.send({ op: 'updateSpace', spaceKey: kit.spaceKey, name: 'Renamed once', description: 'about' })
    const from = kit.changes.length
    await kit.send({ op: 'updateComment', itemId: demo5.id, commentId, body: 'same' })
    await kit.send({ op: 'saveWorkLink', itemId: demo5.id, link, machine: 'mac', repo: null })
    await kit.send({ op: 'updateSpace', spaceKey: kit.spaceKey, name: 'Renamed once', description: 'about' })
    await kit.send({ op: 'updateSpace', spaceKey: kit.spaceKey, name: 'Renamed once' })
    // 양성 대조 — 다른 값은 바뀐다(본문·repo·이름·설명 각각).
    await kit.send({ op: 'updateComment', itemId: demo5.id, commentId, body: 'other' })
    const relinked = await kit.send({ op: 'saveWorkLink', itemId: demo5.id, link, machine: 'mac', repo: 'repo-x' })
    await kit.send({ op: 'updateSpace', spaceKey: kit.spaceKey, name: 'Renamed twice' })
    await kit.send({ op: 'updateSpace', spaceKey: kit.spaceKey, description: 'about more' })
    const saved = await kit.send({ op: 'updateSpace', spaceKey: kit.spaceKey, description: null })
    expect(kit.changes.slice(from).map((change) => [change.op, change.changed])).toEqual([
      ['updateComment', false], ['saveWorkLink', false], ['updateSpace', false], ['updateSpace', false],
      ['updateComment', true], ['saveWorkLink', true], ['updateSpace', true], ['updateSpace', true], ['updateSpace', true],
    ])
    expect(saved.ok && saved.result.op === 'updateSpace' ? [saved.result.space.name, saved.result.space.description] : null).toEqual(['Renamed twice', null])
    expect(relinked.ok && relinked.result.op === 'saveWorkLink' ? relinked.result.workLinks.map((entry) => entry.repo) : null).toEqual(['repo-x'])
  })
})

describe('R1 듣는 쪽이 던져도 쓰기 결과는 그대로', () => {
  it('신호 처리기가 던져도 쓰기는 성공으로 답하고 저장된다', async () => {
    const kit = await seeded({ listener: () => { throw new Error('listener boom') } })
    const demo5 = await kit.byKey('DEMO-5')
    const written = await kit.send({ op: 'updateItem', itemId: demo5.id, fields: { title: 'kept' }, ifVersion: null })
    expect(written).toMatchObject({ ok: true, result: { op: 'updateItem', item: { title: 'kept' } } })
    expect((await kit.byKey('DEMO-5')).title).toBe('kept')
    expect(kit.changes).toHaveLength(1)
  })

  it('처리기가 없으면(창 없는 `corral serve` 모양) 쓰기는 그대로 — 닿는 곳을 읽지도 않는다', async () => {
    const data = userData()
    seedTree({ data })
    const module = localWorkModule(data)
    cleanups.push(() => module.close())
    const store = module.store()
    let reached = 0
    const reach = store.reach.bind(store)
    store.reach = (call) => { reached += 1; return reach(call) }
    const found = module.answer({ call: { op: 'findByKey', key: 'DEMO-5' }, writeId: null, origin: 'outside' })
    const id = found.ok && found.result.op === 'findByKey' ? found.result.item?.id ?? '' : ''
    expect(module.answer({ call: { op: 'updateItem', itemId: id, fields: { title: 'headless' }, ifVersion: null }, writeId: null, origin: 'outside' })).toMatchObject({ ok: true })
    expect(reached).toBe(0)
  })
})

describe('C2 경로 무관 — in-process · 소켓 CLI · MCP', () => {
  it('① invoke(work local) = app · ② 소켓 `corral work update` = outside · ③ `corral mcp` issue_transition = outside · 소켓으로 온 work local = outside', async () => {
    const kit = await seeded()
    const demo5 = await kit.byKey('DEMO-5')
    // ① 데스크톱 경로(같은 프로세스 invoke)
    await kit.send({ op: 'updateItem', itemId: demo5.id, fields: { title: 'from app' }, ifVersion: null })
    expect(kit.changes).toHaveLength(1)
    // ② 실제 CLI 자식 프로세스 → 런타임 소켓
    const cli = await runCorral({ args: ['work', 'update', 'DEMO-5', '--title', 'from cli', '--json'], userData: kit.data })
    expect(cli.code, cli.stderr).toBe(0)
    expect(kit.changes).toHaveLength(2)
    // ③ 실제 `corral mcp` 자식 — stdio JSON-RPC → 소켓
    const mcp = await startCorral({ args: ['mcp'], userData: kit.data })
    cleanups.push(() => new Promise<void>((resolve) => { if (mcp.exitCode !== null) resolve(); else { mcp.once('exit', () => resolve()); mcp.stdin?.end() } }))
    const answer = await new Promise<Record<string, unknown>>((resolve) => {
      let buffer = ''
      mcp.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
        buffer += chunk
        const end = buffer.indexOf('\n')
        if (end >= 0) resolve(JSON.parse(buffer.slice(0, end)))
      })
      mcp.stdin?.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'issue_transition', arguments: { key: 'DEMO-5', toCategoryKey: 'in_progress' },
        _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} } } }) + '\n')
    })
    expect(answer).toMatchObject({ id: 1, result: { isError: false } })
    expect(kit.changes).toHaveLength(3)
    // 소켓으로 온 `work local`(데스크톱 내부 명령을 바깥이 부름 — CLI 는 등록하지 않아 소켓 클라이언트로 직접)도 바깥이다.
    const raw = await localCall(socketPath(kit.data), request({ command: LOCAL_WORK_COMMAND, flags: {}, args: [], cwd: os.tmpdir(), stdin: JSON.stringify({ call: { op: 'updateItem', itemId: demo5.id, fields: { title: 'raw local' }, ifVersion: null }, writeId: null }) }))
    expect(raw.ok && isReply(raw.result) && raw.result.outcome.ok).toBe(true)
    expect(kit.changes.map((change) => ({ op: change.op, origin: change.origin, key: change.item?.key, spaceKey: change.spaceKey }))).toEqual([
      { op: 'updateItem', origin: 'app', key: 'DEMO-5', spaceKey: kit.spaceKey },
      { op: 'updateItem', origin: 'outside', key: 'DEMO-5', spaceKey: kit.spaceKey },
      { op: 'changeStatus', origin: 'outside', key: 'DEMO-5', spaceKey: kit.spaceKey },
      { op: 'updateItem', origin: 'outside', key: 'DEMO-5', spaceKey: kit.spaceKey },
    ])
  })
})
