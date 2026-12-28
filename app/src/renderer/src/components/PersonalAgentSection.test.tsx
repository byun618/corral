// @vitest-environment happy-dom
// CORR-47 C1·C7·C9 — 사이드바 개인 에이전트 섹션: 머리·에이전트 행·대화 행·빈 상태·「새 대화」·끝난 대화 걷기.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyAgentState } from '../../../shared/agent-state.js'
import { EMPTY_SESSION_DIGEST, type AgentHomeRow, type AgentStatus, type AgentTransition, type BlockedReason, type RetainedAgentRow } from '../../../shared/types.js'
import { BLOCKED_GRACE_MS } from '../agent-talk.js'
import { PersonalAgentSection } from './PersonalAgentSection.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const HOME = '/Users/Shared/c47t/agents/default'
const pane = (paneId: string, tabId: string, status: AgentStatus) => ({
  paneId, tabId, workspaceId: 'wa', title: '', agent: 'claude', agentStatus: status, agentState: emptyAgentState(1), cwd: HOME, stableCwd: HOME, focused: false, agentSession: null, digest: EMPTY_SESSION_DIGEST,
})
const tab = (tabId: string, order: number, status: AgentStatus) => ({ tabId, workspaceId: 'wa', label: '', number: order + 1, order, agentStatus: status, focused: false, panes: [pane(`p-${tabId}`, tabId, status)], digest: EMPTY_SESSION_DIGEST })
const agentWith = (tabs: ReturnType<typeof tab>[] | null, tool: AgentHomeRow['tool'] = { kind: 'ok', tool: 'claude' }): AgentHomeRow => ({
  agentId: 'default', name: null, home: HOME, tool, workspace: tabs === null ? null : { workspaceId: 'wa', label: 'default', number: 9, agentStatus: 'idle', focused: false, tabs },
})
const retainedRow: RetainedAgentRow = { paneId: 'p-gone', tabId: 't-gone', workspaceId: 'wa', title: '', agent: 'claude', agentStatus: 'done', agentState: emptyAgentState(1), cwd: HOME, retainedAt: 1 }

let root: Root
let host: HTMLElement
let calls: string[]
beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  calls = []
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

function render(input: { agent: AgentHomeRow | null; retained?: RetainedAgentRow[]; activeTabId?: string | null; opening?: boolean; now?: () => number }): void {
  act(() =>
    root.render(
      <PersonalAgentSection
        agents={input.agent === null ? [] : [input.agent]}
        retained={input.retained ?? []}
        activeTabId={input.activeTabId ?? null}
        openingAgentId={input.opening === true ? 'default' : null}
        onEnter={(tabId) => calls.push(`enter:${tabId}`)}
        onClose={(tabId) => calls.push(`close:${tabId}`)}
        onNewChat={() => calls.push('new')}
        onDismissRetained={(paneId) => calls.push(`dismiss:${paneId}`)}
        onCreate={async () => ({ kind: 'rejected', reason: 'not_allowed', message: '' })}
        onArchive={async () => ({ kind: 'rejected', reason: 'not_allowed', message: '' })}
        now={input.now}
      />,
    ),
  )
}
const q = (selector: string) => host.querySelector(selector)
/** 단추를 누른다 — 요소가 없으면 시험 실패(타입 단언 없이 좁힌다). */
const press = (selector: string): void => {
  const element = q(selector)
  if (!(element instanceof HTMLElement)) throw new Error(`없음: ${selector}`)
  act(() => element.click())
}
const all = (selector: string) => [...host.querySelectorAll(selector)]

