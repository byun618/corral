// `corral mcp` — 로컬 일감을 MCP 도구로 여는 stdio 서버 (LIFE-861 ②). 의존성 없이 직접 구현한다.
//
// - dual-era (규격 2026-07-28 basic/versioning): 요청 `params._meta["io.modelcontextprotocol/protocolVersion"]` 가 있으면 그 요청을 2026-07-28 로
//   상태 없이 답하고, `initialize` 가 오면 이 프로세스를 협상한 옛 판(2025-11-25 이하)으로 답한다. 두 판을 같은 프로세스에서 같이 받을 수 있다(MAY).
// - stdout 에는 JSON-RPC 메시지 줄만 쓴다(basic/transports/stdio). 진단은 stderr 에 메서드·판만 — 요청·결과 본문은 쓰지 않는다.
//   줄은 `\n` 으로만 가른다(입력·출력 모두) — U+2028·U+2029 는 개행이 아니다(readline 은 그 둘에서도 자른다 — r1 A1). 출력은 그 둘을 `\u2028`·`\u2029` 로 써서
//   줄 단위로 읽는 어떤 클라이언트도 깨지지 않게 한다(JSON 문자열 안에서만 나오므로 뜻은 같다).
// - 도구 호출마다 런타임 소켓의 `work …` 명령을 새로 부른다 — 이 프로세스는 DB 를 열지 않고, 런타임이 없으면 서버는 뜬 채 호출마다 `isError` 로 답한다.
// - 오류 갈래 (server/tools Error Handling · schema InvalidParamsError): 모르는 도구·`arguments` 가 객체가 아닌 요청 = JSON-RPC -32602,
//   도구 인자 검증 실패·실행 실패(없는 키·충돌·런타임 없음) = `isError: true` 결과.

import type { Readable, Writable } from 'node:stream'
import { isRecord } from '../../shared/json.js'
import { WORK_ARCHIVED_FILTERS, WORK_PRIORITIES, WORK_RELATION_KINDS, WORK_RESOLUTIONS } from '../../shared/work.js'
import { RuntimeError, type Flags, type Invocation, type RpcResponse } from '../contracts.js'
import { MACHINE_MAX, WRITE_ID_SHAPE } from '../work/index.js'
import { RUNTIME_START_HINT } from '../contracts.js'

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
const INSTRUCTIONS = 'Local corral work items (spaces, items, statuses, comments, links between items, work links, history, archive and delete). Needs the corral app (`corral open`) or a headless runtime (`corral serve`) running. Writes are not idempotent: after an unknown outcome check with issue_by_key/issue_list before resending. Cancelling a call (notifications/cancelled) only stops its answer; a write that already reached the runtime may be stored, so its result is unknown — check the same way.'

/** 작업 링크 칸(`link`)의 값 — 검증한 칸만, 문자열 또는 null. */
type LinkArg = { kind: string; values: Record<string, string | null> }
type Args = Record<string, string | boolean | null | LinkArg>
type Field = { name: string; type: 'string' | 'boolean' | 'link'; nullable?: boolean; values?: readonly string[]; required?: boolean; minLength?: number; nonBlank?: boolean; pattern?: RegExp; description: string }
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

/** 작업 링크 종류마다 받는 칸 — 첫 칸이 핵심 값(필수), 나머지는 부가 값(문자열 또는 null). CLI 플래그 이름이 짝이다. 모르는 칸은 거절. */
const LINK_KINDS: Record<string, { field: string; flag: string }[]> = {
  worktree: [{ field: 'path', flag: 'worktree' }, { field: 'repoRoot', flag: 'repo-root' }],
  branch: [{ field: 'name', flag: 'branch' }, { field: 'repoRoot', flag: 'repo-root' }],
  pull_request: [{ field: 'url', flag: 'pr' }, { field: 'state', flag: 'state' }],
  agent_session: [{ field: 'sessionId', flag: 'session' }, { field: 'agent', flag: 'agent' }],
}

function readLink(value: unknown): LinkArg | string {
  if (!isRecord(value)) return 'link must be an object.'
  const kind = value.kind
  // 자기 칸만 — `constructor`·`toString`·`__proto__` 같은 상속 이름이 종류로 통하지 않게(LIFE-901 r3 P).
  const fields = typeof kind === 'string' && Object.hasOwn(LINK_KINDS, kind) ? LINK_KINDS[kind] : undefined
  if (typeof kind !== 'string' || fields === undefined) return `link.kind must be one of ${Object.keys(LINK_KINDS).join(', ')}.`
  const values: Record<string, string | null> = {}
  for (const [name, entry] of Object.entries(value)) {
    if (name === 'kind') continue
    const index = fields.findIndex((field) => field.field === name)
    if (index < 0) return `Unknown link field ${name} for kind ${kind} (accepted: ${fields.map((field) => field.field).join(', ')}).`
    if (!(typeof entry === 'string' || (entry === null && index > 0))) return `link.${name} must be a string${index > 0 ? ' or null' : ''}.`
    values[name] = entry
  }
  const main = fields[0]?.field ?? ''
  if (typeof values[main] !== 'string') return `link.${main} is required for kind ${kind}.`
  return { kind, values }
}

