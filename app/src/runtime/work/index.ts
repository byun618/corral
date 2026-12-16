// 사람·에이전트용 로컬 일감 명령 `corral work …` (LIFE-861 ①).
//
// - CLI 와 런타임 서버가 같은 spec·같은 손검증을 쓴다. CLI 는 `answer` 없이 등록한다(파싱·`agent-context` 용) —
//   실행은 늘 런타임 쪽이고, 런타임은 `work local` 이 쓰는 그 로컬 모듈의 저장소(`answer`)를 받아 같은 직렬 lane(`local-work`)에서 돈다.
//   이 파일은 DB 를 모른다 — 저장소는 함수 하나로만 닿는다(쓰는 쪽 하나, LIFE-859 K4).
// - 키(`DEMO-1`)와 id 둘 다 받는다 — 키 모양이면 저장소 `findByKey`, 아니면 `getItem`. main 의 키 모양 캐시에 기대지 않는다.
// - 출력은 계약 결과(`WorkResult`) 그대로다. 계약이 거절하면 `work_<kind>` 오류(효과 없음 — `not_started`), 없는 일감·스페이스는 `not_found`.
// - 쓰기는 멱등이 아니다 — 시간 초과·`outcome: unknown` 이면 다시 보내지 말고 `work get`/`work list` 로 확인한다(notes).
// - LIFE-901: 연결·작업 링크·이력·부모·배치 명령, `work list` 거르기·검색, 쓰기 id(`--write-id` → 이력 행 `writeId`).
//   작업 링크 연산은 렌더러 계약이 받지 않는다 — `work local` 과 같은 손검증(`readLinkCall`)을 지난다. 거르기는 계약 밖 저장소 읽기(`filter`)다.
//   `--machine` 을 안 주면 앱이 쓰는 이 Mac 이름(userData `work-machine.json`)을 읽기만 한다 — 없거나 깨졌으면 거절(파일을 만들지 않는다).
// - LIFE-862: 보관·꺼내기·삭제(`work archive`·`unarchive`·`delete`)와 스페이스 수정·보관·꺼내기·삭제(`work space-*`), 목록의 보관 선택(`--archived`).
//   삭제는 되돌릴 수 없어 확인 값(`--confirm` = 일감 키 · 스페이스 접두사)을 받는다 — 비교는 저장소가 한다(한 자리). 스페이스는 보관된 것도 이름으로 찾는다.

import fs from 'node:fs'
import path from 'node:path'
import { isRecord, safeParse } from '../../shared/json.js'
import { readWorkCall, WORK_ARCHIVED_FILTERS, WORK_PRIORITIES, WORK_RELATION_KINDS, WORK_RESOLUTIONS, type WorkCall, type WorkCategory, type WorkError, type WorkItem, type WorkPlacement, type WorkResult, type WorkSpace, type WorkStatus } from '../../shared/work.js'
import { readLinkCall } from '../local-work/link-call.js'
import type { LocalFilter } from '../local-work/store.js'
import { RuntimeError, reject, stringFlag, type CommandModule, type CommandSpec, type Invocation } from '../contracts.js'

type WorkOutcome = { ok: true; result: WorkResult } | { ok: false; error: WorkError }
export type WorkAnswer = (request: { call: WorkCall; writeId: string | null }) => WorkOutcome
/** 거른 목록(LIFE-901) — 저장소의 계약 밖 읽기. id 는 푼 값, 결과는 `listItems` 모양. 타입만 가져온다(CLI 번들에 저장소가 실리지 않는다). */
export type WorkFilter = (filter: LocalFilter) => WorkOutcome
export type WorkStore = { answer: WorkAnswer; filter?: WorkFilter }

