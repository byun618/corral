// 작업 출처 레지스트리 + 연결 관리 (LIFE-600 킥오프 2·5·6·7) — IPC 가 부르는 main 쪽 한 곳.
//
// - 연결마다 출처 클라이언트 인스턴스 하나. **자격은 그 연결이 처음 쓰일 때 푼다**(연결 테스트·작업 요청) — 앱 기동은 금고를 건드리지 않는다.
//   풀 때는 연결 상태를 `testing` + `pending: keychain` 으로 먼저 밀어, 화면이 「macOS 가 허용을 물을 수 있다」 를 보이게 한다.
// - 연결 추가: 형식 검사(보내기 전 거절) → **연결 테스트 통과 뒤에만** 싸고(키체인) → 파일에 쓴다. 어느 단계든 실패면 저장 0.
// - 요청: 손검증(unknown → 계약) → 연결 확인 → **능력 문**(꺼진 능력은 출처에 닿기 전에 `unsupported` + 이유) → 출처 → 결과 연산 대조.
// - 오류 5종 중 인증·권한·네트워크·키체인은 연결 상태(pill)를 바꾼다. **인증 실패만 「토큰 다시 붙여넣기」** — 권한 부족·네트워크는 연결 유지.
// - 밖으로 나가는 모양(`WorkSettingsState`·`WorkResponse`)에 토큰은 없다. 끝 4자만.
// - **연결 단위 상태 모델**(R2-A·B·H · R3-A·B·C, notes §11 전이 표):
//   ① 세대(generation) — 자격 교체·해제 때만 오른다. 오르면 그 세대의 클라이언트를 닫는다. 닫힌 클라이언트는 새 전송을 하지 않는다
//      (여러 단계 연산의 다음 단계 포함). **이미 보낸 쓰기는 되돌리지 못한다.**
//   ② 클라이언트 획득은 세대마다 promise 하나(`acquire` — 풀기 + 만들기 + 설치). 동시 첫 요청이 그것을 나눠 쓴다 → 세대마다 클라이언트 하나.
//   ③ **진행 표시와 확정 상태를 나눈다** — 진행 표시(`progress`: 획득·누른 테스트·교체가 저마다 하나씩 넣고 끝나면 자기 것만 뺀다)가 하나라도
//      있으면 화면은 `testing`. 확정 상태(`settled`: unchecked·ok·auth·forbidden·offline·keychain)는 결과만 바꾼다. 실패는 자기 진행 표시만
//      거둔다 — 확정 상태를 되돌리거나 `checkedAt` 으로 추정하지 않는다.
//   ④ 요청 순번(ticket) — 결과가 확정 상태를 바꾸려면 같은 세대이고 순번 > `settledTicket`(확정 상태를 마지막으로 정한 순번).
//      auth 는 `settledTicket` 을 **그때까지 발급한 마지막 순번**으로 올린다 → auth 시점에 진행 중이던 모든 요청(마지막 순번 포함)은 auth 를 풀지 못한다.
//      auth 상태에서는 일반 요청을 보내지 않으므로, auth 를 푸는 것은 auth 이후에 시작한 「연결 테스트」 와 토큰 교체(새 세대)뿐이다.
//      **자격 무효(`rejected`)는 확정 상태와 다른 축**(R4-A) — auth 가 세우고, 소유한 **성공**(누른 테스트 성공)이나 새 세대(교체 성공)만 거둔다.
//      재시험이 network·5xx·forbidden·invalid_response 로 실패하면 화면은 그 장애를 보이지만 일반 요청 차단은 그대로다.
//      **데이터 순번은 상태 순번과 따로**(R4-C) — 스페이스 목록은 `spacesTicket` 보다 늦게 시작했고 마지막 auth(`authFloor`) 뒤에 시작한
//      목록 성공이면 받는다. 목록이 없는 후행 성공(예: listStatuses)이 먼저 시작한 목록 성공을 버리게 하지 않는다.
//   ⑤ 설정 저장은 저장 직전 최신 행을 읽어 자기 칸만 바꾼다 — 토큰 교체는 자격 칸만, 숨김·레포 기본은 그대로(R2-H).
// - 밖으로 나가는 오류 문구는 마지막 경계(이 파일의 IPC 응답·push)에서 금고가 아는 토큰을 한 번 더 지운다(R2-F).
// - **활동 기록(LIFE-602 D9)** — 쓰기 연산은 보낼 때마다 쓰기 id 를 새로 만들어 출처에 메타로 싣고(`WorkCallMeta`), **성공한 쓰기만**
//   그 id 로 활동 저장소에 남긴다. 상세·보드·백로그 어디서 바꿨든 이 한 곳을 지난다. 세대가 바뀌어 버린 결과는 남기지 않는다.
//   상태 라벨·뗀 연결의 상대는 이 서비스를 지난 응답(상태 목록·단건)에서 기억한 값으로 채운다 — 모르면 null(화면이 「다른 상태」 등으로).

import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { isRecord, safeParse } from '../../shared/json.js'
import {
  capabilitiesOf,
  connectionStatusOf,
  readCreateMeta,
  readWorkActivityQuery,
  readWorkRequest,
  type WorkActionResult,
  type WorkActivityChange,
  type WorkActivityResult,
  type WorkCall,
  type WorkItem,
  type WorkResult,
  type WorkCapabilities,
  type WorkConnectionAddResult,
  type WorkConnectionPending,
  type WorkConnectionStatus,
  type WorkConnectionSummary,
  type WorkError,
  type WorkResponse,
  type WorkSettingsState,
  type WorkSpace,
  type WorkLink,
} from '../../shared/work.js'
import type { LinkConnection } from '../../shared/work-link.js'
import type { StartSourceLink } from '../../shared/work-start.js'
import { log } from '../log.js'
import { fallbackMacName } from '../mobile/mac-name.js'
import { MachineUnsettledError, normalizeMachine } from './machine.js'

export { normalizeMachine }
import { redactSecret, workError } from './errors.js'
import type { ActivityPort } from './activity-store.js'
import type { WorkCredentials, WorkOutcome, WorkSourceClient, WorkSourceEntry, WorkSourceRegistry } from './source.js'
import type { StoredConnection, WorkStoreData, WorkStoreWrite } from './store.js'
import type { CredentialVault } from './vault.js'

/** `clean` — 마지막 읽기가 깨끗했나(LIFE-859 G). 없으면 깨끗한 것으로 본다(메모리 저장소). */
export type WorkStorePort = { get(): WorkStoreData; write(next: WorkStoreData): WorkStoreWrite; clean?(): boolean }
/** `name` = 레포 표시 이름(`RepoRecord.name`) — 출처 링크의 `repo` 칸(LIFE-635). 없으면 루트 폴더 이름. */
export type WorkRepoRef = { id: string; root: string; name?: string }

/**
 * 기존 로컬 링크 이관 한 건의 결과(LIFE-635 C4 · D4) — `later` = 그 연결의 능력을 아직 모름(클라이언트 전 — 금고·네트워크 0, 다음 관측에서).
 * `failed.retry` = 같은 자격으로 다시 보내도 되는 실패(네트워크·5xx·응답 깨짐)만 true — 인증·권한·거절은 false(RFC 9110 §15.5.4 · R1-K).
 * `generation` = 실패를 본 자격 세대 — 토큰을 바꾸면(새 세대) 멈춘 이관을 다시 시작한다.
 */
export type LinkMigrateOutcome =
  | { state: 'saved' | 'skipped' | 'later' }
  | { state: 'failed'; retry: boolean; message: string; generation: number }

export type WorkServiceDeps = {
  store: WorkStorePort
  vault: CredentialVault
  sources: WorkSourceRegistry
  /** 등록된 레포 — 기본 스페이스의 키(`RepoRecord.id`) ↔ 화면의 `root`. */
  repos: () => WorkRepoRef[]
  onChange: (state: WorkSettingsState) => void
  /** 출처 키 모양(로컬 접두사)이 요청 없이 바뀌었다 — 트리(자동 연결)를 다시 낸다(LIFE-859 r2 P). */
  onKeyPatterns?: () => void
  /** 활동 저장소(LIFE-602) — 없으면 기록하지 않는다. */
  activity?: ActivityPort
  now?: () => number
  newId?: () => string
  /**
   * 이 Mac 의 이름(LIFE-635 — 출처 링크의 `machine`). 한 번만 읽어 프로세스 동안 같은 값을 쓴다 — 저장·지우기가 같은 값이어야 지우기가 그 행을 찾는다.
   * 앱은 `readMacName`(컴퓨터 이름 → hostname). 기본 = hostname 에서 `.local` 을 뗀 값(시험이 scutil 을 부르지 않게).
   */
  machine?: () => Promise<string>
}

type SettledStatus = Exclude<WorkConnectionStatus, 'testing'>
/** 마지막 확정 상태 — 결과만 바꾼다. */
type Settled = { status: SettledStatus; error: WorkError | null; checkedAt: number | null }

type Runtime = {
  settled: Settled
  /** 진행 표시 — id → 기다리는 것. 비어 있지 않으면 화면은 testing, pending 은 마지막에 넣은 것. */
  progress: Map<number, WorkConnectionPending>
  spaces: WorkSpace[] | null
  capabilities: WorkCapabilities | null
  client: WorkSourceClient | null
  /** 이 세대의 클라이언트 획득(풀기 + 만들기 + 설치) — 진행 중이면 동시 요청이 나눠 쓴다. */
  acquiring: Promise<Acquired> | null
  /** 확정 상태를 마지막으로 정한 순번(auth 면 그때 발급한 마지막 순번) — 이 순번 이하로 시작한 요청의 결과는 확정 상태를 바꾸지 못한다. */
  settledTicket: number
  /** 자격 무효 — 서버가 이 자격을 거부했다(auth). 소유한 성공 또는 새 세대만 거둔다. 있으면 일반 요청을 보내지 않는다(R4-A). */
  rejected: WorkError | null
  /** 마지막 auth 때 발급돼 있던 마지막 순번 — 이 순번 이하로 시작한 요청의 데이터(스페이스 목록)는 받지 않는다. */
  authFloor: number
  /** 스페이스 목록을 마지막으로 정한 순번(R4-C). */
  spacesTicket: number
}

type Acquired = { ok: true; client: WorkSourceClient; fresh: boolean } | { ok: false; stale: true } | { ok: false; stale: false; error: WorkError }
type Claim = { connectionId: string; generation: number; ticket: number }

