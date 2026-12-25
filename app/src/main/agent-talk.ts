// 개인 에이전트 대화 화면의 main 쪽 (CORR-51) — 폰 대화 부품(`mobile/chat.ts` `ChatHub` · `mobile/input.ts` `InputHub`)의 **데스크톱 인스턴스**.
//
// · 다시 만들지 않는다: 기록 꼬리 읽기·말풍선 만들기·이어 가기 따라가기는 `ChatHub`, 보내기(조용해질 때까지 기다렸다 넣음 · 기록 대조 1건)·
//   질문 답(`answerGroups` 키 + 활성 질문 화면 대조 + revision 울타리)·멈추기(`stopTurn`)는 `InputHub` 그대로다.
//   허브에 더한 것은 채널 찾기 주입(`channelOf`) 하나 — 폰 허브는 주지 않아 폰 목록·프로토콜·입력 동작이 그대로다(B9).
// · 채널 = **에이전트 탭의 pane**(`agentHomes[].workspace` 안). 레포 pane·없는 pane 은 열지도 쓰지도 않는다 — 렌더러 pane id 를 그대로 믿지 않고
//   요청마다 지금 상태에서 다시 찾는다(C10). 기록 파일 경로·세션 id 는 렌더러로 나가지 않는다.
// · 폴더 신뢰 창(C6): 기록이 없는 단계(세션 시작 전)라 **화면**에서만 판별한다 — 맨 아래 선택 상자에 `No, exit` 와
//   `Yes, I trust this folder` 가 함께 있음(제목·`blockedReason` 에 기대지 않는다). 「신뢰하고 시작」 = ↓ → 화면을 다시 읽어 선택 표시가
//   `Yes, I trust this folder` 줄에 있을 때만 Enter(learnings harness LIFE-710). corral 은 `~/.claude.json` 을 쓰지 않는다 — 키만 그 터미널로.
// · electron 을 모른다 — 상태·백엔드·push·로그를 주입받는다(시험이 가짜 백엔드로 돈다).
import path from 'node:path'
import { normalizeBody } from '../runtime/terminal/agent.js'
import { isSlashCommand, readTalkFrame, readTalkInputState, readTalkSendTrace, TALK_FINAL, TALK_TEXT_MAX, type TalkEvent, type TalkInputState, type TalkOpenResult, type SkipResult, type TalkRequestResult, type TrustChoice, type TrustResult, type TrustScreen } from '../shared/agent-talk.js'
import { isRequestId } from '../shared/diff-notes.js'
import { isRecord } from '../shared/json.js'
import type { AgentHomeRow, PaneRow } from '../shared/types.js'
import { isInsideHome } from './agent-home.js'
import { ChatHub, chatFileOf, questionSource, type ChatHubDeps, type ChatSubscription } from './mobile/chat.js'
import { InputHub, type ChannelLookup, type InputBackend, type InputHubDeps } from './mobile/input.js'
import { inputFileDeps } from './mobile/input-files.js'
import { KEY, screenPlain } from './mobile/keys.js'
import type { ListInput, MobileWaitKind } from './mobile/list.js'
import { resolveTranscriptFile } from './transcript.js'

/** 허브 안 기기 이름 — 데스크톱 대화 요청은 전부 이 이름 하나로 묶는다. */
export const TALK_DEVICE = 'desktop-agent'
/** 신뢰 창 ↓ 뒤 다시 읽기까지(질문 답 키 간격과 같은 값 — Z1 실측 300~500 ms). */
export const TRUST_STEP_MS = 350
/** 렌더러 하나가 동시에 드는 구독 상한 — 보는 대화 하나면 충분하다(넘으면 오래된 것부터 닫는다). */
const SUBS_MAX = 4

/** 대화가 보는 상태 — 에이전트 집 행과 홈(경로 가림). */
export type TalkState = { agentHomes: readonly AgentHomeRow[]; home: string }

/** 에이전트 탭의 pane 과 그 집 — 없으면 null(레포 pane·없는 pane). */
export function agentPaneOf(input: { state: TalkState; paneId: string }): { pane: PaneRow; home: string } | null {
  for (const row of input.state.agentHomes) {
    for (const tab of row.workspace?.tabs ?? []) {
      const pane = tab.panes.find((entry) => entry.paneId === input.paneId)
      if (pane !== undefined) return { pane, home: row.home }
    }
  }
  return null
}

