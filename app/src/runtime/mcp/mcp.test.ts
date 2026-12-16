// LIFE-861 C4·C5·C6ⓑⓒ — 실제 CLI `corral mcp` 를 자식 프로세스로 띄워 stdin/stdout 줄 단위 JSON-RPC 로 잰다.
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ChildProcess } from 'node:child_process'
import { startRuntime } from '../server.js'
import { LOCAL_DB_FILE, openLocalDb } from '../local-work/db.js'
import { LocalWorkStore } from '../local-work/store.js'
import { runCorral, startCorral } from '../work/spawn-cli.js'
import net from 'node:net'
import { PassThrough } from 'node:stream'
import type { Invocation, RpcResponse } from '../contracts.js'
import { LEGACY_VERSIONS, MCP_LEGACY_METHODS, MCP_TOOLS, MODERN_VERSIONS, serveMcp } from './index.js'
import { foundationSpecs } from '../registry.js'
import { keyRange, seedTree } from '../work/fixture.js'

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

function userData(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'l861m-'))
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

function seed(data: string): string {
  const opened = openLocalDb({ file: path.join(data, LOCAL_DB_FILE) })
  try {
    const made = new LocalWorkStore({ db: opened.db, deviceId: opened.deviceId }).insertSpace({ prefix: 'DEMO', name: 'DEMO space' })
    if (!made.ok) throw new Error(made.error.message)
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

type Message = { jsonrpc?: string; id?: unknown; result?: Record<string, unknown>; error?: { code: number; message: string; data?: unknown }; method?: string }
const MODERN_META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} }

/** `corral mcp` 자식 — 모든 stdout 줄을 모은다(C4ⓖ). */
class Client {
  readonly lines: string[] = []
  stderr = ''
  private buffer = ''
  private next = 1
  private waiters = new Map<unknown, (message: Message) => void>()
  constructor(readonly child: ChildProcess) {
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      this.buffer += chunk
      let end = this.buffer.indexOf('\n')
      while (end >= 0) {
        const line = this.buffer.slice(0, end)
        this.buffer = this.buffer.slice(end + 1)
        this.lines.push(line)
        const message: Message = JSON.parse(line)
        this.waiters.get(message.id)?.(message)
        end = this.buffer.indexOf('\n')
      }
    })
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => { this.stderr += chunk })
  }
  static async start(data: string): Promise<Client> {
    const client = new Client(await startCorral({ args: ['mcp'], userData: data }))
    cleanups.push(async () => { await client.close() })
    return client
  }
  request(method: string, params?: Record<string, unknown>): Promise<Message> {
    const id = this.next++
    return new Promise((resolve) => {
      this.waiters.set(id, resolve)
      this.child.stdin?.write(JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) }) + '\n')
    })
  }
  notify(method: string): void { this.child.stdin?.write(JSON.stringify({ jsonrpc: '2.0', method }) + '\n') }
  modern(method: string, params: Record<string, unknown> = {}): Promise<Message> { return this.request(method, { ...params, _meta: MODERN_META }) }
  async legacy(version = '2025-11-25'): Promise<Message> {
    const answer = await this.request('initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: 'test', version: '1' } })
    this.notify('notifications/initialized')
    return answer
  }
  /** 도구 호출 — 결과의 text content 를 JSON 으로. */
  async call(tool: string, args: Record<string, unknown>, era: 'modern' | 'legacy' = 'modern'): Promise<{ message: Message; isError: boolean; body: Record<string, unknown> }> {
    const params = { name: tool, arguments: args }
    const message = era === 'modern' ? await this.modern('tools/call', params) : await this.request('tools/call', params)
    const content = message.result?.content
    const text = Array.isArray(content) && typeof content[0]?.text === 'string' ? content[0].text : 'null'
    return { message, isError: message.result?.isError === true, body: JSON.parse(text) }
  }
  close(): Promise<number | null> {
    if (this.child.exitCode !== null) return Promise.resolve(this.child.exitCode)
    const exited = new Promise<number | null>((resolve) => this.child.once('exit', (code) => resolve(code)))
    this.child.stdin?.end()
    return exited
  }
}

/** 옛 판 전용 메서드 — 제품 상수에서 받는다(시험 파일은 check:boundary MCP 면제 대상이 아니다). */
const LEGACY_PING = MCP_LEGACY_METHODS[0] ?? ''
const D2_TOOLS = ['space_list', 'status_list', 'issue_list', 'issue_get', 'issue_by_key', 'issue_create', 'issue_update', 'issue_transition', 'issue_comment_add', 'issue_comment_list',
  // LIFE-901 명령면 — 새 도구 여섯.
  'issue_link_create', 'issue_link_delete', 'issue_work_link_add', 'issue_work_link_remove', 'issue_work_link_list', 'issue_history_list',
  // LIFE-862 보관·삭제 — 새 도구 일곱(C10ⓐ).
  'issue_archive', 'issue_unarchive', 'issue_delete', 'space_update', 'space_archive', 'space_unarchive', 'space_delete',
  // CORR-20 코멘트 수정·삭제 — 새 도구 둘.
  'issue_comment_update', 'issue_comment_delete']

