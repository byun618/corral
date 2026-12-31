// 폰 에이전트 알림 판정 (CORR-75) — 장면 부류 A1~A14 마다 폰 결정이 기대와 같다(C1) · 데스크톱 결정은 에이전트를 뺀 같은 열과 같다(C2 — D6 A) ·
// 에이전트 사건에 집·홈 경로·에이전트 id 가 없다(C7④) · 결정 모양(`requires`)이 IPC 검증을 지난다(C8).
// 세계는 훅과 같은 조립 함수·판정(`notifyInputOf` → `notifyTick`)을 쓴다(`notify-agents.fixture.ts`).
import { describe, expect, it } from 'vitest'
import { BLOCKED_GRACE_MS, listedChats } from '../../shared/agent-chats.js'
import type { DesktopNotifyRequest, NotifyDecisionLog } from '../../shared/desktop-notify.js'
import { inboxRows, type InboxRow } from '../../shared/inbox.js'
import { phoneFollows, type PhoneNotifyDecision } from '../../shared/phone-notify.js'
import { waitingWorktrees } from './card-waiting.js'
import { agentHome, briefAgent, HOME, makeAgentWorld, NOW, standardAgents, type AgentSpec, type AgentWorld, type Tick } from './notify-agents.fixture.js'
import { agentPhoneDecisionOf, decisionLogOf, EMPTY_NOTIFY, LATE_MATERIAL_WAIT_MS, notifyInputOf, notifyRequestOf, notifyTick, phoneDecisionOf } from './notify-events.js'
import { EMPTY_UNREAD } from './unread.js'
import { DEFAULT_SETTINGS } from '../../shared/terminal-settings.js'

const T = (seconds: number): number => NOW + seconds * 1000

function world(input: { agents?: AgentSpec[]; withAgents?: boolean } = {}): AgentWorld {
  const made = makeAgentWorld({ repoPanes: ['r1', 'r2'], agents: input.agents ?? standardAgents(), withAgents: input.withAgents })
  made.tick(NOW) // 첫 묶음 — 본 것으로만.
  return made
}

const agentBrief = (tick: Tick) => briefAgent(tick.agentDecisions)

describe('C1 에이전트 질문 대기 → 폰 결정 (A1·A2)', () => {
  it('A1 보일 pane(claude) 질문 대기 → 에이전트 사건 1, wait question · 칸 값 = 「에이전트 사건」 정의', () => {
    const w = world()
    w.move({ paneId: 'a2', status: 'blocked', at: T(1), reason: 'question' })
    const tick = w.tick(T(1))
    expect(tick.decisions).toEqual([])
    expect(agentBrief(tick)).toEqual([['input', 'a2', 'question', 'surface']])
    const listed = listedChats({ agent: w.state().agentHomes[0]!, home: HOME }).find((chat) => chat.pane.paneId === 'a2')
    expect(agentPhoneDecisionOf(tick.agentDecisions[0]!)).toEqual({ id: `input:a2:${T(1)}`, kind: 'input', wait: 'question', at: T(1), decision: 'surface', channel: 'a2', worktree: '비서', title: listed?.title, requires: 'agents' })
    expect(listed?.title).toBe('자리 고르기')
  })

  it('A1 herdr 가 질문을 done 으로 보고 + 질문 기록(pendingQuestions) → 점 waiting 이 되면 입력 필요 1, 완료 0', () => {
    const w = world()
    w.move({ paneId: 'a2', status: 'working', at: T(1) })
    w.tick(T(1))
    w.move({ paneId: 'a2', status: 'done', at: T(2) })
    w.digest({ paneId: 'a2', patch: { pendingQuestions: [{ question: '색?', header: '색', options: [], multiSelect: false }], pendingQuestionsAt: T(2) } })
    const tick = w.tick(T(2))
    expect(agentBrief(tick)).toEqual([['input', 'a2', 'question', 'surface']])
    expect(agentBrief(w.tick(T(2) + LATE_MATERIAL_WAIT_MS + 1))).toEqual([])
  })

  it('A2 권한·로그인·신뢰·업데이트·그 밖 — 사유마다 사건 1', () => {
    const w = world()
    const reasons = [['permission', 'permission'], ['login', 'login'], ['trust', 'trust'], ['update', 'update'], ['unknown', 'other']] as const
    const got: unknown[] = []
    reasons.forEach(([reason], index) => {
      w.move({ paneId: 'b1', status: 'working', at: T(10 * index + 1) })
      got.push(...agentBrief(w.tick(T(10 * index + 1))))
      w.move({ paneId: 'b1', status: 'blocked', at: T(10 * index + 2), reason })
      got.push(...agentBrief(w.tick(T(10 * index + 2))))
      // 그 밖(사유 모름)은 막힘 유예 끝에 낸다(A14) — 유예 끝 시각의 재판정.
      got.push(...agentBrief(w.tick(T(10 * index + 2) + BLOCKED_GRACE_MS)))
    })
    expect(got).toEqual(reasons.map(([, wait]) => ['input', 'b1', wait, 'surface']))
  })
})