const MAX_TOKEN_LENGTH = 512
const MAX_ACCOUNT_LENGTH = 256
const LAST_SPACE_REASON = '마지막 스페이스는 끌 수 없습니다 — 연결을 해제하세요'

function freshRuntime(): Runtime {
  return { settled: { status: 'unchecked', error: null, checkedAt: null }, progress: new Map(), spaces: null, capabilities: null, client: null, acquiring: null, settledTicket: 0, rejected: null, authFloor: 0, spacesTicket: 0 }
}

function invalid(message: string): WorkError {
  return workError({ kind: 'invalid_request', message })
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 512
}

export class WorkService {
  private readonly deps: WorkServiceDeps
  private readonly runtime = new Map<string, Runtime>()
  private readonly generations = new Map<string, number>()
  private generationSeq = 0
  private ticketSeq = 0
  private progressSeq = 0
  private readonly now: () => number
  private readonly newId: () => string
  /** 연결 → 상태 키 → 라벨 (상태 목록 응답에서) — 활동 기록의 상태 라벨. */
  private readonly statusLabels = new Map<string, Map<string, string>>()
  /** 연결 → 작업 id → 마지막으로 본 단건(연결 포함) — 뗀 연결의 상대를 활동에 적는 데. */
  private readonly seenItems = new Map<string, Map<string, WorkItem>>()
  /**
   * 이 Mac 의 이름 — 첫 요청 때 한 번 읽는다(LIFE-635). 읽은 뒤 `machineName` 에 두고 설정 상태로 알린다.
   * `settled` false = 영속하지 못한 이름(X3-3) — 표시만 하고 출처 쓰기에 쓰지 않는다. 그때는 캐시하지 않아 다음 호출이 다시 확정을 시도한다.
   */
  private machinePending: Promise<{ name: string; settled: boolean }> | null = null
  private machineName: string | null = null

  constructor(deps: WorkServiceDeps) {
    this.deps = deps
    this.now = deps.now ?? Date.now
    this.newId = deps.newId ?? randomUUID
    this.seedDefaults()
    // 로컬 키 모양(스페이스 접두사)이 바뀌면 설정과 트리(자동 연결)를 다시 낸다(r1 판정 A · r2 P).
    this.deps.sources.watchKeyPatterns(() => {
      this.emit()
      this.deps.onKeyPatterns?.()
    })
  }

  /**
   * 기본 연결(LIFE-859 ⑥ · I2) — 자격 없는 출처 중 기본 연결을 두는 출처(로컬)는 처음 한 번 사용자 손 없이 연결을 만든다.
   * 만든 출처는 `seededSources` 에 남겨, 사용자가 그 연결을 지운 뒤에는 다시 만들지 않는다. 기존 행은 건드리지 않는다(자기 행만 더한다).
   */
  private seedDefaults(): void {
    const data = this.deps.store.get()
    const seeded = data.seededSources ?? []
    const pending = this.deps.sources.defaultSources().filter((descriptor) => !seeded.includes(descriptor.id))
    if (pending.length === 0) return
    // 연결 파일을 깨끗하게 읽지 못했으면 심지 않는다 — 사용자 조작 없이 그 파일을 다시 쓰지 않는다(r1 판정 G). 다음 깨끗한 기동에서 심는다.
    if (this.deps.store.clean?.() === false) {
      log('work.default_connection', { sources: pending.map((descriptor) => descriptor.id), ok: false, skipped: 'store_not_clean' })
      return
    }
    const connections = [...data.connections]
    for (const descriptor of pending) {
      if (!connections.some((row) => row.sourceId === descriptor.id)) connections.push(credentialFreeRow({ id: this.newId(), sourceId: descriptor.id, addedAt: this.now() }))
    }
    const written = this.deps.store.write({ ...data, connections, seededSources: [...seeded, ...pending.map((descriptor) => descriptor.id)] })
    log('work.default_connection', { sources: pending.map((descriptor) => descriptor.id), ok: written.ok, error: written.ok ? null : written.error.slice(0, 120) })
  }

  /** 이 Mac 의 이름(출처 링크의 `machine`) — 프로세스 동안 같은 값. 못 읽으면 hostname 대체값. */
  async machine(): Promise<string> {
    return (await this.machineState()).name
  }

  private machineState(): Promise<{ name: string; settled: boolean }> {
    if (this.machinePending !== null) return this.machinePending
    const read = this.deps.machine ?? (async () => fallbackMacName())
    // LA 는 machine 을 trim 해 저장한다(LIFE-635 X1-5) — 보내는 값·화면이 견주는 값도 같은 꼴로. 비면 대체값.
    const pending = read().then(
      (raw) => ({ raw, settled: true }),
      (error: unknown) => (error instanceof MachineUnsettledError ? { raw: error.machine, settled: false } : { raw: fallbackMacName(), settled: true }),
    ).then(({ raw, settled }) => {
      const name = normalizeMachine(raw) ?? normalizeMachine(fallbackMacName()) ?? 'Mac'
      this.machineName = name
      this.emit()
      if (!settled && this.machinePending === pending) this.machinePending = null
      return { name, settled }
    })
    this.machinePending = pending
    return pending
  }

  settings(): WorkSettingsState {
    const data = this.deps.store.get()
    const repos = this.deps.repos()
    const connections = data.connections.flatMap((stored) => {
      const summary = this.summaryOf(stored)
      return summary === null ? [] : [summary]
    })
    const repoDefaults = Object.entries(data.repoDefaults).flatMap(([repoId, entry]) => {
      const repo = repos.find((row) => row.id === repoId)
      return repo === undefined ? [] : [{ repoRoot: repo.root, connectionId: entry.connectionId, spaceKey: entry.spaceKey }]
    })
    return { sources: this.deps.sources.descriptors({ connected: this.connectedSources() }), connections, repoDefaults, machine: this.machineName }
  }

  async addConnection(input: unknown): Promise<WorkConnectionAddResult> {
    if (!isRecord(input) || !nonEmpty(input.sourceId)) return { ok: false, error: invalid('연결 입력이 잘못됐습니다.') }
    // 자격 없는 출처(LIFE-859 ⑤ — 로컬)는 토큰 검사·금고(키체인)를 거치지 않는다.
    const free = this.deps.sources.get(input.sourceId)
    if (free !== null && free.descriptor.credential === 'none') return this.addCredentialFree({ entry: free, replaceId: input.replaceId ?? null })
    if (typeof input.token !== 'string') return { ok: false, error: invalid('연결 입력이 잘못됐습니다.') }
    const replaceId = input.replaceId ?? null
    if (replaceId !== null && !nonEmpty(replaceId)) return { ok: false, error: invalid('바꿀 연결 id 가 잘못됐습니다.') }
    const entry = this.deps.sources.get(input.sourceId)
    if (entry === null) return { ok: false, error: invalid('모르는 작업 출처입니다.') }
    const existing = replaceId === null ? null : this.deps.store.get().connections.find((row) => row.id === replaceId) ?? null
    if (replaceId !== null && (existing === null || existing.sourceId !== entry.descriptor.id)) return { ok: false, error: invalid('바꿀 연결이 없습니다.') }
    // 보내기 전에 거절한다 — 형식 다른 토큰은 보내 봐야 LA 가 401(`invalid_token`)로 거부한다(LIFE-635 실측 c10) — 그 요청을 아예 내지 않는다(C5).
    const token = input.token.trim()
    if (token.length === 0) return { ok: false, error: invalid('토큰을 붙여넣으세요.') }
    if (token.length > MAX_TOKEN_LENGTH || /\s/.test(token)) return { ok: false, error: invalid('토큰 모양이 아닙니다 — 공백 없이 한 줄이어야 합니다.') }
    const prefix = entry.descriptor.tokenPrefix
    if (prefix !== null && !token.startsWith(prefix)) return { ok: false, error: invalid(`${entry.descriptor.tokenLabel}은 ${prefix} 로 시작합니다. 보내지 않았습니다.`) }
    // 비밀 아닌 칸(LIFE-605 C1) — descriptor 칸만, 출처가 네트워크 전에 정규화·검증(Jira: 사이트 호스트 제한). 교체 때 고정 칸은 그대로여야 한다.
    const checkedAccount = readAccount({ entry, value: input.account })
    if (!checkedAccount.ok) return { ok: false, error: invalid(checkedAccount.message) }
    const account = checkedAccount.account
    if (existing !== null) {
      // 고정 칸이 행에서 떨어졌으면(이전 판 앱이 다시 쓴 파일) 봉인 안 칸과 대조한다(R1-P) — 빈 칸이라고 다른 사이트로 바꾸게 두지 않는다.
      let fixed: Record<string, string> = existing.account
      if (entry.descriptor.accountFields.some((field) => field.fixedOnReplace && existing.account[field.key] === undefined)) {
        const opened = await this.deps.vault.unseal({ connectionId: existing.id, sealed: existing.sealed })
        if (!opened.ok) return { ok: false, error: this.scrub({ error: opened.error, secrets: [token] }) }
        fixed = { ...openCredentials(opened.token).account, ...existing.account }
      }
      for (const field of entry.descriptor.accountFields) {
        if (field.fixedOnReplace && fixed[field.key] !== undefined && fixed[field.key] !== account[field.key]) {
          return { ok: false, error: invalid(`토큰을 바꿀 때 ${field.label}은(는) 바꿀 수 없습니다 — 다른 ${field.label}은(는) 새 연결로 추가하세요.`) }
        }
      }
    }
    const credentials: WorkCredentials = { token, account }
    const secrets = [token, ...(entry.secretsOf?.(credentials) ?? [])]

    // 교체가 실패하면 자기 진행 표시만 거둔다(R1-D·R3-B) — 확정 상태는 건드리지 않으므로, 그사이 다른 요청이 정한 더 새 상태를 되돌리지 않는다.
    const generation = existing === null ? null : this.generation(existing.id)
    const progress = existing === null ? null : this.beginProgress({ connectionId: existing.id, pending: 'network' })
    const fail = ({ error, client }: { error: WorkError; client: WorkSourceClient | null }): WorkConnectionAddResult => {
      client?.close()
      if (existing !== null && progress !== null) this.endProgress({ connectionId: existing.id, progress })
      log('work.connection_add', { source: entry.descriptor.id, replace: existing !== null, ok: false, errorKind: error.kind, status: error.status })
      // 붙여넣은 토큰(과 거기서 나온 비밀 글)은 아직 금고에 없다 — 그것까지 지운다.
      return { ok: false, error: this.scrub({ error, secrets }) }
    }
    // 교체하는 동안 그 연결이 해제·다시 교체됐으면 이 교체는 버린다.
    const superseded = (): boolean => existing !== null && generation !== this.generation(existing.id)
    const supersededError = workError({ kind: 'not_connected', message: '토큰을 바꾸는 동안 연결이 해제됐거나 다시 바뀌었습니다. 저장하지 않았습니다.' })

    const client = entry.create(credentials)
    const tested = await client.call({ op: 'listSpaces' })
    if (superseded()) return fail({ error: supersededError, client })
    if (!tested.ok || tested.result.op !== 'listSpaces') {
      const error = tested.ok ? workError({ kind: 'invalid_response', message: '연결 테스트 응답이 스페이스 목록이 아닙니다.' }) : tested.error
      return fail({ error, client })
    }
    const sealed = await this.deps.vault.seal(sealedText(credentials))
    if (superseded()) return fail({ error: supersededError, client })
    if (!sealed.ok) return fail({ error: sealed.error, client })
    // 저장 직전 최신 행 — 교체를 기다리는 동안 바뀐 비자격 설정(숨김 스페이스)을 보존하고 자격 칸만 바꾼다(R2-H).
    const data = this.deps.store.get()
    const id = existing?.id ?? this.newId()
    const latest = existing === null ? null : data.connections.find((row) => row.id === id) ?? null
    if (existing !== null && latest === null) return fail({ error: supersededError, client })
    const stored: StoredConnection = {
      id,
      sourceId: entry.descriptor.id,
      addedAt: latest?.addedAt ?? this.now(),
      tokenTail: token.slice(-4),
      sealed: sealed.sealed,
      hiddenSpaceKeys: latest === null ? [] : [...latest.hiddenSpaceKeys],
      account: { ...account },
    }
    const next: WorkStoreData = { ...data, connections: existing === null ? [...data.connections, stored] : data.connections.map((row) => (row.id === id ? stored : row)) }
    const written = this.deps.store.write(next)
    if (!written.ok) return fail({ error: workError({ kind: 'local_write', message: `연결을 저장하지 못했습니다 (${written.error.slice(0, 120)}).` }), client })
    // 옛 토큰으로 진행 중인 요청은 세대가 바뀌어 결과를 버리고, 옛 클라이언트는 더 보내지 않는다.
    this.bump(id)
    this.runtime.get(id)?.client?.close()
    this.deps.vault.forget(id)
    this.deps.vault.remember({ connectionId: id, token: sealedText(credentials), secrets })
    // 새 세대 — 확정 상태는 ok 하나로 시작한다(옛 세대의 진행 표시·오류는 함께 버린다).
    this.runtime.set(id, { ...freshRuntime(), settled: { status: 'ok', error: null, checkedAt: this.now() }, settledTicket: this.ticketSeq, authFloor: this.ticketSeq, spacesTicket: this.ticketSeq, spaces: tested.result.spaces, capabilities: tested.result.capabilities, client })
    log('work.connection_add', { source: entry.descriptor.id, replace: existing !== null, ok: true, spaces: tested.result.spaces.length })
    this.emit()
    const summary = this.summaryOf(stored)
    return summary === null ? { ok: false, error: invalid('연결 출처가 사라졌습니다.') } : { ok: true, connection: summary }
  }