/** 없는 일감·스페이스 — 문서·notes·MCP 가 같은 값을 쓴다. */
export const WORK_NOT_FOUND = 'not_found'
const CATEGORIES: readonly WorkCategory[] = ['todo', 'in_progress', 'done']
const PLACEMENTS: readonly WorkPlacement[] = ['board', 'backlog']
/** 쓰기 id 모양 — life-assistant `clientWriteId` 와 같다. MCP 도 이 값을 쓴다. */
export const WRITE_ID_SHAPE = /^[A-Za-z0-9_-]{1,64}$/
/** 앱이 이 Mac 의 링크 machine 이름을 두는 파일(main `work/machine.ts` 의 `MACHINE_FILE` 과 같은 이름·형식 `{ version: 1, machine }`). */
const MACHINE_FILE = 'work-machine.json'
/** 링크 machine 이름 상한 — life-assistant `machine` 최대 100자, 앱 `normalizeMachine` 도 100자로 자른다. */
export const MACHINE_MAX = 100
const LINK_FLAGS = ['worktree', 'branch', 'pr', 'session']
const LIST_FILTERS = ['kind', 'parent', 'root', 'category', 'placement', 'query']
const KEY_SHAPE = /^[A-Za-z][A-Za-z0-9]*-\d{1,15}$/
const COMMON = ['help', 'json', 'timeout-ms', 'socket', 'instance']
const KEY_NOTE = 'An item is named by its key (DEMO-1, case-insensitive prefix) or its id. A space is named by its id from `corral work spaces`; a source whose spaces carry a prefix field (keyPrefix) also takes the space prefix.'
const DOWN_NOTE = 'Needs a running corral runtime: when the app is not running the command is refused with runtime_unavailable (exit 1) — start it with `corral open` (app) or `corral serve` (headless). The CLI never opens the database itself.'
const RETRY_NOTE = 'Writes are not idempotent: on a timeout or outcome "unknown" do not resend — check with `corral work get`/`corral work list` first.'
const WRITE_ID_NOTE = '--write-id (letters, digits, _ and -, 1..64) is stored as writeId on every history row this write leaves (`corral work history`).'
const LINK_NOTE = 'A work link is one of --worktree PATH (with optional --repo-root), --branch NAME (with optional --repo-root), --pr URL (http/https, with optional --state open|merged|closed) or --session ID (with optional --agent). The same link is kind + main value + machine. Without --machine the app\'s name for this Mac (work-machine.json in the app data, written when the app starts) is used; when it is missing — for example a headless `corral serve` on data the app never opened — the command is refused: pass --machine.'
const LINK_USAGE = '(--worktree PATH | --branch NAME | --pr URL | --session ID) [--repo-root PATH] [--state open|merged|closed] [--agent NAME] [--machine NAME]'
const ARCHIVED_NOTE = '--archived exclude (default) leaves archived ones out, only lists just the archived ones, all lists both. Archived ones carry archived: true.'
const DELETE_NOTE = 'Deleting cannot be undone — there is no trash. --confirm must repeat the target (item key or space prefix, case-insensitive); otherwise nothing is deleted (work_rejected).'
const COMMENT_ID_NOTE = '--comment is comments[].id of `corral work comments` on that item. A comment of another item, or one already deleted, is refused (work_rejected); nothing changes.'
const ERROR_NOTE = `Errors: ${WORK_NOT_FOUND} (no such item/space), work_conflict (--if-version is stale; resources.current holds the current item, nothing saved), work_rejected / work_invalid_request (the work contract refused the input; nothing saved).`

function spec({ name, summary, usage, flags = [], positional = false, booleans = [], examples, notes = [] }: { name: string; summary: string; usage: string; flags?: string[]; positional?: boolean; booleans?: string[]; examples: string[]; notes?: string[] }): CommandSpec {
  return {
    command: `work ${name}`, path: ['work', name], aliases: [], argumentMode: 'flags', booleanFlags: [...booleans, ...(flags.includes('stdin') ? ['stdin'] : [])], summary,
    usage: `corral work ${name} ${usage}${usage ? ' ' : ''}[--json] [--timeout-ms VALUE] [--socket VALUE] [--instance VALUE]`,
    flags: [...flags, ...COMMON], positionalArgs: positional ? ['item'] : [], examples, notes: [...notes, KEY_NOTE, DOWN_NOTE, ERROR_NOTE],
  }
}