describe('C1 같은 판정 규칙 (A3~A6 — H2)', () => {
  it('A3 앱 재시작 첫 묶음에 이미 대기 → 0 · 렌더러 재적재 뒤 첫 묶음도 0', () => {
    const w = makeAgentWorld({ repoPanes: ['r1'], agents: standardAgents() })
    w.move({ paneId: 'a2', status: 'blocked', at: T(-5), reason: 'question' })
    expect(agentBrief(w.tick(NOW))).toEqual([])
    expect(agentBrief(w.tick(T(1)))).toEqual([])
    w.reload()
    expect(agentBrief(w.tick(T(2)))).toEqual([])
  })

  it('A3 레포 pane 이 없어도(에이전트 대화만) 첫 묶음 대기 → 0', () => {
    const w = makeAgentWorld({ repoPanes: [], agents: standardAgents() })
    w.move({ paneId: 'a2', status: 'blocked', at: T(-5), reason: 'question' })
    expect(agentBrief(w.tick(NOW))).toEqual([])
    w.move({ paneId: 'b1', status: 'blocked', at: T(1), reason: 'question' })
    expect(agentBrief(w.tick(T(1)))).toEqual([['input', 'b1', 'question', 'surface']])
  })

  it('A4 같은 대기의 재발행(같은 at) → 추가 0 · main 재관측(이력 없이 at 만 바뀜) → 추가 0', () => {
    const w = world()
    w.move({ paneId: 'a2', status: 'blocked', at: T(1), reason: 'question' })
    expect(agentBrief(w.tick(T(1)))).toHaveLength(1)
    expect(agentBrief(w.tick(T(2)))).toEqual([])
    w.reseen({ paneId: 'a2', status: 'blocked', at: T(3), reason: 'question' })
    expect(agentBrief(w.tick(T(3)))).toEqual([])
  })

  it('A4 재연결 틈(빈 묶음)이 끼어도 재관측 대기 → 0', () => {
    const w = world()
    w.move({ paneId: 'a2', status: 'blocked', at: T(1), reason: 'question' })
    w.tick(T(1))
    w.gap(true)
    expect(agentBrief(w.tick(T(2)))).toEqual([])
    w.gap(false)
    w.reseen({ paneId: 'a2', status: 'blocked', at: T(3), reason: 'question' })
    expect(agentBrief(w.tick(T(3)))).toEqual([])
  })

  it('A5 풀렸다가 다시 대기(새 at) → 새 사건 1', () => {
    const w = world()
    w.move({ paneId: 'a2', status: 'blocked', at: T(1), reason: 'question' })
    w.tick(T(1))
    w.move({ paneId: 'a2', status: 'working', at: T(2) })
    expect(agentBrief(w.tick(T(2)))).toEqual([])
    w.move({ paneId: 'a2', status: 'blocked', at: T(10), reason: 'permission' })
    expect(agentBrief(w.tick(T(10)))).toEqual([['input', 'a2', 'permission', 'surface']])
  })

  it('A6 첫 묶음 뒤 새로 생긴 대화가 곧장 대기 → 1 — 그 에이전트의 첫 대화여도(에이전트 대화 0 으로 시작)', () => {
    const w = world({ agents: [{ agentId: 'default', name: '비서', chats: [] }] })
    w.openChat({ agentId: 'default', chat: { tab: 't-new', panes: [{ id: 'new', agent: 'claude', title: '새 대화' }] }, steps: [['working', T(1)], ['blocked', T(2), 'question']] })
    expect(agentBrief(w.tick(T(2)))).toEqual([['input', 'new', 'question', 'surface']])
  })

  it('A6 이미 대화가 있던 에이전트에 새 대화가 곧장 대기 → 1', () => {
    const w = world()
    w.openChat({ agentId: 'personal', chat: { tab: 't-b2', panes: [{ id: 'b2', agent: 'claude', title: '둘째' }] }, steps: [['blocked', T(2), 'trust']] })
    expect(agentBrief(w.tick(T(2)))).toEqual([['input', 'b2', 'trust', 'surface']])
  })
})