  /** 자격 없는 연결 추가 — 출처 하나에 연결 하나. 연결 테스트(스페이스 목록)를 지난 뒤에만 쓴다. 금고를 부르지 않는다. */
  private async addCredentialFree({ entry, replaceId }: { entry: WorkSourceEntry; replaceId: unknown }): Promise<WorkConnectionAddResult> {
    const sourceId = entry.descriptor.id
    if (replaceId !== null) return { ok: false, error: invalid('자격이 없는 출처라 바꿀 토큰이 없습니다.') }
    const already = workError({ kind: 'invalid_request', message: `${entry.descriptor.name} 연결은 이미 있습니다.` })
    if (this.deps.store.get().connections.some((row) => row.sourceId === sourceId)) return { ok: false, error: already }
    const client = entry.create({ token: '', account: {} })
    const tested = await client.call({ op: 'listSpaces' })
    const fail = (error: WorkError): WorkConnectionAddResult => {
      client.close()
      log('work.connection_add', { source: sourceId, replace: false, ok: false, errorKind: error.kind, status: error.status })
      return { ok: false, error }
    }
    if (!tested.ok) return fail(tested.error)
    if (tested.result.op !== 'listSpaces') return fail(workError({ kind: 'invalid_response', message: '연결 테스트 응답이 스페이스 목록이 아닙니다.' }))
    const data = this.deps.store.get()
    if (data.connections.some((row) => row.sourceId === sourceId)) return fail(already)
    const stored = credentialFreeRow({ id: this.newId(), sourceId, addedAt: this.now() })
    const written = this.deps.store.write({ ...data, connections: [...data.connections, stored] })
    if (!written.ok) return fail(workError({ kind: 'local_write', message: `연결을 저장하지 못했습니다 (${written.error.slice(0, 120)}).` }))
    this.bump(stored.id)
    this.runtime.set(stored.id, { ...freshRuntime(), settled: { status: 'ok', error: null, checkedAt: this.now() }, settledTicket: this.ticketSeq, authFloor: this.ticketSeq, spacesTicket: this.ticketSeq, spaces: tested.result.spaces, capabilities: tested.result.capabilities, client })
    log('work.connection_add', { source: sourceId, replace: false, ok: true, spaces: tested.result.spaces.length })
    this.emit()
    const summary = this.summaryOf(stored)
    return summary === null ? { ok: false, error: invalid('연결 출처가 사라졌습니다.') } : { ok: true, connection: summary }
  }

  async testConnection(input: unknown): Promise<WorkActionResult> {
    const id = isRecord(input) && nonEmpty(input.connectionId) ? input.connectionId : null
    if (id === null) return { ok: false, error: invalid('연결 id 가 잘못됐습니다.') }
    const outcome = await this.run({ connectionId: id, call: { op: 'listSpaces' }, announce: true })
    return outcome.ok ? { ok: true } : { ok: false, error: this.scrub({ error: outcome.error }) }
  }

  removeConnection(input: unknown): WorkActionResult {
    const id = isRecord(input) && nonEmpty(input.connectionId) ? input.connectionId : null
    if (id === null) return { ok: false, error: invalid('연결 id 가 잘못됐습니다.') }
    const data = this.deps.store.get()
    if (!data.connections.some((row) => row.id === id)) return { ok: false, error: workError({ kind: 'not_connected', message: '없는 연결입니다.' }) }
    const repoDefaults = Object.fromEntries(Object.entries(data.repoDefaults).filter(([, entry]) => entry.connectionId !== id))
    // 다른 칸(기본 연결 표지 등)은 그대로 — 지운 기본 연결이 다시 생기지 않게(LIFE-859 I2).
    const written = this.deps.store.write({ ...data, connections: data.connections.filter((row) => row.id !== id), repoDefaults })
    if (!written.ok) return { ok: false, error: workError({ kind: 'local_write', message: `연결을 해제하지 못했습니다 (${written.error.slice(0, 120)}).` }) }
    this.bump(id)
    this.runtime.get(id)?.client?.close()
    this.deps.vault.forget(id)
    this.runtime.delete(id)
    this.statusLabels.delete(id)
    this.seenItems.delete(id)
    this.deps.activity?.purgeConnection(id)
    log('work.connection_remove', { ok: true })
    this.emit()
    return { ok: true }
  }

  setSpaceHidden(input: unknown): WorkActionResult {
    if (!isRecord(input) || !nonEmpty(input.connectionId) || !nonEmpty(input.spaceKey) || typeof input.hidden !== 'boolean') return { ok: false, error: invalid('스페이스 입력이 잘못됐습니다.') }
    const { connectionId, spaceKey, hidden } = input
    const data = this.deps.store.get()
    const stored = data.connections.find((row) => row.id === connectionId)
    if (stored === undefined) return { ok: false, error: workError({ kind: 'not_connected', message: '없는 연결입니다.' }) }
    const spaces = this.runtime.get(connectionId)?.spaces ?? null
    if (hidden) {
      if (spaces === null) return { ok: false, error: invalid('스페이스 목록을 아직 받지 못했습니다 — 연결 테스트를 먼저 하세요.') }
      const visible = spaces.filter((space) => space.key !== spaceKey && !stored.hiddenSpaceKeys.includes(space.key))
      if (visible.length === 0) return { ok: false, error: invalid(LAST_SPACE_REASON) }
    }
    const hiddenSpaceKeys = hidden ? [...new Set([...stored.hiddenSpaceKeys, spaceKey])] : stored.hiddenSpaceKeys.filter((key) => key !== spaceKey)
    const written = this.deps.store.write({ ...data, connections: data.connections.map((row) => (row.id === connectionId ? { ...row, hiddenSpaceKeys } : row)) })
    if (!written.ok) return { ok: false, error: workError({ kind: 'local_write', message: `저장하지 못했습니다 (${written.error.slice(0, 120)}).` }) }
    this.emit()
    return { ok: true }
  }

  setRepoDefault(input: unknown): WorkActionResult {
    if (!isRecord(input) || typeof input.repoRoot !== 'string') return { ok: false, error: invalid('레포 입력이 잘못됐습니다.') }
    const raw = input.target ?? null
    const target = isRecord(raw) && nonEmpty(raw.connectionId) && nonEmpty(raw.spaceKey) ? { connectionId: raw.connectionId, spaceKey: raw.spaceKey } : null
    if (raw !== null && target === null) return { ok: false, error: invalid('스페이스 입력이 잘못됐습니다.') }
    const repos = this.deps.repos()
    const repo = repos.find((row) => row.root === input.repoRoot)
    if (repo === undefined) return { ok: false, error: invalid('등록된 레포가 아닙니다.') }
    const data = this.deps.store.get()
    if (target !== null && !data.connections.some((row) => row.id === target.connectionId)) return { ok: false, error: workError({ kind: 'not_connected', message: '없는 연결입니다.' }) }
    // 지워진 레포의 항목은 이 쓰기 때 떨어진다(store.ts 머리 주석).
    const known = new Set(repos.map((row) => row.id))
    const repoDefaults = Object.fromEntries(Object.entries(data.repoDefaults).filter(([repoId]) => known.has(repoId) && repoId !== repo.id))
    if (target !== null) repoDefaults[repo.id] = target
    const written = this.deps.store.write({ ...data, repoDefaults })
    if (!written.ok) return { ok: false, error: workError({ kind: 'local_write', message: `저장하지 못했습니다 (${written.error.slice(0, 120)}).` }) }
    this.emit()
    return { ok: true }
  }

