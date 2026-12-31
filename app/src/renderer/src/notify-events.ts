// 데스크톱 알림 **사건 판정** (LIFE-854 — LIFE-514 B) — 순수 함수. 화면 쪽 배선은 `hooks/useDesktopNotify.ts`, OS 표면은 `main/desktop-notify.ts`.
//
// 받은 함과 **한 판정**(N2·묶음 K1) — 새 규칙을 짜지 않고 받은 함 분류(`inboxRows`)의 줄이 새로 서는 것을 사건으로 읽는다:
//   · 완료·실패·중단 = 「끝남」 줄의 완료 시각(`at`)이 새로 섰다. 결과는 그 줄의 결과(= 행 점 `agentDot`).
//     줄 재료는 **그림자 장부** — 안 읽음 장부와 같은 `ingest` 를 `watched: null` 로 돌린 것(기동 반짝임·보류·재시작 첫 done 규칙이 그대로 따라온다).
//     보고 있던 완료를 장부가 세지 않아도 「포커스 중 억제」 를 끄면 알릴 수 있게 그림자를 쓴다(S16). 켜져 있으면 진짜 장부에 그 완료가 남아 있어야 낸다.
//   · 입력 필요 = 「나를 기다림」 줄의 대기 시각(`at` = 그 상태에 들어선 시각)이 새로 섰다. 사유는 그 줄의 사유.
//   · 워커 = 계보 `ready` 의 pane(`workerPaneIds`) — 완료 종류는 내지 않고 입력 필요는 낸다(묶음 게이트 ⓪, orca 그대로).
//
// # 무엇이 세우고 무엇만 지우나 (coding.md — 상태 표는 01-criteria N1)
//
//   세운다 · 끝남 줄의 `at` 이 그 pane 의 마지막으로 본 완료 시각보다 크다 → 그 pane 의 **대기 중 완료**(`pending`)
//          · 나를 기다림 줄 — 판정이 그 pane 을 대기로 보고 있지 않던 상태에서 대기로 들어갔다(`at` 이 새것) → 입력 필요 사건(바로)
//   지운다 · 대기 중 완료는 ① 늦은 재료가 왔다(그 턴의 결과 기록 시각 ≥ 턴 시작) ② 상한(`LATE_MATERIAL_WAIT_MS`)이 지났다 — 이 둘에서 낸다.
//            상한에서 그 줄 결과가 **지난 턴의 것**(결과 시각 < 턴 시작, 턴 시작이 실제 전이일 때만)이면 완료로 친다(리뷰 r1 D).
//            턴 시작이 스냅샷 관측(`observedVia: 'snapshot'` — 진입 시각이 아니라 처음 본 시각)이면 지난 턴으로 판정하지 않고 결과를 믿는다(r2 R, `agentDot` 신선도 관례).
//            ③ 그 pane 이 나를 기다림 줄이 됐다(S5 — claude 질문을 herdr 가 done 으로 보고) ④ 끝남 줄이 사라졌다(다시 돈다·pane 닫힘) — 이 둘에서 버린다.
//   그대로 · 같은 상태의 재발행·재동기(같은 `at`) — 마지막으로 본 시각이 같아 아무것도 세우지 않는다(S13). 사라졌다 다시 서도 같은 `at` 이면 같다.
//          · main 재관측(`link.open` → store 초기화 — 이력 없음)으로 이미 대기로 알던 pane 이 `at` 만 바뀌어 다시 오면 기록만 갱신(r2 Q).
//            판정이 그 사이 대기가 풀린 것을 봤으면(그 pane 의 마지막 판정이 대기가 아님) 새 대기다.
//            재연결 틈(`store.reset` 뒤 스냅샷 전)의 빈·일부 묶음에서 빠진 pane 은 「대기로 알고 있음」 을 `WAIT_CARRY_MS` 까지,
//            대기 중 완료는 상한까지 이어받는다 — 돌아온 묶음에 그 끝남 줄이 없거나 상한에도 없으면 버린다(r3 AC).
//   처음 · 첫 묶음(재시작·재적재)의 줄은 본 것으로만 적는다(S12). 첫 묶음 뒤 처음 보는 pane 은 끝남 줄만 본 것으로 — 곧장 대기면 사건이다(H①).
//          main 이 처음 본 pane 의 done(이력 없음)도 사건이 아니다.
//
// 늦게 오는 재료(00-analysis B3·B4): 실패(`turnOutcome`)·claude 질문(`pendingQuestions`)은 transcript 판독(1.5초 주기)이라 상태 전이보다 늦다.
// 완료를 곧장 내면 실패를 완료로, 질문 대기를 완료로 낸다 — 그래서 완료는 상한까지 기다린다. 기다림은 상태가 올 때마다 다시 보고,
// 새 상태가 안 오면 훅이 상한 시각에 한 번 더 부른다(숨은 창 렌더러 타이머 지연은 훅 주석).
//
// 걸러 내기(표면으로 안 낸다 — 사유를 로그에 남긴다): 전체 꺼짐 · 그 종류 꺼짐 · 워커 완료 · 보고 있음 · 쿨다운(Q3 — worktree · 5000ms · 종류 무관, 양방향).
//
// # 개인 에이전트 대화 (CORR-75 — 폰만, 게이트 ⓪ D6 A)
// 에이전트 대화의 입력 필요도 **같은 상태 기계**(`notifyStep`)로 사건화한다 — 첫 묶음 거름·같은 `at` 한 번·재관측·이어받기가 레포 pane 과 같다(H2).
// 줄 재료 = 폰 목록에 실리는 대화(`listedChats` — 보일 pane 이 claude 로 감지된 것, H3) 중 「나를 기다림」 사유(`waitOf`)가 있는 것. 입력 필요만 낸다(H1).
// 예외(H2 예외 — 리뷰 r1 R1-1): 「막힘(사유 모름)」 은 데스크톱 에이전트 행과 같은 막힘 유예(`BLOCKED_GRACE_MS`·`blockedGraceEnd`) 동안 줄로 세우지 않는다 —
// herdr `blocked` 가 질문 기록보다 먼저 온다. 유예 안에 기록이 오면 점이 「입력 대기」 라 `question` 줄(같은 `at` = 그 막힘 발행 시각), 끝까지 없으면 유예 끝에 `other` 줄 —
// 같은 `at` 이라 한 대기에 사건 1건. 유예 끝은 다음 판정 시각(`notifyTick` 의 `deadline`)에 들어가 새 상태 묶음이 없어도 그때 다시 판정한다(A14).
// 레포 판정과 **판정 상태를 나눈다**(`NotifyModels.agent`) — 레포 결정(종류·사유·억제·쿨다운)은 에이전트가 있든 없든 같다(C2·A11).
// 에이전트 결정은 폰 통로로만 간다 — 데스크톱 요청·결정 로그·대체 토스트·Dock·받은 함은 지금과 같다(D6 A). 폰은 `requires: 'agents'` 를 받은 연결만(D4).
import { blockedGraceEnd, listedChats } from '../../shared/agent-chats.js'
import { agentDisplayName } from '../../shared/agent-name.js'
import { inboxRows, waitOf, workerPaneIds, type InboxInput, type InboxRow, type InboxWait } from '../../shared/inbox.js'
import { ingest, ledgerInputOf, type UnreadModel } from './unread.js'
import type { AgentHomeRow, AppState, PaneRow } from '../../shared/types.js'
import type { DesktopNotifyRequest, NotifyDecisionLog } from '../../shared/desktop-notify.js'
import type { PhoneNotifyDecision } from '../../shared/phone-notify.js'
import type { Settings } from '../../shared/terminal-settings.js'