describe('C1 어느 pane 인가 · 어떤 사건인가 (A7·A8 — H3·H1)', () => {
  it('A7 쪼갠 탭의 안 보이는 claude pane 대기 → 0 · 보일 pane 이 감지 전(agent null) 대기 → 0', () => {
    const w = world()
    w.move({ paneId: 's-cl', status: 'blocked', at: T(1), reason: 'question' })
    w.move({ paneId: 'n1', status: 'blocked', at: T(1), reason: 'question' })
    w.move({ paneId: 's-sh', status: 'blocked', at: T(1), reason: 'question' })
    const tick = w.tick(T(1))
    expect(tick.agentDecisions).toEqual([])
    expect(tick.decisions).toEqual([])
  })

  it('A8 턴 완료·실패·중단 → 0 (상한이 지나도)', () => {
    const w = world()
    const got: unknown[] = []
    w.move({ paneId: 'a1', status: 'working', at: T(1) })
    got.push(...agentBrief(w.tick(T(1))))
    w.move({ paneId: 'a1', status: 'done', at: T(2) })
    got.push(...agentBrief(w.tick(T(2))), ...agentBrief(w.tick(T(2) + LATE_MATERIAL_WAIT_MS + 1)))
    w.move({ paneId: 'a1', status: 'working', at: T(10) })
    w.tick(T(10))
    w.move({ paneId: 'a1', status: 'idle', at: T(11) })
    w.digest({ paneId: 'a1', patch: { turnOutcome: { outcome: 'failed', error: '오류' }, turnOutcomeAt: T(11) } })
    got.push(...agentBrief(w.tick(T(11))), ...agentBrief(w.tick(T(11) + LATE_MATERIAL_WAIT_MS + 1)))
    w.move({ paneId: 'a1', status: 'working', at: T(20) })
    w.tick(T(20))
    w.move({ paneId: 'a1', status: 'idle', at: T(21) })
    w.digest({ paneId: 'a1', patch: { turnOutcome: { outcome: 'interrupted', reason: null }, turnOutcomeAt: T(21) } })
    got.push(...agentBrief(w.tick(T(21))), ...agentBrief(w.tick(T(21) + LATE_MATERIAL_WAIT_MS + 1)))
    expect(got).toEqual([])
    expect(w.models().agent.pending.size).toBe(0)
  })
})

describe('C1 데스크톱 설정·보고 있음·쿨다운 (A9·A12 — H5)', () => {
  it('A9 알림 전체 끔 → disabled · 「입력 필요」 끔 → kind_off — 폰은 따른다(0)', () => {
    const w = world()
    w.settings({ notifyEnabled: false })
    w.move({ paneId: 'a2', status: 'blocked', at: T(1), reason: 'question' })
    const off = w.tick(T(1))
    w.settings({ notifyEnabled: true, notifyInputNeeded: false })
    w.move({ paneId: 'b1', status: 'blocked', at: T(2), reason: 'question' })
    const kind = w.tick(T(2))
    const decisions = [...off.agentDecisions, ...kind.agentDecisions].map(agentPhoneDecisionOf)
    expect(decisions.map((decision) => [decision.channel, decision.decision])).toEqual([['a2', 'disabled'], ['b1', 'kind_off']])
    expect(decisions.filter((decision) => phoneFollows(decision.decision))).toEqual([])
  })

  it('A12 데스크톱에서 그 대화를 보고 있음 → watching · 같은 에이전트 5초 안 다음 대기 → cooldown — 폰은 따르지 않는다(간다)', () => {
    const w = world()
    w.watch('a2')
    w.move({ paneId: 'a2', status: 'blocked', at: T(1), reason: 'question' })
    const watching = w.tick(T(1))
    w.watch(null)
    w.move({ paneId: 'b1', status: 'blocked', at: T(2), reason: 'question' })
    w.move({ paneId: 'a1', status: 'blocked', at: T(2), reason: 'permission' })
    const both = w.tick(T(2))
    w.move({ paneId: 'a1', status: 'working', at: T(3) })
    w.tick(T(3))
    w.move({ paneId: 'a1', status: 'blocked', at: T(4), reason: 'question' })
    const cooled = w.tick(T(4))
    const decisions = [...watching.agentDecisions, ...both.agentDecisions, ...cooled.agentDecisions].map(agentPhoneDecisionOf)
    expect(decisions.map((decision) => [decision.channel, decision.decision])).toEqual([['a2', 'watching'], ['a1', 'surface'], ['b1', 'surface'], ['a1', 'cooldown']])
    expect(decisions.every((decision) => phoneFollows(decision.decision))).toBe(true)
  })
})