/** 링크 칸 → CLI 플래그(null 부가 값은 뺀다 — 플래그가 없으면 null 이다). */
function linkFlags(args: Args): Record<string, string | undefined> {
  const link = args.link
  if (link === undefined || link === null || typeof link !== 'object') return {}
  const out: Record<string, string | undefined> = {}
  for (const field of Object.hasOwn(LINK_KINDS, link.kind) ? LINK_KINDS[link.kind] ?? [] : []) out[field.flag] = link.values[field.field] ?? undefined
  return out
}

const spaceKey: Field = { name: 'spaceKey', type: 'string', required: true, minLength: 1, description: 'Space key (today the space id) from space_list.' }
const issueId: Field = { name: 'issueId', type: 'string', required: true, minLength: 1, description: 'Item id (or its key such as DEMO-1).' }
const clientWriteId: Field = { name: 'clientWriteId', type: 'string', pattern: WRITE_ID_SHAPE, description: 'Write id (letters, digits, _ and -, 1..64). Comes back as writeId on the history rows this write leaves (issue_history_list).' }
const idField: Field = { name: 'id', type: 'string', minLength: 1, description: 'Item id.' }
const keyField: Field = { name: 'key', type: 'string', minLength: 1, description: 'Item key such as DEMO-1 (in place of id).' }
const linkField: Field = { name: 'link', type: 'link', required: true, description: 'Work link: worktree {path, repoRoot?} · branch {name, repoRoot?} · pull_request {url (http/https), state?: open|merged|closed} · agent_session {sessionId, agent?}.' }
// 상한은 앞뒤 공백을 뗀 길이라 스키마 maxLength(원문 길이)로 적지 않는다 — 손검증은 CLI `validateLink` 가 한다(LIFE-901 r3 U).
const machineField: Field = { name: 'machine', type: 'string', minLength: 1, nonBlank: true, description: `Machine of the link (part of what makes a link the same): at most ${MACHINE_MAX} characters after trimming, no control characters. Omitted = the app's name for this Mac; refused when the app has not saved one yet.` }
/** 보관 읽기 선택(LIFE-862) — LA `issue_list` 의 `archived` 와 같은 값. */
const archivedField: Field = { name: 'archived', type: 'string', values: WORK_ARCHIVED_FILTERS, description: 'exclude (default) leaves archived ones out, only lists just the archived ones, all lists both. Archived ones carry archived: true.' }
const commentIdField: Field = { name: 'id', type: 'string', required: true, minLength: 1, nonBlank: true, description: 'Comment id: comments[].id of issue_comment_list, or the id from issue_comment_add. A comment of another item is refused.' }
const NO_UNDO = 'This cannot be undone — there is no trash.'
/** issue_update 의 갈래 — 한 호출은 한 갈래만 저장한다(LIFE-901 D2: 섞으면 저장 전에 거절 — 일부만 저장되는 일이 없게). */
const UPDATE_GROUPS = [['title', 'description', 'priority', 'dueAt'], ['parentId'], ['onBoard'], ['kind']]