describe('C4 corral mcp 규격 — dual-era', () => {
  it('ⓐ 옛 판 — initialize(2025-11-25·2025-06-18) → 협상 판·capabilities.tools·serverInfo, initialized 에 답 없음, tools/list·tools/call·ping', async () => {
    const data = userData()
    seed(data)
    await runtimeOn(data)
    for (const version of ['2025-11-25', '2025-06-18']) {
      const client = await Client.start(data)
      const init = await client.legacy(version)
      expect(init.result).toMatchObject({ protocolVersion: version, capabilities: { tools: {} }, serverInfo: { name: 'corral' } })
      expect(init.result).not.toHaveProperty('resultType')
      expect(await client.request(LEGACY_PING)).toMatchObject({ result: {} })
      const list = await client.request('tools/list')
      expect(list.result?.tools).toHaveLength(MCP_TOOLS.length)
      expect(list.result).not.toHaveProperty('resultType')
      const call = await client.call('space_list', {}, 'legacy')
      expect(call.isError).toBe(false)
      expect(call.body).toMatchObject({ op: 'listSpaces', spaces: [{ name: 'DEMO space' }] })
      // initialized 알림에는 답이 없다 — 받은 줄은 요청 네 개의 답뿐이다.
      expect(client.lines.map((line) => JSON.parse(line).id)).toEqual([1, 2, 3, 4])
      expect(await client.close()).toBe(0)
      expect(client.stderr).toContain(`initialize proposed=${version} negotiated=${version}`)
    }
    const odd = await Client.start(data)
    expect((await odd.legacy('2024-01-01')).result).toMatchObject({ protocolVersion: LEGACY_VERSIONS[0] })
  }, 60_000)

  it('ⓑ 2026-07-28 — initialize 없이 server/discover, _meta 판으로 tools/list·tools/call, 결과에 resultType, 모르는 판은 -32022', async () => {
    const data = userData()
    seed(data)
    await runtimeOn(data)
    const client = await Client.start(data)
    const discover = await client.modern('server/discover')
    expect(discover.result).toMatchObject({ resultType: 'complete', supportedVersions: [...MODERN_VERSIONS], capabilities: { tools: {} }, cacheScope: 'private', _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'corral' } } })
    expect(typeof discover.result?.ttlMs).toBe('number')
    const list = await client.modern('tools/list')
    expect(list.result).toMatchObject({ resultType: 'complete', cacheScope: 'private' })
    const call = await client.call('space_list', {})
    expect(call.message.result).toMatchObject({ resultType: 'complete', isError: false })
    const unknown = await client.request('tools/list', { _meta: { ...MODERN_META, 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } })
    expect(unknown.error).toEqual({ code: -32022, message: 'Unsupported protocol version', data: { supported: [...MODERN_VERSIONS], requested: '1900-01-01' } })
    // r1 A5 — 옛 판을 `_meta` 로 보내면 -32022, 그런데 `supported` 에는 `_meta` 로 다시 보낼 수 있는 판만 있다(옛 판을 다시 권하는 고리 0).
    for (const version of LEGACY_VERSIONS) {
      const legacyMeta = await client.request('tools/list', { _meta: { ...MODERN_META, 'io.modelcontextprotocol/protocolVersion': version } })
      expect(legacyMeta.error).toMatchObject({ code: -32022, data: { supported: [...MODERN_VERSIONS], requested: version } })
      expect(legacyMeta.error?.message).toContain('initialize')
    }
    // 필수 _meta 가 빠진 요청(판 없음·능력 없음)은 -32602 (2026-07-28 basic: 「A request missing any required field is malformed」).
    expect((await client.request('tools/list')).error?.code).toBe(-32602)
    expect((await client.request('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } })).error?.code).toBe(-32602)
    // 새 판에는 ping 이 없다.
    expect((await client.modern(LEGACY_PING)).error?.code).toBe(-32601)
    expect(client.stderr).toContain('server/discover modern=2026-07-28')
  }, 30_000)

  it('ⓒ tools/list 순서가 호출마다 같다 · ⓘ 도구·칸 이름이 Claude Code 제약 안', async () => {
    const client = await Client.start(userData())
    const names = async (): Promise<string[]> => {
      const tools: { name: string }[] = JSON.parse(JSON.stringify((await client.modern('tools/list')).result?.tools))
      return tools.map((tool) => tool.name)
    }
    const first = await names()
    expect(await names()).toEqual(first)
    expect(await names()).toEqual(first)
    const tools: { name: string; inputSchema: { properties: Record<string, unknown> } }[] = JSON.parse(JSON.stringify((await client.modern('tools/list')).result?.tools))
    for (const tool of tools) {
      expect(`mcp__corral__${tool.name}`.length).toBeLessThanOrEqual(128)
      expect(tool.name).toMatch(/^[A-Za-z0-9_.-]{1,128}$/)
      for (const field of Object.keys(tool.inputSchema.properties)) expect(field).toMatch(/^[\x20-\x7e]{1,64}$/)
    }
  }, 30_000)

  it('ⓓⓔⓕ 성공 isError:false(text = structuredContent) · 실행 실패 isError:true · 모르는 도구·arguments 비객체 -32602 · 인자 위반 isError(효과 0)', async () => {
    const data = userData()
    const space = seed(data)
    await runtimeOn(data)
    const client = await Client.start(data)
    const made = await client.call('issue_create', { spaceKey: space, title: 'Via MCP', kind: 'task' })
    expect(made.isError).toBe(false)
    expect(made.message.result?.structuredContent).toEqual(made.body)
    expect(made.body).toMatchObject({ op: 'createItem', item: { key: 'DEMO-1', title: 'Via MCP' } })
    const missing = await client.call('issue_by_key', { key: 'DEMO-99' })
    expect(missing).toMatchObject({ isError: true, body: { code: 'not_found', outcome: 'not_started' } })
    expect(missing.message.error).toBeUndefined()
    const conflict = await client.call('issue_update', { id: 'DEMO-1', title: 'x', ifVersion: '0' })
    expect(conflict).toMatchObject({ isError: true, body: { code: 'work_conflict', resources: { current: { key: 'DEMO-1', title: 'Via MCP' } } } })
    expect((await client.modern('tools/call', { name: 'no_such_tool', arguments: {} })).error).toMatchObject({ code: -32602, message: 'Unknown tool: no_such_tool' })
    expect((await client.modern('tools/call', { name: 'issue_get', arguments: 'DEMO-1' })).error?.code).toBe(-32602)
    for (const args of [{ spaceKey: space, title: 'x', kind: 'task', goalId: 'g' }, { spaceKey: space, title: 1, kind: 'task' }, { spaceKey: space, kind: 'task' }, { spaceKey: space, title: 'x', kind: 'task', priority: 'urgent' }]) {
      const bad = await client.call('issue_create', args)
      expect(bad, JSON.stringify(args)).toMatchObject({ isError: true, body: { code: 'invalid_argument', outcome: 'not_started' } })
    }
    expect((await client.call('issue_list', { spaceKey: space })).body).toMatchObject({ items: [{ key: 'DEMO-1' }] })
  }, 30_000)

  it('ⓖⓗ stdout 은 JSON-RPC 메시지 줄만(내장 개행 0) · stdin 을 닫으면 5 초 안에 exit 0', async () => {
    const data = userData()
    const space = seed(data)
    await runtimeOn(data)
    const client = await Client.start(data)
    await client.legacy()
    await client.modern('server/discover')
    await client.call('issue_create', { spaceKey: space, title: 'Multi\nline', kind: 'task', description: 'a\nb\r\nc' })
    await client.call('issue_get', { id: 'missing' })
    client.child.stdin?.write('not json\n')
    await new Promise((resolve) => setTimeout(resolve, 100))
    const started = Date.now()
    expect(await client.close()).toBe(0)
    expect(Date.now() - started).toBeLessThan(5000)
    expect(client.lines.length).toBeGreaterThanOrEqual(5)
    for (const line of client.lines) expect(JSON.parse(line)).toMatchObject({ jsonrpc: '2.0' })
    // r1 A8 — 읽을 수 없는 id 는 칸째 뺀다(id: null 금지).
    const last = JSON.parse(client.lines.at(-1) ?? '{}')
    expect(last).toMatchObject({ error: { code: -32700 } })
    expect(last).not.toHaveProperty('id')
    // 진단은 stderr 에 메서드·판만 — 일감 내용은 싣지 않는다.
    expect(client.stderr).not.toContain('Multi')
  }, 30_000)
})

describe('C5 MCP 도구 모양', () => {
  it('ⓐ 도구 이름 집합 = 00-analysis D2 「넣는다」 + LIFE-901 명령면', () => {
    expect(new Set(MCP_TOOLS.map((tool) => tool.name))).toEqual(new Set(D2_TOOLS))
  })

  it('ⓒⓓ 각 도구 성공 1회 + 대표 실패 1회, LA 에만 있는 칸은 거절(조용히 무시 0)', async () => {
    const data = userData()
    const space = seed(data)
    await runtimeOn(data)
    const client = await Client.start(data)
    const success = async (tool: string, args: Record<string, unknown>) => {
      const answer = await client.call(tool, args)
      expect(answer.isError, `${tool} ${JSON.stringify(answer.body)}`).toBe(false)
      return answer.body
    }
    const failure = async (tool: string, args: Record<string, unknown>, code: string) => {
      const answer = await client.call(tool, args)
      expect(answer, tool).toMatchObject({ isError: true, body: { code } })
    }
    expect(await success('space_list', {})).toMatchObject({ spaces: [{ key: space }] })
    expect(await success('status_list', { spaceKey: space })).toMatchObject({ statuses: [{ key: 'todo' }, { key: 'in_progress' }, { key: 'done' }] })
    const parent = await success('issue_create', { spaceKey: space, title: 'Epic', kind: 'epic', onBoard: false, categoryKey: 'in_progress', priority: 'high', description: 'body' })
    expect(parent).toMatchObject({ item: { key: 'DEMO-1', placement: 'backlog', statusKey: 'in_progress', priority: 'high', body: 'body' } })
    const parentId = JSON.parse(JSON.stringify(parent)).item.id
    expect(await success('issue_create', { spaceKey: space, title: 'Child', kind: 'task', parentId, statusKey: 'todo' })).toMatchObject({ item: { key: 'DEMO-2', parentId } })
    expect(await success('issue_list', { spaceKey: space })).toMatchObject({ items: [{ key: 'DEMO-1' }, { key: 'DEMO-2' }], nextCursor: null })
    expect(await success('issue_get', { id: parentId })).toMatchObject({ item: { key: 'DEMO-1' } })
    expect(await success('issue_by_key', { key: 'demo-2' })).toMatchObject({ item: { key: 'DEMO-2' } })
    expect(await success('issue_update', { id: parentId, title: 'Epic 2', description: null, priority: null, dueAt: '2027-01-31T00:00:00Z' })).toMatchObject({ item: { title: 'Epic 2', body: '', priority: null, dueAt: '2027-01-31T00:00:00Z' } })
    expect(await success('issue_transition', { key: 'DEMO-2', toCategoryKey: 'done', resolution: 'cancelled' })).toMatchObject({ item: { statusKey: 'done', resolution: 'cancelled' } })
    expect(await success('issue_transition', { id: parentId, toStatusLabel: '할 일' })).toMatchObject({ item: { statusKey: 'todo' } })
    expect(await success('issue_comment_add', { issueId: parentId, body: 'From MCP' })).toMatchObject({ comment: { body: 'From MCP' } })
    expect(await success('issue_comment_list', { issueId: 'DEMO-1' })).toMatchObject({ comments: [{ body: 'From MCP' }] })

    await failure('space_list', { q: 'x' }, 'invalid_argument')
    await failure('status_list', { spaceKey: 'missing' }, 'not_found')
    // LIFE-901: q 는 이제 받는다 — LA 에만 있는 다른 칸으로 거절을 본다.
    await failure('issue_list', { spaceKey: space, goalId: 'g' }, 'invalid_argument')
    await failure('issue_get', { id: 'missing' }, 'not_found')
    await failure('issue_by_key', { key: 'DEMO-404' }, 'not_found')
    await failure('issue_create', { spaceKey: space, title: 'x', kind: 'task', goalId: 'g' }, 'invalid_argument')
    await failure('issue_create', { spaceKey: space, title: 'x', kind: 'task', categoryKey: 'todo', statusKey: 'todo' }, 'invalid_argument')
    await failure('issue_update', { id: parentId }, 'invalid_argument')
    // CORR-19: kind 는 이제 받는다(종류 바꾸기) — LA 에만 있는 다른 칸으로 거절을 본다.
    await failure('issue_update', { id: parentId, goalId: 'g' }, 'invalid_argument')
    await failure('issue_transition', { id: parentId, key: 'DEMO-1', toCategoryKey: 'done' }, 'invalid_argument')
    await failure('issue_transition', { id: parentId, toStatusLabel: '없는 상태' }, 'work_rejected')
    await failure('issue_transition', { seq: 1, toCategoryKey: 'done' }, 'invalid_argument')
    await failure('issue_comment_add', { issueId: 'DEMO-404', body: 'x' }, 'not_found')
    await failure('issue_comment_list', { issueId: 'DEMO-1', limit: 10 }, 'invalid_argument')
    // 거절된 쓰기는 효과가 없다 — 일감 두 개·코멘트 하나 그대로.
    expect(await success('issue_list', { spaceKey: space })).toMatchObject({ items: [{ key: 'DEMO-1' }, { key: 'DEMO-2' }] })
    expect((await success('issue_comment_list', { issueId: 'DEMO-1' })).comments).toHaveLength(1)
  }, 60_000)
})

describe('C6ⓑⓒ 런타임 없이 뜨는 MCP', () => {
  it('ⓑ 런타임 없음 → 서버는 뜨고 호출마다 isError runtime_unavailable + 안내, DB 파일 0 · ⓒ 같은 프로세스 그대로 런타임을 띄우면 다음 호출 성공', async () => {
    const data = userData()
    const client = await Client.start(data)
    expect((await client.legacy()).result).toMatchObject({ protocolVersion: '2025-11-25' })
    const down = await client.call('space_list', {}, 'legacy')
    expect(down).toMatchObject({ isError: true, body: { code: 'runtime_unavailable', outcome: 'not_started' } })
    expect(String(down.body.message)).toContain('`corral open`')
    expect(String(down.body.message)).toContain('`corral serve`')
    expect(fs.existsSync(path.join(data, LOCAL_DB_FILE))).toBe(false)
    const space = seed(data)
    await runtimeOn(data)
    expect(await client.call('space_list', {}, 'legacy')).toMatchObject({ isError: false, body: { spaces: [{ key: space }] } })
    expect(client.child.exitCode).toBeNull()
  }, 30_000)
})

describe('r1 fix1 — 줄 구분·EOF·응답형 메시지·공백 코멘트', () => {
  it('A1 C4ⓖ — U+2028·U+2029 가 든 제목: 입력 한 줄이 한 요청이고 issue_create → issue_by_key 왕복이 그대로, stdout 줄에 날 U+2028·U+2029 0', async () => {
    const data = userData()
    const space = seed(data)
    await runtimeOn(data)
    const client = await Client.start(data)
    const title = 'LS\u2028PS\u2029end'
    const description = 'body\u2028line'
    // Client.request 는 JSON.stringify 로 쓴다 — U+2028·U+2029 가 이스케이프 없이 날 글자로 stdin 에 간다.
    const made = await client.call('issue_create', { spaceKey: space, title, kind: 'task', description })
    expect(made).toMatchObject({ isError: false, body: { item: { key: 'DEMO-1', title, body: description } } })
    const read = await client.call('issue_by_key', { key: 'DEMO-1' })
    expect(read.body).toMatchObject({ item: { title, body: description } })
    expect(await client.close()).toBe(0)
    expect(client.lines.length).toBe(2)
    for (const line of client.lines) {
      expect(line.includes('\u2028') || line.includes('\u2029')).toBe(false)
      expect(line).toContain('\\u2028')
    }
    expect(client.stderr).not.toContain('parse error')
  }, 30_000)

  it('A7 C4ⓗ — 답하지 않는 런타임에 호출이 걸린 채 stdin 을 닫아도 5 초 안에 exit 0', async () => {
    const data = userData()
    fs.mkdirSync(path.join(data, 'runtime'), { mode: 0o700 })
    const endpoint = path.join(data, 'runtime', 'rpc.sock')
    const sockets: net.Socket[] = []
    const server = net.createServer((socket) => { sockets.push(socket) })
    await new Promise<void>((resolve) => server.listen(endpoint, resolve))
    fs.chmodSync(endpoint, 0o600)
    cleanups.push(() => new Promise<void>((resolve) => { for (const socket of sockets) socket.destroy(); server.close(() => resolve()) }))
    const client = await Client.start(data)
    await client.legacy()
    void client.call('space_list', {}, 'legacy')
    for (let n = 0; n < 50 && sockets.length === 0; n++) await new Promise((resolve) => setTimeout(resolve, 20))
    expect(sockets.length).toBe(1)
    const started = Date.now()
    expect(await client.close()).toBe(0)
    expect(Date.now() - started).toBeLessThan(5000)
  }, 30_000)

  it('A7 회귀 막기 — 요청을 쓰고 바로 stdin 을 닫아도 유예 안에 끝난 호출은 답한다', async () => {
    const data = userData()
    seed(data)
    await runtimeOn(data)
    const client = await Client.start(data)
    const meta = { _meta: MODERN_META }
    client.child.stdin?.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'server/discover', params: meta }) + '\n')
    client.child.stdin?.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'space_list', arguments: {}, ...meta } }) + '\n')
    expect(await client.close()).toBe(0)
    const answers = client.lines.map((line) => JSON.parse(line))
    expect(answers.map((answer) => answer.id)).toEqual([1, 2])
    expect(answers[1]).toMatchObject({ result: { isError: false } })
  }, 30_000)

  it('A8 — 응답형 메시지(method 없음)에는 답하지 않고, null id 요청은 id 없는 -32600', async () => {
    const client = await Client.start(userData())
    await client.legacy()
    client.child.stdin?.write(JSON.stringify({ jsonrpc: '2.0', id: 99, result: {} }) + '\n')
    client.child.stdin?.write(JSON.stringify({ jsonrpc: '2.0', id: null, method: 'tools/list' }) + '\n')
    client.child.stdin?.write('[1,2]\n')
    expect(await client.request('tools/list')).toHaveProperty('result')
    expect(await client.close()).toBe(0)
    const messages = client.lines.map((line) => JSON.parse(line))
    expect(messages.some((message) => message.id === 99)).toBe(false)
    const invalid = messages.filter((message) => message.error?.code === -32600)
    expect(invalid).toHaveLength(2)
    for (const message of [...invalid, ...messages]) expect(message.id === null).toBe(false)
  }, 30_000)

  it('A9a — 공백만 든 코멘트는 MCP 에서 isError invalid_argument, 저장 0', async () => {
    const data = userData()
    const space = seed(data)
    await runtimeOn(data)
    const client = await Client.start(data)
    await client.call('issue_create', { spaceKey: space, title: 'Target', kind: 'task' })
    expect(await client.call('issue_comment_add', { issueId: 'DEMO-1', body: '  \n\t ' })).toMatchObject({ isError: true, body: { code: 'invalid_argument', outcome: 'not_started' } })
    expect((await client.call('issue_comment_list', { issueId: 'DEMO-1' })).body).toMatchObject({ comments: [] })
  }, 30_000)
})