  async request(input: unknown): Promise<WorkResponse> {
    const request = readWorkRequest(input)
    if (request === null) {
      const requestId = isRecord(input) && typeof input.requestId === 'string' ? input.requestId.slice(0, 128) : ''
      const connectionId = isRecord(input) && typeof input.connectionId === 'string' ? input.connectionId.slice(0, 128) : ''
      return { requestId, connectionId, ok: false, error: invalid('작업 요청 모양이 잘못됐습니다.') }
    }
    const { requestId, connectionId, call } = request
    const outcome = await this.run({ connectionId, call, announce: false })
    return outcome.ok ? { requestId, connectionId, ok: true, result: outcome.result } : { requestId, connectionId, ok: false, error: this.scrub({ error: outcome.error }) }
  }

  /**
   * LIFE-603 링크 해석 입력 — 연결마다 출처 · 키 모양(E3). 해석은 `shared/work-link.ts` 가 한다.
   */
  linkConnections(): LinkConnection[] {
    const descriptors = this.deps.sources.descriptors({ connected: this.connectedSources() })
    return this.deps.store.get().connections.map((row) => ({ id: row.id, sourceId: row.sourceId, keyPattern: descriptors.find((entry) => entry.id === row.sourceId)?.keyPattern ?? null }))
  }

  private connectedSources(): Set<string> {
    return new Set(this.deps.store.get().connections.map((row) => row.sourceId))
  }

  /** 레포 루트 → 그 레포 기본 스페이스의 연결 id(없으면 null). */
  repoDefaultConnection(repoRoot: string): string | null {
    const repo = this.deps.repos().find((row) => row.root === repoRoot)
    return repo === undefined ? null : (this.deps.store.get().repoDefaults[repo.id]?.connectionId ?? null)
  }

  /** 연결의 출처 표시 이름(첫 프롬프트 · 활동). */
  sourceNameOf(connectionId: string): string | null {
    const row = this.deps.store.get().connections.find((entry) => entry.id === connectionId)
    return row === undefined ? null : (this.deps.sources.get(row.sourceId)?.descriptor.name ?? null)
  }

  /**
   * LIFE-603 C14 — 작업 링크를 출처에도 남기거나 지운다. 능력이 꺼진 출처(Jira)는 능력 문에서 멈춰 **요청 0**, 결과 `skipped`.
   * 실패는 그대로 돌려준다 — 로컬 링크는 호출자가 이미 저장했고 지우지 않는다.
   * LIFE-635: 저장·지우기에 이 Mac 의 이름(`machine`)을, 저장에는 레포 표시 이름(`repo`)을 늘 싣는다(F7).
   */
  async storeLink({ connectionId, itemId, link, action }: { connectionId: string; itemId: string; link: WorkLink; action: 'save' | 'remove' }): Promise<StartSourceLink> {
    const sent = await this.sendLink({ connectionId, itemId, link, action, generation: this.generation(connectionId) })
    if (sent.state === 'unsettled') return action === 'save' ? MACHINE_UNSETTLED_SAVE : MACHINE_UNSETTLED_REMOVE
    return this.linkResult(sent.outcome)
  }

  /**
   * 자동 연결의 출처 저장(C14 · R1-I). 능력이 닫힌 출처(Jira)는 요청 0 으로 `skipped` — 키 찾기도 보내지 않는다.
   * 열린 출처는 키로 작업을 찾아(`findByKey`) 그 작업에 저장한다. 못 찾으면 `failed`. 능력을 아직 모르면 null(나중에 다시).
   */
  async storeAutoLink({ connectionId, key, link }: { connectionId: string; key: string; link: WorkLink }): Promise<StartSourceLink | null> {
    const generation = this.generation(connectionId)
    const found = await this.resolveLinkTarget({ connectionId, key, link, generation, acquire: false })
    if (found.state === 'later') return null
    if (found.state !== 'item') return { state: found.state, message: found.message }
    const sent = await this.sendLink({ connectionId, itemId: found.itemId, link, action: 'save', generation })
    // machine 미확정이면 능력 모름과 같이 null — 다음 관측에서 다시(X3-3).
    return sent.state === 'unsettled' ? null : this.linkResult(sent.outcome)
  }

  /**
   * 자동 연결 떼기의 출처 지우기(LIFE-635 X1-1) — 키로 작업을 찾아 같은 machine 으로 remove. 사용자가 누른 떼기라 이 실행에서 클라이언트를
   * 아직 안 만들었으면 만든다(능력을 알려고 — 네트워크 0). 능력 꺼짐 = 요청 0 · `skipped`. 키 찾기·지우기 실패 = `failed`.
   */
  async removeAutoLink({ connectionId, key, link }: { connectionId: string; key: string; link: WorkLink }): Promise<StartSourceLink> {
    const generation = this.generation(connectionId)
    const found = await this.resolveLinkTarget({ connectionId, key, link, generation, acquire: true })
    if (found.state === 'later') return { state: 'failed', message: this.scrub({ error: this.staleError(connectionId) }).message }
    if (found.state !== 'item') return { state: found.state, message: found.message }
    const sent = await this.sendLink({ connectionId, itemId: found.itemId, link, action: 'remove', generation })
    return sent.state === 'unsettled' ? MACHINE_UNSETTLED_REMOVE : this.linkResult(sent.outcome)
  }

  /**
   * 기존 로컬 링크 이관 한 건(LIFE-635 C4 · D4) — **덧붙이기만**(출처 저장은 멱등: 같은 링크 = 한 행). 로컬은 읽지도 쓰지도 않는다(부르는 쪽이 트리에서 읽었다).
   * 능력을 모르면(클라이언트 전) 요청 0 으로 `later` — 이관이 금고를 열거나 네트워크를 먼저 쓰지 않는다. 명시 링크는 작업 id 로, 자동 연결은 키로 찾아 저장.
   * **자격 세대는 시도 전체(machine 대기 · 키 찾기 · 전송)에 하나**(X1-4) — 그사이 토큰이 바뀌면 보내지 않고 `later`(새 세대로 다시). 실패의 세대 = 실제로 쓴 자격의 세대.
   */
  async migrateLink({ connectionId, itemId, key, link }: { connectionId: string; itemId: string | null; key: string; link: WorkLink }): Promise<LinkMigrateOutcome> {
    const generation = this.generation(connectionId)
    const failed = (error: WorkError): LinkMigrateOutcome => ({ state: 'failed', retry: retryableLinkError(error), message: this.scrub({ error }).message, generation })
    const settled = (outcome: LinkMigrateOutcome): LinkMigrateOutcome => (this.generation(connectionId) === generation ? outcome : { state: 'later' })
    let target = itemId
    if (target === null) {
      const found = await this.resolveLinkTarget({ connectionId, key, link, generation, acquire: false })
      if (found.state === 'later' || found.state === 'skipped') return settled({ state: found.state })
      if (found.state === 'failed') return settled(found.error === null ? { state: 'failed', retry: false, message: found.message, generation } : failed(found.error))
      target = found.itemId
    } else if (this.knownCapabilities(connectionId) === null) {
      return { state: 'later' }
    }
    const sent = await this.sendLink({ connectionId, itemId: target, link, action: 'save', generation })
    // machine 미확정 = 보내지 않았다 — 실패로 세지 않고 다음 관측에서 다시(X3-3).
    if (sent.state === 'unsettled') return { state: 'later' }
    const outcome = sent.outcome
    if (outcome.ok) return { state: 'saved' }
    return settled(outcome.error.kind === 'unsupported' ? { state: 'skipped' } : failed(outcome.error))
  }

  /** 자격 세대(LIFE-635) — 토큰 교체·해제 때만 오른다. 이관이 「같은 자격」 인지 가르는 데 쓴다. */
  credentialGeneration(connectionId: string): number {
    return this.generation(connectionId)
  }

  private linkResult(outcome: WorkOutcome): StartSourceLink {
    if (outcome.ok) return { state: 'saved', message: null }
    if (outcome.error.kind === 'unsupported') return { state: 'skipped', message: this.scrub({ error: outcome.error }).message }
    return { state: 'failed', message: this.scrub({ error: outcome.error }).message }
  }

  /**
   * 링크 쓰기 호출 — 이 Mac 의 이름·레포 표시 이름을 붙여 보낸다. `generation` 이 지금 세대와 다르면 보내지 않는다(X1-4).
   * 이름이 영속되지 않았으면(X3-3) **보내지 않고** `unsettled` — 그 이름으로 남긴 행은 다음 실행의 떼기가 못 찾는다.
   */
  private async sendLink({ connectionId, itemId, link, action, generation }: { connectionId: string; itemId: string; link: WorkLink; action: 'save' | 'remove'; generation: number }): Promise<{ state: 'unsettled' } | { state: 'sent'; outcome: WorkOutcome }> {
    const machine = await this.machineState()
    if (!machine.settled) return { state: 'unsettled' }
    const call: WorkCall = action === 'save' ? { op: 'saveWorkLink', itemId, link, machine: machine.name, repo: this.repoNameOf(link) } : { op: 'removeWorkLink', itemId, link, machine: machine.name }
    return { state: 'sent', outcome: await this.run({ connectionId, call, announce: false, generation }) }
  }

  /** 링크의 레포 표시 이름 — 등록된 레포의 이름, 모르면 루트 폴더 이름, 레포가 없는 링크는 null. */
  private repoNameOf(link: WorkLink): string | null {
    const root = link.kind === 'worktree' || link.kind === 'branch' ? link.repoRoot : null
    if (root === null) return null
    const name = this.deps.repos().find((repo) => repo.root === root)?.name ?? path.basename(root)
    return name.length > 0 ? name : null
  }

  private knownCapabilities(connectionId: string): WorkCapabilities | null {
    const known = this.runtime.get(connectionId)
    return known?.capabilities ?? known?.client?.capabilities() ?? null
  }

