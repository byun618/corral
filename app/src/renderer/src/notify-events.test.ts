// 데스크톱 알림 사건 판정 (LIFE-854) — 01-criteria N1 상태 표 S1~S16 · N2 한 판정 · N7③ 토글 · N8 쿨다운 · N11 문구 · N5①②·N6① 표면 요청.
// 행마다 시험 이름 앞에 행 번호를 단다(판정표 근거 = 시험 이름).
import { describe, expect, it } from 'vitest'
import { workerLineage } from '../../shared/inbox.fixture.js'
import type { InboxRow } from '../../shared/inbox.js'
import { brief, makeWorld, NOW, type World } from './notify-events.fixture.js'
import { DEFAULT_SETTINGS } from '../../shared/terminal-settings.js'
import { badgeCountOf, decisionLogOf, EMPTY_NOTIFY, LATE_MATERIAL_WAIT_MS, NOTIFY_COOLDOWN_MS, notifyRequestOf, notifyStep, notifyText, WAIT_CARRY_MS, type NotifyDecision } from './notify-events.js'

const A = '/fx/repo/.wt/a'
const B = '/fx/repo/.wt/b'
const T = NOW // 기준 — 첫 묶음은 T 에 본다

/** 기본 세계: 코디 claude pane `p`(같은 worktree 에 `q` 하나 더), 다른 worktree 의 `r`. 첫 묶음을 T 에 본다. */
function world(extra: Parameters<typeof makeWorld>[0]['panes'] = []): World {
  const w = makeWorld({
    panes: [
      { id: 'p', worktree: A, agent: 'claude', session: true },
      { id: 'q', worktree: A, agent: 'claude', session: true },
      { id: 'r', worktree: B, agent: 'claude', session: true },
      ...extra,
    ],
  })
  expect(w.tick(T)).toEqual([])
  return w
}

/** pane 하나가 한 턴을 돈다 — working(at) → idle(at+1000). 끝난 시각을 돌려준다. */
function turn(w: World, input: { paneId: string; at: number; end?: 'idle' | 'done' }): number {
  w.move({ paneId: input.paneId, status: 'working', at: input.at })
  expect(w.tick(input.at + 10)).toEqual([])
  const end = input.at + 1000
  w.move({ paneId: input.paneId, status: input.end ?? 'idle', at: end })
  return end
}

/** 끝난 뒤 늦은 재료 없이 상한까지 — 사이 묶음 하나(재료 없음), 상한 지난 묶음 하나. */
function settle(w: World, end: number): NotifyDecision[] {
  return [...w.tick(end + 20), ...w.tick(end + 500), ...w.tick(end + 20 + LATE_MATERIAL_WAIT_MS)]
}

