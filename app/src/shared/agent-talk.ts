// 개인 에이전트 대화 화면의 main ↔ 렌더러 모양 (CORR-51). 기록 말풍선은 폰 대화 구독(`main/mobile/chat.ts` `WireItem`)과 같은 모양이다 —
// main 이 폰 허브의 데스크톱 인스턴스가 낸 프레임을 그대로 넘기고, 렌더러(와 preload)는 여기 읽개로만 받는다(모르는 모양은 버린다).
// 파일 경로·세션 id 는 이 모양에 없다 — 렌더러는 pane id 와 구독 id 만 안다.

import { isRecord } from './json.js'
import type { SessionQuestion } from './types.js'

export type TalkText = { text: string; clipped: number | null }
export type TalkToolStatus = 'running' | 'ok' | 'error' | 'unknown'
export type TalkTool = { name: string | null; target: string | null; status: TalkToolStatus }
export type TalkItem =
  | { id: number; kind: 'prompt'; at: number | null; body: TalkText }
  | { id: number; kind: 'reply'; at: number | null; body: TalkText }
  | { id: number; kind: 'tools'; at: number | null; tools: TalkTool[]; count: number }
  | { id: number; kind: 'question'; at: number | null; call: string | null; digest: string; questions: SessionQuestion[]; state: 'pending' | 'answered' | 'closed'; answer: string | null; clipped: boolean }
  | { id: number; kind: 'note'; at: number | null; note: 'interrupted' | 'failed' | 'compacted'; text: string | null }

/** 기록이 아직 없는 사유 — `no_session` 은 기동 직후·trust 창(세션 id 전), `not_listed` 는 에이전트 pane 이 아님(끝). */
export type TalkUnavailable = 'not_listed' | 'no_session' | 'no_file' | 'not_ready' | 'unreadable'

/** 구독 프레임 — `page`(처음부터·이어 받기) · `items`(바뀐 말풍선) · `unavailable`(기록 없음). */
export type TalkFrame =
  | { kind: 'page'; reset: boolean; items: TalkItem[] }
  | { kind: 'items'; items: TalkItem[] }
  | { kind: 'unavailable'; reason: TalkUnavailable; retrying: boolean }

export type TalkEvent = { subId: string; frame: TalkFrame }

export type TalkOpenResult = { ok: true; subId: string } | { ok: false; reason: 'not_agent_pane' | 'not_ready' }

/** 입력 요청 — 보내기·질문 답·멈추기(건너뛰기 포함). */
export type TalkOp = 'send' | 'answer' | 'stop'
export type TalkInputStateKind = 'queued' | 'sending' | 'delivered' | 'unconfirmed' | 'failed' | 'cancelled' | 'stopped' | 'unknown'
export type TalkInputState = { requestId: string; op: TalkOp | null; state: TalkInputStateKind; wait: 'turn' | 'gate' | null; reason: string | null }
export const TALK_FINAL: ReadonlySet<TalkInputStateKind> = new Set<TalkInputStateKind>(['delivered', 'unconfirmed', 'failed', 'cancelled', 'stopped', 'unknown'])

export type TalkRefusal = 'bad_input' | 'not_agent_pane' | 'not_ready' | 'empty' | 'too_large' | 'slash'
export type TalkRequestResult = { ok: true } | { ok: false; reason: TalkRefusal }

export type TalkSendInput = { requestId: string; paneId: string; text: string }

/**
 * CORR-52 C8 — 입력창 Enter 보내기 시도의 진단 기록(렌더러 → main 로그 한 줄). 글 내용은 싣지 않는다 — 길이(글자 수)만.
 *   · `key` — Enter 한 번이 어느 갈래로 끝났나(닫힌 목록): 조합 중 · 잠김 · 빈 초안 · 앞 보내기 진행 중 · 슬래시 · 제출
 *   · `result` — 제출의 IPC 결과: 받아들임 · 거절(사유) · 통로 거부
 */
