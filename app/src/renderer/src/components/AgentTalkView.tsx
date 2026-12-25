// 개인 에이전트 대화 화면 — [대화] 모드 (CORR-51 본문 1~5, 시안 `CORR-36-personal-agent/raw/design-chat/` Main·Working·Question·Trust).
//
// 표시는 전부 **그 대화(탭 id + pane id)** 에 묶인다(C8) — 기록은 `useAgentTalk` 가 지금 pane 의 구독 것만, 초안·대기 글·안내는 `talkStore` 의 그 탭 칸만.
// 상태 표 행(S1~S10)의 세우고·지우는 규칙은 `../agent-talk.ts` 머리 주석. 이 파일은 그 판정을 그리고, 입력(보내기·답·멈추기·신뢰 키)을 main 에 청한다.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { answerableQuestion, isSlashCommand, TALK_TEXT_MAX, type SendKeyBranch, type TalkItem, type TalkSendTrace, type TrustChoice, type TrustScreen } from '../../../shared/agent-talk.js'
import type { PaneRow } from '../../../shared/types.js'
import { blockedGraceEnd, composerKey, inBlockedGrace, coveredInterrupts, currentTurn, endedTurnPrompt, formatElapsed, newRequestId, openQuestion, runningTool, talkStore, toolSummary, TOOL_STATUS_LABEL, turnMarks, turnStartAt, type TalkStore, type TurnMark } from '../agent-talk.js'
import { useAgentTalk } from '../hooks/useAgentTalk.js'
import { useGraceClock } from '../hooks/useGraceClock.js'
import { MarkdownView } from './MarkdownView.js'

export const TALK_TEXT = {
  placeholder: '메시지 보내기…',
  hint: 'Enter 보내기 · ⇧Enter 줄바꿈 · 슬래시 명령은 「터미널」 에서',
  workingHint: '작업 중에 보내면 이번 답이 끝난 뒤 이어서 전해진다',
  questionLock: '위 질문에 먼저 답하세요',
  questionHint: '↑↓ 고르기 · Enter 답하기 · Esc 건너뛰기 — 폰에서 답해도 같은 질문이 닫힌다',
  trustLock: '폴더를 신뢰하면 대화를 시작할 수 있어요',
  terminalLock: '「터미널」 에서 답하세요',
  slash: '슬래시 명령은 「터미널」 에서 보내세요 — 대화 입력창은 보내지 않습니다',
  badPath: '열 수 없는 경로입니다 — 이 대화 집 안에 있는 파일만 Finder 에서 보입니다',
  checking: '터미널 화면을 확인하는 중이에요…',
  trustHint: '위 카드에서 「신뢰하고 시작」 또는 「나가기」 를 고르세요 — 「터미널」 에서 골라도 됩니다',
  terminalHint: '「터미널」 로 가서 답하세요 — 답하면 여기 입력창이 다시 열립니다',
  checkingHint: '신뢰 창인지 확인하는 동안 잠시 입력을 막아 둡니다',
  trustStuck: '키를 보냈는데 화면이 아직 그대로예요 — 「터미널」 에서 확인하세요',
  /** CORR-52 C7(H7) — 답할 수 있는 질문 카드에만. */
  skipHint: '건너뛰면 Claude 가 이번 답을 멈추고 다음 말을 기다려요',
}

type Props = {
  tabId: string
  pane: PaneRow
  /** 그 대화 집(신뢰 카드에 보인다). */
  home: string
  /** 사용자 홈 — 집 경로를 `~` 로 줄여 보인다. */
  userHome: string
  focusable: boolean
  focusToken: number
  /** [터미널] 로 바꾼다. */
  onTerminal: () => void
  store?: TalkStore
  /** 시험이 시계를 꽂는다. */
  now?: () => number
  /** 막혀 있는 동안 신뢰 창을 다시 읽는 주기(S6) — 시험이 줄인다. */
  trustPollMs?: number
}

/** 막힘 동안 화면 재판독 주기 — 같은 `blocked` 가 다시 발행돼도 `observedAt` 이 안 바뀌어(r1 G1) 발행만으로는 화면 교체를 못 본다. */
export const TRUST_POLL_MS = 1000

/** 세션 참조 → 구독 열쇠 조각(G4 — 세션이 바뀌면 새로 구독해 옛 세션 프레임을 버린다). */
const sessionKeyOf = (pane: PaneRow): string => (pane.agentSession === null ? '' : pane.agentSession.kind === 'id' ? `id:${pane.agentSession.id}` : `path:${pane.agentSession.path}`)

function skipNotice(reason: string): string {
  switch (reason) {
    case 'not_waiting':
      return '질문이 아직 그 터미널에 뜨지 않았어요 — 잠시 뒤 다시 건너뛰세요'
    case 'no_question':
      return '터미널에 질문 상자가 보이지 않아요 — 「터미널」 에서 확인하세요'
    default:
      return `건너뛰지 못했습니다 (${reason})`
  }
}

const noop = (): void => {}

/** CORR-52 C8(r1 R1-06) — 진단 기록 한 줄. 진단은 본 동작을 막지 않는다 — 통로가 던져도 삼킨다. */
function traceSend(input: TalkSendTrace): void {
  try {
    window.corral.agentTalkTrace(input)
  } catch {
    // 기록 실패는 화면·보내기에 닿지 않는다.
  }
}

