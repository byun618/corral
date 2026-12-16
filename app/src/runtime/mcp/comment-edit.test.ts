// 코멘트 수정·삭제 MCP 도구(C6 · 묶음 B6) — 도구 표·필드 스키마·도구 → CLI 매핑, 그리고 `corral mcp` 자식 프로세스로 격리 런타임에 친다(archive-delete.test.ts 방식).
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
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'c20m-'))
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

function seed(data: string): string {
  const opened = openLocalDb({ file: path.join(data, LOCAL_DB_FILE) })
  try {
    const store = new LocalWorkStore({ db: opened.db, deviceId: opened.deviceId })
    const made = store.insertSpace({ prefix: 'DEMO', name: 'DEMO space' })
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

type Message = { id?: unknown; result?: Record<string, unknown> }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** tools/list 답에서 한 도구의 inputSchema — 없으면 시험 실패. */
function inputSchemaOf({ tools, name }: { tools: unknown; name: string }): Record<string, unknown> {
  const tool = Array.isArray(tools) ? tools.find((each) => isRecord(each) && each.name === name) : undefined
  if (!isRecord(tool) || !isRecord(tool.inputSchema)) throw new Error(`tools/list 에 ${name} 의 inputSchema 가 없다`)
  return tool.inputSchema
}
const MODERN_META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} }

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

describe('C6 MCP — 코멘트 수정·삭제', () => {
  it('도구 표 — 이름(LA 와 같다)·설명(멱등 아님·되돌릴 수 없음)·도구 인자 → CLI 명령·플래그', () => {
    const update = MCP_TOOLS.find((tool) => tool.name === 'issue_comment_update')
    const remove = MCP_TOOLS.find((tool) => tool.name === 'issue_comment_delete')
    if (update === undefined || remove === undefined) throw new Error('도구 없음')
    expect(update.description).toContain('Not idempotent')
    expect(remove.description).toContain('This cannot be undone')
    expect(remove.description).toContain('Not idempotent')
    expect(update.map({ issueId: 'DEMO-1', id: 'c-1', body: '고침' })).toEqual({ command: 'work comment-update', flags: { comment: 'c-1', body: '고침' }, args: ['DEMO-1'] })
    expect(remove.map({ issueId: 'item-id', id: 'c-1' })).toEqual({ command: 'work comment-delete', flags: { comment: 'c-1' }, args: ['item-id'] })
    // 기존 코멘트 도구 바로 뒤(CORR-19 와 겹치는 목록 — 끝에 덧붙이지 않는다).
    const names = MCP_TOOLS.map((tool) => tool.name)
    expect(names.slice(names.indexOf('issue_comment_add'), names.indexOf('issue_comment_add') + 4)).toEqual(['issue_comment_add', 'issue_comment_list', 'issue_comment_update', 'issue_comment_delete'])
  })

  it('tools/list 스키마 — 필수·minLength 가 CLI 검사와 같은 뜻 · 공백뿐인 body·id 는 연결 전 거절 · 실제 수정·삭제·거절', async () => {
    const data = userData()
    const demo = seed(data)
    await runtimeOn(data)
    const client = await Client.start(data)
    const listed = await client.request('tools/list', {})
    const update = inputSchemaOf({ tools: listed.result?.tools, name: 'issue_comment_update' })
    const remove = inputSchemaOf({ tools: listed.result?.tools, name: 'issue_comment_delete' })
    expect(update.required).toEqual(['issueId', 'id', 'body'])
    expect(remove.required).toEqual(['issueId', 'id'])
    for (const field of ['issueId', 'id', 'body']) expect(isRecord(update.properties) ? update.properties[field] : undefined, field).toMatchObject({ type: 'string', minLength: 1 })
    expect(isRecord(remove.properties) ? Object.keys(remove.properties).sort() : undefined).toEqual(['id', 'issueId'])
    expect(update.additionalProperties).toBe(false)

    const success = async (tool: string, args: Record<string, unknown>) => {
      const answer = await client.call(tool, args)
      expect(answer.isError, `${tool} ${JSON.stringify(answer.body)}`).toBe(false)
      return JSON.parse(JSON.stringify(answer.body))
    }
    const failure = async ({ tool, args, code, message }: { tool: string; args: Record<string, unknown>; code: string; message?: string }) => {
      const answer = await client.call(tool, args)
      expect(answer, `${tool} ${JSON.stringify(args)}`).toMatchObject({ isError: true, body: message === undefined ? { code, outcome: 'not_started' } : { code, message, outcome: 'not_started' } })
    }
    const item = (await success('issue_create', { spaceKey: demo, title: 'One', kind: 'task' })).item
    const otherItem = (await success('issue_create', { spaceKey: demo, title: 'Two', kind: 'task' })).item
    const first = (await success('issue_comment_add', { issueId: item.id, body: 'first' })).comment
    const second = (await success('issue_comment_add', { issueId: 'DEMO-1', body: 'second' })).comment
    const other = (await success('issue_comment_add', { issueId: otherItem.id, body: 'other' })).comment

    expect(await success('issue_comment_update', { issueId: 'DEMO-1', id: first.id, body: 'first — edited' })).toEqual({ op: 'updateComment', comment: { ...first, body: 'first — edited' } })
    await failure({ tool: 'issue_comment_update', args: { issueId: 'DEMO-1', id: first.id, body: '  \n\t ' }, code: 'invalid_argument' })
    await failure({ tool: 'issue_comment_update', args: { issueId: 'DEMO-1', id: '   ', body: 'x' }, code: 'invalid_argument' })
    await failure({ tool: 'issue_comment_update', args: { issueId: 'DEMO-1', id: other.id, body: 'x' }, code: 'work_rejected', message: '이 작업에 없는 코멘트입니다 — 이미 지워졌을 수 있습니다.' })
    expect(await success('issue_comment_delete', { issueId: item.id, id: second.id })).toEqual({ op: 'deleteComment', itemId: item.id, commentId: second.id })
    await failure({ tool: 'issue_comment_delete', args: { issueId: item.id, id: second.id }, code: 'work_rejected', message: '이 작업에 없는 코멘트입니다 — 이미 지워졌을 수 있습니다.' })
    await failure({ tool: 'issue_comment_delete', args: { issueId: 'DEMO-404', id: first.id }, code: 'not_found' })
    expect((await success('issue_comment_list', { issueId: 'DEMO-1' })).comments.map((entry: { body: string }) => entry.body)).toEqual(['first — edited'])
    expect((await success('issue_comment_list', { issueId: 'DEMO-2' })).comments.map((entry: { body: string }) => entry.body)).toEqual(['other'])
  }, 60_000)
})