/** 늦은 재료(실패 결과·질문)를 기다리는 상한. transcript 판독 주기 1.5초의 두 배 — N10(숨은 창 ≤ 5초) 안. */
export const LATE_MATERIAL_WAIT_MS = 3000
/** 같은 worktree 쿨다운 (Q3). */
export const NOTIFY_COOLDOWN_MS = 5000
/** 묶음에서 빠진 pane 의 「대기로 알고 있음」 을 이어받는 상한(r3 AC). `link.open` 의 빈 묶음은 스냅샷 왕복(보통 1초 안)만큼이고,
 *  다시 시도가 실패해 오래 비면 그 뒤 재관측은 새 대기로 본다 — 닫힌 pane id 가 새 pane 에 다시 쓰여 진짜 새 대기를 삼키지 않게 묶어 둔다. */
export const WAIT_CARRY_MS = 60_000

export type NotifyKind = 'completed' | 'failed' | 'interrupted' | 'input'

/** 사건 한 건 — 모바일 알림(LIFE-855)이 같은 모양을 쓴다. */
export type NotifyEvent = {
  /** 사건 정체 — 사건 종류 · pane · 기준 시각. OS 알림 누름을 되돌리는 열쇠다. */
  id: string
  kind: NotifyKind
  /** 입력 필요일 때만. */
  wait: InboxWait | null
  /** 기준 시각 — 그 상태에 들어선 시각(늦은 재료가 온 시각이 아니다, N10). */
  at: number
  /** 사건을 낸 받은 함 줄 — 문구(제목·worktree)와 누름 이동(`clickPlan`)이 이 줄을 쓴다. */
  row: InboxRow
  /** 실패 사유 원문(provider 값). 없으면 null. */
  failure: string | null
}