export function AgentTalkView({ tabId, pane, home, userHome, focusable, focusToken, onTerminal, store = talkStore, now = Date.now, trustPollMs = TRUST_POLL_MS }: Props): React.JSX.Element {
  const paneId = pane.paneId
  const feed = useAgentTalk({ paneId, session: sessionKeyOf(pane) })
  useSyncExternalStore(store.subscribe, store.getVersion)
  useEffect(() => store.listen((listener) => window.corral.onAgentTalkInput(listener)), [store])
  const rootRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)
  const logRef = useRef<HTMLDivElement | null>(null)
  const sendingRef = useRef(false)

  const status = pane.agentStatus
  const working = status === 'working'
  const items = feed.items
  const question = openQuestion(items)

  // S6 — 신뢰 창 판독: 막힘(`blocked`)인 동안 들어설 때 곧바로 + 주기마다 + 신뢰 키 결과 뒤(`rereadTrust`) 다시 읽는다(r1 G1 — 같은 상태 재발행은
  // `observedAt` 을 안 바꿔 발행 열쇠로는 화면 교체를 못 본다). 막힘이 아니게 발행되면 판독 없이 지운다. 결과는 그 pane 의 막힘 동안 읽은 것만 적용한다.
  // r2 R2-7 — 질문 카드가 서 있는 동안은 읽지 않는다(신뢰 창은 세션 전이라 대기 질문과 겹칠 수 없다).
  const trustActive = status === 'blocked' && question === null
  const [trust, setTrust] = useState<{ paneId: string; screen: TrustScreen; gen: number; no: number } | null>(null)
  const readNoRef = useRef(0)
  const [trustReads, setTrustReads] = useState(0)
  const rereadTrust = useCallback(() => setTrustReads((value) => value + 1), [])
  useEffect(() => {
    if (!trustActive) {
      setTrust(null)
      return
    }
    let live = true
    // r2 G-r2-2 — 판독이 겹쳐 늦게 온 옛 응답이 새것을 덮지 않게, 이 효과 안에서 가장 늦게 시작한 판독보다 앞선 것은 버린다.
    let issued = 0
    let applied = 0
    const read = (): void => {
      issued += 1
      const no = issued
      window.corral
        .agentTalkScreen({ paneId })
        .then((screen) => {
          if (!live || no < applied) return
          applied = no
          readNoRef.current += 1
          setTrust({ paneId, screen, gen: trustReads, no: readNoRef.current })
        })
        .catch(() => undefined)
    }
    read()
    const timer = setInterval(read, trustPollMs)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [trustActive, paneId, trustPollMs, trustReads])
  const trustScreen = trustActive && trust !== null && trust.paneId === paneId ? trust.screen : null
  const trustShown = trustScreen?.kind === 'trust'
  // CORR-52 T2 — 막힘 유예: 그 `blocked` 발행 자신의 시각(`observedAt`)부터 `BLOCKED_GRACE_MS` 동안은 질문 기록이 늦게 오는 창이다(CORR-51 F1).
  // 그동안 입력은 잠그되(S2 — 신뢰 창일 수 있다) 「확인 중」 안내·「터미널에서 답하세요」 카드는 그리지 않는다. 신뢰 창 판독(`trust`)·질문 기록은 유예를 기다리지 않는다.
  const graceEnd = blockedGraceEnd(pane)
  useGraceClock({ ends: [graceEnd], now })
  const inGrace = inBlockedGrace({ end: graceEnd, now: now() })
  const holding = trustActive && !trustShown && inGrace
  // S2(r1 G7) — 막혔는데 아직 화면을 못 읽었으면(신뢰 창일 수 있다) 잠근다 — 짧은 창. 유예 동안은 잠금만(안내 없음).
  const trustPending = trustActive && trustScreen === null && question === null && !inGrace
  // C4⑥ — 막혔는데 기록에 짝 없는 질문이 없고 신뢰 창도 아니다(판독 끝) → 터미널에서 답하라고 안내. 유예가 지난 뒤에만.
  const blockedOther = status === 'blocked' && question === null && trustScreen?.kind === 'none' && !inGrace
  const locked = question !== null || trustShown || blockedOther || trustPending || holding

  // S4 — 경과는 1초마다 다시 그린다(시작은 기록 자기 시각).
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!working) return
    const timer = setInterval(() => setTick((value) => value + 1), 1000)
    return () => clearInterval(timer)
  }, [working])
  // S4(r1 R1-7) — 새 `working` 이 발행된 순간 마지막 턴이 이미 답으로 끝나 있었다면, 그 턴은 이번 작업이 아니다 —
  // 그 뒤 기록에 새 말풍선이 붙을 때까지(보통 새 사용자 기록) 경과를 그리지 않는다(이전 턴 시작으로 메우지 않음).
  // 같은 턴에 말풍선이 이어 붙으면(답 뒤 도구 — 턴이 안 끝났던 것) 그 턴 시작으로 다시 그린다. 열쇠 = 그 pane 의 그 `working` 관측.
  const workingKey = working ? `${paneId}\u0000${pane.agentState.observedAt}` : null
  const baselineRef = useRef<{ key: string; prompt: number | null; last: number | null } | null>(null)
  if (workingKey !== null && baselineRef.current?.key !== workingKey && feed.status.kind !== 'loading') baselineRef.current = { key: workingKey, prompt: endedTurnPrompt(items), last: items.at(-1)?.id ?? null }
  const baseline = workingKey !== null && baselineRef.current?.key === workingKey ? baselineRef.current : null
  const stale = baseline !== null && baseline.prompt !== null && currentTurn(items)[0]?.id === baseline.prompt && items.at(-1)?.id === baseline.last
  const startAt = stale ? null : turnStartAt(items)
  const running = working ? runningTool(items) : null

  const draft = store.draftOf(tabId)
  const sends = store.sendsOf(tabId)
  const notice = store.noticeOf(tabId)
  const answering = store.answeringOf(tabId)
  const marks = turnMarks({ items, live: working || status === 'blocked' })
  const covered = coveredInterrupts({ items, marks })

  // 새 말풍선이 오면 아래로.
  useEffect(() => {
    const log = logRef.current
    if (log !== null) log.scrollTop = log.scrollHeight
  }, [items.length, question?.id, trustShown, working])

  // R1-1 — 카드가 새로 서면, 포커스가 이 대화 화면 안(곧 잠길 입력창 포함)이나 아무 데도 없을 때 카드로 옮긴다.
  // 다른 곳(사이드바·팔레트 등)에 있으면 뺏지 않는다.
  // r2 R2-3 — 대칭: 카드가 지면(다른 카드로 바뀌지 않고) 포커스가 방금 지운 카드 자리(body)나 이 화면 안이었을 때만 입력창으로(잠금이면 화면 루트).
  const cardId = question !== null ? `q:${question.id}` : trustShown ? 'trust' : blockedOther ? 'blocked' : null
  const prevCardRef = useRef<string | null>(null)
  // r3 R3-1 — 카드가 졌는데 잠금이 남아 루트로 보냈으면 「입력창으로 돌려줄 몫」 을 들고 있다가, 잠금이 풀리는 시점에 포커스가 아직 루트·body 면 입력창으로.
  const owedInputRef = useRef(false)
  useEffect(() => {
    const previous = prevCardRef.current
    prevCardRef.current = cardId
    if (cardId !== null) owedInputRef.current = false
    if (!focusable) return
    const active = document.activeElement
    const root = rootRef.current
    const ours = active === null || active === document.body || (root !== null && root.contains(active))
    if (!ours) return
    if (cardId !== null) cardRef.current?.focus()
    else if (previous !== null) {
      if (locked) {
        rootRef.current?.focus()
        owedInputRef.current = true
      } else inputRef.current?.focus()
    }
    // 의존은 카드 id 뿐 — 카드가 서거나 질 때만 옮기고, 포커스 가능 여부·잠금이 바뀐 것만으로는 옮기지 않는다.
  }, [cardId])
  // r2 R2-01 — 유예로 잠기는 전이(`holding`)에도 「입력창으로 돌려줄 몫」 을 든다 — 유예 안에 카드 없이 풀리면 카드 전이가 없어 몫이 안 생긴다.
  // 잠길 때 포커스가 입력창(곧 disabled — Chromium 은 포커스를 놓는다)이나 body·화면 루트였을 때만.
  useEffect(() => {
    if (!holding || !focusable) return
    const active = document.activeElement
    if (active === null || active === document.body || active === inputRef.current || active === rootRef.current) owedInputRef.current = true
  }, [holding])
  useEffect(() => {
    if (locked || !owedInputRef.current) return
    owedInputRef.current = false
    const active = document.activeElement
    if (focusable && (active === null || active === document.body || active === rootRef.current)) inputRef.current?.focus()
  }, [locked])

  // r2 R2-7 — 건너뛰기 실패 안내는 카드·상태가 바뀌면 지운다(질문이 이미 떠 있는데 「아직 안 떴어요」 가 남지 않게).
  const skipNoticeRef = useRef<string | null>(null)
  // r3 R3-3 — 건너뛰기 응답이 올 때 카드·상태가 요청 때와 다르면 그 응답의 안내는 이미 낡았다 — 걸지 않는다.
  const skipStateRef = useRef('')
  skipStateRef.current = `${cardId ?? ''}\u0000${status}`
  useEffect(() => {
    if (skipNoticeRef.current !== null && store.noticeOf(tabId) === skipNoticeRef.current) store.setNotice({ tabId, text: null })
    skipNoticeRef.current = null
  }, [cardId, status, store, tabId])

  // S10 — 포커스 신호가 오면 대화 모드의 대상으로: 카드가 있으면 카드, 아니면 입력창. 신호(토큰) 때만 옮긴다 — 잠금이 바뀌었다고 포커스를 뺏지 않는다.
  useEffect(() => {
    if (!focusable || focusToken === 0) return
    if (locked) (cardRef.current ?? rootRef.current)?.focus()
    else inputRef.current?.focus()
  }, [focusToken, focusable])

  const stop = useCallback(() => {
    const requestId = newRequestId('stop')
    window.corral
      .agentTalkStop({ requestId, paneId })
      .then((result) => {
        if (result.ok) store.accepted({ tabId, requestId, op: 'stop', text: null, question: null })
        else store.setNotice({ tabId, text: `멈추지 못했습니다 (${result.reason})` })
      })
      .catch(() => store.setNotice({ tabId, text: '멈추지 못했습니다 (ipc)' }))
  }, [paneId, store, tabId])

  // C4④(r1 G3) — 건너뛰기는 멈추기와 다른 길: 막힘 + 화면의 질문 상자일 때만 Esc. 작업 중이면 키 0(턴을 끊지 않는다).
  // r2 R2-1 — 진행 중이면 다음 건너뛰기를 보내지 않는다(Esc 연타·단추+Esc). main 허브도 겹치면 `busy` 로 거절한다.
  const skippingRef = useRef(false)
  const skip = useCallback(() => {
    if (skippingRef.current) return
    skippingRef.current = true
    const asked = skipStateRef.current
    const fail = (reason: string): void => {
      if (skipStateRef.current !== asked) return
      const text = skipNotice(reason)
      skipNoticeRef.current = text
      store.setNotice({ tabId, text })
    }
    window.corral
      .agentTalkSkip({ paneId })
      .then((result) => {
        if (!result.ok) fail(result.reason)
      })
      .catch(() => fail('ipc'))
      .finally(() => {
        skippingRef.current = false
      })
  }, [paneId, store, tabId])

  // CORR-52 C8 — 돌려주는 값 = 이 Enter 가 끝난 갈래(진단 기록). 제출이면 IPC 결과도 한 줄 남긴다(글 내용 0).
  // r1 R1-06 — 기록은 상태 반영 뒤에, 던져도 본 동작에 닿지 않게(`traceSend`).
  const submit = useCallback((): SendKeyBranch => {
    const text = store.draftOf(tabId)
    if (text.trim().length === 0) return 'empty'
    if (sendingRef.current) return 'sending'
    // C2④ — 슬래시 명령은 보내지 않는다(초안은 그대로).
    if (isSlashCommand(text)) {
      store.setNotice({ tabId, text: TALK_TEXT.slash })
      return 'slash'
    }
    sendingRef.current = true
    const requestId = newRequestId('send')
    window.corral
      .agentTalkSend({ requestId, paneId, text })
      .then((result) => {
        sendingRef.current = false
        if (result.ok) store.accepted({ tabId, requestId, op: 'send', text, question: null })
        else store.setNotice({ tabId, text: result.reason === 'slash' ? TALK_TEXT.slash : `보내지 못했습니다 (${result.reason})` })
        traceSend(result.ok ? { step: 'result', paneId, outcome: 'accepted', reason: null } : { step: 'result', paneId, outcome: 'refused', reason: result.reason })
      })
      .catch(() => {
        // R1-4 — 통로가 거부돼도 다음 보내기를 막지 않는다(초안은 그대로).
        sendingRef.current = false
        store.setNotice({ tabId, text: '보내지 못했습니다 (ipc)' })
        traceSend({ step: 'result', paneId, outcome: 'ipc_error', reason: null })
      })
    return 'submitted'
  }, [paneId, store, tabId])

  const answer = useCallback(
    (input: { item: Extract<TalkItem, { kind: 'question' }>; answers: { choices: number[]; other: string | null }[] }) => {
      const requestId = newRequestId('answer')
      window.corral
        .agentTalkAnswer({ requestId, paneId, question: input.item.id, call: input.item.call, digest: input.item.digest, answers: input.answers })
        .then((result) => {
          if (result.ok) store.accepted({ tabId, requestId, op: 'answer', text: null, question: input.item.id })
          else store.setNotice({ tabId, text: `답을 넣지 못했습니다 (${result.reason})` })
        })
        .catch(() => store.setNotice({ tabId, text: '답을 넣지 못했습니다 (ipc)' }))
    },
    [paneId, store, tabId],
  )

  const openPath = useCallback(
    (path: string) => {
      window.corral
        .agentTalkReveal({ paneId, path })
        .then((result) => {
          if (!result.ok) store.setNotice({ tabId, text: TALK_TEXT.badPath })
        })
        .catch(() => store.setNotice({ tabId, text: TALK_TEXT.badPath }))
    },
    [paneId, store, tabId],
  )

  const onRootKey = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || locked || !working) return
    // C3② 해석 — 입력창에 초안이 있으면 Esc 는 먼저 입력창에서 빠진다(초안은 그대로). 다음 Esc 가 멈춘다.
    if (event.target === inputRef.current && store.draftOf(tabId).length > 0) {
      event.preventDefault()
      rootRef.current?.focus()
      return
    }
    event.preventDefault()
    stop()
  }

  const lockText = question !== null ? TALK_TEXT.questionLock : trustShown ? TALK_TEXT.trustLock : blockedOther ? TALK_TEXT.terminalLock : trustPending ? TALK_TEXT.checking : null
  // C17-d1 — 잠금 종류마다 그 상태에 맞는 안내(입력창이 잠겼는데 보내기 안내가 남지 않게).
  // CORR-52 T4(H4) — 「작업 중에 보내면…」 은 그 pane 이 `working` 으로 발행됐을 때만. 쉬는 중 보내는 동안(대기 글)은 보통 안내.
  const hint = question !== null ? TALK_TEXT.questionHint : trustShown ? TALK_TEXT.trustHint : blockedOther ? TALK_TEXT.terminalHint : trustPending ? TALK_TEXT.checkingHint : working ? TALK_TEXT.workingHint : TALK_TEXT.hint

  return (
    <div className="agent-talk" data-agent-talk={paneId} ref={rootRef} tabIndex={-1} onKeyDown={onRootKey}>
      <div className="agent-talk-log" data-agent-talk-log="" ref={logRef}>
        <div className="agent-talk-column">
          {items.length === 0 && !trustShown ? <EmptyState feed={feed} /> : null}
          {items.map((item) => (
            <ItemView key={item.id} item={item} mark={marks.get(item.id) ?? null} covered={covered.has(item.id)} onOpenPath={openPath} />
          ))}
          {working ? (
            <div className="agent-talk-working" data-agent-talk-working="">
              <span className="agent-talk-working-dot" />
              <span data-agent-talk-elapsed={startAt === null ? '' : 'yes'}>{startAt === null ? '작업 중' : `작업 중 · ${formatElapsed(now() - startAt)}`}</span>
              {running === null ? null : (
                <span className="agent-talk-running" data-agent-talk-running="">
                  {[running.name ?? '도구', running.target].filter((part): part is string => part !== null && part.length > 0).join(' ')}
                </span>
              )}
              <button type="button" className="agent-talk-stop" data-agent-talk-stop="" onClick={stop}>
                멈추기
              </button>
              <span className="agent-talk-muted">Esc 로 멈추기</span>
            </div>
          ) : null}
          {question !== null ? (
            <QuestionCard key={question.id} item={question} busy={answering?.question === question.id} cardRef={cardRef} onAnswer={(answers) => answer({ item: question, answers })} onSkip={skip} onTerminal={onTerminal} />
          ) : null}
          {trustShown ? <TrustCard paneId={paneId} home={home} userHome={userHome} cardRef={cardRef} onTerminal={onTerminal} onSettled={rereadTrust} trustGen={trustReads} readGen={trust?.gen ?? -1} readNo={trust?.no ?? 0} /> : null}
          {blockedOther ? (
            <div className="agent-talk-card" data-agent-talk-blocked="" ref={cardRef} tabIndex={-1}>
              <div className="agent-talk-card-kicker">● 터미널에서 답하세요</div>
              <div className="agent-talk-card-text">Claude Code 가 대화 화면으로 그릴 수 없는 것을 묻고 있어요.</div>
              <div className="agent-talk-card-actions">
                <button type="button" className="agent-talk-primary" onClick={onTerminal}>
                  터미널
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
      <div className="agent-talk-input" data-agent-talk-input="">
        <div className="agent-talk-column">
          {sends.map((send) => (
            <div key={send.requestId} className="agent-talk-pending" data-agent-talk-pending={send.state}>
              <span className="agent-talk-muted">{send.state === 'queued' ? '대기 중' : '보내는 중'}</span>
              <span className="agent-talk-pending-text">{send.text}</span>
              {send.state === 'queued' ? (
                <button type="button" className="agent-talk-link" onClick={() => window.corral.agentTalkCancel({ requestId: send.requestId })}>
                  취소
                </button>
              ) : null}
            </div>
          ))}
          {notice === null ? null : (
            <div className="agent-talk-notice" data-agent-talk-notice="">
              <span>{notice}</span>
              {notice === TALK_TEXT.slash ? (
                <button type="button" className="agent-talk-link" onClick={onTerminal}>
                  터미널로
                </button>
              ) : null}
              <button type="button" className="agent-talk-link" aria-label="안내 닫기" onClick={() => store.setNotice({ tabId, text: null })}>
                ✕
              </button>
            </div>
          )}
          <textarea
            ref={inputRef}
            className="agent-talk-textarea"
            data-agent-talk-textarea=""
            rows={2}
            value={draft}
            disabled={locked}
            placeholder={lockText ?? TALK_TEXT.placeholder}
            onChange={(event) => store.setDraft({ tabId, text: event.target.value })}
            onKeyDown={(event) => {
              const action = composerKey({ key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing, keyCode: event.keyCode })
              // CORR-52 C8 — Enter 보내기 시도만 기록한다(보통 글자·⇧Enter 는 0). 조합 중 Enter 는 보내지 않고 `composing` 으로 남긴다.
              // r1 R1-07 — 키 반복(누르고 있음)은 기록하지 않는다 · 길이는 보내기 상한에서 자른다.
              const length = Math.min(store.draftOf(tabId).length, TALK_TEXT_MAX)
              const record = !event.repeat
              // r2 R2-04 — 확정 Enter 가 `key: 'Process'`·229 로 오는 IME 도 `composing` — 물리 키(`code`)가 Enter 일 때만(보통 글자 조합 키는 0).
              const enterKey = event.key === 'Enter' || (event.keyCode === 229 && event.key === 'Process' && (event.nativeEvent.code === 'Enter' || event.nativeEvent.code === 'NumpadEnter'))
              if (record && action === 'none' && enterKey && !event.shiftKey) traceSend({ step: 'key', paneId, branch: 'composing', length })
              if (action !== 'send') return
              event.preventDefault()
              // S2 — 잠금 중에는 보내지 않는다(disabled 직전에 들어온 키 포함).
              const branch = locked ? 'locked' : submit()
              if (record) traceSend({ step: 'key', paneId, branch, length })
            }}
          />
          <div className="agent-talk-hint" data-agent-talk-hint="">
            {lockText !== null && draft.length > 0 ? `${lockText} · ` : ''}
            {hint}
          </div>
        </div>
      </div>
    </div>
  )
}

function EmptyState({ feed }: { feed: ReturnType<typeof useAgentTalk> }): React.JSX.Element {
  const text =
    feed.status.kind === 'loading'
      ? '대화를 불러오는 중…'
      : feed.status.kind === 'ready'
        ? '아직 대화가 없어요 — 아래에 메시지를 보내 시작하세요'
        : feed.status.reason === 'no_session' || feed.status.reason === 'not_ready'
          ? 'Claude Code 를 시작하는 중이에요'
          : feed.status.reason === 'no_file'
            ? '아직 대화가 없어요 — 아래에 메시지를 보내 시작하세요'
            : '이 대화 기록을 읽을 수 없어요 — 「터미널」 에서 보세요'
  return (
    <div className="agent-talk-empty" data-agent-talk-empty={feed.status.kind === 'unavailable' ? feed.status.reason : feed.status.kind}>
      {text}
    </div>
  )
}

function clippedSuffix(clipped: number | null): string {
  return clipped === null ? '' : '\n\n… (길어서 잘랐어요 — 전체는 「터미널」 에서)'
}

function ItemView({ item, mark, covered, onOpenPath }: { item: TalkItem; mark: TurnMark | null; covered: boolean; onOpenPath: (path: string) => void }): React.JSX.Element {
  return (
    <>
      {/* CORR-52 C2 — 그 턴 끝 표지가 「중단됨」 을 그리면 중단 기록 말풍선은 숨긴다(턴당 한 줄). */}
      {covered ? null : <ItemBody item={item} onOpenPath={onOpenPath} />}
      {mark === null ? null : (
        <div className="agent-talk-turn-end" data-agent-talk-turn-end={mark.kind}>
          {mark.kind === 'interrupted' ? '중단됨' : mark.seconds === null ? '완료' : `완료 · ${mark.seconds}초`}
        </div>
      )}
    </>
  )
}

function ItemBody({ item, onOpenPath }: { item: TalkItem; onOpenPath: (path: string) => void }): React.JSX.Element | null {
  switch (item.kind) {
    case 'prompt':
      return (
        <div className="agent-talk-user" data-agent-talk-item="prompt">
          {item.body.text}
          {clippedSuffix(item.body.clipped)}
        </div>
      )
    case 'reply':
      return (
        <div className="agent-talk-reply" data-agent-talk-item="reply">
          <MarkdownView source={item.body.text + clippedSuffix(item.body.clipped)} keyPattern={null} onOpenKey={noop} onOpenPath={onOpenPath} />
        </div>
      )
    case 'tools':
      return <ToolRow item={item} />
    case 'question':
      if (item.state === 'pending') return null
      return (
        <div className="agent-talk-muted agent-talk-qdone" data-agent-talk-item="question" data-agent-talk-question-state={item.state}>
          {item.state === 'answered' ? `답함 — ${item.answer ?? ''}` : '질문이 닫혔어요'}
        </div>
      )
    case 'note':
      return (
        <div className="agent-talk-muted" data-agent-talk-item="note" data-agent-talk-note={item.note}>
          {item.note === 'interrupted' ? '중단됨' : item.note === 'failed' ? `실패${item.text === null ? '' : ` — ${item.text}`}` : '이전 대화를 요약했어요'}
        </div>
      )
  }
}

function ToolRow({ item }: { item: Extract<TalkItem, { kind: 'tools' }> }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <div className="agent-talk-tools" data-agent-talk-item="tools" data-open={open ? 'true' : 'false'}>
      <button type="button" className="agent-talk-tool-line" data-agent-talk-tool-toggle="" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <span className="agent-talk-tool-caret">{open ? '▾' : '▸'}</span>
        <span>{toolSummary(item)}</span>
      </button>
      {open ? (
        <ul className="agent-talk-tool-list" data-agent-talk-tool-list="">
          {item.tools.map((tool, index) => (
            <li key={index}>
              <span className="agent-talk-tool-name">{tool.name ?? '도구'}</span>
              {tool.target === null ? null : <span className="agent-talk-tool-target">{tool.target}</span>}
              <span className="agent-talk-muted" data-agent-talk-tool-status={tool.status}>
                {TOOL_STATUS_LABEL[tool.status]}
              </span>
            </li>
          ))}
          {item.count > item.tools.length ? <li className="agent-talk-muted">앞의 {item.count - item.tools.length}개는 줄였어요</li> : null}
        </ul>
      ) : null}
    </div>
  )
}