describe('N1 상태 표', () => {
  it('S1 코디 pane, 보고 있지 않음, working → idle, 결과 완료 → 완료 1 (상한에서)', () => {
    const w = world()
    const end = turn(w, { paneId: 'p', at: T + 1000 })
    expect(w.tick(end + 20)).toEqual([]) // 막 끝남 — 늦은 재료를 기다린다
    expect(w.tick(end + 1500)).toEqual([])
    expect(brief(w.tick(end + 20 + LATE_MATERIAL_WAIT_MS))).toEqual([['completed', 'p', 'surface']])
  })

  it('S1 결과 기록이 그 턴 안에 오면(턴 결과 시각 ≥ 턴 시작) 상한 전에 완료 1', () => {
    const w = world()
    const end = turn(w, { paneId: 'p', at: T + 1000 })
    expect(w.tick(end + 20)).toEqual([])
    w.digest({ paneId: 'p', patch: { turnOutcome: { outcome: 'completed' }, turnOutcomeAt: end - 5 } })
    expect(brief(w.tick(end + 1500))).toEqual([['completed', 'p', 'surface']])
  })

  it('S1 결과 기록이 전이와 같은 묶음에 와도 완료 1 — 진짜 장부가 한 렌더 늦게 반영돼도 「보고 있음」 으로 버리지 않는다', () => {
    const w = world()
    w.move({ paneId: 'p', status: 'working', at: T + 1000 })
    w.tick(T + 1010)
    w.move({ paneId: 'p', status: 'idle', at: T + 2000 })
    w.digest({ paneId: 'p', patch: { turnOutcome: { outcome: 'completed' }, turnOutcomeAt: T + 1990 } })
    expect(brief([...w.tick(T + 2010), ...w.tick(T + 2010 + LATE_MATERIAL_WAIT_MS)])).toEqual([['completed', 'p', 'surface']])
  })

  it('S2 턴 결과가 실패(늦게 옴) → 실패 1, 완료 0', () => {
    const w = world()
    const end = turn(w, { paneId: 'p', at: T + 1000 })
    expect(w.tick(end + 20)).toEqual([])
    expect(w.tick(end + 600)).toEqual([])
    w.digest({ paneId: 'p', patch: { turnOutcome: { outcome: 'failed', error: 'rate_limit' }, turnOutcomeAt: end - 5 } })
    const decided = [...w.tick(end + 1500), ...w.tick(end + 20 + LATE_MATERIAL_WAIT_MS)]
    expect(brief(decided)).toEqual([['failed', 'p', 'surface']])
    expect(decided[0]?.event.failure).toBe('rate_limit')
  })

  it('S2 실패가 상한 직전에 와도 실패 — 상한 안의 마지막 묶음까지 기다린다', () => {
    const w = world()
    const end = turn(w, { paneId: 'p', at: T + 1000 })
    expect(w.tick(end + 20)).toEqual([])
    expect(w.tick(end + 1500)).toEqual([])
    w.digest({ paneId: 'p', patch: { turnOutcome: { outcome: 'failed', error: null }, turnOutcomeAt: end - 5 } })
    expect(brief(w.tick(end + LATE_MATERIAL_WAIT_MS - 100))).toEqual([['failed', 'p', 'surface']])
  })

  it('S3 턴 결과 중단 → 중단 1', () => {
    const w = world()
    const end = turn(w, { paneId: 'p', at: T + 1000 })
    w.digest({ paneId: 'p', patch: { turnOutcome: { outcome: 'interrupted', reason: null }, turnOutcomeAt: end - 5 } })
    expect(brief(settle(w, end))).toEqual([['interrupted', 'p', 'surface']])
  })

  it('S4 질문·권한 대기 진입 → 입력 필요 1(사유 질문/권한), 바로', () => {
    const w = world()
    w.move({ paneId: 'p', status: 'working', at: T + 1000 })
    w.tick(T + 1010)
    w.move({ paneId: 'p', status: 'blocked', at: T + 2000, reason: 'question' })
    const first = w.tick(T + 2010)
    expect(brief(first)).toEqual([['input', 'p', 'surface']])
    expect(first[0]?.event.wait).toBe('question')
    w.move({ paneId: 'r', status: 'working', at: T + 3000 })
    w.tick(T + 3010)
    w.move({ paneId: 'r', status: 'blocked', at: T + 4000, reason: 'permission' })
    const second = w.tick(T + 4010)
    expect(brief(second)).toEqual([['input', 'r', 'surface']])
    expect(second[0]?.event.wait).toBe('permission')
  })

  it('S5 claude 질문 대기를 herdr 가 done 으로 보고 → 뒤이어 pendingQuestions → 입력 필요 1, 완료 0', () => {
    const w = world()
    const end = turn(w, { paneId: 'p', at: T + 1000, end: 'done' })
    expect(w.tick(end + 20)).toEqual([]) // 완료처럼 보이는 순간 — 내지 않는다
    expect(w.tick(end + 600)).toEqual([]) // 재료 없는 묶음 하나 더 — 아직 기다린다
    w.digest({ paneId: 'p', patch: { pendingQuestions: [{ question: '가짜 질문', header: null, options: [], multiSelect: null }], pendingQuestionsAt: end - 10 } })
    const decided = [...w.tick(end + 1500), ...w.tick(end + 20 + LATE_MATERIAL_WAIT_MS), ...w.tick(end + 10_000)]
    expect(brief(decided)).toEqual([['input', 'p', 'surface']])
    expect(decided[0]?.event.wait).toBe('question')
    expect(decided[0]?.event.at).toBe(end) // 기준 시각 = 상태 진입(N10)
  })

  it('S6 blocked 로그인·신뢰·업데이트·그 밖 진입 → 입력 필요 1(그 사유) (Q1)', () => {
    const w = world([{ id: 's', worktree: '/fx/repo/.wt/c', agent: 'claude', session: true }, { id: 't', worktree: '/fx/repo/.wt/d', agent: 'claude', session: true }])
    const reasons = [['p', 'login'], ['r', 'trust'], ['s', 'update'], ['t', 'unknown']] as const
    let at = T + 1000
    const waits: Array<string | null> = []
    for (const [paneId, reason] of reasons) {
      w.move({ paneId, status: 'blocked', at, reason })
      const decided = w.tick(at + 10)
      expect(brief(decided)).toEqual([['input', paneId, 'surface']])
      waits.push(decided[0]?.event.wait ?? null)
      at += NOTIFY_COOLDOWN_MS + 1000
    }
    expect(waits).toEqual(['login', 'trust', 'update', 'other'])
  })

  it('S7 워커 pane 완료(완료·실패·중단 모양) → 사건 없음(억제 사유 worker)', () => {
    const w = world()
    w.lineage(workerLineage(['p']))
    const end = turn(w, { paneId: 'p', at: T + 1000 })
    expect(brief(settle(w, end))).toEqual([['completed', 'p', 'worker']])
    const end2 = turn(w, { paneId: 'p', at: end + 10_000 })
    w.digest({ paneId: 'p', patch: { turnOutcome: { outcome: 'failed', error: null }, turnOutcomeAt: end2 - 5 } })
    expect(brief(settle(w, end2))).toEqual([['failed', 'p', 'worker']])
    const end3 = turn(w, { paneId: 'p', at: end2 + 10_000 })
    w.digest({ paneId: 'p', patch: { turnOutcome: { outcome: 'interrupted', reason: null }, turnOutcomeAt: end3 - 5 } })
    expect(brief(settle(w, end3))).toEqual([['interrupted', 'p', 'worker']])
  })

  it('S8 워커 pane 입력 필요 → 입력 필요 1', () => {
    const w = world()
    w.lineage(workerLineage(['p']))
    w.move({ paneId: 'p', status: 'blocked', at: T + 1000, reason: 'permission' })
    expect(brief(w.tick(T + 1010))).toEqual([['input', 'p', 'surface']])
  })

  it('S9 보고 있는 pane 의 완료 또는 입력 필요 → 없음(억제 사유 watching)', () => {
    const w = world()
    w.watch({ paneId: 'p', since: T - 5000 })
    const end = turn(w, { paneId: 'p', at: T + 1000 })
    expect(brief(settle(w, end))).toEqual([['completed', 'p', 'watching']])
    w.move({ paneId: 'p', status: 'blocked', at: end + 10_000, reason: 'question' })
    expect(brief(w.tick(end + 10_010))).toEqual([['input', 'p', 'watching']])
  })

  it('S9 보고 있다가 상한 전에 떠나도 — 보고 있던 중 끝난 완료는 장부에 없어 억제', () => {
    const w = world()
    w.watch({ paneId: 'p', since: T - 5000 })
    const end = turn(w, { paneId: 'p', at: T + 1000 })
    expect(w.tick(end + 20)).toEqual([])
    w.watch(null)
    expect(brief([...w.tick(end + 1500), ...w.tick(end + 20 + LATE_MATERIAL_WAIT_MS)])).toEqual([['completed', 'p', 'watching']])
  })

  it('S10 같은 worktree, 보고 있지 않은 다른 pane 의 완료 → 완료 1', () => {
    const w = world()
    w.watch({ paneId: 'p', since: T - 5000 })
    const end = turn(w, { paneId: 'q', at: T + 1000 })
    expect(brief(settle(w, end))).toEqual([['completed', 'q', 'surface']])
  })

  it('S11 기동 반짝임(unknown → working → idle, 사람 발화 없음) → 없음', () => {
    const w = world([{ id: 'x', worktree: '/fx/repo/.wt/c', agent: 'codex' }])
    w.move({ paneId: 'x', status: 'unknown', at: T + 500 })
    w.tick(T + 510)
    const end = turn(w, { paneId: 'x', at: T + 1000 })
    expect(settle(w, end)).toEqual([])
    expect(w.tick(end + 20_000)).toEqual([])
  })

  it('S12 앱 재시작·렌더러 재적재 직후 이미 done 인 pane(첫 묶음·처음 보는 done) → 없음', () => {
    // 첫 묶음에 이미 done (main 이 처음 본 pane — 이력 없음)
    const fresh = makeWorld({ panes: [{ id: 'p', worktree: A, agent: 'claude', session: true }], start: { p: 'done' } })
    expect(fresh.tick(T)).toEqual([])
    expect(fresh.tick(T + LATE_MATERIAL_WAIT_MS + 100)).toEqual([])
    // 이력이 있는 done 을 들고 있는 상태에서 렌더러 재적재
    const w = world()
    const end = turn(w, { paneId: 'p', at: T + 1000, end: 'done' })
    expect(brief(settle(w, end))).toEqual([['completed', 'p', 'surface']])
    w.reload()
    expect(w.tick(end + 30_000)).toEqual([])
    expect(w.tick(end + 30_000 + LATE_MATERIAL_WAIT_MS + 100)).toEqual([])
  })

  it('S12 첫 묶음 뒤 새로 나타난 pane 이 이미 done(이력 있음 — 다른 화면에서 돈 턴) → 없음', () => {
    const w = world()
    w.appear({ id: 'n', worktree: A, agent: 'claude', session: true }, [
      ['working', T - 9000],
      ['done', T - 8000],
    ])
    expect(w.tick(T + 100)).toEqual([])
    expect(w.tick(T + 100 + LATE_MATERIAL_WAIT_MS + 100)).toEqual([])
    // 그 뒤의 새 턴은 사건이다
    const end = turn(w, { paneId: 'n', at: T + 10_000 })
    expect(brief(settle(w, end))).toEqual([['completed', 'n', 'surface']])
  })

  it('S12 main 재시작(렌더러는 그대로) 뒤 main 이 처음 보는 done(이력 없음) → 없음', () => {
    const w = world()
    w.reseen({ paneId: 'p', status: 'done', at: T + 5000 })
    expect(w.tick(T + 5010)).toEqual([])
    expect(w.tick(T + 5010 + LATE_MATERIAL_WAIT_MS + 100)).toEqual([])
  })

  it('S12 대기 정책 — 첫 묶음(재시작·재적재)에 이미 대기 = 사건 없음', () => {
    const w = makeWorld({ panes: [{ id: 'p', worktree: A, agent: 'claude', session: true }], start: { p: 'blocked' } })
    expect(w.tick(T)).toEqual([])
    expect(w.resync(T + 31_000)).toEqual([])
    // 재적재 — 같은 대기를 다시 첫 묶음으로 본다
    w.reload()
    expect(w.tick(T + 40_000)).toEqual([])
  })

  it('S12 대기 정책 — 첫 묶음 뒤 새로 나타난 pane 이 곧장 대기(신뢰 프롬프트) = 입력 필요 1', () => {
    const w = world()
    w.appear({ id: 'n', worktree: '/fx/repo/.wt/c', agent: 'claude', session: true }, [['blocked', T + 5000, 'trust']])
    const decided = w.tick(T + 5010)
    expect(brief(decided)).toEqual([['input', 'n', 'surface']])
    expect(decided[0]?.event.wait).toBe('trust')
  })

  it('닫힌 탭 보존 줄(closed)의 끝남은 사건이 아니다 — 이미 장부에 있던 완료', () => {
    const closedRow: InboxRow = { kind: 'done', result: 'completed', closed: true, key: 'retained:x', paneId: 'x', repoRoot: '/fx/repo', worktreePath: A, worktreeName: 'a', agent: 'claude', title: '가짜', at: T + 5000 }
    // 그 pane 의 사실은 「보통 완료」 모양으로 준다 — 닫힌 줄이라는 것 하나만 막아야 한다(다른 거름이 대신 막지 않게).
    const facts = new Map([['x', { firstSight: false, turnStart: T + 4000, turnStartSnapshot: false, outcomeAt: null, failure: null }]])
    const base = { now: T, paneIds: ['p', 'x'], facts, workers: new Set<string>(), ledger: new Map([['x', { at: T + 5000 }]]), watching: null, settings: DEFAULT_SETTINGS }
    const first = notifyStep(EMPTY_NOTIFY, { ...base, rows: [] })
    const next = notifyStep(first.model, { ...base, now: T + 6000, rows: [closedRow] })
    const later = notifyStep(next.model, { ...base, now: T + 6000 + LATE_MATERIAL_WAIT_MS + 10, rows: [closedRow] })
    expect([...next.decisions, ...later.decisions]).toEqual([])
    expect(later.model.pending.size).toBe(0)
  })

  it('D 지난 턴 실패·중단이 남은 채 새 턴이 끝나고 상한까지 새 결과가 안 옴 → 완료 1 (실패·중단 0)', () => {
    for (const outcome of [{ outcome: 'failed', error: 'old' }, { outcome: 'interrupted', reason: null }] as const) {
      const w = world()
      const end = turn(w, { paneId: 'p', at: T + 1000 })
      w.digest({ paneId: 'p', patch: { turnOutcome: outcome, turnOutcomeAt: end - 5 } })
      expect(brief(settle(w, end)).map(([kind]) => kind)).toEqual([outcome.outcome])
      // 새 턴 — 결과 기록은 지난 턴 것(시각 < 새 턴 시작) 그대로
      const end2 = turn(w, { paneId: 'p', at: end + 10_000 })
      const decided = settle(w, end2)
      expect(brief(decided)).toEqual([['completed', 'p', 'surface']])
      expect(decided[0]?.event.failure).toBeNull()
    }
  })

  it('D 반대 — 지난 턴 결과가 남아 있어도 새 턴 실패가 상한 안에 오면 실패', () => {
    const w = world()
    const end = turn(w, { paneId: 'p', at: T + 1000 })
    w.digest({ paneId: 'p', patch: { turnOutcome: { outcome: 'interrupted', reason: null }, turnOutcomeAt: end - 5 } })
    settle(w, end)
    const end2 = turn(w, { paneId: 'p', at: end + 10_000 })
    expect(w.tick(end2 + 20)).toEqual([])
    expect(w.tick(end2 + 600)).toEqual([])
    w.digest({ paneId: 'p', patch: { turnOutcome: { outcome: 'failed', error: 'new' }, turnOutcomeAt: end2 - 5 } })
    const decided = w.tick(end2 + 1500)
    expect(brief(decided)).toEqual([['failed', 'p', 'surface']])
    expect(decided[0]?.event.failure).toBe('new')
  })

  it('S13 입력 필요가 풀리지 않은 채 상태 재발행·30초 재동기만 옴(요청 없이 같은 상태가 다시 옴) → 추가 사건 0', () => {
    const w = world()
    w.move({ paneId: 'p', status: 'blocked', at: T + 1000, reason: 'question' })
    expect(brief(w.tick(T + 1010))).toEqual([['input', 'p', 'surface']])
    // 같은 값의 재발행 — recordAgentTransition 은 시각·이력을 건드리지 않는다
    w.move({ paneId: 'p', status: 'blocked', at: T + 31_000, reason: 'question' })
    expect(w.resync(T + 31_010)).toEqual([])
    expect(w.resync(T + 61_010)).toEqual([])
  })

  it('S13 질문 기록이 잠깐 빠졌다 다시 와도(같은 상태 진입 시각) 추가 사건 0', () => {
    const w = world()
    const end = turn(w, { paneId: 'p', at: T + 1000, end: 'done' })
    const question = { pendingQuestions: [{ question: '가짜', header: null, options: [], multiSelect: null }], pendingQuestionsAt: end - 10 }
    w.digest({ paneId: 'p', patch: question })
    expect(brief([...w.tick(end + 20), ...w.tick(end + 1500)])).toEqual([['input', 'p', 'surface']])
    w.digest({ paneId: 'p', patch: { pendingQuestions: null, pendingQuestionsAt: null } })
    w.tick(end + 3000)
    w.digest({ paneId: 'p', patch: question })
    expect(w.tick(end + 4500)).toEqual([])
  })

  it('리뷰 r2 U — 늦은 재료 상한은 3000ms 이고 N10(5초) 안', () => {
    expect(LATE_MATERIAL_WAIT_MS).toBe(3000)
    expect(LATE_MATERIAL_WAIT_MS).toBeLessThan(5000)
  })

  it('리뷰 r2 Q — main 재관측(이력 없음)으로 이미 대기로 알던 pane 이 시각만 바뀌어 다시 옴 → 사건 없음', () => {
    const w = world()
    w.move({ paneId: 'p', status: 'blocked', at: T + 1000, reason: 'permission' })
    expect(brief(w.tick(T + 1010))).toEqual([['input', 'p', 'surface']])
    w.reseen({ paneId: 'p', status: 'blocked', at: T + 1_200_000 })
    expect(w.tick(T + 1_200_010)).toEqual([])
    // 기록은 갱신했다 — 같은 재관측 시각이 또 와도 그대로
    expect(w.tick(T + 1_200_500)).toEqual([])
  })

  it('리뷰 r2 Q 반대 — 판정이 대기가 풀린 것을 본 뒤 재관측으로 다시 선 대기 → 입력 필요 1', () => {
    const w = world()
    w.move({ paneId: 'p', status: 'blocked', at: T + 1000, reason: 'permission' })
    expect(brief(w.tick(T + 1010))).toEqual([['input', 'p', 'surface']])
    w.move({ paneId: 'p', status: 'working', at: T + 20_000 })
    expect(w.tick(T + 20_010)).toEqual([])
    w.reseen({ paneId: 'p', status: 'blocked', at: T + 1_200_000 })
    expect(brief(w.tick(T + 1_200_010))).toEqual([['input', 'p', 'surface']])
  })

  it('리뷰 r3 AC — 재연결 틈의 빈 묶음이 끼어도 재관측 대기 → 사건 없음', () => {
    const w = world()
    w.move({ paneId: 'p', status: 'blocked', at: T + 1000, reason: 'permission' })
    expect(brief(w.tick(T + 1010))).toEqual([['input', 'p', 'surface']])
    w.gap(null)
    expect(w.tick(T + 1_200_000)).toEqual([])
    w.gap([])
    w.reseen({ paneId: 'p', status: 'blocked', at: T + 1_200_100 })
    expect(w.tick(T + 1_200_110)).toEqual([])
  })

  it('리뷰 r3 AC — 일부만 있는 묶음(그 pane 만 빠짐)도 같다 · 다른 pane 의 새 대기는 그대로 사건', () => {
    const w = world()
    w.move({ paneId: 'p', status: 'blocked', at: T + 1000, reason: 'permission' })
    expect(brief(w.tick(T + 1010))).toEqual([['input', 'p', 'surface']])
    w.gap(['p'])
    w.move({ paneId: 'r', status: 'blocked', at: T + 1_200_000, reason: 'question' })
    expect(brief(w.tick(T + 1_200_010))).toEqual([['input', 'r', 'surface']])
    w.gap([])
    w.reseen({ paneId: 'p', status: 'blocked', at: T + 1_200_100 })
    expect(w.tick(T + 1_200_110)).toEqual([])
  })

  it('리뷰 r3 AC 반대 — 빈 묶음이 껴도 판정이 풀림을 본 뒤의 재관측 대기 → 입력 필요 1', () => {
    const w = world()
    w.move({ paneId: 'p', status: 'blocked', at: T + 1000, reason: 'permission' })
    expect(brief(w.tick(T + 1010))).toEqual([['input', 'p', 'surface']])
    // 시각은 모두 WAIT_CARRY_MS 안 — 이어받기 상한이 풀림을 대신 지우지 않게
    w.move({ paneId: 'p', status: 'working', at: T + 10_000 })
    expect(w.tick(T + 10_010)).toEqual([])
    w.gap(null)
    expect(w.tick(T + 20_000)).toEqual([])
    w.gap([])
    w.reseen({ paneId: 'p', status: 'blocked', at: T + 30_000 })
    expect(brief(w.tick(T + 30_010))).toEqual([['input', 'p', 'surface']])
  })

  it('리뷰 r3 AC 상한 — 빈 묶음이 WAIT_CARRY_MS 넘게 이어지면 이어받기를 놓는다(재관측 = 새 대기 1)', () => {
    const w = world()
    w.move({ paneId: 'p', status: 'blocked', at: T + 1000, reason: 'permission' })
    expect(brief(w.tick(T + 1010))).toEqual([['input', 'p', 'surface']])
    w.gap(null)
    expect(w.tick(T + 100_000)).toEqual([])
    w.gap([])
    w.reseen({ paneId: 'p', status: 'blocked', at: T + 100_000 + WAIT_CARRY_MS })
    expect(brief(w.tick(T + 100_010 + WAIT_CARRY_MS))).toEqual([['input', 'p', 'surface']])
    expect(WAIT_CARRY_MS).toBe(60_000)
  })

  it('리뷰 r3 AC 완료 — 상한 안 완료 뒤 빈 묶음 → 돌아온 묶음에 그 끝남 줄이 있으면 상한에 완료 1', () => {
    const row: InboxRow = { kind: 'done', result: 'completed', closed: false, key: 'pane:p', paneId: 'p', repoRoot: '/fx/repo', worktreePath: A, worktreeName: 'a', agent: 'claude', title: '가짜', at: T + 2000 }
    const facts = new Map([['p', { firstSight: false, turnStart: T + 1000, turnStartSnapshot: false, outcomeAt: null, failure: null }]])
    const base = { workers: new Set<string>(), ledger: new Map([['p', { at: T + 2000 }]]), watching: null, settings: DEFAULT_SETTINGS }
    const first = notifyStep(EMPTY_NOTIFY, { ...base, now: T, paneIds: ['p'], facts, rows: [] })
    const done = notifyStep(first.model, { ...base, now: T + 2010, paneIds: ['p'], facts, rows: [row] })
    const empty = notifyStep(done.model, { ...base, now: T + 2500, paneIds: [], facts: new Map(), rows: [] })
    expect(empty.model.pending.has('p')).toBe(true)
    // 돌아온 pane 은 처음 본 것(이력 없음)이어도 이어받은 사건은 산다
    const back = new Map([['p', { firstSight: true, turnStart: null, turnStartSnapshot: false, outcomeAt: null, failure: null }]])
    const returned = notifyStep(empty.model, { ...base, now: T + 2700, paneIds: ['p'], facts: back, rows: [row] })
    expect(returned.decisions).toEqual([])
    const deadline = notifyStep(returned.model, { ...base, now: T + 2010 + LATE_MATERIAL_WAIT_MS, paneIds: ['p'], facts: back, rows: [row] })
    expect(brief(deadline.decisions)).toEqual([['completed', 'p', 'surface']])
  })

  it('리뷰 r3 AC 완료 — 빈 묶음 뒤 돌아온 pane 에 끝남 줄이 없으면(받은 함도 잃음) 0 · 받은 함 0 과 같다', () => {
    const w = world()
    const end = turn(w, { paneId: 'p', at: T + 1000 })
    expect(w.tick(end + 10)).toEqual([])
    w.gap(null)
    expect(w.tick(end + 500)).toEqual([])
    expect(w.model().pending.has('p')).toBe(true)
    w.gap([])
    w.reseen({ paneId: 'p', status: 'idle', at: end + 700 })
    expect([...w.tick(end + 710), ...w.tick(end + 10 + LATE_MATERIAL_WAIT_MS)]).toEqual([])
    expect(w.model().pending.size).toBe(0)
    expect(w.inbox().filter((row) => row.paneId === 'p')).toEqual([])
  })

  it('리뷰 r3 AC 완료 — 빈 묶음 뒤 pane 이 끝내 안 돌아옴 → 상한에 버린다(닫힌 pane 과 같다)', () => {
    const w = world()
    const end = turn(w, { paneId: 'p', at: T + 1000 })
    expect(w.tick(end + 10)).toEqual([])
    w.gap(['p'])
    expect(w.tick(end + 500)).toEqual([])
    expect(w.model().pending.has('p')).toBe(true)
    expect(w.tick(end + 10 + LATE_MATERIAL_WAIT_MS)).toEqual([])
    expect(w.model().pending.size).toBe(0)
  })

  it('리뷰 r2 R — 턴 시작이 스냅샷 관측이면 그보다 앞선 이번 턴 실패를 지난 턴으로 안 본다 → 실패', () => {
    const w = world()
    const seenAt = T + 30_000
    w.reseen({ paneId: 'p', status: 'working', at: seenAt })
    expect(w.tick(seenAt + 10)).toEqual([])
    w.digest({ paneId: 'p', patch: { turnOutcome: { outcome: 'failed', error: 'this turn' }, turnOutcomeAt: seenAt - 1000 } })
    const end = seenAt + 1000
    w.move({ paneId: 'p', status: 'idle', at: end })
    const decided = settle(w, end)
    expect(brief(decided)).toEqual([['failed', 'p', 'surface']])
    expect(decided[0]?.event.failure).toBe('this turn')
  })

  it('리뷰 r2 R 대조 — 스냅샷 관측 뒤에 적힌 실패 → 실패', () => {
    const w = world()
    const seenAt = T + 30_000
    w.reseen({ paneId: 'p', status: 'working', at: seenAt })
    expect(w.tick(seenAt + 10)).toEqual([])
    w.digest({ paneId: 'p', patch: { turnOutcome: { outcome: 'failed', error: 'after' }, turnOutcomeAt: seenAt + 500 } })
    const end = seenAt + 1000
    w.move({ paneId: 'p', status: 'idle', at: end })
    expect(brief(settle(w, end))).toEqual([['failed', 'p', 'surface']])
  })

  it('리뷰 r2 X — working → blocked(권한) → working → idle 한 턴: 턴 시작 = 가장 이른 working 진입', () => {
    // 실패 — 결과 시각이 권한 대기 뒤·두 번째 working 앞이어도 이번 턴
    const failed = world()
    failed.move({ paneId: 'p', status: 'working', at: T + 1000 })
    expect(failed.tick(T + 1010)).toEqual([])
    failed.move({ paneId: 'p', status: 'blocked', at: T + 2000, reason: 'permission' })
    expect(brief(failed.tick(T + 2010))).toEqual([['input', 'p', 'surface']])
    failed.move({ paneId: 'p', status: 'working', at: T + 10_000 })
    expect(failed.tick(T + 10_010)).toEqual([])
    failed.digest({ paneId: 'p', patch: { turnOutcome: { outcome: 'failed', error: 'mid' }, turnOutcomeAt: T + 5000 } })
    failed.move({ paneId: 'p', status: 'idle', at: T + 11_000 })
    expect(brief(settle(failed, T + 11_000))).toEqual([['failed', 'p', 'surface']])
    // 완료 — 결과 기록 없음
    const completed = world()
    completed.move({ paneId: 'p', status: 'working', at: T + 1000 })
    expect(completed.tick(T + 1010)).toEqual([])
    completed.move({ paneId: 'p', status: 'blocked', at: T + 2000, reason: 'permission' })
    expect(brief(completed.tick(T + 2010))).toEqual([['input', 'p', 'surface']])
    completed.move({ paneId: 'p', status: 'working', at: T + 10_000 })
    expect(completed.tick(T + 10_010)).toEqual([])
    completed.move({ paneId: 'p', status: 'idle', at: T + 11_000 })
    expect(brief(settle(completed, T + 11_000))).toEqual([['completed', 'p', 'surface']])
  })

  it('S14 입력 필요 → 답함 → 다시 같은 pane 이 입력 필요 → 입력 필요 2(쿨다운 창 밖)', () => {
    const w = world()
    w.move({ paneId: 'p', status: 'blocked', at: T + 1000, reason: 'question' })
    expect(brief(w.tick(T + 1010))).toEqual([['input', 'p', 'surface']])
    w.move({ paneId: 'p', status: 'working', at: T + 8000 })
    expect(w.tick(T + 8010)).toEqual([])
    w.move({ paneId: 'p', status: 'blocked', at: T + 9000, reason: 'permission' })
    expect(brief(w.tick(T + 9010))).toEqual([['input', 'p', 'surface']])
  })

  it('S15 셸 pane 의 report-agent working → idle 보고 → 완료 1', () => {
    const w = world([{ id: 'sh', worktree: '/fx/repo/.wt/c', agent: 'shell' }])
    const end = turn(w, { paneId: 'sh', at: T + 1000 })
    expect(brief(settle(w, end))).toEqual([['completed', 'sh', 'surface']])
  })

  it('S16 「포커스 중 억제」 끔 + S9 → 완료 1, 입력 필요 1', () => {
    const w = world()
    w.settings({ notifySuppressWhenFocused: false })
    w.watch({ paneId: 'p', since: T - 5000 })
    const end = turn(w, { paneId: 'p', at: T + 1000 })
    expect(brief(settle(w, end))).toEqual([['completed', 'p', 'surface']])
    w.move({ paneId: 'p', status: 'blocked', at: end + 10_000, reason: 'question' })
    expect(brief(w.tick(end + 10_010))).toEqual([['input', 'p', 'surface']])
  })
})