export type NotifySuppressed = 'disabled' | 'kind_off' | 'worker' | 'watching' | 'cooldown'
export type NotifyDecision = { event: NotifyEvent; outcome: { kind: 'surface' } | { kind: 'suppressed'; reason: NotifySuppressed } }

type Pending = { paneId: string; at: number; turnStart: number | null; turnStartSnapshot: boolean; deadline: number }

export type NotifyModel = {
  initialized: boolean
  /** 판정이 본 적 있는 pane. */
  known: ReadonlySet<string>
  /** pane → 마지막으로 본 끝남 줄 시각. */
  lastDone: ReadonlyMap<string, number>
  /** pane → 마지막으로 본 나를 기다림 줄 시각. */
  lastWait: ReadonlyMap<string, number>
  /** 판정이 「지금 대기로 알고 있는」 pane(r2 Q) → 묶음에서 빠지기 시작한 시각(있으면 null).
   *  묶음에 있는 pane 은 그 줄로 다시 정하고, 빠진 pane 은 `WAIT_CARRY_MS` 동안 이어받는다(r3 AC — 재연결 틈의 빈 묶음). */
  waiting: ReadonlyMap<string, number | null>
  pending: ReadonlyMap<string, Pending>
  /** worktree → 마지막으로 표면에 낸 시각 (쿨다운). */
  surfacedAt: ReadonlyMap<string, number>
}

export const EMPTY_NOTIFY: NotifyModel = { initialized: false, known: new Set(), lastDone: new Map(), lastWait: new Map(), waiting: new Map(), pending: new Map(), surfacedAt: new Map() }

/** 판정이 pane 마다 보는 사실 — 상태 묶음에서 뽑는다(`paneFactsOf`). */
export type PaneFacts = {
  /** main 이 이 pane 을 처음 봤다(이력 없음) — 그 done 은 사건이 아니다(장부의 「벨 없음」 과 같다). */
  firstSight: boolean
  /** 지금 끝난 턴이 시작된 시각 — 이력에서 지금 상태 직전의 working/blocked 진입. 모르면 null. */
  turnStart: number | null
  /** 턴 시작이 스냅샷 관측(처음 본 시각 — 진입 시각이 아니다)이다. 그러면 결과 시각과 견줘 지난 턴으로 판정하지 않는다(r2 R). */
  turnStartSnapshot: boolean
  /** 그 pane 의 마지막 턴 결과 기록 시각(`digest.turnOutcomeAt`). */
  outcomeAt: number | null
  /** 실패 사유 원문. */
  failure: string | null
}

export function paneFactsOf(state: Pick<AppState, 'repos'>): ReadonlyMap<string, PaneFacts> {
  const facts = new Map<string, PaneFacts>()
  for (const repo of state.repos)
    for (const worktree of repo.worktrees)
      for (const tab of worktree.workspace?.tabs ?? [])
        for (const pane of tab.panes) facts.set(pane.paneId, paneFacts(pane))
  return facts
}

function paneFacts(pane: PaneRow): PaneFacts {
  const { history } = pane.agentState
  // 이력은 최신순 — 지금 상태 바로 앞에서부터 끊기지 않은 working/blocked 구간의 가장 이른 진입이 턴 시작이다.
  let turnStart: number | null = null
  let turnStartSnapshot = false
  for (const step of history) {
    if (step.status !== 'working' && step.status !== 'blocked') break
    turnStart = step.observedAt
    turnStartSnapshot = step.observedVia === 'snapshot'
  }
  const outcome = pane.digest.turnOutcome
  return {
    firstSight: history.length === 0,
    turnStart,
    turnStartSnapshot,
    outcomeAt: pane.digest.turnOutcomeAt,
    failure: outcome !== null && outcome.outcome === 'failed' ? outcome.error : null,
  }
}