describe('C1 에이전트 없음 (A10)', () => {
  it('에이전트 0 · workspace 없음 · 목록 아직(link 가 live 아님) → 에이전트 사건 0', () => {
    const none = world({ agents: [] })
    none.move({ paneId: 'r1', status: 'blocked', at: T(1), reason: 'question' })
    expect(none.tick(T(1)).agentDecisions).toEqual([])
    const empty = world({ agents: [{ agentId: 'default', name: '비서', chats: [] }] })
    expect(empty.tick(T(1)).agentDecisions).toEqual([])
    const w = world()
    w.link('reconnecting')
    w.move({ paneId: 'a2', status: 'blocked', at: T(1), reason: 'question' })
    expect(w.tick(T(1)).agentDecisions).toEqual([])
  })

  it('에이전트 칸이 없는 입력(타입 밖 공급 — IPC·옛 화면 시험 fixture) → 에이전트 사건 0, 던지지 않음 (리뷰 r2 R2-4)', () => {
    const w = world()
    w.move({ paneId: 'a2', status: 'blocked', at: T(1), reason: 'question' })
    w.move({ paneId: 'r1', status: 'blocked', at: T(1), reason: 'question' })
    const { repos, retainedAgents, orchestrationLineage, integrations, home, link, agentHomes } = w.state()
    const bare = { repos, retainedAgents, orchestrationLineage, integrations, home }
    // 둘 다 없음 · agentHomes 만 없음(link live) · link 만 없음 — 칸 하나씩 빠진 공급도 던지지 않고 에이전트 0.
    for (const shape of [bare, { ...bare, link }, { ...bare, agentHomes }]) {
      // 타입 밖 공급 재현 — IPC 로 오는 상태처럼 JSON 왕복으로 타입을 벗긴다(칸이 없는 값이 판정에 닿는다).
      const input = notifyInputOf({ now: T(1), state: JSON.parse(JSON.stringify(shape)), shadow: EMPTY_UNREAD, ledger: new Map(), watching: null, settings: DEFAULT_SETTINGS })
      expect(input.agents.rows).toEqual([])
      expect(input.agents.paneIds).toEqual([])
      const tick = notifyTick({ repo: { ...EMPTY_NOTIFY, initialized: true }, agent: { ...EMPTY_NOTIFY, initialized: true } }, input)
      expect(tick.agentDecisions).toEqual([])
      expect(tick.decisions.map((decision) => decision.event.row.paneId)).toEqual(['r1'])
    }
  })

  it('에이전트 칸이 빈 상태 묶음(옛 상태와 같은 입력 — agentHomes 빈 칸) → 에이전트 없음', () => {
    const w = world({ withAgents: false })
    w.move({ paneId: 'a2', status: 'blocked', at: T(1), reason: 'question' })
    expect(w.tick(T(1)).agentDecisions).toEqual([])
  })
})

/** 장면 열 — 레포·에이전트 전이를 섞는다. 세계 둘(에이전트 있음·뺌)에 같은 열을 넣는다. */
type Step = { kind: 'move'; paneId: string; status: 'working' | 'idle' | 'done' | 'blocked'; at: number; reason?: 'question' | 'permission' | 'login' | 'trust' | 'update' | 'unknown' } | { kind: 'tick'; at: number } | { kind: 'watch'; paneId: string | null } | { kind: 'settings'; patch: Partial<typeof DEFAULT_SETTINGS> } | { kind: 'reload' } | { kind: 'gap'; on: boolean } | { kind: 'question'; paneId: string; at: number }

const AGENT_PANES = new Set(['a1', 'a2', 'b1', 's-cl', 's-sh', 'n1'])