  /** 능력을 알려고 클라이언트를 만든다(사용자 동작만 — 금고 풀기 · 네트워크 0). 만들지 못하면 그 오류. */
  private async acquireCapabilities(connectionId: string): Promise<{ ok: true; capabilities: WorkCapabilities } | { ok: false; error: WorkError }> {
    const known = this.knownCapabilities(connectionId)
    if (known !== null) return { ok: true, capabilities: known }
    const stored = this.deps.store.get().connections.find((row) => row.id === connectionId)
    const entry = stored === undefined ? null : this.deps.sources.get(stored.sourceId)
    if (stored === undefined || entry === null) return { ok: false, error: workError({ kind: 'not_connected', message: '없는 연결입니다.' }) }
    this.ticketSeq += 1
    const acquired = await this.acquire({ claim: { connectionId, generation: this.generation(connectionId), ticket: this.ticketSeq }, sealed: stored.sealed, entry })
    if (acquired.ok) return { ok: true, capabilities: acquired.client.capabilities() }
    return { ok: false, error: acquired.stale ? this.staleError(connectionId) : acquired.error }
  }

  /** 자동 연결 링크를 남길·지울 작업 찾기 — 능력 모름 = later(요청 0, `acquire` 면 만든다) · 닫힘 = skipped(요청 0) · 키 찾기 실패·없음 = failed. */
  private async resolveLinkTarget({ connectionId, key, link, generation, acquire }: { connectionId: string; key: string; link: WorkLink; generation: number; acquire: boolean }): Promise<
    { state: 'later' } | { state: 'item'; itemId: string } | { state: 'skipped'; message: string } | { state: 'failed'; message: string; error: WorkError | null }
  > {
    // 능력을 아직 모르면(그 연결의 클라이언트를 아직 안 만듦) 보내지 않는다 — 다음 관측에서 다시(앱 기동이 금고를 건드리지 않는다).
    let capabilities = this.knownCapabilities(connectionId)
    if (capabilities === null && acquire) {
      const acquired = await this.acquireCapabilities(connectionId)
      if (!acquired.ok) return { state: 'failed', message: this.scrub({ error: acquired.error }).message, error: acquired.error }
      capabilities = acquired.capabilities
    }
    if (capabilities === null) return { state: 'later' }
    const gate = closedCapability({ capabilities, call: { op: 'saveWorkLink', itemId: '', link, machine: '', repo: null } })
    if (gate !== null) return { state: 'skipped', message: this.scrub({ error: gate }).message }
    const found = await this.run({ connectionId, call: { op: 'findByKey', key }, announce: false, generation })
    if (!found.ok) return found.error.kind === 'unsupported' ? { state: 'skipped', message: this.scrub({ error: found.error }).message } : { state: 'failed', message: this.scrub({ error: found.error }).message, error: found.error }
    if (found.result.op !== 'findByKey' || found.result.item === null) return { state: 'failed', message: `출처에서 ${key} 를 찾지 못했습니다.`, error: null }
    return { state: 'item', itemId: found.result.item.id }
  }

  /**
   * LIFE-603 — main 이 남기는 실행·에이전트 사건. `eventKey` 가 이미 있으면 남기지 않는다. 없는 연결이면 버린다.
   * `at` = 사건 자체의 시각(LIFE-624 — PR 의 열림·머지·닫힘 시각). 없으면 지금.
   */
  recordEvent({ connectionId, itemId, itemKey, eventKey, change, at }: { connectionId: string; itemId: string | null; itemKey: string; eventKey: string; change: WorkActivityChange; at?: number }): boolean {
    const activity = this.deps.activity
    if (activity === undefined || !this.deps.store.get().connections.some((row) => row.id === connectionId)) return false
    return activity.append({ id: this.newId(), connectionId, itemId: itemId ?? '', itemKey, at: at ?? this.now(), writeId: eventKey, eventKey, change })
  }

  /** LIFE-603 R1-M — 남긴 사건의 내용 고치기(턴 결과의 바뀐 파일 수). */
  refreshEvent({ eventKey, change }: { eventKey: string; change: WorkActivityChange }): boolean {
    return this.deps.activity?.refresh({ eventKey, change }) ?? false
  }

  /**
   * 그 출처 연결들의 스페이스 목록을 다시 받는다(CORR-32 r1 B — 바깥 CLI·MCP 가 로컬 스페이스를 만들거나 바꾸거나 보관·지웠을 때).
   * 받은 목록은 일반 요청과 같은 `settle` 로 들어가 설정 push 가 난다. 끝날 때까지 기다리는 약속을 준다(시험·호출자 순서용).
   */
  async refreshSpaces(sourceId: string): Promise<void> {
    const ids = this.deps.store.get().connections.filter((row) => row.sourceId === sourceId).map((row) => row.id)
    await Promise.all(ids.map((connectionId) => this.run({ connectionId, call: { op: 'listSpaces' }, announce: false })))
  }

  /** 작업 하나의 corral 활동 기록(LIFE-602) — 오래된 것부터. 없는 연결이면 not_connected. */
  activity(input: unknown): WorkActivityResult {
    const query = readWorkActivityQuery(input)
    if (query === null) return { ok: false, error: invalid('활동 요청 모양이 잘못됐습니다.') }
    if (!this.deps.store.get().connections.some((row) => row.id === query.connectionId)) return { ok: false, error: workError({ kind: 'not_connected', message: '없는 연결입니다.' }) }
    return { ok: true, records: this.deps.activity?.list(query) ?? [] }
  }

  /** `generation` — 부르는 쪽이 고정한 자격 세대(LIFE-635 X1-4). 지금 세대와 다르면 보내지 않는다(옛 시도가 새 자격으로 나가지 않게). */
  private async run({ connectionId, call, announce, generation }: { connectionId: string; call: Parameters<WorkSourceClient['call']>[0]; announce: boolean; generation?: number }): Promise<WorkOutcome> {
    if (generation !== undefined && generation !== this.generation(connectionId)) return { ok: false, error: this.staleError(connectionId) }
    const stored = this.deps.store.get().connections.find((row) => row.id === connectionId)
    if (stored === undefined) return { ok: false, error: workError({ kind: 'not_connected', message: '없는 연결입니다.' }) }
    const entry = this.deps.sources.get(stored.sourceId)
    if (entry === null) return { ok: false, error: workError({ kind: 'not_connected', message: '이 연결의 작업 출처를 이 판의 corral 이 모릅니다.' }) }
    // 능력 문 — 꺼진 능력은 출처에 닿지 않는다(이유를 그대로 돌려준다).
    const known = this.runtime.get(connectionId)
    const capabilities = known?.capabilities ?? known?.client?.capabilities() ?? null
    const gate = capabilities === null ? null : closedCapability({ capabilities, call })
    if (gate !== null) return { ok: false, error: gate }
    // 인증 실패(확정) — 일반 요청은 같은 자격을 다시 보내지 않는다. 사용자가 누른 연결 테스트(announce)만 다시 보낸다(R1-K).
    // 확정 상태가 아니라 자격 무효 축을 본다 — 재시험이 network 등으로 실패해 상태가 offline 이어도 차단은 그대로(R4-A).
    if (!announce && known?.rejected) return { ok: false, error: known.rejected }

    this.ticketSeq += 1
    const claim: Claim = { connectionId, generation: this.generation(connectionId), ticket: this.ticketSeq }
    const startedAt = this.now()
    // 누른 테스트는 시작부터 진행 표시. 일반 요청은 이 요청이 클라이언트를 처음 만든 경우에만(첫 사용).
    let progress = announce ? this.beginProgress({ connectionId, pending: 'network' }) : null
    try {
      const acquired = await this.acquire({ claim, sealed: stored.sealed, entry })
      if (!acquired.ok) {
        // 획득 중 해제·교체 — 옛 자격으로 클라이언트를 만들지 않았고, 상태도 건드리지 않는다(R1-C).
        if (acquired.stale) return { ok: false, error: this.staleError(connectionId) }
        this.settle({ claim, outcome: { ok: false, error: acquired.error } })
        return { ok: false, error: acquired.error }
      }
      const client = acquired.client
      const lateGate = closedCapability({ capabilities: client.capabilities(), call })
      if (lateGate !== null) return { ok: false, error: lateGate }
      if (progress === null && acquired.fresh) progress = this.beginProgress({ connectionId, pending: 'network' })
      const writeId = isWrite(call) ? this.newId() : null
      const outcome = await client.call(call, { writeId })
      if (claim.generation !== this.generation(connectionId)) {
        log('work.request', { op: call.op, ok: false, errorKind: 'not_connected', status: null, ms: this.now() - startedAt, discarded: true })
        return { ok: false, error: this.staleError(connectionId) }
      }
      const checked: WorkOutcome = outcome.ok && !resultMatches({ call: call.op, result: outcome.result.op })
        ? { ok: false, error: workError({ kind: 'invalid_response', message: `출처가 ${call.op} 에 ${outcome.result.op} 로 답했습니다.` }) }
        : checkWriteShape(checkCreateMeta({ call, outcome }))
      log('work.request', { op: call.op, ok: checked.ok, errorKind: checked.ok ? null : checked.error.kind, status: checked.ok ? null : checked.error.status, ms: this.now() - startedAt })
      if (checked.ok) {
        if (writeId !== null) this.record({ connectionId, call, result: checked.result, writeId })
        this.remember({ connectionId, result: checked.result })
        this.forget({ connectionId, result: checked.result })
      }
      this.settle({ claim, outcome: checked, call })
      // 만든 스페이스를 붙일 목록을 아직 모르면(받기 전) 목록을 받아 온다 — 연결 테스트를 누르지 않아도 새 스페이스가 보이게(LIFE-860 C5).
      if (checked.ok && checked.result.op === 'createSpace' && this.runtime.get(connectionId)?.spaces === null) void this.run({ connectionId, call: { op: 'listSpaces' }, announce: false })
      // 꺼낸 스페이스는 목록 자리(만든 순서)를 이 서비스가 모른다 — 끝에 붙여 두고 목록을 다시 받아 자리를 맞춘다(LIFE-862).
      if (checked.ok && checked.result.op === 'unarchiveSpace') void this.run({ connectionId, call: { op: 'listSpaces' }, announce: false })
      return checked
    } finally {
      if (progress !== null) this.endProgress({ connectionId, progress })
    }
  }

