// 로컬 출처 상수 (LIFE-859 ③⑤) — main 의 출처 클라이언트와 런타임 로컬 모듈이 같이 본다. `node:sqlite` 를 끌고 오지 않는다.

import { isRecord } from './json.js'
import type { WorkCapabilities, WorkLink, WorkOp } from './work.js'

export const LOCAL_SOURCE_ID = 'local'

/** 로컬 출처의 능력 — 질의 검색만 숨김(SQL 질의를 사람에게 열지 않는다). 상태 변경은 아무 상태로. */
export const LOCAL_CAPABILITIES: WorkCapabilities = {
  transition: { mode: 'any' },
  placement: { state: 'on' },
  relations: { state: 'on' },
  parentChange: { state: 'on' },
  order: { state: 'on' },
  cursorPaging: { state: 'on' },
  conflictCheck: { state: 'on' },
  comments: { state: 'on' },
  commentEdit: { state: 'on' },
  history: { state: 'on' },
  workLinkStore: { state: 'on' },
  resolution: { state: 'on' },
  querySearch: { state: 'hidden' },
  spaceCreate: { state: 'on' },
  itemArchive: { state: 'on' },
  itemDelete: { state: 'on' },
  spaceUpdate: { state: 'on' },
  spaceArchive: { state: 'on' },
  spaceDelete: { state: 'on' },
  kindChange: { state: 'on' },
  // CORR-33 — 런타임 `filterItems`(CLI `work list`·MCP `issue_list` 와 같은 판정)로 찾는다.
  bodySearch: { state: 'on' },
  subtreeFilter: { state: 'on' },
}

/** LA 가 쓰는 접두사 — 로컬 스페이스는 이 접두사를 가질 수 없다(LA 키 `LIFE-n` 과 섞이지 않게). 대소문자 무시. */
export const RESERVED_LOCAL_PREFIXES = ['LIFE']

/** 접두사 모양 — 영대문자로 시작하는 영숫자 1~10자(대문자로 맞춘 뒤). 저장소(`insertSpace`)와 만들기 폼이 같은 값을 본다(LIFE-860). */
export const LOCAL_PREFIX_MAX = 10
export const LOCAL_SPACE_NAME_MAX = 200
/** 스페이스 설명 상한(LIFE-862 — 스페이스 수정). */
export const LOCAL_SPACE_DESCRIPTION_MAX = 1000
const PREFIX = /^[A-Z][A-Z0-9]{0,9}$/

/** 접두사 입력 → 저장 모양(앞뒤 공백 제거·대문자). 폼 칸 표시와 저장소가 같은 함수를 쓴다. */
export function normalizeLocalPrefix(raw: string): string {
  return raw.trim().toUpperCase()
}

/**
 * 스페이스 만들기 검사(LIFE-860 C2·C4) — 맞으면 null, 아니면 사람이 읽는 이유 한 줄. 저장소(`insertSpace`)와 폼 사전 검사가 같은 함수를 부른다.
 * `taken` = 이미 있는 접두사(대소문자 무시로 견준다). 저장소는 같은 검사를 트랜잭션 안 DB 조회로 한 번 더 한다(경합).
 * 검사 순서: 접두사 모양·예약 → 이름 길이 → 이미 씀.
 */
export function localSpaceProblem({ prefix, name, taken }: { prefix: string; name: string; taken: readonly string[] }): string | null {
  return localPrefixProblem({ prefix, taken: [] }) ?? localNameProblem(name) ?? localPrefixProblem({ prefix, taken })
}

/** 접두사만 — 모양 → 예약 → 이미 씀. 폼은 접두사 칸 아래 줄에 쓴다. */
export function localPrefixProblem({ prefix, taken }: { prefix: string; taken: readonly string[] }): string | null {
  const shaped = normalizeLocalPrefix(prefix)
  if (!PREFIX.test(shaped)) return '접두사는 영문 대문자로 시작하는 영숫자 1~10자입니다.'
  if (RESERVED_LOCAL_PREFIXES.includes(shaped)) return `${shaped} 는 예약된 접두사입니다 — 다른 접두사를 고르세요.`
  if (taken.some((entry) => entry.toUpperCase() === shaped)) return takenMessage(shaped)
  return null
}