function runColumn(input: { steps: Step[]; withAgents: boolean }) {
  const w = makeAgentWorld({ repoPanes: ['r1', 'r2'], agents: standardAgents(), withAgents: input.withAgents })
  const out: { requests: DesktopNotifyRequest[]; logs: NotifyDecisionLog[]; phones: PhoneNotifyDecision[]; agentPhones: PhoneNotifyDecision[]; inbox: InboxRow[][]; badge: number[]; cards: string[][]; waiting: string[][] } = { requests: [], logs: [], phones: [], agentPhones: [], inbox: [], badge: [], cards: [], waiting: [] }
  for (const step of input.steps) {
    switch (step.kind) {
      case 'move':
        // 에이전트를 뺀 열에서는 그 pane 이 상태 묶음에 없다 — 전이도 무관(같은 객체에 기록되지만 싣지 않는다).
        w.move({ paneId: step.paneId, status: step.status, at: step.at, reason: step.reason })
        break
      case 'tick': {
        const tick = w.tick(step.at)
        for (const decision of tick.decisions) {
          out.logs.push(decisionLogOf({ decision, now: step.at }))
          out.phones.push(phoneDecisionOf(decision))
          if (decision.outcome.kind === 'surface') out.requests.push(notifyRequestOf({ event: decision.event, settings: DEFAULT_SETTINGS }))
        }
        out.agentPhones.push(...tick.agentDecisions.map(agentPhoneDecisionOf))
        const state = w.state()
        const inbox = w.inbox()
        out.inbox.push(inbox)
        out.badge.push(inbox.length)
        out.cards.push([...waitingWorktrees({ state, unreadPanes: new Set() })].sort())
        out.waiting.push(inboxRows({ state, unread: new Map() }).filter((row) => row.kind === 'waiting').map((row) => row.paneId))
        break
      }
      case 'watch':
        w.watch(step.paneId)
        break
      case 'settings':
        w.settings(step.patch)
        break
      case 'reload':
        w.reload()
        break
      case 'gap':
        w.gap(step.on)
        break
      case 'question':
        w.digest({ paneId: step.paneId, patch: { pendingQuestions: [{ question: '색?', header: '색', options: [], multiSelect: false }], pendingQuestionsAt: step.at } })
        break
    }
  }
  return out
}

