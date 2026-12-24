// CORR-50 C1⑤ — corral 이 닫은 대화는 「끝난 대화」 보존 행을 남기지 않는다(198 ② — done 으로 닫아도). corral 밖에서 닫힌 done 대화는 남는다(CORR-47 C9).
// 대화 닫기는 레포 탭 닫기와 같은 길(`closeTabsByIds` → `withRetentionSuppressed` 가 탭 id 에 억제 표를 찍는다)이라, 여기서는 그 표가 대화 탭에도 같게 듣는지 본다.

import { describe, expect, it } from 'vitest'
import { WorkspaceStore } from './store.js'

const HOME = '/Users/Shared/c50t/agents/default'
const snapshot = {
  workspaces: [{ workspace_id: 'w7', label: 'default', number: 1 }],
  tabs: [
    { tab_id: 'w7:t1', workspace_id: 'w7', label: '1', number: 1 },
    { tab_id: 'w7:t2', workspace_id: 'w7', label: '2', number: 2 },
  ],
  panes: [
    { pane_id: 'w7:p1', tab_id: 'w7:t1', workspace_id: 'w7', agent: 'claude', agent_status: 'done', cwd: HOME },
    { pane_id: 'w7:p2', tab_id: 'w7:t2', workspace_id: 'w7', agent: 'claude', agent_status: 'idle', cwd: HOME },
  ],
}

describe('C1⑤ 대화 닫기와 보존 행', () => {
  it('C1⑤ corral 이 닫은 done 대화(억제 표 → tab_closed)는 보존 행 0', () => {
    const store = new WorkspaceStore()
    store.applySnapshot(snapshot)
    store.suppressRetention('w7:t1')
    store.applyEvent({ event: 'tab_closed', data: { tab_id: 'w7:t1', workspace_id: 'w7' } })
    expect(store.retainedRows()).toEqual([])
  })

  it('C1⑤ 대조 — 같은 pane 을 corral 밖에서 닫으면(억제 표 없음) 「끝난 대화」 행 1', () => {
    const store = new WorkspaceStore()
    store.applySnapshot(snapshot)
    store.applyEvent({ event: 'tab_closed', data: { tab_id: 'w7:t1', workspace_id: 'w7' } })
    expect(store.retainedRows().map((row) => row.paneId)).toEqual(['w7:p1'])
  })
})