describe('C1·C7 섹션', () => {
  it('머리 「개인 에이전트」 · 에이전트 행 1 · 대화 행 탭마다(순서) · 「새 대화」 단추 1', () => {
    render({ agent: agentWith([tab('t2', 1, 'done'), tab('t1', 0, 'working'), tab('t3', 2, 'blocked')]), activeTabId: 't2' })
    expect(q('[data-personal-agent-header]')?.textContent).toBe('개인 에이전트')
    expect(all('[data-personal-agent-row]')).toHaveLength(1)
    expect(all('[data-agent-chat-row]').map((row) => row.getAttribute('data-agent-chat-row'))).toEqual(['t1', 't2', 't3'])
    expect(all('[data-agent-chat-row] [data-agent-dot]').map((dot) => dot.getAttribute('data-agent-dot'))).toEqual(['working', 'done', 'blocked'])
    expect(q('[data-agent-chat-row="t2"]')?.classList.contains('is-active')).toBe(true)
    const button = all('[data-agent-new-chat]')
    expect(button).toHaveLength(1)
    expect(button[0]?.getAttribute('aria-label')).toBe('새 대화')
    expect(button[0]?.textContent).toBe('새 대화')
    expect(q('[data-personal-agent-empty]')).toBeNull()
  })
  it('대화 행 클릭 → onEnter(그 탭) · 「새 대화」 → onNewChat', () => {
    render({ agent: agentWith([tab('t1', 0, 'idle')]) })
    press('[data-agent-chat-row="t1"]')
    press('[data-agent-new-chat]')
    expect(calls).toEqual(['enter:t1', 'new'])
  })
  it('빈 상태 — workspace null · 탭 0 이면 대화 행 없이 문구 + 「새 대화」', () => {
    for (const agent of [agentWith(null), agentWith([])]) {
      render({ agent })
      expect(all('[data-agent-chat-row]')).toHaveLength(0)
      expect(q('[data-personal-agent-empty]')).not.toBeNull()
      expect(all('[data-agent-new-chat]')).toHaveLength(1)
    }
  })
  it('agentHomes 가 비면 섹션 없음(렌더 오류 0)', () => {
    render({ agent: null })
    expect(q('[data-personal-agent-section]')).toBeNull()
  })
  it('unsupported·broken 이면 에이전트 행에 사유', () => {
    render({ agent: agentWith(null, { kind: 'unsupported', value: 'codex' }) })
    expect(q('[data-personal-agent-notice="unsupported"]')?.textContent).toContain('codex')
    render({ agent: agentWith(null, { kind: 'broken', reason: 'JSON 아님' }) })
    expect(q('[data-personal-agent-notice="broken"]')?.textContent).toContain('JSON 아님')
    render({ agent: agentWith(null, { kind: 'missing' }) })
    expect(q('[data-personal-agent-notice]')).toBeNull()
  })
  it('S1 여는 중 — 단추가 잠기고 aria-label 은 그대로', () => {
    render({ agent: agentWith(null), opening: true })
    const button = q('[data-agent-new-chat]')
    if (!(button instanceof HTMLButtonElement)) throw new Error('단추 없음')
    expect(button.disabled).toBe(true)
    expect(button.getAttribute('aria-label')).toBe('새 대화')
    act(() => button.click())
    expect(calls).toEqual([])
  })
})

describe('C9 끝난 대화 행', () => {
  it('보존 행이 「끝난 대화」 로 보이고 ✕ 가 그 paneId 로 걷기', () => {
    render({ agent: agentWith([]), retained: [retainedRow] })
    expect(q('[data-agent-retained-row="p-gone"]')?.textContent).toContain('끝난 대화')
    press('[data-agent-retained-dismiss="p-gone"]')
    expect(calls).toEqual(['dismiss:p-gone'])
  })
})

describe('CORR-50 C1①·C8 대화 닫기 단추', () => {
  it('대화 행마다 닫기 단추 — 이름에 「대화 닫기」, 누르면 그 탭만 닫기(들어가기 0)', () => {
    render({ agent: agentWith([tab('ta', 0, 'idle'), tab('tb', 1, 'done')]) })
    expect(all('[data-agent-chat-close]').map((element) => element.getAttribute('aria-label'))).toEqual(['대화 닫기 — 대화 1', '대화 닫기 — 대화 2'])
    press('[data-agent-chat-close="tb"]')
    expect(calls).toEqual(['close:tb'])
    press('[data-agent-chat-row="ta"]')
    expect(calls).toEqual(['close:tb', 'enter:ta'])
  })
  it('닫기 단추는 행(들어가기) 단추 안에 있지 않다 — 형제', () => {
    render({ agent: agentWith([tab('ta', 0, 'idle')]) })
    expect(q('[data-agent-chat-row="ta"] [data-agent-chat-close]')).toBeNull()
    expect(q('[data-agent-chat-item="ta"] > [data-agent-chat-close="ta"]')).not.toBeNull()
  })
})