export type SendKeyBranch = 'composing' | 'locked' | 'empty' | 'sending' | 'slash' | 'submitted'
export type TalkSendTrace =
  | { step: 'key'; paneId: string; branch: SendKeyBranch; length: number }
  | { step: 'result'; paneId: string; outcome: 'accepted' | 'ipc_error'; reason: null }
  | { step: 'result'; paneId: string; outcome: 'refused'; reason: TalkRefusal }

function sendKeyBranch(value: unknown): SendKeyBranch | null {
  switch (value) {
    case 'composing':
    case 'locked':
    case 'empty':
    case 'sending':
    case 'slash':
    case 'submitted':
      return value
    default:
      return null
  }
}

function talkRefusal(value: unknown): TalkRefusal | null {
  switch (value) {
    case 'bad_input':
    case 'not_agent_pane':
    case 'not_ready':
    case 'empty':
    case 'too_large':
    case 'slash':
      return value
    default:
      return null
  }
}

/** 렌더러가 보낸 진단 기록을 닫힌 목록으로만 읽는다 — 모르는 칸·값이면 null(로그 0). 글 내용 칸은 받지 않는다. */
export function readTalkSendTrace(value: unknown): TalkSendTrace | null {
  if (!isRecord(value)) return null
  const paneId = value.paneId
  if (typeof paneId !== 'string' || paneId.length === 0 || paneId.length > 128) return null
  const step = value.step
  if (step === 'key') {
    const branch = sendKeyBranch(value.branch)
    const length = value.length
    if (branch === null || typeof length !== 'number' || !Number.isInteger(length) || length < 0 || length > TALK_TEXT_MAX) return null
    return { step, paneId, branch, length }
  }
  if (step !== 'result') return null
  const outcome = value.outcome
  if (outcome === 'accepted' || outcome === 'ipc_error') return { step, paneId, outcome, reason: null }
  const reason = talkRefusal(value.reason)
  return outcome === 'refused' && reason !== null ? { step, paneId, outcome, reason } : null
}
export type TalkAnswerInput = { requestId: string; paneId: string; question: number; call: string | null; digest: string; answers: { choices: number[]; other: string | null }[] }
export type TalkStopInput = { requestId: string; paneId: string }

/** 질문 건너뛰기 결과 — `not_waiting` = 그 pane 이 막혀 있지 않다(작업 중 — 턴을 끊지 않으려 키 0) · `no_question` = 화면에 질문 상자가 없다 · `busy` = 그 대화에 다른 키 일이 진행 중 · `state_changed` = 판독과 키 사이 상태가 바뀜. */
export type SkipResult = { ok: true } | { ok: false; reason: 'bad_input' | 'not_agent_pane' | 'not_ready' | 'not_waiting' | 'no_question' | 'busy' | 'state_changed' | 'refused' }

/** 그 pane 화면이 Claude 폴더 신뢰 창인가 — `selected` = 선택 표시(`❯`)가 있는 줄(모르면 null). */
export type TrustScreen = { kind: 'trust'; selected: 'exit' | 'trust' | null } | { kind: 'none' }
export type TrustChoice = 'trust' | 'exit'
/** 신뢰 카드 결과 — `not_selected` = ↓ 뒤 다시 읽었는데 선택 표시가 그 줄이 아니다(키를 더 보내지 않음 — 터미널로 안내). */
export type TrustResult = { ok: true } | { ok: false; reason: 'not_agent_pane' | 'not_ready' | 'not_trust' | 'not_selected' | 'refused' | 'bad_input' }

/** 보내는 글 상한 — 폰 지시와 같은 크기(65536 바이트, `MAX_INPUT_BYTES`). */
export const TALK_TEXT_MAX = 65536

/** 슬래시 명령(`/` 로 시작)은 대화 입력창이 보내지 않는다 — 「터미널」 로 안내(해석 — 게이트 ⓪). 앞 공백은 무시한다. */
export const isSlashCommand = (text: string): boolean => text.trimStart().startsWith('/')