/** 문항 하나의 고른 것 — 고른 선택지 번호(0부터) · 직접 입력 칸을 골랐나 · 그 글. */
type Pick = { checked: number[]; other: boolean; text: string }

export function answersOf(input: { item: Extract<TalkItem, { kind: 'question' }>; picks: readonly Pick[] }): { choices: number[]; other: string | null }[] | null {
  const out: { choices: number[]; other: string | null }[] = []
  for (const [index, question] of input.item.questions.entries()) {
    const pick = input.picks[index]
    if (pick === undefined) return null
    const other = pick.other ? pick.text.trim() : null
    if (other !== null && other.length === 0) return null
    const choices = [...pick.checked].sort((a, b) => a - b)
    if (question.multiSelect === true) {
      if (choices.length + (other === null ? 0 : 1) === 0) return null
    } else if (!((choices.length === 1 && other === null) || (choices.length === 0 && other !== null))) return null
    out.push({ choices, other })
  }
  return out
}

function QuestionCard({
  item,
  busy,
  cardRef,
  onAnswer,
  onSkip,
  onTerminal,
}: {
  item: Extract<TalkItem, { kind: 'question' }>
  busy: boolean
  cardRef: React.RefObject<HTMLDivElement | null>
  onAnswer: (answers: { choices: number[]; other: string | null }[]) => void
  onSkip: () => void
  onTerminal: () => void
}): React.JSX.Element {
  const answerable = answerableQuestion(item)
  const [picks, setPicks] = useState<Pick[]>(() => item.questions.map(() => ({ checked: [], other: false, text: '' })))
  const [cursor, setCursor] = useState<{ question: number; row: number }>({ question: 0, row: 0 })
  const answers = answersOf({ item, picks })
  const rowsOf = (index: number): number => {
    const question = item.questions[index]
    return question === undefined ? 0 : question.options.length + (question.preview === true ? 0 : 1)
  }

  const choose = (input: { question: number; row: number }): void => {
    const question = item.questions[input.question]
    if (question === undefined) return
    setCursor(input)
    setPicks((previous) =>
      previous.map((pick, index) => {
        if (index !== input.question) return pick
        const isOther = input.row === question.options.length
        if (question.multiSelect === true) {
          if (isOther) return { ...pick, other: !pick.other }
          return { ...pick, checked: pick.checked.includes(input.row) ? pick.checked.filter((row) => row !== input.row) : [...pick.checked, input.row] }
        }
        return isOther ? { ...pick, checked: [], other: true } : { ...pick, checked: [input.row], other: false }
      }),
    )
  }

  const submit = (): void => {
    if (busy || answers === null) return
    onAnswer(answers)
  }

  const onKey = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    const inText = event.target instanceof HTMLInputElement
    switch (event.key) {
      case 'Escape':
        event.preventDefault()
        event.stopPropagation()
        if (!busy) onSkip()
        return
      case 'Enter':
        event.preventDefault()
        submit()
        return
      case 'ArrowDown':
      case 'ArrowUp': {
        if (inText || !answerable) return
        event.preventDefault()
        const step = event.key === 'ArrowDown' ? 1 : -1
        let { question, row } = cursor
        row += step
        if (row >= rowsOf(question) && question + 1 < item.questions.length) {
          question += 1
          row = 0
        } else if (row < 0 && question > 0) {
          question -= 1
          row = rowsOf(question) - 1
        }
        row = Math.max(0, Math.min(rowsOf(question) - 1, row))
        const target = item.questions[question]
        // 하나만 고르는 문항은 커서가 곧 고름이다(라디오) — 여럿 고르는 문항은 Space 로 뒤집는다.
        if (target !== undefined && target.multiSelect !== true) choose({ question, row })
        else setCursor({ question, row })
        return
      }
      case ' ': {
        if (inText || !answerable) return
        const target = item.questions[cursor.question]
        if (target?.multiSelect !== true) return
        event.preventDefault()
        choose(cursor)
        return
      }
    }
  }

  return (
    <div className="agent-talk-card agent-talk-question" data-agent-talk-question={item.id} ref={cardRef} tabIndex={0} onKeyDown={onKey}>
      <div className="agent-talk-card-kicker">● 답을 기다리는 중</div>
      {item.questions.map((question, qIndex) => (
        <div key={qIndex} className="agent-talk-q" data-agent-talk-q={qIndex}>
          {question.header === null ? null : <div className="agent-talk-q-header">{question.header}</div>}
          <div className="agent-talk-card-text">{question.question}</div>
          {answerable ? (
            <div className="agent-talk-options" role={question.multiSelect === true ? 'group' : 'radiogroup'}>
              {question.options.map((option, oIndex) => {
                const pick = picks[qIndex]
                const on = pick?.checked.includes(oIndex) === true
                const here = cursor.question === qIndex && cursor.row === oIndex
                return (
                  <button
                    key={oIndex}
                    type="button"
                    className={`agent-talk-option${on ? ' is-on' : ''}${here ? ' is-cursor' : ''}`}
                    data-agent-talk-option={`${qIndex}:${oIndex}`}
                    aria-pressed={on}
                    disabled={busy}
                    onClick={() => choose({ question: qIndex, row: oIndex })}
                  >
                    <span className="agent-talk-option-mark">{question.multiSelect === true ? (on ? '☑' : '☐') : on ? '●' : '○'}</span>
                    <span className="agent-talk-option-label">{option.label}</span>
                    {option.description === null ? null : <span className="agent-talk-option-desc">{option.description}</span>}
                  </button>
                )
              })}
              {question.preview === true ? null : (
                <div className={`agent-talk-option agent-talk-other${picks[qIndex]?.other === true ? ' is-on' : ''}`} data-agent-talk-other={qIndex}>
                  <input
                    type="text"
                    className="agent-talk-other-input"
                    placeholder="직접 입력…"
                    value={picks[qIndex]?.text ?? ''}
                    disabled={busy}
                    onFocus={() => {
                      if (picks[qIndex]?.other !== true) choose({ question: qIndex, row: question.options.length })
                    }}
                    onChange={(event) => {
                      const text = event.target.value
                      setPicks((previous) => previous.map((pick, index) => (index === qIndex ? { ...pick, text, other: question.multiSelect === true ? pick.other || text.length > 0 : true, checked: question.multiSelect === true ? pick.checked : [] } : pick)))
                    }}
                  />
                </div>
              )}
            </div>
          ) : null}
        </div>
      ))}
      {answerable ? (
        <>
          <div className="agent-talk-muted" data-agent-talk-skip-hint="">
            {TALK_TEXT.skipHint}
          </div>
          <div className="agent-talk-card-actions">
            <button type="button" className="agent-talk-secondary" data-agent-talk-skip="" disabled={busy} onClick={onSkip}>
              건너뛰기
            </button>
            <button type="button" className="agent-talk-primary" data-agent-talk-answer="" disabled={busy || answers === null} onClick={submit}>
              {busy ? '보내는 중…' : '답하기'}
            </button>
          </div>
        </>
      ) : (
        <div className="agent-talk-card-actions">
          <span className="agent-talk-muted">이 질문은 대화 화면에서 답할 수 없어요</span>
          <button type="button" className="agent-talk-primary" data-agent-talk-terminal="" onClick={onTerminal}>
            터미널에서 답하기
          </button>
        </div>
      )}
    </div>
  )
}

