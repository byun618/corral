// 사람·에이전트용 로컬 일감 명령 `corral work …` (LIFE-861 ①).
//
// - CLI 와 런타임 서버가 같은 spec·같은 손검증을 쓴다. CLI 는 `answer` 없이 등록한다(파싱·`agent-context` 용) —
//   실행은 늘 런타임 쪽이고, 런타임은 `work local` 이 쓰는 그 로컬 모듈의 저장소(`answer`)를 받아 같은 직렬 lane(`local-work`)에서 돈다.
//   이 파일은 DB 를 모른다 — 저장소는 함수 하나로만 닿는다(쓰는 쪽 하나, LIFE-859 K4).
// - 키(`DEMO-1`)와 id 둘 다 받는다 — 키 모양이면 저장소 `findByKey`, 아니면 `getItem`. main 의 키 모양 캐시에 기대지 않는다.
// - 출력은 계약 결과(`WorkResult`) 그대로다. 계약이 거절하면 `work_<kind>` 오류(효과 없음 — `not_started`), 없는 일감·스페이스는 `not_found`.
// - 쓰기는 멱등이 아니다 — 시간 초과·`outcome: unknown` 이면 다시 보내지 말고 `work get`/`work list` 로 확인한다(notes).

import { readWorkCall, WORK_PRIORITIES, WORK_RESOLUTIONS, type WorkCall, type WorkCategory, type WorkError, type WorkItem, type WorkResult, type WorkSpace, type WorkStatus } from '../../shared/work.js'
import { RuntimeError, reject, stringFlag, type CommandModule, type CommandSpec, type Invocation } from '../contracts.js'

export type WorkAnswer = (request: { call: WorkCall; writeId: string | null }) => { ok: true; result: WorkResult } | { ok: false; error: WorkError }

/** 없는 일감·스페이스 — 문서·notes·MCP 가 같은 값을 쓴다. */
export const WORK_NOT_FOUND = 'not_found'
const CATEGORIES: readonly WorkCategory[] = ['todo', 'in_progress', 'done']
const KEY_SHAPE = /^[A-Za-z][A-Za-z0-9]*-\d{1,15}$/
const COMMON = ['help', 'json', 'timeout-ms', 'socket', 'instance']
const KEY_NOTE = 'An item is named by its key (DEMO-1, case-insensitive prefix) or its id. A space is named by its id from `corral work spaces`; a source whose spaces carry a prefix field (keyPrefix) also takes the space prefix.'
const DOWN_NOTE = 'Needs a running corral runtime: when the app is not running the command is refused with runtime_unavailable (exit 1) — start it with `corral open` (app) or `corral serve` (headless). The CLI never opens the database itself.'
const RETRY_NOTE = 'Writes are not idempotent: on a timeout or outcome "unknown" do not resend — check with `corral work get`/`corral work list` first.'
const ERROR_NOTE = `Errors: ${WORK_NOT_FOUND} (no such item/space), work_conflict (--if-version is stale; resources.current holds the current item, nothing saved), work_rejected / work_invalid_request (the work contract refused the input; nothing saved).`

function spec({ name, summary, usage, flags = [], positional = false, booleans = [], examples, notes = [] }: { name: string; summary: string; usage: string; flags?: string[]; positional?: boolean; booleans?: string[]; examples: string[]; notes?: string[] }): CommandSpec {
  return {
    command: `work ${name}`, path: ['work', name], aliases: [], argumentMode: 'flags', booleanFlags: [...booleans, ...(flags.includes('stdin') ? ['stdin'] : [])], summary,
    usage: `corral work ${name} ${usage}${usage ? ' ' : ''}[--json] [--timeout-ms VALUE] [--socket VALUE] [--instance VALUE]`,
    flags: [...flags, ...COMMON], positionalArgs: positional ? ['item'] : [], examples, notes: [...notes, KEY_NOTE, DOWN_NOTE, ERROR_NOTE],
  }
}