/** 질문 카드로 답할 수 있는 모양인가 — 폰 `answerLock`(Claude) 과 같은 한계: 선택지 1~8 개. 덜어 낸 질문(`clipped`)은 터미널에서. */
export function answerableQuestion(item: Extract<TalkItem, { kind: 'question' }>): boolean {
  if (item.clipped || item.questions.length === 0) return false
  return item.questions.every((question) => question.options.length >= 1 && question.options.length + 1 <= 9)
}

// --- 읽개 (모르는 모양은 null) ------------------------------------------------------------------------

const str = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

function readText(value: unknown): TalkText | null {
  if (!isRecord(value)) return null
  const text = str(value.text)
  return text === null ? null : { text, clipped: num(value.clipped) }
}

const TOOL_STATUS: readonly TalkToolStatus[] = ['running', 'ok', 'error', 'unknown']
function readTool(value: unknown): TalkTool | null {
  if (!isRecord(value)) return null
  const status = TOOL_STATUS.find((entry) => entry === value.status)
  return status === undefined ? null : { name: str(value.name), target: str(value.target), status }
}

function readQuestion(value: unknown): SessionQuestion | null {
  if (!isRecord(value) || !Array.isArray(value.options)) return null
  const question = str(value.question)
  if (question === null) return null
  const options: SessionQuestion['options'] = []
  for (const option of value.options) {
    if (!isRecord(option) || typeof option.label !== 'string') return null
    options.push({ label: option.label, description: str(option.description) })
  }
  const multiSelect = typeof value.multiSelect === 'boolean' ? value.multiSelect : null
  return { question, header: str(value.header), options, multiSelect, ...(value.preview === true ? { preview: true } : {}) }
}

const QUESTION_STATE: readonly Extract<TalkItem, { kind: 'question' }>['state'][] = ['pending', 'answered', 'closed']
const NOTE_KIND: readonly Extract<TalkItem, { kind: 'note' }>['note'][] = ['interrupted', 'failed', 'compacted']

export function readTalkItem(value: unknown): TalkItem | null {
  if (!isRecord(value)) return null
  const id = num(value.id)
  if (id === null) return null
  const at = num(value.at)
  switch (value.kind) {
    case 'prompt':
    case 'reply': {
      const body = readText(value.body)
      if (body === null) return null
      return value.kind === 'prompt' ? { id, kind: 'prompt', at, body } : { id, kind: 'reply', at, body }
    }
    case 'tools': {
      if (!Array.isArray(value.tools)) return null
      const tools: TalkTool[] = []
      for (const entry of value.tools) {
        const tool = readTool(entry)
        if (tool === null) return null
        tools.push(tool)
      }
      return { id, kind: 'tools', at, tools, count: num(value.count) ?? tools.length }
    }
    case 'question': {
      if (!Array.isArray(value.questions)) return null
      const questions: SessionQuestion[] = []
      for (const entry of value.questions) {
        const question = readQuestion(entry)
        if (question === null) return null
        questions.push(question)
      }
      const state = QUESTION_STATE.find((entry) => entry === value.state)
      const digest = str(value.digest)
      if (state === undefined || digest === null) return null
      return { id, kind: 'question', at, call: str(value.call), digest, questions, state, answer: str(value.answer), clipped: value.clipped === true }
    }
    case 'note': {
      const note = NOTE_KIND.find((entry) => entry === value.note)
      return note === undefined ? null : { id, kind: 'note', at, note, text: str(value.text) }
    }
    default:
      return null
  }
}

function readItems(value: unknown): TalkItem[] | null {
  if (!Array.isArray(value)) return null
  const items: TalkItem[] = []
  for (const entry of value) {
    const item = readTalkItem(entry)
    // 모르는 말풍선 하나는 건너뛴다 — 프레임 전체를 버리면 화면이 멈춘다.
    if (item !== null) items.push(item)
  }
  return items
}