/** A1~A14 를 한 열에 — 레포 사건(쿨다운·보고 있음·완료)이 에이전트 사건과 같은 묶음·같은 시각에 섞인다(A11). */
const COLUMN: Step[] = [
  { kind: 'tick', at: NOW },
  // A1·A11 — 레포 질문과 에이전트 질문이 같은 묶음
  { kind: 'move', paneId: 'r1', status: 'blocked', at: T(1), reason: 'question' },
  { kind: 'move', paneId: 'a2', status: 'blocked', at: T(1), reason: 'question' },
  { kind: 'tick', at: T(1) },
  // A11 쿨다운 — 같은 레포 worktree 의 r2 가 5초 안(에이전트 사건이 쿨다운을 건드리지 않는다)
  { kind: 'move', paneId: 'b1', status: 'blocked', at: T(2), reason: 'permission' },
  { kind: 'move', paneId: 'r2', status: 'blocked', at: T(2), reason: 'permission' },
  { kind: 'tick', at: T(2) },
  // A4 재발행
  { kind: 'tick', at: T(3) },
  // A2 사유들 · A5
  { kind: 'move', paneId: 'a2', status: 'working', at: T(10) },
  { kind: 'move', paneId: 'r1', status: 'working', at: T(10) },
  { kind: 'tick', at: T(10) },
  { kind: 'move', paneId: 'a2', status: 'blocked', at: T(11), reason: 'login' },
  { kind: 'tick', at: T(11) },
  // A8 에이전트 완료 · 레포 완료(상한)
  { kind: 'move', paneId: 'a1', status: 'working', at: T(20) },
  { kind: 'tick', at: T(20) },
  { kind: 'move', paneId: 'a1', status: 'done', at: T(21) },
  { kind: 'move', paneId: 'r1', status: 'done', at: T(21) },
  { kind: 'tick', at: T(21) },
  { kind: 'tick', at: T(21) + LATE_MATERIAL_WAIT_MS + 1 },
  // A7
  { kind: 'move', paneId: 's-cl', status: 'blocked', at: T(30), reason: 'question' },
  { kind: 'move', paneId: 'n1', status: 'blocked', at: T(30), reason: 'trust' },
  { kind: 'tick', at: T(30) },
  // A12 보고 있음 — 레포·에이전트
  { kind: 'watch', paneId: 'a1' },
  { kind: 'move', paneId: 'a1', status: 'blocked', at: T(40), reason: 'question' },
  { kind: 'move', paneId: 'r2', status: 'working', at: T(40) },
  { kind: 'tick', at: T(40) },
  { kind: 'watch', paneId: 'r2' },
  { kind: 'move', paneId: 'r2', status: 'blocked', at: T(41), reason: 'update' },
  { kind: 'tick', at: T(41) },
  { kind: 'watch', paneId: null },
  // A9 설정
  { kind: 'settings', patch: { notifyInputNeeded: false } },
  { kind: 'move', paneId: 'b1', status: 'working', at: T(50) },
  { kind: 'move', paneId: 'r1', status: 'working', at: T(50) },
  { kind: 'tick', at: T(50) },
  { kind: 'move', paneId: 'b1', status: 'blocked', at: T(51), reason: 'trust' },
  { kind: 'move', paneId: 'r1', status: 'blocked', at: T(51), reason: 'trust' },
  { kind: 'tick', at: T(51) },
  { kind: 'settings', patch: { notifyInputNeeded: true, notifyEnabled: false } },
  { kind: 'move', paneId: 'b1', status: 'working', at: T(60) },
  { kind: 'tick', at: T(60) },
  { kind: 'move', paneId: 'b1', status: 'blocked', at: T(61), reason: 'unknown' },
  { kind: 'tick', at: T(61) },
  // A14 — 에이전트 사유 모름 막힘은 유예 끝 재판정에서(새 상태 없이)
  { kind: 'tick', at: T(61) + BLOCKED_GRACE_MS },
  { kind: 'settings', patch: { notifyEnabled: true } },
  // A4 재연결 틈 · A3 재적재
  { kind: 'gap', on: true },
  { kind: 'tick', at: T(70) },
  { kind: 'gap', on: false },
  { kind: 'tick', at: T(71) },
  { kind: 'reload' },
  { kind: 'tick', at: T(80) },
  { kind: 'move', paneId: 'a2', status: 'working', at: T(81) },
  { kind: 'move', paneId: 'r2', status: 'working', at: T(81) },
  { kind: 'tick', at: T(81) },
  { kind: 'move', paneId: 'a2', status: 'blocked', at: T(82), reason: 'question' },
  { kind: 'move', paneId: 'r2', status: 'blocked', at: T(82), reason: 'question' },
  { kind: 'tick', at: T(82) },
  // A13 — 에이전트 막힘(사유 모름) 뒤 유예 안에 질문 기록 · 같은 묶음에 레포 막힘(사유 모름 — 레포는 유예 없음)
  { kind: 'move', paneId: 'a1', status: 'working', at: T(90) },
  { kind: 'move', paneId: 'r1', status: 'working', at: T(90) },
  { kind: 'tick', at: T(90) },
  { kind: 'move', paneId: 'a1', status: 'blocked', at: T(91), reason: 'unknown' },
  { kind: 'move', paneId: 'r1', status: 'blocked', at: T(91), reason: 'unknown' },
  { kind: 'tick', at: T(91) },
  { kind: 'question', paneId: 'a1', at: T(92) },
  { kind: 'tick', at: T(92) },
  { kind: 'tick', at: T(91) + BLOCKED_GRACE_MS },
]

