// `corral mcp` — 로컬 일감을 MCP 도구로 여는 stdio 서버 (LIFE-861 ②). 의존성 없이 직접 구현한다.
//
// - dual-era (규격 2026-07-28 basic/versioning): 요청 `params._meta["io.modelcontextprotocol/protocolVersion"]` 가 있으면 그 요청을 2026-07-28 로
//   상태 없이 답하고, `initialize` 가 오면 이 프로세스를 협상한 옛 판(2025-11-25 이하)으로 답한다. 두 판을 같은 프로세스에서 같이 받을 수 있다(MAY).
// - stdout 에는 JSON-RPC 메시지 줄만 쓴다(basic/transports/stdio). 진단은 stderr 에 메서드·판만 — 요청·결과 본문은 쓰지 않는다.
// - 도구 호출마다 런타임 소켓의 `work …` 명령을 새로 부른다 — 이 프로세스는 DB 를 열지 않고, 런타임이 없으면 서버는 뜬 채 호출마다 `isError` 로 답한다.
// - 오류 갈래 (server/tools Error Handling · schema InvalidParamsError): 모르는 도구·`arguments` 가 객체가 아닌 요청 = JSON-RPC -32602,
//   도구 인자 검증 실패·실행 실패(없는 키·충돌·런타임 없음) = `isError: true` 결과.

import readline from 'node:readline'
import type { Readable, Writable } from 'node:stream'
import { isRecord } from '../../shared/json.js'
import { WORK_PRIORITIES, WORK_RESOLUTIONS } from '../../shared/work.js'
import { RuntimeError, type Flags, type Invocation, type RpcResponse } from '../contracts.js'
import { RUNTIME_START_HINT } from '../transport.js'

export const MODERN_VERSIONS = ['2026-07-28']
/** 옛 판에만 있는 메서드(2026-07-28 changelog 가 없앴다) — `scripts/check-boundary.mjs` 가 이 목록으로 herdr 지문과 가른다. */
export const MCP_LEGACY_METHODS: readonly string[] = ['ping']
/** 옛 판 — 앞이 가장 새 판. 모르는 판을 제안하면 첫 판으로 답한다(2025-11-25 basic/lifecycle 판 협상). */
export const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18']
const META_VERSION = 'io.modelcontextprotocol/protocolVersion'
const META_CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities'
const META_SERVER = 'io.modelcontextprotocol/serverInfo'
const PARSE_ERROR = -32700, INVALID_REQUEST = -32600, METHOD_NOT_FOUND = -32601, INVALID_PARAMS = -32602, UNSUPPORTED_VERSION = -32022
const LIST_TTL_MS = 300_000
const INSTRUCTIONS = 'Local corral work items (spaces, items, statuses, comments). Needs the corral app (`corral open`) or a headless runtime (`corral serve`) running. Writes are not idempotent: after an unknown outcome check with issue_by_key/issue_list before resending.'

type Args = Record<string, string | boolean | null>
type Field = { name: string; type: 'string' | 'boolean'; nullable?: boolean; values?: readonly string[]; required?: boolean; minLength?: number; description: string }
type Mapped = { command: string; flags: Flags; args: string[] } | { problem: string }
type Tool = { name: string; description: string; fields: Field[]; map(args: Args): Mapped }

const CATEGORIES = ['todo', 'in_progress', 'done']

function str(args: Args, name: string): string | undefined {
  const value = args[name]
  return typeof value === 'string' ? value : undefined
}

/** 빈 값(undefined)은 플래그에서 뺀다. */
function flags(entries: Record<string, string | boolean | undefined>): Flags {
  const out: Flags = {}
  for (const [key, value] of Object.entries(entries)) if (value !== undefined) out[key] = value
  return out
}

function ref(args: Args): Mapped | string {
  const id = str(args, 'id'), key = str(args, 'key')
  if ((id === undefined) === (key === undefined)) return { problem: 'Give exactly one of id or key.' }
  return id ?? key ?? ''
}

const spaceKey: Field = { name: 'spaceKey', type: 'string', required: true, minLength: 1, description: 'Space key (today the space id) from space_list.' }
const issueId: Field = { name: 'issueId', type: 'string', required: true, minLength: 1, description: 'Item id (or its key such as DEMO-1).' }