/** 이름만 — 앞뒤 공백을 뺀 길이 1~200자. */
export function localNameProblem(name: string): string | null {
  const trimmed = name.trim()
  return trimmed.length === 0 || trimmed.length > LOCAL_SPACE_NAME_MAX ? `스페이스 이름을 1~${LOCAL_SPACE_NAME_MAX}자로 쓰세요.` : null
}

/** 이미 쓰는 접두사 문구 — 폼 사전 검사와 저장소의 트랜잭션 안 검사가 같은 글을 쓴다. */
export function takenMessage(prefix: string): string {
  return `${prefix} 접두사는 이미 쓰고 있습니다.`
}

/**
 * 추천 접두사(LIFE-860 C3 · H2) — 이름의 ASCII 영문 낱말에서. 낱말 = 공백·`-`·`_`·`.` 로 자른 덩어리 중 **ASCII 영문자로 시작**하는 것이고,
 * 낱말 안에서는 ASCII 영숫자만 쓴다(`Café` → `CAF`, `3D Printing` → 낱말 `Printing` 하나). 덩어리 앞뒤의 기호(문자·숫자가 아닌 것)는 먼저 뗀다(`(Demo)` → `Demo`, `#1` → `1` 은 숫자 시작이라 빠짐). 낱말이 둘 이상이면 머리글자, 하나면 앞 4자. 낱말이 없으면 null(지어내지 않는다).
 * 예약이거나 이미 쓰는 접두사면 뒤에 2, 3, … 을 붙여 비는 것(10자를 넘지 않게 앞을 줄인다). 결과는 늘 모양 안·예약 아님·`taken` 밖이다.
 */