/** 프로세스 안 서버 — 런타임 대신 가짜 `call` 로 호출 수·신호를 직접 본다(r2 B1·B2). */
function inProcess(call: (invocation: Invocation, signal: AbortSignal) => Promise<RpcResponse>) {
  const input = new PassThrough()
  const output = new PassThrough()
  let out = ''
  output.setEncoding('utf8').on('data', (chunk: string) => { out += chunk })
  const done = serveMcp({ input, output, log: new PassThrough(), version: 'test', cwd: '/', call })
  const write = (message: Record<string, unknown>) => { input.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n') }
  const finish = async (): Promise<Record<string, unknown>[]> => {
    input.end()
    await done
    return out.split('\n').filter((line) => line.length > 0).map((line) => JSON.parse(line))
  }
  return { write, finish }
}
const okResponse = (result: unknown): RpcResponse => ({ id: 'x', ok: true, result, _meta: { runtimeId: 'rt', outcome: 'completed' } })
const callParams = (name: string, args: unknown) => ({ name, ...(args === undefined ? {} : { arguments: args }), _meta: MODERN_META })

describe('r2 fix2 — arguments 모양 · 요청 취소', () => {
  it('B1 C4ⓕ — arguments 가 null·배열·문자열이면 -32602, 런타임 호출 0 · 칸이 없으면 빈 인자로 실행', async () => {
    let calls = 0
    const server = inProcess(async () => { calls++; return okResponse({ op: 'listSpaces', spaces: [] }) })
    server.write({ id: 1, method: 'tools/call', params: callParams('space_list', null) })
    server.write({ id: 2, method: 'tools/call', params: callParams('space_list', []) })
    server.write({ id: 3, method: 'tools/call', params: callParams('space_list', 'x') })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(calls).toBe(0)
    server.write({ id: 4, method: 'tools/call', params: callParams('space_list', undefined) })
    const answers = await server.finish()
    expect(answers.filter((answer) => [1, 2, 3].includes(Number(answer.id))).map((answer) => [answer.id, answer.error])).toEqual([1, 2, 3].map((id) => [id, { code: -32602, message: "Invalid params for tools/call: 'arguments' must be an object" }]))
    expect(answers.find((answer) => answer.id === 4)).toMatchObject({ result: { isError: false } })
    expect(calls).toBe(1)
  })

  it('B2 — notifications/cancelled: 그 id 의 호출만 신호가 끊기고 stdout 에 그 id 가 없다, 다른 진행 중 호출은 답한다', async () => {
    const seen = new Map<string, AbortSignal>()
    const server = inProcess((invocation, signal) => {
      seen.set(invocation.command, signal)
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve(okResponse({ op: 'listSpaces', spaces: [] })), 300)
        signal.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('aborted')) }, { once: true })
      })
    })
    server.write({ id: 1, method: 'tools/call', params: callParams('space_list', {}) })
    server.write({ id: '1', method: 'tools/call', params: callParams('issue_by_key', { key: 'DEMO-1' }) })
    await new Promise((resolve) => setTimeout(resolve, 30))
    server.write({ method: 'notifications/cancelled', params: { requestId: 1, reason: 'test' } })
    // 모르는 id·끝난 요청 취소는 무시된다.
    server.write({ method: 'notifications/cancelled', params: { requestId: 77 } })
    await new Promise((resolve) => setTimeout(resolve, 400))
    // stdin 을 닫기 전에 본다 — 닫으면 EOF 컨트롤러가 남은 호출을 끊는다(따로인 컨트롤러).
    expect(seen.get('work spaces')?.aborted).toBe(true)
    expect(seen.get('work get')?.aborted).toBe(false)
    const answers = await server.finish()
    expect(answers.some((answer) => answer.id === 1)).toBe(false)
    expect(answers.filter((answer) => answer.id === '1')).toHaveLength(1)
    expect(answers.find((answer) => answer.id === '1')).toMatchObject({ result: { isError: false } })
    expect(answers).toHaveLength(1)
  })
})