export const WORK_SPECS: CommandSpec[] = [
  spec({ name: 'spaces', summary: 'List local work spaces', usage: '', examples: ['corral work spaces --json'] }),
  spec({ name: 'statuses', summary: 'List statuses and kinds of a local space', usage: '--space KEY', flags: ['space'], examples: ['corral work statuses --space <space key> --json'] }),
  spec({ name: 'list', summary: 'List items of a local space, one page at a time', usage: '--space KEY [--cursor VALUE]', flags: ['space', 'cursor'], examples: ['corral work list --space <space key> --json'], notes: ['Pages hold 100 items; pass nextCursor back as --cursor for the next page.'] }),
  spec({ name: 'get', summary: 'Show one local item with body, relations and work links', usage: '<KEY|ID>', positional: true, examples: ['corral work get DEMO-1 --json'] }),
  spec({ name: 'create', summary: 'Create a local item', usage: '--space KEY --title VALUE [--kind KEY] [--body VALUE | --stdin] [--status KEY | --category todo|in_progress|done] [--priority highest|high|medium|low|lowest] [--parent KEY|ID] [--backlog]', flags: ['space', 'title', 'kind', 'body', 'stdin', 'status', 'category', 'priority', 'parent', 'backlog'], booleans: ['backlog'],
    examples: ['corral work create --space <space key> --title "Write the notes" --json', 'corral work create --space <space key> --kind epic --title "Parent"', 'corral work create --space <space key> --title "Child" --parent DEMO-1'],
    notes: ['--kind defaults to task. A child needs a parent whose kind allows it (epic → task|bug|checkpoint, checkpoint → task|bug, bug → task). An item cannot be created in a done status (--category done is refused).', RETRY_NOTE] }),
  spec({ name: 'update', summary: 'Change title, body, priority or due date of a local item', usage: '<KEY|ID> [--title VALUE] [--body VALUE | --stdin] [--priority VALUE|none] [--due ISO-UTC|none] [--if-version VALUE]', positional: true, flags: ['title', 'body', 'stdin', 'priority', 'due', 'if-version'],
    examples: ['corral work update DEMO-1 --title "New title" --priority high --json'], notes: ['--if-version refuses the write when the item changed since that version.', RETRY_NOTE] }),
  spec({ name: 'status', summary: 'Move a local item to another status', usage: '<KEY|ID> (--to KEY | --to-label LABEL | --to-category todo|in_progress|done) [--resolution completed|cancelled] [--if-version VALUE]', positional: true, flags: ['to', 'to-label', 'to-category', 'resolution', 'if-version'],
    examples: ['corral work status DEMO-1 --to done --json'], notes: ['Status keys come from `corral work statuses`. A done status records the resolution (default completed); --resolution with a status that is not done is refused.', 'Any move is applied, backward and same-status included (there is no forward-only guard).', RETRY_NOTE] }),
  spec({ name: 'comment', summary: 'Add a comment to a local item', usage: '<KEY|ID> (--body VALUE | --stdin)', positional: true, flags: ['body', 'stdin'], examples: ['corral work comment DEMO-1 --body "Looks good" --json'], notes: ['A comment that is empty or only whitespace is refused.', RETRY_NOTE] }),
  spec({ name: 'comments', summary: 'List comments of a local item', usage: '<KEY|ID>', positional: true, examples: ['corral work comments DEMO-1 --json'] }),
]

const WRITES = new Set(['work create', 'work update', 'work status', 'work comment'])

function exactlyOne({ inv, names }: { inv: Invocation; names: string[] }): void {
  const given = names.filter((name) => inv.flags[name] !== undefined)
  if (given.length !== 1) reject(`${inv.command} needs exactly one of ${names.map((name) => `--${name}`).join(', ')}`)
}

function atMostOne({ inv, names }: { inv: Invocation; names: string[] }): void {
  if (names.filter((name) => inv.flags[name] !== undefined).length > 1) reject(`${inv.command} takes only one of ${names.map((name) => `--${name}`).join(', ')}`)
}

function oneOf({ inv, name, values }: { inv: Invocation; name: string; values: readonly string[] }): void {
  const value = inv.flags[name]
  if (value !== undefined && !values.includes(String(value))) reject(`--${name} must be one of ${values.join('|')}`)
}

