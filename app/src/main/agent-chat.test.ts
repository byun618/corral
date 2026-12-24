// CORR-46 A3·A5·A6·A7 — 여는 경로(실행 도구 갈림·가드·두 번 열기), 상태 조각, 재기동 뒤 다시 붙기(잘못 붙지 않기).

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyAgentState } from '../shared/agent-state.js'
import { EMPTY_SESSION_DIGEST, type AgentStatus, type OpenAgentChatResult, type PaneRow, type WorkspaceRow } from '../shared/types.js'
import { OPEN_AGENT_CHAT_CHANNEL, agentHomeRowOf, agentWorkspaceIds, createAgentChatOpener, findAgentWorkspace, registerAgentChatIpc, type AgentChatDeps } from './agent-chat.js'
import { AGENT_ID, AGENT_JSON, agentHomePath, prepareAgentHome, readAgentTool } from './agent-home.js'

const HOME = '/agents-root/default'

function pane(input: { id: string; workspaceId: string; cwd: string | null; status?: AgentStatus }): PaneRow {
  return { paneId: input.id, tabId: `${input.workspaceId}:t1`, workspaceId: input.workspaceId, title: input.id, agent: 'claude',
    agentStatus: input.status ?? 'idle', agentState: emptyAgentState(0), cwd: input.cwd, focused: false, digest: EMPTY_SESSION_DIGEST, agentSession: null }
}
function workspace(input: { id: string; cwds: Array<string | null> }): WorkspaceRow {
  return { workspaceId: input.id, label: input.id, number: 1, focused: false, agentStatus: 'idle',
    tabs: input.cwds.map((cwd, index) => ({ tabId: `${input.id}:t${index + 1}`, workspaceId: input.id, label: String(index + 1), number: index + 1, order: index,
      focused: false, agentStatus: 'idle', digest: EMPTY_SESSION_DIGEST, panes: [pane({ id: `${input.id}:p${index + 1}`, workspaceId: input.id, cwd })] })) }
}

describe('A7 — 매칭 규칙: 다시 붙고, 잘못 붙지 않는다', () => {
  it('집 cwd 의 workspace 에 붙는다 — 실경로 표기·집 아래 폴더도', () => {
    expect(findAgentWorkspace({ workspaces: [workspace({ id: 'w3', cwds: [HOME] })], homes: [HOME] })?.workspaceId).toBe('w3')
    expect(findAgentWorkspace({ workspaces: [workspace({ id: 'w3', cwds: ['/private/agents-root/default', `${HOME}/memory`] })], homes: [HOME, '/private/agents-root/default'] })?.workspaceId).toBe('w3')
  })

  it('① workspace 가 닫혀 store 에 없으면 null', () => {
    const rows = [workspace({ id: 'w3', cwds: [HOME] })]
    expect(agentHomeRowOf({ agentId: AGENT_ID, home: HOME, homes: [HOME], tool: { kind: 'ok', tool: 'claude' }, workspaces: rows }).workspace?.workspaceId).toBe('w3')
    expect(agentHomeRowOf({ agentId: AGENT_ID, home: HOME, homes: [HOME], tool: { kind: 'ok', tool: 'claude' }, workspaces: [] }).workspace).toBeNull()
  })

  it('② herdr 가 같은 id 를 다른 cwd 의 workspace 에 다시 주면 붙이지 않는다', () => {
    const before = [workspace({ id: 'w3', cwds: [HOME] })]
    expect(findAgentWorkspace({ workspaces: before, homes: [HOME] })?.workspaceId).toBe('w3')
    const reused = [workspace({ id: 'w3', cwds: ['/repos/other'] })]
    expect(findAgentWorkspace({ workspaces: reused, homes: [HOME] })).toBeNull()
  })

  it('③ 집 밖 cwd 의 workspace·집 밖 pane 이 섞인 workspace·이름만 비슷한 경로·cwd 모름은 붙이지 않는다', () => {
    expect(findAgentWorkspace({ workspaces: [workspace({ id: 'w4', cwds: ['/agents-root'] })], homes: [HOME] })).toBeNull()
    expect(findAgentWorkspace({ workspaces: [workspace({ id: 'w4', cwds: [HOME, '/repos/x'] })], homes: [HOME] })).toBeNull()
    expect(findAgentWorkspace({ workspaces: [workspace({ id: 'w4', cwds: ['/agents-root/default-2'] })], homes: [HOME] })).toBeNull()
    expect(findAgentWorkspace({ workspaces: [workspace({ id: 'w4', cwds: [null] })], homes: [HOME] })).toBeNull()
  })

  it('새 프로세스(기억 없음)에서 같은 store 행으로 다시 만들면 같은 workspace·pane 이 붙는다', () => {
    const rows = [workspace({ id: 'w2', cwds: ['/repos/x'] }), workspace({ id: 'w5', cwds: [HOME, HOME] })]
    const first = agentHomeRowOf({ agentId: AGENT_ID, home: HOME, homes: [HOME], tool: { kind: 'ok', tool: 'claude' }, workspaces: rows })
    const again = agentHomeRowOf({ agentId: AGENT_ID, home: HOME, homes: [HOME], tool: { kind: 'ok', tool: 'claude' }, workspaces: structuredClone(rows) })
    expect(again).toEqual(first)
    expect(again.workspace?.tabs.flatMap((tab) => tab.panes.map((item) => item.paneId))).toEqual(['w5:p1', 'w5:p2'])
    expect([...agentWorkspaceIds([again])]).toEqual(['w5'])
  })
})