describe('N2 한 판정 — 사건이 난 순간 받은 함 줄과 결과·사유가 같다', () => {
  /** 표면으로 나간 사건마다 그 순간 받은 함(진짜 장부, 워커 뺌)에 같은 종류의 줄이 있는지. */
  function agrees(w: World, decisions: readonly NotifyDecision[]): Array<[string, boolean]> {
    const inbox = w.inbox()
    return decisions
      .filter((decision) => decision.outcome.kind === 'surface')
      .map((decision) => {
        const { event } = decision
        const row: InboxRow | undefined = inbox.find((candidate) => candidate.paneId === event.row.paneId)
        const same = event.kind === 'input' ? row?.kind === 'waiting' && row.wait === event.wait : row?.kind === 'done' && row.result === event.kind
        return [`${event.kind}:${event.row.paneId}`, same]
      })
  }

  it('같은 상태 열(S1·S2·S3·S4·S5·S6·S10·S14)을 흘려 표면 사건 전부가 받은 함과 같다', () => {
    const w = world([{ id: 's', worktree: '/fx/repo/.wt/c', agent: 'claude', session: true }])
    const seen: Array<[string, boolean]> = []
    const run = (now: number): void => {
      seen.push(...agrees(w, w.tick(now)))
    }
    // S1 완료 (p)
    let end = turn(w, { paneId: 'p', at: T + 1000 })
    for (const now of [end + 20, end + 1500, end + 20 + LATE_MATERIAL_WAIT_MS]) run(now)
    // S2 실패 (r — 다른 worktree)
    end = turn(w, { paneId: 'r', at: T + 10_000 })
    run(end + 20)
    w.digest({ paneId: 'r', patch: { turnOutcome: { outcome: 'failed', error: 'x' }, turnOutcomeAt: end - 5 } })
    run(end + 1500)
    // S3 중단 (s)
    end = turn(w, { paneId: 's', at: T + 20_000 })
    w.digest({ paneId: 's', patch: { turnOutcome: { outcome: 'interrupted', reason: null }, turnOutcomeAt: end - 5 } })
    for (const now of [end + 20, end + 1500]) run(now)
    // S5 질문(herdr done) (q)
    end = turn(w, { paneId: 'q', at: T + 40_000, end: 'done' })
    run(end + 20)
    w.digest({ paneId: 'q', patch: { pendingQuestions: [{ question: '가짜', header: null, options: [], multiSelect: null }], pendingQuestionsAt: end - 10 } })
    for (const now of [end + 1500, end + 20 + LATE_MATERIAL_WAIT_MS]) run(now)
    // S6 로그인 (r)
    w.move({ paneId: 'r', status: 'blocked', at: T + 60_000, reason: 'login' })
    run(T + 60_010)
    // S14 답함 → 다시 권한 (r)
    w.move({ paneId: 'r', status: 'working', at: T + 70_000 })
    run(T + 70_010)
    w.move({ paneId: 'r', status: 'blocked', at: T + 71_000, reason: 'permission' })
    run(T + 71_010)
    expect(seen).toEqual([
      ['completed:p', true],
      ['failed:r', true],
      ['interrupted:s', true],
      ['input:q', true],
      ['input:r', true],
      ['input:r', true],
    ])
  })
})