// CORR-52 T3 — 개인 에이전트 행 점의 막힘 유예(시작 = 그 blocked 발행 자신의 시각). 공유 `agentDot` 판정은 그대로다.
describe('CORR-52 T3 행 점 막힘 유예', () => {
  const T0 = Date.parse('2026-12-01T01:00:00.000Z')
  let clock = T0
  const now = (): number => clock
  const blockedTab = (input: { observedAt: number; reason?: BlockedReason | null }) => {
    const base = tab('ta', 0, 'blocked')
    const row = base.panes[0]!
    const history: AgentTransition[] = [{ status: 'working', observedAt: input.observedAt - 4000, observedVia: 'snapshot' }]
    const state = { ...row.agentState, blockedReason: input.reason ?? 'unknown', observedAt: input.observedAt, history }
    return { ...base, panes: [{ ...row, agentState: state }] }
  }
  const label = (): string | null => q('[data-agent-chat-row="ta"] [title]')?.getAttribute('title') ?? null
  beforeEach(() => {
    clock = T0
  })
  it('세움 — 막 막힌(사유 없음) 동안 「막힘」 0, 막히기 전 점(작업중)', () => {
    render({ agent: agentWith([blockedTab({ observedAt: T0 })]), now })
    expect(label()).toBe('작업중')
    clock = T0 + BLOCKED_GRACE_MS - 1
    render({ agent: agentWith([blockedTab({ observedAt: T0 })]), now })
    expect(label()).toBe('작업중')
  })
  it('지움 — 사유(질문)가 오면 「입력 대기」 · blocked 아닌 발행이면 그 점', () => {
    render({ agent: agentWith([blockedTab({ observedAt: T0 })]), now })
    clock = T0 + 800
    render({ agent: agentWith([blockedTab({ observedAt: T0, reason: 'question' })]), now })
    expect(label()).toBe('입력 대기')
    render({ agent: agentWith([tab('ta', 0, 'idle')]), now })
    expect(label()).toBe('대기')
  })
  it('지움 — 사유 없이 유예 만료면(요청 없이 — 다시 그리기를 청하지 않음) 「막힘」', async () => {
    clock = T0 + BLOCKED_GRACE_MS - 30
    render({ agent: agentWith([blockedTab({ observedAt: T0 })]), now })
    expect(label()).toBe('작업중')
    clock = T0 + BLOCKED_GRACE_MS + 1
    await act(async () => {
      await new Promise((done) => setTimeout(done, 80))
    })
    expect(label()).toBe('막힘')
  })
  it('r1 R1-01 타이머가 시계보다 일찍 울려도(울린 순간 아직 유예 안) 다시 걸어 유예 끝에 「막힘」 으로 — 갇히지 않는다', async () => {
    clock = T0 + BLOCKED_GRACE_MS - 30
    render({ agent: agentWith([blockedTab({ observedAt: T0 })]), now })
    // 타이머(30ms)가 울릴 때 벽시계는 아직 끝 5ms 전 — 일찍 울림.
    clock = T0 + BLOCKED_GRACE_MS - 5
    await act(async () => {
      await new Promise((done) => setTimeout(done, 60))
    })
    expect(label()).toBe('작업중')
    clock = T0 + BLOCKED_GRACE_MS + 1
    await act(async () => {
      await new Promise((done) => setTimeout(done, 40))
    })
    expect(label()).toBe('막힘')
  })
  it('r1 R1-03 이력이 빈 막힘 pane 은 유예 없이 「막힘」', () => {
    const base = blockedTab({ observedAt: T0 })
    render({ agent: agentWith([{ ...base, panes: base.panes.map((row) => ({ ...row, agentState: { ...row.agentState, history: [] } })) }]), now })
    expect(label()).toBe('막힘')
  })
  it('r1 R1-04 발행 시각이 미래(남은 시간 > 유예 값)면 유예가 아니다 — 처음부터 「막힘」', () => {
    render({ agent: agentWith([blockedTab({ observedAt: T0 + 60_000 })]), now })
    expect(label()).toBe('막힘')
  })
  it('적용 시점 — 오래전 observedAt 의 막힘은 처음부터 「막힘」(마운트 시각으로 메우지 않는다)', () => {
    clock = T0 + 60_000
    render({ agent: agentWith([blockedTab({ observedAt: T0 })]), now })
    expect(label()).toBe('막힘')
  })
})