/** 대기 종류 — 폰 목록 `waitingOf` 와 같은 나눔(질문·권한·로그인·그 밖). 중단 허용 판정(`stopAllowed`)에만 쓴다. */
function waitingOf(pane: PaneRow): MobileWaitKind | null {
  if (pane.agentStatus !== 'blocked') return null
  const reason = pane.agentState.blockedReason
  if (reason === 'permission') return 'approval'
  if (reason === 'question' || (pane.digest.pendingQuestions?.length ?? 0) > 0) return 'question'
  return reason === 'login' ? 'login' : 'other'
}

/** 채널 id(pane id) → 살아 있는 Claude 채널. 에이전트 탭의 pane 이 아니면 `not_listed`, 세션 참조가 아직 없으면 `no_session`(기동 직후·trust 창). */
export function agentTalkChannel(input: { state: TalkState | null; channelId: string }): ChannelLookup {
  if (input.state === null) return { ok: false, reason: 'not_ready' }
  const found = agentPaneOf({ state: input.state, paneId: input.channelId })
  if (found === null || found.pane.agent !== 'claude') return { ok: false, reason: 'not_listed' }
  const session = found.pane.agentSession
  if (session === null) return { ok: false, reason: 'no_session' }
  return { ok: true, channel: { agent: 'claude', status: 'live', session, place: { worktree: found.home, home: input.state.home } }, kind: 'claude', waiting: waitingOf(found.pane) }
}

const TRUST_EXIT = 'No, exit'
const TRUST_YES = 'Yes, I trust this folder'
const TRUST_OPTION = /^\s*(❯\s*)?(?:\d+\.\s+)?(No, exit|Yes, I trust this folder)\s*$/

/**
 * Claude 폴더 신뢰 창 판별(C6①) — 보이는 화면(ANSI)의 **맨 아래 선택 상자**에 `No, exit` 와 `Yes, I trust this folder` 두 줄이 붙어 있다
 * (2.1.296 실측 화면 — 번호가 붙은 판도 받는다). 그 아래는 안내 줄 둘까지만. 제목 문구는 판마다 달라 보지 않는다.
 */
export function readTrustScreen(screen: string): TrustScreen {
  const lines = screenPlain(screen).split('\n').map((line) => line.replace(/\s+$/, ''))
  const nonBlank = lines.map((line, index) => ({ line, index })).filter((entry) => entry.line.trim().length > 0)
  let last = -1
  for (let index = nonBlank.length - 1; index >= 0; index -= 1) {
    if (TRUST_OPTION.test(nonBlank[index]!.line)) {
      last = index
      break
    }
  }
  if (last < 1 || nonBlank.length - 1 - last > 2) return { kind: 'none' }
  const pair = [nonBlank[last - 1]!.line, nonBlank[last]!.line].map((line) => TRUST_OPTION.exec(line))
  const [first, second] = pair
  if (first === null || first === undefined || second === null || second === undefined) return { kind: 'none' }
  const labels = new Set([first[2], second[2]])
  if (!labels.has(TRUST_EXIT) || !labels.has(TRUST_YES)) return { kind: 'none' }
  const marked = pair.filter((match) => match !== null && match !== undefined && match[1] !== undefined)
  const selected = marked.length === 1 ? (marked[0]![2] === TRUST_YES ? 'trust' : 'exit') : null
  return { kind: 'trust', selected }
}

export type AgentTalkDeps = {
  /** 에이전트 집 행·홈 — 마지막으로 낸 상태. 아직 없으면 null. */
  state: () => TalkState | null
  /** 허브 목록 재료(폰과 같은 마지막 상태) — 허브가 「목록 연결」 여부만 본다. */
  read: () => ListInput | null
  backend: () => InputBackend | null
  pushEvent: (event: TalkEvent) => void
  pushInput: (state: TalkInputState) => void
  log: (tag: string, fields?: Record<string, unknown>) => void
  /** Finder 에서 보이기 — 파일 링크(C1④). */
  reveal: (file: string) => void
  exists: (file: string) => boolean
  sleep?: (ms: number) => Promise<void>
  /** 시험이 기록 찾기·시간을 꽂는다. */
  chat?: Partial<Omit<ChatHubDeps, 'read' | 'log' | 'channelOf'>>
  hub?: Partial<Omit<InputHubDeps, 'read' | 'backend' | 'log' | 'channelOf'>>
}