describe('r3 E2 — dueAt 지움은 null 만', () => {
  it('issue_update dueAt "none"·"NONE" → isError invalid_argument, 마감일 그대로 · null 은 지운다', async () => {
    const data = userData()
    const space = seed(data)
    await runtimeOn(data)
    const client = await Client.start(data)
    await client.call('issue_create', { spaceKey: space, title: 'Due', kind: 'task' })
    const due = '2026-01-31T00:00:00Z'
    const set = await client.call('issue_update', { id: 'DEMO-1', dueAt: due }); expect(set, JSON.stringify(set.body)).toMatchObject({ isError: false })
    const before = (await client.call('issue_by_key', { key: 'DEMO-1' })).body
    for (const value of ['none', 'NONE', 'None']) {
      expect(await client.call('issue_update', { id: 'DEMO-1', dueAt: value }), value).toMatchObject({ isError: true, body: { code: 'invalid_argument', outcome: 'not_started' } })
    }
    const after = (await client.call('issue_by_key', { key: 'DEMO-1' })).body
    expect(after).toEqual(before)
    expect(JSON.stringify(after)).toContain('2026-01-31')
    expect(await client.call('issue_update', { id: 'DEMO-1', dueAt: null })).toMatchObject({ isError: false })
    expect((await client.call('issue_by_key', { key: 'DEMO-1' })).body).toMatchObject({ item: { dueAt: null } })
  }, 30_000)
})

