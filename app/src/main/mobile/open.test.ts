// CORR-74 폰에서 열기 허브 — 받은 id 를 지금 목록에서 다시 찾기(K2·S3) · 새 대화(K3·S2·S8) · 닫기(K4·S4) · 새 세션(K6·S5) · 신뢰(K7·S7) · 기기당 1건(H8) · 신뢰 대기 칸(H4).
// 동작은 가짜(호출 기록)로 센다 — 「효과 0」 = 동작 호출 0. 새 대화의 직렬 줄은 실제 데스크톱 opener(`createAgentChatOpener`)에 가짜 herdr 를 꽂아 본다.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { emptyAgentState } from '../../shared/agent-state.js'
import { EMPTY_SESSION_DIGEST, type PaneRow, type WorkspaceRow } from '../../shared/types.js'
import { createAgentChatOpener } from '../agent-chat.js'
import { AGENT_ID, archiveAgentHome, createAgentHome, listAgents, prepareAgentHome } from '../agent-home.js'
import { closeTabsGated } from '../close-tabs.js'
import { agentIdOf } from './agents.js'
import { fixturePane } from './list-fixture.js'
import { opaqueId, type ListInput } from './list.js'
import { OpenHub, type OpenActions } from './open.js'
import type { OpenRequest } from './protocol.js'
import { openInput, openRoot, openState } from './open-fixture.js'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

type Fake = { calls: string[]; actions: OpenActions }

function fakeActions(over: Partial<OpenActions> = {}): Fake {
  const calls: string[] = []
  const actions: OpenActions = {
    openAgentChat: async ({ agentId }) => {
      calls.push(`openAgentChat ${agentId}`)
      return { kind: 'opened', agentId, workspaceId: 'ws-default', tabId: 't-new', paneId: 'p-new', createdWorkspace: false }
    },
    closeTab: async ({ tabId, paneIds }) => {
      calls.push(`closeTab ${tabId} [${paneIds.join(',')}]`)
      return { outcome: 'closed', closed: [tabId] }
    },
    openWorktree: async ({ path: target, isLinked }) => {
      calls.push(`openWorktree ${target} linked=${isLinked}`)
      return { ok: true, workspaceId: 'ws-opened', rejection: null, error: null }
    },
    createRow: async ({ workspaceId, kind }) => {
      calls.push(`createRow ${workspaceId} ${kind}`)
      return { ok: true, paneId: 'p-row', tabId: 't-row', retries: 0, error: null }
    },
    trust: async ({ paneId }) => {
      calls.push(`trust ${paneId}`)
      return { ok: true }
    },
    screen: async ({ paneId }) => {
      calls.push(`screen ${paneId}`)
      return { kind: 'none' }
    },
    ...over,
  }
  return { calls, actions }
}

function makeHub(input: { list?: () => ListInput | null; fake?: Fake; onChange?: () => void; now?: () => number } = {}): { hub: OpenHub; fake: Fake } {
  const fake = input.fake ?? fakeActions()
  const list = input.list ?? (() => openInput({ prefs: null }))
  const hub = new OpenHub({ read: list, actions: () => fake.actions, log: () => {}, onChange: input.onChange ?? (() => {}), active: () => true, now: input.now, sleep: async () => {} })
  return { hub, fake }
}

function ask(input: { hub: OpenHub; message: OpenRequest; device?: string }): Promise<unknown> {
  return new Promise((resolve) => input.hub.request({ device: input.device ?? 'd1', message: input.message, reply: (text) => resolve(JSON.parse(text)) }))
}

const AGENT = agentIdOf('default')
const wt = (key: string): string => opaqueId(openRoot(key))
const ok = (id: string, channel: string) => ({ type: 'open.result', id, ok: true, channel })
const no = (id: string, reason: string) => ({ type: 'open.result', id, ok: false, reason })