export function suggestLocalPrefix({ name, taken }: { name: string; taken: readonly string[] }): string | null {
  const words = name.split(/[\s\-_.]+/)
    .map((chunk) => chunk.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter((chunk) => /^[A-Za-z]/.test(chunk))
    .map((chunk) => chunk.replace(/[^A-Za-z0-9]/g, ''))
  if (words.length === 0) return null
  const base = (words.length === 1 ? (words[0] ?? '').slice(0, 4) : words.map((word) => word[0] ?? '').join('')).toUpperCase().slice(0, LOCAL_PREFIX_MAX)
  const used = new Set([...RESERVED_LOCAL_PREFIXES, ...taken.map((entry) => entry.toUpperCase())])
  const free = (candidate: string): boolean => PREFIX.test(candidate) && !used.has(candidate)
  if (free(base)) return base
  for (let suffix = 2; suffix < 100_000; suffix += 1) {
    const tail = String(suffix)
    const candidate = `${base.slice(0, LOCAL_PREFIX_MAX - tail.length)}${tail}`
    if (free(candidate)) return candidate
  }
  return null
}

/**
 * 로컬 키 모양(r1 판정 A) — **지금 있는 로컬 스페이스 접두사의 합** `(?:DEMO|ALT)-\d+`. 스페이스가 없으면 null(아무것도 맞지 않음).
 * 일반 모양(`[A-Z]+-\d+`)을 쓰면 Jira 키·`PR-123`·`CVE-2024-…` 같은 브랜치에 없는 로컬 일감이 붙는다(C8·C9ⓓ).
 * 앞 경계에 `_` 를 더 넣는다 — 공유 `keyFinder` 의 앞 경계(`[A-Za-z0-9]`)는 그대로 두고 `PROJ_X-1` 에서 `X-1` 을 집지 않게.
 */
export function localKeyPattern(prefixes: readonly string[]): string | null {
  const kept = [...new Set(prefixes.filter((prefix) => PREFIX.test(prefix)))].sort((a, b) => b.length - a.length || (a < b ? -1 : 1))
  return kept.length === 0 ? null : `(?<![A-Za-z0-9_])(?:${kept.join('|')})-\\d+`
}

/**
 * 로컬 저장소 변경 신호(CORR-32) — 런타임이 쓰기 연산이 **성공**한 뒤 쓰기 1건당 하나 낸다(메모리 안 알림, DB 형식 무관). main 이 창에 그대로 보낸다(`corral:workChange`).
 * - `origin` — 그 쓰기가 지난 경로의 표시: `app` = 이 앱 프로세스 안에서 `work local` 로 낸 쓰기(렌더러 `workRequest`·main 내부 — 작업 링크 등),
 *   `outside` = 그 밖(소켓으로 온 `work …` CLI·MCP, 소켓으로 온 `work local`). 시각으로 가르지 않는다.
 * - `spaceKey` — 그 쓰기가 닿은 스페이스(id). 스페이스 만들기 전 등 모르면 null. `item` — 연산이 가리키는 작업(지운 작업은 지우기 전 키).
 * - `related` — 목록이 바뀐 다른 작업 id(옛·새 부모 · 관계 상대 · 지운 작업의 관계 상대). 열린 상세가 자기 자식·관계 목록을 다시 읽을지 본다.
 * - `statusKey` — 상태 바꾸기의 새 상태 키. `fields` — 칸 바꾸기(`updateItem`)에서 바꾼 칸 이름.
 * - `changed` — 저장소가 실제로 바꾼 행이 있었나(같은 값·없는 링크 삭제 등은 false). 신호는 그래도 난다(성공한 쓰기 1건당 1번).
 */
export type LocalWorkChange = {
  op: WorkOp
  origin: LocalWorkOrigin
  spaceKey: string | null
  item: { id: string; key: string } | null
  related: string[]
  statusKey: string | null
  fields: string[]
  changed: boolean
}
export type LocalWorkOrigin = 'app' | 'outside'
/** 스페이스 연산 — 바깥에서 나면 목록 다시 읽기가 아니라 설정의 스페이스 목록을 새로 받는다(CORR-32 r1 B). */
export const LOCAL_SPACE_OPS: ReadonlySet<WorkOp> = new Set<WorkOp>(['createSpace', 'updateSpace', 'archiveSpace', 'unarchiveSpace', 'deleteSpace'])
/** main → 렌더러 push 채널(CORR-32). */
export const WORK_CHANGE_CHANNEL = 'corral:workChange'
/** 쓰기 전에 읽는 닿는 곳 — 저장소가 정한다(`LocalWorkStore.reach`). */
export type LocalReach = { spaceKey: string | null; item: { id: string; key: string } | null; related: string[] }

/** 런타임 명령 이름 — main 만 부른다(CLI 에 등록하지 않는다 — 사람·에이전트 표면은 LIFE-861). */
export const LOCAL_WORK_COMMAND = 'work local'

/** 작업 링크 손검증 — 런타임 경계와 DB 읽기가 같이 쓴다. 모르는 모양은 null. */
export function readWorkLinkValue(value: unknown): WorkLink | null {
  if (!isRecord(value)) return null
  const text = (entry: unknown): entry is string => typeof entry === 'string' && entry.length > 0 && entry.length <= 4096
  const repoRoot = value.repoRoot ?? null
  switch (value.kind) {
    case 'worktree':
      return text(value.path) && (repoRoot === null || text(repoRoot)) ? { kind: 'worktree', path: value.path, repoRoot } : null
    case 'branch':
      return text(value.name) && (repoRoot === null || text(repoRoot)) ? { kind: 'branch', name: value.name, repoRoot } : null
    case 'pull_request': {
      const state = value.state ?? null
      if (!text(value.url) || !(state === null || state === 'open' || state === 'merged' || state === 'closed')) return null
      return { kind: 'pull_request', url: value.url, state }
    }
    case 'agent_session': {
      const agent = value.agent ?? null
      return text(value.sessionId) && (agent === null || text(agent)) ? { kind: 'agent_session', sessionId: value.sessionId, agent } : null
    }
    default:
      return null
  }
}

/** 작업 링크 판별 키(LIFE-635) — 종류 + 핵심 값 + machine(trim, 빈 machine = null). LA·모의 출처와 같은 축. */
export function workLinkIdentity({ link, machine }: { link: WorkLink; machine: string | null }): string {
  const value = link.kind === 'worktree' ? link.path : link.kind === 'branch' ? link.name : link.kind === 'pull_request' ? link.url : link.sessionId
  const who = machine?.trim() ?? ''
  return JSON.stringify([link.kind, value.trim(), who.length > 0 ? who : null])
}