describe('C2 데스크톱 표면은 에이전트를 뺀 같은 열과 같다 (D6 A — A1~A14 열)', () => {
  it('데스크톱 요청·결정 로그·레포 폰 결정·받은 함 줄·Dock 수·카드 「기다림」 deep-equal', () => {
    const withAgents = runColumn({ steps: COLUMN, withAgents: true })
    const without = runColumn({ steps: COLUMN, withAgents: false })
    expect(withAgents.requests).toEqual(without.requests)
    expect(withAgents.logs).toEqual(without.logs)
    expect(withAgents.phones).toEqual(without.phones)
    expect(withAgents.inbox).toEqual(without.inbox)
    expect(withAgents.badge).toEqual(without.badge)
    expect(withAgents.cards).toEqual(without.cards)
    expect(withAgents.waiting).toEqual(without.waiting)
    // 대조 — 열이 비어 있지 않다(레포 사건이 실제로 났고, 에이전트 사건도 났다).
    expect(without.requests.length).toBeGreaterThan(2)
    expect(without.inbox.flat().length).toBeGreaterThan(0)
    expect(without.agentPhones).toEqual([])
    expect(withAgents.agentPhones.length).toBeGreaterThan(3)
    // 에이전트 pane 이 데스크톱 표면 어디에도 없다.
    const paneIds = [...withAgents.logs.map((log) => log.paneId), ...withAgents.inbox.flat().map((row) => row.paneId)]
    expect(paneIds.filter((paneId) => AGENT_PANES.has(paneId))).toEqual([])
  })

  it('같은 열의 에이전트 폰 결정 — 장면별 기대', () => {
    const { agentPhones } = runColumn({ steps: COLUMN, withAgents: true })
    expect(agentPhones.map((decision) => [decision.channel, decision.wait, decision.decision])).toEqual([
      ['a2', 'question', 'surface'],
      ['b1', 'permission', 'surface'],
      ['a2', 'login', 'surface'],
      ['a1', 'question', 'watching'],
      ['b1', 'trust', 'kind_off'],
      ['b1', 'other', 'disabled'],
      ['a2', 'question', 'surface'],
      ['a1', 'question', 'surface'],
    ])
  })
})

describe('C7④ 에이전트 사건에 경로·id 원문 없음 (집을 홈 아래 둔 세계)', () => {
  it('제목의 집·홈 경로는 가려지고 집 경로·홈·에이전트 id 가 결정 어디에도 없다', () => {
    const w = world()
    w.move({ paneId: 'a1', status: 'blocked', at: T(1), reason: 'question' })
    w.move({ paneId: 'b1', status: 'blocked', at: T(1), reason: 'question' })
    const decisions = w.tick(T(1)).agentDecisions.map(agentPhoneDecisionOf)
    expect(decisions.map((decision) => decision.title)).toEqual(['notes/오늘.md 와 ~/other/계획.md 정리', '개인 대화'])
    const text = JSON.stringify(decisions)
    for (const leak of [HOME, agentHome('default'), agentHome('personal'), '"default"', 'personal']) expect(text).not.toContain(leak)
  })
})