describe('K2·S3 — 지금 목록에 없는 id·다른 종류의 id 는 거절, 효과 0', () => {
  it('넷 다 — 모르는 id · 다른 종류 id 를 거절하고 동작을 부르지 않는다', async () => {
    const { hub, fake } = makeHub()
    const cases: [OpenRequest, string][] = [
      [{ type: 'agentchat.new', id: 'req-00001', agent: '0123456789abcdef' }, 'not_listed'],
      // 워크트리 id 를 에이전트 자리에
      [{ type: 'agentchat.new', id: 'req-00002', agent: wt('r1') }, 'not_listed'],
      [{ type: 'agentchat.close', id: 'req-00003', channel: 'nope' }, 'not_listed'],
      // 레포 채널 id 를 닫기 자리에(레포 세션 닫기는 없다)
      [{ type: 'agentchat.close', id: 'req-00004', channel: 'o1-c' }, 'not_listed'],
      [{ type: 'session.new', id: 'req-00005', worktree: '0123456789abcdef', tool: 'claude' }, 'not_listed'],
      // 에이전트 id 를 워크트리 자리에
      [{ type: 'session.new', id: 'req-00006', worktree: AGENT, tool: 'claude' }, 'not_listed'],
      [{ type: 'trust.accept', id: 'req-00007', channel: 'nope' }, 'not_listed'],
      // codex 레포 채널을 신뢰 자리에
      [{ type: 'trust.accept', id: 'req-00008', channel: 'o3-x' }, 'not_listed'],
    ]
    for (const [message, reason] of cases) expect(await ask({ hub, message })).toEqual(no(message.id, reason))
    expect(fake.calls).toEqual([])
  })

  it('목록이 아직(link 가 live 아님·상태 없음) — not_ready, 효과 0', async () => {
    const state = openState()
    const down = makeHub({ list: () => openInput({ prefs: null, state: { ...state, link: { ...state.link, phase: 'connecting' } } }) })
    expect(await ask({ hub: down.hub, message: { type: 'agentchat.new', id: 'req-00011', agent: AGENT } })).toEqual(no('req-00011', 'not_ready'))
    const none = makeHub({ list: () => null })
    expect(await ask({ hub: none.hub, message: { type: 'session.new', id: 'req-00012', worktree: wt('r2'), tool: 'codex' } })).toEqual(no('req-00012', 'not_ready'))
    expect([...down.fake.calls, ...none.fake.calls]).toEqual([])
  })

  it('동작 묶음이 없으면(붙은 세션 없음) not_ready — 목록 id 는 맞아도', async () => {
    const hub = new OpenHub({ read: () => openInput({ prefs: null }), actions: () => null, log: () => {}, onChange: () => {}, active: () => true })
    expect(await ask({ hub, message: { type: 'agentchat.new', id: 'req-00013', agent: AGENT } })).toEqual(no('req-00013', 'not_ready'))
  })
})

describe('K3 — 에이전트 새 대화', () => {
  it('목록 id 를 지금 상태의 에이전트 id 로 되찾아 opener 에 넘기고, 결과 채널 = 보일 pane id', async () => {
    const { hub, fake } = makeHub()
    expect(await ask({ hub, message: { type: 'agentchat.new', id: 'req-00021', agent: agentIdOf('memo') } })).toEqual(ok('req-00021', 'p-new'))
    expect(fake.calls).toEqual(['openAgentChat memo'])
  })

  it('opener 거절 사유 → 정한 코드(모르는 에이전트 = not_listed · 준비 전 = not_ready · 그 밖 = failed)', async () => {
    const reasons = [
      ['unknown_agent', 'not_listed'],
      ['not_ready', 'not_ready'],
      ['no_session', 'not_ready'],
      ['launch_failed', 'failed'],
      ['home_failed', 'failed'],
    ] as const
    for (const [reason, code] of reasons) {
      const { hub } = makeHub({ fake: fakeActions({ openAgentChat: async () => ({ kind: 'rejected', reason, message: 'x' }) }) })
      expect(await ask({ hub, message: { type: 'agentchat.new', id: 'req-00022', agent: AGENT } })).toEqual(no('req-00022', code))
    }
  })
})