export type NotifyStepInput = {
  now: number
  /** 그림자 장부로 분류한 줄 — 워커 포함(`includeWorkers`). */
  rows: readonly InboxRow[]
  /** 판정이 이번에 본 pane — 열린 pane 전부(줄이 없는 pane 도). */
  paneIds: readonly string[]
  facts: ReadonlyMap<string, PaneFacts>
  workers: ReadonlySet<string>
  /** 진짜 안 읽음 장부의 완료 시각 — 포커스 중 억제가 켜져 있으면 이 완료가 아직 남아 있어야 낸다(보고 있던·확인한 완료는 없다). */
  ledger: ReadonlyMap<string, { at: number }>
  /** 지금 보고 있는 pane (장부의 `watched`). */
  watching: string | null
  settings: Pick<Settings, 'notifyEnabled' | 'notifyTaskComplete' | 'notifyInputNeeded' | 'notifySuppressWhenFocused'>
}

/**
 * 판정 입력 — 레포 pane(받은 함 줄) + 개인 에이전트 대화(`agents` — CORR-75). `notifyStep` 은 레포 칸만 읽는다.
 * `agentGraceEnd` = 막힘 유예 중인 에이전트 대화 가운데 가장 이른 유예 끝(없으면 null) — 다음 판정 시각.
 */
export type NotifyRoundInput = NotifyStepInput & { agents: NotifyStepInput; agentGraceEnd: number | null }

/** 판정이 읽는 상태 칸 — 받은 함 분류 입력 + 에이전트 대화(`agentHomes`·`link` — 폰 목록과 같은 조건, 필수 — 빠뜨려 조용히 0 이 되지 않게). */
export type NotifyState = InboxInput['state'] & Pick<AppState, 'agentHomes' | 'link'>

/**
 * 판정 입력 조립 — 훅(`useDesktopNotify`)과 시험 세계가 **이 함수 하나**를 쓴다(리뷰 r1 A — 조립을 복제하면 훅의 빠진 칸을 시험이 못 본다).
 * `shadow` = 그림자 장부(끝남 줄 재료, 워커 포함 분류) · `ledger` = 진짜 장부(포커스 중 억제) · `watching` = 장부의 보고 있는 pane.
 * 에이전트 대화 줄(`agents`)도 여기서 만든다(CORR-75) — `agentRowsOf`.
 */
export function notifyInputOf(input: {
  now: number
  state: NotifyState
  shadow: UnreadModel
  ledger: ReadonlyMap<string, { at: number }>
  watching: string | null
  settings: NotifyStepInput['settings']
}): NotifyRoundInput {
  const { state } = input
  const agents = agentRowsOf({ state, now: input.now })
  return {
    now: input.now,
    rows: inboxRows({ state, unread: input.shadow.panes, includeWorkers: true }),
    paneIds: state.repos.flatMap((repo) => repo.worktrees.flatMap((worktree) => (worktree.workspace?.tabs ?? []).flatMap((tab) => tab.panes.map((pane) => pane.paneId)))),
    facts: paneFactsOf(state),
    workers: workerPaneIds(state),
    ledger: input.ledger,
    watching: input.watching,
    settings: input.settings,
    agents: {
      now: input.now,
      rows: agents.rows,
      paneIds: agents.paneIds,
      facts: agents.facts,
      // 에이전트 대화는 계보 워커도 안 읽음 장부도 쓰지 않는다(CORR-47 C4) — 완료 종류는 내지 않으므로(H1) 두 칸은 비운다.
      workers: new Set(),
      ledger: new Map(),
      watching: input.watching,
      settings: input.settings,
    },
    agentGraceEnd: agents.graceEnd,
  }
}

/**
 * 에이전트 대화 줄 (CORR-75) — 폰 목록에 실리는 대화(`listedChats` — H3)마다: 판정이 본 pane(`paneIds`)·사실(`facts`), 그리고 「나를 기다림」 사유가 있으면 대기 줄 하나.
 * 줄 칸(H4): `key` = 폰 목록 채널 id(= 보일 pane id) · `worktreeName` = 에이전트 화면 이름 · `title` = 폰 목록의 그 대화 제목과 같은 문자열 · `at` = 그 대기에 들어선 시각.
 * `repoRoot`·`worktreePath` = 에이전트 집 — 렌더러 안의 쿨다운 열쇠로만 쓰고 폰으로 가지 않는다(`phoneDecisionOf` 는 `key`·`worktreeName`·`title` 만 옮긴다).
 * 목록이 아직(`link` 가 live 아님)이면 폰 목록에도 대화가 없다 — 줄 0.
 * 막힘 유예(H2 예외): 사유 모름(`other`)인 막힘은 그 발행 자신의 시각 + `BLOCKED_GRACE_MS` 전이면 줄을 세우지 않고 그 끝을 `graceEnd` 로 낸다.
 * 이력이 빈 pane(처음 본 pane)은 `blockedGraceEnd` 가 null — 유예 없이 지금 규칙 그대로.
 */
