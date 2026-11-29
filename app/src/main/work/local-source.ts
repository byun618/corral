// 로컬 작업 출처 (LIFE-859 ③⑤⑥) — 이 Mac 의 SQLite 저장소. 저장소는 **런타임 모듈**(`runtime/local-work/`)이 쥐고, 이 클라이언트는
// 연산을 런타임 명령 `work local` 로 넘기기만 한다(main 은 DB 를 열지 않는다 — 쓰는 쪽 하나).
//
// - 자격 없음(`credential: 'none'`) — 토큰·키체인 없이 연결한다. 기본 연결은 처음 한 번 만든다(`defaultConnection`).
// - 키 모양 = 지금 있는 로컬 스페이스 접두사의 합(r1 판정 A, `localKeyPattern`). 런타임이 답할 때마다 접두사를 같이 실어 보내고 이 출처가 캐시한다 —
//   캐시는 **로컬 연산 답이 올 때마다** 새로 하고, 아직 모르면(기동 직후) 키 모양을 물을 때 스페이스 목록을 한 번 읽어 채운다. 바뀌면 듣는 쪽(WorkService)이 설정을 다시 알린다.
//   모르는 동안·스페이스 0 이면 null — 로컬은 어떤 브랜치·키에도 붙지 않는다(추측하지 않음).
// - 런타임 호출은 지연 getter — WorkService 가 런타임보다 먼저 만들어진다(`main/index.ts`, `StartService` 와 같은 꼴). 아직 없으면 연결 없음으로 답한다.

import { LOCAL_CAPABILITIES, LOCAL_SOURCE_ID, LOCAL_WORK_COMMAND, localKeyPattern } from '../../shared/local-work.js'
import { isRecord } from '../../shared/json.js'
import type { WorkCall, WorkCapabilities, WorkSourceDescriptor } from '../../shared/work.js'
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

/** 접두사 캐시 — 출처(레지스트리 항목) 하나에 하나. 연결이 다시 만들어져도 같은 캐시를 쓴다. */
class PrefixCache {
  private prefixes: string[] | null = null
  private refreshing = false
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

  /** 아직 모르면 한 번 읽는다(겹치지 않게). 실패하면 다음 물음에 다시. */
  warm(run: (call: WorkCall) => Promise<unknown>): void {
    if (this.prefixes !== null || this.refreshing) return
    this.refreshing = true
    void run({ op: 'listSpaces' }).finally(() => { this.refreshing = false })
  }
}

export function localSourceEntry({ invoke }: { invoke: () => LocalInvoke | null }): WorkSourceEntry {
  const cache = new PrefixCache()
  const warmer = new LocalSource({ invoke, cache })
  return {
    descriptor: LOCAL_DESCRIPTOR,
    create: () => new LocalSource({ invoke, cache }),
    defaultConnection: true,
    keyPattern: () => {
      if (!cache.known() && invoke() !== null) cache.warm((call) => warmer.call(call))
      return cache.pattern()
    },
    watchKeyPattern: (listener) => cache.watch(listener),
  }
}

function readPrefixes(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((entry): entry is string => typeof entry === 'string') ? value : null
}

/** 런타임 답의 계약 모양 — 어긋나면 null(main 이 `invalid_response` 로). 연산 대조·쓰기 모양 검사는 WorkService 가 한다. */
function readOutcome(value: unknown): WorkOutcome | null {
  if (!isRecord(value) || typeof value.ok !== 'boolean') return null
  const shaped = value.ok ? isRecord(value.result) && typeof value.result.op === 'string' : isRecord(value.error) && typeof value.error.kind === 'string' && typeof value.error.message === 'string'
  return shaped && isOutcome(value) ? value : null
}

/** 런타임 로컬 모듈이 같은 프로세스에서 만든 값만 받는다 — 위의 칸 검사 뒤에 쓴다. */
function isOutcome(value: Record<string, unknown>): value is WorkOutcome {
  return 'result' in value || 'error' in value
}

export class LocalSource implements WorkSourceClient {
  private readonly invoke: () => LocalInvoke | null
  private readonly cache: PrefixCache
  private closed = false

  constructor({ invoke, cache }: { invoke: () => LocalInvoke | null; cache: PrefixCache }) {
    this.invoke = invoke
    this.cache = cache
  }

  capabilities(): WorkCapabilities {
    return LOCAL_CAPABILITIES
  }

  close(): void {
    this.closed = true
  }

  async call(call: WorkCall, meta?: WorkCallMeta): Promise<WorkOutcome> {
    if (this.closed) return { ok: false, error: workError({ kind: 'not_connected', message: '연결이 해제돼 요청을 보내지 않았습니다.' }) }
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