/** 가짜 herdr — workspace 만들기·탭 만들기만(데스크톱 opener 시험과 같은 결). 만든 workspace 는 곧장 store 에 보인다. */
function openerWithFakeHerdr(): { calls: string[]; open: (agentId: string) => ReturnType<ReturnType<typeof createAgentChatOpener>['open']> } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'c74-opener-'))
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
  const truth: WorkspaceRow[] = []
  const calls: string[] = []
  let next = 1
  const pane = (input: { id: string; workspaceId: string; tabId: string; cwd: string }): PaneRow => ({
    paneId: input.id,
    tabId: input.tabId,
    workspaceId: input.workspaceId,
    title: input.id,
    agent: 'claude',
    agentStatus: 'idle',
    agentState: emptyAgentState(0),
    cwd: input.cwd,
    stableCwd: input.cwd,
    focused: false,
    digest: EMPTY_SESSION_DIGEST,
    agentSession: null,
  })
  const tab = (input: { workspaceId: string; index: number; cwd: string }) => {
    const tabId = `${input.workspaceId}:t${input.index}`
    return { tabId, workspaceId: input.workspaceId, label: '', number: input.index, order: input.index - 1, focused: false, agentStatus: 'idle' as const, digest: EMPTY_SESSION_DIGEST, panes: [pane({ id: `${input.workspaceId}:p${input.index}`, workspaceId: input.workspaceId, tabId, cwd: input.cwd })] }
  }
  const requests = createAgentChatOpener({
    root,
    agents: () => listAgents({ root }),
    create: createAgentHome,
    archive: archiveAgentHome,
    forgetRetained: () => undefined,
    homesOf: (home) => [home, fs.realpathSync.native(home)],
    prepare: prepareAgentHome,
    socketPath: () => '/fake.sock',
    linkLive: () => true,
    now: () => 0,
    workspaces: () => truth,
    bindings: () => ({ known: true, ids: new Set() }),
    log: () => undefined,
    openWorkspace: async ({ cwd, kind }) => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      const workspaceId = `w${next++}`
      calls.push(`workspace.create ${kind}`)
      truth.push({ workspaceId, label: workspaceId, number: 1, focused: false, agentStatus: 'idle', tabs: [tab({ workspaceId, index: 1, cwd })] })
      return { ok: true, workspaceId, tabId: `${workspaceId}:t1`, paneId: `${workspaceId}:p1` }
    },
    createTab: async ({ workspaceId, cwd, kind }) => {
      calls.push(`tab.create ${workspaceId} ${kind}`)
      const target = truth.find((row) => row.workspaceId === workspaceId)
      if (target === undefined) return { ok: false, error: 'workspace_not_found', tabId: null, workspaceId: null }
      const made = tab({ workspaceId, index: target.tabs.length + 1, cwd })
      target.tabs.push(made)
      return { ok: true, workspaceId, tabId: made.tabId, paneId: made.panes[0]?.paneId ?? '' }
    },
    closeTab: async () => undefined,
  })
  return { calls, open: (agentId) => requests.open({ agentId }) }
}

describe('K3 S2·S8 — 데스크톱과 같은 opener 인스턴스', () => {
  it('S2 — workspace 없음 → workspace 를 만들고, 있음 → 그 workspace 에 새 탭(claude)', async () => {
    const opener = openerWithFakeHerdr()
    const { hub } = makeHub({ fake: fakeActions({ openAgentChat: ({ agentId }) => opener.open(agentId) }) })
    expect(await ask({ hub, message: { type: 'agentchat.new', id: 'req-00031', agent: agentIdOf(AGENT_ID) } })).toEqual(ok('req-00031', 'w1:p1'))
    expect(await ask({ hub, message: { type: 'agentchat.new', id: 'req-00032', agent: agentIdOf(AGENT_ID) } })).toEqual(ok('req-00032', 'w1:p2'))
    expect(opener.calls).toEqual(['workspace.create claude', 'tab.create w1 claude'])
  })

  it('S8 — 데스크톱 열기와 폰 열기가 겹쳐도 한 직렬 줄: workspace 하나·대화 둘(겹침 없음)', async () => {
    const opener = openerWithFakeHerdr()
    const { hub } = makeHub({ fake: fakeActions({ openAgentChat: ({ agentId }) => opener.open(agentId) }) })
    const desktop = opener.open(AGENT_ID)
    const phone = ask({ hub, message: { type: 'agentchat.new', id: 'req-00033', agent: agentIdOf(AGENT_ID) } })
    const [desk, mine] = await Promise.all([desktop, phone])
    expect(desk).toMatchObject({ kind: 'opened', paneId: 'w1:p1', createdWorkspace: true })
    expect(mine).toEqual(ok('req-00033', 'w1:p2'))
    expect(opener.calls).toEqual(['workspace.create claude', 'tab.create w1 claude'])
  })
})