export class AgentTalk {
  private readonly deps: AgentTalkDeps
  readonly chat: ChatHub
  private readonly hub: InputHub
  private readonly subs = new Map<string, ChatSubscription>()
  /** 지금 렌더러가 낸, 아직 끝나지 않은 요청 id. */
  private readonly open = new Set<string>()
  /** 신뢰 키를 보내는 중인 pane — 두 번 누름이 키를 겹치지 않게. */
  private readonly trusting = new Set<string>()

  constructor(deps: AgentTalkDeps) {
    this.deps = deps
    const log = (tag: string, fields?: Record<string, unknown>): void => deps.log(tag.replace(/^mobile\./, 'agent_talk.'), fields)
    const channelOf = ({ channelId }: { list: ListInput; channelId: string }): ChannelLookup => agentTalkChannel({ state: deps.state(), channelId })
    this.chat = new ChatHub({
      read: deps.read,
      log,
      // 기록 찾기는 폰 허브와 같은 함수(`service.ts`).
      resolveFile: ({ session, agent }) => {
        const transcript = resolveTranscriptFile(session)
        return transcript === null ? null : chatFileOf({ agent, transcript })
      },
      ...deps.chat,
      channelOf: (input) => {
        const found = channelOf(input)
        return found.ok ? { ok: true, channel: found.channel } : { ok: false, reason: found.reason === 'closed' ? 'not_listed' : found.reason }
      },
    })
    this.hub = new InputHub({
      read: deps.read,
      backend: deps.backend,
      log,
      ...inputFileDeps(),
      ...questionSource(this.chat),
      ...deps.hub,
      channelOf,
    })
    this.hub.attach({
      device: TALK_DEVICE,
      sink: (text) => {
        const state = readTalkInputState(parse(text))
        // 지금 렌더러가 낸 요청의 결과만 보낸다 — 렌더러가 바뀐 뒤 끝난 옛 요청의 결과는 버린다.
        if (state === null || !this.open.has(state.requestId)) return
        if (TALK_FINAL.has(state.state)) this.open.delete(state.requestId)
        deps.pushInput(state)
      },
    })
  }

  /** main 상태가 바뀌었다 — 열린 대화의 세션이 바뀌었을 수 있다(이어 가기·`/clear`). 구독이 없으면 아무 일도 안 한다. */
  changed(): void {
    this.chat.changed()
  }

  /** 대화 구독 — `subId` 는 렌더러가 만든다(첫 페이지가 응답보다 먼저 올 수 있어 렌더러가 미리 안다). 에이전트 탭 pane 이 아니면 거절(C10). */
  subscribe(input: unknown): TalkOpenResult {
    const subId = field(input, 'subId')
    const paneId = field(input, 'paneId')
    if (!isRequestId(subId) || typeof paneId !== 'string') return { ok: false, reason: 'not_agent_pane' }
    const state = this.deps.state()
    if (state === null) return { ok: false, reason: 'not_ready' }
    if (agentPaneOf({ state, paneId }) === null) return { ok: false, reason: 'not_agent_pane' }
    this.subs.get(subId)?.close()
    while (this.subs.size >= SUBS_MAX) {
      const oldest = this.subs.keys().next().value
      if (oldest === undefined) break
      this.unsubscribe({ subId: oldest })
    }
    const sub = this.chat.subscribe({
      channelId: paneId,
      resume: null,
      sink: (text) => {
        const frame = readTalkFrame(parse(text))
        if (frame !== null) this.deps.pushEvent({ subId, frame })
      },
    })
    this.subs.set(subId, sub)
    this.deps.log('agent_talk.subscribe', { subs: this.subs.size })
    return { ok: true, subId }
  }

  /** 구독 끝 — 대화 화면을 닫거나 다른 대화로 옮김. 마지막 구독이면 꼬리 읽기가 멈춘다(`ChatHub` 유예 뒤 판독자 버림). */
  unsubscribe(input: unknown): void {
    const subId = field(input, 'subId')
    if (typeof subId !== 'string') return
    const sub = this.subs.get(subId)
    if (sub === undefined) return
    this.subs.delete(subId)
    sub.close()
  }

  subscriptionCount(): number {
    return this.subs.size
  }