describe('N7③ 토글 효과 · N8 쿨다운', () => {
  it('「전체」 끔 → 모든 사건 disabled (받은 함은 그대로)', () => {
    const w = world()
    w.settings({ notifyEnabled: false })
    const end = turn(w, { paneId: 'p', at: T + 1000 })
    expect(brief(settle(w, end))).toEqual([['completed', 'p', 'disabled']])
    expect(w.inbox().map((row) => [row.kind, row.paneId])).toEqual([['done', 'p']])
    w.move({ paneId: 'r', status: 'blocked', at: end + 10_000, reason: 'question' })
    expect(brief(w.tick(end + 10_010))).toEqual([['input', 'r', 'disabled']])
  })

  it('「작업 완료」만 끔 → 완료·실패·중단 0, 입력 필요는 남', () => {
    const w = world()
    w.settings({ notifyTaskComplete: false })
    const end = turn(w, { paneId: 'p', at: T + 1000 })
    expect(brief(settle(w, end))).toEqual([['completed', 'p', 'kind_off']])
    const end2 = turn(w, { paneId: 'q', at: end + 10_000 })
    w.digest({ paneId: 'q', patch: { turnOutcome: { outcome: 'failed', error: null }, turnOutcomeAt: end2 - 5 } })
    expect(brief(settle(w, end2))).toEqual([['failed', 'q', 'kind_off']])
    const end3 = turn(w, { paneId: 'p', at: end2 + 10_000 })
    w.digest({ paneId: 'p', patch: { turnOutcome: { outcome: 'interrupted', reason: null }, turnOutcomeAt: end3 - 5 } })
    expect(brief(settle(w, end3))).toEqual([['interrupted', 'p', 'kind_off']])
    w.move({ paneId: 'r', status: 'blocked', at: end3 + 10_000, reason: 'question' })
    expect(brief(w.tick(end3 + 10_010))).toEqual([['input', 'r', 'surface']])
  })

  it('「입력 필요」만 끔 → 입력 필요 0, 완료는 남', () => {
    const w = world()
    w.settings({ notifyInputNeeded: false })
    w.move({ paneId: 'r', status: 'blocked', at: T + 1000, reason: 'question' })
    expect(brief(w.tick(T + 1010))).toEqual([['input', 'r', 'kind_off']])
    const end = turn(w, { paneId: 'p', at: T + 10_000 })
    expect(brief(settle(w, end))).toEqual([['completed', 'p', 'surface']])
  })

  it('N8 같은 worktree 창 안 두 번째 사건은 cooldown, 창 밖이면 표면 — 종류 무관, 다른 worktree 는 따로', () => {
    const w = world()
    w.move({ paneId: 'p', status: 'blocked', at: T + 1000, reason: 'question' })
    expect(brief(w.tick(T + 1010))).toEqual([['input', 'p', 'surface']])
    w.move({ paneId: 'q', status: 'blocked', at: T + 2000, reason: 'permission' })
    expect(brief(w.tick(T + 2010))).toEqual([['input', 'q', 'cooldown']])
    w.move({ paneId: 'r', status: 'blocked', at: T + 2500, reason: 'question' })
    expect(brief(w.tick(T + 2510))).toEqual([['input', 'r', 'surface']])
    // 억제된 사건은 쿨다운을 늘리지 않는다 — 첫 표면(T+1010)에서 5000ms 뒤면 창 밖
    w.move({ paneId: 'q', status: 'working', at: T + 5000 })
    w.tick(T + 5010)
    w.move({ paneId: 'q', status: 'blocked', at: T + 6100, reason: 'question' })
    expect(brief(w.tick(T + 1010 + NOTIFY_COOLDOWN_MS))).toEqual([['input', 'q', 'surface']])
  })

  it('N8 시계가 되감겨도 열쇠가 갇히지 않는다(차이의 절댓값)', () => {
    const w = world()
    w.move({ paneId: 'p', status: 'blocked', at: T + 1000, reason: 'question' })
    expect(brief(w.tick(T + 1010))).toEqual([['input', 'p', 'surface']])
    // 시계가 한 시간 뒤로 — 쿨다운 창 밖으로 본다
    w.move({ paneId: 'q', status: 'blocked', at: T + 2000, reason: 'question' })
    expect(brief(w.tick(T + 1010 - 3_600_000))).toEqual([['input', 'q', 'surface']])
  })
})

