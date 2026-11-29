// K4 — corral 상태 → Orca 점 대응표의 **모든 칸** (`specs/LIFE-467-sidebar/raw/claude/k4-dot-map.md`).
// 표의 한 행 = 이 파일의 한 `it`. 대응 못 하는 칸을 조용히 idle 로 떨어뜨리지 않는지까지 본다.
import { describe, expect, it } from 'vitest'
import type { AgentStatus, AgentTransition, BlockedReason, SessionLifecycle, SessionQuestion, TurnOutcome } from '../../shared/types.js'
import { AGENT_DOT_LABEL, AGENT_DOT_ORDER, agentDot } from './agent-dot.js'

const NO_SOURCE: SessionLifecycle = { state: 'unknown', reason: 'no-source' }
const EMPTY_KNOWN: SessionLifecycle = { state: 'known', tasks: [], taskOverflow: 0, subagents: [], subagentOverflow: 0 }
const SHELL_TASK: SessionLifecycle = { state: 'known', tasks: [{ id: 'b1', kind: 'shell', label: 'npm test', startedAt: 1 }], taskOverflow: 0, subagents: [], subagentOverflow: 0 }
const WITH_SUBAGENT: SessionLifecycle = {
  state: 'known', tasks: [{ id: 'b1', kind: 'shell', label: 'npm test', startedAt: 1 }], taskOverflow: 0,
  subagents: [{ id: 's1', name: null, description: null, agentType: null, background: true, startedAt: 1, status: 'running' }], subagentOverflow: 0,
}
const QUESTION: SessionQuestion[] = [{ question: 'Continue?', header: null, options: [{ label: 'Yes', description: null }], multiSelect: false }]

function dot(input: {
  status: AgentStatus
  reason?: BlockedReason | null
  questions?: SessionQuestion[] | null
  outcome?: TurnOutcome | null
  lifecycle?: SessionLifecycle
  freshness?: { observedAt: number; observedVia: 'event' | 'snapshot'; outcomeAt: number | null } | null
  asker?: { askedAt: number | null; history: AgentTransition[] } | null
}) {
  return agentDot({
    agentStatus: input.status,
    blockedReason: input.reason ?? null,
    pendingQuestions: input.questions ?? null,
    turnOutcome: input.outcome ?? null,
    lifecycle: input.lifecycle ?? NO_SOURCE,
    freshness: input.freshness ?? null,
    asker: input.asker ?? null,
  })
}