/** 도구 목록 — 이름·입력 칸은 life-assistant `issue_*` 의 하위 집합 모양(같은 이름 = 같은 뜻·타입). 순서는 고정. 출력은 corral 작업 계약 JSON. */
export const MCP_TOOLS: Tool[] = [
  { name: 'space_list', description: 'List local work spaces (key, name, open count).', fields: [], map: () => ({ command: 'work spaces', flags: {}, args: [] }) },
  { name: 'status_list', description: 'List the statuses and kinds of a local space.', fields: [spaceKey], map: (args) => ({ command: 'work statuses', flags: flags({ space: str(args, 'spaceKey') }), args: [] }) },
  { name: 'issue_list', description: 'List items of a local space, 100 per page. Pass nextCursor back as cursor.', fields: [spaceKey, { name: 'cursor', type: 'string', minLength: 1, description: 'nextCursor from the previous page.' }],
    map: (args) => ({ command: 'work list', flags: flags({ space: str(args, 'spaceKey'), cursor: str(args, 'cursor') }), args: [] }) },
  { name: 'issue_get', description: 'Get one local item by id, with body, relations and work links.', fields: [{ name: 'id', type: 'string', required: true, minLength: 1, description: 'Item id.' }],
    map: (args) => ({ command: 'work get', flags: {}, args: [str(args, 'id') ?? ''] }) },
  { name: 'issue_by_key', description: 'Get one local item by its key such as DEMO-1 (prefix is case-insensitive).', fields: [{ name: 'key', type: 'string', required: true, minLength: 1, description: 'Item key, PREFIX-NUMBER.' }],
    map: (args) => ({ command: 'work get', flags: {}, args: [str(args, 'key') ?? ''] }) },
  { name: 'issue_create', description: 'Create a local item. Not idempotent: if the outcome is unknown, look it up before retrying.',
    fields: [spaceKey, { name: 'title', type: 'string', required: true, minLength: 1, description: 'Title.' }, { name: 'kind', type: 'string', required: true, minLength: 1, description: 'Kind key of the space (status_list kinds), e.g. task, bug, epic.' },
      { name: 'description', type: 'string', nullable: true, description: 'Body (markdown).' }, { name: 'priority', type: 'string', nullable: true, values: WORK_PRIORITIES, description: 'Priority.' },
      { name: 'parentId', type: 'string', nullable: true, minLength: 1, description: 'Parent item id (or key); the parent kind must allow this kind.' }, { name: 'onBoard', type: 'boolean', description: 'true = board (default), false = backlog.' },
      { name: 'categoryKey', type: 'string', values: CATEGORIES, description: 'Start in the first status of this category.' }, { name: 'statusKey', type: 'string', minLength: 1, description: 'Start in this status key (status_list). Not with categoryKey.' }],
    map: (args) => args.categoryKey !== undefined && args.statusKey !== undefined ? { problem: 'Give at most one of categoryKey or statusKey.' } : {
      command: 'work create', args: [],
      flags: flags({ space: str(args, 'spaceKey'), title: str(args, 'title'), kind: str(args, 'kind'), body: str(args, 'description'), priority: str(args, 'priority'), parent: str(args, 'parentId'),
        category: str(args, 'categoryKey'), status: str(args, 'statusKey'), backlog: args.onBoard === false ? true : undefined }),
    } },
  { name: 'issue_update', description: 'Change title, description, priority or due date of a local item. Use issue_transition for status.',
    fields: [{ name: 'id', type: 'string', required: true, minLength: 1, description: 'Item id (or key).' }, { name: 'title', type: 'string', minLength: 1, description: 'New title.' },
      { name: 'description', type: 'string', nullable: true, description: 'New body; null clears it.' }, { name: 'priority', type: 'string', nullable: true, values: WORK_PRIORITIES, description: 'New priority; null clears it.' },
      { name: 'dueAt', type: 'string', nullable: true, description: 'Due date, UTC ISO (2026-01-31T00:00:00Z); null clears it.' }, { name: 'ifVersion', type: 'string', minLength: 1, description: 'Refuse when the item version differs (conflict carries the current item).' }],
    map: (args) => {
      const changes = { title: str(args, 'title'), body: args.description === null ? '' : str(args, 'description'), priority: args.priority === null ? 'none' : str(args, 'priority'), due: args.dueAt === null ? 'none' : str(args, 'dueAt') }
      if (Object.values(changes).every((value) => value === undefined)) return { problem: 'Give at least one of title, description, priority, dueAt.' }
      return { command: 'work update', flags: flags({ ...changes, 'if-version': str(args, 'ifVersion') }), args: [str(args, 'id') ?? ''] }
    } },
  { name: 'issue_transition', description: 'Move a local item to another status, by status label or category. Exactly one of id/key and one of toStatusLabel/toCategoryKey.',
    fields: [{ name: 'id', type: 'string', minLength: 1, description: 'Item id.' }, { name: 'key', type: 'string', minLength: 1, description: 'Item key such as DEMO-1 (in place of id).' },
      { name: 'toStatusLabel', type: 'string', minLength: 1, description: 'Target status label (status_list).' }, { name: 'toCategoryKey', type: 'string', values: CATEGORIES, description: 'Target category; the first status of it.' },
      { name: 'resolution', type: 'string', nullable: true, values: WORK_RESOLUTIONS, description: 'For a done status (default completed).' }, { name: 'ifVersion', type: 'string', minLength: 1, description: 'Refuse when the item version differs.' }],
    map: (args) => {
      const item = ref(args)
      if (typeof item !== 'string') return item
      if ((args.toStatusLabel === undefined) === (args.toCategoryKey === undefined)) return { problem: 'Give exactly one of toStatusLabel or toCategoryKey.' }
      return { command: 'work status', args: [item], flags: flags({ 'to-label': str(args, 'toStatusLabel'), 'to-category': str(args, 'toCategoryKey'), resolution: str(args, 'resolution'), 'if-version': str(args, 'ifVersion') }) }
    } },
  { name: 'issue_comment_add', description: 'Add a comment to a local item. Not idempotent.', fields: [issueId, { name: 'body', type: 'string', required: true, minLength: 1, description: 'Comment text.' }],
    map: (args) => ({ command: 'work comment', flags: flags({ body: str(args, 'body') }), args: [str(args, 'issueId') ?? ''] }) },
  { name: 'issue_comment_list', description: 'List comments of a local item, oldest first.', fields: [issueId], map: (args) => ({ command: 'work comments', flags: {}, args: [str(args, 'issueId') ?? ''] }) },
]

