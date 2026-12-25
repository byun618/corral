// 개인 에이전트 대화 화면 — 순수 판정과 대화별 보관 (CORR-51). 화면 컴포넌트는 `components/AgentTalkView.tsx`.
//
// 상태 표(01-criteria S1~S10, coding.md 둘째·셋째 줄) 한 규칙으로 짠다:
//   · 기록에서 오는 표시(S1 질문 카드 · S5 진행 중 도구)는 **기록 말풍선만** 보고 세우고 지운다 — 답이 어느 경로(데스크톱·폰·터미널)로 왔든
//     기록에 `tool_result` 가 붙으면 그 질문은 `answered` 가 되어 카드가 사라진다. 데스크톱 요청 결과로 지우지 않는다.
//   · herdr 발행에서 오는 표시(S4 작업 중 · S6 신뢰 카드)는 상태가 올 때마다 다시 본다. 경과의 시작은 그 턴을 연 `user` 기록 **자기 시각** —
//     없으면 경과를 그리지 않는다(mtime·지금으로 메우지 않음).
//   · 사용자 쪽 보관(S8 대기 글 · S9 초안 · S10 모드)은 대화(탭 id)마다 이 파일의 저장소에 남는다 — 대화·모드·다른 화면을 오가도 남고, 앱 재시작은 아니다.
import { TALK_FINAL, type TalkFrame, type TalkInputState, type TalkItem, type TalkTool } from '../../shared/agent-talk.js'

export type TalkMode = 'chat' | 'terminal'

// --- 기록 ---------------------------------------------------------------------------------------------

/** 프레임 적용 — `page` 의 reset 은 통째로 바꾸고, 나머지는 id 로 갈아 끼운다(바뀐 말풍선만 온다). 순서는 id. */
export function applyFrame(input: { items: readonly TalkItem[]; frame: TalkFrame }): TalkItem[] {
  const { frame } = input
  if (frame.kind === 'unavailable') return [...input.items]
  if (frame.kind === 'page' && frame.reset) return [...frame.items].sort((a, b) => a.id - b.id)
  const byId = new Map(input.items.map((item) => [item.id, item]))
  for (const item of frame.items) byId.set(item.id, item)
  return [...byId.values()].sort((a, b) => a.id - b.id)
}

/** 마지막 사용자 말풍선부터 끝까지 — 지금(또는 마지막) 턴. 사용자 말풍선이 없으면 전체. */
export function currentTurn(items: readonly TalkItem[]): readonly TalkItem[] {
  for (let index = items.length - 1; index >= 0; index -= 1) if (items[index]!.kind === 'prompt') return items.slice(index)
  return items
}

/** S4 — 경과의 시작 = 지금 턴을 연 사용자 기록 자기 시각. 그 기록이 없거나 시각이 없으면 null(경과를 그리지 않는다). */
export function turnStartAt(items: readonly TalkItem[]): number | null {
  const first = currentTurn(items)[0]
  return first?.kind === 'prompt' ? first.at : null
}

/**
 * S4(r1 R1-7) — 마지막 턴이 이미 끝났으면(마지막 말풍선이 답·끝 표시) 그 턴을 연 사용자 기록 id, 아니면 null.
 * 새 `working` 이 발행된 순간 이 값이 있으면 그 턴은 이번 작업이 아니다 — 새 사용자 기록이 올 때까지 경과를 그리지 않는다.
 */
export function endedTurnPrompt(items: readonly TalkItem[]): number | null {
  const last = items.at(-1)
  if (last === undefined || (last.kind !== 'reply' && last.kind !== 'note')) return null
  const first = currentTurn(items)[0]
  return first?.kind === 'prompt' ? first.id : null
}

/** S5 — 지금 턴에서 결과 없는 도구 호출(마지막 것). 질문(AskUserQuestion)은 도구 말풍선이 아니라 질문 말풍선이라 여기 없다. */
export function runningTool(items: readonly TalkItem[]): TalkTool | null {
  const turn = currentTurn(items)
  for (let index = turn.length - 1; index >= 0; index -= 1) {
    const item = turn[index]!
    if (item.kind !== 'tools') continue
    const running = [...item.tools].reverse().find((tool) => tool.status === 'running')
    if (running !== undefined) return running
  }
  return null
}

/** S1 — 기록에 짝 없는 질문(가장 늦은 것). 답(`tool_result`)·턴 중단이 기록되면 `pending` 이 아니게 되어 사라진다. */
export function openQuestion(items: readonly TalkItem[]): Extract<TalkItem, { kind: 'question' }> | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!
    if (item.kind === 'question') return item.state === 'pending' ? item : null
  }
  return null
}