export const WORK_SPECS: CommandSpec[] = [
  spec({ name: 'spaces', summary: 'List local work spaces', usage: '[--archived exclude|only|all]', flags: ['archived'], examples: ['corral work spaces --json', 'corral work spaces --archived only --json'], notes: [ARCHIVED_NOTE] }),
  spec({ name: 'statuses', summary: 'List statuses and kinds of a local space', usage: '--space KEY', flags: ['space'], examples: ['corral work statuses --space <space key> --json'] }),
  spec({ name: 'list', summary: 'List items of a local space, one page at a time, optionally filtered', usage: '--space KEY [--kind KEY] [--parent KEY|ID | --root KEY|ID] [--category todo|in_progress|done] [--placement board|backlog] [--query TEXT] [--archived exclude|only|all] [--cursor VALUE]', flags: ['space', 'cursor', 'archived', ...LIST_FILTERS],
    examples: ['corral work list --space <space key> --json', 'corral work list --space <space key> --root DEMO-1 --category todo --json', 'corral work list --space <space key> --query "release" --json', 'corral work list --space <space key> --archived only --json'],
    notes: ['Pages hold 100 items; pass nextCursor back as --cursor for the next page (with the same filters).', 'Filters combine with AND. --parent = direct children; --root = every descendant at any depth, the root itself excluded (not with --parent). --query matches title, body and key, ignoring case.', ARCHIVED_NOTE] }),
  spec({ name: 'get', summary: 'Show one local item with body, relations and work links', usage: '<KEY|ID>', positional: true, examples: ['corral work get DEMO-1 --json'] }),
  spec({ name: 'create', summary: 'Create a local item', usage: '--space KEY --title VALUE [--kind KEY] [--body VALUE | --stdin] [--status KEY | --category todo|in_progress|done] [--priority highest|high|medium|low|lowest] [--parent KEY|ID] [--backlog] [--write-id VALUE]', flags: ['space', 'title', 'kind', 'body', 'stdin', 'status', 'category', 'priority', 'parent', 'backlog', 'write-id'], booleans: ['backlog'],
    examples: ['corral work create --space <space key> --title "Write the notes" --json', 'corral work create --space <space key> --kind epic --title "Parent"', 'corral work create --space <space key> --title "Child" --parent DEMO-1'],
    notes: ['--kind defaults to task. A child needs a parent whose kind allows it (epic → task|bug|checkpoint, checkpoint → task|bug, bug → task). An item cannot be created in a done status (--category done is refused).', WRITE_ID_NOTE, RETRY_NOTE] }),
  spec({ name: 'update', summary: 'Change title, body, priority or due date of a local item', usage: '<KEY|ID> [--title VALUE] [--body VALUE | --stdin] [--priority VALUE|none] [--due ISO-UTC|none] [--if-version VALUE] [--write-id VALUE]', positional: true, flags: ['title', 'body', 'stdin', 'priority', 'due', 'if-version', 'write-id'],
    examples: ['corral work update DEMO-1 --title "New title" --priority high --json'], notes: ['--if-version refuses the write when the item changed since that version. Parent and board/backlog have their own commands (`work parent`, `work placement`).', WRITE_ID_NOTE, RETRY_NOTE] }),
  spec({ name: 'status', summary: 'Move a local item to another status', usage: '<KEY|ID> (--to KEY | --to-label LABEL | --to-category todo|in_progress|done) [--resolution completed|cancelled] [--if-version VALUE] [--write-id VALUE]', positional: true, flags: ['to', 'to-label', 'to-category', 'resolution', 'if-version', 'write-id'],
    examples: ['corral work status DEMO-1 --to done --json'], notes: ['Status keys come from `corral work statuses`. A done status records the resolution (default completed); --resolution with a status that is not done is refused.', 'Any move is applied, backward and same-status included (there is no forward-only guard).', WRITE_ID_NOTE, RETRY_NOTE] }),
  spec({ name: 'comment', summary: 'Add a comment to a local item', usage: '<KEY|ID> (--body VALUE | --stdin)', positional: true, flags: ['body', 'stdin'], examples: ['corral work comment DEMO-1 --body "Looks good" --json'], notes: ['A comment that is empty or only whitespace is refused.', RETRY_NOTE] }),
  spec({ name: 'comments', summary: 'List comments of a local item', usage: '<KEY|ID>', positional: true, examples: ['corral work comments DEMO-1 --json'] }),
  // CORR-20 — 코멘트 수정·삭제. 일감과 코멘트 id(`work comments` 의 comments[].id) 둘 다 받는다 — 그 일감의 코멘트가 아니면 저장소가 거절한다.
  spec({ name: 'comment-update', summary: 'Replace the text of a comment on a local item', usage: '<KEY|ID> --comment ID (--body VALUE | --stdin)', positional: true, flags: ['comment', 'body', 'stdin'],
    examples: ['corral work comment-update DEMO-1 --comment <comments[].id> --body "Fixed typo" --json'], notes: [COMMENT_ID_NOTE, 'Only the text changes: id, author and createdAt stay. A text that is empty or only whitespace is refused. Leaves no history row.', RETRY_NOTE] }),
  spec({ name: 'comment-delete', summary: 'Delete a comment from a local item for good (cannot be undone)', usage: '<KEY|ID> --comment ID', positional: true, flags: ['comment'],
    examples: ['corral work comment-delete DEMO-1 --comment <comments[].id> --json'], notes: [COMMENT_ID_NOTE, 'Deleting cannot be undone — there is no trash. Leaves no history row.', RETRY_NOTE] }),
  spec({ name: 'relate', summary: 'Link a local item to another item (blocks, duplicates, relates to)', usage: '<KEY|ID> --relation is_blocked_by|blocks|duplicates|is_duplicated_by|relates_to --other KEY|ID [--write-id VALUE]', positional: true, flags: ['relation', 'other', 'write-id'],
    examples: ['corral work relate DEMO-2 --relation is_blocked_by --other DEMO-1 --json'], notes: ['Reads as "<item> <relation> <other>". Both items show the link (the other side with the paired relation) and both get a history row. The same link again (or its mirror, e.g. B is_blocked_by A after A blocks B) is refused.', WRITE_ID_NOTE, RETRY_NOTE] }),
  spec({ name: 'unrelate', summary: 'Remove a link between two local items', usage: '<KEY|ID> --relation-id ID [--write-id VALUE]', positional: true, flags: ['relation-id', 'write-id'],
    examples: ['corral work unrelate DEMO-2 --relation-id <relations[].id> --json'], notes: ['The relation id is relations[].id of `corral work get` on that item; the link goes away on both items.', WRITE_ID_NOTE, RETRY_NOTE] }),
  spec({ name: 'link-add', summary: 'Add a work link (worktree, branch, pull request, agent session) to a local item', usage: `<KEY|ID> ${LINK_USAGE} [--repo NAME]`, positional: true, flags: [...LINK_FLAGS, 'repo-root', 'state', 'agent', 'machine', 'repo'],
    examples: ['corral work link-add DEMO-1 --branch feature/notes --repo notes --json', 'corral work link-add DEMO-1 --pr https://example.com/pr/1 --state open --json'], notes: [LINK_NOTE, 'Adding the same link again keeps one row and updates --repo and the extra values. The item version does not change.'] }),
  spec({ name: 'link-remove', summary: 'Remove a work link from a local item, by value', usage: `<KEY|ID> ${LINK_USAGE}`, positional: true, flags: [...LINK_FLAGS, 'repo-root', 'state', 'agent', 'machine'],
    examples: ['corral work link-remove DEMO-1 --branch feature/notes --json'], notes: [LINK_NOTE, 'Removing a link that is not there is not an error; the answer is the current list. The same path on another machine is kept.'] }),
  spec({ name: 'links', summary: 'List work links of a local item', usage: '<KEY|ID>', positional: true, examples: ['corral work links DEMO-1 --json'] }),
  spec({ name: 'history', summary: 'List the change history of a local item, oldest first', usage: '<KEY|ID>', positional: true, examples: ['corral work history DEMO-1 --json'],
    notes: ['One row per changed field (status, title, body, priority, dueAt, placement, parent, relation, child, kind), oldest first, no pages. writeId is the --write-id of the write that left it. Creating an item, comments and work links leave no row.'] }),
  spec({ name: 'parent', summary: 'Move a local item under another parent, or detach it', usage: '<KEY|ID> --to KEY|ID|none [--if-version VALUE] [--write-id VALUE]', positional: true, flags: ['to', 'if-version', 'write-id'],
    examples: ['corral work parent DEMO-3 --to DEMO-1 --json', 'corral work parent DEMO-3 --to none --json'], notes: ['--to none detaches the item. The parent must be in the same space, must allow this kind and cannot be the item itself or one of its descendants.', WRITE_ID_NOTE, RETRY_NOTE] }),
  spec({ name: 'kind', summary: 'Change the kind of a local item, keeping its key', usage: '<KEY|ID> --to KIND [--if-version VALUE] [--write-id VALUE]', positional: true, flags: ['to', 'if-version', 'write-id'],
    examples: ['corral work kind DEMO-3 --to checkpoint --json'], notes: ['Kind keys come from `corral work statuses`. Key, parent, children, comments and links stay. The parent must allow the new kind, and every child (archived ones too) must be allowed under it — otherwise it is refused with the child keys (nothing is moved for you). Changing to the same kind changes nothing (the version stays).', WRITE_ID_NOTE, RETRY_NOTE] }),
  spec({ name: 'placement', summary: 'Move a local item between the board and the backlog', usage: '<KEY|ID> --to board|backlog [--if-version VALUE] [--write-id VALUE]', positional: true, flags: ['to', 'if-version', 'write-id'],
    examples: ['corral work placement DEMO-3 --to backlog --json'], notes: ['Moving to where the item already is changes nothing (the version stays).', WRITE_ID_NOTE, RETRY_NOTE] }),
  spec({ name: 'archive', summary: 'Archive a local item (hide it from lists; it can be unarchived)', usage: '<KEY|ID> [--write-id VALUE]', positional: true, flags: ['write-id'],
    examples: ['corral work archive DEMO-3 --json'], notes: ['Only that item is archived — its children stay listed. An archived item leaves default lists, children lists and open counts; get/history still read it. Archiving an archived item is refused. Leaves one history row.', WRITE_ID_NOTE, RETRY_NOTE] }),
  spec({ name: 'unarchive', summary: 'Bring an archived local item back to the lists, in the same place', usage: '<KEY|ID> [--write-id VALUE]', positional: true, flags: ['write-id'],
    examples: ['corral work unarchive DEMO-3 --json'], notes: ['The item comes back with the same status, order and board/backlog. Unarchiving an item that is not archived is refused. Leaves one history row.', WRITE_ID_NOTE, RETRY_NOTE] }),
  spec({ name: 'delete', summary: 'Delete a local item for good (cannot be undone)', usage: '<KEY|ID> --confirm KEY [--write-id VALUE]', positional: true, flags: ['confirm', 'write-id'],
    examples: ['corral work delete DEMO-3 --confirm DEMO-3 --json'], notes: [DELETE_NOTE, 'Its comments, history, work links and links to other items go with it; each linked item gets a history row. An item with children (archived ones too) is refused — move or delete the children first. The number is not reused.', WRITE_ID_NOTE, RETRY_NOTE] }),
  spec({ name: 'space-update', summary: 'Rename a local space or change its description', usage: '--space KEY [--name VALUE] [--description VALUE|none]', flags: ['space', 'name', 'description'],
    examples: ['corral work space-update --space DEMO --name "Demo board" --json'], notes: ['The prefix never changes (item keys stay). --description none clears it. A name is 1..200 characters after trimming.', RETRY_NOTE] }),
  spec({ name: 'space-archive', summary: 'Archive a local space (hide it; new items cannot be created in it)', usage: '--space KEY', flags: ['space'],
    examples: ['corral work space-archive --space DEMO --json'], notes: ['Its items stay readable by key or id and with `work list --space`. `work spaces --archived only` lists archived spaces.', RETRY_NOTE] }),
  spec({ name: 'space-unarchive', summary: 'Bring an archived local space back', usage: '--space KEY', flags: ['space'], examples: ['corral work space-unarchive --space DEMO --json'], notes: [RETRY_NOTE] }),
  spec({ name: 'space-delete', summary: 'Delete a local space with every item in it, for good (cannot be undone)', usage: '--space KEY --confirm PREFIX [--write-id VALUE]', flags: ['space', 'confirm', 'write-id'],
    examples: ['corral work space-delete --space DEMO --confirm DEMO --json'], notes: [DELETE_NOTE, 'Statuses, kinds and every item of the space (with their comments, history, work links and links) go with it; items of other spaces that were linked get a history row. The prefix becomes free again: a new space with it starts at number 1.', WRITE_ID_NOTE, RETRY_NOTE] }),
]

