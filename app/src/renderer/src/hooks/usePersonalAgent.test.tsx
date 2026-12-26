// @vitest-environment happy-dom
// CORR-47 C3 S2 — 응답의 pane 이 기한(`PENDING_CHAT_MS`) 안에 안 나타나면 조용히 포기한다(늦게 나타나도 화면을 옮기지 않는다 — 행만 보인다).
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyAgentState } from '../../../shared/agent-state.js'
import { EMPTY_SESSION_DIGEST, type AgentHomeRow, type OpenAgentChatResult } from '../../../shared/types.js'
import { PENDING_CHAT_MS, usePersonalAgent, type PersonalAgentView } from './usePersonalAgent.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const HOME = '/Users/Shared/c47t/agents/default'
const home = (paneIds: string[]): AgentHomeRow[] => [
  {
    agentId: 'default',
    name: null,
    home: HOME,
    tool: { kind: 'ok', tool: 'claude' },
    workspace: {
      workspaceId: 'wa', label: 'default', number: 9, agentStatus: 'idle', focused: false,
      tabs: paneIds.map((paneId, index) => ({
        tabId: `t-${paneId}`, workspaceId: 'wa', label: '', number: index + 1, order: index, agentStatus: 'idle', focused: false, digest: EMPTY_SESSION_DIGEST,
        panes: [{ paneId, tabId: `t-${paneId}`, workspaceId: 'wa', title: '', agent: 'claude', agentStatus: 'idle', agentState: emptyAgentState(0), cwd: HOME, stableCwd: HOME, focused: false, agentSession: null, digest: EMPTY_SESSION_DIGEST }],
      })),
    },
  },
]

let root: Root
let host: HTMLElement
let view: PersonalAgentView
let answer: (result: OpenAgentChatResult) => void

function Harness({ agentHomes }: { agentHomes: AgentHomeRow[] }): null {
  view = usePersonalAgent({ agentHomes, notify: () => undefined, onShow: () => undefined, intentMark: () => 0, closeTab: () => undefined, focusChat: () => undefined })
  return null
}

beforeEach(() => {
  vi.useFakeTimers()
  host = document.createElement('div')
  root = createRoot(host)
  Reflect.set(window, 'corral', { openAgentChat: () => new Promise<OpenAgentChatResult>((resolve) => { answer = resolve }) })
})
afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
})

describe('S2 기한', () => {
  it('기한 안에 나타나면 띄운다', async () => {
    act(() => root.render(<Harness agentHomes={home(['p1'])} />))
    act(() => view.newChat('default'))
    await act(async () => { answer({ kind: 'opened', agentId: 'default', workspaceId: 'wa', tabId: 't-p2', paneId: 'p2', createdWorkspace: false }) })
    expect(view.open).toBe(false)
    act(() => vi.advanceTimersByTime(PENDING_CHAT_MS - 1000))
    act(() => root.render(<Harness agentHomes={home(['p1', 'p2'])} />))
    expect([view.open, view.tabId]).toEqual([true, 't-p2'])
  })
  it('기한이 지나면 조용히 포기 — 늦게 나타나도 화면을 옮기지 않는다', async () => {
    act(() => root.render(<Harness agentHomes={home(['p1'])} />))
    act(() => view.newChat('default'))
    await act(async () => { answer({ kind: 'opened', agentId: 'default', workspaceId: 'wa', tabId: 't-p2', paneId: 'p2', createdWorkspace: false }) })
    act(() => vi.advanceTimersByTime(PENDING_CHAT_MS + 1))
    act(() => root.render(<Harness agentHomes={home(['p1', 'p2'])} />))
    expect([view.open, view.tabId]).toEqual([false, null])
  })
})