describe('H8 — 기기당 진행 중 1건', () => {
  it('결과 전 같은 기기의 둘째 요청은 busy(동작 호출 없음), 다른 기기는 그대로', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const fake = fakeActions({
      createRow: async ({ workspaceId, kind }) => {
        await gate
        return { ok: true, paneId: `p-${workspaceId}-${kind}`, tabId: 't', retries: 0, error: null }
      },
    })
    const { hub } = makeHub({ fake })
    const first = ask({ hub, message: { type: 'session.new', id: 'req-00041', worktree: wt('r1/.wt/feat'), tool: 'codex' } })
    const second = await ask({ hub, message: { type: 'agentchat.new', id: 'req-00042', agent: AGENT } })
    expect(second).toEqual(no('req-00042', 'busy'))
    expect(fake.calls).toEqual([])
    const other = ask({ hub, message: { type: 'agentchat.new', id: 'req-00043', agent: AGENT }, device: 'd2' })
    expect(await other).toEqual(ok('req-00043', 'p-new'))
    release()
    expect(await first).toEqual(ok('req-00041', 'p-ws-feat-codex'))
    // 결과가 간 뒤에는 다시 받는다.
    expect(await ask({ hub, message: { type: 'agentchat.new', id: 'req-00044', agent: AGENT } })).toEqual(ok('req-00044', 'p-new'))
  })

  it('동작이 던져도 기기 줄이 풀린다(failed)', async () => {
    const { hub } = makeHub({ fake: fakeActions({ openAgentChat: async () => Promise.reject(new Error('boom')) }) })
    expect(await ask({ hub, message: { type: 'agentchat.new', id: 'req-00045', agent: AGENT } })).toEqual(no('req-00045', 'failed'))
    expect(await ask({ hub, message: { type: 'agentchat.close', id: 'req-00046', channel: 'ag-i' } })).toEqual(ok('req-00046', 'ag-i'))
  })
})

describe('K4 S4 — 에이전트 대화 닫기', () => {
  it('조용한 대화·진행 중 대화 — 그 탭(pane 전부)을 닫는다', async () => {
    const { hub, fake } = makeHub()
    expect(await ask({ hub, message: { type: 'agentchat.close', id: 'req-00051', channel: 'ag-i' } })).toEqual(ok('req-00051', 'ag-i'))
    expect(await ask({ hub, message: { type: 'agentchat.close', id: 'req-00052', channel: 'ag-t' } })).toEqual(ok('req-00052', 'ag-t'))
    expect(fake.calls).toEqual(['closeTab ws-default-t1 [ag-i]', 'closeTab ws-tidy-t0 [ag-t]'])
  })

  it('확인을 마친 닫기 — 실행 중·핀 탭도 데스크톱 게이트(`closeTabsGated`, confirmed)로 닫힌다', async () => {
    const closed: string[] = []
    const gated = (input: { alwaysConfirm: boolean; running: boolean }): OpenActions['closeTab'] => ({ tabId, paneIds }) =>
      closeTabsGated({
        tabIds: [tabId],
        confirmed: true,
        alwaysConfirm: input.alwaysConfirm,
        confirmRunning: true,
        confirmedPaneIds: paneIds,
        quietPaneIds: [],
        panesOf: () => paneIds,
        probe: async (panes) => (input.running ? panes.map((entry) => ({ ...entry, foreground: ['claude'] })) : []),
        close: async (id) => {
          closed.push(id)
          return { outcome: 'closed' }
        },
      })
    for (const scene of [{ alwaysConfirm: false, running: true }, { alwaysConfirm: true, running: false }]) {
      const { hub } = makeHub({ fake: fakeActions({ closeTab: gated(scene) }) })
      expect(await ask({ hub, message: { type: 'agentchat.close', id: 'req-00053', channel: 'ag-t' } })).toEqual(ok('req-00053', 'ag-t'))
    }
    expect(closed).toEqual(['ws-tidy-t0', 'ws-tidy-t0'])
  })

  it('레포 채널·셸 pane·끝난 대화(보존 행)·감지 전 pane 은 거절 — 효과 0', async () => {
    const { hub, fake } = makeHub()
    for (const channel of ['o1-c', 'o3-t', 'ag-ss', 'retained:ag-gone', 'ag-gone', 'ag-n']) {
      expect(await ask({ hub, message: { type: 'agentchat.close', id: 'req-00054', channel } })).toEqual(no('req-00054', 'not_listed'))
    }
    expect(fake.calls).toEqual([])
  })

  it('게이트가 닫지 못하면(새 실행 중 pane 등) failed', async () => {
    const { hub } = makeHub({ fake: fakeActions({ closeTab: async () => ({ outcome: 'needs-confirm', closed: [], running: [] }) }) })
    expect(await ask({ hub, message: { type: 'agentchat.close', id: 'req-00055', channel: 'ag-i' } })).toEqual(no('req-00055', 'failed'))
  })
})