/** 도구 목록 — 이름·입력 칸은 life-assistant `issue_*` 의 하위 집합 모양(같은 이름 = 같은 뜻·타입). 순서는 고정. 출력은 corral 작업 계약 JSON. */
export const MCP_TOOLS: Tool[] = [
  { name: 'space_list', description: 'List local work spaces (key, name, open count). Archived spaces are left out unless archived is only or all.', fields: [archivedField],
    map: (args) => ({ command: 'work spaces', flags: flags({ archived: str(args, 'archived') }), args: [] }) },
  { name: 'status_list', description: 'List the statuses and kinds of a local space.', fields: [spaceKey], map: (args) => ({ command: 'work statuses', flags: flags({ space: str(args, 'spaceKey') }), args: [] }) },
  { name: 'issue_list', description: 'List items of a local space, 100 per page, optionally filtered (all filters AND). Pass nextCursor back as cursor with the same filters.',
    fields: [spaceKey, { name: 'cursor', type: 'string', minLength: 1, description: 'nextCursor from the previous page.' }, { name: 'kind', type: 'string', minLength: 1, description: 'Kind key of the space (status_list kinds, e.g. epic, checkpoint, task, bug); an unknown key gives an empty list.' },
      { name: 'parentId', type: 'string', minLength: 1, description: 'Direct children of this item (id or key). Not with rootId.' }, { name: 'rootId', type: 'string', minLength: 1, description: 'Every descendant of this item at any depth, the item itself excluded (id or key). Not with parentId.' },
      { name: 'categoryKey', type: 'string', values: CATEGORIES, description: 'Status category.' }, { name: 'onBoard', type: 'boolean', description: 'true = board, false = backlog.' },
      { name: 'q', type: 'string', minLength: 1, description: 'Text in the title, body or key, ignoring case.' }, archivedField],
    map: (args) => args.parentId !== undefined && args.rootId !== undefined ? { problem: 'Give at most one of parentId or rootId.' } : {
      command: 'work list', args: [],
      flags: flags({ space: str(args, 'spaceKey'), cursor: str(args, 'cursor'), kind: str(args, 'kind'), parent: str(args, 'parentId'), root: str(args, 'rootId'), category: str(args, 'categoryKey'),
        placement: typeof args.onBoard === 'boolean' ? (args.onBoard ? 'board' : 'backlog') : undefined, query: str(args, 'q'), archived: str(args, 'archived') }),
    } },
  { name: 'issue_get', description: 'Get one local item by id, with body, relations and work links.', fields: [{ name: 'id', type: 'string', required: true, minLength: 1, description: 'Item id.' }],
    map: (args) => ({ command: 'work get', flags: {}, args: [str(args, 'id') ?? ''] }) },
  { name: 'issue_by_key', description: 'Get one local item by its key such as DEMO-1 (prefix is case-insensitive).', fields: [{ name: 'key', type: 'string', required: true, minLength: 1, description: 'Item key, PREFIX-NUMBER.' }],
    map: (args) => ({ command: 'work get', flags: {}, args: [str(args, 'key') ?? ''] }) },
  { name: 'issue_create', description: 'Create a local item. Not idempotent: if the outcome is unknown, look it up before retrying.',
    fields: [spaceKey, { name: 'title', type: 'string', required: true, minLength: 1, description: 'Title.' }, { name: 'kind', type: 'string', required: true, minLength: 1, description: 'Kind key of the space (status_list kinds), e.g. task, bug, checkpoint, epic.' },
      { name: 'description', type: 'string', nullable: true, description: 'Body (markdown).' }, { name: 'priority', type: 'string', nullable: true, values: WORK_PRIORITIES, description: 'Priority.' },
      { name: 'parentId', type: 'string', nullable: true, minLength: 1, description: 'Parent item id (or key); the parent kind must allow this kind.' }, { name: 'onBoard', type: 'boolean', description: 'true = board (default), false = backlog.' },
      { name: 'categoryKey', type: 'string', values: CATEGORIES, description: 'Start in the first status of this category.' }, { name: 'statusKey', type: 'string', minLength: 1, description: 'Start in this status key (status_list). Not with categoryKey.' }, clientWriteId],
    map: (args) => args.categoryKey !== undefined && args.statusKey !== undefined ? { problem: 'Give at most one of categoryKey or statusKey.' } : {
      command: 'work create', args: [],
      flags: flags({ space: str(args, 'spaceKey'), title: str(args, 'title'), kind: str(args, 'kind'), body: str(args, 'description'), priority: str(args, 'priority'), parent: str(args, 'parentId'),
        category: str(args, 'categoryKey'), status: str(args, 'statusKey'), backlog: args.onBoard === false ? true : undefined, 'write-id': str(args, 'clientWriteId') }),
    } },
  { name: 'issue_update', description: 'Change title, description, priority or due date of a local item — or its parent (parentId), board/backlog (onBoard) or kind (kind, keeping the key). One call changes one of those four groups; mixing them is refused before anything is saved. Use issue_transition for status.',
    fields: [{ name: 'id', type: 'string', required: true, minLength: 1, description: 'Item id (or key).' }, { name: 'title', type: 'string', minLength: 1, description: 'New title.' },
      { name: 'description', type: 'string', nullable: true, description: 'New body; null clears it.' }, { name: 'priority', type: 'string', nullable: true, values: WORK_PRIORITIES, description: 'New priority; null clears it.' },
      { name: 'dueAt', type: 'string', nullable: true, description: 'Due date, UTC ISO (2026-01-31T00:00:00Z); null clears it.' }, { name: 'ifVersion', type: 'string', minLength: 1, description: 'Refuse when the item version differs (conflict carries the current item).' },
      { name: 'parentId', type: 'string', nullable: true, minLength: 1, description: 'New parent (id or key) in the same space; null detaches ("none" is refused). Not with other changes.' }, { name: 'onBoard', type: 'boolean', description: 'true = board, false = backlog. Not with other changes.' },
      { name: 'kind', type: 'string', minLength: 1, description: 'New kind key (from status_list kinds), keeping the key. The parent must allow it and every child (archived too) must be allowed under it — otherwise refused with the child keys. Not with other changes.' }, clientWriteId],
    map: (args) => {
      const groups = UPDATE_GROUPS.filter((group) => group.some((name) => name in args))
      if (groups.length > 1) return { problem: 'Give only one of: title/description/priority/dueAt, parentId, onBoard, kind — they are saved separately, so one call changes one group.' }
      if (groups.length === 0) return { problem: 'Give at least one of title, description, priority, dueAt, parentId, onBoard, kind.' }
      const common = { 'if-version': str(args, 'ifVersion'), 'write-id': str(args, 'clientWriteId') }
      const target = [str(args, 'id') ?? '']
      if ('parentId' in args) {
        // `none` 은 CLI 의 떼기 센티널이다 — MCP 에서는 `null` 만 뗀다(dueAt 과 같은 규칙).
        if (typeof args.parentId === 'string' && args.parentId.toLowerCase() === 'none') return { problem: 'parentId must be an item id or key, or null (null detaches).' }
        return { command: 'work parent', args: target, flags: flags({ to: args.parentId === null ? 'none' : str(args, 'parentId'), ...common }) }
      }
      if ('kind' in args) return { command: 'work kind', args: target, flags: flags({ to: str(args, 'kind'), ...common }) }
      if (typeof args.onBoard === 'boolean') return { command: 'work placement', args: target, flags: flags({ to: args.onBoard ? 'board' : 'backlog', ...common }) }
      const changes = { title: str(args, 'title'), body: args.description === null ? '' : str(args, 'description'), priority: args.priority === null ? 'none' : str(args, 'priority'), due: args.dueAt === null ? 'none' : str(args, 'dueAt') }
      // `none` 은 CLI 의 지움 센티널이다 — MCP 에서는 `null` 만 지운다(문자열이 날짜를 조용히 지우지 않게 — r3 E2).
      if (typeof args.dueAt === 'string' && args.dueAt.toLowerCase() === 'none') return { problem: 'dueAt must be a UTC ISO date-time or null (null clears it).' }
      return { command: 'work update', flags: flags({ ...changes, ...common }), args: target }
    } },
  { name: 'issue_transition', description: 'Move a local item to another status, by status label or category. Exactly one of id/key and one of toStatusLabel/toCategoryKey.',
    fields: [idField, keyField,
      { name: 'toStatusLabel', type: 'string', minLength: 1, description: 'Target status label (status_list).' }, { name: 'toCategoryKey', type: 'string', values: CATEGORIES, description: 'Target category; the first status of it.' },
      { name: 'resolution', type: 'string', nullable: true, values: WORK_RESOLUTIONS, description: 'For a done status (default completed).' }, { name: 'ifVersion', type: 'string', minLength: 1, description: 'Refuse when the item version differs.' }, clientWriteId],
    map: (args) => {
      const item = ref(args)
      if (typeof item !== 'string') return item
      if ((args.toStatusLabel === undefined) === (args.toCategoryKey === undefined)) return { problem: 'Give exactly one of toStatusLabel or toCategoryKey.' }
      return { command: 'work status', args: [item], flags: flags({ 'to-label': str(args, 'toStatusLabel'), 'to-category': str(args, 'toCategoryKey'), resolution: str(args, 'resolution'), 'if-version': str(args, 'ifVersion'), 'write-id': str(args, 'clientWriteId') }) }
    } },
  { name: 'issue_comment_add', description: 'Add a comment to a local item. Not idempotent.', fields: [issueId, { name: 'body', type: 'string', required: true, minLength: 1, nonBlank: true, description: 'Comment text (not only whitespace).' }],
    map: (args) => ({ command: 'work comment', flags: flags({ body: str(args, 'body') }), args: [str(args, 'issueId') ?? ''] }) },
  { name: 'issue_comment_list', description: 'List comments of a local item, oldest first.', fields: [issueId], map: (args) => ({ command: 'work comments', flags: {}, args: [str(args, 'issueId') ?? ''] }) },
  // CORR-20 — LA 와 같은 이름·`id`·`body`. 로컬 CLI 는 일감으로 코멘트를 찾으므로 issueId 도 받는다(그 일감의 코멘트가 아니면 거절).
  { name: 'issue_comment_update', description: 'Replace the text of a comment on a local item. Only the text changes: id, author and createdAt stay. Leaves no history row. Not idempotent.',
    fields: [issueId, commentIdField, { name: 'body', type: 'string', required: true, minLength: 1, nonBlank: true, description: 'New comment text (not only whitespace).' }],
    map: (args) => ({ command: 'work comment-update', flags: flags({ comment: str(args, 'id'), body: str(args, 'body') }), args: [str(args, 'issueId') ?? ''] }) },
  { name: 'issue_comment_delete', description: `Delete a comment from a local item. ${NO_UNDO} Leaves no history row. Not idempotent: deleting it again is refused.`,
    fields: [issueId, commentIdField],
    map: (args) => ({ command: 'work comment-delete', flags: flags({ comment: str(args, 'id') }), args: [str(args, 'issueId') ?? ''] }) },
  { name: 'issue_link_create', description: 'Link two local items: "<id|key> <relation> <otherKey>". Both items show the link and get a history row. The same link again (or its mirror) is refused. Not idempotent.',
    fields: [idField, keyField, { name: 'relation', type: 'string', required: true, values: WORK_RELATION_KINDS, description: 'Relation from this item to the other.' },
      { name: 'otherKey', type: 'string', required: true, minLength: 1, description: 'Key of the other item such as DEMO-2.' }, clientWriteId],
    map: (args) => {
      const item = ref(args)
      if (typeof item !== 'string') return item
      return { command: 'work relate', args: [item], flags: flags({ relation: str(args, 'relation'), other: str(args, 'otherKey'), 'write-id': str(args, 'clientWriteId') }) }
    } },
  { name: 'issue_link_delete', description: 'Remove a link between two local items. Needs the item (id or key) as well as linkId (relations[].id of issue_get); the link goes away on both items.',
    fields: [{ name: 'linkId', type: 'string', required: true, minLength: 1, description: 'Link id: relations[].id of issue_get / issue_by_key, or the id from issue_link_create.' }, idField, keyField, clientWriteId],
    map: (args) => {
      const item = ref(args)
      if (typeof item !== 'string') return item
      return { command: 'work unrelate', args: [item], flags: flags({ 'relation-id': str(args, 'linkId'), 'write-id': str(args, 'clientWriteId') }) }
    } },
  { name: 'issue_work_link_add', description: 'Add a work link (worktree, branch, pull request, agent session) to a local item. The same link (kind + main value + machine) keeps one row and only updates repo and extra values. The item version does not change.',
    fields: [issueId, linkField, machineField, { name: 'repo', type: 'string', nullable: true, description: 'Repository label; replaced when the same link is added again.' }],
    map: (args) => ({ command: 'work link-add', args: [str(args, 'issueId') ?? ''], flags: flags({ ...linkFlags(args), machine: str(args, 'machine'), repo: str(args, 'repo') }) }) },
  { name: 'issue_work_link_remove', description: 'Remove a work link from a local item by value (kind + main value + machine). Extra values of link (string or null) are ignored; an unknown field or a wrong type is refused. A link that is not there is not an error; the answer is the current list.',
    fields: [issueId, linkField, machineField],
    map: (args) => ({ command: 'work link-remove', args: [str(args, 'issueId') ?? ''], flags: flags({ ...linkFlags(args), machine: str(args, 'machine') }) }) },
  { name: 'issue_work_link_list', description: 'List work links of a local item, oldest first: { op: "listWorkLinks", workLinks } (workLinks as in issue_get).', fields: [issueId], map: (args) => ({ command: 'work links', flags: {}, args: [str(args, 'issueId') ?? ''] }) },
  { name: 'issue_history_list', description: 'Change history of a local item: one row per changed field, oldest first, no pages. writeId is the clientWriteId of the write that left the row.', fields: [issueId],
    map: (args) => ({ command: 'work history', flags: {}, args: [str(args, 'issueId') ?? ''] }) },
  // LIFE-862 — 보관·꺼내기는 LA 와 같은 이름·입력(id). 삭제는 확인 칸(대상 키·접두사를 한 번 더)이 필수이고, 비교는 저장소가 한다.
  { name: 'issue_archive', description: 'Archive a local item: it leaves default lists, children lists and open counts (only this item — its children stay). issue_get / issue_by_key still read it, with archived: true. Archiving an archived item is refused. Leaves one history row.',
    fields: [{ name: 'id', type: 'string', required: true, minLength: 1, description: 'Item id (or key).' }, clientWriteId],
    map: (args) => ({ command: 'work archive', args: [str(args, 'id') ?? ''], flags: flags({ 'write-id': str(args, 'clientWriteId') }) }) },
  { name: 'issue_unarchive', description: 'Bring an archived local item back to the lists with the same status, order and board/backlog. Unarchiving an item that is not archived is refused. Leaves one history row.',
    fields: [{ name: 'id', type: 'string', required: true, minLength: 1, description: 'Item id (or key).' }, clientWriteId],
    map: (args) => ({ command: 'work unarchive', args: [str(args, 'id') ?? ''], flags: flags({ 'write-id': str(args, 'clientWriteId') }) }) },
  { name: 'issue_delete', description: `Delete a local item for good. ${NO_UNDO} confirmKey must repeat the item key (case-insensitive); otherwise nothing is deleted. Its comments, history, work links and links go with it; linked items get a history row. An item with children (archived ones too) is refused.`,
    fields: [{ name: 'id', type: 'string', required: true, minLength: 1, description: 'Item id (or key).' }, { name: 'confirmKey', type: 'string', required: true, minLength: 1, description: 'The key of the item to delete, again (e.g. DEMO-3).' }, clientWriteId],
    map: (args) => ({ command: 'work delete', args: [str(args, 'id') ?? ''], flags: flags({ confirm: str(args, 'confirmKey'), 'write-id': str(args, 'clientWriteId') }) }) },
  { name: 'space_update', description: 'Rename a local space or change its description. The prefix never changes (item keys stay).',
    fields: [spaceKey, { name: 'name', type: 'string', minLength: 1, nonBlank: true, description: 'New name, 1..200 characters after trimming.' }, { name: 'description', type: 'string', nullable: true, description: 'New description; null clears it.' }],
    map: (args) => {
      if (args.name === undefined && args.description === undefined) return { problem: 'Give at least one of name or description.' }
      // `none` 은 CLI 의 지움 센티널이다 — MCP 에서는 `null` 만 지운다(issue_update dueAt 과 같은 규칙).
      if (typeof args.description === 'string' && args.description.toLowerCase() === 'none') return { problem: 'description "none" is ambiguous here; pass null to clear it.' }
      return { command: 'work space-update', args: [], flags: flags({ space: str(args, 'spaceKey'), name: str(args, 'name'), description: args.description === null ? 'none' : str(args, 'description') }) }
    } },
  { name: 'space_archive', description: 'Archive a local space: it leaves space_list and new items cannot be created in it. Its items stay readable (issue_get, issue_by_key, issue_list with its spaceKey).',
    fields: [spaceKey], map: (args) => ({ command: 'work space-archive', args: [], flags: flags({ space: str(args, 'spaceKey') }) }) },
  { name: 'space_unarchive', description: 'Bring an archived local space back (space_list with archived only lists them).',
    fields: [spaceKey], map: (args) => ({ command: 'work space-unarchive', args: [], flags: flags({ space: str(args, 'spaceKey') }) }) },
  { name: 'space_delete', description: `Delete a local space with every item in it, for good. ${NO_UNDO} confirmPrefix must repeat the space prefix (case-insensitive); otherwise nothing is deleted. Items of other spaces that were linked get a history row. The prefix becomes free again.`,
    fields: [spaceKey, { name: 'confirmPrefix', type: 'string', required: true, minLength: 1, description: 'The prefix of the space to delete, again (e.g. DEMO).' }, clientWriteId],
    map: (args) => ({ command: 'work space-delete', args: [], flags: flags({ space: str(args, 'spaceKey'), confirm: str(args, 'confirmPrefix'), 'write-id': str(args, 'clientWriteId') }) }) },
]