function inputSchema(tool: Tool): Record<string, unknown> {
  const properties: Record<string, unknown> = {}
  for (const field of tool.fields) {
    const schema: Record<string, unknown> = { type: field.nullable ? [field.type, 'null'] : field.type, description: field.description }
    if (field.values !== undefined) schema.enum = field.nullable ? [...field.values, null] : [...field.values]
    if (field.minLength !== undefined) schema.minLength = field.minLength
    properties[field.name] = schema
  }
  return { type: 'object', properties, required: tool.fields.filter((field) => field.required).map((field) => field.name), additionalProperties: false }
}

/** 도구 인자 검증 — 모르는 칸은 조용히 버리지 않고 거절한다. 문제가 있으면 문구, 없으면 정리한 인자. */
function readArgs(tool: Tool, raw: Record<string, unknown>): Args | string {
  const args: Args = {}
  for (const [name, value] of Object.entries(raw)) {
    const field = tool.fields.find((entry) => entry.name === name)
    if (field === undefined) return `Unknown argument ${name} for ${tool.name} (accepted: ${tool.fields.map((entry) => entry.name).join(', ') || 'none'}).`
    if (value === null && field.nullable) { args[name] = null; continue }
    if (field.type === 'boolean' ? typeof value !== 'boolean' : typeof value !== 'string') return `${name} must be a ${field.type}${field.nullable ? ' or null' : ''}.`
    if (typeof value === 'string' && field.minLength !== undefined && value.length < field.minLength) return `${name} must not be empty.`
    if (typeof value === 'string' && field.values !== undefined && !field.values.includes(value)) return `${name} must be one of ${field.values.join(', ')}.`
    if (typeof value === 'string' || typeof value === 'boolean') args[name] = value
  }
  for (const field of tool.fields) if (field.required && !(field.name in args)) return `Missing required argument ${field.name}.`
  return args
}

type Era = { modern: true; version: string } | { modern: false; version: string }
type Outgoing = Record<string, unknown>

