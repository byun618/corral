// 런타임 로컬 일감 모듈 (LIFE-859 ①) — main 의 로컬 출처가 `invoke` 로 부르는 명령 `work local` 하나.
//
// - DB 는 **첫 실행 때** 연다 — 모듈을 만들거나 등록하는 것만으로는 파일이 생기지 않는다(C1ⓑ). 이 모듈은 런타임 서버만 등록한다
//   (`server.ts`) — CLI(`cli.ts`)는 등록하지 않아 `agent-context` 에 나오지 않는다(사람·에이전트 표면은 LIFE-861).
// - 닫으면(`close`) 다시 열지 않는다 — 런타임 정리가 잠금을 풀기 전에 부른다(serve → 앱 넘김에서 두 프로세스가 같이 열지 않게).
// - 입력은 stdin JSON `{ call, writeId }` — 연산 손검증을 다시 한다(소켓으로도 닿을 수 있다). 결과는 `{ outcome, prefixes }` —
//   outcome 은 계약 모양 `{ ok, result | error }`, prefixes 는 그 시점의 스페이스 접두사(main 이 로컬 키 모양을 늘 새 값으로 갖게).
//   outcome 이 거절이어도 prefixes 는 싣는다. 저장소를 못 열면 명령 자체가 오류다(main 은 로컬 연결 오류로 본다).

import { readWorkCall, type WorkCall, type WorkResult } from '../../shared/work.js'
import { isRecord, safeParse } from '../../shared/json.js'
import { LOCAL_WORK_COMMAND, type LocalReach, type LocalWorkChange, type LocalWorkOrigin } from '../../shared/local-work.js'
import { RuntimeError, type CommandModule, type CommandSpec, type Invocation } from '../contracts.js'
import { localDbPath, openLocalDb, type LocalDb } from './db.js'
import { readLinkCall } from './link-call.js'
import { LocalWorkStore, type LocalOutcome } from './store.js'

export type LocalReply = { outcome: LocalOutcome; prefixes: string[] }

export type LocalWorkOptions = { pageSize?: number; busyTimeoutMs?: number; file?: string; onChange?: (change: LocalWorkChange) => void }
export type LocalWorkModule = CommandModule & {
  /**
   * 저장소 연산 하나 — 쓰기가 성공하면(`outcome.ok`) 변경 신호를 하나 낸다(CORR-32). `work local`·`work …` 가 같이 지난다.
   * `origin` = 그 요청이 지난 길의 표시(`LocalWorkChange`).
   */
  answer(request: LocalRequest & { origin: LocalWorkOrigin }): LocalOutcome
  close(): void
  /** 열린 저장소 — 없으면 연다. 시험·관문 도구가 스페이스를 심을 때(런타임 안에서만). */
  store(): LocalWorkStore
  /** 이 모듈이 DB 를 연 횟수(C1ⓑ — 쓰는 쪽 하나 계측). */
  opens(): number
}

const SPEC: CommandSpec = {
  command: LOCAL_WORK_COMMAND,
  path: ['work', 'local'],
  aliases: [],
  argumentMode: 'flags',
  summary: 'Local work source operation (desktop internal)',
  usage: 'internal — called by the desktop app with a JSON body on stdin',
  flags: ['help', 'json', 'timeout-ms', 'socket', 'instance'],
  positionalArgs: [],
  examples: [],
  notes: ['Not registered in the CLI client. The body is { call, writeId } where call is one work contract operation.'],
}

/** 쓰기 연산 — 직렬 lane 의 변경 표시와 변경 신호(CORR-32)가 같이 본다. 시험이 이 목록을 읽어 연산마다 신호를 센다. */
export const WRITES: ReadonlySet<WorkCall['op']> = new Set<WorkCall['op']>(['changeStatus', 'updateItem', 'createItem', 'setPlacement', 'setParent', 'changeKind', 'reorder', 'addRelation', 'removeRelation', 'addComment', 'updateComment', 'deleteComment', 'saveWorkLink', 'removeWorkLink', 'createSpace', 'archiveItem', 'unarchiveItem', 'deleteItem', 'updateSpace', 'archiveSpace', 'unarchiveSpace', 'deleteSpace'])

export type LocalRequest = { call: WorkCall; writeId: string | null }