function TrustCard({
  paneId,
  home,
  userHome,
  cardRef,
  onTerminal,
  onSettled,
  trustGen,
  readGen,
  readNo,
}: {
  paneId: string
  home: string
  userHome: string
  cardRef: React.RefObject<HTMLDivElement | null>
  onTerminal: () => void
  onSettled: () => void
  /** 지금 판독 세대(신뢰 키 결과 뒤 재판독마다 +1). */
  trustGen: number
  /** 이 카드를 세운 판독의 세대. */
  readGen: number
  /** 적용된 판독 번호(판독마다 +1). */
  readNo: number
}): React.JSX.Element {
  // S7 — 키는 처음 고른 pane 에만 간다(요청에 pane id 를 박는다). 결과 표시는 이 카드가 아직 그 pane 의 것일 때만.
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  // r2 R2-4 — 성공 뒤 재판독(다음 세대)이 아직 신뢰 창이면 카드가 남는다 — 단추를 되살리고 안내.
  // r3 R3-2 — 성공 직후 첫 재판독은 Claude 가 화면을 지우기 전일 수 있다: 성공 뒤 **둘째** 판독까지 신뢰 창일 때만.
  const [awaitGen, setAwaitGen] = useState<number | null>(null)
  const afterRef = useRef<{ gen: number; seen: Set<number> } | null>(null)
  useEffect(() => {
    if (awaitGen === null) {
      afterRef.current = null
      return
    }
    if (readGen < awaitGen) return
    const after = afterRef.current?.gen === awaitGen ? afterRef.current : { gen: awaitGen, seen: new Set<number>() }
    afterRef.current = after
    after.seen.add(readNo)
    if (after.seen.size < 2) return
    setAwaitGen(null)
    setBusy(false)
    setFailed(TALK_TEXT.trustStuck)
  }, [awaitGen, readGen, readNo])
  const live = useRef(paneId)
  live.current = paneId
  const shown = home.startsWith(`${userHome}/`) ? `~${home.slice(userHome.length)}` : home
  const choose = (choice: TrustChoice): void => {
    if (busy) return
    const target = paneId
    setBusy(true)
    setFailed(null)
    window.corral
      .agentTalkTrust({ paneId: target, choice })
      .then((result) => {
        if (live.current !== target) return
        // r1 R1-2 — 결과가 무엇이든 화면을 다시 읽는다(같은 `blocked` 가 이어지면 발행만으로는 카드가 안 진다). 성공이면 busy 를 풀지 않는다 —
        // 재판독이 카드를 내릴 때까지 두 번째 클릭(→ `not_trust` 실패 안내)을 막는다.
        if (result.ok) setAwaitGen(trustGen + 1)
        onSettled()
        if (result.ok) return
        setBusy(false)
        if (result.reason === 'not_trust') return
        setFailed(result.reason === 'not_selected' ? '선택이 바뀐 것을 확인하지 못해 키를 더 보내지 않았어요 — 「터미널」 에서 고르세요' : `보내지 못했어요 (${result.reason})`)
      })
      .catch(() => {
        // R1-4 — 통로 거부여도 단추를 되살린다.
        if (live.current !== target) return
        setBusy(false)
        setFailed('보내지 못했어요 (ipc)')
        onSettled()
      })
  }
  return (
    <div className="agent-talk-card agent-talk-trust" data-agent-talk-trust="" ref={cardRef} tabIndex={-1}>
      <div className="agent-talk-card-kicker">● Claude Code 가 묻는 중</div>
      <div className="agent-talk-card-title">이 폴더를 신뢰할까요?</div>
      <div className="agent-talk-path">{shown}</div>
      <div className="agent-talk-card-text">개인 에이전트의 집 폴더예요. 신뢰하면 Claude Code 가 이 폴더의 파일을 읽고 고칠 수 있어요. 처음 한 번만 묻습니다.</div>
      <div className="agent-talk-card-actions">
        <button type="button" className="agent-talk-secondary" data-agent-talk-trust-exit="" disabled={busy} title="Claude Code 가 끝나요 — 이 대화의 터미널이 닫힙니다" onClick={() => choose('exit')}>
          나가기
        </button>
        <button type="button" className="agent-talk-primary" data-agent-talk-trust-yes="" disabled={busy} onClick={() => choose('trust')}>
          신뢰하고 시작
        </button>
      </div>
      <div className="agent-talk-muted">「나가기」 를 고르면 이 대화의 Claude Code 가 끝나요.</div>
      <div className="agent-talk-muted">고른 답은 그 터미널에 그대로 전해진다 — corral 은 Claude 설정 파일을 고치지 않는다</div>
      {failed === null ? null : (
        <div className="agent-talk-notice" data-agent-talk-trust-failed="">
          <span>{failed}</span>
          <button type="button" className="agent-talk-link" onClick={onTerminal}>
            터미널로
          </button>
        </div>
      )}
    </div>
  )
}