/** 연결 전 손검증 — 모양만 본다. 빈 제목·없는 상태 같은 내용 판단은 계약이 한다(그 오류를 그대로 보이게). */
export function validateWork(inv: Invocation): void {
  const spec = WORK_SPECS.find((entry) => entry.command === inv.command)
  if (spec === undefined) reject('Unknown work command')
  if (spec.positionalArgs.length > 0 ? inv.args.length !== 1 || inv.args[0]!.length === 0 : inv.args.length > 0) reject(spec.positionalArgs.length > 0 ? `${inv.command} takes one item key or id` : `${inv.command} takes no positional arguments`)
  if (spec.flags.includes('space')) stringFlag(inv.flags, 'space', true)
  oneOf({ inv, name: 'priority', values: inv.command === 'work update' ? [...WORK_PRIORITIES, 'none'] : WORK_PRIORITIES })
  oneOf({ inv, name: 'category', values: CATEGORIES })
  oneOf({ inv, name: 'to-category', values: CATEGORIES })
  oneOf({ inv, name: 'resolution', values: WORK_RESOLUTIONS })
  atMostOne({ inv, names: ['body', 'stdin'] })
  switch (inv.command) {
    case 'work create':
      if (inv.flags.title === undefined) reject('work create needs --title')
      atMostOne({ inv, names: ['status', 'category'] })
      return
    case 'work update':
      if (!['title', 'body', 'stdin', 'priority', 'due'].some((name) => inv.flags[name] !== undefined)) reject('work update needs at least one of --title, --body, --stdin, --priority, --due')
      return
    case 'work status':
      exactlyOne({ inv, names: ['to', 'to-label', 'to-category'] })
      return
    case 'work comment':
      exactlyOne({ inv, names: ['body', 'stdin'] })
      if (typeof inv.flags.body === 'string' && inv.flags.body.trim().length === 0) reject('work comment --body must not be empty or only whitespace')
      return
  }
}

function notFound(message: string): never {
  throw new RuntimeError(WORK_NOT_FOUND, message, undefined, undefined, 'not_started')
}

/** 계약 거절 → `work_<kind>`. 저장소는 거절한 쓰기를 트랜잭션째 되돌린다 — 저장소 자체 오류(`local_write`)만 결과를 모른다. */
function refused(error: WorkError): never {
  throw new RuntimeError(`work_${error.kind}`, error.message, error.conflict === undefined ? undefined : { current: error.conflict.current }, undefined, error.kind === 'local_write' ? undefined : 'not_started')
}

/** 계약 손검증이 거절한 연산 → 그 연산에 맞는 안내(r1 A10). */
function invalidMessage(op: unknown): string {
  const prefix = 'The work contract refused this input'
  switch (op) {
    case 'createItem': return `${prefix} — check for an empty title or a title/body over the length limit.`
    case 'updateItem': return `${prefix} — check for an empty title, a title/body over the length limit or a due date that is not UTC ISO (2026-01-31T00:00:00Z).`
    case 'addComment': return `${prefix} — a comment must be 1..65536 characters.`
    default: return `${prefix} — check the key, id or cursor.`
  }
}

function text(inv: Invocation, name: string): string | undefined {
  const value = inv.flags[name]
  return typeof value === 'string' ? value : undefined
}

