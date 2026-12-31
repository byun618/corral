// CORR-74 R1-09 — `index.ts` 가 꽂는 폰 열기 동작 묶음의 인자. 닫기는 데스크톱 탭 닫기를 확인을 마친 것으로(confirmed·확인한 pane = 요청한 대화 pane 하나), 나머지는 받은 값 그대로.
import { describe, expect, it } from 'vitest'
import { phoneOpenActions, type PhoneOpenParts } from './open-actions.js'

function parts(): { calls: unknown[]; parts: PhoneOpenParts } {
  const calls: unknown[] = []
  return {
    calls,
    parts: {
      agentChat: { open: async (input) => (calls.push(['open', input]), { kind: 'rejected', reason: 'not_ready', message: '' }) },
      closeTabsByIds: async (input) => (calls.push(['closeTabsByIds', input]), { outcome: 'closed', closed: [...input.tabIds] }),
      openWorktreeRow: async (input) => (calls.push(['openWorktreeRow', input]), { ok: true, workspaceId: 'w', rejection: null, error: null }),
      createRowInWorkspace: async (input) => (calls.push(['createRowInWorkspace', input]), { ok: true, paneId: 'p', tabId: 't', retries: 0, error: null }),
      talk: {
        trustFromPhone: async (input) => (calls.push(['trustFromPhone', input]), { ok: true }),
        trustScreenOf: async (input) => (calls.push(['trustScreenOf', input]), { kind: 'none' }),
      },
    },
  }
}

describe('R1-09 폰 열기 동작 묶음 — 데스크톱 함수 인자', () => {
  it('닫기 = 그 탭 하나를 확인을 마친 것으로(confirmed·늘 확인 안 함·확인한 pane = 받은 paneIds 그대로 — 허브는 요청한 대화 pane 하나만 준다·조용한 pane 없음)', async () => {
    const fake = parts()
    await phoneOpenActions(fake.parts).closeTab({ tabId: 't-1', paneIds: ['p-1', 'p-2'] })
    expect(fake.calls).toEqual([['closeTabsByIds', { tabIds: ['t-1'], confirmed: true, alwaysConfirm: false, confirmedPaneIds: ['p-1', 'p-2'], quietPaneIds: [] }]])
  })

  it('새 대화·워크트리 열기·행 만들기·신뢰·판독 — 받은 값 그대로 같은 함수로', async () => {
    const fake = parts()
    const actions = phoneOpenActions(fake.parts)
    await actions.openAgentChat({ agentId: 'default' })
    await actions.openWorktree({ repoRoot: '/fx/r', path: '/fx/r/.wt/a', isLinked: true })
    await actions.createRow({ workspaceId: 'w-1', kind: 'grok' })
    await actions.trust({ paneId: 'p-1' })
    await actions.screen({ paneId: 'p-1' })
    expect(fake.calls).toEqual([
      ['open', { agentId: 'default' }],
      ['openWorktreeRow', { repoRoot: '/fx/r', path: '/fx/r/.wt/a', isLinked: true }],
      ['createRowInWorkspace', { workspaceId: 'w-1', kind: 'grok' }],
      ['trustFromPhone', { paneId: 'p-1' }],
      ['trustScreenOf', { paneId: 'p-1' }],
    ])
  })
})