function agentRowsOf(input: { state: NotifyState; now: number }): { rows: InboxRow[]; paneIds: string[]; facts: Map<string, PaneFacts>; graceEnd: number | null } {
  const { state } = input
  const rows: InboxRow[] = []
  const paneIds: string[] = []
  const facts = new Map<string, PaneFacts>()
  let graceEnd: number | null = null
  // 칸은 타입에서 필수지만(R1-5 — TS 호출부가 빠뜨리지 못하게) 상태는 IPC 로 오는 값이고 타입 검사 밖의 공급(옛 .mjs 화면 시험 fixture)도 있다 —
  // 칸이 없으면 렌더를 깨지 않고 에이전트 없음으로 읽는다(목록이 아직일 때와 같다).
  const agentHomes: readonly AgentHomeRow[] | undefined = state.agentHomes
  const phase: string | undefined = state.link?.phase
  if (phase !== 'live' || agentHomes === undefined) return { rows, paneIds, facts, graceEnd }
  for (const agent of agentHomes) {
    const place = { repoRoot: agent.home, worktreePath: agent.home, worktreeName: agentDisplayName(agent) }
    for (const chat of listedChats({ agent, home: state.home })) {
      const { pane } = chat
      paneIds.push(pane.paneId)
      facts.set(pane.paneId, paneFacts(pane))
      const wait = waitOf({ dot: chat.dot, reason: pane.agentState.blockedReason })
      if (wait === null) continue
      const until = wait === 'other' ? blockedGraceEnd(pane) : null
      if (until !== null && input.now < until) {
        graceEnd = graceEnd === null ? until : Math.min(graceEnd, until)
        continue
      }
      rows.push({ key: pane.paneId, paneId: pane.paneId, ...place, agent: 'claude', title: chat.title, kind: 'waiting', wait, at: pane.agentState.observedAt })
    }
  }
  return { rows, paneIds, facts, graceEnd }
}

/** 그림자 장부 한 걸음 — 안 읽음 장부와 같은 `ingest`, 보고 있음 없음(보고 있던 완료도 센다 — S16). */
export function shadowStep(shadow: UnreadModel, state: Parameters<typeof ledgerInputOf>[0]): UnreadModel {
  return ingest(shadow, { ...ledgerInputOf(state), activeWorktree: null, attentive: false, watched: null })
}

function eventId(input: { kind: NotifyKind; paneId: string; at: number }): string {
  return `${input.kind}:${input.paneId}:${input.at}`
}