  /** 렌더러가 바뀌었다(다시 불러오기·죽음·창 닫힘) — 구독을 다 닫고, 대기 중 보내기는 취소한다(사용자 모르게 나중에 들어가는 쓰기 0). */
  rendererGone(reason: string): void {
    for (const subId of [...this.subs.keys()]) this.unsubscribe({ subId })
    const ids = [...this.open]
    this.open.clear()
    for (const id of ids) this.hub.cancel({ device: TALK_DEVICE, id })
    if (ids.length > 0) this.deps.log('agent_talk.renderer_gone', { reason, open: ids.length })
  }

  /** 보내기 접수(C2) — 거절이면 아무것도 쓰지 않는다. 받으면 결과는 `pushInput`(대기·넣는 중·들어감·확인 못 함·실패). */
  send(input: unknown): TalkRequestResult {
    const requestId = field(input, 'requestId')
    const paneId = field(input, 'paneId')
    const text = field(input, 'text')
    if (!isRequestId(requestId) || typeof paneId !== 'string' || typeof text !== 'string') return this.refuse('bad_input')
    if (Buffer.byteLength(text) > TALK_TEXT_MAX) return this.refuse('too_large')
    if (normalizeBody(text).length === 0) return this.refuse('empty')
    // 슬래시 명령은 보내지 않는다 — 렌더러가 이미 거르지만 main 도 다시 본다(C2④).
    if (isSlashCommand(text)) return this.refuse('slash')
    const target = this.target(paneId)
    if (target !== null) return this.refuse(target)
    this.open.add(requestId)
    this.deps.log('agent_talk.send', { bytes: Buffer.byteLength(text) })
    this.hub.send({ device: TALK_DEVICE, id: requestId, channel: paneId, text })
    return { ok: true }
  }

  /**
   * CORR-52 C8 — 입력창 Enter 보내기 시도의 진단 기록을 main 로그에 한 줄로. 닫힌 목록 밖이면 버린다. 글 내용은 받지도 남기지도 않는다(길이만).
   * 첫 보내기가 앱에 안 닿은 관찰(묶음 재확인 r2-send-1)이 다시 보이면 끊긴 곳(키 갈래·IPC 결과)이 로그에 남게 하는 것이다.
   */
  trace(input: unknown): void {
    const trace = readTalkSendTrace(input)
    // r1 R1-05 — 지금 에이전트 대화 pane 의 id 일 때만 — 임의 문자열이 로그로 들어가는 통로를 두지 않는다.
    const state = this.deps.state()
    if (trace === null || state === null || agentPaneOf({ state, paneId: trace.paneId }) === null) return
    if (trace.step === 'key') this.deps.log('agent_talk.send_key', { paneId: trace.paneId, branch: trace.branch, length: trace.length })
    else this.deps.log('agent_talk.send_result', { paneId: trace.paneId, outcome: trace.outcome, reason: trace.reason })
  }

  /** 질문 답(C4③) — 폰 `question.answer` 와 같은 경로. 데스크톱은 키를 만들지 않는다 — 고른 번호·직접 입력 글만 넘긴다. */
  answer(input: unknown): TalkRequestResult {
    const requestId = field(input, 'requestId')
    const paneId = field(input, 'paneId')
    const question = field(input, 'question')
    const call = field(input, 'call')
    const digest = field(input, 'digest')
    const answers = readAnswers(field(input, 'answers'))
    if (!isRequestId(requestId) || typeof paneId !== 'string' || typeof question !== 'number' || (call !== null && typeof call !== 'string') || typeof digest !== 'string' || answers === null) return this.refuse('bad_input')
    const target = this.target(paneId)
    if (target !== null) return this.refuse(target)
    this.open.add(requestId)
    this.hub.answer({ device: TALK_DEVICE, id: requestId, channel: paneId, question, call, digest, answers })
    return { ok: true }
  }

  /** 멈추기·질문 건너뛰기(C3②·C4④) — 폰 `stopTurn` 경로로 Claude 중단 키(Esc) 1회. */
  stop(input: unknown): TalkRequestResult {
    const requestId = field(input, 'requestId')
    const paneId = field(input, 'paneId')
    if (!isRequestId(requestId) || typeof paneId !== 'string') return this.refuse('bad_input')
    const target = this.target(paneId)
    if (target !== null) return this.refuse(target)
    this.open.add(requestId)
    this.hub.stopTurn({ device: TALK_DEVICE, id: requestId, channel: paneId })
    return { ok: true }
  }

