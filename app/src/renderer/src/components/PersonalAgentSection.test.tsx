// @vitest-environment happy-dom
// CORR-47 C1·C7·C9 — 사이드바 개인 에이전트 섹션: 머리·에이전트 행·대화 행·빈 상태·「새 대화」·끝난 대화 걷기.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyAgentState } from '../../../shared/agent-state.js'
import { EMPTY_SESSION_DIGEST, type AgentHomeRow, type AgentStatus, type RetainedAgentRow } from '../../../shared/types.js'
import { PersonalAgentSection } from './PersonalAgentSection.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const HOME = '/Users/Shared/c47t/agents/default'
const pane = (paneId: string, tabId: string, status: AgentStatus) => ({
  paneId, tabId, workspaceId: 'wa', title: '', agent: 'claude', agentStatus: status, agentState: emptyAgentState(1), cwd: HOME, stableCwd: HOME, focused: false, agentSession: null, digest: EMPTY_SESSION_DIGEST,
})
const tab = (tabId: string, order: number, status: AgentStatus) => ({ tabId, workspaceId: 'wa', label: '', number: order + 1, order, agentStatus: status, focused: false, panes: [pane(`p-${tabId}`, tabId, status)], digest: EMPTY_SESSION_DIGEST })
const agentWith = (tabs: ReturnType<typeof tab>[] | null, tool: AgentHomeRow['tool'] = { kind: 'ok', tool: 'claude' }): AgentHomeRow => ({
  agentId: 'default', home: HOME, tool, workspace: tabs === null ? null : { workspaceId: 'wa', label: 'default', number: 9, agentStatus: 'idle', focused: false, tabs },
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

function render(input: { agent: AgentHomeRow | null; retained?: RetainedAgentRow[]; activeTabId?: string | null; opening?: boolean }): void {
  act(() =>
    root.render(
      <PersonalAgentSection
        agent={input.agent}
        retained={input.retained ?? []}
        activeTabId={input.activeTabId ?? null}
        opening={input.opening ?? false}
        onEnter={(tabId) => calls.push(`enter:${tabId}`)}
        onClose={(tabId) => calls.push(`close:${tabId}`)}
        onNewChat={() => calls.push('new')}
        onDismissRetained={(paneId) => calls.push(`dismiss:${paneId}`)}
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