const WRITES = new Set(['work create', 'work update', 'work status', 'work comment', 'work comment-update', 'work comment-delete', 'work relate', 'work unrelate', 'work link-add', 'work link-remove', 'work parent', 'work kind', 'work placement',
  'work archive', 'work unarchive', 'work delete', 'work space-update', 'work space-archive', 'work space-unarchive', 'work space-delete'])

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
  oneOf({ inv, name: 'archived', values: WORK_ARCHIVED_FILTERS })
  atMostOne({ inv, names: ['body', 'stdin'] })
  const writeId = inv.flags['write-id']
  if (writeId !== undefined && !(typeof writeId === 'string' && WRITE_ID_SHAPE.test(writeId))) reject('--write-id must be 1..64 letters, digits, _ or -')
  switch (inv.command) {
    case 'work list':
      oneOf({ inv, name: 'placement', values: PLACEMENTS })
      atMostOne({ inv, names: ['parent', 'root'] })
      // 빈 거르기 값은 「전부」도 「없음」도 아니다 — MCP(minLength 1)와 같게 연결 전에 거절(LIFE-901 r1 F).
      for (const name of ['kind', 'parent', 'root', 'query']) if (inv.flags[name] === '') reject(`--${name} must not be empty`)
      return
    case 'work relate':
      if (inv.flags.relation === undefined || inv.flags.other === undefined) reject('work relate needs --relation and --other')
      oneOf({ inv, name: 'relation', values: WORK_RELATION_KINDS })
      return
    case 'work unrelate':
      if (inv.flags['relation-id'] === undefined) reject('work unrelate needs --relation-id')
      return
    case 'work link-add':
    case 'work link-remove':
      validateLink(inv)
      return
    case 'work parent':
      if (inv.flags.to === undefined) reject('work parent needs --to KEY|ID|none')
      return
    case 'work kind':
      if (typeof inv.flags.to !== 'string' || inv.flags.to.length === 0) reject('work kind needs --to KIND')
      return
    case 'work placement':
      if (inv.flags.to === undefined) reject('work placement needs --to board|backlog')
      oneOf({ inv, name: 'to', values: PLACEMENTS })
      return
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
    case 'work comment-update':
    case 'work comment-delete':
      if (typeof inv.flags.comment !== 'string' || inv.flags.comment.trim().length === 0) reject(`${inv.command} needs --comment ID (comments[].id of corral work comments)`)
      if (inv.command === 'work comment-delete') return
      exactlyOne({ inv, names: ['body', 'stdin'] })
      if (typeof inv.flags.body === 'string' && inv.flags.body.trim().length === 0) reject('work comment-update --body must not be empty or only whitespace')
      return
    case 'work delete':
    case 'work space-delete':
      if (typeof inv.flags.confirm !== 'string' || inv.flags.confirm.trim().length === 0) reject(`${inv.command} needs --confirm ${inv.command === 'work delete' ? 'KEY (the item key again)' : 'PREFIX (the space prefix again)'}`)
      return
    case 'work space-update':
      if (inv.flags.name === undefined && inv.flags.description === undefined) reject('work space-update needs at least one of --name, --description')
      return
  }
}