  /**
   * 질문 건너뛰기(C4④ — r1 G3). 멈추기(`stopTurn`)와 길을 나눈다: 카드는 기록(S1)으로 서는데 멈추기 허용은 herdr 사유·digest 로 정해져
   * 두 원천이 어긋나면 `stop_hidden`(사유 `unknown` 실측 — F9·agent-dot.ts) 이거나 턴 중단이 됐다. 여기는 그 pane 이 **지금 막혔고
   * 화면에 Claude 질문 상자가 떠 있을 때만** Esc 1회(질문 취소)를 보낸다 — 작업 중이면 키 0(`not_waiting`, 턴을 끊지 않는다).
   * 카드는 기록에 취소가 적히면 S1 규칙대로 지워진다.
   */
  async skip(input: unknown): Promise<SkipResult> {
    const paneId = field(input, 'paneId')
    if (typeof paneId !== 'string') return { ok: false, reason: 'bad_input' }
    const target = this.target(paneId)
    if (target !== null) return { ok: false, reason: target }
    // r2 R2-1·R2-2 — 허브 안에서(채널별 `busy` 직렬화 · 자기 쓰기 사슬) 돈다. R2-6 — Claude 채널이 아니면 허브가 `not_listed`.
    const result = await this.hub.skipQuestion({ channel: paneId })
    if (result.ok) return this.skipped({ ok: true })
    switch (result.reason) {
      case 'not_listed':
        return this.skipped({ ok: false, reason: 'not_agent_pane' })
      case 'no_session':
      case 'closed':
        return this.skipped({ ok: false, reason: 'not_ready' })
      case 'unknown':
        return this.skipped({ ok: false, reason: 'refused' })
      default:
        return this.skipped({ ok: false, reason: result.reason })
    }
  }

  private skipped(result: SkipResult): SkipResult {
    this.deps.log('agent_talk.skip', { result: result.ok ? 'ok' : result.reason })
    return result
  }

  /** 대기 중 보내기 취소 — 넣기 시작 전(`queued`)만. */
  cancel(input: unknown): void {
    const requestId = field(input, 'requestId')
    if (isRequestId(requestId)) this.hub.cancel({ device: TALK_DEVICE, id: requestId })
  }

  /** 그 pane 화면이 신뢰 창인가(S6) — 렌더러가 상태 발행마다 다시 묻는다. 에이전트 탭 pane 이 아니거나 못 읽으면 `none`. */
  async screen(input: unknown): Promise<TrustScreen> {
    const paneId = field(input, 'paneId')
    const state = this.deps.state()
    if (typeof paneId !== 'string' || state === null || agentPaneOf({ state, paneId }) === null) return { kind: 'none' }
    const backend = this.deps.backend()
    if (backend === null) return { kind: 'none' }
    const pane = await backend.locate(paneId)
    if (pane === null) return { kind: 'none' }
    const read = await backend.screen(pane)
    return readTrustScreen(read.text)
  }

  /** 신뢰 카드(C6③④) — 키는 처음 고른 pane 에만 간다. `~/.claude.json` 은 건드리지 않는다(Claude 가 수락을 스스로 적는다). */
  async trust(input: unknown): Promise<TrustResult> {
    const paneId = field(input, 'paneId')
    const choice = field(input, 'choice')
    if (typeof paneId !== 'string' || (choice !== 'trust' && choice !== 'exit')) return { ok: false, reason: 'bad_input' }
    const state = this.deps.state()
    if (state === null) return { ok: false, reason: 'not_ready' }
    if (agentPaneOf({ state, paneId }) === null) return { ok: false, reason: 'not_agent_pane' }
    if (this.trusting.has(paneId)) return { ok: false, reason: 'refused' }
    this.trusting.add(paneId)
    try {
      const result = await this.trustKeys({ paneId, choice })
      this.deps.log('agent_talk.trust', { choice, result: result.ok ? 'ok' : result.reason })
      return result
    } finally {
      this.trusting.delete(paneId)
    }
  }

