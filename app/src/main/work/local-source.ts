// 로컬 작업 출처 (LIFE-859 ③⑤⑥) — 이 Mac 의 SQLite 저장소. 저장소는 **런타임 모듈**(`runtime/local-work/`)이 쥐고, 이 클라이언트는
// 연산을 런타임 명령 `work local` 로 넘기기만 한다(main 은 DB 를 열지 않는다 — 쓰는 쪽 하나).
//
// - 자격 없음(`credential: 'none'`) — 토큰·키체인 없이 연결한다. 기본 연결은 처음 한 번 만든다(`defaultConnection`).
// - 런타임 호출은 지연 getter — WorkService 가 런타임보다 먼저 만들어진다(`main/index.ts`, `StartService` 와 같은 꼴). 아직 없으면 연결 없음으로 답한다.

import { LOCAL_CAPABILITIES, LOCAL_KEY_PATTERN, LOCAL_SOURCE_ID, LOCAL_WORK_COMMAND } from '../../shared/local-work.js'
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
  keyPattern: LOCAL_KEY_PATTERN,
  queryPattern: null,
  credential: 'none',
}

const CALL_TIMEOUT_MS = 30_000

export function localSourceEntry({ invoke }: { invoke: () => LocalInvoke | null }): WorkSourceEntry {
  return { descriptor: LOCAL_DESCRIPTOR, create: () => new LocalSource({ invoke }), defaultConnection: true }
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
  private closed = false

  constructor({ invoke }: { invoke: () => LocalInvoke | null }) {
    this.invoke = invoke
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
    return readOutcome(response.result) ?? { ok: false, error: workError({ kind: 'invalid_response', message: '로컬 저장소의 답 모양이 계약과 다릅니다.' }) }
  }
}
