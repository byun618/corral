// LIFE-862 C10 — `corral mcp` 자식 프로세스로 새 도구(보관·꺼내기·삭제·스페이스 수정·보관·꺼내기·삭제)와 목록의 archived 입력을 친다(mcp.test.ts 방식).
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
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'l862m-'))
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

function seed(data: string): { demo: string; alt: string } {
  const opened = openLocalDb({ file: path.join(data, LOCAL_DB_FILE) })
  try {
    const store = new LocalWorkStore({ db: opened.db, deviceId: opened.deviceId })
    const space = (prefix: string): string => {
      const made = store.insertSpace({ prefix, name: `${prefix} space` })
      if (!made.ok) throw new Error(made.error.message)
      return made.space.key
    }
    return { demo: space('DEMO'), alt: space('ALT') }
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

type Message = { id?: unknown; result?: Record<string, unknown> }
const MODERN_META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} }

/** 새 판(2026-07-28) 요청만 쓰는 작은 클라이언트 — 줄마다 JSON-RPC 하나. */
class Client {
  private buffer = ''
  private next = 1
  private readonly waiters = new Map<unknown, (message: Message) => void>()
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
    cleanups.push(async () => { await client.close() })
    return client
  }
  request(method: string, params: Record<string, unknown>): Promise<Message> {
    const id = this.next++
    return new Promise((resolve) => {
      this.waiters.set(id, resolve)
      this.child.stdin?.write(JSON.stringify({ jsonrpc: '2.0', id, method, params: { ...params, _meta: MODERN_META } }) + '\n')
    })
  }
  async call(tool: string, args: Record<string, unknown>): Promise<{ isError: boolean; body: Record<string, unknown> }> {
    const message = await this.request('tools/call', { name: tool, arguments: args })
    const content = message.result?.content
    const text = Array.isArray(content) && typeof content[0]?.text === 'string' ? content[0].text : 'null'
    return { isError: message.result?.isError === true, body: JSON.parse(text) }
  }
  close(): Promise<number | null> {
    if (this.child.exitCode !== null) return Promise.resolve(this.child.exitCode)
    const exited = new Promise<number | null>((resolve) => this.child.once('exit', (code) => resolve(code)))
    this.child.stdin?.end()
    return exited
  }
}

const NEW_TOOLS = ['issue_archive', 'issue_unarchive', 'issue_delete', 'space_update', 'space_archive', 'space_unarchive', 'space_delete']

