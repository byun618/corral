// CORR-46 A3·A5·A7 — 여는 경로(실행 도구 갈림·가드·두 번 열기), 재기동 뒤 다시 붙기(잘못 붙지 않기). 상태 조각(A6)은 `adapter/internal/agent-slice.test.ts`.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyAgentState } from '../shared/agent-state.js'
import { EMPTY_SESSION_DIGEST, type OpenAgentChatResult, type PaneRow, type WorkspaceRow } from '../shared/types.js'
import { AGENT_CHAT_MEMORY_TTL_MS, OPEN_AGENT_CHAT_CHANNEL, agentHomeRowOf, agentWorkspaceIds, createAgentChatOpener, findAgentWorkspace, registerAgentChatIpc, type AgentChatDeps, type AgentRequests, type Bindings } from './agent-chat.js'
import { AGENT_ID, AGENT_JSON, agentHomePath, archiveAgentHome, createAgentHome, listAgents, prepareAgentHome, readAgentTool } from './agent-home.js'

const HOME = '/agents-root/default'
const NONE: Bindings = { known: true, ids: new Set() }
const UNKNOWN: Bindings = { known: false }
const bound = (...ids: string[]): Bindings => ({ known: true, ids: new Set(ids) })

/** pane 하나 — `stable` = herdr 안정 cwd, `foreground` = 전경 cwd(store 가 `cwd` 칸에 먼저 접는 값). */
type PaneSpec = { stable: string | null; foreground?: string | null }
function pane(input: { id: string; workspaceId: string; tabId: string; spec: PaneSpec }): PaneRow {
  return { paneId: input.id, tabId: input.tabId, workspaceId: input.workspaceId, title: input.id, agent: 'claude', agentStatus: 'idle', agentState: emptyAgentState(0),
    cwd: input.spec.foreground ?? input.spec.stable, stableCwd: input.spec.stable, focused: false, digest: EMPTY_SESSION_DIGEST, agentSession: null }
}
function workspace(input: { id: string; panes: PaneSpec[] }): WorkspaceRow {
  return { workspaceId: input.id, label: input.id, number: 1, focused: false, agentStatus: 'idle',
    tabs: input.panes.map((spec, index) => {
      const tabId = `${input.id}:t${index + 1}`
      return { tabId, workspaceId: input.id, label: String(index + 1), number: index + 1, order: index, focused: false, agentStatus: 'idle', digest: EMPTY_SESSION_DIGEST,
        panes: [pane({ id: `${input.id}:p${index + 1}`, workspaceId: input.id, tabId, spec })] }
    }) }
}
const at = (stable: string | null, foreground?: string | null): PaneSpec => ({ stable, foreground })
const find = (rows: WorkspaceRow[], bindings: Bindings = NONE): string | null =>
  findAgentWorkspace({ workspaces: rows, homes: [HOME], bindings })?.workspaceId ?? null