/**
 * 작업 링크 플래그 — 종류 하나, 그 종류의 부가 값만. 길이·빈 값은 `readLinkCall` 이 다시 본다(연결 뒤 같은 검사).
 * 지우기는 값(종류 + 핵심 값 + machine)으로만 찾는다 — 부가 값은 보지도 검사하지도 않는다(LA 「부가 값은 무시」, LIFE-901 r1 G).
 */
function validateLink(inv: Invocation): void {
  exactlyOne({ inv, names: LINK_FLAGS })
  const pr = inv.flags.pr
  if (typeof pr === 'string' && !/^https?:\/\/\S/i.test(pr)) reject('--pr must be an http or https URL')
  const machine = inv.flags.machine
  if (typeof machine === 'string') {
    // life-assistant `parseOptionalText` 와 같은 순서 — 앞뒤 공백을 뗀 값이 비지 않고 100자 이하, 제어 문자 없음(LIFE-901 r2 M·r3 U).
    // 넘는 이름은 앱(`normalizeMachine`, 100자)이 남긴 링크와 같은 행이 될 수 없다(D1). 저장도 뗀 값이다(저장소 `trim`).
    const name = machine.trim()
    if (name.length === 0) reject('--machine must not be only whitespace')
    if (name.length > MACHINE_MAX) reject(`--machine must be at most ${MACHINE_MAX} characters after trimming`)
    if (hasControl(name)) reject('--machine must not contain control characters (line breaks, tabs, …)')
  }
  if (inv.command === 'work link-remove') return
  const given = (name: string) => inv.flags[name] !== undefined
  if (given('repo-root') && !given('worktree') && !given('branch')) reject('--repo-root goes with --worktree or --branch')
  if (given('state') && !given('pr')) reject('--state goes with --pr')
  if (given('agent') && !given('session')) reject('--agent goes with --session')
  oneOf({ inv, name: 'state', values: ['open', 'merged', 'closed'] })
}