describe('N11 문구 표', () => {
  const row = (kind: 'waiting' | 'done'): InboxRow =>
    kind === 'waiting'
      ? { kind: 'waiting', wait: 'question', key: 'p', paneId: 'p', repoRoot: '/fx/repo', worktreePath: A, worktreeName: 'feat-a', agent: 'claude', title: '가짜 행', at: T }
      : { kind: 'done', result: 'completed', closed: false, key: 'p', paneId: 'p', repoRoot: '/fx/repo', worktreePath: A, worktreeName: 'feat-a', agent: 'claude', title: '가짜 행', at: T }
  it('종류·사유별 제목·본문 — worktree 이름과 행 제목이 들어간다', () => {
    const table = [
      notifyText({ kind: 'completed', wait: null, row: row('done'), failure: null }),
      notifyText({ kind: 'failed', wait: null, row: row('done'), failure: null }),
      notifyText({ kind: 'failed', wait: null, row: row('done'), failure: 'rate_limit\n  retry later' }),
      notifyText({ kind: 'interrupted', wait: null, row: row('done'), failure: null }),
      ...(['question', 'permission', 'login', 'trust', 'update', 'other'] as const).map((wait) => notifyText({ kind: 'input', wait, row: row('waiting'), failure: null })),
    ]
    expect(table).toEqual([
      { title: '작업 완료 — feat-a', body: '가짜 행' },
      { title: '작업 실패 — feat-a', body: '가짜 행' },
      { title: '작업 실패 — feat-a', body: '가짜 행 · rate_limit retry later' },
      { title: '작업 중단 — feat-a', body: '가짜 행' },
      { title: '입력 필요 — feat-a', body: '가짜 행 · 질문에 대한 답을 기다립니다' },
      { title: '입력 필요 — feat-a', body: '가짜 행 · 권한 승인을 기다립니다' },
      { title: '입력 필요 — feat-a', body: '가짜 행 · 로그인이 필요합니다' },
      { title: '입력 필요 — feat-a', body: '가짜 행 · 신뢰 확인이 필요합니다' },
      { title: '입력 필요 — feat-a', body: '가짜 행 · 업데이트 확인이 필요합니다' },
      { title: '입력 필요 — feat-a', body: '가짜 행 · 막혀 있습니다 — 화면을 확인하세요' },
    ])
  })
  it('실패 사유는 한 줄로 접고 120자에서 자른다', () => {
    const body = notifyText({ kind: 'failed', wait: null, row: row('done'), failure: 'x'.repeat(300) }).body
    expect(body).toBe(`가짜 행 · ${'x'.repeat(119)}…`)
  })
})