function inputSchema(tool: Tool): Record<string, unknown> {
  const properties: Record<string, unknown> = {}
  for (const field of tool.fields) {
    if (field.type === 'link') {
      // 핵심 값(종류마다 첫 칸)은 문자열, 부가 값은 문자열|null — 목록 응답의 link(부가 값 null)를 그대로 지우기에 넣을 수 있게(LIFE-901 r1 E).
      const mains = new Set(Object.values(LINK_KINDS).map((fields) => fields[0]?.field))
      const extras = Object.fromEntries(Object.values(LINK_KINDS).flat().map((entry) => [entry.field, { type: mains.has(entry.field) ? 'string' : ['string', 'null'], description: `${entry.field} (see link description)` }]))
      properties[field.name] = { type: 'object', description: field.description, properties: { kind: { type: 'string', enum: Object.keys(LINK_KINDS) }, ...extras }, required: ['kind'], additionalProperties: false }
      continue
    }
    const schema: Record<string, unknown> = { type: field.nullable ? [field.type, 'null'] : field.type, description: field.description }
    if (field.values !== undefined) schema.enum = field.nullable ? [...field.values, null] : [...field.values]
    if (field.minLength !== undefined) schema.minLength = field.minLength
    if (field.pattern !== undefined) schema.pattern = field.pattern.source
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
    if (field.type === 'link') {
      const link = readLink(value)
      if (typeof link === 'string') return link
      args[name] = link
      continue
    }
    if (field.type === 'boolean' ? typeof value !== 'boolean' : typeof value !== 'string') return `${name} must be a ${field.type}${field.nullable ? ' or null' : ''}.`
    if (typeof value === 'string' && field.minLength !== undefined && value.length < field.minLength) return `${name} must not be empty.`
    if (typeof value === 'string' && field.nonBlank && value.trim().length === 0) return `${name} must not be only whitespace.`
    if (typeof value === 'string' && field.values !== undefined && !field.values.includes(value)) return `${name} must be one of ${field.values.join(', ')}.`
    if (typeof value === 'string' && field.pattern !== undefined && !field.pattern.test(value)) return `${name} must match ${field.pattern.source}.`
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
  call: (invocation: Invocation, signal: AbortSignal) => Promise<RpcResponse>
  cwd: string
  /** 끊으면 stdin 읽기를 멈추고 진행 중 호출도 끊고 돌아간다(SIGINT·SIGTERM). */
  signal?: AbortSignal
}

export async function serveMcp(options: McpOptions): Promise<void> {
  const serverInfo = { name: 'corral', version: options.version }
  let legacy: string | null = null
  const pending = new Set<Promise<void>>()
  // stdin 이 닫히거나 신호가 오면 진행 중 호출을 끊는다 — 답할 곳이 없으니 기다리지 않는다(C4ⓗ — r1 A7). 프로세스 종료 몫이다.
  const stop = new AbortController()
  // 요청 취소는 따로 — 요청 id 마다 컨트롤러 하나(r2 B2). 취소된 id 로는 이후 메시지를 쓰지 않는다
  // (2026-07-28 basic/utilities/cancellation: 「Servers receiving cancellation notifications SHOULD: Stop processing the cancelled request … Not send a response for the cancelled request」).
  const inflight = new Map<string, AbortController>()
  const cancelled = new Set<string>()
  let closed = false
  const send = (message: Outgoing) => {
    if (closed) return
    if (readableId(message.id) && cancelled.has(idKey(message.id))) return
    options.output.write(JSON.stringify({ jsonrpc: '2.0', ...message }).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029') + '\n')
  }
  const note = (line: string) => { options.log.write(`corral mcp: ${line}\n`) }
  /** 오류 답 — 읽을 수 없는 id(문자열·정수가 아님)는 칸째 뺀다(2026-07-28 basic: id 는 null 이 될 수 없다 — r1 A8). */
  const fail = (id: unknown, code: number, message: string, data?: unknown) => send({ ...(readableId(id) ? { id } : {}), error: data === undefined ? { code, message } : { code, message, data } })

  /** 요청의 판 — 새 판 `_meta` 가 있으면 그 판(모르면 -32022), 없고 이 프로세스가 옛 판을 협상했으면 그 판, 둘 다 아니면 -32602. */
  const eraOf = (id: unknown, params: Record<string, unknown>): Era | null => {
    const meta = isRecord(params._meta) ? params._meta : null
    const requested = meta?.[META_VERSION]
    if (requested !== undefined) {
      if (typeof requested !== 'string') { fail(id, INVALID_PARAMS, `${META_VERSION} must be a string`); return null }
      // 옛 판은 `_meta` 로 받지 않는다(initialize 로만) — 그래서 `supported` 에는 `_meta` 로 다시 보낼 수 있는 판만 둔다(재시도 고리 방지 — r1 A5).
      if (!MODERN_VERSIONS.includes(requested)) { fail(id, UNSUPPORTED_VERSION, LEGACY_VERSIONS.includes(requested) ? `Unsupported protocol version in _meta; ${requested} is served only after initialize` : 'Unsupported protocol version', { supported: [...MODERN_VERSIONS], requested }); return null }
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
  const toolCall = async ({ era, params, signal }: { era: Era; params: Record<string, unknown>; signal: AbortSignal }): Promise<CallAnswer> => {
    const name = params.name
    // 칸이 없을 때만 빈 인자 — null·배열·문자열은 객체가 아니니 -32602(C4ⓕ — r2 B1).
    const raw = params.arguments === undefined ? {} : params.arguments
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
      response = await options.call({ ...mapped, cwd: options.cwd }, AbortSignal.any([stop.signal, signal]))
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
    // method 가 없으면 응답 모양이다 — 이 서버는 요청을 보내지 않으니 받을 응답이 없다. 답하지 않고 버린다(r1 A8).
    if (method === undefined && ('result' in message || 'error' in message)) { note('response ignored'); return }
    if (typeof method !== 'string' || (id !== undefined && !readableId(id))) { fail(id, INVALID_REQUEST, 'Invalid request'); return }
    // 알림(id 없음) — 답하지 않는다(schema: 「The receiver MUST NOT send a response」).
    if (id === undefined) {
      note(`notification ${method}`)
      if (method === 'notifications/cancelled') {
        // 모르는 id·끝난 요청·모양이 틀린 알림은 무시한다(cancellation Error Handling: 「Invalid cancellation notifications SHOULD be ignored」).
        const target = params.requestId
        const controller = readableId(target) ? inflight.get(idKey(target)) : undefined
        if (readableId(target) && controller !== undefined) { cancelled.add(idKey(target)); controller.abort(); note('request cancelled') }
      }
      return
    }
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
      send({ id, result: { ...result(era, { supportedVersions: [...MODERN_VERSIONS], capabilities: { tools: {} }, instructions: INSTRUCTIONS }, true) } })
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
      const answer = await toolCall({ era, params, signal: inflight.get(idKey(id))?.signal ?? new AbortController().signal })
      if (answer.kind === 'error') fail(id, answer.code, answer.message)
      else send({ id, result: answer.result })
      return
    }
    note(`unknown method ${method}`)
    fail(id, METHOD_NOT_FOUND, `Method not found: ${method}`)
  }

  const accept = (line: string) => {
    if (line.trim().length === 0) return
    let message: unknown
    try { message = JSON.parse(line) } catch { note('parse error'); fail(undefined, PARSE_ERROR, 'Parse error'); return }
    if (!isRecord(message) || message.jsonrpc !== '2.0') { note('invalid message'); fail(isRecord(message) ? message.id : undefined, INVALID_REQUEST, 'Invalid request'); return }
    const key = readableId(message.id) && typeof message.method === 'string' ? idKey(message.id) : null
    if (key !== null) inflight.set(key, new AbortController())
    const task: Promise<void> = handle(message).catch((error: unknown) => {
      note(`internal error ${error instanceof Error ? error.name : 'unknown'}`)
      fail(message.id, -32603, 'Internal error')
    }).finally(() => {
      pending.delete(task)
      if (key !== null) { inflight.delete(key); cancelled.delete(key) }
    })
    pending.add(task)
  }
  for await (const line of lines({ input: options.input, signal: options.signal })) accept(line)
  // stdin 이 닫혔다(stdio: 「SHOULD exit promptly when their standard input is closed」). 유예 안에 끝난 호출은 답한다 — 요청을 쓰고 바로 stdin 을 닫는
  // 클라이언트(`printf … | corral mcp`)도 답을 받게(fix1 관문이 잡은 회귀). 유예를 넘긴 호출은 끊고 답하지 않는다 — 걸린 런타임이 종료를 붙잡지 않게(r1 A7, C4ⓗ 5 초).
  const settled = () => Promise.allSettled([...pending])
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms).unref())
  await Promise.race([settled(), wait(EOF_GRACE_MS)])
  closed = true
  stop.abort()
  await Promise.race([settled(), wait(ABORT_GRACE_MS)])
  note('stdin closed')
}

const EOF_GRACE_MS = 2000
const ABORT_GRACE_MS = 500

/** 문자열 id "1" 과 숫자 id 1 은 다른 요청이다. */
function idKey(id: unknown): string {
  return `${typeof id}:${String(id)}`
}

function readableId(id: unknown): id is string | number {
  return typeof id === 'string' || (typeof id === 'number' && Number.isInteger(id))
}

/** stdin 을 `\n` 으로만 자른 줄 — 끝 `\r` 하나는 뗀다. 신호가 오면 멈춘다. 마지막 줄에 `\n` 이 없어도 낸다. */
async function* lines({ input, signal }: { input: Readable; signal?: AbortSignal }): AsyncGenerator<string> {
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  const stopped = new Promise<'stopped'>((resolve) => {
    if (signal?.aborted) resolve('stopped')
    signal?.addEventListener('abort', () => resolve('stopped'), { once: true })
  })
  const iterator = input[Symbol.asyncIterator]()
  for (;;) {
    const next = await Promise.race([iterator.next(), stopped])
    if (next === 'stopped') { input.destroy(); break }
    if (next.done) break
    const chunk: unknown = next.value
    buffer += typeof chunk === 'string' ? chunk : chunk instanceof Uint8Array ? decoder.decode(chunk, { stream: true }) : ''
    let end = buffer.indexOf('\n')
    while (end >= 0) {
      const line = buffer.slice(0, end)
      buffer = buffer.slice(end + 1)
      yield line.endsWith('\r') ? line.slice(0, -1) : line
      end = buffer.indexOf('\n')
    }
  }
  buffer += decoder.decode()
  if (buffer.length > 0) yield buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer
}