/** 상태 묶음 하나(또는 상한 시각의 재호출) → 다음 판정 상태와 이번에 결정한 사건들. */
export function notifyStep(model: NotifyModel, input: NotifyStepInput): { model: NotifyModel; decisions: NotifyDecision[] } {
  const known = new Set(model.known)
  const lastDone = new Map(model.lastDone)
  const lastWait = new Map(model.lastWait)
  const pending = new Map(model.pending)
  const surfacedAt = new Map(model.surfacedAt)
  const firstBatch = !model.initialized
  // 판정이 처음 보는 pane — 그 끝남 줄은 본 것으로만 적는다(S12). 대기 줄은 첫 묶음만 거른다(위 대기 분기).
  const fresh = new Set(input.paneIds.filter((paneId) => firstBatch || !known.has(paneId)))
  for (const paneId of input.paneIds) known.add(paneId)
  const raised: NotifyEvent[] = []
  // 이번에 선 완료는 다음 호출부터 결정한다 — 진짜 장부는 같은 상태 묶음을 한 렌더 늦게 반영한다(훅 주석). 같은 호출에서 정하면 보고 있지 않던 완료를 「보고 있음」 으로 버린다.
  const justRaised = new Set<string>()

  for (const row of input.rows) {
    if (row.kind === 'waiting') {
      if (lastWait.get(row.paneId) === row.at) continue
      lastWait.set(row.paneId, row.at)
      // 첫 묶음(재시작·재적재)에 이미 서 있던 대기는 본 것으로만 — 첫 묶음 뒤 새로 나타난 pane 이 곧장 대기면(워커 기동 직후 신뢰 프롬프트 등) 사건이다(S12 대기 정책).
      if (firstBatch) continue
      // main 재관측 — 이미 대기로 알던 pane 이 이력 없이(처음 본 것으로) 시각만 바뀌어 왔다. 같은 대기다(r2 Q).
      if (knownWaiting({ model, paneId: row.paneId, now: input.now }) && input.facts.get(row.paneId)?.firstSight === true) continue
      raised.push({ id: eventId({ kind: 'input', paneId: row.paneId, at: row.at }), kind: 'input', wait: row.wait, at: row.at, row, failure: null })
      continue
    }
    const seen = lastDone.get(row.paneId)
    if (seen !== undefined && row.at <= seen) continue
    lastDone.set(row.paneId, row.at)
    if (fresh.has(row.paneId) || row.closed) continue
    const facts = input.facts.get(row.paneId)
    if (facts === undefined || facts.firstSight) continue
    pending.set(row.paneId, { paneId: row.paneId, at: row.at, turnStart: facts.turnStart, turnStartSnapshot: facts.turnStartSnapshot, deadline: input.now + LATE_MATERIAL_WAIT_MS })
    justRaised.add(row.paneId)
  }

  // 대기 중 완료 — 그 pane 이 지금 같은 끝남 줄이 아니면(나를 기다림이 됐다 = S5 질문, 다시 돈다, 닫혔다) 버린다.
  // 묶음에서 빠진 pane(재연결 틈)은 상한까지 이어받는다 — 상한에도 없으면 닫힌 pane 처럼 버린다(r3 AC).
  // 돌아온 묶음에 그 끝남 줄이 없으면(받은 함 장부도 빠진 pane 의 완료를 지운다) 버린다 — 받은 함과 같은 판정(N2).
  const present = new Set(input.paneIds)
  for (const entry of [...pending.values()]) {
    if (!present.has(entry.paneId)) {
      if (input.now >= entry.deadline) pending.delete(entry.paneId)
      continue
    }
    const row = input.rows.find((candidate) => candidate.paneId === entry.paneId)
    if (row === undefined || row.kind !== 'done' || row.at !== entry.at) {
      pending.delete(entry.paneId)
      continue
    }
    if (justRaised.has(entry.paneId)) continue
    const facts = input.facts.get(entry.paneId)
    const outcomeArrived = facts !== undefined && facts.outcomeAt !== null && entry.turnStart !== null && facts.outcomeAt >= entry.turnStart
    if (!outcomeArrived && input.now < entry.deadline) continue
    pending.delete(entry.paneId)
    // 상한까지 이 턴의 결과가 안 왔다 — 줄 결과가 지난 턴의 것(결과 시각 < 이 턴 시작)이면 그 종류를 쓰지 않고 완료로 친다.
    // `agentDot` 의 신선도 규칙은 working 에서만 지난 결과를 거른다 — idle/done 에서는 지난 턴 실패·중단이 그대로 남는다(리뷰 r1 D).
    const staleOutcome = facts !== undefined && facts.outcomeAt !== null && entry.turnStart !== null && !entry.turnStartSnapshot && facts.outcomeAt < entry.turnStart
    const kind: NotifyKind = staleOutcome ? 'completed' : row.result
    raised.push({ id: eventId({ kind, paneId: row.paneId, at: row.at }), kind, wait: null, at: row.at, row, failure: kind === 'failed' ? (facts?.failure ?? null) : null })
  }

  const decisions: NotifyDecision[] = []
  for (const event of raised) {
    const reason = suppressedBy({ event, input, surfacedAt })
    if (reason === null) surfacedAt.set(event.row.worktreePath, input.now)
    decisions.push({ event, outcome: reason === null ? { kind: 'surface' } : { kind: 'suppressed', reason } })
  }
  return {
    model: { initialized: model.initialized || input.paneIds.length > 0, known, lastDone, lastWait, waiting: waitingOf({ model, input }), pending, surfacedAt },
    decisions,
  }
}

/** 판정 상태 둘 — 레포 pane · 개인 에이전트 대화(CORR-75). 서로의 쿨다운·대기 기억을 나누지 않는다. */
export type NotifyModels = { repo: NotifyModel; agent: NotifyModel }

export const EMPTY_NOTIFY_MODELS: NotifyModels = { repo: EMPTY_NOTIFY, agent: EMPTY_NOTIFY }

/**
 * 상태 묶음 하나 → 레포 결정(데스크톱 표면·결정 로그·폰) + 에이전트 결정(폰만 — D6 A). 훅과 시험이 이 함수 하나를 쓴다.
 * 에이전트 판정의 「첫 묶음」: 레포 판정이 이미 첫 묶음을 지났으면 처음 보는 대화는 첫 묶음이 아니다 — 에이전트 대화 0 으로 시작한 앱에서
 * 새 대화가 곧장 대기여도 사건이다(A6). 둘 다 처음이면(재시작·재적재 첫 묶음) 이미 선 대기는 본 것으로만(A3).
 * `deadline` = 다음에 다시 판정할 시각 — 레포의 대기 중 완료 상한(`nextDeadline`)과 에이전트 막힘 유예 끝 중 이른 것(A14). 훅이 이 시각에 타이머로 다시 부른다.
 */