  /** 이 서비스를 지난 응답에서 상태 라벨·단건을 기억한다(활동 기록용). */
  private remember({ connectionId, result }: { connectionId: string; result: WorkResult }): void {
    if (result.op === 'listStatuses') {
      const labels = this.statusLabels.get(connectionId) ?? new Map<string, string>()
      for (const status of result.statuses) labels.set(status.key, status.label)
      this.statusLabels.set(connectionId, labels)
      return
    }
    const item = 'item' in result ? result.item : null
    if (item === null || item.relations === null) return
    const items = this.seenItems.get(connectionId) ?? new Map<string, WorkItem>()
    items.set(item.id, item)
    this.seenItems.set(connectionId, items)
  }

  /**
   * 지운 일감·스페이스의 흔적을 지운다(LIFE-862 C8) — 그 일감들의 활동 기록(작업 id·키로 남긴 줄)·기억한 단건, 스페이스면 설정의 그 스페이스 키
   * (`hiddenSpaceKeys`·레포 기본 스페이스). 같은 키·접두사로 다시 만든 것에 옛 흔적이 붙지 않게.
   */
  private forget({ connectionId, result }: { connectionId: string; result: WorkResult }): void {
    const removed = result.op === 'deleteItem' ? [{ id: result.itemId, key: result.key }] : result.op === 'deleteSpace' ? result.removedItems : null
    if (removed === null) return
    this.deps.activity?.purgeItems({ connectionId, itemIds: removed.map((item) => item.id), itemKeys: removed.map((item) => item.key) })
    const seen = this.seenItems.get(connectionId)
    for (const item of removed) seen?.delete(item.id)
    if (result.op !== 'deleteSpace') return
    const data = this.deps.store.get()
    const stored = data.connections.find((row) => row.id === connectionId)
    const repoDefaults = Object.fromEntries(Object.entries(data.repoDefaults).filter(([, entry]) => !(entry.connectionId === connectionId && entry.spaceKey === result.spaceKey)))
    const hiddenChanged = stored?.hiddenSpaceKeys.includes(result.spaceKey) ?? false
    if (!hiddenChanged && Object.keys(repoDefaults).length === Object.keys(data.repoDefaults).length) return
    const connections = data.connections.map((row) => (row.id === connectionId ? { ...row, hiddenSpaceKeys: row.hiddenSpaceKeys.filter((key) => key !== result.spaceKey) } : row))
    const written = this.deps.store.write({ ...data, connections, repoDefaults })
    log('work.space_delete_settings', { ok: written.ok, hidden: hiddenChanged, repoDefaults: Object.keys(data.repoDefaults).length - Object.keys(repoDefaults).length })
  }

  /** 성공한 쓰기 → 활동 기록(칸마다 한 줄, 같은 쓰기 id). 순서만 바꾼 것은 남기지 않는다. */
  private record({ connectionId, call, result, writeId }: { connectionId: string; call: WorkCall; result: WorkResult; writeId: string }): void {
    const activity = this.deps.activity
    if (activity === undefined) return
    const changes = changesOf({ call, result, statusLabel: (key) => this.statusLabels.get(connectionId)?.get(key) ?? null, seen: (itemId) => this.seenItems.get(connectionId)?.get(itemId) ?? null })
    const at = this.now()
    for (const { itemId, change } of changes) activity.append({ id: this.newId(), connectionId, itemId, at, writeId, change })
  }

  /**
   * 이 세대의 클라이언트 — 있으면 그것, 획득 중이면 그 promise, 없으면 새로 시작한다(R2-A). 획득 = 풀기 + 만들기 + 설치를 한 번에.
   * 획득은 자기 진행 표시(키체인 대기 또는 네트워크)를 하나 넣고 끝나면 뺀다. 푸는 동안 세대가 바뀌었으면 만들지 않는다(stale).
   * 실패한 획득은 지워 다음 요청이 다시 푼다(암호문은 그대로 — C6).
   */
  private acquire({ claim, sealed, entry }: { claim: Claim; sealed: string; entry: WorkSourceEntry }): Promise<Acquired> {
    const { connectionId, generation } = claim
    const current = this.runtime.get(connectionId)
    if (current?.client) return Promise.resolve({ ok: true, client: current.client, fresh: false })
    if (current?.acquiring) return current.acquiring
    // 자격 없는 출처 — 풀 것이 없다(금고·키체인 0). 곧바로 만든다.
    if (entry.descriptor.credential === 'none') {
      const client = entry.create({ token: '', account: {} })
      this.patchRuntime(connectionId, { client, capabilities: client.capabilities(), acquiring: null })
      return Promise.resolve({ ok: true, client, fresh: true })
    }
    const progress = this.beginProgress({ connectionId, pending: this.deps.vault.isOpen(connectionId) ? 'network' : 'keychain' })
    const acquiring: Promise<Acquired> = this.deps.vault.unseal({ connectionId, sealed }).then((opened): Acquired => {
      if (generation !== this.generation(connectionId)) return { ok: false, stale: true }
      this.endProgress({ connectionId, progress })
      if (!opened.ok) {
        if (this.runtime.get(connectionId)?.acquiring === acquiring) this.patchRuntime(connectionId, { acquiring: null })
        return { ok: false, stale: false, error: opened.error }
      }
      const credentials = openCredentials(opened.token)
      // 맨 토큰도 지울 목록에 — 봉인이 칸 JSON 이면 금고가 기억한 「토큰」 은 JSON 전체라 맨 토큰을 못 지운다(R1-B, add 경로와 같은 목록).
      this.deps.vault.noteSecrets({ connectionId, secrets: [credentials.token, ...(entry.secretsOf?.(credentials) ?? [])] })
      this.restoreAccount({ connectionId, account: credentials.account })
      const client = entry.create(credentials)
      this.patchRuntime(connectionId, { client, capabilities: client.capabilities(), acquiring: null })
      return { ok: true, client, fresh: true }
    })
    this.patchRuntime(connectionId, { acquiring })
    return acquiring
  }

  /**
   * 표시용 `account` 칸이 행에서 떨어졌으면(이 칸을 모르는 이전 판 앱이 파일을 다시 씀) 봉인 안 칸으로 채워 다시 쓴다(R1-P) —
   * 카드 제목·메타와 토큰 교체 폼(고정 칸)이 빈 채로 남지 않게. 행에 있는 값은 덮지 않는다. 저장 실패는 다음 획득에서 다시.
   */
  private restoreAccount({ connectionId, account }: { connectionId: string; account: Record<string, string> }): void {
    const data = this.deps.store.get()
    const row = data.connections.find((entry) => entry.id === connectionId)
    if (row === undefined || Object.keys(account).every((key) => row.account[key] !== undefined)) return
    const restored: StoredConnection = { ...row, account: { ...account, ...row.account } }
    const written = this.deps.store.write({ ...data, connections: data.connections.map((entry) => (entry.id === connectionId ? restored : entry)) })
    log('work.account_restore', { source: row.sourceId, ok: written.ok, fields: Object.keys(account).length })
    if (written.ok) this.emit()
  }

  /** 확정 상태를 바꿔도 되는 결과인가 — 같은 세대이고, 확정 상태를 마지막으로 정한 순번보다 **뒤에** 시작한 요청. */
  private owns(claim: Claim): boolean {
    if (claim.generation !== this.generation(claim.connectionId)) return false
    return claim.ticket > (this.runtime.get(claim.connectionId)?.settledTicket ?? 0)
  }

  private beginProgress({ connectionId, pending }: { connectionId: string; pending: WorkConnectionPending }): number {
    this.progressSeq += 1
    const id = this.progressSeq
    const current = this.runtime.get(connectionId) ?? freshRuntime()
    const progress = new Map(current.progress).set(id, pending)
    this.runtime.set(connectionId, { ...current, progress })
    this.emit()
    return id
  }

  /** 자기 진행 표시만 뺀다 — 세대가 바뀌어 새 runtime 이면 없는 id 라 아무것도 안 한다. 해제된 연결의 runtime 을 되살리지 않는다. */
  private endProgress({ connectionId, progress }: { connectionId: string; progress: number }): void {
    const current = this.runtime.get(connectionId)
    if (current === undefined || !current.progress.has(progress)) return
    const next = new Map(current.progress)
    next.delete(progress)
    this.runtime.set(connectionId, { ...current, progress: next })
    this.emit()
  }

  /**
   * 결과로 확정 상태를 정한다 — 성공 = ok, 연결 계열 오류 = 그 상태, 연산 하나의 실패(거절·어긋남 등)는 확정 상태를 바꾸지 않는다.
   * 바꿀 자격이 없는 결과(`owns` 거짓 — 해제·교체 뒤, 또는 확정 상태를 정한 요청보다 먼저 시작한 요청)는 아무것도 바꾸지 않는다(R2-B·R3-A).
   */
  private settle({ claim, outcome, call }: { claim: Claim; outcome: WorkOutcome; call?: WorkCall }): void {
    if (claim.generation !== this.generation(claim.connectionId)) return
    const { connectionId, ticket } = claim
    const before = this.runtime.get(connectionId) ?? freshRuntime()
    // 보관 스페이스를 실은 목록(LIFE-862 `archived` 가 exclude 아님)은 연결의 스페이스 목록이 아니다 — 받지 않는다.
    const defaultList = call === undefined || call.op !== 'listSpaces' || (call.archived ?? 'exclude') === 'exclude'
    // 데이터 — 스페이스 목록은 상태 순번과 따로 센다(R4-C). auth 이전에 시작한 요청의 목록은 받지 않는다.
    const current = outcome.ok && outcome.result.op === 'listSpaces' && defaultList && ticket > before.spacesTicket && ticket > before.authFloor
      ? { ...before, spaces: outcome.result.spaces, capabilities: outcome.result.capabilities, spacesTicket: ticket }
      : outcome.ok && outcome.result.op === 'createSpace' ? withCreatedSpace({ runtime: before, space: outcome.result.space, ticket })
        : outcome.ok ? withSpaceWrite({ runtime: before, result: outcome.result, ticket }) : before
    if (!this.owns(claim)) {
      if (current !== before) {
        this.runtime.set(connectionId, current)
        this.emit()
      }
      return
    }
    if (outcome.ok) {
      // 소유한 성공 — 확정 ok, 자격 무효도 거둔다(auth 이후에 시작한 요청만 소유할 수 있다).
      this.runtime.set(connectionId, { ...current, settled: { status: 'ok', error: null, checkedAt: this.now() }, settledTicket: ticket, rejected: null })
    } else {
      const status = connectionStatusOf(outcome.error.kind)
      if (status === null) return
      const settled: Settled = { status, error: outcome.error, checkedAt: this.now() }
      if (outcome.error.kind === 'auth') {
        // 인증 실패 — 그 자격의 클라이언트를 닫고 버린다(진행 중인 여러 단계 연산의 다음 단계도 나가지 않는다).
        // 확정 순번을 지금까지 발급한 마지막 순번으로 → 이미 진행 중인 요청은 (마지막 순번이어도) auth 를 풀지 못한다(R3-A).
        current.client?.close()
        this.runtime.set(connectionId, { ...current, settled, client: null, settledTicket: this.ticketSeq, authFloor: this.ticketSeq, rejected: outcome.error })
      } else {
        // 키체인 실패는 클라이언트가 없고, 암호문은 그대로 둔다(다음 요청이 다시 푼다).
        // 자격 무효(`rejected`)는 건드리지 않는다 — 장애는 자격이 유효하다는 근거가 아니다(R4-A).
        this.runtime.set(connectionId, { ...current, settled, settledTicket: ticket })
      }
    }
    this.emit()
  }

