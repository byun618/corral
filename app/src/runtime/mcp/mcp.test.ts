// LIFE-861 C4·C5·C6ⓑⓒ — 실제 CLI `corral mcp` 를 자식 프로세스로 띄워 stdin/stdout 줄 단위 JSON-RPC 로 잰다.
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ChildProcess } from 'node:child_process'
import { startRuntime } from '../server.js'
import { LOCAL_DB_FILE, openLocalDb } from '../local-work/db.js'
import { LocalWorkStore } from '../local-work/store.js'
import { startCorral } from '../work/spawn-cli.js'
import net from 'node:net'
import { PassThrough } from 'node:stream'
import type { Invocation, RpcResponse } from '../contracts.js'
import { LEGACY_VERSIONS, MCP_LEGACY_METHODS, MCP_TOOLS, MODERN_VERSIONS, serveMcp } from './index.js'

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
const D2_TOOLS = ['space_list', 'status_list', 'issue_list', 'issue_get', 'issue_by_key', 'issue_create', 'issue_update', 'issue_transition', 'issue_comment_add', 'issue_comment_list']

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
  it('ⓐ 도구 이름 집합 = 00-analysis D2 「넣는다」', () => {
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
    await failure('issue_list', { spaceKey: space, q: 'search' }, 'invalid_argument')
    await failure('issue_get', { id: 'missing' }, 'not_found')
    await failure('issue_by_key', { key: 'DEMO-404' }, 'not_found')
    await failure('issue_create', { spaceKey: space, title: 'x', kind: 'task', goalId: 'g' }, 'invalid_argument')
    await failure('issue_create', { spaceKey: space, title: 'x', kind: 'task', categoryKey: 'todo', statusKey: 'todo' }, 'invalid_argument')
    await failure('issue_update', { id: parentId }, 'invalid_argument')
    await failure('issue_update', { id: parentId, kind: 'bug' }, 'invalid_argument')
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