describe('A7 — 매칭 규칙: 다시 붙고, 잘못 붙지 않는다', () => {
  it('집 cwd 의 workspace 에 붙는다 — 실경로 표기·집 아래 폴더도', () => {
    expect(find([workspace({ id: 'w3', panes: [at(HOME)] })])).toBe('w3')
    expect(findAgentWorkspace({ workspaces: [workspace({ id: 'w3', panes: [at('/private/agents-root/default')] })], homes: [HOME, '/private/agents-root/default'], bindings: NONE })?.workspaceId).toBe('w3')
    expect(find([workspace({ id: 'w3', panes: [at(`${HOME}/memory`)] })])).toBe('w3')
  })

  it('R1-C — 전경 cwd 만 집 밖인 pane(Bash 로 /tmp 명령)·셸 탭 하나가 집 밖으로 간 workspace 도 유지된다', () => {
    expect(find([workspace({ id: 'w3', panes: [at(HOME, '/tmp')] })])).toBe('w3')
    expect(find([workspace({ id: 'w3', panes: [at(HOME), at('/repos/elsewhere', '/repos/elsewhere')] })])).toBe('w3')
  })

  it('R1-C — 레포 카드에 바인딩된 workspace 는 약한 증거(집 안 pane 이 일부)로는 가져가지 않는다', () => {
    expect(find([workspace({ id: 'w1', panes: [at('/repos/app'), at(HOME)] })], bound('w1'))).toBeNull()
    expect(find([workspace({ id: 'w1', panes: [at('/repos/app'), at(HOME)] }), workspace({ id: 'w4', panes: [at(HOME), at('/tmp')] })], bound('w1'))).toBe('w4')
  })

  it('R2-B ⓑ — 강한 증거(모든 pane 이 집 안)는 낡은 바인딩을 이긴다 — 그런 것이 하나뿐일 때', () => {
    expect(find([workspace({ id: 'w7', panes: [at(HOME)] })], bound('w7'))).toBe('w7')
    expect(find([workspace({ id: 'w7', panes: [at(HOME)] }), workspace({ id: 'w8', panes: [at(HOME)] })], bound('w7', 'w8'))).toBeNull()
  })

  it('R2-B — 바인딩 아닌 후보가 바인딩된 강한 후보보다 앞선다(레포 cwd 가 집으로 온 레포 workspace 를 안 뺏는다)', () => {
    const rows = [workspace({ id: 'w1', panes: [at(HOME)] }), workspace({ id: 'w7', panes: [at(HOME)] })]
    expect(find(rows, bound('w1'))).toBe('w7')
    expect(find([workspace({ id: 'w1', panes: [at(HOME)] }), workspace({ id: 'w7', panes: [at(HOME), at('/tmp')] })], bound('w1'))).toBe('w7')
  })

  it('R2-B ⓐ — 바인딩을 모르면(빈 골격·세션 전환 직후) 약한 증거로는 안 고르고, 강한 증거도 둘 이상이면 안 고른다', () => {
    expect(find([workspace({ id: 'w7', panes: [at(HOME), at('/tmp')] })], UNKNOWN)).toBeNull()
    expect(find([workspace({ id: 'w7', panes: [at(HOME)] })], UNKNOWN)).toBe('w7')
    // 빈 골격 + 레포 workspace(w1)의 안정 cwd 도 집 — 어느 쪽이 레포 것인지 모른다
    expect(find([workspace({ id: 'w1', panes: [at(HOME)] }), workspace({ id: 'w7', panes: [at(HOME)] })], UNKNOWN)).toBeNull()
    expect(find([], UNKNOWN)).toBeNull()
  })

  it('R3-C m1 — 탭 0(pane 없음) workspace 는 증거가 아니다 — 바인딩을 알든 모르든', () => {
    const empty: WorkspaceRow = { ...workspace({ id: 'w5', panes: [] }), tabs: [] }
    expect(find([empty], NONE)).toBeNull()
    expect(find([empty], UNKNOWN)).toBeNull()
    expect(find([empty, workspace({ id: 'w7', panes: [at(HOME)] })], UNKNOWN)).toBe('w7')
  })

  it('① workspace 가 닫혀 store 에 없으면 null', () => {
    const row = (rows: WorkspaceRow[]) => agentHomeRowOf({ agentId: AGENT_ID, home: HOME, homes: [HOME], tool: { kind: 'ok', tool: 'claude' }, workspaces: rows, bindings: NONE })
    expect(row([workspace({ id: 'w3', panes: [at(HOME)] })]).workspace?.workspaceId).toBe('w3')
    expect(row([]).workspace).toBeNull()
  })

  it('② herdr 가 같은 id 를 다른 cwd 의 workspace 에 다시 주면 붙이지 않는다', () => {
    expect(find([workspace({ id: 'w3', panes: [at(HOME)] })])).toBe('w3')
    expect(find([workspace({ id: 'w3', panes: [at('/repos/other')] })])).toBeNull()
  })

  it('③ 집 밖 workspace·이름만 비슷한 경로·안정 cwd 모름은 붙이지 않는다 — 전경 cwd 만 집 안이어도', () => {
    expect(find([workspace({ id: 'w4', panes: [at('/agents-root')] })])).toBeNull()
    expect(find([workspace({ id: 'w4', panes: [at('/agents-root/default-2')] })])).toBeNull()
    expect(find([workspace({ id: 'w4', panes: [at(null, HOME)] })])).toBeNull()
    expect(find([workspace({ id: 'w4', panes: [at('/repos/x', HOME)] })])).toBeNull()
  })

  it('새 프로세스(기억 없음)에서 같은 store 행으로 다시 만들면 같은 workspace·pane 이 붙는다', () => {
    const rows = [workspace({ id: 'w2', panes: [at('/repos/x')] }), workspace({ id: 'w5', panes: [at(HOME), at(HOME)] })]
    const make = (input: WorkspaceRow[]) => agentHomeRowOf({ agentId: AGENT_ID, home: HOME, homes: [HOME], tool: { kind: 'ok', tool: 'claude' }, workspaces: input, bindings: bound('w2') })
    const first = make(rows)
    const again = make(structuredClone(rows))
    expect(again).toEqual(first)
    expect(again.workspace?.tabs.flatMap((tab) => tab.panes.map((item) => item.paneId))).toEqual(['w5:p1', 'w5:p2'])
    expect([...agentWorkspaceIds([again])]).toEqual(['w5'])
  })
})

