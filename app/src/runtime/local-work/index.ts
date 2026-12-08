// 런타임 로컬 일감 모듈 (LIFE-859 ①) — main 의 로컬 출처가 `invoke` 로 부르는 명령 `work local` 하나.
//
// - DB 는 **첫 실행 때** 연다 — 모듈을 만들거나 등록하는 것만으로는 파일이 생기지 않는다(C1ⓑ). 이 모듈은 런타임 서버만 등록한다
//   (`server.ts`) — CLI(`cli.ts`)는 등록하지 않아 `agent-context` 에 나오지 않는다(사람·에이전트 표면은 LIFE-861).
// - 닫으면(`close`) 다시 열지 않는다 — 런타임 정리가 잠금을 풀기 전에 부른다(serve → 앱 넘김에서 두 프로세스가 같이 열지 않게).
// - 입력은 stdin JSON `{ call, writeId }` — 연산 손검증을 다시 한다(소켓으로도 닿을 수 있다). 결과는 `{ outcome, prefixes }` —
//   outcome 은 계약 모양 `{ ok, result | error }`, prefixes 는 그 시점의 스페이스 접두사(main 이 로컬 키 모양을 늘 새 값으로 갖게).
//   outcome 이 거절이어도 prefixes 는 싣는다. 저장소를 못 열면 명령 자체가 오류다(main 은 로컬 연결 오류로 본다).

import { readWorkCall, type WorkCall } from '../../shared/work.js'
import { isRecord, safeParse } from '../../shared/json.js'
import { LOCAL_WORK_COMMAND, readWorkLinkValue } from '../../shared/local-work.js'
import { RuntimeError, type CommandModule, type CommandSpec, type Invocation } from '../contracts.js'
import { localDbPath, openLocalDb, type LocalDb } from './db.js'
import { LocalWorkStore, type LocalOutcome } from './store.js'

export type LocalReply = { outcome: LocalOutcome; prefixes: string[] }

export type LocalWorkOptions = { pageSize?: number; busyTimeoutMs?: number; file?: string }
export type LocalWorkModule = CommandModule & {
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

const WRITES = new Set<WorkCall['op']>(['changeStatus', 'updateItem', 'createItem', 'setPlacement', 'setParent', 'reorder', 'addRelation', 'removeRelation', 'addComment', 'saveWorkLink', 'removeWorkLink', 'createSpace'])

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

function readLinkCall(value: unknown): WorkCall | null {
  if (!isRecord(value) || (value.op !== 'saveWorkLink' && value.op !== 'removeWorkLink')) return null
  const link = readWorkLinkValue(value.link)
  const { itemId, machine } = value
  if (link === null || typeof itemId !== 'string' || itemId.length === 0 || itemId.length > 512 || typeof machine !== 'string' || machine.trim().length === 0 || machine.length > 512) return null
  if (value.op === 'removeWorkLink') return { op: 'removeWorkLink', itemId, link, machine }
  const repo = value.repo ?? null
  if (!(repo === null || (typeof repo === 'string' && repo.length <= 512))) return null
  return { op: 'saveWorkLink', itemId, link, machine, repo }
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
    async execute(invocation): Promise<LocalReply> {
      const request = readLocalRequest(invocation.stdin)
      if (request === null) throw new RuntimeError('invalid_argument', '로컬 일감 요청 본문이 잘못됐습니다.')
      const store = open()
      const outcome = store.answer(request)
      return { outcome, prefixes: store.prefixes() }
    },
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