/** 가짜 herdr — 연 workspace 를 store 행으로 기억한다. */
function fakeHerdr(): { rows: WorkspaceRow[]; calls: string[]; deps: Pick<AgentChatDeps, 'openWorkspace' | 'createTab' | 'workspaces'> } {
  const rows: WorkspaceRow[] = []
  const calls: string[] = []
  let next = 7
  return {
    rows,
    calls,
    deps: {
      workspaces: () => rows,
      openWorkspace: async ({ cwd, kind }) => {
        await new Promise((resolve) => setTimeout(resolve, 5))
        const id = `w${next++}`
        calls.push(`workspace.create ${kind}`)
        rows.push(workspace({ id, cwds: [cwd] }))
        return { ok: true, workspaceId: id, tabId: `${id}:t1`, paneId: `${id}:p1` }
      },
      createTab: async ({ workspaceId, cwd, kind }) => {
        calls.push(`tab.create ${workspaceId} ${kind}`)
        const target = rows.find((row) => row.workspaceId === workspaceId)
        if (target === undefined) return { ok: false, error: 'workspace_not_found' }
        const index = target.tabs.length + 1
        const tabId = `${workspaceId}:t${index}`
        target.tabs.push({ tabId, workspaceId, label: String(index), number: index, order: index - 1, focused: false, agentStatus: 'idle', digest: EMPTY_SESSION_DIGEST,
          panes: [{ ...pane({ id: `${workspaceId}:p${index}`, workspaceId, cwd }), tabId }] })
        return { ok: true, workspaceId, tabId, paneId: `${workspaceId}:p${index}` }
      },
    },
  }
}