  /** 밖으로 나가는 오류의 마지막 경계 — 금고가 아는 토큰(과 아직 금고에 없는 붙여넣은 자격의 비밀 글)을 지운다(R2-F · LIFE-605 F2). */
  private scrub({ error, secrets = [] }: { error: WorkError; secrets?: string[] }): WorkError {
    let message = this.deps.vault.redact(error.message)
    for (const secret of secrets) message = redactSecret({ text: message, secret })
    return { ...error, message }
  }

  private generation(connectionId: string): number {
    return this.generations.get(connectionId) ?? 0
  }

  private bump(connectionId: string): void {
    this.generationSeq += 1
    this.generations.set(connectionId, this.generationSeq)
  }

  private staleError(connectionId: string): WorkError {
    const exists = this.deps.store.get().connections.some((row) => row.id === connectionId)
    return workError({ kind: 'not_connected', message: exists ? '토큰이 바뀌어 이전 토큰으로 한 요청의 결과를 버렸습니다 — 다시 시도하세요.' : '연결이 해제돼 요청 결과를 버렸습니다.' })
  }

  private patchRuntime(connectionId: string, patch: Partial<Runtime>): void {
    this.runtime.set(connectionId, { ...(this.runtime.get(connectionId) ?? freshRuntime()), ...patch })
    this.emit()
  }

  private summaryOf(stored: StoredConnection): WorkConnectionSummary | null {
    const entry = this.deps.sources.get(stored.sourceId)
    if (entry === null) return null
    const runtime = this.runtime.get(stored.id) ?? freshRuntime()
    const settledError = runtime.settled.error
    const error = settledError === null || connectionStatusOf(settledError.kind) === null
      ? null
      : { message: this.deps.vault.redact(settledError.message), action: actionOf(settledError) }
    const testing = runtime.progress.size > 0
    const status: WorkConnectionStatus = testing ? 'testing' : runtime.settled.status
    return {
      id: stored.id,
      sourceId: stored.sourceId,
      name: entry.descriptor.name,
      mono: entry.descriptor.mono,
      tokenTail: stored.tokenTail,
      account: { ...stored.account },
      addedAt: stored.addedAt,
      generation: this.generation(stored.id),
      status,
      pending: testing ? [...runtime.progress.values()].at(-1) ?? null : null,
      error: status === 'ok' || status === 'testing' || status === 'unchecked' ? null : error,
      checkedAt: runtime.settled.checkedAt,
      spaces: runtime.spaces === null
        ? null
        : runtime.spaces.map((space) => ({ key: space.key, name: space.name, color: space.color, openCount: space.openCount, hidden: stored.hiddenSpaceKeys.includes(space.key), capabilities: { ...space.capabilities }, ...(space.keyPrefix === undefined ? {} : { keyPrefix: space.keyPrefix }) })),
      hiddenSpaceKeys: [...stored.hiddenSpaceKeys],
      capabilities: runtime.capabilities,
    }
  }

  private emit(): void {
    this.deps.onChange(this.settings())
  }
}

/**
 * 연결 칸 입력 → 출처가 정규화한 값(LIFE-605 C1). descriptor 칸만 받는다 — 모르는 칸·글 아닌 값·빈 필수 칸은 거절. 칸이 없는 출처(LA)는 빈 객체만.
 * 거절 문구에 입력값을 싣지 않는다.
 */
function readAccount({ entry, value }: { entry: WorkSourceEntry; value: unknown }): { ok: true; account: Record<string, string> } | { ok: false; message: string } {
  const fields = entry.descriptor.accountFields
  const raw = value ?? {}
  if (!isRecord(raw)) return { ok: false, message: '연결 칸 입력이 잘못됐습니다.' }
  const account: Record<string, string> = {}
  for (const [key, entryValue] of Object.entries(raw)) {
    if (!fields.some((field) => field.key === key)) return { ok: false, message: '이 출처에 없는 연결 칸입니다.' }
    if (typeof entryValue !== 'string' || entryValue.length > MAX_ACCOUNT_LENGTH) return { ok: false, message: '연결 칸 값이 잘못됐습니다.' }
    account[key] = entryValue.trim()
  }
  for (const field of fields) if ((account[field.key] ?? '').length === 0) return { ok: false, message: `${field.label}을(를) 입력하세요.` }
  if (fields.length === 0) return { ok: true, account: {} }
  if (entry.checkAccount === undefined) return { ok: false, message: '이 출처가 연결 칸을 검증하지 않습니다.' }
  return entry.checkAccount(account)
}

/**
 * 금고에 싸는 글 — 칸이 없는 출처(LA)는 토큰 그대로(이전 판과 같은 암호문 모양), 칸이 있으면 토큰과 칸을 함께 싼 JSON.
 * 칸을 같이 싸는 이유: 이 칸을 모르는 이전 판 앱이 연결 파일을 다시 써 표시용 `account` 가 떨어져도 연결이 돈다(design-notes §1).
 */
/** 자격 없는 연결 행 — 봉인 글·꼬리는 빈 글, `credential: 'none'`(store 가 이 표지로 빈 봉인을 받는다). */
function credentialFreeRow({ id, sourceId, addedAt }: { id: string; sourceId: string; addedAt: number }): StoredConnection {
  return { id, sourceId, addedAt, tokenTail: '', sealed: '', hiddenSpaceKeys: [], account: {}, credential: 'none' }
}

function sealedText(credentials: WorkCredentials): string {
  return Object.keys(credentials.account).length === 0 ? credentials.token : JSON.stringify({ v: 1, token: credentials.token, account: credentials.account })
}