/** U+0000–U+001F·U+007F 가 있는가(정규식 대신 — no-control-regex). */
function hasControl(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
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
    case 'updateComment': return `${prefix} — a comment must be 1..65536 characters and the item and comment ids 1..512 characters.`
    case 'updateSpace': return `${prefix} — check the name and description length.`
    default: return `${prefix} — check the key, id or cursor.`
  }
}

function text(inv: Invocation, name: string): string | undefined {
  const value = inv.flags[name]
  return typeof value === 'string' ? value : undefined
}

/** 앱이 정한 이 Mac 의 링크 machine 이름 — 읽기만 한다. 없거나 모양이 틀리면 null(main `readSaved`·`normalizeMachine` 과 같은 규칙). */
export function savedMachine(userData: string): string | null {
  let raw: string
  try {
    raw = fs.readFileSync(path.join(userData, MACHINE_FILE), 'utf8')
  } catch {
    return null
  }
  const parsed = safeParse(raw)
  if (!isRecord(parsed) || parsed.version !== 1 || typeof parsed.machine !== 'string') return null
  const name = parsed.machine.trim().slice(0, MACHINE_MAX).trim()
  return name.length > 0 ? name : null
}

/** 작업 링크 플래그 → 링크 값. 모양 검사는 `readLinkCall` 이 한다. 지우기(`extras: false`)는 부가 값을 버린다 — 판별 키에 들지 않는다. */
function linkOf({ inv, extras }: { inv: Invocation; extras: boolean }): Record<string, unknown> {
  const extra = (name: string): string | null => extras ? text(inv, name) ?? null : null
  if (inv.flags.worktree !== undefined) return { kind: 'worktree', path: text(inv, 'worktree'), repoRoot: extra('repo-root') }
  if (inv.flags.branch !== undefined) return { kind: 'branch', name: text(inv, 'branch'), repoRoot: extra('repo-root') }
  if (inv.flags.pr !== undefined) return { kind: 'pull_request', url: text(inv, 'pr'), state: extra('state') }
  return { kind: 'agent_session', sessionId: text(inv, 'session'), agent: extra('agent') }
}