describe('K6 S5 — 있는 워크트리에 새 세션', () => {
  it('세션 있는 워크트리·세션 없고 workspace 있음 → createRow 만', async () => {
    const { hub, fake } = makeHub()
    expect(await ask({ hub, message: { type: 'session.new', id: 'req-00061', worktree: wt('r1'), tool: 'grok' } })).toEqual(ok('req-00061', 'p-row'))
    expect(await ask({ hub, message: { type: 'session.new', id: 'req-00062', worktree: wt('r1/.wt/feat'), tool: 'claude' } })).toEqual(ok('req-00062', 'p-row'))
    expect(fake.calls).toEqual(['createRow ws-main grok', 'createRow ws-feat claude'])
  })

  it('workspace 없음 — 주 체크아웃·linked 모두 데스크톱 열기(`openWorktreeRow`) 뒤 그 workspace 에 createRow. 새 git worktree 를 만드는 호출 없음', async () => {
    const { hub, fake } = makeHub()
    expect(await ask({ hub, message: { type: 'session.new', id: 'req-00063', worktree: wt('r2'), tool: 'codex' } })).toEqual(ok('req-00063', 'p-row'))
    expect(await ask({ hub, message: { type: 'session.new', id: 'req-00064', worktree: wt('r2/.wt/side'), tool: 'claude' } })).toEqual(ok('req-00064', 'p-row'))
    expect(await ask({ hub, message: { type: 'session.new', id: 'req-00065', worktree: wt('r3/.wt/trust-sub'), tool: 'grok' } })).toEqual(ok('req-00065', 'p-row'))
    expect(fake.calls).toEqual([
      `openWorktree ${openRoot('r2')} linked=false`,
      'createRow ws-opened codex',
      `openWorktree ${openRoot('r2/.wt/side')} linked=true`,
      'createRow ws-opened claude',
      `openWorktree ${openRoot('r3/.wt/trust-sub')} linked=true`,
      'createRow ws-opened grok',
    ])
    expect(fake.calls.some((call) => /worktree\.create|worktree add|createWorktree|startWork/.test(call))).toBe(false)
  })

  it('열기·행 만들기 실패 → failed (열기 실패면 createRow 를 부르지 않는다)', async () => {
    const opened = makeHub({ fake: fakeActions({ openWorktree: async () => ({ ok: false, workspaceId: null, rejection: null, error: 'x' }) }) })
    expect(await ask({ hub: opened.hub, message: { type: 'session.new', id: 'req-00066', worktree: wt('r2'), tool: 'claude' } })).toEqual(no('req-00066', 'failed'))
    expect(opened.fake.calls).toEqual([])
    const deduped = makeHub({ fake: fakeActions({ openWorktree: async () => ({ ok: false, workspaceId: null, rejection: null, error: null, deduped: true }) }) })
    expect(await ask({ hub: deduped.hub, message: { type: 'session.new', id: 'req-00067', worktree: wt('r2'), tool: 'claude' } })).toEqual(no('req-00067', 'failed'))
    const row = makeHub({ fake: fakeActions({ createRow: async () => ({ ok: false, paneId: null, tabId: null, retries: 0, error: 'x' }) }) })
    expect(await ask({ hub: row.hub, message: { type: 'session.new', id: 'req-00068', worktree: wt('r1'), tool: 'claude' } })).toEqual(no('req-00068', 'failed'))
  })
})