export function workModule(answer?: WorkAnswer): CommandModule {
  /** 계약 손검증(`readWorkCall` — 렌더러·main 과 같은 검사)을 지난 연산만 저장소에 닿는다. */
  const run = (raw: Record<string, unknown>): ReturnType<WorkAnswer> => {
    if (answer === undefined) throw new RuntimeError('client_command', 'work commands execute in the corral runtime')
    const call = readWorkCall(raw)
    if (call === null) throw new RuntimeError('work_invalid_request', invalidMessage(raw.op), undefined, undefined, 'not_started')
    return answer({ call, writeId: null })
  }
  const ask = (raw: Record<string, unknown>): WorkResult => {
    const outcome = run(raw)
    return outcome.ok ? outcome.result : refused(outcome.error)
  }
  const space = (ref: string): WorkSpace => {
    const listed = ask({ op: 'listSpaces' })
    const spaces = listed.op === 'listSpaces' ? listed.spaces : []
    // 지금은 스페이스 id 로 찾는다. 출처가 스페이스에 문자열 `keyPrefix` 칸을 실어 줄 때만 접두사로도(대소문자 무시) — 칸이 없으면 추측하지 않는다.
    const found = spaces.find((entry) => entry.key === ref) ?? spaces.find((entry) => 'keyPrefix' in entry && typeof entry.keyPrefix === 'string' && entry.keyPrefix.toUpperCase() === ref.toUpperCase())
    return found ?? notFound(`No local space ${ref} — see corral work spaces`)
  }
  const item = (ref: string): WorkItem => {
    if (KEY_SHAPE.test(ref)) {
      const found = ask({ op: 'findByKey', key: ref })
      if (found.op === 'findByKey' && found.item !== null) return found.item
      return notFound(`No local item ${ref}`)
    }
    // 「없는 작업」은 계약 `rejected` 로 온다 — 그것만 not_found 다. 저장소 오류(`local_write` 등)는 키 경로처럼 그 kind 그대로(r1 A4).
    const outcome = run({ op: 'getItem', itemId: ref })
    if (!outcome.ok) return outcome.error.kind === 'rejected' ? notFound(`No local item ${ref}`) : refused(outcome.error)
    if (outcome.result.op !== 'getItem') return notFound(`No local item ${ref}`)
    return outcome.result.item
  }
  const statuses = (spaceKey: string): WorkStatus[] => {
    const listed = ask({ op: 'listStatuses', spaceKey })
    return listed.op === 'listStatuses' ? listed.statuses : []
  }
  /** 키·이름·분류로 고른 상태. 없으면 null — 부르는 쪽이 그 값을 계약에 넘겨 「없는 상태」로 거절하게 한다. */
  const findStatus = ({ spaceKey, key, label, category }: { spaceKey: string; key?: string; label?: string; category?: string }): WorkStatus | null => {
    const all = statuses(spaceKey)
    if (key !== undefined) return all.find((status) => status.key === key) ?? null
    if (label !== undefined) return all.find((status) => status.label === label) ?? null
    return [...all].sort((a, b) => a.order - b.order).find((status) => status.category === category) ?? null
  }
  const statusKey = ({ spaceKey, label, category }: { spaceKey: string; label?: string; category?: string }): string =>
    findStatus({ spaceKey, label, category })?.key ?? label ?? category ?? ''
  const body = (inv: Invocation): string | undefined => inv.flags.stdin === true ? inv.stdin ?? '' : text(inv, 'body')
  return {
    specs: WORK_SPECS,
    validate: validateWork,
    isMutation: (inv) => WRITES.has(inv.command),
    serialKey: () => 'local-work',
    async execute(inv): Promise<WorkResult> {
      const ref = inv.args[0] ?? ''
      switch (inv.command) {
        case 'work spaces':
          return ask({ op: 'listSpaces' })
        case 'work statuses':
          return ask({ op: 'listStatuses', spaceKey: space(text(inv, 'space') ?? '').key })
        case 'work list':
          return ask({ op: 'listItems', spaceKey: space(text(inv, 'space') ?? '').key, cursor: text(inv, 'cursor') ?? null })
        case 'work get':
          return { op: 'getItem', item: item(ref) }
        case 'work comments':
          return ask({ op: 'listComments', itemId: item(ref).id })
        case 'work create': {
          const target = space(text(inv, 'space') ?? '')
          const parent = text(inv, 'parent')
          const category = text(inv, 'category')
          const status = category === undefined ? text(inv, 'status') : statusKey({ spaceKey: target.key, category })
          const priority = text(inv, 'priority')
          return ask({ op: 'createItem', spaceKey: target.key, parentId: parent === undefined ? null : item(parent).id, kindKey: text(inv, 'kind') ?? 'task', title: text(inv, 'title') ?? '',
            body: body(inv), statusKey: status, priority, placement: inv.flags.backlog === true ? 'backlog' : undefined })
        }
        case 'work update': {
          const target = item(ref)
          const priority = text(inv, 'priority')
          const due = text(inv, 'due')
          const fields = { title: text(inv, 'title'), body: body(inv), priority: priority === 'none' ? null : priority, dueAt: due === 'none' ? null : due }
          return ask({ op: 'updateItem', itemId: target.id, fields: Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)), ifVersion: text(inv, 'if-version') ?? null })
        }
        case 'work status': {
          const target = item(ref)
          const label = text(inv, 'to-label')
          const category = text(inv, 'to-category')
          const to = text(inv, 'to')
          const found = findStatus({ spaceKey: target.spaceKey, key: to, label, category })
          const resolution = text(inv, 'resolution')
          // 갈래는 완료 분류로 갈 때만 뜻이 있다 — 다른 상태로 가며 준 갈래를 조용히 버리지 않고 거절한다(r1 A9d).
          if (resolution !== undefined && found !== null && found.category !== 'done') throw new RuntimeError('invalid_argument', `--resolution applies only when moving to a done status; ${found.key} is ${found.category}`, undefined, undefined, 'not_started')
          return ask({ op: 'changeStatus', itemId: target.id, statusKey: found?.key ?? to ?? label ?? category ?? '', ifVersion: text(inv, 'if-version') ?? null, resolution: resolution ?? null })
        }
        case 'work comment': {
          const comment = body(inv) ?? ''
          // 공백만 든 코멘트는 거절 — LA `issue_comment_add` 와 같은 뜻(r1 A9a). `--body` 는 연결 전에도 본다(validateWork).
          if (comment.trim().length === 0) throw new RuntimeError('invalid_argument', 'Comment body must not be empty or only whitespace', undefined, undefined, 'not_started')
          return ask({ op: 'addComment', itemId: item(ref).id, body: comment })
        }
      }
      throw new RuntimeError('invalid_argument', `Unknown work command ${inv.command}`)
    },
  }
}