describe('r1 F7 — 닫은 뒤 이웃으로 옮길 때 입력 포커스 신호(focusChat)를 행 클릭과 같이 낸다', () => {
  let focusCalls = 0
  let closeRequests: Array<{ tabId: string; onClosed: (closed: readonly string[]) => void }> = []
  function Closing({ agentHomes }: { agentHomes: AgentHomeRow[] }): null {
    view = usePersonalAgent({ agentHomes, notify: () => undefined, onShow: () => undefined, intentMark: () => 0, closeTab: (request) => { closeRequests.push(request) }, focusChat: () => { focusCalls += 1 } })
    return null
  }
  beforeEach(() => {
    focusCalls = 0
    closeRequests = []
  })

  it('닫힘 확인 + 사라짐 → 이웃으로, focusChat 1회', () => {
    act(() => root.render(<Closing agentHomes={home(['p1', 'p2'])} />))
    act(() => view.enter('t-p1'))
    act(() => view.close('t-p1'))
    act(() => closeRequests[0]?.onClosed(['t-p1']))
    act(() => root.render(<Closing agentHomes={home(['p2'])} />))
    expect([view.open, view.tabId, focusCalls]).toEqual([true, 't-p2', 1])
  })

  it('r2 G1 같은 대화에 닫기 두 번(닫힘 응답 전 ⌘W 두 번) — 첫 요청의 닫힘 확인 + 사라짐 → 이웃으로(두 번째 요청은 이미 없는 탭이라 확인이 안 온다)', () => {
    act(() => root.render(<Closing agentHomes={home(['p1', 'p2'])} />))
    act(() => view.enter('t-p1'))
    act(() => view.close('t-p1'))
    act(() => view.close('t-p1'))
    act(() => closeRequests[0]?.onClosed(['t-p1']))
    act(() => root.render(<Closing agentHomes={home(['p2'])} />))
    expect([closeRequests.length, view.open, view.tabId, focusCalls]).toEqual([2, true, 't-p2', 1])
  })

  it('r2 G1 다른 대화로 옮긴 뒤의 닫기는 앞 기록을 덮는다 — 앞 대화의 늦은 닫힘 확인으로 옮기지 않는다', () => {
    act(() => root.render(<Closing agentHomes={home(['p1', 'p2', 'p3'])} />))
    act(() => view.enter('t-p1'))
    act(() => view.close('t-p1'))
    act(() => view.enter('t-p2'))
    act(() => view.close('t-p2'))
    act(() => closeRequests[0]?.onClosed(['t-p1']))
    act(() => root.render(<Closing agentHomes={home(['p2', 'p3'])} />))
    expect([view.tabId, focusCalls]).toEqual(['t-p2', 0])
    act(() => closeRequests[1]?.onClosed(['t-p2']))
    act(() => root.render(<Closing agentHomes={home(['p3'])} />))
    expect([view.tabId, focusCalls]).toEqual(['t-p3', 1])
  })

  it('r3 L2 확인 없이 끝난 닫기 뒤 목록이 바뀌고 같은 대화를 다시 닫으면 — 이웃은 두 번째 요청 때 행 순서의 다음(리뷰 RV3-claude-10)', () => {
    act(() => root.render(<Closing agentHomes={home(['p1', 'p2', 'p3'])} />))
    act(() => view.enter('t-p1'))
    act(() => view.close('t-p1'))
    act(() => root.render(<Closing agentHomes={home(['p1', 'pn', 'p2', 'p3'])} />))
    act(() => view.close('t-p1'))
    act(() => closeRequests[1]?.onClosed(['t-p1']))
    act(() => root.render(<Closing agentHomes={home(['pn', 'p2', 'p3'])} />))
    expect([view.tabId, focusCalls]).toEqual(['t-pn', 1])
  })

  it('닫힘 확인 없이 사라짐(S7) → 빈 상태, focusChat 0', () => {
    act(() => root.render(<Closing agentHomes={home(['p1', 'p2'])} />))
    act(() => view.enter('t-p1'))
    act(() => view.close('t-p1'))
    act(() => root.render(<Closing agentHomes={home(['p2'])} />))
    expect([view.open, view.tabId, focusCalls]).toEqual([true, null, 0])
  })
})
