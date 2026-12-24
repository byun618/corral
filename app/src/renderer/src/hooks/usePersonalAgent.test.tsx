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
  view = usePersonalAgent({ agentHomes, notify: () => undefined, onShow: () => undefined, intentMark: () => 0, closeTab: () => undefined })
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
    act(() => view.newChat())
    await act(async () => { answer({ kind: 'opened', agentId: 'default', workspaceId: 'wa', tabId: 't-p2', paneId: 'p2', createdWorkspace: false }) })
    expect(view.open).toBe(false)
    act(() => vi.advanceTimersByTime(PENDING_CHAT_MS - 1000))
    act(() => root.render(<Harness agentHomes={home(['p1', 'p2'])} />))
    expect([view.open, view.tabId]).toEqual([true, 't-p2'])
  })
  it('기한이 지나면 조용히 포기 — 늦게 나타나도 화면을 옮기지 않는다', async () => {
    act(() => root.render(<Harness agentHomes={home(['p1'])} />))
    act(() => view.newChat())
    await act(async () => { answer({ kind: 'opened', agentId: 'default', workspaceId: 'wa', tabId: 't-p2', paneId: 'p2', createdWorkspace: false }) })
    act(() => vi.advanceTimersByTime(PENDING_CHAT_MS + 1))
    act(() => root.render(<Harness agentHomes={home(['p1', 'p2'])} />))
    expect([view.open, view.tabId]).toEqual([false, null])
  })
})