function openCredentials(text: string): WorkCredentials {
  if (!text.startsWith('{')) return { token: text, account: {} }
  const parsed = safeParse(text)
  if (!isRecord(parsed) || parsed.v !== 1 || typeof parsed.token !== 'string' || !isRecord(parsed.account)) return { token: text, account: {} }
  const account = Object.fromEntries(Object.entries(parsed.account).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  return { token: parsed.token, account }
}

function actionOf(error: WorkError): 'replace_token' | 'retry' | null {
  switch (error.kind) {
    case 'auth':
    case 'keychain':
      return 'replace_token'
    case 'network':
      return 'retry'
    default:
      return null
  }
}

/**
 * 링크 이관을 같은 자격으로 다시 보내도 되는 실패(LIFE-635 C4 ⓒⓓ) — 출처가 답하지 않았거나(네트워크·시간 초과·5xx) 답이 깨졌거나,
 * 보내는 사이 연결이 바뀐 것(`not_connected` — 새 세대로 다시). 인증·권한·거절·키체인은 같은 자격으로 다시 보내지 않는다.
 */
/**
 * machine 미확정(X3-3) 때의 결과 — 저장은 `later`(보내지 않음 · 확정되면 이관이 보낸다), 지우기는 `failed`(출처의 링크가 남았다 — 로컬 떼기는 끝).
 */
const MACHINE_UNSETTLED_SAVE: StartSourceLink = { state: 'later', message: '이 Mac 이름을 아직 확정하지 못해 출처 저장을 미뤘습니다 — 확정되면 다시 보냅니다.' }
const MACHINE_UNSETTLED_REMOVE: StartSourceLink = { state: 'failed', message: '이 Mac 이름을 확정하지 못해 출처의 링크를 지우지 못했습니다.' }


function retryableLinkError(error: WorkError): boolean {
  return error.kind === 'network' || error.kind === 'invalid_response' || error.kind === 'not_connected'
}

/** 출처 상태를 바꾸는 연산 — 쓰기 id 를 싣고, 성공하면 활동에 남긴다. */
function isWrite(call: WorkCall): boolean {
  switch (call.op) {
    case 'changeStatus':
    case 'setPlacement':
    case 'setParent':
    case 'changeKind':
    case 'reorder':
    case 'addRelation':
    case 'removeRelation':
    case 'addComment':
    case 'updateComment':
    case 'deleteComment':
    case 'updateItem':
    case 'createItem':
    case 'saveWorkLink':
    case 'removeWorkLink':
    case 'createSpace':
    case 'archiveItem':
    case 'unarchiveItem':
    case 'deleteItem':
    case 'updateSpace':
    case 'archiveSpace':
    case 'unarchiveSpace':
    case 'deleteSpace':
      return true
    case 'listSpaces':
    case 'listStatuses':
    case 'listItems':
    case 'getItem':
    case 'findByKey':
    case 'listTransitions':
    case 'listComments':
    case 'listChildren':
    case 'listHistory':
    case 'getCreateMeta':
    case 'searchItems':
      return false
  }
}

/**
 * 생성 메타(E11) 응답 검증 — 출처가 준 메타를 계약 모양으로 다시 읽는다. 모양이 어긋나거나 다른 (스페이스, 종류)의 메타면 `invalid_response`.
 * 다른 연산은 그대로 둔다.
 */
function checkCreateMeta({ call, outcome }: { call: WorkCall; outcome: WorkOutcome }): WorkOutcome {
  if (call.op !== 'getCreateMeta' || !outcome.ok || outcome.result.op !== 'getCreateMeta') return outcome
  const meta = readCreateMeta(outcome.result.meta)
  if (meta === null) return { ok: false, error: workError({ kind: 'invalid_response', message: '출처의 생성 메타 모양이 잘못됐습니다.' }) }
  if (meta.spaceKey !== call.spaceKey || meta.kindKey !== call.kindKey) return { ok: false, error: workError({ kind: 'invalid_response', message: '출처가 다른 스페이스·종류의 생성 메타로 답했습니다.' }) }
  return { ok: true, result: { op: 'getCreateMeta', meta } }
}

/**
 * 쓰기 결과 모양 검증(LIFE-623 R1-A) — 쓰기 결과는 단건 모양이어야 한다(`WorkResult` 계약). 목록 모양(`relations === null` — `remember` 와 같은 판별)이면
 * 화면이 「안 실음」 null 을 정본 빈 본문으로 기준에 올리므로 `invalid_response` 로 거른다. 쓰기는 이미 출처에 갔으므로 「적용됐을 수 있음」(`maybeApplied`)
 * — 출처 쓰기 오류 규칙(`unknownWriteOutcome` · Jira `maybeApplied`: 보낸 뒤 답이 깨짐 = 닿았을 수 있음, 분류는 그대로 · 문구 앞에 모른다는 말)과 같다.
 */
function checkWriteShape(outcome: WorkOutcome): WorkOutcome {
  if (!outcome.ok) return outcome
  const { result } = outcome
  switch (result.op) {
    case 'changeKind':
      // 저장 여부 칸(리뷰 r1 A)이 없거나 글이 아니면 활동을 정할 수 없다 — 단건 모양 어긋남과 같이 다룬다.
      if (typeof Reflect.get(result, 'changed') !== 'boolean') return { ok: false, error: { ...workError({ kind: 'invalid_response', message: '적용됐는지 모릅니다 — 출처의 종류 바꾸기 결과에 저장 여부(changed)가 없습니다. 다시 보내지 말고 새로 읽으세요.' }), maybeApplied: true } }
      if (result.item.relations !== null) return outcome
      return { ok: false, error: { ...workError({ kind: 'invalid_response', message: '적용됐는지 모릅니다 — 출처의 결과가 단건 모양이 아닙니다(본문·연결을 싣지 않음). 다시 보내지 말고 새로 읽으세요.' }), maybeApplied: true } }
    case 'changeStatus':
    case 'setPlacement':
    case 'setParent':
    case 'reorder':
    case 'updateItem':
    case 'createItem':
    case 'archiveItem':
    case 'unarchiveItem':
      if (result.item.relations !== null) return outcome
      return { ok: false, error: { ...workError({ kind: 'invalid_response', message: `${result.op === 'createItem' ? '만들어졌는지' : '적용됐는지'} 모릅니다 — 출처의 결과가 단건 모양이 아닙니다(본문·연결을 싣지 않음). 다시 보내지 말고 새로 읽으세요.` }), maybeApplied: true } }
    default:
      return outcome
  }
}

/** 줄 수 — 본문 변경은 전문을 남기지 않고 줄 수만. */
function lineCount(text: string): number {
  return text.length === 0 ? 0 : text.split(/\r\n|\r|\n/).length
}

/** 성공한 쓰기 하나가 남길 활동 — (작업 id, 바뀐 것) 목록. 코멘트는 출처가 가지므로 남기지 않는다. 순서 바꾸기도 남기지 않는다. */
export function changesOf({ call, result, statusLabel, seen }: {
  call: WorkCall
  result: WorkResult
  statusLabel: (statusKey: string) => string | null
  seen: (itemId: string) => WorkItem | null
}): { itemId: string; change: WorkActivityChange }[] {
  switch (call.op) {
    case 'changeStatus': {
      if (result.op !== 'changeStatus') return []
      const { item } = result
      return [{ itemId: call.itemId, change: { field: 'status', statusKey: item.statusKey, statusLabel: statusLabel(item.statusKey), resolution: item.resolution } }]
    }
    case 'updateItem': {
      const { fields } = call
      const changes: { itemId: string; change: WorkActivityChange }[] = []
      if (fields.title !== undefined) changes.push({ itemId: call.itemId, change: { field: 'title', to: fields.title } })
      if (fields.body !== undefined) changes.push({ itemId: call.itemId, change: { field: 'body', lines: lineCount(fields.body) } })
      if (fields.priority !== undefined) changes.push({ itemId: call.itemId, change: { field: 'priority', to: fields.priority } })
      if (fields.dueAt !== undefined) changes.push({ itemId: call.itemId, change: { field: 'dueAt', to: fields.dueAt } })
      return changes
    }
    case 'setPlacement':
      return [{ itemId: call.itemId, change: { field: 'placement', to: call.placement } }]
    case 'setParent':
      return [{ itemId: call.itemId, change: { field: 'parent', parentId: call.parentId } }]
    case 'changeKind':
      // 출처가 실제로 바꿨을 때만(CORR-19 C4·C5 · 리뷰 r1 A) — 같은 종류(저장 0)는 화면이 본 값이 없거나 낡아도 남기지 않는다.
      return result.op === 'changeKind' && result.changed ? [{ itemId: call.itemId, change: { field: 'kind', kindKey: result.item.kind.key, kindLabel: result.item.kind.label } }] : []
    case 'addRelation':
      return result.op === 'addRelation' ? [{ itemId: call.itemId, change: { field: 'relation', action: 'add', kind: result.relation.kind, otherKey: result.relation.other.key } }] : []
    case 'removeRelation': {
      const known = seen(call.itemId)?.relations?.find((relation) => relation.id === call.relationId) ?? null
      return [{ itemId: call.itemId, change: { field: 'relation', action: 'remove', kind: known?.kind ?? null, otherKey: known?.other.key ?? null } }]
    }
    case 'createItem': {
      // 새 작업 자신에 「만들었음」 한 줄(C10) + 부모가 있으면 부모에 child 한 줄(그대로). 같은 쓰기 id 라 한 번만 남는다.
      if (result.op !== 'createItem') return []
      const created: { itemId: string; change: WorkActivityChange } = { itemId: result.item.id, change: { field: 'created', kindLabel: result.item.kind.label } }
      return call.parentId === null ? [created] : [created, { itemId: call.parentId, change: { field: 'child', childKey: result.item.key, childTitle: result.item.title } }]
    }
    // 스페이스 만들기(createSpace)는 일감 활동이 아니다(활동 기록은 일감 단위 — LIFE-860 H4).
    // 보관·꺼내기는 출처 이력에 한 줄이 남는다(LIFE-862) — 활동에 따로 남기지 않는다. 삭제·스페이스 쓰기는 남길 일감이 없다.
    // 코멘트 수정·삭제도 활동을 남기지 않는다(CORR-20 D7 — 남기기와 같다).
    case 'reorder':
    case 'addComment':
    case 'updateComment':
    case 'deleteComment':
    case 'saveWorkLink':
    case 'removeWorkLink':
    case 'createSpace':
    case 'archiveItem':
    case 'unarchiveItem':
    case 'deleteItem':
    case 'updateSpace':
    case 'archiveSpace':
    case 'unarchiveSpace':
    case 'deleteSpace':
    case 'listSpaces':
    case 'listStatuses':
    case 'listItems':
    case 'getItem':
    case 'findByKey':
    case 'listTransitions':
    case 'listComments':
    case 'listChildren':
    case 'listHistory':
    case 'getCreateMeta':
    case 'searchItems':
      return []
  }
}

/**
 * 만든 스페이스를 연결의 스페이스 목록에 붙인다(LIFE-860 C5) — 목록을 알면 끝에(이미 있으면 그대로), 모르면 그대로(뒤따르는 목록 읽기가 채운다).
 * 목록 순번을 이 만들기 순번으로 올린다 — 만들기보다 먼저 시작한 목록 읽기(새 스페이스가 없는 목록)가 늦게 와도 덮지 못하게. 뒤에 시작한 목록은 새 스페이스를 담는다.
 */
function withCreatedSpace({ runtime, space, ticket }: { runtime: Runtime; space: WorkSpace; ticket: number }): Runtime {
  if (runtime.spaces === null || runtime.spaces.some((entry) => entry.key === space.key)) return runtime
  return { ...runtime, spaces: [...runtime.spaces, space], spacesTicket: Math.max(runtime.spacesTicket, ticket) }
}

/**
 * 스페이스 쓰기를 연결의 스페이스 목록에 반영한다(LIFE-862) — 수정은 그 자리 바꾸기, 보관·삭제는 빼기, 꺼내기는 끝에 붙이기(뒤따르는 목록 읽기가 자리를 맞춘다).
 * 목록을 모르면 그대로. 목록 순번을 이 쓰기 순번으로 올린다 — 쓰기보다 먼저 시작한 목록 읽기(옛 목록)가 늦게 와도 덮지 못하게(`withCreatedSpace` 와 같은 규칙).
 */
function withSpaceWrite({ runtime, result, ticket }: { runtime: Runtime; result: WorkResult; ticket: number }): Runtime {
  if (runtime.spaces === null) return runtime
  const spacesTicket = Math.max(runtime.spacesTicket, ticket)
  switch (result.op) {
    case 'updateSpace':
      return { ...runtime, spaces: runtime.spaces.map((entry) => (entry.key === result.space.key ? result.space : entry)), spacesTicket }
    case 'archiveSpace':
      return { ...runtime, spaces: runtime.spaces.filter((entry) => entry.key !== result.space.key), spacesTicket }
    case 'deleteSpace':
      return { ...runtime, spaces: runtime.spaces.filter((entry) => entry.key !== result.spaceKey), spacesTicket }
    case 'unarchiveSpace':
      return runtime.spaces.some((entry) => entry.key === result.space.key) ? runtime : { ...runtime, spaces: [...runtime.spaces, result.space], spacesTicket }
    default:
      return runtime
  }
}

function resultMatches({ call, result }: { call: string; result: string }): boolean {
  return call === result
}

function closedCapability({ capabilities, call }: { capabilities: WorkCapabilities; call: Parameters<WorkSourceClient['call']>[0] }): WorkError | null {
  for (const name of capabilitiesOf(call)) {
    const capability = capabilities[name]
    switch (capability.state) {
      case 'on': break
      case 'hidden': return workError({ kind: 'unsupported', message: `이 출처에는 ${name} 능력이 없습니다.` })
      case 'disabled': return workError({ kind: 'unsupported', message: capability.reason })
    }
  }
  return null
}
