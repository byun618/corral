// 로컬 출처 상수 (LIFE-859 ③⑤) — main 의 출처 클라이언트와 런타임 로컬 모듈이 같이 본다. `node:sqlite` 를 끌고 오지 않는다.

import { isRecord } from './json.js'
import type { WorkCapabilities, WorkLink } from './work.js'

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
  history: { state: 'on' },
  workLinkStore: { state: 'on' },
  resolution: { state: 'on' },
  querySearch: { state: 'hidden' },
}

/** LA 가 쓰는 접두사 — 로컬 스페이스는 이 접두사를 가질 수 없다(LA 키 `LIFE-n` 과 섞이지 않게). 대소문자 무시. */
export const RESERVED_LOCAL_PREFIXES = ['LIFE']

const PREFIX = /^[A-Z][A-Z0-9]{0,9}$/

/**
 * 로컬 키 모양(r1 판정 A) — **지금 있는 로컬 스페이스 접두사의 합** `(?:DEMO|ALT)-\d+`. 스페이스가 없으면 null(아무것도 맞지 않음).
 * 일반 모양(`[A-Z]+-\d+`)을 쓰면 Jira 키·`PR-123`·`CVE-2024-…` 같은 브랜치에 없는 로컬 일감이 붙는다(C8·C9ⓓ).
 * 앞 경계에 `_` 를 더 넣는다 — 공유 `keyFinder` 의 앞 경계(`[A-Za-z0-9]`)는 그대로 두고 `PROJ_X-1` 에서 `X-1` 을 집지 않게.
 */
export function localKeyPattern(prefixes: readonly string[]): string | null {
  const kept = [...new Set(prefixes.filter((prefix) => PREFIX.test(prefix)))].sort((a, b) => b.length - a.length || (a < b ? -1 : 1))
  return kept.length === 0 ? null : `(?<![A-Za-z0-9_])(?:${kept.join('|')})-\\d+`
}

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