describe('K7 S7 — 신뢰 수락 대상', () => {
  it('에이전트 대화 — 데스크톱 판독·키 함수로(결과 그대로)', async () => {
    const { hub, fake } = makeHub()
    expect(await ask({ hub, message: { type: 'trust.accept', id: 'req-00071', channel: 'ag-i' } })).toEqual(ok('req-00071', 'ag-i'))
    expect(fake.calls).toEqual(['trust ag-i'])
  })

  it('H5 레포 Claude 채널 — 대상이다(폰에서 연 레포 세션 포함)', async () => {
    const { hub, fake } = makeHub()
    expect(await ask({ hub, message: { type: 'trust.accept', id: 'req-00072', channel: 'o3-t' } })).toEqual(ok('req-00072', 'o3-t'))
    expect(fake.calls).toEqual(['trust o3-t'])
  })

  it('H5 레포 — 폰이 claude 로 연 레포 pane 은 감지 전(agent null)이어도 대상, codex 로 연 pane 은 아니다', async () => {
    let state = openState()
    const { hub, fake } = makeHub({ list: () => openInput({ prefs: null, state }) })
    expect(await ask({ hub, message: { type: 'session.new', id: 'req-00073', worktree: wt('r1/.wt/feat'), tool: 'claude' } })).toEqual(ok('req-00073', 'p-row'))
    state = withPane({ state, worktree: openRoot('r1/.wt/feat'), pane: fixturePane('p-row', null, { agentStatus: 'unknown' }) })
    expect(await ask({ hub, message: { type: 'trust.accept', id: 'req-00074', channel: 'p-row' } })).toEqual(ok('req-00074', 'p-row'))
    expect(fake.calls).toEqual(['createRow ws-feat claude', 'trust p-row'])
  })

  it('폰이 연 에이전트 대화 — 감지 전(목록에 없음)이어도 대상, 열지 않은 감지 전 pane 은 아니다', async () => {
    const { hub, fake } = makeHub({ fake: fakeActions({ openAgentChat: async ({ agentId }) => ({ kind: 'opened', agentId, workspaceId: 'ws-default', tabId: 'ws-default-t3', paneId: 'ag-n', createdWorkspace: false }) }) })
    expect(await ask({ hub, message: { type: 'trust.accept', id: 'req-00075', channel: 'ag-n' } })).toEqual(no('req-00075', 'not_listed'))
    expect(await ask({ hub, message: { type: 'agentchat.new', id: 'req-00076', agent: AGENT } })).toEqual(ok('req-00076', 'ag-n'))
    expect(await ask({ hub, message: { type: 'trust.accept', id: 'req-00077', channel: 'ag-n' } })).toEqual(ok('req-00077', 'ag-n'))
    expect(fake.calls).toEqual(['trust ag-n'])
  })

  it('폰이 연 pane 기억은 시한이 있다 — 지나면 감지 전 pane 은 대상이 아니다', async () => {
    let clock = 0
    const { hub } = makeHub({ now: () => clock, fake: fakeActions({ openAgentChat: async ({ agentId }) => ({ kind: 'opened', agentId, workspaceId: 'ws-default', tabId: 'ws-default-t3', paneId: 'ag-n', createdWorkspace: false }) }) })
    await ask({ hub, message: { type: 'agentchat.new', id: 'req-00078', agent: AGENT } })
    clock = 11 * 60_000
    expect(await ask({ hub, message: { type: 'trust.accept', id: 'req-00079', channel: 'ag-n' } })).toEqual(no('req-00079', 'not_listed'))
  })

  it('codex·grok pane·셸·보존 행은 거절 — 키 0', async () => {
    const { hub, fake } = makeHub()
    for (const channel of ['o3-x', 'ag-ss', 'o1-s', 'retained:ag-gone']) expect(await ask({ hub, message: { type: 'trust.accept', id: 'req-00080', channel } })).toEqual(no('req-00080', 'not_listed'))
    expect(fake.calls).toEqual([])
  })

  it('판독·키 결과 → 정한 코드(not_trust · not_selected · not_ready · refused → failed)', async () => {
    const reasons = [
      ['not_trust', 'not_trust'],
      ['not_selected', 'not_selected'],
      ['not_ready', 'not_ready'],
      ['refused', 'failed'],
    ] as const
    for (const [reason, code] of reasons) {
      const { hub } = makeHub({ fake: fakeActions({ trust: async () => ({ ok: false, reason }) }) })
      expect(await ask({ hub, message: { type: 'trust.accept', id: 'req-00081', channel: 'ag-i' } })).toEqual(no('req-00081', code))
    }
  })
})