export type TurnMark = { kind: 'done'; seconds: number | null } | { kind: 'interrupted' }

/**
 * 턴 끝 표지(C1⑤) — 사용자 말풍선마다 그 턴의 마지막 말풍선 뒤에 「완료 · N초」. 초 = 그 턴 마지막 기록 시각 − 사용자 기록 시각(둘 다 기록 자기 시각,
 * 하나라도 없으면 초 없이 「완료」). 중단 기록이 있는 턴은 「중단됨」. 지금 작업 중(`live`)이면 마지막 턴은 아직 끝나지 않았다 — 표지 없음.
 * 돌려주는 키 = 표지를 붙일 말풍선 id.
 */
export function turnMarks(input: { items: readonly TalkItem[]; live: boolean }): Map<number, TurnMark> {
  const marks = new Map<number, TurnMark>()
  const { items } = input
  const starts = items.map((item, index) => (item.kind === 'prompt' ? index : -1)).filter((index) => index >= 0)
  starts.forEach((start, order) => {
    const end = (starts[order + 1] ?? items.length) - 1
    const last = order === starts.length - 1
    if (end <= start || (last && input.live)) return
    const turn = items.slice(start, end + 1)
    const tail = turn[turn.length - 1]!
    if (turn.some((item) => item.kind === 'note' && item.note === 'interrupted')) {
      marks.set(tail.id, { kind: 'interrupted' })
      return
    }
    const begin = turn[0]!.at
    const finish = [...turn].reverse().find((item) => item.at !== null)?.at ?? null
    marks.set(tail.id, { kind: 'done', seconds: begin === null || finish === null || finish < begin ? null : Math.round((finish - begin) / 1000) })
  })
  return marks
}

/**
 * CORR-52 C2 — 「중단됨」 은 중단된 턴당 한 줄. 중단 기록 말풍선(`note` interrupted)도 「중단됨」 을 그리므로, 그 턴에 끝 표지(`turnMarks` 의 interrupted)가
 * 붙으면 말풍선 쪽 글은 숨긴다(표지가 그 줄이다). 표지가 아직 없는 턴(지금 작업 중인 마지막 턴)은 말풍선이 그대로 그린다. 돌려주는 값 = 숨길 말풍선 id.
 */
export function coveredInterrupts(input: { items: readonly TalkItem[]; marks: ReadonlyMap<number, TurnMark> }): Set<number> {
  const covered = new Set<number>()
  let pending: number[] = []
  for (const item of input.items) {
    if (item.kind === 'prompt') pending = []
    if (item.kind === 'note' && item.note === 'interrupted') pending.push(item.id)
    if (input.marks.get(item.id)?.kind === 'interrupted') {
      for (const id of pending) covered.add(id)
      pending = []
    }
  }
  return covered
}

// --- 막힘 유예 (CORR-52 T2·T3) ---------------------------------------------------------------------------

/**
 * herdr `blocked` 발행이 Claude 의 질문 기록·사유보다 먼저 온다(CORR-51 F1 — 묶음 재확인 실측 간격 약 1초). 그 짧은 창 동안 「확인 중」 안내·
 * 「터미널에서 답하세요」 카드·행 「막힘」 을 보이지 않는다(입력 잠금은 바로 — CORR-51 S2). 유예의 시작은 그 `blocked` 발행 **자신의 시각**
 * (`agentState.observedAt` — coding.md 셋째 줄) — 렌더·마운트 시각으로 메우지 않는다. 값 근거는 worklog(재확인 1초 표본으로 본 창 (0, 2.0s) + 기록 꼬리 폴링 250ms 에 여유).
 */
export const BLOCKED_GRACE_MS = 3000

/**
 * 그 pane 의 막힘 유예가 끝나는 시각 — `blocked` 가 아니면 null. 지났는지는 `inBlockedGrace` 로 본다. 대화 화면(T2)·행 점(T3)이 이 함수 하나를 쓴다.
 * r2 R2-02(·r1 R1-03) — 이력이 비면(처음 본 pane·앱 재기동 뒤) `observedAt` 은 그 발행 자신의 시각이 아니라 처음 본 시각이다 — 판정하지 않는다(유예 없음, coding.md 셋째 줄).
 */