describe('agentDot — K4 대응표', () => {
  it('working → working(스피너)', () => expect(dot({ status: 'working' })).toBe('working'))
  it('idle → idle(흐린 점)', () => expect(dot({ status: 'idle' })).toBe('idle'))
  it('done → done(체크)', () => expect(dot({ status: 'done' })).toBe('done'))
  it('unknown → unverifiable(점선 원) — idle 로 떨어뜨리지 않는다', () => expect(dot({ status: 'unknown' })).toBe('unverifiable'))

  it('blocked + question → waiting(질문 아이콘)', () => expect(dot({ status: 'blocked', reason: 'question' })).toBe('waiting'))
  it('blocked + permission → waiting(질문 아이콘 — Orca permission 과 같은 그림)', () => expect(dot({ status: 'blocked', reason: 'permission' })).toBe('waiting'))
  it('blocked + unknown 사유 + 대기 질문 → waiting (네이티브 실측: claude 질문 대기의 사유가 unknown)', () =>
    expect(dot({ status: 'blocked', reason: 'unknown', questions: QUESTION })).toBe('waiting'))
  it('blocked + null 사유 + 대기 질문 → waiting', () => expect(dot({ status: 'blocked', questions: QUESTION })).toBe('waiting'))
  it('blocked + trust → blocked(빨간 점)', () => expect(dot({ status: 'blocked', reason: 'trust' })).toBe('blocked'))
  it('blocked + login → blocked', () => expect(dot({ status: 'blocked', reason: 'login' })).toBe('blocked'))
  it('blocked + update → blocked', () => expect(dot({ status: 'blocked', reason: 'update' })).toBe('blocked'))
  it('blocked + unknown 사유(질문 없음) → blocked', () => expect(dot({ status: 'blocked', reason: 'unknown' })).toBe('blocked'))
  it('blocked + null 사유 → blocked', () => expect(dot({ status: 'blocked' })).toBe('blocked'))
  it('blocked + 빈 질문 배열 → blocked (빈 배열은 질문이 아니다)', () => expect(dot({ status: 'blocked', questions: [] })).toBe('blocked'))
  it('blocked 는 턴 결과·monitoring 보다 앞선다 — 사람을 기다리는 게 먼저다', () =>
    expect(dot({ status: 'blocked', outcome: { outcome: 'interrupted', reason: null }, lifecycle: SHELL_TASK })).toBe('blocked'))

  it('idle + turnOutcome interrupted → interrupted(빨간 점)', () => expect(dot({ status: 'idle', outcome: { outcome: 'interrupted', reason: null } })).toBe('interrupted'))
  it('done + turnOutcome interrupted → interrupted', () => expect(dot({ status: 'done', outcome: { outcome: 'interrupted', reason: 'x' } })).toBe('interrupted'))
  it('working + turnOutcome interrupted → interrupted (grok 은 턴 뒤에도 working 을 준다)', () =>
    expect(dot({ status: 'working', outcome: { outcome: 'interrupted', reason: null } })).toBe('interrupted'))
  // R2 — 새 턴의 working 이 결과 판독(1.5s 폴링)보다 먼저 온 시간차
  it('working 진입(event)이 결과 기록 시각보다 뒤면 → working (지난 턴의 중단을 안 그린다)', () =>
    expect(dot({ status: 'working', outcome: { outcome: 'interrupted', reason: null }, freshness: { observedAt: 5000, observedVia: 'event', outcomeAt: 4000 } })).toBe('working'))
  it('같은 시간차의 failed 도 → working', () =>
    expect(dot({ status: 'working', outcome: { outcome: 'failed', error: 'x' }, freshness: { observedAt: 5000, observedVia: 'event', outcomeAt: 4000 } })).toBe('working'))
  it('working 이 결과보다 먼저 시작됐으면(grok 의 턴 뒤 working) → 결과가 이긴다', () =>
    expect(dot({ status: 'working', outcome: { outcome: 'interrupted', reason: null }, freshness: { observedAt: 3000, observedVia: 'event', outcomeAt: 4000 } })).toBe('interrupted'))
  it('진입 시각이 snapshot(처음 본 시각)이면 비교 근거가 없다 → 결과를 믿는다', () =>
    expect(dot({ status: 'working', outcome: { outcome: 'interrupted', reason: null }, freshness: { observedAt: 5000, observedVia: 'snapshot', outcomeAt: 4000 } })).toBe('interrupted'))
  it('결과 시각이 없으면(출처에 시각 근거 없음) → 결과를 믿는다', () =>
    expect(dot({ status: 'working', outcome: { outcome: 'failed', error: null }, freshness: { observedAt: 5000, observedVia: 'event', outcomeAt: null } })).toBe('failed'))
  it('idle 은 신선도와 무관하게 결과를 쓴다 — 끝난 턴이다', () =>
    expect(dot({ status: 'idle', outcome: { outcome: 'interrupted', reason: null }, freshness: { observedAt: 5000, observedVia: 'event', outcomeAt: 4000 } })).toBe('interrupted'))
  // fix-r2 S1 — review r2 재현 숫자: chat_history 활동 4000 · working 이벤트 5000 · updates 결과 6(초) → 판독층 turnOutcomeAt 6999
  // (`main/transcript-sidecar.test.ts` 가 판독 값을 잠근다). r1 판은 활동 시각 4000 과 견줘 셋 다 working 이었다.
  it.each([
    [{ outcome: 'interrupted', reason: 'cancelled' }, 'interrupted'],
    [{ outcome: 'failed', error: 'error' }, 'failed'],
    [{ outcome: 'failed', error: 'rate_limit' }, 'failed'],
  ] as const)('형제 파일에만 쌓인 최신 결과(%o)는 working 이벤트보다 늦다 → %s (S1)', (outcome, want) =>
    expect(dot({ status: 'working', outcome, freshness: { observedAt: 5000, observedVia: 'event', outcomeAt: 6999 } })).toBe(want))
  it('지난 턴 결과(2999) 뒤 working 이벤트(5000) → working — r1 반례는 그대로 (S1)', () =>
    expect(dot({ status: 'working', outcome: { outcome: 'interrupted', reason: 'cancelled' }, freshness: { observedAt: 5000, observedVia: 'event', outcomeAt: 2999 } })).toBe('working'))
  // fix-r3 T1 — review r3 재현 입력: working 이벤트 5000, 결과 레코드에 시각이 없어 판독층이 outcomeAt null 을 준다
  // (`main/transcript-sidecar.test.ts` 가 claude·codex 판독 값을 잠근다). r2 판은 앞 레코드 시각 4000 을 받아 working 이었다.
  it('claude 결과 레코드에 시각 없음(outcomeAt null) → failed 유지 (T1)', () =>
    expect(dot({ status: 'working', outcome: { outcome: 'failed', error: 'rate_limit' }, freshness: { observedAt: 5000, observedVia: 'event', outcomeAt: null } })).toBe('failed'))
  it('codex 결과 레코드에 시각 없음(outcomeAt null) → interrupted 유지 (T1)', () =>
    expect(dot({ status: 'working', outcome: { outcome: 'interrupted', reason: 'interrupted' }, freshness: { observedAt: 5000, observedVia: 'event', outcomeAt: null } })).toBe('interrupted'))
  it('r2 판이 준 값(앞 레코드 시각 4000)이면 working 이었다 — 대조 (T1)', () =>
    expect(dot({ status: 'working', outcome: { outcome: 'failed', error: 'rate_limit' }, freshness: { observedAt: 5000, observedVia: 'event', outcomeAt: 4000 } })).toBe('working'))
  it('idle + turnOutcome failed → failed(빨간 점)', () => expect(dot({ status: 'idle', outcome: { outcome: 'failed', error: 'rate_limit' } })).toBe('failed'))
  it('idle + turnOutcome completed → idle', () => expect(dot({ status: 'idle', outcome: { outcome: 'completed' } })).toBe('idle'))
  it('interrupted 는 monitoring 보다 앞선다 (Orca interrupted 우선)', () =>
    expect(dot({ status: 'idle', outcome: { outcome: 'interrupted', reason: null }, lifecycle: SHELL_TASK })).toBe('interrupted'))

  it('idle + 에이전트 아닌 백그라운드 작업 → monitoring(Activity)', () => expect(dot({ status: 'idle', lifecycle: SHELL_TASK })).toBe('monitoring'))
  it('done + 백그라운드 작업 → monitoring', () => expect(dot({ status: 'done', lifecycle: SHELL_TASK })).toBe('monitoring'))
  it('working + 턴 결과 + 백그라운드 작업 → monitoring (isMonitoring 한 곳)', () =>
    expect(dot({ status: 'working', outcome: { outcome: 'completed' }, lifecycle: SHELL_TASK })).toBe('monitoring'))
  it('working + 턴 결과 없음 + 백그라운드 작업 → working (도는 턴)', () => expect(dot({ status: 'working', lifecycle: SHELL_TASK })).toBe('working'))
  it('서브에이전트가 살아 있으면 monitoring 이 아니다 — 자식 행이 있는 상태', () => expect(dot({ status: 'idle', lifecycle: WITH_SUBAGENT })).toBe('idle'))
  it('열린 작업이 없으면 monitoring 이 아니다', () => expect(dot({ status: 'idle', lifecycle: EMPTY_KNOWN })).toBe('idle'))

  it('순서표는 점 9종을 한 번씩 담는다 · 라벨도 전부 있다', () => {
    expect(new Set(AGENT_DOT_ORDER).size).toBe(9)
    for (const value of AGENT_DOT_ORDER) expect(AGENT_DOT_LABEL[value].length).toBeGreaterThan(0)
  })
})