describe('A13·A14 막힘 유예 (H2 예외 — 에이전트 줄에만, 같은 상수 BLOCKED_GRACE_MS)', () => {
  const question = { pendingQuestions: [{ question: '색?', header: '색', options: [], multiSelect: false }] }

  it('A13 리뷰어 프로브 장면 — 막힘(사유 모름) 뒤 1초에 질문 기록 → question 1건(at = 막힘 발행 시각) · other 따로 0', () => {
    const w = world()
    w.move({ paneId: 'a2', status: 'blocked', at: T(1), reason: 'unknown' })
    const blocked = w.tick(T(1))
    expect(agentBrief(blocked)).toEqual([])
    expect(blocked.deadline).toBe(T(1) + BLOCKED_GRACE_MS)
    w.digest({ paneId: 'a2', patch: { ...question, pendingQuestionsAt: T(2) } })
    const recorded = w.tick(T(2))
    expect(agentBrief(recorded)).toEqual([['input', 'a2', 'question', 'surface']])
    expect(recorded.agentDecisions[0]?.event.at).toBe(T(1))
    expect(recorded.deadline).toBeNull()
    expect(agentBrief(w.tick(T(5)))).toEqual([])
    expect(agentBrief(w.tick(T(1) + BLOCKED_GRACE_MS + 1))).toEqual([])
  })

  it('A13 유예 안의 막힘만으로는 0 · 유예 안에 질문 없이 working 으로 돌아가면 0(유예 끝이 지나도)', () => {
    const w = world()
    w.move({ paneId: 'a2', status: 'blocked', at: T(1), reason: 'unknown' })
    expect(agentBrief(w.tick(T(1)))).toEqual([])
    expect(agentBrief(w.tick(T(2)))).toEqual([])
    w.move({ paneId: 'a2', status: 'working', at: T(2.5) })
    const back = w.tick(T(2.5))
    expect(agentBrief(back)).toEqual([])
    expect(back.deadline).toBeNull()
    expect(agentBrief(w.tick(T(1) + BLOCKED_GRACE_MS))).toEqual([])
    expect(agentBrief(w.tick(T(10)))).toEqual([])
  })

  it('A14 유예 끝까지 기록 없음 → 새 상태 없이 유예 끝 시각의 재판정에서 other 1건(at = 막힘 발행 시각) · 그 뒤 기록이 늦게 와도 추가 0', () => {
    const w = world()
    w.move({ paneId: 'a2', status: 'blocked', at: T(1), reason: 'unknown' })
    const first = w.tick(T(1))
    expect(agentBrief(first)).toEqual([])
    // 요청 없이 시간만 흐름 — 훅이 거는 타이머 시각(deadline)에 판정만 다시 부른다(상태 전이 없음).
    expect(agentBrief(w.tick(T(1) + BLOCKED_GRACE_MS - 1))).toEqual([])
    const due = first.deadline
    if (due === null) throw new Error('유예 끝 시각 없음')
    const late = w.tick(due)
    expect(agentBrief(late)).toEqual([['input', 'a2', 'other', 'surface']])
    expect(late.agentDecisions[0]?.event.at).toBe(T(1))
    expect(late.deadline).toBeNull()
    w.digest({ paneId: 'a2', patch: { ...question, pendingQuestionsAt: T(6) } })
    expect(agentBrief(w.tick(T(6)))).toEqual([])
  })

  it('A14 이력이 빈 pane(처음 본 pane — blockedGraceEnd null)은 유예 없이 지금 규칙 그대로', () => {
    const w = world()
    w.reseen({ paneId: 'b1', status: 'blocked', at: T(1), reason: 'unknown' })
    const tick = w.tick(T(1))
    expect(agentBrief(tick)).toEqual([['input', 'b1', 'other', 'surface']])
    expect(tick.deadline).toBeNull()
  })

  it('사유가 있는 막힘(로그인·신뢰·업데이트)·권한·질문은 유예 없이 바로', () => {
    const w = world()
    w.move({ paneId: 'a2', status: 'blocked', at: T(1), reason: 'login' })
    w.move({ paneId: 'b1', status: 'blocked', at: T(1), reason: 'permission' })
    const tick = w.tick(T(1))
    expect(agentBrief(tick)).toEqual([['input', 'a2', 'login', 'surface'], ['input', 'b1', 'permission', 'surface']])
    expect(tick.deadline).toBeNull()
  })

  it('레포 pane 은 유예 없음(base 그대로) — 같은 막힘이 바로 other', () => {
    const w = world()
    w.move({ paneId: 'r1', status: 'blocked', at: T(1), reason: 'unknown' })
    const tick = w.tick(T(1))
    expect(tick.decisions.map((decision) => [decision.event.row.paneId, decision.event.wait])).toEqual([['r1', 'other']])
    expect(tick.deadline).toBeNull()
  })

  it('두 대화가 유예 중 — 다음 판정 시각 = 이른 쪽 유예 끝, 그 시각엔 이른 쪽만 · 다음 시각에 늦은 쪽(리뷰 r2 E3)', () => {
    const w = world()
    w.move({ paneId: 'a2', status: 'blocked', at: T(1), reason: 'unknown' })
    w.move({ paneId: 'b1', status: 'blocked', at: T(2), reason: 'unknown' })
    const held = w.tick(T(2.1))
    expect(agentBrief(held)).toEqual([])
    expect(held.deadline).toBe(T(1) + BLOCKED_GRACE_MS)
    if (held.deadline === null) throw new Error('유예 끝 없음')
    const early = w.tick(held.deadline)
    expect(agentBrief(early)).toEqual([['input', 'a2', 'other', 'surface']])
    expect(early.deadline).toBe(T(2) + BLOCKED_GRACE_MS)
    if (early.deadline === null) throw new Error('유예 끝 없음')
    const late = w.tick(early.deadline)
    expect(agentBrief(late)).toEqual([['input', 'b1', 'other', 'surface']])
    expect(late.deadline).toBeNull()
  })

  it('다음 판정 시각 = 레포 대기 중 완료 상한과 에이전트 유예 끝 중 이른 것', () => {
    const w = world()
    w.move({ paneId: 'r1', status: 'working', at: T(1) })
    w.tick(T(1))
    w.move({ paneId: 'r1', status: 'idle', at: T(2) })
    w.move({ paneId: 'a2', status: 'blocked', at: T(1.5), reason: 'unknown' })
    const tick = w.tick(T(2))
    expect(tick.deadline).toBe(Math.min(T(2) + LATE_MATERIAL_WAIT_MS, T(1.5) + BLOCKED_GRACE_MS))
  })
})