export function blockedGraceEnd(pane: { agentStatus: string; agentState: { observedAt: number; history: readonly unknown[] } }): number | null {
  return pane.agentStatus === 'blocked' && pane.agentState.history.length > 0 ? pane.agentState.observedAt + BLOCKED_GRACE_MS : null
}

/** 지금 유예 안인가 — 끝 전이고, 남은 시간이 유예 값 이하(r1 R1-04 상한 — 시계가 뒤로 갔거나 발행 시각이 미래면 유예가 아니다). */
export function inBlockedGrace(input: { end: number | null; now: number }): boolean {
  return input.end !== null && input.now < input.end && input.end - input.now <= BLOCKED_GRACE_MS
}

export const formatElapsed = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/** 도구 접힌 한 줄 — 마지막 도구 이름·대상, 둘 이상이면 개수. */
export function toolSummary(item: Extract<TalkItem, { kind: 'tools' }>): string {
  const last = item.tools[item.tools.length - 1]
  const head = last === undefined ? '도구' : [last.name ?? '도구', last.target].filter((part): part is string => part !== null && part.length > 0).join(' ')
  return item.count > 1 ? `${head} · 도구 ${item.count}개` : head
}

export const TOOL_STATUS_LABEL: Record<TalkTool['status'], string> = { running: '진행 중', ok: '완료', error: '오류', unknown: '결과 모름' }

// --- 입력창 키 -----------------------------------------------------------------------------------------

/** C2① — Enter 보내기 · ⇧Enter 줄바꿈 · IME 조합 중 Enter 는 아무것도 하지 않는다(조합 확정 Enter — 한글). */
export function composerKey(event: { key: string; shiftKey: boolean; isComposing: boolean; keyCode: number }): 'send' | 'newline' | 'none' {
  if (event.key !== 'Enter') return 'none'
  if (event.isComposing || event.keyCode === 229) return 'none'
  return event.shiftKey ? 'newline' : 'send'
}

// --- 대화별 보관 ---------------------------------------------------------------------------------------

/** S8 — 받아들여진 보낸 글(대기·넣는 중). 기록에 들어간 것이 확인되거나(들어감) 끝나면(실패·취소·확인 못 함) 빠진다. */
export type PendingSend = { requestId: string; text: string; state: TalkInputState['state']; wait: TalkInputState['wait'] }

type Request = { tabId: string; op: 'send' | 'answer' | 'stop'; text: string | null; question: number | null }

/** 실패 사유 → 안내. 모르는 사유는 사유 글을 덧붙인다. */
export function failureNotice(input: { op: 'send' | 'answer' | 'stop'; state: TalkInputState['state']; reason: string | null }): string | null {
  const { op, state, reason } = input
  if (state === 'delivered' || state === 'stopped' || state === 'cancelled') return null
  if (state === 'unconfirmed') return op === 'send' ? '보냈지만 기록에서 확인하지 못했습니다 — 「터미널」 에서 확인하세요' : '넣었지만 기록에서 확인하지 못했습니다 — 「터미널」 에서 확인하세요'
  if (state !== 'failed' && state !== 'unknown') return null
  const what = op === 'send' ? '보내지 못했습니다' : op === 'answer' ? '답을 넣지 못했습니다' : '멈추지 못했습니다'
  switch (reason) {
    case 'mac_input':
      return `${what} — 터미널에 입력이 있었습니다`
    case 'question_closed':
      return op === 'answer' ? '질문이 이미 닫혔습니다' : what
    case 'not_running':
      return '멈출 작업이 없습니다'
    case 'closed':
      return `${what} — 대화가 닫혔습니다`
    default:
      return reason === null ? what : `${what} (${reason})`
  }
}

/** 대화(탭 id)별 초안·모드·대기 글·안내 — 앱 실행 중에만(메모리). 결과 push 는 화면이 없어도 여기서 받는다(S8 — 대화를 옮겨도 남는다). */
export class TalkStore {
  private readonly drafts = new Map<string, string>()
  private readonly modes = new Map<string, TalkMode>()
  private readonly sends = new Map<string, readonly PendingSend[]>()
  private readonly answering = new Map<string, { requestId: string; question: number }>()
  private readonly notices = new Map<string, string>()
  private readonly requests = new Map<string, Request>()
  private readonly listeners = new Set<() => void>()
  private version = 0
  private detach: (() => void) | null = null

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getVersion = (): number => this.version