// CORR-53 C3 — 질문 지문(`digest.pendingQuestions`)이 막힘 유예 안에 붙으면 행 점은 「작업중」 → 「입력 대기」 로만 간다.
// herdr 는 claude 질문을 사유 없는 blocked 로 낸다 — 「입력 대기」 의 재료는 main 판독층이 붙이는 질문 지문이다.
describe('CORR-53 C3 행 점 — 유예 안에 질문 지문이 오면 「막힘」 을 그리지 않는다', () => {
  const T0 = Date.parse('2026-12-28T01:00:00.000Z')
  let clock = T0
  const now = (): number => clock
  const asking = { question: '점심 뭐 먹을까?', header: null, options: [{ label: '김밥', description: null }, { label: '라면', description: null }], multiSelect: null }
  const blockedTab = (input: { questions: boolean }) => {
    const base = tab('ta', 0, 'blocked')
    const row = base.panes[0]!
    const history: AgentTransition[] = [{ status: 'working', observedAt: T0 - 2000, observedVia: 'event' }]
    const reason: BlockedReason = 'unknown'
    const via: AgentTransition['observedVia'] = 'event'
    const state = { ...row.agentState, blockedReason: reason, observedAt: T0, observedVia: via, history }
    const digest = input.questions ? { ...EMPTY_SESSION_DIGEST, pendingQuestions: [asking], pendingQuestionsAt: T0 - 200 } : EMPTY_SESSION_DIGEST
    return { ...base, panes: [{ ...row, agentState: state, digest }] }
  }
  const label = (): string | null => q('[data-agent-chat-row="ta"] [title]')?.getAttribute('title') ?? null
  beforeEach(() => {
    clock = T0
  })
  it('ⓐ blocked 발행 → 1.5초 뒤 질문 지문 → 「작업중」 → 「입력 대기」, 유예가 끝나도 「막힘」 0', async () => {
    const seen: (string | null)[] = []
    const steps: { at: number; questions: boolean }[] = [{ at: 0, questions: false }, { at: 750, questions: false }, { at: 1500, questions: true }, { at: 2250, questions: true }]
    for (const { at, questions } of steps) {
      clock = T0 + at
      render({ agent: agentWith([blockedTab({ questions })]), now })
      seen.push(label())
    }
    clock = T0 + BLOCKED_GRACE_MS + 1
    await act(async () => {
      await new Promise((done) => setTimeout(done, 80))
    })
    seen.push(label())
    render({ agent: agentWith([blockedTab({ questions: true })]), now })
    seen.push(label())
    expect(seen).toEqual(['작업중', '작업중', '입력 대기', '입력 대기', '입력 대기', '입력 대기'])
    expect(seen).not.toContain('막힘')
  })
  it('ⓑ 유예 안에 질문 지문이 안 오면 유예 끝에 「막힘」(CORR-52 그대로)', async () => {
    clock = T0 + BLOCKED_GRACE_MS - 30
    render({ agent: agentWith([blockedTab({ questions: false })]), now })
    expect(label()).toBe('작업중')
    clock = T0 + BLOCKED_GRACE_MS + 1
    await act(async () => {
      await new Promise((done) => setTimeout(done, 80))
    })
    expect(label()).toBe('막힘')
  })
})
