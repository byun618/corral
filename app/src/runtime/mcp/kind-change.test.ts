// 종류 바꾸기 MCP (기준 C7) — 실제 `corral mcp` 자식 프로세스에 줄 단위 JSON-RPC 로 issue_update `kind` 를 친다.
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ChildProcess } from 'node:child_process'
import { startRuntime } from '../server.js'
import { LOCAL_DB_FILE, openLocalDb } from '../local-work/db.js'
import { LocalWorkStore } from '../local-work/store.js'
import { startCorral } from '../work/spawn-cli.js'
import { MCP_TOOLS } from './index.js'

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

function userData(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-'))
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

/** DEMO-1 epic ─ DEMO-2 task. */
function seed(data: string): void {
  const opened = openLocalDb({ file: path.join(data, LOCAL_DB_FILE) })
  try {
    const store = new LocalWorkStore({ db: opened.db, deviceId: opened.deviceId })
    const made = store.insertSpace({ prefix: 'DEMO', name: 'DEMO space' })
    if (!made.ok) throw new Error(made.error.message)
    const epic = store.answer({ call: { op: 'createItem', spaceKey: made.space.key, parentId: null, kindKey: 'epic', title: 'Epic' }, writeId: null })
    if (!epic.ok || epic.result.op !== 'createItem') throw new Error('seed')
    store.answer({ call: { op: 'createItem', spaceKey: made.space.key, parentId: epic.result.item.id, kindKey: 'task', title: 'Task' }, writeId: null })
  } finally {
    opened.db.close()
  }
}

async function runtimeOn(data: string): Promise<void> {
  const registry = process.env.CORRAL_REGISTRY
  process.env.CORRAL_REGISTRY = path.join(data, 'repos.json')
  cleanups.push(() => { if (registry === undefined) delete process.env.CORRAL_REGISTRY; else process.env.CORRAL_REGISTRY = registry })
  const runtime = await startRuntime({ userData: data })
  cleanups.push(() => runtime.close())
}

type Message = { id?: unknown; result?: Record<string, unknown>; error?: { code: number; message: string } }
const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} }

class Client {
  private buffer = ''
  private next = 1
  private waiters = new Map<unknown, (message: Message) => void>()
  constructor(readonly child: ChildProcess) {
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      this.buffer += chunk
      let end = this.buffer.indexOf('\n')
      while (end >= 0) {
        const message: Message = JSON.parse(this.buffer.slice(0, end))
        this.buffer = this.buffer.slice(end + 1)
        this.waiters.get(message.id)?.(message)
        end = this.buffer.indexOf('\n')
      }
    })
  }
  static async start(data: string): Promise<Client> {
    const client = new Client(await startCorral({ args: ['mcp'], userData: data }))
    cleanups.push(() => client.close())
    return client
  }
  request(method: string, params: Record<string, unknown> = {}): Promise<Message> {
    const id = this.next++
    return new Promise((resolve) => {
      this.waiters.set(id, resolve)
      this.child.stdin?.write(JSON.stringify({ jsonrpc: '2.0', id, method, params: { ...params, _meta: META } }) + '\n')
    })
  }
  async call(tool: string, args: Record<string, unknown>): Promise<{ isError: boolean; body: Record<string, unknown> }> {
    const message = await this.request('tools/call', { name: tool, arguments: args })
    const content = message.result?.content
    const text = Array.isArray(content) && typeof content[0]?.text === 'string' ? content[0].text : 'null'
    return { isError: message.result?.isError === true, body: JSON.parse(text) }
  }
  close(): Promise<void> {
    if (this.child.exitCode !== null) return Promise.resolve()
    const exited = new Promise<void>((resolve) => this.child.once('exit', () => resolve()))
    this.child.stdin?.end()
    return exited
  }
}

describe('MCP issue_update kind (C7)', () => {
  it('도구 정의 — issue_update 에 kind 칸이 있고 work kind 로 이어진다', () => {
    const tool = MCP_TOOLS.find((entry) => entry.name === 'issue_update')
    expect(tool?.fields.find((field) => field.name === 'kind')).toMatchObject({ type: 'string', minLength: 1 })
    expect(tool?.map({ id: 'DEMO-2', kind: 'bug', ifVersion: '3', clientWriteId: 'w' })).toEqual({ command: 'work kind', args: ['DEMO-2'], flags: { to: 'bug', 'if-version': '3', 'write-id': 'w' } })
  })

  it('tools/list 스키마에 kind · tools/call 성공·거절·같은 종류 · 다른 칸과 섞으면 저장 전 거절', async () => {
    const data = userData()
    seed(data)
    await runtimeOn(data)
    const client = await Client.start(data)
    const listed = await client.request('tools/list')
    const tools = listed.result?.tools
    const update = Array.isArray(tools) ? tools.find((tool: { name: string }) => tool.name === 'issue_update') : undefined
    expect(update?.inputSchema?.properties?.kind).toMatchObject({ type: 'string', minLength: 1 })
    expect(String(update?.description)).toContain('kind')

    const item = async (key: string): Promise<{ version: string; kind: { key: string } }> => {
      const answer = await client.call('issue_by_key', { key })
      expect(answer.isError).toBe(false)
      return JSON.parse(JSON.stringify(answer.body)).item
    }
    const history = async (key: string): Promise<{ field: string; from: string | null; to: string | null; writeId: string | null }[]> => {
      const answer = await client.call('issue_history_list', { issueId: key })
      return JSON.parse(JSON.stringify(answer.body)).entries
    }

    // 성공 — 에픽 아래 작업 → 버그.
    const before = await item('DEMO-2')
    const done = await client.call('issue_update', { id: 'DEMO-2', kind: 'bug', ifVersion: before.version, clientWriteId: 'mcp-kind-1' })
    expect(done).toMatchObject({ isError: false, body: { op: 'changeKind', item: { key: 'DEMO-2', kind: { key: 'bug' }, version: String(Number(before.version) + 1) } } })
    expect((await history('DEMO-2')).filter((entry) => entry.field === 'kind')).toMatchObject([{ from: '작업', to: '버그', writeId: 'mcp-kind-1' }])

    // 규칙 거절 — 에픽 아래 버그 → 에픽(부모가 받지 않음).
    const refused = await client.call('issue_update', { id: 'DEMO-2', kind: 'epic' })
    expect(refused).toMatchObject({ isError: true, body: { code: 'work_rejected', message: expect.stringContaining('DEMO-1') } })

    // 같은 종류 — 판 그대로.
    const current = await item('DEMO-2')
    expect(await client.call('issue_update', { id: 'DEMO-2', kind: 'bug' })).toMatchObject({ isError: false, body: { item: { version: current.version } } })

    // 섞기 — 저장 전 거절, 판·이력 그대로.
    const rows = (await history('DEMO-2')).length
    for (const args of [{ kind: 'task', title: 'Mixed' }, { kind: 'task', parentId: null }, { kind: 'task', onBoard: false }, { kind: 'task', priority: 'high' }]) {
      const answer = await client.call('issue_update', { id: 'DEMO-2', ...args })
      expect(answer, JSON.stringify(args)).toMatchObject({ isError: true, body: { code: 'invalid_argument', outcome: 'not_started', message: expect.stringMatching(/one group/) } })
    }
    // 빈 kind — 스키마 거절.
    expect(await client.call('issue_update', { id: 'DEMO-2', kind: '' })).toMatchObject({ isError: true, body: { code: 'invalid_argument' } })
    expect(await item('DEMO-2')).toEqual(current)
    expect((await history('DEMO-2')).length).toBe(rows)
  }, 60_000)
})