describe('표면 요청·배지·로그', () => {
  const event = { id: 'completed:p:1', kind: 'completed' as const, wait: null, failure: null, at: T, row: { kind: 'done' as const, result: 'completed' as const, closed: false, key: 'p', paneId: 'p', repoRoot: '/fx/repo', worktreePath: A, worktreeName: 'feat-a', agent: null, title: '가짜 행', at: T } }
  it('N5① 요청에 알림음 선택·음량을 그대로 싣는다', () => {
    expect(notifyRequestOf({ event, settings: { notifySound: 'glass', notifySoundVolume: 40 } })).toEqual({ id: 'completed:p:1', title: '작업 완료 — feat-a', body: '가짜 행', sound: 'glass', volume: 40 })
  })
  it('N6① 배지 = 받은 함 수, 0·전체 끔·배지 끔이면 숨김', () => {
    const on = { notifyEnabled: true, notifyDockBadge: true }
    expect([3, 1, 0].map((count) => badgeCountOf({ count, settings: on }))).toEqual([3, 1, null])
    expect(badgeCountOf({ count: 3, settings: { ...on, notifyEnabled: false } })).toBeNull()
    expect(badgeCountOf({ count: 3, settings: { ...on, notifyDockBadge: false } })).toBeNull()
  })
  it('사건 판정 로그 — 종류·pane·기준 시각·결정, 사용자 내용(제목) 없음', () => {
    const line = decisionLogOf({ decision: { event, outcome: { kind: 'suppressed', reason: 'cooldown' } }, now: T + 5 })
    expect(line).toEqual({ id: 'completed:p:1', kind: 'completed', wait: null, paneId: 'p', at: T, decidedAt: T + 5, decision: 'cooldown' })
    expect(JSON.stringify(line)).not.toContain('가짜 행')
  })
})