export type McpOptions = {
  input: Readable
  output: Writable
  log: Writable
  version: string
  /** 런타임 한 번 부르기 — 연결은 호출마다 새로. 던지면 그 오류를 도구 오류로 답한다. */
  call: (invocation: Invocation) => Promise<RpcResponse>
  cwd: string
  /** 끊으면 stdin 읽기를 멈추고 돌아간다(SIGINT·SIGTERM). */
  signal?: AbortSignal
}

export async function serveMcp(options: McpOptions): Promise<void> {
  const serverInfo = { name: 'corral', version: options.version }
  let legacy: string | null = null
  const pending = new Set<Promise<void>>()
  const send = (message: Outgoing) => { options.output.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n') }
  const note = (line: string) => { options.log.write(`corral mcp: ${line}\n`) }
  const fail = (id: unknown, code: number, message: string, data?: unknown) => send({ id, error: data === undefined ? { code, message } : { code, message, data } })

  /** 요청의 판 — 새 판 `_meta` 가 있으면 그 판(모르면 -32022), 없고 이 프로세스가 옛 판을 협상했으면 그 판, 둘 다 아니면 -32602. */
  const eraOf = (id: unknown, params: Record<string, unknown>): Era | null => {
    const meta = isRecord(params._meta) ? params._meta : null
    const requested = meta?.[META_VERSION]
    if (requested !== undefined) {
      if (typeof requested !== 'string') { fail(id, INVALID_PARAMS, `${META_VERSION} must be a string`); return null }
      if (!MODERN_VERSIONS.includes(requested)) { fail(id, UNSUPPORTED_VERSION, 'Unsupported protocol version', { supported: [...MODERN_VERSIONS, ...LEGACY_VERSIONS], requested }); return null }
      if (!isRecord(meta?.[META_CAPABILITIES])) { fail(id, INVALID_PARAMS, `Missing _meta ${META_CAPABILITIES}`); return null }
      return { modern: true, version: requested }
    }
    if (legacy !== null) return { modern: false, version: legacy }
    fail(id, INVALID_PARAMS, `Missing _meta ${META_VERSION}; send initialize first or use protocol ${MODERN_VERSIONS[0]}`)
    return null
  }
  const result = (era: Era, body: Record<string, unknown>, cache = false): Outgoing =>
    era.modern ? { resultType: 'complete', ...body, ...(cache ? { ttlMs: LIST_TTL_MS, cacheScope: 'private' } : {}), _meta: { [META_SERVER]: serverInfo } } : body

  type CallAnswer = { kind: 'result'; result: Outgoing } | { kind: 'error'; code: number; message: string }
  const toolCall = async (era: Era, params: Record<string, unknown>): Promise<CallAnswer> => {
    const name = params.name
    const raw = params.arguments ?? {}
    if (typeof name !== 'string') return { kind: 'error', code: INVALID_PARAMS, message: "Invalid params for tools/call: 'name' must be a string" }
    if (!isRecord(raw)) return { kind: 'error', code: INVALID_PARAMS, message: "Invalid params for tools/call: 'arguments' must be an object" }
    const tool = MCP_TOOLS.find((entry) => entry.name === name)
    if (tool === undefined) return { kind: 'error', code: INVALID_PARAMS, message: `Unknown tool: ${name}` }
    const toolError = (detail: Record<string, unknown>): CallAnswer => ({ kind: 'result', result: result(era, { content: [{ type: 'text', text: JSON.stringify(detail) }], isError: true }) })
    const args = readArgs(tool, raw)
    if (typeof args === 'string') return toolError({ code: 'invalid_argument', message: args, outcome: 'not_started' })
    const mapped = tool.map(args)
    if ('problem' in mapped) return toolError({ code: 'invalid_argument', message: mapped.problem, outcome: 'not_started' })
    let response: RpcResponse
    try {
      response = await options.call({ ...mapped, cwd: options.cwd })
    } catch (error) {
      const code = error instanceof RuntimeError ? error.code : 'operation_failed'
      const message = error instanceof Error ? error.message : String(error)
      return toolError({ code, message: code === 'runtime_unavailable' ? `${message} — ${RUNTIME_START_HINT}` : message, outcome: ['outcome_unknown', 'request_cancelled'].includes(code) ? 'unknown' : 'not_started' })
    }
    if (!response.ok) return toolError({ code: response.error?.code, message: response.error?.message, outcome: response._meta.outcome, resources: response.error?.resources })
    const text = JSON.stringify(response.result)
    return { kind: 'result', result: result(era, { content: [{ type: 'text', text }], structuredContent: response.result, isError: false }) }
  }

  const handle = async (message: Record<string, unknown>): Promise<void> => {
    const { id, method } = message
    const params = isRecord(message.params) ? message.params : {}
    if (typeof method !== 'string') { if (id !== undefined) fail(id, INVALID_REQUEST, 'Invalid request'); return }
    // 알림(id 없음) — 답하지 않는다(schema: 「The receiver MUST NOT send a response」).
    if (id === undefined) { note(`notification ${method}`); return }
    if (method === 'initialize') {
      const proposed = typeof params.protocolVersion === 'string' ? params.protocolVersion : ''
      legacy = LEGACY_VERSIONS.includes(proposed) ? proposed : LEGACY_VERSIONS[0]!
      note(`initialize proposed=${proposed || '-'} negotiated=${legacy}`)
      send({ id, result: { protocolVersion: legacy, capabilities: { tools: {} }, serverInfo, instructions: INSTRUCTIONS } })
      return
    }
    if (MCP_LEGACY_METHODS.includes(method)) {
      // 옛 판 전용(2026-07-28 changelog 가 ping 을 없앴다) — 새 판 `_meta` 를 단 ping 은 모르는 메서드.
      const meta = isRecord(params._meta) ? params._meta : null
      note(`ping ${meta?.[META_VERSION] === undefined ? `legacy=${legacy ?? '-'}` : 'modern'}`)
      if (meta?.[META_VERSION] !== undefined) fail(id, METHOD_NOT_FOUND, 'Method not found: ping (removed in 2026-07-28)')
      else send({ id, result: {} })
      return
    }
    if (method === 'server/discover') {
      const era = eraOf(id, params)
      note(`server/discover ${era === null ? 'refused' : era.modern ? `modern=${era.version}` : `legacy=${era.version}`}`)
      if (era === null) return
      if (!era.modern) { fail(id, INVALID_PARAMS, `server/discover needs _meta ${META_VERSION}`); return }
      send({ id, result: { ...result(era, { supportedVersions: [...MODERN_VERSIONS, ...LEGACY_VERSIONS], capabilities: { tools: {} }, instructions: INSTRUCTIONS }, true) } })
      return
    }
    if (method === 'tools/list' || method === 'tools/call') {
      const era = eraOf(id, params)
      note(`${method} ${era === null ? 'refused' : `${era.modern ? 'modern' : 'legacy'}=${era.version}`}${method === 'tools/call' && typeof params.name === 'string' ? ` tool=${params.name}` : ''}`)
      if (era === null) return
      if (method === 'tools/list') {
        if (params.cursor !== undefined) { fail(id, INVALID_PARAMS, 'Invalid cursor'); return }
        send({ id, result: result(era, { tools: MCP_TOOLS.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: inputSchema(tool) })) }, true) })
        return
      }
      const answer = await toolCall(era, params)
      if (answer.kind === 'error') fail(id, answer.code, answer.message)
      else send({ id, result: answer.result })
      return
    }
    note(`unknown method ${method}`)
    fail(id, METHOD_NOT_FOUND, `Method not found: ${method}`)
  }

  const lines = readline.createInterface({ input: options.input, crlfDelay: Infinity })
  options.signal?.addEventListener('abort', () => lines.close(), { once: true })
  for await (const line of lines) {
    if (line.trim().length === 0) continue
    let message: unknown
    try { message = JSON.parse(line) } catch { note('parse error'); fail(null, PARSE_ERROR, 'Parse error'); continue }
    if (!isRecord(message) || message.jsonrpc !== '2.0') { note('invalid message'); fail(isRecord(message) ? message.id ?? null : null, INVALID_REQUEST, 'Invalid request'); continue }
    const task: Promise<void> = handle(message).catch((error: unknown) => {
      note(`internal error ${error instanceof Error ? error.name : 'unknown'}`)
      if (isRecord(message) && message.id !== undefined) fail(message.id, -32603, 'Internal error')
    }).finally(() => { pending.delete(task) })
    pending.add(task)
  }
  // stdin 이 닫혔다 — 진행 중인 호출만 끝내고 돌아간다(stdio: 「SHOULD exit promptly when their standard input is closed」).
  await Promise.allSettled([...pending])
  note('stdin closed')
}
