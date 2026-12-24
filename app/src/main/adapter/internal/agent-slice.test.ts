// CORR-46 A6 — 상태 조각을 `currentState` 와 같은 함수(`agentHomeRowOf`)로, herdr 이벤트(스냅샷·상태 전이 push)로 채운 store 에서 만든다.
// herdr 봉투 모양을 쓰므로 어댑터 안에 둔다(경계 검사기 R1·R4).

import { describe, expect, it } from 'vitest'
import type { AgentStatus } from '../../../shared/types.js'
import { agentHomeRowOf } from '../../agent-chat.js'
import { AGENT_ID } from '../../agent-home.js'
import { WorkspaceStore } from './store.js'

const HOME = '/agents-root/default'

describe('A6 — 상태 조각을 herdr 이벤트로 채운 store 에서 만든다', () => {
  it('에이전트 pane 의 working·done·blocked 가 조각에 실리고, 레포 workspace 는 조각에 없다', () => {
    const store = new WorkspaceStore()
    store.applySnapshot({
      workspaces: [
        { workspace_id: 'w1', label: 'repo', number: 1, focused: true, agent_status: 'unknown' },
        { workspace_id: 'w2', label: 'default', number: 2, focused: false, agent_status: 'unknown' },
      ],
      tabs: [
        { tab_id: 'w1:t1', workspace_id: 'w1', label: '1', number: 1, agent_status: 'unknown' },
        { tab_id: 'w2:t1', workspace_id: 'w2', label: '1', number: 1, agent_status: 'unknown' },
      ],
      panes: [
        { pane_id: 'w1:p1', tab_id: 'w1:t1', workspace_id: 'w1', cwd: '/repos/x', agent_status: 'idle' },
        { pane_id: 'w2:p1', tab_id: 'w2:t1', workspace_id: 'w2', cwd: HOME, agent_status: 'idle' },
      ],
    })
    const statusNow = (): AgentStatus | undefined =>
      agentHomeRowOf({ agentId: AGENT_ID, home: HOME, homes: [HOME], tool: { kind: 'ok', tool: 'claude' }, workspaces: store.rows(), bindings: { known: true, ids: new Set(['w1']) } }).workspace?.tabs[0]?.panes[0]?.agentStatus
    const seen: Array<AgentStatus | undefined> = [statusNow()]
    for (const status of ['working', 'done', 'blocked'] as const) {
      store.applyEvent({ event: 'pane_agent_status_changed', data: { pane_id: 'w2:p1', agent_status: status } })
      seen.push(statusNow())
    }
    expect(seen).toEqual(['idle', 'working', 'done', 'blocked'])
    const row = agentHomeRowOf({ agentId: AGENT_ID, home: HOME, homes: [HOME], tool: { kind: 'ok', tool: 'claude' }, workspaces: store.rows(), bindings: { known: true, ids: new Set(['w1']) } })
    expect(row).toMatchObject({ agentId: AGENT_ID, home: HOME, tool: { kind: 'ok', tool: 'claude' } })
    expect(row.workspace?.workspaceId).toBe('w2')
  })
})

describe('R1-C — store 는 herdr 의 안정 cwd 를 전경 cwd 와 따로 든다', () => {
  it('전경 cwd 가 집 밖이어도 cwd 칸(뜻 그대로 — 전경 우선)과 별개로 stableCwd 는 집이고 조각이 유지된다', () => {
    const store = new WorkspaceStore()
    store.applySnapshot({
      workspaces: [{ workspace_id: 'w2', label: 'default', number: 1, focused: false, agent_status: 'unknown' }],
      tabs: [{ tab_id: 'w2:t1', workspace_id: 'w2', label: '1', number: 1, agent_status: 'unknown' }],
      panes: [{ pane_id: 'w2:p1', tab_id: 'w2:t1', workspace_id: 'w2', cwd: HOME, foreground_cwd: '/tmp', agent_status: 'working' }],
    })
    const pane = store.rows()[0]?.tabs[0]?.panes[0]
    expect(pane?.cwd).toBe('/tmp')
    expect(pane?.stableCwd).toBe(HOME)
    const row = agentHomeRowOf({ agentId: AGENT_ID, home: HOME, homes: [HOME], tool: { kind: 'ok', tool: 'claude' }, workspaces: store.rows(), bindings: { known: true, ids: new Set() } })
    expect(row.workspace?.workspaceId).toBe('w2')
  })
})
