// CORR-46 리뷰 r3 R3-C m3·F6 — 집 루트가 심링크를 지날 때 조각이 실경로 cwd 의 에이전트 workspace 를 잡는다(`agentHomeSpellings` 실경로 갈래).

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyAgentState } from '../shared/agent-state.js'
import { EMPTY_SESSION_DIGEST, type WorkspaceRow } from '../shared/types.js'
import { agentHomeSpellings, agentViewOf } from './agent-view.js'

let scratch = ''
beforeEach(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'c46-view-'))
})
afterEach(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

function workspaceAt(input: { id: string; stableCwd: string }): WorkspaceRow {
  const tabId = `${input.id}:t1`
  return { workspaceId: input.id, label: input.id, number: 1, focused: false, agentStatus: 'idle',
    tabs: [{ tabId, workspaceId: input.id, label: '1', number: 1, order: 0, focused: false, agentStatus: 'idle', digest: EMPTY_SESSION_DIGEST,
      panes: [{ paneId: `${input.id}:p1`, tabId, workspaceId: input.id, title: 'p', agent: 'claude', agentStatus: 'idle', agentState: emptyAgentState(0),
        cwd: input.stableCwd, stableCwd: input.stableCwd, focused: false, digest: EMPTY_SESSION_DIGEST, agentSession: null }] }] }
}

describe('F6 — 심링크 집 루트', () => {
  it('집 루트가 심링크면 herdr 가 주는 실경로 cwd 의 workspace 를 조각이 잡는다', () => {
    const real = path.join(scratch, 'real')
    fs.mkdirSync(path.join(real, 'default'), { recursive: true })
    const link = path.join(scratch, 'link')
    fs.symlinkSync(real, link)
    const home = path.join(link, 'default')
    const realHome = fs.realpathSync.native(home)
    expect(realHome).not.toBe(home)
    expect(agentHomeSpellings(home)).toEqual([home, realHome])
    const view = agentViewOf({ agents: [{ agentId: 'default', name: null, home, tool: { kind: 'ok', tool: 'claude' } }], workspaces: [workspaceAt({ id: 'w7', stableCwd: realHome })],
      skeleton: [], skeletonSocket: '/s', socketPath: '/s' })
    expect(view.agentHomes[0]?.workspace?.workspaceId).toBe('w7')
    expect([...view.agentWorkspaceIds]).toEqual(['w7'])
  })
})