/** 그 워크트리 workspace 의 첫 탭에 pane 하나를 더한 상태(폰이 연 뒤 store 가 받은 모양). */
function withPane(input: { state: ReturnType<typeof openState>; worktree: string; pane: PaneRow }): ReturnType<typeof openState> {
  return {
    ...input.state,
    repos: input.state.repos.map((repo) => ({
      ...repo,
      worktrees: repo.worktrees.map((row) =>
        row.path !== input.worktree || row.workspace === null
          ? row
          : { ...row, workspace: { ...row.workspace, tabs: row.workspace.tabs.map((tab, index) => (index === 0 ? { ...tab, panes: [...tab.panes, { ...input.pane, tabId: tab.tabId, workspaceId: tab.workspaceId }] } : tab)) } },
      ),
    })),
  }
}

describe('H4 — 신뢰 대기 칸(맥 판독)', () => {
  it('대상 채널 중 막힘·질문 없음인 pane 만 화면을 읽고, 판독이 trust 면 칸에 싣는다', async () => {
    const changes: string[] = []
    const fake = fakeActions({ screen: async ({ paneId }) => (paneId === 'o3-t' ? { kind: 'trust', selected: 'exit' } : { kind: 'none' }) })
    const reads: string[] = []
    const wrapped: Fake = { calls: fake.calls, actions: { ...fake.actions, screen: (input) => (reads.push(input.paneId), fake.actions.screen(input)) } }
    const list = openInput({ prefs: null })
    const { hub } = makeHub({ list: () => list, fake: wrapped, onChange: () => changes.push('changed') })
    expect(hub.trustWaiting(list)).toEqual([])
    hub.changed()
    await new Promise((resolve) => setTimeout(resolve, 0))
    // 질문 대기(ag-q)·작업 중·한가·codex 는 읽지 않는다. 막힘·질문 없음인 Claude 채널은 o3-t 하나.
    expect(reads).toEqual(['o3-t'])
    expect(changes).toEqual(['changed'])
    expect(hub.trustWaiting(list)).toEqual(['o3-t'])
    // 같은 막힘이면 다시 읽지 않는다.
    hub.changed()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(reads).toEqual(['o3-t'])
  })

  it('막힘이 풀리면(다른 발행) 칸에서 빠지고 알린다', async () => {
    const changes: string[] = []
    let state = openState()
    const fake = fakeActions({ screen: async () => ({ kind: 'trust', selected: null }) })
    const { hub } = makeHub({ list: () => openInput({ prefs: null, state }), fake, onChange: () => changes.push('changed') })
    hub.changed()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(hub.trustWaiting(openInput({ prefs: null, state }))).toEqual(['o3-t'])
    state = { ...state, repos: openState().repos.map((repo) => ({ ...repo, worktrees: repo.worktrees.map((row) => ({ ...row, workspace: row.workspace === null ? null : { ...row.workspace, tabs: row.workspace.tabs.map((tab) => ({ ...tab, panes: tab.panes.map((pane) => (pane.paneId === 'o3-t' ? { ...pane, agentStatus: 'idle' as const } : pane)) })) } })) })) }
    hub.changed()
    expect(hub.trustWaiting(openInput({ prefs: null, state }))).toEqual([])
    expect(changes).toEqual(['changed', 'changed'])
  })

  it('판독이 늦게 trust 가 되면(창이 막힘 뒤에 그려짐) 정한 횟수 안에서 다시 읽는다', async () => {
    const screens = ['none', 'trust']
    const reads: string[] = []
    const fake = fakeActions({ screen: async ({ paneId }) => (reads.push(paneId), screens.shift() === 'trust' ? { kind: 'trust', selected: 'exit' } : { kind: 'none' }) })
    const list = openInput({ prefs: null })
    const { hub } = makeHub({ list: () => list, fake })
    hub.changed()
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0))
    expect(reads).toEqual(['o3-t', 'o3-t'])
    expect(hub.trustWaiting(list)).toEqual(['o3-t'])
  })

  it('목록 구독자가 없으면 읽지 않는다', async () => {
    const reads: string[] = []
    const fake = fakeActions({ screen: async ({ paneId }) => (reads.push(paneId), { kind: 'trust', selected: null }) })
    const hub = new OpenHub({ read: () => openInput({ prefs: null }), actions: () => fake.actions, log: () => {}, onChange: () => {}, active: () => false, sleep: async () => {} })
    hub.changed()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(reads).toEqual([])
  })
})