// LIFE-867 — herdr 가 질문 대화상자를 done(포커스 중이면 idle)으로 보는 「가짜 끝남」. 01-criteria 상태 표의 한 행 = 한 `it`.
describe('agentDot — 끝남 보고 중 대기 질문 (LIFE-867 상태 표)', () => {
  const INTERRUPTED: TurnOutcome = { outcome: 'interrupted', reason: null }
  const FAILED: TurnOutcome = { outcome: 'failed', error: 'x' }
  it('done + 대기 질문 → waiting', () => expect(dot({ status: 'done', questions: QUESTION })).toBe('waiting'))
  it('idle + 대기 질문 → waiting', () => expect(dot({ status: 'idle', questions: QUESTION })).toBe('waiting'))
  it.each([INTERRUPTED, FAILED])('done·idle + 대기 질문 + 턴 결과 %o → waiting (질문이 결과보다 새롭다)', (outcome) => {
    expect(dot({ status: 'done', questions: QUESTION, outcome })).toBe('waiting')
    expect(dot({ status: 'idle', questions: QUESTION, outcome })).toBe('waiting')
  })
  it('done·idle + 대기 질문 + 백그라운드 작업 → waiting (사람을 기다리는 게 감시보다 먼저 — 해석)', () => {
    expect(dot({ status: 'done', questions: QUESTION, lifecycle: SHELL_TASK })).toBe('waiting')
    expect(dot({ status: 'idle', questions: QUESTION, lifecycle: SHELL_TASK })).toBe('waiting')
  })
  it.each([null, []])('done·idle + 질문 없음(%o) → 지금 그대로', (questions) => {
    expect(dot({ status: 'done', questions })).toBe('done')
    expect(dot({ status: 'idle', questions })).toBe('idle')
    expect(dot({ status: 'done', questions, outcome: INTERRUPTED })).toBe('interrupted')
    expect(dot({ status: 'idle', questions, outcome: FAILED })).toBe('failed')
    expect(dot({ status: 'done', questions, lifecycle: SHELL_TASK })).toBe('monitoring')
  })
  it('working + 대기 질문 → working 그대로 (답한 직후 판독이 늦는 창)', () => {
    expect(dot({ status: 'working', questions: QUESTION })).toBe('working')
    expect(dot({ status: 'working', questions: QUESTION, outcome: INTERRUPTED })).toBe('interrupted')
  })
  it('blocked + 대기 질문 → waiting 그대로 — 사유가 trust 여도', () => {
    expect(dot({ status: 'blocked', reason: 'trust', questions: QUESTION })).toBe('waiting')
    expect(dot({ status: 'blocked', reason: 'trust' })).toBe('blocked')
  })
  it('unknown + 대기 질문 → unverifiable 그대로', () => expect(dot({ status: 'unknown', questions: QUESTION })).toBe('unverifiable'))
})

