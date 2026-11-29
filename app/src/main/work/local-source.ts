// 로컬 작업 출처 (LIFE-859 ③⑤⑥) — 이 Mac 의 SQLite 저장소. 저장소는 **런타임 모듈**(`runtime/local-work/`)이 쥐고, 이 클라이언트는
// 연산을 런타임 명령 `work local` 로 넘기기만 한다(main 은 DB 를 열지 않는다 — 쓰는 쪽 하나).
//
// - 자격 없음(`credential: 'none'`) — 토큰·키체인 없이 연결한다. 기본 연결은 처음 한 번 만든다(`defaultConnection`).
// - 키 모양 = 지금 있는 로컬 스페이스 접두사의 합(r1 판정 A, `localKeyPattern`). 런타임이 답할 때마다 접두사를 같이 실어 보내고 이 출처가 캐시한다 —
//   캐시는 **로컬 연산 답이 올 때마다** 새로 하고, 아직 모르면(기동 직후) 키 모양을 물을 때 스페이스 목록을 한 번 읽어 채운다(데우기). 바뀌면 듣는 쪽(WorkService)이
//   설정과 트리(자동 연결)를 다시 낸다(r2 판정 P). 모르는 동안·스페이스 0 이면 null — 로컬은 어떤 브랜치·키에도 붙지 않는다(추측하지 않음).
//   데우기는 로컬 연결이 있을 때만(r2 V — 지운 연결이면 DB 를 열지 않는다). 데우기가 값을 못 얻으면(저장소를 못 엶) 다음 로컬 연산 또는
//   `WARM_RETRY_MS` 가 지날 때까지 다시 데우지 않는다(r2 U · r3 AD — 저장소가 회복돼도 로컬 연산이 없으면 자동 연결이 null 로 남지 않게).
// - 런타임 호출은 지연 getter — WorkService 가 런타임보다 먼저 만들어진다(`main/index.ts`, `StartService` 와 같은 꼴). 아직 없으면 연결 없음으로 답한다.

import { LOCAL_CAPABILITIES, LOCAL_SOURCE_ID, LOCAL_WORK_COMMAND, localKeyPattern } from '../../shared/local-work.js'
import { isRecord } from '../../shared/json.js'
import type { WorkCall, WorkCapabilities, WorkError, WorkErrorKind, WorkItem, WorkResult, WorkSourceDescriptor } from '../../shared/work.js'
import type { Invocation, RpcResponse } from '../../runtime/contracts.js'
import { workError } from './errors.js'
import type { WorkCallMeta, WorkOutcome, WorkSourceClient, WorkSourceEntry } from './source.js'

export type LocalInvoke = (invocation: Invocation, timeoutMs?: number) => Promise<RpcResponse>

export const LOCAL_DESCRIPTOR: WorkSourceDescriptor = {
  id: LOCAL_SOURCE_ID,
  name: '로컬',
  mono: 'L',
  addLabel: '+ 로컬',
  formTitle: '로컬 연결',
  accountFields: [],
  tokenLabel: '토큰',
  tokenHint: null,
  tokenPrefix: null,
  keyPattern: null,
  queryPattern: null,
  credential: 'none',
}

const CALL_TIMEOUT_MS = 30_000
/** 실패한 데우기를 다시 하는 간격 — 트리·설정 읽기는 몇 초마다라 이보다 잦으면 실패한 저장소를 계속 두드린다(r3 AD). */
export const WARM_RETRY_MS = 60_000

/** 접두사 캐시 — 출처(레지스트리 항목) 하나에 하나. 연결이 다시 만들어져도 같은 캐시를 쓴다. */
class PrefixCache {
  private prefixes: string[] | null = null
  private refreshing = false
  /** 데우기가 값을 못 얻은 시각 — 다음 로컬 연산(`rearm`) 또는 `WARM_RETRY_MS` 뒤까지 다시 데우지 않는다. */
  private failedAt: number | null = null
  private readonly now: () => number

  constructor({ now }: { now: () => number }) {
    this.now = now
  }
  private readonly listeners: (() => void)[] = []

  pattern(): string | null {
    return this.prefixes === null ? null : localKeyPattern(this.prefixes)
  }

  known(): boolean {
    return this.prefixes !== null
  }

  update(prefixes: string[]): void {
    const before = this.pattern()
    this.prefixes = [...prefixes]
    if (this.pattern() !== before) for (const listener of this.listeners) listener()
  }

  watch(listener: () => void): void {
    this.listeners.push(listener)
  }

  /** 사용자 쪽 로컬 연산이 나갈 때 — 실패한 데우기를 다시 허용한다. */
  rearm(): void {
    this.failedAt = null
  }

  /** 아직 모르면 한 번 읽는다(겹치지 않게). 값을 못 얻으면 `rearm` 까지 멈춘다. */
  warm(run: (call: WorkCall) => Promise<unknown>): void {
    if (this.prefixes !== null || this.refreshing) return
    if (this.failedAt !== null && this.now() - this.failedAt < WARM_RETRY_MS) return
    this.refreshing = true
    void run({ op: 'listSpaces' }).finally(() => {
      this.refreshing = false
      this.failedAt = this.prefixes === null ? this.now() : null
    })
  }
}

export function localSourceEntry({ invoke, now = Date.now }: { invoke: () => LocalInvoke | null; now?: () => number }): WorkSourceEntry {
  const cache = new PrefixCache({ now })
  const warmer = new LocalSource({ invoke, cache, rearms: false })
  return {
    descriptor: LOCAL_DESCRIPTOR,
    create: () => new LocalSource({ invoke, cache, rearms: true }),
    defaultConnection: true,
    keyPattern: ({ warm }) => {
      if (warm && !cache.known() && invoke() !== null) cache.warm((call) => warmer.call(call))
      return cache.pattern()
    },
    watchKeyPattern: (listener) => cache.watch(listener),
  }
}