  /** 결과 push 받기 — 한 번만 붙는다(앱 수명). */
  listen(onInput: (listener: (state: TalkInputState) => void) => () => void): void {
    if (this.detach !== null) return
    this.detach = onInput((state) => this.handle(state))
  }

  draftOf(tabId: string): string {
    return this.drafts.get(tabId) ?? ''
  }

  setDraft(input: { tabId: string; text: string }): void {
    if (this.draftOf(input.tabId) === input.text) return
    if (input.text.length === 0) this.drafts.delete(input.tabId)
    else this.drafts.set(input.tabId, input.text)
    this.bump()
  }

  /** S10 — 기본은 대화. */
  modeOf(tabId: string): TalkMode {
    return this.modes.get(tabId) ?? 'chat'
  }

  setMode(input: { tabId: string; mode: TalkMode }): void {
    if (this.modeOf(input.tabId) === input.mode) return
    this.modes.set(input.tabId, input.mode)
    this.bump()
  }

  sendsOf(tabId: string): readonly PendingSend[] {
    return this.sends.get(tabId) ?? []
  }

  /** S3 — 그 대화에서 보내는 중인 질문 답(질문 말풍선 id). */
  answeringOf(tabId: string): { requestId: string; question: number } | null {
    return this.answering.get(tabId) ?? null
  }

  noticeOf(tabId: string): string | null {
    return this.notices.get(tabId) ?? null
  }

  setNotice(input: { tabId: string; text: string | null }): void {
    if (input.text === null) this.notices.delete(input.tabId)
    else this.notices.set(input.tabId, input.text)
    this.bump()
  }

  /** 보내기가 받아들여졌다(S9 초안 비움 · S8 대기 글). 거절이면 부르지 않는다 — 초안은 그대로다. */
  accepted(input: { tabId: string; requestId: string; op: 'send' | 'answer' | 'stop'; text: string | null; question: number | null }): void {
    this.requests.set(input.requestId, { tabId: input.tabId, op: input.op, text: input.text, question: input.question })
    if (input.op === 'send' && input.text !== null) {
      // 보내는 사이 이어 쓴 글은 지우지 않는다 — 보낸 글 그대로일 때만 비운다.
      if (this.draftOf(input.tabId) === input.text) this.drafts.delete(input.tabId)
      this.sends.set(input.tabId, [...this.sendsOf(input.tabId), { requestId: input.requestId, text: input.text, state: 'queued', wait: null }])
    }
    if (input.op === 'answer' && input.question !== null) this.answering.set(input.tabId, { requestId: input.requestId, question: input.question })
    this.notices.delete(input.tabId)
    this.bump()
  }

  /** 결과 하나 — 그 요청을 낸 대화에만 적용한다(대화를 옮겼어도 그 대화 보관에 남는다). 모르는 요청 id 는 버린다. */
  handle(state: TalkInputState): void {
    const request = this.requests.get(state.requestId)
    if (request === undefined) return
    const { tabId } = request
    const final = TALK_FINAL.has(state.state)
    if (request.op === 'send') {
      const list = this.sendsOf(tabId)
      const next = final ? list.filter((send) => send.requestId !== state.requestId) : list.map((send) => (send.requestId === state.requestId ? { ...send, state: state.state, wait: state.wait } : send))
      this.sends.set(tabId, next)
      // S9 — 못 넣은 글은 초안으로 되돌린다(잃지 않음). 그 사이 쓴 초안이 있으면 뒤에 잇는다.
      if (final && (state.state === 'failed' || state.state === 'cancelled' || state.state === 'unknown') && request.text !== null) {
        const draft = this.draftOf(tabId)
        this.drafts.set(tabId, draft.length === 0 ? request.text : `${request.text}\n${draft}`)
      }
    }
    if (request.op === 'answer' && final && this.answering.get(tabId)?.requestId === state.requestId) this.answering.delete(tabId)
    if (final) {
      this.requests.delete(state.requestId)
      const notice = failureNotice({ op: request.op, state: state.state, reason: state.reason })
      if (notice !== null) this.notices.set(tabId, notice)
    }
    this.bump()
  }

  private bump(): void {
    this.version += 1
    for (const listener of [...this.listeners]) listener()
  }
}

export const talkStore = new TalkStore()

/** 요청 id — main 의 `isRequestId`(영숫자·`_`·`-` 64자 이하)에 맞춘다. */
export function newRequestId(prefix: string): string {
  const random = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID().replace(/-/g, '') : Math.random().toString(36).slice(2)
  return `${prefix}_${random}`.slice(0, 64)
}
