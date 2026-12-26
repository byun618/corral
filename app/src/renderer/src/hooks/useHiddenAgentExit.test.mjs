// @vitest-environment happy-dom
/* global document */
// CORR-60 A10 9행 — 요청 없이 상태 오감: 저장(ui-prefs)을 읽기 전에 에이전트 화면을 열어 두고(읽기 전엔 모두 보인다), 읽은 뒤 그 에이전트가 숨으면 나간다.
// App 은 읽기 전 부트 화면이라 이 전제를 화면으로 만들 수 없다(App.agent-profile.test.mjs 9행) — 판정 훅을 App 과 같은 훅들(실제 `usePersonalAgent` ·
// `useUserProfiles` · `useUserProfileAgents`)과 App 과 같은 순서로 잇고 hydrate 를 뒤에 보낸다. 경로·id 는 지어낸 값.
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EMPTY_SESSION_DIGEST } from '../../../shared/types.js'
import { emptyAgentState } from '../../../shared/agent-state.js'
import { useHiddenAgentExit } from './useHiddenAgentExit.js'
import { usePersonalAgent } from './usePersonalAgent.js'
import { useUserProfileAgents } from './useUserProfileAgents.js'
import { useUserProfiles } from './useUserProfiles.js'
import { agentOfTab } from '../personal-agent.js'

const agentHome = (agentId) => {
  const workspaceId = `wk-${agentId}`
  return {
    agentId, name: agentId, home: `/agents/${agentId}`, tool: { kind: 'ok', tool: 'claude' },
    workspace: { workspaceId, label: agentId, number: 9, agentStatus: 'idle', focused: false, tabs: [{ tabId: `t-${agentId}`, workspaceId, label: '', number: 1, order: 0, agentStatus: 'idle', focused: false, digest: EMPTY_SESSION_DIGEST, panes: [{ paneId: `p-${agentId}`, tabId: `t-${agentId}`, workspaceId, title: '', agent: 'claude', agentStatus: 'idle', agentState: emptyAgentState(0), cwd: null, focused: false, agentSession: null, digest: EMPTY_SESSION_DIGEST }] }] },
  }
}
const AGENTS = [agentHome('kx'), agentHome('kz')]
const SIGHTING = { roots: ['/repo/a'], registered: ['/repo/a'] }
const PREFS = { userProfiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }], activeUserProfileId: 'work', userProfileRepos: { '/repo/a': 'work' }, userProfileAgents: { kx: 'home' } }

let current = null
let leaves = 0
function Harness() {
  const view = usePersonalAgent({ agentHomes: AGENTS, notify: () => {}, onShow: () => {}, intentMark: () => 0, closeTab: () => {}, focusChat: () => {} })
  const profiles = useUserProfiles(SIGHTING)
  const agents = useUserProfileAgents({ store: profiles.store })
  const viewed = view.open ? agentOfTab({ agentHomes: AGENTS, tabId: view.tabId }) : null
  useHiddenAgentExit({ viewedAgentId: viewed?.agentId ?? null, shown: agents.shown, leave: () => { leaves += 1; view.leave() } })
  current = { view, profiles, agents }
  return null
}
let root
const run = async (step) => {
  await act(async () => step())
  await act(async () => {})
}
beforeEach(async () => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)
  current = null
  leaves = 0
  vi.stubGlobal('corral', { setUiPrefs: () => {} })
  root = createRoot(document.createElement('div'))
  await act(async () => root.render(createElement(Harness)))
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

describe('A10 9행 — 판정이 저장 읽기(hydrate) 때도 선다', () => {
  it('읽기 전 kx 화면(모두 보임) → 읽은 뒤 kx 가 「개인」 지정·활성 「회사」 → 나감(1회)', async () => {
    await run(() => current.view.enter('t-kx'))
    expect(current.agents.shown('kx')).toBe(true)
    expect(current.view.open).toBe(true)
    await run(() => {
      current.profiles.hydrate(PREFS)
      current.agents.hydrate(PREFS)
    })
    expect(current.agents.shown('kx')).toBe(false)
    expect(current.view.open).toBe(false)
    expect(leaves).toBe(1)
  })
  it('양성 대조 — 읽은 뒤에도 보이는 에이전트(kz)면 유지, 나가기 0', async () => {
    await run(() => current.view.enter('t-kz'))
    await run(() => {
      current.profiles.hydrate(PREFS)
      current.agents.hydrate(PREFS)
    })
    expect(current.view.open).toBe(true)
    expect(leaves).toBe(0)
  })
  it('읽기 실패(null)면 모두 보인다 — 유지', async () => {
    await run(() => current.view.enter('t-kx'))
    await run(() => {
      current.profiles.hydrate(null)
      current.agents.hydrate(null)
    })
    expect(current.view.open).toBe(true)
    expect(leaves).toBe(0)
  })
})