describe('LIFE-897 C3 새 기본 종류 — MCP issue_create', () => {
  it('kind checkpoint 만들기 성공, 그 아래 bug 성공', async () => {
    const data = userData()
    const space = seed(data)
    await runtimeOn(data)
    const client = await Client.start(data)
    const checkpoint = await client.call('issue_create', { spaceKey: space, title: 'Checkpoint', kind: 'checkpoint' })
    expect(checkpoint).toMatchObject({ isError: false, body: { item: { key: 'DEMO-1', kind: { key: 'checkpoint', label: '체크포인트', childKinds: ['task', 'bug'] } } } })
    const parentId = JSON.parse(JSON.stringify(checkpoint.body)).item.id
    expect(await client.call('issue_create', { spaceKey: space, title: 'Bug', kind: 'bug', parentId })).toMatchObject({ isError: false, body: { item: { key: 'DEMO-2', parentId } } })
  }, 30_000)
})

// ---- LIFE-901 — 새 도구·칸 (실제 `corral mcp` · 격리 런타임) ----

describe('LIFE-901 MCP 명령면', () => {
  const start = async (data: string) => {
    await runtimeOn(data)
    const client = await Client.start(data)
    const success = async (tool: string, args: Record<string, unknown>) => {
      const answer = await client.call(tool, args)
      expect(answer.isError, `${tool} ${JSON.stringify(answer.body)}`).toBe(false)
      return JSON.parse(JSON.stringify(answer.body))
    }
    const failure = async (tool: string, args: Record<string, unknown>, code: string) => {
      const answer = await client.call(tool, args)
      expect(answer, `${tool} ${JSON.stringify(args)}`).toMatchObject({ isError: true, body: { code, outcome: 'not_started' } })
      return answer.body
    }
    const history = async (issueId: string): Promise<{ field: string; from: string | null; to: string | null; writeId: string | null }[]> =>
      (await success('issue_history_list', { issueId })).entries.map((entry: { field: string; from: string | null; to: string | null; writeId: string | null }) => ({ field: entry.field, from: entry.from, to: entry.to, writeId: entry.writeId }))
    const item = async (key: string) => (await success('issue_by_key', { key })).item
    return { client, success, failure, history, item }
  }
  const create = async ({ success, space, count, kind = 'task' }: { success: (tool: string, args: Record<string, unknown>) => Promise<{ item: { id: string } }>; space: string; count: number; kind?: string }) => {
    const ids: string[] = []
    for (let n = 1; n <= count; n++) ids.push((await success('issue_create', { spaceKey: space, title: `Item ${n}`, kind })).item.id)
    return ids
  }

  it('C1 issue_link_create · issue_link_delete — 5종·양쪽·이력 · 중복·거울·자기·없는 상대 · 지우기 · 없는/남의 linkId · 일감 없는 delete', async () => {
    const data = userData()
    const space = seed(data)
    const { success, failure, history, item } = await start(data)
    const [a] = await create({ success, space, count: 3 })
    const kinds = ['is_blocked_by', 'blocks', 'duplicates', 'is_duplicated_by', 'relates_to']
    for (const relation of kinds) expect(await success('issue_link_create', { key: 'DEMO-1', relation, otherKey: 'DEMO-2' })).toMatchObject({ op: 'addRelation', relation: { kind: relation, other: { key: 'DEMO-2' } } })
    expect((await item('DEMO-2')).relations.map((relation: { kind: string }) => relation.kind)).toEqual(['blocks', 'is_blocked_by', 'is_duplicated_by', 'duplicates', 'relates_to'])
    expect((await history('DEMO-1')).map((row) => row.to)).toEqual(['is_blocked_by DEMO-2', 'blocks DEMO-2', 'duplicates DEMO-2', 'is_duplicated_by DEMO-2', 'relates_to DEMO-2'])
    expect((await history('DEMO-2')).map((row) => row.to)).toEqual(['blocks DEMO-1', 'is_blocked_by DEMO-1', 'is_duplicated_by DEMO-1', 'duplicates DEMO-1', 'relates_to DEMO-1'])
    await failure('issue_link_create', { id: a, relation: 'blocks', otherKey: 'DEMO-2' }, 'work_rejected')
    await failure('issue_link_create', { key: 'DEMO-2', relation: 'is_blocked_by', otherKey: 'DEMO-1' }, 'work_rejected')
    await failure('issue_link_create', { key: 'DEMO-1', relation: 'relates_to', otherKey: 'DEMO-1' }, 'work_rejected')
    await failure('issue_link_create', { key: 'DEMO-1', relation: 'relates_to', otherKey: 'DEMO-404' }, 'not_found')
    await failure('issue_link_create', { seq: 1, relation: 'relates_to', otherSeq: 2 }, 'invalid_argument')
    await failure('issue_link_create', { key: 'DEMO-1', relation: 'causes', otherKey: 'DEMO-2' }, 'invalid_argument')
    await failure('issue_link_create', { relation: 'relates_to', otherKey: 'DEMO-2' }, 'invalid_argument')
    expect(await history('DEMO-1')).toHaveLength(5)

    const linkId = (await item('DEMO-1')).relations.find((relation: { kind: string }) => relation.kind === 'duplicates').id
    // ⓖ 일감 없이 linkId 만 — 저장 전 거절.
    // MCP map 층 거절임을 문구로 가른다 — 뒤 CLI 손검증도 빈 일감을 같은 code 로 거절한다(「work unrelate takes one item key or id」)(LIFE-901 final C14).
    expect((await failure('issue_link_delete', { linkId }, 'invalid_argument')).message).toBe('Give exactly one of id or key.')
    expect(await success('issue_link_delete', { linkId, key: 'DEMO-1' })).toEqual({ op: 'removeRelation', relationId: linkId })
    expect((await item('DEMO-1')).relations.map((relation: { kind: string }) => relation.kind)).not.toContain('duplicates')
    expect((await item('DEMO-2')).relations.map((relation: { kind: string }) => relation.kind)).not.toContain('is_duplicated_by')
    expect((await history('DEMO-1')).at(-1)).toMatchObject({ field: 'relation', from: 'duplicates DEMO-2', to: null })
    expect((await history('DEMO-2')).at(-1)).toMatchObject({ field: 'relation', from: 'is_duplicated_by DEMO-1', to: null })
    const other = (await success('issue_link_create', { key: 'DEMO-2', relation: 'relates_to', otherKey: 'DEMO-3' })).relation.id
    await failure('issue_link_delete', { linkId: 'no-such-link', key: 'DEMO-1' }, 'work_rejected')
    await failure('issue_link_delete', { linkId: other, id: a }, 'work_rejected')
    await failure('issue_link_delete', { linkId: other, id: a, key: 'DEMO-1' }, 'invalid_argument')
    expect((await item('DEMO-3')).relations).toHaveLength(1)
    expect(await history('DEMO-1')).toHaveLength(6)
  }, 120_000)

  it('C2 issue_work_link_add · _remove · _list — 4종 · 한 행 · 값으로 제거 · machine 생략 = work-machine.json · 없으면 거절 · 잘못된 link 거절', async () => {
    const data = userData()
    const space = seed(data)
    const { client, success, failure, item } = await start(data)
    const [id] = await create({ success, space, count: 1 })
    const links = [
      { kind: 'worktree', path: '/work/tree', repoRoot: '/work/repo' },
      { kind: 'branch', name: 'feature/a', repoRoot: null },
      { kind: 'pull_request', url: 'https://example.com/pr/1', state: 'merged' },
      { kind: 'agent_session', sessionId: 'session-1', agent: null },
    ]
    for (const link of links) await success('issue_work_link_add', { issueId: 'DEMO-1', link, machine: 'Mac One', repo: 'demo' })
    const listed = await success('issue_work_link_list', { issueId: id })
    expect(listed.workLinks.map((row: { link: unknown; machine: string }) => [row.link, row.machine])).toEqual(links.map((link) => [link, 'Mac One']))
    expect((await item('DEMO-1')).workLinks).toEqual(listed.workLinks)
    expect((await success('issue_work_link_add', { issueId: 'DEMO-1', link: { kind: 'branch', name: 'feature/a' }, machine: 'Mac One', repo: 'again' })).workLinks.map((row: { repo: string }) => row.repo)).toEqual(['demo', 'again', 'demo', 'demo'])
    expect((await success('issue_work_link_remove', { issueId: 'DEMO-1', link: { kind: 'branch', name: 'feature/a', repoRoot: '/ignored' }, machine: 'Mac One' })).workLinks).toHaveLength(3)
    expect((await success('issue_work_link_remove', { issueId: 'DEMO-1', link: { kind: 'branch', name: 'feature/a' }, machine: 'Mac One' })).workLinks).toHaveLength(3)
    expect((await success('issue_work_link_remove', { issueId: 'DEMO-1', link: { kind: 'worktree', path: '/work/tree' }, machine: 'Mac Two' })).workLinks).toHaveLength(3)
    // r1 G — 지우기는 부가 값을 검사하지 않는다(잘못된 state 도 무시하고 값으로 찾는다).
    await success('issue_work_link_add', { issueId: 'DEMO-1', link: { kind: 'pull_request', url: 'https://example.com/pr/9', state: 'open' }, machine: 'Mac One' })
    expect((await success('issue_work_link_remove', { issueId: 'DEMO-1', link: { kind: 'pull_request', url: 'https://example.com/pr/9', state: 'draft' }, machine: 'Mac One' })).workLinks).toHaveLength(3)
    // r1 E — 목록 응답의 link(부가 값 null)를 그대로 지우기 입력으로.
    const row = (await success('issue_work_link_list', { issueId: 'DEMO-1' })).workLinks.find((entry: { link: { kind: string } }) => entry.link.kind === 'agent_session')
    expect(row.link).toEqual({ kind: 'agent_session', sessionId: 'session-1', agent: null })
    expect((await success('issue_work_link_remove', { issueId: 'DEMO-1', link: row.link, machine: row.machine })).workLinks).toHaveLength(2)
    await success('issue_work_link_add', { issueId: 'DEMO-1', link: row.link, machine: row.machine, repo: 'demo' })

    // D1 — 파일이 없으면 거절·파일 만들지 않음, 있으면 그 값.
    await failure('issue_work_link_add', { issueId: 'DEMO-1', link: { kind: 'branch', name: 'feature/b' } }, 'invalid_argument')
    expect(fs.existsSync(path.join(data, 'work-machine.json'))).toBe(false)
    fs.writeFileSync(path.join(data, 'work-machine.json'), `${JSON.stringify({ version: 1, machine: 'Mac One' })}\n`)
    expect((await success('issue_work_link_add', { issueId: 'DEMO-1', link: { kind: 'worktree', path: '/work/tree' }, repo: null })).workLinks).toHaveLength(3)
    expect((await success('issue_work_link_remove', { issueId: 'DEMO-1', link: { kind: 'worktree', path: '/work/tree' } })).workLinks).toHaveLength(2)

    // 잘못된 link — 저장 0.
    for (const link of [{ kind: 'issue', path: '/x' }, { kind: 'branch' }, { kind: 'branch', name: '' }, { kind: 'branch', name: 'a', url: 'https://x' }, { kind: 'pull_request', url: 'ftp://example.com/1' },
      { kind: 'pull_request', url: 'https://example.com/1', state: 'draft' }, { kind: 'worktree', path: 7 }, { path: '/x' }, 'branch', null]) {
      const answer = await client.call('issue_work_link_add', { issueId: 'DEMO-1', link, machine: 'M' })
      expect(answer.isError, JSON.stringify(link)).toBe(true)
      expect(['invalid_argument', 'work_invalid_request'], JSON.stringify(link)).toContain(answer.body.code)
    }
    await failure('issue_work_link_add', { issueId: 'DEMO-1', link: { kind: 'branch', name: 'x' }, machine: '   ' }, 'invalid_argument')
    await failure('issue_work_link_add', { issueId: 'DEMO-1', link: { kind: 'branch', name: 'x' }, machine: null }, 'invalid_argument')
    // r2 M — machine 상한 100자.
    await failure('issue_work_link_add', { issueId: 'DEMO-1', link: { kind: 'branch', name: 'x' }, machine: 'm'.repeat(101) }, 'invalid_argument')
    await failure('issue_work_link_remove', { issueId: 'DEMO-1', link: { kind: 'branch', name: 'x' }, machine: 'm'.repeat(101) }, 'invalid_argument')
    await failure('issue_work_link_list', { issueId: 'DEMO-404' }, 'not_found')
    expect((await success('issue_work_link_list', { issueId: 'DEMO-1' })).workLinks).toHaveLength(2)
    expect((await success('issue_work_link_add', { issueId: 'DEMO-1', link: { kind: 'branch', name: 'x' }, machine: 'm'.repeat(100) })).workLinks).toHaveLength(3)
    // r3 U — trim 뒤 길이·제어 문자(LA parseOptionalText 와 같다): 앞 공백 1 + 100자 = 통과(뗀 값으로 저장), 가운데 개행·탭 = 거절.
    expect((await success('issue_work_link_add', { issueId: 'DEMO-1', link: { kind: 'branch', name: 'y' }, machine: ` ${'n'.repeat(100)}` })).workLinks.at(-1)).toMatchObject({ machine: 'n'.repeat(100) })
    for (const machine of ['Mac\nName', 'Mac\tName', 'Mac\u007fName']) {
      await failure('issue_work_link_add', { issueId: 'DEMO-1', link: { kind: 'branch', name: 'z' }, machine }, 'invalid_argument')
      await failure('issue_work_link_remove', { issueId: 'DEMO-1', link: { kind: 'branch', name: 'z' }, machine }, 'invalid_argument')
    }
    // r3 P — 상속 이름(constructor 등)은 종류가 아니다: 내부 오류(-32603)가 아니라 도구 오류 invalid_argument·not_started.
    for (const kind of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      await failure('issue_work_link_add', { issueId: 'DEMO-1', link: { kind, path: '/x' }, machine: 'M' }, 'invalid_argument')
      await failure('issue_work_link_remove', { issueId: 'DEMO-1', link: { kind, name: 'x' }, machine: 'M' }, 'invalid_argument')
    }
    expect((await success('issue_work_link_list', { issueId: 'DEMO-1' })).workLinks).toHaveLength(4)
    // r4 V — 뗀 값 100자 이하·원문 513자 이상(앞뒤 공백)도 통과하고 뗀 값으로 저장된다.
    const padded = `${' '.repeat(300)}${'q'.repeat(100)}${' '.repeat(113)}`
    expect(padded.length).toBe(513)
    expect((await success('issue_work_link_add', { issueId: 'DEMO-1', link: { kind: 'branch', name: 'w' }, machine: padded })).workLinks.at(-1)).toMatchObject({ link: { name: 'w' }, machine: 'q'.repeat(100) })
    expect((await success('issue_work_link_remove', { issueId: 'DEMO-1', link: { kind: 'branch', name: 'w' }, machine: padded })).workLinks).toHaveLength(4)
  }, 120_000)

  it('C3·C4·C5·C6 이력 · 부모 · 배치 · 갈래 섞기 거절(판·이력 행 수 그대로)', async () => {
    const data = userData()
    const space = seed(data)
    const { success, failure, history, item } = await start(data)
    const [epic] = await create({ success, space, count: 1, kind: 'epic' })
    await create({ success, space, count: 2 })
    await success('issue_transition', { key: 'DEMO-2', toCategoryKey: 'done' })
    await success('issue_update', { id: 'DEMO-2', title: 'Renamed' })
    expect(await success('issue_update', { id: 'DEMO-2', parentId: epic })).toMatchObject({ op: 'setParent', item: { parentId: epic, version: '4' } })
    expect(await success('issue_update', { id: 'DEMO-2', parentId: 'DEMO-1' })).toMatchObject({ item: { version: '4' } })
    expect(await success('issue_update', { id: 'DEMO-2', onBoard: false })).toMatchObject({ op: 'setPlacement', item: { placement: 'backlog', version: '5' } })
    expect(await success('issue_update', { id: 'DEMO-2', onBoard: false })).toMatchObject({ item: { version: '5' } })
    await success('issue_link_create', { key: 'DEMO-2', relation: 'blocks', otherKey: 'DEMO-3' })
    expect(await history('DEMO-2')).toEqual([
      { field: 'status', from: '할 일', to: '완료', writeId: null },
      { field: 'title', from: 'Item 1', to: 'Renamed', writeId: null },
      { field: 'parent', from: null, to: 'DEMO-1', writeId: null },
      { field: 'placement', from: 'board', to: 'backlog', writeId: null },
      { field: 'relation', from: null, to: 'blocks DEMO-3', writeId: null },
    ])
    await failure('issue_history_list', { issueId: 'DEMO-404' }, 'not_found')
    await failure('issue_history_list', { issueId: 'DEMO-2', cursor: 'x' }, 'invalid_argument')
    await failure('issue_history_list', { issueId: 'DEMO-2', limit: 10 }, 'invalid_argument')

    // C4 순환·종류·낡은 판 · 떼기는 null 만.
    await failure('issue_update', { id: 'DEMO-1', parentId: 'DEMO-2' }, 'work_rejected')
    // 연결은 판을 올리지 않는다(이력만) — 지금 판은 5.
    expect((await failure('issue_update', { id: 'DEMO-2', parentId: null, ifVersion: '1' }, 'work_conflict')).resources).toMatchObject({ current: { key: 'DEMO-2', version: '5' } })
    await failure('issue_update', { id: 'DEMO-2', parentId: 'none' }, 'invalid_argument')
    await failure('issue_update', { id: 'DEMO-2', parentId: 'NONE' }, 'invalid_argument')
    await failure('issue_update', { id: 'DEMO-2', parentId: '' }, 'invalid_argument')
    expect(await success('issue_update', { id: 'DEMO-2', parentId: null, clientWriteId: 'detach-1' })).toMatchObject({ item: { parentId: null, version: '6' } })
    expect(await failure('issue_update', { id: 'DEMO-2', onBoard: true, ifVersion: '5' }, 'work_conflict')).toMatchObject({ resources: { current: { version: '6' } } })

    // C6 갈래 섞기 — 세 조합 모두 저장 전 거절.
    const before = { version: (await item('DEMO-2')).version, rows: (await history('DEMO-2')).length }
    for (const args of [{ title: 'Mixed', parentId: 'DEMO-1' }, { priority: 'high', onBoard: true }, { description: null, onBoard: true }, { dueAt: null, parentId: null }, { parentId: 'DEMO-1', onBoard: true }]) {
      const body = await failure('issue_update', { id: 'DEMO-2', ...args }, 'invalid_argument')
      expect(String(body.message), JSON.stringify(args)).toMatch(/one group/)
    }
    await failure('issue_update', { id: 'DEMO-2', ifVersion: '6' }, 'invalid_argument')
    expect({ version: (await item('DEMO-2')).version, rows: (await history('DEMO-2')).length }).toEqual(before)
  }, 120_000)

  it('C7 issue_list 거르기·검색 — 6칸·조합·자손·q·쪽 나눔 · parentId+rootId 거절 · 뺀 칸 거절 · 필터 없는 목록 = CLI 목록', async () => {
    const data = userData()
    const space = seedTree({ data })
    const { success, failure } = await start(data)
    const keys = async (args: Record<string, unknown>) => (await success('issue_list', { spaceKey: space, ...args })).items.map((entry: { key: string }) => entry.key)
    const root = (await success('issue_by_key', { key: 'DEMO-1' })).item.id
    expect(await keys({ kind: 'checkpoint' })).toEqual(['DEMO-2'])
    expect(await keys({ parentId: 'DEMO-6' })).toEqual(['DEMO-7'])
    expect(await keys({ rootId: root })).toEqual(['DEMO-2', 'DEMO-3', 'DEMO-4', 'DEMO-5'])
    expect(await keys({ categoryKey: 'done', rootId: 'DEMO-1' })).toEqual(['DEMO-4'])
    expect(await keys({ onBoard: false, kind: 'bug' })).toEqual(['DEMO-3'])
    expect(await keys({ onBoard: true, categoryKey: 'todo' })).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-6', 'DEMO-7', ...keyRange({ from: 9, to: 59, step: 2 })])
    expect(await keys({ q: 'checkpoint alpha' })).toEqual(['DEMO-2'])
    expect(await keys({ q: 'NEEDLE' })).toEqual(['DEMO-3'])
    expect(await keys({ q: 'no such words' })).toEqual([])
    const first = await success('issue_list', { spaceKey: space, kind: 'task' })
    expect(first.items).toHaveLength(100)
    const second = await success('issue_list', { spaceKey: space, kind: 'task', cursor: first.nextCursor })
    expect(second.nextCursor).toBeNull()
    const tasks = [...first.items, ...second.items].map((entry: { key: string }) => entry.key)
    expect(tasks).toEqual(['DEMO-4', 'DEMO-5', ...keyRange({ from: 8, to: 160 })])
    expect(new Set(tasks).size).toBe(tasks.length)
    // MCP map 층 거절임을 문구로 가른다 — 뒤 CLI 손검증도 같은 code 로 거절하므로(「work list takes only one of --parent, --root」) code 만으로는 못 가른다(LIFE-901 final C14).
    expect((await failure('issue_list', { spaceKey: space, parentId: 'DEMO-1', rootId: 'DEMO-1' }, 'invalid_argument')).message).toBe('Give at most one of parentId or rootId.')
    await failure('issue_list', { spaceKey: space, rootId: 'DEMO-404' }, 'not_found')
    // LIFE-862 이 archived 를 받는다(C10ⓐ) — 모르는 값만 거절한다.
    for (const extra of [{ archived: 'archived' }, { goalId: 'g' }, { limit: 10 }, { paginate: true }, { orderBy: 'dueAt' }, { updatedSince: '2026-01-01T00:00:00Z' }, { dueBefore: '2026-01-01T00:00:00Z' }]) await failure('issue_list', { spaceKey: space, ...extra }, 'invalid_argument')
    // ⓖ 필터 없는 목록은 지금 경로 그대로 — CLI 목록과 같은 결과.
    const plain = await success('issue_list', { spaceKey: space })
    const cli = await runCorral({ args: ['work', 'list', '--space', space, '--json'], userData: data })
    expect(plain).toEqual(JSON.parse(cli.stdout).result)
    expect(plain.items.map((entry: { key: string }) => entry.key)).toEqual(keyRange({ from: 1, to: 100 }))
  }, 120_000)

  it('C8 clientWriteId — 쓰기 5도구 → 이력 writeId(연결은 양쪽) · 없으면 null · 모양 밖 거절 · 저장 0', async () => {
    const data = userData()
    const space = seed(data)
    const { success, failure, history, item } = await start(data)
    await success('issue_create', { spaceKey: space, title: 'Epic', kind: 'epic' })
    await success('issue_create', { spaceKey: space, title: 'Child', kind: 'task', parentId: 'DEMO-1', clientWriteId: 'mcp-create' })
    await success('issue_create', { spaceKey: space, title: 'Other', kind: 'task' })
    await success('issue_update', { id: 'DEMO-2', title: 'Child 2', clientWriteId: 'mcp-update' })
    await success('issue_transition', { key: 'DEMO-2', toCategoryKey: 'done', clientWriteId: 'mcp-transition' })
    const linkId = (await success('issue_link_create', { key: 'DEMO-2', relation: 'blocks', otherKey: 'DEMO-3', clientWriteId: 'mcp-link' })).relation.id
    await success('issue_link_delete', { key: 'DEMO-2', linkId, clientWriteId: 'mcp-unlink' })
    // r1 A — issue_update 의 parentId·onBoard 갈래도 clientWriteId 를 그 쓰기에 싣는다.
    await success('issue_update', { id: 'DEMO-2', onBoard: false, clientWriteId: 'mcp-place' })
    await success('issue_update', { id: 'DEMO-2', parentId: null, clientWriteId: 'mcp-parent' })
    await success('issue_update', { id: 'DEMO-2', parentId: 'DEMO-1', ifVersion: '5', clientWriteId: 'mcp-reparent' })
    await success('issue_update', { id: 'DEMO-2', priority: 'low' })
    expect((await history('DEMO-1')).map((row) => [row.field, row.writeId])).toEqual([['child', 'mcp-create']])
    expect((await history('DEMO-2')).map((row) => [row.field, row.writeId])).toEqual([['title', 'mcp-update'], ['status', 'mcp-transition'], ['relation', 'mcp-link'], ['relation', 'mcp-unlink'],
      ['placement', 'mcp-place'], ['parent', 'mcp-parent'], ['parent', 'mcp-reparent'], ['priority', null]])
    expect((await history('DEMO-3')).map((row) => [row.field, row.writeId])).toEqual([['relation', 'mcp-link'], ['relation', 'mcp-unlink']])
    const before = { version: (await item('DEMO-3')).version, rows: (await history('DEMO-3')).length, items: (await success('issue_list', { spaceKey: space })).items.length }
    for (const bad of ['x'.repeat(65), 'has space', 'a/b', '']) {
      await failure('issue_create', { spaceKey: space, title: 'Bad', kind: 'task', clientWriteId: bad }, 'invalid_argument')
      await failure('issue_update', { id: 'DEMO-3', title: 'Bad', clientWriteId: bad }, 'invalid_argument')
      await failure('issue_transition', { key: 'DEMO-3', toCategoryKey: 'done', clientWriteId: bad }, 'invalid_argument')
      await failure('issue_link_create', { key: 'DEMO-3', relation: 'blocks', otherKey: 'DEMO-1', clientWriteId: bad }, 'invalid_argument')
      await failure('issue_link_delete', { key: 'DEMO-3', linkId: 'x', clientWriteId: bad }, 'invalid_argument')
    }
    await failure('issue_update', { id: 'DEMO-3', title: 'Bad', clientWriteId: 7 }, 'invalid_argument')
    expect({ version: (await item('DEMO-3')).version, rows: (await history('DEMO-3')).length, items: (await success('issue_list', { spaceKey: space })).items.length }).toEqual(before)
  }, 120_000)

  it('C11ⓒ tools/list — 새 도구 입력 칸 집합 · link 는 객체(모르는 칸 거절) · clientWriteId 는 pattern', async () => {
    const data = userData()
    const client = await Client.start(data)
    const listed = await client.modern('tools/list')
    const tools: { name: string; inputSchema: { properties: Record<string, { type: unknown; pattern?: string; additionalProperties?: boolean }>; required: string[] } }[] = JSON.parse(JSON.stringify(listed.result?.tools))
    const fields = Object.fromEntries(tools.map((tool) => [tool.name, Object.keys(tool.inputSchema.properties).sort()]))
    expect(fields).toMatchObject({
      issue_list: ['archived', 'categoryKey', 'cursor', 'kind', 'onBoard', 'parentId', 'q', 'rootId', 'spaceKey'],
      issue_create: ['categoryKey', 'clientWriteId', 'description', 'kind', 'onBoard', 'parentId', 'priority', 'spaceKey', 'statusKey', 'title'],
      issue_update: ['clientWriteId', 'description', 'dueAt', 'id', 'ifVersion', 'kind', 'onBoard', 'parentId', 'priority', 'title'],
      issue_transition: ['clientWriteId', 'id', 'ifVersion', 'key', 'resolution', 'toCategoryKey', 'toStatusLabel'],
      issue_link_create: ['clientWriteId', 'id', 'key', 'otherKey', 'relation'],
      issue_link_delete: ['clientWriteId', 'id', 'key', 'linkId'],
      issue_work_link_add: ['issueId', 'link', 'machine', 'repo'],
      issue_work_link_remove: ['issueId', 'link', 'machine'],
      issue_work_link_list: ['issueId'],
      issue_history_list: ['issueId'],
    })
    const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool.inputSchema]))
    expect(byName.issue_work_link_add?.properties.link).toMatchObject({ type: 'object', additionalProperties: false })
    expect(byName.issue_work_link_add?.required).toEqual(['issueId', 'link'])
    expect(byName.issue_link_create?.required).toEqual(['relation', 'otherKey'])
    expect(byName.issue_update?.properties.clientWriteId?.pattern).toBe('^[A-Za-z0-9_-]{1,64}$')
    // r3 U — 상한은 앞뒤 공백을 뗀 길이라 스키마 maxLength(원문 길이)로 적지 않는다.
    expect(byName.issue_work_link_add?.properties.machine).toMatchObject({ type: 'string', minLength: 1 })
    expect(byName.issue_work_link_add?.properties.machine).not.toHaveProperty('maxLength')
    // r1 E — 부가 값은 null 도(목록 응답 그대로), 핵심 값은 문자열만.
    const link = JSON.parse(JSON.stringify(byName.issue_work_link_remove?.properties.link))
    for (const extra of ['repoRoot', 'state', 'agent']) expect(link.properties[extra].type, extra).toEqual(['string', 'null'])
    for (const main of ['path', 'name', 'url', 'sessionId']) expect(link.properties[main].type, main).toBe('string')
  }, 30_000)
})

describe('LIFE-901 r3 R — agent-context 의 mcp 안내 Tools 줄 = MCP_TOOLS', () => {
  it('registry 의 mcp spec notes 「Tools:」 줄 이름 집합이 도구 목록 이름 집합과 같다', () => {
    const note = foundationSpecs.find((spec) => spec.command === 'mcp')?.notes.find((line) => line.startsWith('Tools: '))
    expect(note).toBeDefined()
    const listed = (note ?? '').slice('Tools: '.length).split('.')[0]?.split(',').map((name) => name.trim()).filter((name) => name.length > 0) ?? []
    expect(new Set(listed)).toEqual(new Set(MCP_TOOLS.map((tool) => tool.name)))
    expect(listed).toHaveLength(MCP_TOOLS.length)
  })
})