// LIFE-867 C3ⓔ — 질문을 낸 프로세스가 사라진 뒤 같은 세션이 재개되면 기록 꼬리에 답 없는 질문이 남는다(m1-probe). pane 이력으로 가른다.
describe('agentDot — 재개된 세션의 남은 질문 (LIFE-867 C3ⓔ)', () => {
  const at = (status: AgentStatus, observedAt: number): AgentTransition => ({ status, observedAt, observedVia: 'event' })
  // 질문 기록 1000 · blocked 1010 · 프로세스 죽음(unknown) 2000 · 재개 idle 3000 — 이력은 최신 우선.
  const RESUMED = { askedAt: 1000, history: [at('unknown', 2000), at('blocked', 1010), at('working', 500)] }
  it('질문 뒤 unknown(에이전트 없음)을 거쳐 붙은 idle·done → waiting 아님', () => {
    expect(dot({ status: 'idle', questions: QUESTION, asker: RESUMED })).toBe('idle')
    expect(dot({ status: 'done', questions: QUESTION, asker: RESUMED })).toBe('done')
  })
  it('정상 장면 — 질문 대화상자가 떠 있는 채 blocked → done(좁은 폭) · 바로 done → waiting', () => {
    expect(dot({ status: 'done', questions: QUESTION, asker: { askedAt: 1000, history: [at('blocked', 1010), at('working', 500)] } })).toBe('waiting')
    expect(dot({ status: 'done', questions: QUESTION, asker: { askedAt: 1000, history: [at('working', 500)] } })).toBe('waiting')
  })
  it('질문보다 앞의 unknown(기동 중)은 세지 않는다 → waiting', () =>
    expect(dot({ status: 'done', questions: QUESTION, asker: { askedAt: 1000, history: [at('working', 600), at('unknown', 100)] } })).toBe('waiting'))
  it('재개 뒤 새로 낸 질문(기록이 unknown 보다 뒤) → waiting', () =>
    expect(dot({ status: 'idle', questions: QUESTION, asker: { askedAt: 4000, history: RESUMED.history } })).toBe('waiting'))
  it('재료가 없으면(이력·질문 시각 모름) 질문을 믿는다 → waiting', () => {
    expect(dot({ status: 'idle', questions: QUESTION })).toBe('waiting')
    expect(dot({ status: 'idle', questions: QUESTION, asker: { askedAt: null, history: RESUMED.history } })).toBe('waiting')
  })
  it('경계 — 질문 레코드와 같은 ms 의 unknown 은 세지 않는다(질문을 남기는 쪽, 해석 5) → waiting', () =>
    expect(dot({ status: 'idle', questions: QUESTION, asker: { askedAt: 2000, history: [at('unknown', 2000)] } })).toBe('waiting'))
  it('blocked 갈래는 이력과 무관하다 — 화면에 대화상자가 있다', () =>
    expect(dot({ status: 'blocked', questions: QUESTION, asker: RESUMED })).toBe('waiting'))
})