let scratch = ''
beforeEach(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'c46-chat-'))
})
afterEach(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

function opener(input: { root: string; herdr: ReturnType<typeof fakeHerdr>; socket?: string | null; prepareCalls?: string[] }): ReturnType<typeof createAgentChatOpener> {
  return createAgentChatOpener({
    agentId: AGENT_ID,
    root: input.root,
    homesOf: (home) => [home, fs.realpathSync.native(home)],
    prepare: (args) => {
      input.prepareCalls?.push(args.root)
      return prepareAgentHome(args)
    },
    socketPath: () => (input.socket === undefined ? '/fake.sock' : input.socket),
    sleep: () => Promise.resolve(),
    waitIntervalMs: 0,
    waitTries: 3,
    log: () => undefined,
    ...input.herdr.deps,
  })
}

describe('A5 — 여는 경로', () => {
  it('처음엔 집에서 workspace 를 열어 Claude pane, 두 번째는 같은 workspace 에 새 탭 — workspace 하나·탭 둘', async () => {
    const root = path.join(scratch, 'agents')
    const herdr = fakeHerdr()
    const chat = opener({ root, herdr })
    const first = await chat.open()
    const second = await chat.open()
    expect(first).toEqual({ kind: 'opened', agentId: AGENT_ID, workspaceId: 'w7', tabId: 'w7:t1', paneId: 'w7:p1', createdWorkspace: true })
    expect(second).toEqual({ kind: 'opened', agentId: AGENT_ID, workspaceId: 'w7', tabId: 'w7:t2', paneId: 'w7:p2', createdWorkspace: false })
    expect(herdr.calls).toEqual(['workspace.create claude', 'tab.create w7 claude'])
    expect(herdr.rows.map((row) => row.workspaceId)).toEqual(['w7'])
    expect(herdr.rows[0]?.tabs.flatMap((tab) => tab.panes.map((item) => item.cwd))).toEqual([agentHomePath({ root, agentId: AGENT_ID }), agentHomePath({ root, agentId: AGENT_ID })])
  })

  it('동시에 두 번 불러도 workspace 는 하나다(요청을 한 줄로 세운다)', async () => {
    const herdr = fakeHerdr()
    const chat = opener({ root: path.join(scratch, 'agents'), herdr })
    const results = await Promise.all([chat.open(), chat.open()])
    expect(results.map((item) => (item.kind === 'opened' ? item.createdWorkspace : null))).toEqual([true, false])
    expect(herdr.rows).toHaveLength(1)
  })

  it('세션이 없으면 집을 만들지 않고 거절', async () => {
    const root = path.join(scratch, 'agents')
    const herdr = fakeHerdr()
    const result = await opener({ root, herdr, socket: null }).open()
    expect(result).toMatchObject({ kind: 'rejected', reason: 'no_session' })
    expect(fs.existsSync(root)).toBe(false)
    expect(herdr.calls).toEqual([])
  })

  it('가드 — 다른 발신자는 not_allowed, 집 준비·pane 생성 없음', async () => {
    const root = path.join(scratch, 'agents')
    const herdr = fakeHerdr()
    const prepareCalls: string[] = []
    const chat = opener({ root, herdr, prepareCalls })
    const handlers = new Map<string, (event: { ours: boolean }) => unknown>()
    registerAgentChatIpc<{ ours: boolean }>({ handle: (channel, listener) => handlers.set(channel, listener), allowed: (event) => event.ours, open: chat.open })
    const handler = handlers.get(OPEN_AGENT_CHAT_CHANNEL)
    expect(OPEN_AGENT_CHAT_CHANNEL).toBe('corral:openAgentChat')
    const denied = await handler?.({ ours: false })
    expect(denied).toEqual({ kind: 'rejected', reason: 'not_allowed', message: '허용되지 않은 발신자' })
    expect(prepareCalls).toEqual([])
    expect(herdr.calls).toEqual([])
    expect(fs.existsSync(root)).toBe(false)
    const allowed = await handler?.({ ours: true })
    expect(allowed).toMatchObject({ kind: 'opened', createdWorkspace: true })
  })

  it('herdr 가 workspace 만들기를 거절하면 launch_failed', async () => {
    const herdr = fakeHerdr()
    herdr.deps.openWorkspace = async () => ({ ok: false, error: 'agent_start_failed: x' })
    const result = await opener({ root: path.join(scratch, 'agents'), herdr }).open()
    expect(result).toEqual({ kind: 'rejected', reason: 'launch_failed', message: 'agent_start_failed: x' })
  })
})

describe('A3 — 여는 경로가 실행 도구로 갈린다: claude 밖은 pane 없이 거절, 원본 그대로', () => {
  for (const item of [{ body: '{ "tool": "codex" }\n', reason: 'unsupported_tool' }, { body: 'not json', reason: 'broken_agent_json' }] as const) {
    it(`${item.reason}`, async () => {
      const root = path.join(scratch, 'agents')
      const home = agentHomePath({ root, agentId: AGENT_ID })
      prepareAgentHome({ root, agentId: AGENT_ID })
      fs.writeFileSync(path.join(home, AGENT_JSON), item.body)
      fs.writeFileSync(path.join(home, 'MEMORY.md'), 'MEMORY-MARKER-c46-onyx\n')
      const herdr = fakeHerdr()
      const result: OpenAgentChatResult = await opener({ root, herdr }).open()
      expect(result).toMatchObject({ kind: 'rejected', reason: item.reason })
      expect(herdr.calls).toEqual([])
      expect(fs.readFileSync(path.join(home, AGENT_JSON), 'utf8')).toBe(item.body)
      expect(fs.readFileSync(path.join(home, 'MEMORY.md'), 'utf8')).toBe('MEMORY-MARKER-c46-onyx\n')
      expect(readAgentTool(home).kind).not.toBe('ok')
    })
  }
})