export function notifyTick(models: NotifyModels, input: NotifyRoundInput): { models: NotifyModels; decisions: NotifyDecision[]; agentDecisions: NotifyDecision[]; deadline: number | null } {
  const repo = notifyStep(models.repo, input)
  const agentModel = models.repo.initialized && !models.agent.initialized ? { ...models.agent, initialized: true } : models.agent
  // 에이전트 줄은 대기 줄뿐이고 장부·워커를 비워 두므로 결정은 입력 필요뿐이다(H1 — `agentRowsOf`·`notifyInputOf`).
  const agent = notifyStep(agentModel, input.agents)
  const repoDeadline = nextDeadline(repo.model)
  const deadline = repoDeadline === null ? input.agentGraceEnd : input.agentGraceEnd === null ? repoDeadline : Math.min(repoDeadline, input.agentGraceEnd)
  return { models: { repo: repo.model, agent: agent.model }, decisions: repo.decisions, agentDecisions: agent.decisions, deadline }
}

/** 다음 판정의 「대기로 알고 있음」 — 묶음에 있는 pane 은 이번 줄로(풀림을 봤으면 빠진다), 빠진 pane 은 이전 값을 `WAIT_CARRY_MS` 까지 이어받는다(r3 AC). */
/** 판정이 그 pane 을 지금 대기로 알고 있나 — 묶음에서 빠져 이어받은 값은 `WAIT_CARRY_MS` 안에서만. */
function knownWaiting(input: { model: NotifyModel; paneId: string; now: number }): boolean {
  const absentSince = input.model.waiting.get(input.paneId)
  if (absentSince === undefined) return false
  return absentSince === null || input.now - absentSince < WAIT_CARRY_MS
}

function waitingOf(input: { model: NotifyModel; input: NotifyStepInput }): Map<string, number | null> {
  const now = input.input.now
  const present = new Set(input.input.paneIds)
  const next = new Map<string, number | null>()
  for (const row of input.input.rows) if (row.kind === 'waiting') next.set(row.paneId, null)
  for (const [paneId, absentSince] of input.model.waiting) {
    if (present.has(paneId)) continue
    const since = absentSince ?? now
    if (knownWaiting({ model: input.model, paneId, now })) next.set(paneId, since)
  }
  return next
}

function suppressedBy(input: { event: NotifyEvent; input: NotifyStepInput; surfacedAt: ReadonlyMap<string, number> }): NotifySuppressed | null {
  const { event, surfacedAt } = input
  const { settings, workers, watching, ledger, now } = input.input
  if (!settings.notifyEnabled) return 'disabled'
  const completion = event.kind !== 'input'
  if (completion ? !settings.notifyTaskComplete : !settings.notifyInputNeeded) return 'kind_off'
  if (completion && workers.has(event.row.paneId)) return 'worker'
  if (settings.notifySuppressWhenFocused) {
    if (watching === event.row.paneId) return 'watching'
    // 보고 있던 중의 완료·이미 확인한 완료 — 진짜 장부에 그 완료가 없다(받은 함 끝남 줄도 없다).
    if (completion && (ledger.get(event.row.paneId)?.at ?? -Infinity) < event.at) return 'watching'
  }
  const last = surfacedAt.get(event.row.worktreePath)
  // 양방향 창 — 시계가 되감겨도(last 가 now 보다 뒤) 그 열쇠가 영영 갇히지 않게 차이의 절댓값으로 본다.
  if (last !== undefined && Math.abs(now - last) < NOTIFY_COOLDOWN_MS) return 'cooldown'
  return null
}

/** 사건이 대기 중인 완료를 가졌으면 다음에 다시 볼 시각(가장 이른 상한). 없으면 null. 에이전트 판정은 완료를 기다리지 않는다(대기 줄뿐). */
export function nextDeadline(model: NotifyModel): number | null {
  let earliest: number | null = null
  for (const entry of model.pending.values()) if (earliest === null || entry.deadline < earliest) earliest = entry.deadline
  return earliest
}

// --- 문구 (N11 문구 표) ------------------------------------------------------------------------------------

export const NOTIFY_KIND_TITLE: Record<NotifyKind, string> = {
  completed: '작업 완료',
  failed: '작업 실패',
  interrupted: '작업 중단',
  input: '입력 필요',
}