function invalid(message: string): never {
  throw new RuntimeError('invalid_argument', message, undefined, undefined, 'not_started')
}

export function workModule(store?: WorkStore): CommandModule {
  /** 계약 손검증(`readWorkCall` — 렌더러·main 과 같은 검사)을 지난 연산만 저장소에 닿는다. 작업 링크 연산은 `work local` 과 같은 `readLinkCall`. */
  const run = ({ raw, writeId = null }: { raw: Record<string, unknown>; writeId?: string | null }): WorkOutcome => {
    if (store === undefined) throw new RuntimeError('client_command', 'work commands execute in the corral runtime')
    const call = readWorkCall(raw) ?? readLinkCall(raw)
    if (call === null) throw new RuntimeError('work_invalid_request', invalidMessage(raw.op), undefined, undefined, 'not_started')
    return store.answer({ call, writeId })
  }
  const ask = (raw: Record<string, unknown>, writeId: string | null = null): WorkResult => {
    const outcome = run({ raw, writeId })
    return outcome.ok ? outcome.result : refused(outcome.error)
  }
  const space = (ref: string): WorkSpace => {
    // 보관된 스페이스도 찾는다(LIFE-862 — 꺼내기·삭제·그 안 일감 읽기). 보관 스페이스에 만들기는 저장소가 거절한다.
    const listed = ask({ op: 'listSpaces', archived: 'all' })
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
    const outcome = run({ raw: { op: 'getItem', itemId: ref } })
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
  const writeIdOf = (inv: Invocation): string | null => text(inv, 'write-id') ?? null
  const list = (inv: Invocation): WorkResult => {
    const spaceKey = space(text(inv, 'space') ?? '').key
    const cursor = text(inv, 'cursor') ?? null
    // 거르는 칸이 하나도 없으면 지금 그대로 계약 `listItems`(LIFE-901 C7ⓖ — 결과가 base 와 같아야 한다).
    const archived = text(inv, 'archived')
    if (!LIST_FILTERS.some((name) => inv.flags[name] !== undefined)) return ask(archived === undefined ? { op: 'listItems', spaceKey, cursor } : { op: 'listItems', spaceKey, cursor, archived })
    if (store?.filter === undefined) throw new RuntimeError('client_command', 'work list filters execute in the corral runtime')
    const parent = text(inv, 'parent')
    const root = text(inv, 'root')
    const category = CATEGORIES.find((value) => value === text(inv, 'category'))
    const placement = PLACEMENTS.find((value) => value === text(inv, 'placement'))
    const outcome = store.filter({ spaceKey, cursor, kindKey: text(inv, 'kind'), parentId: parent === undefined ? undefined : item(parent).id, rootId: root === undefined ? undefined : item(root).id, category, placement, query: text(inv, 'query'),
      archived: WORK_ARCHIVED_FILTERS.find((value) => value === archived) })
    return outcome.ok ? outcome.result : refused(outcome.error)
  }
  const workLink = (inv: Invocation, userData: string): WorkResult => {
    const target = item(inv.args[0] ?? '')
    // 명시 값은 뗀 값을 싣는다 — 손검증(뗀 값 1~100자)이 약속한 범위를 런타임 손검증(원문 512자)이 다시 자르지 않게(LIFE-901 r4 V). 저장소도 뗀 값을 저장한다.
    const machine = text(inv, 'machine')?.trim() ?? savedMachine(userData) ?? invalid('No saved name for this Mac in the app data (the app records it when it starts; a headless `corral serve` on data the app never opened has none) — pass --machine NAME.')
    const op = inv.command === 'work link-add' ? 'saveWorkLink' : 'removeWorkLink'
    return ask({ op, itemId: target.id, link: linkOf({ inv, extras: op === 'saveWorkLink' }), machine, ...(op === 'saveWorkLink' ? { repo: text(inv, 'repo') ?? null } : {}) })
  }
  return {
    specs: WORK_SPECS,
    validate: validateWork,
    isMutation: (inv) => WRITES.has(inv.command),
    serialKey: () => 'local-work',
    async execute(inv, context): Promise<WorkResult | { op: 'listWorkLinks'; workLinks: WorkItem['workLinks'] }> {
      const ref = inv.args[0] ?? ''
      switch (inv.command) {
        case 'work spaces': {
          const archived = text(inv, 'archived')
          return ask(archived === undefined ? { op: 'listSpaces' } : { op: 'listSpaces', archived })
        }
        case 'work statuses':
          return ask({ op: 'listStatuses', spaceKey: space(text(inv, 'space') ?? '').key })
        case 'work list':
          return list(inv)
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
            body: body(inv), statusKey: status, priority, placement: inv.flags.backlog === true ? 'backlog' : undefined }, writeIdOf(inv))
        }
        case 'work update': {
          const target = item(ref)
          const priority = text(inv, 'priority')
          const due = text(inv, 'due')
          const fields = { title: text(inv, 'title'), body: body(inv), priority: priority === 'none' ? null : priority, dueAt: due === 'none' ? null : due }
          return ask({ op: 'updateItem', itemId: target.id, fields: Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)), ifVersion: text(inv, 'if-version') ?? null }, writeIdOf(inv))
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
          return ask({ op: 'changeStatus', itemId: target.id, statusKey: found?.key ?? to ?? label ?? category ?? '', ifVersion: text(inv, 'if-version') ?? null, resolution: resolution ?? null }, writeIdOf(inv))
        }
        case 'work comment': {
          const comment = body(inv) ?? ''
          // 공백만 든 코멘트는 거절 — LA `issue_comment_add` 와 같은 뜻(r1 A9a). `--body` 는 연결 전에도 본다(validateWork).
          if (comment.trim().length === 0) throw new RuntimeError('invalid_argument', 'Comment body must not be empty or only whitespace', undefined, undefined, 'not_started')
          return ask({ op: 'addComment', itemId: item(ref).id, body: comment })
        }
        case 'work comment-update': {
          const comment = body(inv) ?? ''
          // `--stdin` 은 연결 뒤에야 본문을 안다 — 공백뿐이면 여기서 거절(`work comment` 와 같다).
          if (comment.trim().length === 0) throw new RuntimeError('invalid_argument', 'Comment body must not be empty or only whitespace', undefined, undefined, 'not_started')
          return ask({ op: 'updateComment', itemId: item(ref).id, commentId: text(inv, 'comment'), body: comment })
        }
        case 'work comment-delete':
          return ask({ op: 'deleteComment', itemId: item(ref).id, commentId: text(inv, 'comment') })
        case 'work relate': {
          const target = item(ref)
          return ask({ op: 'addRelation', itemId: target.id, kind: text(inv, 'relation'), otherKey: item(text(inv, 'other') ?? '').key }, writeIdOf(inv))
        }
        case 'work unrelate':
          return ask({ op: 'removeRelation', itemId: item(ref).id, relationId: text(inv, 'relation-id') }, writeIdOf(inv))
        case 'work link-add':
        case 'work link-remove':
          return workLink(inv, context.userData)
        case 'work links':
          return { op: 'listWorkLinks', workLinks: item(ref).workLinks }
        case 'work history':
          return ask({ op: 'listHistory', itemId: item(ref).id })
        case 'work parent': {
          const target = item(ref)
          const to = text(inv, 'to') ?? ''
          return ask({ op: 'setParent', itemId: target.id, spaceKey: target.spaceKey, parentId: to.toLowerCase() === 'none' ? null : item(to).id, ifVersion: text(inv, 'if-version') ?? null }, writeIdOf(inv))
        }
        case 'work kind':
          return ask({ op: 'changeKind', itemId: item(ref).id, kindKey: text(inv, 'to'), ifVersion: text(inv, 'if-version') ?? null }, writeIdOf(inv))
        case 'work placement':
          return ask({ op: 'setPlacement', itemId: item(ref).id, placement: text(inv, 'to'), ifVersion: text(inv, 'if-version') ?? null }, writeIdOf(inv))
        case 'work archive':
        case 'work unarchive':
          return ask({ op: inv.command === 'work archive' ? 'archiveItem' : 'unarchiveItem', itemId: item(ref).id }, writeIdOf(inv))
        case 'work delete':
          return ask({ op: 'deleteItem', itemId: item(ref).id, confirmKey: text(inv, 'confirm') }, writeIdOf(inv))
        case 'work space-update': {
          const description = text(inv, 'description')
          return ask({ op: 'updateSpace', spaceKey: space(text(inv, 'space') ?? '').key, name: text(inv, 'name'), description: description === 'none' ? null : description })
        }
        case 'work space-archive':
        case 'work space-unarchive':
          return ask({ op: inv.command === 'work space-archive' ? 'archiveSpace' : 'unarchiveSpace', spaceKey: space(text(inv, 'space') ?? '').key })
        case 'work space-delete':
          return ask({ op: 'deleteSpace', spaceKey: space(text(inv, 'space') ?? '').key, confirmPrefix: text(inv, 'confirm') }, writeIdOf(inv))
      }
      throw new RuntimeError('invalid_argument', `Unknown work command ${inv.command}`)
    },
  }
}