function readPrefixes(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((entry): entry is string => typeof entry === 'string') ? value : null
}

const RESULT_OPS: readonly string[] = ['listSpaces', 'listStatuses', 'listItems', 'getItem', 'findByKey', 'listTransitions', 'changeStatus', 'setPlacement', 'setParent', 'reorder', 'updateItem', 'createItem', 'listChildren', 'getCreateMeta', 'listHistory', 'searchItems', 'addRelation', 'removeRelation', 'listComments', 'addComment', 'saveWorkLink', 'removeWorkLink'] satisfies readonly WorkResult['op'][]
const ERROR_KINDS: readonly WorkErrorKind[] = ['auth', 'forbidden', 'network', 'keychain', 'conflict', 'invalid_response', 'rejected', 'unsupported', 'invalid_request', 'not_connected', 'local_write']

/**
 * 런타임 답의 계약 모양 — 어긋나면 null(main 이 `invalid_response` 로). 연산 대조·쓰기 모양 검사는 WorkService 가 한다.
 * 오류 갈래는 칸을 옮겨 새로 만든다(분류는 목록에서 골라 — 단언 없음).
 * 결과와 충돌의 지금 값(`conflict.current`)은 **신뢰 경계**다(r3 AH): 생산자는 같은 앱의 런타임 로컬 모듈(`runtime/local-work/store.ts` 가 같은 형으로 만든다)이고,
 * 여기서는 결과 `op` 가 계약 목록에 있는지·일감의 id/key 가 글인지까지만 보고 좁힌다 — 22 연산·일감의 깊은 모양 검사기를 따로 두지 않는다
 * (WorkService 가 op 대조·단건 모양을 다시 본다).
 */
function readOutcome(value: unknown): WorkOutcome | null {
  if (!isRecord(value) || typeof value.ok !== 'boolean') return null
  if (value.ok) return isRecord(value.result) && isLocalResult(value.result) ? { ok: true, result: value.result } : null
  const error = isRecord(value.error) ? value.error : null
  const kind = ERROR_KINDS.find((entry) => entry === error?.kind)
  if (error === null || kind === undefined || typeof error.message !== 'string') return null
  const conflict = isRecord(error.conflict) && isRecord(error.conflict.current) && isLocalItem(error.conflict.current)
    ? { current: error.conflict.current, by: typeof error.conflict.by === 'string' ? error.conflict.by : null }
    : null
  const base: WorkError = { kind, message: error.message, status: typeof error.status === 'number' ? error.status : null }
  const read: WorkError = conflict === null ? base : { ...base, conflict }
  return { ok: false, error: error.maybeApplied === true ? { ...read, maybeApplied: true } : read }
}

/** 신뢰 경계 — 위 주석. `op` 가 계약 목록에 있는 레코드만. */
function isLocalResult(value: Record<string, unknown>): value is WorkResult {
  return typeof value.op === 'string' && RESULT_OPS.includes(value.op)
}

/** 신뢰 경계 — 위 주석. id·key 가 글인 레코드만. */
function isLocalItem(value: Record<string, unknown>): value is WorkItem {
  return typeof value.id === 'string' && typeof value.key === 'string'
}

export class LocalSource implements WorkSourceClient {
  private readonly invoke: () => LocalInvoke | null
  private readonly cache: PrefixCache
  /** 연결 클라이언트면 true — 연산마다 실패한 데우기를 다시 허용한다. 데우기 전용 클라이언트는 false. */
  private readonly rearms: boolean
  private closed = false

  constructor({ invoke, cache, rearms }: { invoke: () => LocalInvoke | null; cache: PrefixCache; rearms: boolean }) {
    this.invoke = invoke
    this.cache = cache
    this.rearms = rearms
  }

  capabilities(): WorkCapabilities {
    return LOCAL_CAPABILITIES
  }

  close(): void {
    this.closed = true
  }

  async call(call: WorkCall, meta?: WorkCallMeta): Promise<WorkOutcome> {
    if (this.closed) return { ok: false, error: workError({ kind: 'not_connected', message: '연결이 해제돼 요청을 보내지 않았습니다.' }) }
    if (this.rearms) this.cache.rearm()
    const run = this.invoke()
    if (run === null) return { ok: false, error: workError({ kind: 'not_connected', message: '로컬 저장소가 아직 준비되지 않았습니다 — 잠시 뒤 다시 시도하세요.' }) }
    let response: RpcResponse
    try {
      response = await run({ command: LOCAL_WORK_COMMAND, flags: {}, args: [], cwd: process.cwd(), stdin: JSON.stringify({ call, writeId: meta?.writeId ?? null }) }, CALL_TIMEOUT_MS)
    } catch (error) {
      return { ok: false, error: workError({ kind: 'local_write', message: `로컬 저장소에 닿지 못했습니다 (${error instanceof Error ? error.name : '알 수 없는 오류'}).` }) }
    }
    if (!response.ok) return { ok: false, error: workError({ kind: 'local_write', message: `로컬 저장소가 요청을 처리하지 못했습니다 (${response.error?.code ?? 'unknown'}): ${(response.error?.message ?? '').slice(0, 200)}` }) }
    const reply = isRecord(response.result) ? response.result : {}
    const prefixes = readPrefixes(reply.prefixes)
    if (prefixes !== null) this.cache.update(prefixes)
    return readOutcome(reply.outcome) ?? { ok: false, error: workError({ kind: 'invalid_response', message: '로컬 저장소의 답 모양이 계약과 다릅니다.' }) }
  }
}