export const NOTIFY_WAIT_TEXT: Record<InboxWait, string> = {
  question: '질문에 대한 답을 기다립니다',
  permission: '권한 승인을 기다립니다',
  login: '로그인이 필요합니다',
  trust: '신뢰 확인이 필요합니다',
  update: '업데이트 확인이 필요합니다',
  other: '막혀 있습니다 — 화면을 확인하세요',
}

/** 알림 제목·본문 — 제목 = 「종류 — worktree」, 본문 = 행 제목(+ 사유·실패 원문 한 줄). OS 알림과 대체 토스트가 같이 쓴다. */
export function notifyText(event: Pick<NotifyEvent, 'kind' | 'wait' | 'row' | 'failure'>): { title: string; body: string } {
  const title = `${NOTIFY_KIND_TITLE[event.kind]} — ${event.row.worktreeName}`
  switch (event.kind) {
    case 'input':
      return { title, body: `${event.row.title} · ${NOTIFY_WAIT_TEXT[event.wait ?? 'other']}` }
    case 'failed':
      return { title, body: event.failure === null ? event.row.title : `${event.row.title} · ${oneLine(event.failure)}` }
    case 'completed':
    case 'interrupted':
      return { title, body: event.row.title }
  }
}

function oneLine(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > 120 ? `${line.slice(0, 119)}…` : line
}

export const TEST_NOTIFY_TEXT = { title: 'corral 테스트 알림', body: '알림이 이렇게 보입니다.' } as const
/** 테스트 알림 id 접두사 — 대체 토스트가 테스트 문구를 쓰는 것은 이 id 뿐이다(리뷰 r2 V). */
export const TEST_NOTIFY_ID_PREFIX = 'test:'
/** 이 렌더러가 보낸 기록이 없는 id(재적재 전 사건 등)의 대체 토스트 — 이동할 곳을 모른다. */
export const UNKNOWN_NOTIFY_TEXT = { title: 'corral 알림', body: 'corral 알림을 OS 가 표시하지 못했습니다.' } as const

// --- 표면 요청 (N5①·N6①) -------------------------------------------------------------------------------------

/** 표면으로 낼 사건 → main 요청. 소리 선택·음량은 그대로 실어 보내고 main 이 OS 알림 `silent`·앱 재생을 정한다(`soundPlan`). */
export function notifyRequestOf(input: { event: Pick<NotifyEvent, 'id' | 'kind' | 'wait' | 'row' | 'failure'>; settings: Pick<Settings, 'notifySound' | 'notifySoundVolume'> }): DesktopNotifyRequest {
  const text = notifyText(input.event)
  return { id: input.event.id, title: text.title, body: text.body, sound: input.settings.notifySound, volume: input.settings.notifySoundVolume }
}

/** Dock 배지 수 — 받은 함 줄 수. 전체·배지가 꺼졌거나 0 이면 숨김(null). */
export function badgeCountOf(input: { count: number; settings: Pick<Settings, 'notifyEnabled' | 'notifyDockBadge'> }): number | null {
  if (!input.settings.notifyEnabled || !input.settings.notifyDockBadge || input.count <= 0) return null
  return input.count
}

/** 사건 판정 로그 한 줄의 칸 — 사용자 내용(제목·질문·프롬프트)은 넣지 않는다. */
export function decisionLogOf(input: { decision: NotifyDecision; now: number }): NotifyDecisionLog {
  const { event, outcome } = input.decision
  return { id: event.id, kind: event.kind, wait: event.wait, paneId: event.row.paneId, at: event.at, decidedAt: input.now, decision: outcome.kind === 'surface' ? 'surface' : outcome.reason }
}

/** 폰 통로로 넘기는 결정 (LIFE-855) — 판정 결과를 그대로 옮긴다(main 은 다시 판정하지 않는다). 누름 대상은 받은 함 줄 key(= 폰 목록 채널 id). */
export function phoneDecisionOf(decision: NotifyDecision): PhoneNotifyDecision {
  const { event, outcome } = decision
  return { id: event.id, kind: event.kind, wait: event.wait, at: event.at, decision: outcome.kind === 'surface' ? 'surface' : outcome.reason, channel: event.row.key, worktree: event.row.worktreeName, title: event.row.title }
}

/** 에이전트 대화의 폰 결정 (CORR-75) — 레포 결정과 같은 모양 + `requires: 'agents'`(그 이름을 `hello.client.accepts` 에 실은 연결만 받는다 — D4). */
export function agentPhoneDecisionOf(decision: NotifyDecision): PhoneNotifyDecision {
  return { ...phoneDecisionOf(decision), requires: 'agents' }
}