/** stdin 본문 손검증 — 렌더러 연산(`readWorkCall`) + main 전용 링크 연산. 모르는 모양은 null. */
export function readLocalRequest(stdin: string | undefined): LocalRequest | null {
  const value = stdin === undefined ? null : safeParse(stdin)
  if (!isRecord(value)) return null
  const writeId = value.writeId ?? null
  if (!(writeId === null || (typeof writeId === 'string' && writeId.length > 0 && writeId.length <= 128))) return null
  const call = readWorkCall(value.call) ?? readLinkCall(value.call)
  return call === null ? null : { call, writeId }
}

export function localWorkModule(userData: string, options: LocalWorkOptions = {}): LocalWorkModule {
  let opened: { db: LocalDb; store: LocalWorkStore } | null = null
  let closed = false
  let opens = 0
  const open = (): LocalWorkStore => {
    if (closed) throw new RuntimeError('runtime_closing', '런타임이 닫히는 중이라 로컬 저장소를 열지 않습니다.')
    if (opened !== null) return opened.store
    const db = openLocalDb({ file: options.file ?? localDbPath(userData), busyTimeoutMs: options.busyTimeoutMs })
    opens += 1
    opened = { db, store: new LocalWorkStore({ db: db.db, deviceId: db.deviceId, pageSize: options.pageSize }) }
    return opened.store
  }
  /** 쓰기 → 저장소 → 성공이면 신호. 닿는 곳(`reach`)은 쓰기 전에 읽는다(지울 작업의 키). 신호를 듣는 쪽의 예외는 쓰기 결과에 닿지 않는다(R1). */
  const answer = ({ call, writeId, origin }: LocalRequest & { origin: LocalWorkOrigin }): LocalOutcome => {
    const store = open()
    const listener = options.onChange
    if (listener === undefined || !WRITES.has(call.op)) return store.answer({ call, writeId })
    let reach: LocalReach | null = null
    try { reach = store.reach(call) } catch { /* 닿는 곳을 못 읽어도 쓰기는 간다 — 신호는 연산만 싣는다. */ }
    const before = store.changeCount()
    const outcome = store.answer({ call, writeId })
    if (!outcome.ok) return outcome
    const changed = store.changeCount() > before
    try { listener(changeOf({ call, origin, reach, result: outcome.result, changed })) } catch { /* 듣는 쪽 실패는 쓰기와 무관하다(R1). */ }
    return outcome
  }
  return {
    specs: [SPEC],
    validate(invocation: Invocation) {
      if (invocation.args.length > 0) throw new RuntimeError('invalid_argument', `${LOCAL_WORK_COMMAND} takes no positional arguments`)
    },
    isMutation: (invocation) => {
      const request = readLocalRequest(invocation.stdin)
      return request !== null && WRITES.has(request.call.op)
    },
    serialKey: () => 'local-work',
    async execute(invocation, context): Promise<LocalReply> {
      const request = readLocalRequest(invocation.stdin)
      if (request === null) throw new RuntimeError('invalid_argument', '로컬 일감 요청 본문이 잘못됐습니다.')
      // 데스크톱(같은 프로세스 `invoke`)이 낸 쓰기만 자기 쓰기다 — 소켓으로 온 `work local` 은 바깥이다(CORR-32).
      const outcome = answer({ ...request, origin: context.transport === 'process' ? 'app' : 'outside' })
      return { outcome, prefixes: open().prefixes() }
    },
    answer,
    close() {
      closed = true
      if (opened === null) return
      opened.db.db.close()
      opened = null
    },
    store: open,
    opens: () => opens,
  }
}

/** 성공한 쓰기 하나의 신호 — 만든 작업·스페이스는 결과에서, 나머지는 쓰기 전에 읽은 닿는 곳에서. */
function changeOf({ call, origin, reach, result, changed }: { call: WorkCall; origin: LocalWorkOrigin; reach: LocalReach | null; result: WorkResult; changed: boolean }): LocalWorkChange {
  const made = result.op === 'createItem' ? { id: result.item.id, key: result.item.key } : null
  const spaceKey = result.op === 'createItem' ? result.item.spaceKey : result.op === 'createSpace' ? result.space.key : reach?.spaceKey ?? null
  return {
    op: call.op,
    origin,
    spaceKey,
    item: made ?? reach?.item ?? null,
    related: reach?.related ?? [],
    statusKey: result.op === 'changeStatus' ? result.item.statusKey : null,
    fields: call.op === 'updateItem' ? Object.keys(call.fields) : [],
    changed,
  }
}