describe('LIFE-862 C10 MCP', () => {
  it('ⓐⓑ 새 도구마다 성공 1회·실패 1회(삭제는 확인 칸 불일치) · issue_list/space_list 의 archived(exclude·only·all)', async () => {
    const data = userData()
    const { demo, alt } = seed(data)
    await runtimeOn(data)
    const client = await Client.start(data)
    const success = async (tool: string, args: Record<string, unknown>) => {
      const answer = await client.call(tool, args)
      expect(answer.isError, `${tool} ${JSON.stringify(answer.body)}`).toBe(false)
      return JSON.parse(JSON.stringify(answer.body))
    }
    const failure = async ({ tool, args, code, message }: { tool: string; args: Record<string, unknown>; code: string; message?: string }) => {
      const answer = await client.call(tool, args)
      expect(answer, `${tool} ${JSON.stringify(args)}`).toMatchObject({ isError: true, body: message === undefined ? { code, outcome: 'not_started' } : { code, message, outcome: 'not_started' } })
    }
    const keys = async (args: Record<string, unknown>): Promise<string[]> => (await success('issue_list', args)).items.map((entry: { key: string }) => entry.key)
    const prefixes = async (args: Record<string, unknown>): Promise<string[]> => (await success('space_list', args)).spaces.map((entry: { keyPrefix: string }) => entry.keyPrefix)
    const parent = (await success('issue_create', { spaceKey: demo, title: 'Parent', kind: 'epic' })).item
    await success('issue_create', { spaceKey: demo, title: 'Child', kind: 'task', parentId: parent.id })
    const loose = (await success('issue_create', { spaceKey: demo, title: 'Loose', kind: 'task' })).item

    // issue_archive · issue_unarchive (LA 와 같은 이름·입력 id — 키도 받는다)
    expect(await success('issue_archive', { id: loose.id, clientWriteId: 'mcp-archive' })).toMatchObject({ op: 'archiveItem', item: { key: 'DEMO-3', archived: true } })
    await failure({ tool: 'issue_archive', args: { id: 'DEMO-3' }, code: 'work_rejected', message: 'DEMO-3 은(는) 이미 보관된 작업입니다.' })
    expect(await keys({ spaceKey: demo })).toEqual(['DEMO-1', 'DEMO-2'])
    expect(await keys({ spaceKey: demo, archived: 'exclude' })).toEqual(['DEMO-1', 'DEMO-2'])
    expect(await keys({ spaceKey: demo, archived: 'only' })).toEqual(['DEMO-3'])
    expect(await keys({ spaceKey: demo, archived: 'all' })).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-3'])
    await failure({ tool: 'issue_list', args: { spaceKey: demo, archived: 'archived' }, code: 'invalid_argument' })
    expect(await success('issue_unarchive', { id: 'demo-3' })).toMatchObject({ op: 'unarchiveItem', item: { key: 'DEMO-3' } })
    await failure({ tool: 'issue_unarchive', args: { id: loose.id }, code: 'work_rejected', message: 'DEMO-3 은(는) 보관된 작업이 아닙니다.' })
    expect((await success('issue_history_list', { issueId: loose.id })).entries.map((entry: { field: string; writeId: string | null }) => [entry.field, entry.writeId])).toEqual([['archive', 'mcp-archive'], ['archive', null]])

    // issue_delete — 확인 칸 필수·불일치 거절·자식 있음 거절
    await failure({ tool: 'issue_delete', args: { id: loose.id, confirmKey: 'DEMO-2' }, code: 'work_rejected', message: '확인 키가 지울 작업의 키(DEMO-3)와 다릅니다 — 아무것도 지우지 않았습니다.' })
    await failure({ tool: 'issue_delete', args: { id: loose.id }, code: 'invalid_argument' })
    await failure({ tool: 'issue_delete', args: { id: parent.id, confirmKey: 'DEMO-1' }, code: 'work_rejected', message: '하위 작업 1개를 먼저 옮기거나 지우세요 — DEMO-1 을(를) 지우지 않았습니다.' })
    expect(await keys({ spaceKey: demo })).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-3'])
    expect(await success('issue_delete', { id: loose.id, confirmKey: 'DEMO-3' })).toEqual({ op: 'deleteItem', itemId: loose.id, key: 'DEMO-3' })
    await failure({ tool: 'issue_by_key', args: { key: 'DEMO-3' }, code: 'not_found' })

    // space_update — 이름·설명, 접두사 칸은 모르는 칸
    expect(await success('space_update', { spaceKey: demo, name: 'Demo renamed', description: 'notes' })).toMatchObject({ op: 'updateSpace', space: { name: 'Demo renamed', description: 'notes', keyPrefix: 'DEMO' } })
    expect(await success('space_update', { spaceKey: demo, description: null })).toMatchObject({ op: 'updateSpace', space: { description: null } })
    await failure({ tool: 'space_update', args: { spaceKey: demo, prefix: 'NEW' }, code: 'invalid_argument' })
    await failure({ tool: 'space_update', args: { spaceKey: demo, name: 'x'.repeat(201) }, code: 'work_rejected', message: '스페이스 이름을 1~200자로 쓰세요.' })

    // space_archive · space_unarchive · space_list archived
    expect(await success('space_archive', { spaceKey: alt })).toMatchObject({ op: 'archiveSpace', space: { keyPrefix: 'ALT', archived: true } })
    await failure({ tool: 'space_archive', args: { spaceKey: alt }, code: 'work_rejected', message: 'ALT 스페이스는 이미 보관됐습니다.' })
    expect(await prefixes({})).toEqual(['DEMO'])
    expect(await prefixes({ archived: 'only' })).toEqual(['ALT'])
    expect(await prefixes({ archived: 'all' })).toEqual(['DEMO', 'ALT'])
    await failure({ tool: 'issue_create', args: { spaceKey: alt, title: 'No', kind: 'task' }, code: 'work_rejected', message: '보관된 스페이스에는 작업을 만들 수 없습니다 — 먼저 스페이스를 꺼내세요.' })
    expect(await success('space_unarchive', { spaceKey: 'ALT' })).toMatchObject({ op: 'unarchiveSpace', space: { keyPrefix: 'ALT' } })
    await failure({ tool: 'space_unarchive', args: { spaceKey: 'ALT' }, code: 'work_rejected', message: 'ALT 스페이스는 보관된 스페이스가 아닙니다.' })

    // space_delete — 확인 접두사 불일치 거절, 맞으면 통째로
    await failure({ tool: 'space_delete', args: { spaceKey: demo, confirmPrefix: 'ALT' }, code: 'work_rejected', message: '확인 접두사가 지울 스페이스의 접두사(DEMO)와 다릅니다 — 아무것도 지우지 않았습니다.' })
    await failure({ tool: 'space_delete', args: { spaceKey: demo }, code: 'invalid_argument' })
    expect(await success('space_delete', { spaceKey: demo, confirmPrefix: 'demo' })).toMatchObject({ op: 'deleteSpace', spaceKey: demo })
    expect(await prefixes({ archived: 'all' })).toEqual(['ALT'])
    await failure({ tool: 'issue_by_key', args: { key: 'DEMO-1' }, code: 'not_found' })
  }, 90_000)

  it('ⓒⓓ 도구 이름·입력 칸 · 삭제 도구 설명에 되돌릴 수 없다는 문장', async () => {
    const names = MCP_TOOLS.map((tool) => tool.name)
    for (const name of NEW_TOOLS) expect(names).toContain(name)
    const fields = Object.fromEntries(MCP_TOOLS.filter((tool) => NEW_TOOLS.includes(tool.name) || tool.name === 'issue_list' || tool.name === 'space_list').map((tool) => [tool.name, tool.fields.map((field) => field.name).sort()]))
    expect(fields).toEqual({
      space_list: ['archived'],
      issue_list: ['archived', 'categoryKey', 'cursor', 'kind', 'onBoard', 'parentId', 'q', 'rootId', 'spaceKey'],
      issue_archive: ['clientWriteId', 'id'],
      issue_unarchive: ['clientWriteId', 'id'],
      issue_delete: ['clientWriteId', 'confirmKey', 'id'],
      space_update: ['description', 'name', 'spaceKey'],
      space_archive: ['spaceKey'],
      space_unarchive: ['spaceKey'],
      space_delete: ['clientWriteId', 'confirmPrefix', 'spaceKey'],
    })
    for (const name of ['issue_delete', 'space_delete']) expect(MCP_TOOLS.find((tool) => tool.name === name)?.description).toContain('This cannot be undone')
    const archived = MCP_TOOLS.find((tool) => tool.name === 'issue_list')?.fields.find((field) => field.name === 'archived')
    expect(archived?.values).toEqual(['exclude', 'only', 'all'])
  })
})