/**
 * 가짜 herdr — `truth` 는 herdr 가 아는 workspace, `visible` 이 false 면 store 가 아직 그것을 못 받은 상태(push 지연)다.
 * `failStartOn` 에 든 workspace 의 새 탭은 `agent.start` 가 거절된다(탭은 생긴다).
 */
type FakeState = {
  visible: boolean
  /** store 가 보이는 모양을 바꾼다(늦은 봉투 — 탭 0·cwd 모름). 없으면 `truth` 그대로. */
  view: ((truth: WorkspaceRow[]) => WorkspaceRow[]) | null
  failStartOn: Set<string>
  /** 새 workspace 의 첫 pane `agent.start` 가 거절된다(셸 workspace 가 남는다). */
  failWorkspaceStart: boolean
  /** 링크 live 여부·레포 카드 바인딩·가짜 시계(ms) — R3-A·B. */
  live: boolean
  bindings: Bindings
  clock: number
}
function fakeHerdr(): { truth: WorkspaceRow[]; calls: string[]; state: FakeState; deps: Pick<AgentChatDeps, 'openWorkspace' | 'createTab' | 'closeTab' | 'workspaces' | 'bindings' | 'linkLive' | 'now'> } {
  const truth: WorkspaceRow[] = []
  const calls: string[] = []
  const state: FakeState = { visible: true, view: null, failStartOn: new Set<string>(), failWorkspaceStart: false, live: true, bindings: NONE, clock: 0 }
  let next = 7
  return {
    truth,
    calls,
    state,
    deps: {
      workspaces: () => (!state.visible ? [] : state.view === null ? truth : state.view(truth)),
      bindings: () => state.bindings,
      linkLive: () => state.live,
      now: () => state.clock,
      openWorkspace: async ({ cwd, kind }) => {
        await new Promise((resolve) => setTimeout(resolve, 5))
        const id = `w${next++}`
        calls.push(`workspace.create ${kind}`)
        truth.push(workspace({ id, panes: [at(cwd)] }))
        if (state.failWorkspaceStart) return { ok: false, error: 'agent_start_failed: root', tabId: null, workspaceId: id }
        return { ok: true, workspaceId: id, tabId: `${id}:t1`, paneId: `${id}:p1` }
      },
      createTab: async ({ workspaceId, cwd, kind }) => {
        calls.push(`tab.create ${workspaceId} ${kind}`)
        const target = truth.find((row) => row.workspaceId === workspaceId)
        if (target === undefined) return { ok: false, error: 'workspace_not_found', tabId: null, workspaceId: null }
        const index = target.tabs.length + 1
        const tabId = `${workspaceId}:t${index}`
        target.tabs.push({ tabId, workspaceId, label: String(index), number: index, order: index - 1, focused: false, agentStatus: 'idle', digest: EMPTY_SESSION_DIGEST,
          panes: [pane({ id: `${workspaceId}:p${index}`, workspaceId, tabId, spec: at(cwd) })] })
        if (state.failStartOn.has(workspaceId)) return { ok: false, error: 'agent_start_failed: x', tabId, workspaceId: null }
        return { ok: true, workspaceId, tabId, paneId: `${workspaceId}:p${index}` }
      },
      closeTab: async ({ tabId }) => {
        calls.push(`tab.close ${tabId}`)
        for (const row of truth) row.tabs = row.tabs.filter((tab) => tab.tabId !== tabId)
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

function opener(input: { root: string; herdr: ReturnType<typeof fakeHerdr>; socket?: string | null | (() => string | null); prepareCalls?: string[] }): { open: () => Promise<OpenAgentChatResult>; requests: AgentRequests } {
  const requests = createAgentChatOpener({
    root: input.root,
    agents: () => listAgents({ root: input.root }),
    create: createAgentHome,
    archive: archiveAgentHome,
    forgetRetained: () => undefined,
    homesOf: (home) => [home, fs.realpathSync.native(home)],
    prepare: (args) => {
      input.prepareCalls?.push(args.root)
      return prepareAgentHome(args)
    },
    socketPath: () => (input.socket === undefined ? '/fake.sock' : typeof input.socket === 'function' ? input.socket() : input.socket),
    log: () => undefined,
    ...input.herdr.deps,
  })
  // CORR-56 — 열기가 agentId 를 받는다. 이 파일의 시험은 기본 에이전트 경로다.
  return { open: () => requests.open({ agentId: AGENT_ID }), requests }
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
    expect(herdr.truth.map((row) => row.workspaceId)).toEqual(['w7'])
    const home = agentHomePath({ root, agentId: AGENT_ID })
    expect(herdr.truth[0]?.tabs.flatMap((tab) => tab.panes.map((item) => item.stableCwd))).toEqual([home, home])
  })

  it('R1-B·F3 — store 가 방금 만든 workspace 를 아직 못 보여도 둘째·셋째 열기는 그 workspace 에 탭을 더한다', async () => {
    const herdr = fakeHerdr()
    herdr.state.visible = false
    const chat = opener({ root: path.join(scratch, 'agents'), herdr })
    const results = [await chat.open(), await chat.open(), await chat.open()]
    expect(results.map((item) => (item.kind === 'opened' ? `${item.workspaceId}:${item.createdWorkspace}` : item.reason))).toEqual(['w7:true', 'w7:false', 'w7:false'])
    expect(herdr.truth).toHaveLength(1)
    expect(herdr.calls).toEqual(['workspace.create claude', 'tab.create w7 claude', 'tab.create w7 claude'])
  })

  it('R1-B — 기억한 workspace 가 그 사이 닫혔으면(탭 만들기 실패) 기억을 버리고 새로 연다', async () => {
    const herdr = fakeHerdr()
    herdr.state.visible = false
    const chat = opener({ root: path.join(scratch, 'agents'), herdr })
    await chat.open()
    herdr.truth.length = 0 // herdr 쪽에서 닫힘
    const second = await chat.open()
    expect(second).toMatchObject({ kind: 'opened', workspaceId: 'w8', createdWorkspace: true })
    expect(herdr.calls).toEqual(['workspace.create claude', 'tab.create w7 claude', 'workspace.create claude'])
  })

  it('R1-B — store 가 그 id 를 다른 cwd 의 workspace 로 보이면 기억을 믿지 않는다(id 재사용)', async () => {
    const herdr = fakeHerdr()
    herdr.state.visible = false
    const chat = opener({ root: path.join(scratch, 'agents'), herdr })
    await chat.open()
    herdr.truth.splice(0, 1, workspace({ id: 'w7', panes: [at('/repos/other')] }))
    herdr.state.visible = true
    const second = await chat.open()
    expect(second).toMatchObject({ kind: 'opened', workspaceId: 'w8', createdWorkspace: true })
  })

  it('R2-A — store 가 그 id 를 탭 0 으로 올렸어도(pane 봉투가 아직) 기억을 유지해 둘째도 workspace 하나', async () => {
    const herdr = fakeHerdr()
    herdr.state.view = (truth) => truth.map((row) => ({ ...row, tabs: [] }))
    const chat = opener({ root: path.join(scratch, 'agents'), herdr })
    const results = [await chat.open(), await chat.open()]
    expect(results.map((item) => (item.kind === 'opened' ? `${item.workspaceId}:${item.createdWorkspace}` : item.reason))).toEqual(['w7:true', 'w7:false'])
    expect(herdr.truth).toHaveLength(1)
  })

  it('R2-A — store 가 그 workspace 의 pane 안정 cwd 를 모르면(null) 기억을 유지해 둘째도 workspace 하나', async () => {
    const herdr = fakeHerdr()
    herdr.state.view = (truth) => truth.map((row) => ({ ...row, tabs: row.tabs.map((tab) => ({ ...tab, panes: tab.panes.map((item) => ({ ...item, stableCwd: null, cwd: null })) })) }))
    const chat = opener({ root: path.join(scratch, 'agents'), herdr })
    const results = [await chat.open(), await chat.open()]
    expect(results.map((item) => (item.kind === 'opened' ? `${item.workspaceId}:${item.createdWorkspace}` : item.reason))).toEqual(['w7:true', 'w7:false'])
    expect(herdr.truth).toHaveLength(1)
  })

  it('R2-A — 첫 pane 기동이 거절돼 셸 workspace 가 남으면 그 id 를 기억해 다음 열기는 거기 탭을 더한다(store 가 아직 못 봐도)', async () => {
    const herdr = fakeHerdr()
    herdr.state.visible = false
    herdr.state.failWorkspaceStart = true
    const chat = opener({ root: path.join(scratch, 'agents'), herdr })
    expect(await chat.open()).toMatchObject({ kind: 'rejected', reason: 'launch_failed' })
    herdr.state.failWorkspaceStart = false
    expect(await chat.open()).toMatchObject({ kind: 'opened', workspaceId: 'w7', createdWorkspace: false })
    expect(herdr.truth).toHaveLength(1)
  })

  it('R2-A — 세션(소켓)이 바뀌면 다른 서버의 같은 id 를 믿지 않는다 — 기억을 버리고 새로 연다', async () => {
    const herdr = fakeHerdr()
    herdr.state.visible = false
    let socket = '/a.sock'
    const chat = opener({ root: path.join(scratch, 'agents'), herdr, socket: () => socket })
    await chat.open()
    socket = '/b.sock'
    expect(await chat.open()).toMatchObject({ kind: 'opened', workspaceId: 'w8', createdWorkspace: true })
    expect(herdr.calls).toEqual(['workspace.create claude', 'workspace.create claude'])
  })

  it('R3-C m2 — 기억한 workspace 의 pane 이 집 안·집 밖 섞여 있으면(매칭은 바인딩 때문에 못 고름) 기억을 유지한다', async () => {
    const herdr = fakeHerdr()
    const chat = opener({ root: path.join(scratch, 'agents'), herdr })
    await chat.open()
    herdr.state.bindings = bound('w7')
    herdr.state.view = (truth) => truth.map((row) => workspace({ id: row.workspaceId, panes: [at(row.tabs[0]?.panes[0]?.stableCwd ?? null), at('/tmp')] }))
    expect(await chat.open()).toMatchObject({ kind: 'opened', workspaceId: 'w7', createdWorkspace: false })
    expect(herdr.truth).toHaveLength(1)
  })

  it('R3-B — 시한 안이면 store 가 그 id 를 탭 0 으로 보여도 기억대로 탭을 더한다', async () => {
    const herdr = fakeHerdr()
    herdr.state.view = (truth) => truth.map((row) => ({ ...row, tabs: [] }))
    const chat = opener({ root: path.join(scratch, 'agents'), herdr })
    await chat.open()
    herdr.state.clock = AGENT_CHAT_MEMORY_TTL_MS
    expect(await chat.open()).toMatchObject({ kind: 'opened', workspaceId: 'w7', createdWorkspace: false })
  })

  it('R3-B — 시한이 지나면 기억을 버리고 매칭만 본다 — 재사용 행(탭 0)이면 새 workspace', async () => {
    const herdr = fakeHerdr()
    herdr.state.view = (truth) => truth.map((row) => ({ ...row, tabs: [] }))
    const chat = opener({ root: path.join(scratch, 'agents'), herdr })
    await chat.open()
    herdr.state.clock = AGENT_CHAT_MEMORY_TTL_MS + 1
    expect(await chat.open()).toMatchObject({ kind: 'opened', workspaceId: 'w8', createdWorkspace: true })
    expect(herdr.calls).toEqual(['workspace.create claude', 'workspace.create claude'])
  })

  it('R3-B — 시한이 지나도 만든 workspace 가 매칭에 잡히면(pane 안정 cwd 가 집) 거기 탭을 더한다', async () => {
    const herdr = fakeHerdr()
    const chat = opener({ root: path.join(scratch, 'agents'), herdr })
    await chat.open()
    herdr.state.clock = AGENT_CHAT_MEMORY_TTL_MS * 10
    expect(await chat.open()).toMatchObject({ kind: 'opened', workspaceId: 'w7', createdWorkspace: false })
    expect(herdr.truth).toHaveLength(1)
  })

  it('R3-A — 링크가 live 가 아니면 not_ready — 집 폴더·herdr 무접촉', async () => {
    const herdr = fakeHerdr()
    herdr.state.live = false
    const root = path.join(scratch, 'agents')
    const prepareCalls: string[] = []
    expect(await opener({ root, herdr, prepareCalls }).open()).toMatchObject({ kind: 'rejected', reason: 'not_ready' })
    expect(prepareCalls).toEqual([])
    expect(herdr.calls).toEqual([])
    expect(fs.existsSync(root)).toBe(false)
  })

  it('R3-A — 바인딩을 모르면(첫 골격 전·세션 전환 직후) 약한 증거 workspace 가 있어도·강한 증거 하나여도 not_ready — 무접촉', async () => {
    for (const panes of [[at(HOME), at('/tmp')], [at(HOME)]]) {
      const herdr = fakeHerdr()
      herdr.state.bindings = UNKNOWN
      const root = path.join(scratch, `agents-${panes.length}`)
      herdr.truth.push(workspace({ id: 'w3', panes: panes.map((spec) => (spec.stable === HOME ? at(agentHomePath({ root, agentId: AGENT_ID })) : spec)) }))
      const prepareCalls: string[] = []
      expect(await opener({ root, herdr, prepareCalls }).open()).toMatchObject({ kind: 'rejected', reason: 'not_ready' })
      expect(prepareCalls).toEqual([])
      expect(herdr.calls).toEqual([])
      expect(fs.existsSync(root)).toBe(false)
      expect(herdr.truth).toHaveLength(1)
    }
  })

  it('R3-A — 준비된 뒤(live·바인딩 앎) 다시 열면 있는 에이전트 workspace 에 탭을 더한다', async () => {
    const herdr = fakeHerdr()
    herdr.state.live = false
    const chat = opener({ root: path.join(scratch, 'agents'), herdr })
    expect(await chat.open()).toMatchObject({ kind: 'rejected', reason: 'not_ready' })
    herdr.state.live = true
    expect(await chat.open()).toMatchObject({ kind: 'opened', workspaceId: 'w7', createdWorkspace: true })
    expect(await chat.open()).toMatchObject({ kind: 'opened', workspaceId: 'w7', createdWorkspace: false })
  })

  it('R1-B — tab.create 뒤 agent.start 가 거절되면 셸만 남은 그 탭을 닫고 launch_failed', async () => {
    const herdr = fakeHerdr()
    const chat = opener({ root: path.join(scratch, 'agents'), herdr })
    await chat.open()
    herdr.state.failStartOn.add('w7')
    const second = await chat.open()
    expect(second).toEqual({ kind: 'rejected', reason: 'launch_failed', message: 'agent_start_failed: x' })
    expect(herdr.calls).toEqual(['workspace.create claude', 'tab.create w7 claude', 'tab.close w7:t2'])
    expect(herdr.truth[0]?.tabs.map((tab) => tab.tabId)).toEqual(['w7:t1'])
  })

  it('동시에 두 번 불러도 workspace 는 하나다(요청을 한 줄로 세운다)', async () => {
    const herdr = fakeHerdr()
    const chat = opener({ root: path.join(scratch, 'agents'), herdr })
    const results = await Promise.all([chat.open(), chat.open()])
    expect(results.map((item) => (item.kind === 'opened' ? item.createdWorkspace : null))).toEqual([true, false])
    expect(herdr.truth).toHaveLength(1)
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
    const handlers = new Map<string, (event: { ours: boolean }, value: unknown) => unknown>()
    registerAgentChatIpc<{ ours: boolean }>({ handle: (channel, listener) => handlers.set(channel, listener), allowed: (event) => event.ours, requests: chat.requests })
    const handler = handlers.get(OPEN_AGENT_CHAT_CHANNEL)
    expect(OPEN_AGENT_CHAT_CHANNEL).toBe('corral:openAgentChat')
    const denied = await handler?.({ ours: false }, { agentId: AGENT_ID })
    expect(denied).toEqual({ kind: 'rejected', reason: 'not_allowed', message: '허용되지 않은 발신자' })
    expect(prepareCalls).toEqual([])
    expect(herdr.calls).toEqual([])
    expect(fs.existsSync(root)).toBe(false)
    const allowed = await handler?.({ ours: true }, { agentId: AGENT_ID })
    expect(allowed).toMatchObject({ kind: 'opened', createdWorkspace: true })
  })

  it('herdr 가 workspace 만들기를 거절하면 launch_failed', async () => {
    const herdr = fakeHerdr()
    herdr.deps.openWorkspace = async () => ({ ok: false, error: 'agent_start_failed: x', tabId: null, workspaceId: null })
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