  private async trustKeys(input: { paneId: string; choice: TrustChoice }): Promise<TrustResult> {
    const backend = this.deps.backend()
    if (backend === null) return { ok: false, reason: 'not_ready' }
    const pane = await backend.locate(input.paneId)
    if (pane === null) return { ok: false, reason: 'not_ready' }
    const sendKey = async (key: string): Promise<boolean> => {
      // 키마다 지금 상태를 다시 본다 — 신뢰 창이 그 사이 치워졌으면(사람이 터미널에서) 보내지 않는다. guard 가 seq 를 비교한다.
      const observed = await backend.observe(pane)
      if (observed.status !== 'blocked') return false
      const sent = await backend.send(pane, { text: key, seq: observed.seq, inputRevision: null, anyInputRevision: null })
      return sent.kind === 'sent'
    }
    const first = readTrustScreen((await backend.screen(pane)).text)
    if (first.kind !== 'trust') return { ok: false, reason: 'not_trust' }
    if (input.choice === 'exit') {
      // 선택 표시가 `No, exit` 면 Enter, 아니면 Esc(같은 뜻 — F5 실측). 어느 쪽이든 그 pane 의 claude 가 끝난다.
      return (await sendKey(first.selected === 'exit' ? KEY.enter : KEY.esc)) ? { ok: true } : { ok: false, reason: 'refused' }
    }
    if (first.selected !== 'trust') {
      if (!(await sendKey(KEY.down))) return { ok: false, reason: 'refused' }
      await (this.deps.sleep ?? defaultSleep)(TRUST_STEP_MS)
    }
    // 갈래와 무관하게 **Enter 직전에 다시 읽은 화면**이 Yes 일 때만 Enter(r1 G2) — ↓ 유실·첫 판독 오인이면 기본 `No, exit` 가
    // 골라져 pane 이 꺼진다(LIFE-710). 선택 표시가 Yes 줄이 아니면 키를 더 보내지 않는다.
    const again = readTrustScreen((await backend.screen(pane)).text)
    if (again.kind !== 'trust' || again.selected !== 'trust') return { ok: false, reason: 'not_selected' }
    return (await sendKey(KEY.enter)) ? { ok: true } : { ok: false, reason: 'refused' }
  }

  /**
   * 답 속 파일 링크(C1④) — 그 대화 집 기준 경로를 Finder 에서 보인다. 집 밖·없는 파일은 거절(아무것도 열지 않는다).
   * 경로는 말풍선에 보인 모양 그대로 받는다: 집 안 상대경로(가림 규칙이 집을 지운 것) · `~/…` · 절대경로.
   */
  reveal(input: unknown): { ok: boolean } {
    const paneId = field(input, 'paneId')
    const shown = field(input, 'path')
    const state = this.deps.state()
    if (typeof paneId !== 'string' || typeof shown !== 'string' || shown.length === 0 || shown.length > 1024 || state === null) return { ok: false }
    const found = agentPaneOf({ state, paneId })
    if (found === null) return { ok: false }
    const file = path.resolve(shown.startsWith('~/') ? path.join(state.home, shown.slice(2)) : path.isAbsolute(shown) ? shown : path.join(found.home, shown))
    if (!isInsideHome({ cwd: file, homes: [found.home] }) || !this.deps.exists(file)) return { ok: false }
    this.deps.reveal(file)
    return { ok: true }
  }

  /** 요청 대상 — 에이전트 탭의 pane 인가. 세션 참조가 아직 없어도(기동 직후) 받고 허브가 기다리게 둔다. */
  private target(paneId: string): 'not_agent_pane' | 'not_ready' | null {
    const state = this.deps.state()
    if (state === null) return 'not_ready'
    return agentPaneOf({ state, paneId }) === null ? 'not_agent_pane' : null
  }

  private refuse(reason: Exclude<TalkRequestResult, { ok: true }>['reason']): TalkRequestResult {
    this.deps.log('agent_talk.refused', { reason })
    return { ok: false, reason }
  }
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function parse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function field(input: unknown, name: string): unknown {
  return isRecord(input) && name in input ? input[name] : undefined
}

function readAnswers(value: unknown): { choices: number[]; other: string | null }[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 10) return null
  const out: { choices: number[]; other: string | null }[] = []
  for (const entry of value) {
    if (!isRecord(entry) || !Array.isArray(entry.choices) || entry.choices.length > 20) return null
    const choices = entry.choices.filter((choice): choice is number => typeof choice === 'number' && Number.isInteger(choice))
    if (choices.length !== entry.choices.length) return null
    if (entry.other !== null && typeof entry.other !== 'string') return null
    out.push({ choices, other: entry.other })
  }
  return out
}