const UNAVAILABLE: readonly TalkUnavailable[] = ['not_listed', 'no_session', 'no_file', 'not_ready', 'unreadable']

/** 폰 허브 프레임(`chat.page`·`chat.items`·`chat.unavailable`) → 대화 프레임. 그 밖은 null. */
export function readTalkFrame(value: unknown): TalkFrame | null {
  if (!isRecord(value)) return null
  switch (value.type) {
    case 'chat.page': {
      // `older` 페이지는 데스크톱이 청하지 않는다 — 받으면 버린다.
      if (value.mode !== 'reset' && value.mode !== 'resume') return null
      const items = readItems(value.items)
      return items === null ? null : { kind: 'page', reset: value.mode === 'reset', items }
    }
    case 'chat.items': {
      const items = readItems(value.items)
      return items === null ? null : { kind: 'items', items }
    }
    case 'chat.unavailable': {
      const reason = UNAVAILABLE.find((entry) => entry === value.reason)
      return reason === undefined ? null : { kind: 'unavailable', reason, retrying: value.retrying === true }
    }
    default:
      return null
  }
}

export function readTalkEvent(value: unknown): TalkEvent | null {
  if (!isRecord(value) || typeof value.subId !== 'string') return null
  const frame = readFrameField(value.frame)
  return frame === null ? null : { subId: value.subId, frame }
}

/** 이미 대화 프레임 모양으로 바꾼 값(preload 가 받는 것) — 같은 읽개를 한 번 더 지난다. */
function readFrameField(value: unknown): TalkFrame | null {
  if (!isRecord(value)) return null
  switch (value.kind) {
    case 'page': {
      const items = readItems(value.items)
      return items === null ? null : { kind: 'page', reset: value.reset === true, items }
    }
    case 'items': {
      const items = readItems(value.items)
      return items === null ? null : { kind: 'items', items }
    }
    case 'unavailable': {
      const reason = UNAVAILABLE.find((entry) => entry === value.reason)
      return reason === undefined ? null : { kind: 'unavailable', reason, retrying: value.retrying === true }
    }
    default:
      return null
  }
}

const OPS: readonly TalkOp[] = ['send', 'answer', 'stop']
const STATES: readonly TalkInputStateKind[] = ['queued', 'sending', 'delivered', 'unconfirmed', 'failed', 'cancelled', 'stopped', 'unknown']

/** 입력 상태(허브 `input.state` wire 또는 push) → 모양. `id`·`requestId` 둘 다 받는다. */
export function readTalkInputState(value: unknown): TalkInputState | null {
  if (!isRecord(value)) return null
  const requestId = str(value.requestId) ?? (value.type === 'input.state' ? str(value.id) : null)
  const state = STATES.find((entry) => entry === value.state)
  if (requestId === null || state === undefined) return null
  const op = OPS.find((entry) => entry === value.op) ?? null
  const wait = value.wait === 'turn' || value.wait === 'gate' ? value.wait : null
  return { requestId, op, state, wait, reason: str(value.reason) }
}

/**
 * 답 속 글이 파일 경로처럼 보이나(C1④ 파일 링크) — 공백 없는 한 덩이이고 `/` 가 있거나 확장자로 끝난다. 주소(`scheme://`)·옵션(`-x`)·
 * 점만 있는 것은 아니다. 링크를 누르면 main 이 그 대화 집 안에 있는 파일인지 다시 본다 — 여기는 그리기만 고른다.
 */
export function pathLike(text: string): boolean {
  if (text.length === 0 || text.length > 300 || /\s/.test(text)) return false
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) || text.startsWith('-') || /^\.+\/?$/.test(text)) return false
  if (!/[A-Za-z0-9가-힣]/.test(text)) return false
  return text.includes('/') || /\.[A-Za-z][A-Za-z0-9]{0,7}$/.test(text)
}
