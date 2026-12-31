// CORR-74 폰에서 열기 허브 — 받은 id 를 지금 목록에서 다시 찾기(K2·S3) · 새 대화(K3·S2·S8) · 닫기(K4·S4) · 새 세션(K6·S5) · 신뢰(K7·S7) · 기기당 1건(H8) · 신뢰 대기 칸(H4).
// 동작은 가짜(호출 기록)로 센다 — 「효과 0」 = 동작 호출 0. 새 대화의 직렬 줄은 실제 데스크톱 opener(`createAgentChatOpener`)에 가짜 herdr 를 꽂아 본다.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { emptyAgentState } from '../../shared/agent-state.js'
import { EMPTY_SESSION_DIGEST, type PaneRow, type WorkspaceRow } from '../../shared/types.js'
import type { TrustScreen } from '../../shared/agent-talk.js'
import { createAgentChatOpener } from '../agent-chat.js'
import { AGENT_ID, archiveAgentHome, createAgentHome, listAgents, prepareAgentHome } from '../agent-home.js'
import { closeTabsGated } from '../close-tabs.js'
import { agentIdOf, buildMobileAgents } from './agents.js'
import { FIXTURE_NOW, fixturePane } from './list-fixture.js'
import { buildMobileList, opaqueId, type ListInput } from './list.js'
import { OpenHub, TRUST_SLOW_GAP_MS, type OpenActions } from './open.js'
import { phoneOpenActions } from './open-actions.js'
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

/** 신뢰 판독 간격 시계 — 판독이 후보인 동안 이어지므로(R1-08) 시험이 간격을 손으로 넘긴다. 넘기지 않으면 다음 판독은 오지 않는다. */
class Ticker {
  private waiting: { ms: number; resolve: () => void }[] = []
  /** 가짜 시계(ms) — 간격을 넘길 때 그 간격만큼 간다(R2-02 — 30초 뒤 느린 간격). */
  time = 0
  now = (): number => this.time
  sleep = (ms: number): Promise<void> => new Promise((resolve) => this.waiting.push({ ms, resolve }))
  /** 기다리는 간격 중 가장 짧은 것만큼 시계를 넘기고, 그때 끝나는 것만 깨운 뒤 일을 흘린다. 기다리는 것이 없으면 시계만 1초. */
  async tick(): Promise<void> {
    const step = this.waiting.length === 0 ? 1000 : Math.min(...this.waiting.map((wait) => wait.ms))
    this.time += step
    const due = this.waiting.filter((wait) => wait.ms <= step)
    this.waiting = this.waiting.filter((wait) => wait.ms > step).map((wait) => ({ ...wait, ms: wait.ms - step }))
    for (const wait of due) wait.resolve()
    await flush()
  }
  /** 다음에 깨어날 때까지 남은 간격(없으면 null). */
  next(): number | null {
    return this.waiting.length === 0 ? null : Math.min(...this.waiting.map((wait) => wait.ms))
  }
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0))
}

function makeHub(
  input: { list?: () => ListInput | null; fake?: Fake; onChange?: () => void; now?: () => number; ticker?: Ticker; active?: () => boolean; actions?: () => OpenActions | null } = {},
): { hub: OpenHub; fake: Fake } {
  const fake = input.fake ?? fakeActions()
  const list = input.list ?? (() => openInput({ prefs: null }))
  const ticker = input.ticker ?? new Ticker()
  const hub = new OpenHub({ read: list, actions: input.actions ?? (() => fake.actions), log: () => {}, onChange: input.onChange ?? (() => {}), active: input.active ?? (() => true), now: input.now ?? ticker.now, sleep: ticker.sleep })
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
  it('조용한 대화·진행 중 대화 — 그 탭을 닫는다(확인한 pane = 요청한 대화 pane 하나)', async () => {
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

  it('R3-01 쪼갠 탭 — 대화 + 실행 중 셸: 폰은 대화만 확인했으므로 게이트가 셸을 묻고 멈춘다(failed·닫힘 0) / 대화 + 조용한 셸: 닫힌다', async () => {
    // 실제 경로 — `OpenHub` → `phoneOpenActions`(index.ts 배선) → 데스크톱 게이트 `closeTabsGated`. 셸 pane 을 대화 탭에 쪼개 넣은 상태.
    const shell = fixturePane('ag-split-shell', null, { agentStatus: 'unknown' })
    const split = openState()
    const state = { ...split, agentHomes: (split.agentHomes ?? []).map((home) => (home.workspace === null ? home : { ...home, workspace: { ...home.workspace, tabs: home.workspace.tabs.map((tab) => (tab.panes.some((pane) => pane.paneId === 'ag-i') ? { ...tab, panes: [...tab.panes, { ...shell, tabId: tab.tabId, workspaceId: tab.workspaceId }] } : tab)) } })) }
    for (const scene of [{ running: true, result: no('req-00057', 'failed'), closed: [] }, { running: false, result: ok('req-00057', 'ag-i'), closed: ['ws-default-t1'] }]) {
      const closed: string[] = []
      const confirmed: string[][] = []
      const actions = phoneOpenActions({
        agentChat: { open: async () => ({ kind: 'rejected', reason: 'not_ready', message: '' }) },
        closeTabsByIds: (input) => {
          confirmed.push([...input.confirmedPaneIds])
          return closeTabsGated({
            ...input,
            confirmRunning: true,
            panesOf: () => ['ag-i', 'ag-split-shell'],
            probe: async (panes) => (scene.running ? panes.filter((entry) => entry.paneId === 'ag-split-shell').map((entry) => ({ ...entry, foreground: ['npm run dev'] })) : []),
            close: async (id) => {
              closed.push(id)
              return { outcome: 'closed' }
            },
          })
        },
        openWorktreeRow: async () => ({ ok: false, workspaceId: null, rejection: null, error: 'x' }),
        createRowInWorkspace: async () => ({ ok: false, paneId: null, tabId: null, retries: 0, error: 'x' }),
        talk: { trustFromPhone: async () => ({ ok: false, reason: 'refused' }), trustScreenOf: async () => ({ kind: 'none' }) },
      })
      const hub = new OpenHub({ read: () => openInput({ prefs: null, state }), actions: () => actions, log: () => {}, onChange: () => {}, active: () => true })
      expect(await ask({ hub, message: { type: 'agentchat.close', id: 'req-00057', channel: 'ag-i' } })).toEqual(scene.result)
      expect(confirmed).toEqual([['ag-i']])
      expect(closed).toEqual(scene.closed)
    }
  })

  it('레포 채널·셸 pane·끝난 대화(보존 행)·감지 전 pane 은 거절 — 효과 0', async () => {
    const { hub, fake } = makeHub()
    for (const channel of ['o1-c', 'o3-t', 'ag-ss', 'retained:ag-gone', 'ag-gone', 'ag-n']) {
      expect(await ask({ hub, message: { type: 'agentchat.close', id: 'req-00054', channel } })).toEqual(no('req-00054', 'not_listed'))
    }
    expect(fake.calls).toEqual([])
  })

  it('R2-06 — 게이트가 그 탭을 닫지 않고 `closed` 를 돌려주면(`closed:[]` — 건너뜀) failed', async () => {
    const { hub } = makeHub({ fake: fakeActions({ closeTab: async () => ({ outcome: 'closed', closed: [] }) }) })
    expect(await ask({ hub, message: { type: 'agentchat.close', id: 'req-00056', channel: 'ag-i' } })).toEqual(no('req-00056', 'failed'))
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
    // R1-06 — codex 로 연 pane 은 기억하지 않는다: 감지 전(agent null)이어도 대상이 아니다.
    const codex = fakeActions({ createRow: async ({ workspaceId, kind }) => (codex.calls.push(`createRow ${workspaceId} ${kind}`), { ok: true, paneId: 'p-codex', tabId: 't-row', retries: 0, error: null }) })
    const other = makeHub({ list: () => openInput({ prefs: null, state }), fake: codex })
    expect(await ask({ hub: other.hub, message: { type: 'session.new', id: 'req-00082', worktree: wt('r1/.wt/feat'), tool: 'codex' } })).toEqual(ok('req-00082', 'p-codex'))
    state = withPane({ state, worktree: openRoot('r1/.wt/feat'), pane: fixturePane('p-codex', null, { agentStatus: 'unknown' }) })
    expect(await ask({ hub: other.hub, message: { type: 'trust.accept', id: 'req-00083', channel: 'p-codex' } })).toEqual(no('req-00083', 'not_listed'))
    expect(codex.calls).toEqual(['createRow ws-feat codex'])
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

  it('R2-07 — 폰이 연 pane 이 상태에 보인 뒤 사라지면 기억을 지운다(같은 id 가 다시 와도 감지 전 pane 은 대상 아님)', async () => {
    let state = openState()
    const { hub } = makeHub({ list: () => openInput({ prefs: null, state }), fake: fakeActions({ openAgentChat: async ({ agentId }) => ({ kind: 'opened', agentId, workspaceId: 'ws-default', tabId: 'ws-default-t3', paneId: 'ag-n', createdWorkspace: false }) }) })
    await ask({ hub, message: { type: 'agentchat.new', id: 'req-00084', agent: AGENT } })
    // 상태에 보임(ag-n — 감지 전) → 대상.
    hub.trustWaiting({ list: openInput({ prefs: null, state }) })
    expect(await ask({ hub, message: { type: 'trust.accept', id: 'req-00085', channel: 'ag-n' } })).toEqual(ok('req-00085', 'ag-n'))
    // 사라짐 → 기억 삭제. 같은 id 가 다시 와도(감지 전) 대상 아님.
    const gone = { ...state, agentHomes: (state.agentHomes ?? []).map((home) => (home.workspace === null ? home : { ...home, workspace: { ...home.workspace, tabs: home.workspace.tabs.map((tab) => ({ ...tab, panes: tab.panes.filter((pane) => pane.paneId !== 'ag-n') })) } })) }
    const back = state
    state = gone
    hub.trustWaiting({ list: openInput({ prefs: null, state }) })
    state = back
    expect(await ask({ hub, message: { type: 'trust.accept', id: 'req-00086', channel: 'ag-n' } })).toEqual(no('req-00086', 'not_listed'))
  })

  it('R3-03 — 폰이 연 pane 이 아직 상태에 없을 때의 피드 빌드는 기억을 지우지 않는다(보인 적이 없다) → 감지 전으로 나타난 뒤 수락을 받는다', async () => {
    let state = openState()
    const withoutNew = { ...state, agentHomes: (state.agentHomes ?? []).map((home) => (home.workspace === null ? home : { ...home, workspace: { ...home.workspace, tabs: home.workspace.tabs.map((tab) => ({ ...tab, panes: tab.panes.filter((pane) => pane.paneId !== 'ag-n') })) } })) }
    const appeared = state
    state = withoutNew
    const { hub } = makeHub({ list: () => openInput({ prefs: null, state }), fake: fakeActions({ openAgentChat: async ({ agentId }) => ({ kind: 'opened', agentId, workspaceId: 'ws-default', tabId: 'ws-default-t3', paneId: 'ag-n', createdWorkspace: false }) }) })
    await ask({ hub, message: { type: 'agentchat.new', id: 'req-00087', agent: AGENT } })
    hub.trustWaiting({ list: openInput({ prefs: null, state }) })
    hub.trustWaiting({ list: openInput({ prefs: null, state }) })
    state = appeared
    expect(await ask({ hub, message: { type: 'trust.accept', id: 'req-00088', channel: 'ag-n' } })).toEqual(ok('req-00088', 'ag-n'))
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

/** 그 pane 을 고친 상태 — 에이전트 집·레포 어디든. */
function mapPane(input: { state: ReturnType<typeof openState>; paneId: string; change: (pane: PaneRow) => PaneRow }): ReturnType<typeof openState> {
  const workspace = <T extends WorkspaceRow | null>(row: T): T => (row === null ? row : { ...row, tabs: row.tabs.map((tab) => ({ ...tab, panes: tab.panes.map((pane) => (pane.paneId === input.paneId ? input.change(pane) : pane)) })) })
  return {
    ...input.state,
    agentHomes: (input.state.agentHomes ?? []).map((home) => ({ ...home, workspace: workspace(home.workspace) })),
    repos: input.state.repos.map((repo) => ({ ...repo, worktrees: repo.worktrees.map((row) => ({ ...row, workspace: workspace(row.workspace) })) })),
  }
}
const blockAt = (observedAt: number) => (pane: PaneRow): PaneRow => ({ ...pane, agentStatus: 'blocked', agentState: { ...pane.agentState, observedAt } })
const idle = (pane: PaneRow): PaneRow => ({ ...pane, agentStatus: 'idle' })
/** 에이전트 칸 대화 ag-i 만 신뢰 대기 후보인 상태 — 레포 채널 o3-t 는 한가(R3-02). */
const agentWait = (): ReturnType<typeof openState> => mapPane({ state: mapPane({ state: openState(), paneId: 'ag-i', change: blockAt(FIXTURE_NOW - 3000) }), paneId: 'o3-t', change: idle })

/** 판독 기록과 화면 차례 — 차례가 끝나면 늘 none. */
function screens(input: { seq?: Record<string, string[]> } = {}): { reads: string[]; fake: Fake } {
  const reads: string[] = []
  const seq = input.seq ?? {}
  const fake = fakeActions({
    screen: async ({ paneId }) => {
      reads.push(paneId)
      return seq[paneId]?.shift() === 'trust' ? { kind: 'trust', selected: 'exit' } : { kind: 'none' }
    },
  })
  return { reads, fake }
}

describe('H4 — 신뢰 대기 칸(맥 판독)', () => {
  // 판독 장치(간격·창·재확인·정리·구독자·동작 묶음·후보 이탈) 시험은 에이전트 칸 대화(ag-i)를 대상으로 한다 — 레포 채널(o3-t)은 한가로 둔다.
  // 레포 채널은 「H5 레포」 이름의 시험만 본다 — H5 한 줄을 떼면 그 시험만 실패한다(R3-02).
  it('대상 채널 중 막힘·질문 없음인 pane 만 화면을 읽고, 판독이 trust 면 칸에 싣는다 · 같은 막힘은 다시 읽지 않는다', async () => {
    const changes: string[] = []
    const { reads, fake } = screens({ seq: { 'ag-i': ['trust'] } })
    const list = openInput({ prefs: null, state: agentWait() })
    const { hub } = makeHub({ list: () => list, fake, onChange: () => changes.push('changed') })
    expect(hub.trustWaiting({ list })).toEqual([])
    await flush()
    // 질문 대기(ag-q)·작업 중·한가·codex 는 읽지 않는다. 막힘·질문 없음인 Claude 채널은 ag-i 하나.
    expect(reads).toEqual(['ag-i'])
    expect(changes).toEqual(['changed'])
    expect(hub.trustWaiting({ list })).toEqual(['ag-i'])
    await flush()
    expect(reads).toEqual(['ag-i'])
  })

  it('H5 레포 — 레포 Claude 채널(o3-t)도 신뢰 대기 후보다', async () => {
    const { reads, fake } = screens({ seq: { 'o3-t': ['trust'] } })
    const list = openInput({ prefs: null })
    const { hub } = makeHub({ list: () => list, fake })
    hub.trustWaiting({ list })
    await flush()
    expect(reads).toEqual(['o3-t'])
    expect(hub.trustWaiting({ list })).toEqual(['o3-t'])
  })

  it('R1-01 — 에이전트 칸 대화(데스크톱이 연 대화 — 폰이 연 기억 없음)도 신뢰 대기 후보다', async () => {
    const list = openInput({ prefs: null, state: agentWait() })
    const { reads, fake } = screens({ seq: { 'ag-i': ['trust'] } })
    const { hub } = makeHub({ list: () => list, fake })
    hub.trustWaiting({ list })
    await flush()
    expect(reads).toEqual(['ag-i'])
    expect(hub.trustWaiting({ list })).toEqual(['ag-i'])
  })

  it('막힘이 풀리면(다른 발행) 칸에서 빠지고 판독을 멈춘다', async () => {
    let state = agentWait()
    const { reads, fake } = screens({ seq: { 'ag-i': ['trust'] } })
    const { hub } = makeHub({ list: () => openInput({ prefs: null, state }), fake })
    hub.trustWaiting({ list: openInput({ prefs: null, state }) })
    await flush()
    expect(hub.trustWaiting({ list: openInput({ prefs: null, state }) })).toEqual(['ag-i'])
    state = mapPane({ state, paneId: 'ag-i', change: idle })
    expect(hub.trustWaiting({ list: openInput({ prefs: null, state }) })).toEqual([])
    expect(reads).toEqual(['ag-i'])
  })

  it('R1-08 — 늦게 그려지는 창: 후보인 동안 1초 간격으로 이어 읽는다(3번에 멈추지 않는다)', async () => {
    const ticker = new Ticker()
    const changes: string[] = []
    const { reads, fake } = screens({ seq: { 'ag-i': ['none', 'none', 'none', 'none', 'trust'] } })
    const list = openInput({ prefs: null, state: agentWait() })
    const { hub } = makeHub({ list: () => list, fake, ticker, onChange: () => changes.push('changed') })
    hub.trustWaiting({ list })
    await flush()
    for (let i = 0; i < 4; i += 1) await ticker.tick()
    expect(reads).toHaveLength(5)
    expect(changes).toEqual(['changed'])
    expect(hub.trustWaiting({ list })).toEqual(['ag-i'])
    // trust 로 판정한 뒤에는 느린 간격(10초)으로만 다시 확인한다(R2-03).
    expect(ticker.next()).toBe(TRUST_SLOW_GAP_MS)
  })

  it('R2-02 — 신뢰 창이 아닌 막힘: 처음 30초는 1초, 그 뒤 10초 간격 — 60초 동안 판독 34번(0~30초 31번 + 40·50·60초), 판독 시각 열 그대로', async () => {
    const ticker = new Ticker()
    const { reads, fake } = screens()
    // 판독마다 가짜 시계 시각 — 횟수만 세면 간격을 뒤집어도(처음 10초·뒤 1초) 4 + 30 = 34 로 같다(K15-21c).
    const at: number[] = []
    const timed: Fake = { calls: fake.calls, actions: { ...fake.actions, screen: async (input) => (at.push(ticker.time), fake.actions.screen(input)) } }
    const list = openInput({ prefs: null, state: agentWait() })
    const { hub } = makeHub({ list: () => list, fake: timed, ticker })
    hub.trustWaiting({ list })
    await flush()
    while (ticker.time < 60_000) await ticker.tick()
    expect(ticker.time).toBe(60_000)
    expect(reads).toHaveLength(31 + 3)
    expect(at).toEqual([...Array.from({ length: 31 }, (_, i) => i * 1000), 40_000, 50_000, 60_000])
    expect(hub.trustWaiting({ list })).toEqual([])
  })

  it('R2-03 — 신뢰 창으로 판정한 뒤 다시 확인해 신뢰 창이 아니면 칸에서 뺀다 · 수락이 not_trust 면 항목을 지워 다음 피드가 새로 읽는다', async () => {
    const ticker = new Ticker()
    const changes: string[] = []
    const { reads, fake } = screens({ seq: { 'ag-i': ['trust'] } })
    const list = openInput({ prefs: null, state: agentWait() })
    const { hub } = makeHub({ list: () => list, fake, ticker, onChange: () => changes.push('changed') })
    hub.trustWaiting({ list })
    await flush()
    expect(hub.trustWaiting({ list })).toEqual(['ag-i'])
    await ticker.tick()
    expect(ticker.time).toBe(TRUST_SLOW_GAP_MS)
    expect(reads).toEqual(['ag-i', 'ag-i'])
    expect(changes).toEqual(['changed', 'changed'])
    expect(hub.trustWaiting({ list })).toEqual([])
    // 수락 쪽 — 판독 항목이 trust 인데 맥 판독이 not_trust 로 거절하면 항목을 지운다.
    const accept = screens({ seq: { 'ag-i': ['trust', 'trust'] } })
    const refused: Fake = { calls: accept.fake.calls, actions: { ...accept.fake.actions, trust: async () => ({ ok: false, reason: 'not_trust' }) } }
    const second = makeHub({ list: () => list, fake: refused, onChange: () => changes.push('second') })
    second.hub.trustWaiting({ list })
    await flush()
    expect(second.hub.trustWaiting({ list })).toEqual(['ag-i'])
    expect(await ask({ hub: second.hub, message: { type: 'trust.accept', id: 'req-00090', channel: 'ag-i' } })).toEqual(no('req-00090', 'not_trust'))
    expect(changes.filter((change) => change === 'second')).toHaveLength(2)
    // 다음 피드 빌드가 새 판독을 연다(같은 막힘이어도).
    expect(second.hub.trustWaiting({ list })).toEqual([])
    await flush()
    expect(accept.reads).toEqual(['ag-i', 'ag-i'])
    expect(second.hub.trustWaiting({ list })).toEqual(['ag-i'])
  })

  it('R2-06 — 후보에서 빠진 판독 항목은 지운다: 같은 막힘으로 다시 후보가 되면 옛 양성을 싣지 않고 새로 읽는다', async () => {
    let state = agentWait()
    const { reads, fake } = screens({ seq: { 'ag-i': ['trust', 'none'] } })
    const { hub } = makeHub({ list: () => openInput({ prefs: null, state }), fake })
    const build = () => hub.trustWaiting({ list: openInput({ prefs: null, state }) })
    build()
    await flush()
    expect(build()).toEqual(['ag-i'])
    const blocked = state
    state = mapPane({ state, paneId: 'ag-i', change: idle })
    expect(build()).toEqual([])
    state = blocked
    expect(build()).toEqual([])
    await flush()
    expect(reads).toEqual(['ag-i', 'ag-i'])
    expect(build()).toEqual([])
  })

  it('R1-08 — 동작 묶음이 잠시 없으면 그 간격만 건너뛰고 이어 읽는다', async () => {
    const ticker = new Ticker()
    const { reads, fake } = screens({ seq: { 'ag-i': ['trust'] } })
    let ready = false
    const list = openInput({ prefs: null, state: agentWait() })
    const { hub } = makeHub({ list: () => list, fake, ticker, actions: () => (ready ? fake.actions : null) })
    hub.trustWaiting({ list })
    await flush()
    await ticker.tick()
    expect(reads).toEqual([])
    ready = true
    await ticker.tick()
    expect(reads).toEqual(['ag-i'])
    expect(hub.trustWaiting({ list })).toEqual(['ag-i'])
  })

  it('R1-08 — 후보 상태가 바뀌면(다음 발행 전에도) 판독을 멈춘다 · 구독자 0 이면 멈추고 다시 붙은 피드가 처음부터 연다', async () => {
    const ticker = new Ticker()
    let state = agentWait()
    let active = true
    const { reads, fake } = screens()
    const { hub } = makeHub({ list: () => openInput({ prefs: null, state }), fake, ticker, active: () => active })
    hub.trustWaiting({ list: openInput({ prefs: null, state }) })
    await flush()
    await ticker.tick()
    expect(reads).toEqual(['ag-i', 'ag-i'])
    state = mapPane({ state, paneId: 'ag-i', change: idle })
    await ticker.tick()
    await ticker.tick()
    expect(reads).toEqual(['ag-i', 'ag-i'])
    // 다시 막힘(새 발행) — 피드가 새 판독을 연다. 구독자가 빠지면 멈춘다.
    state = mapPane({ state, paneId: 'ag-i', change: blockAt(FIXTURE_NOW) })
    hub.trustWaiting({ list: openInput({ prefs: null, state }) })
    await flush()
    expect(reads).toHaveLength(3)
    active = false
    await ticker.tick()
    await ticker.tick()
    expect(reads).toHaveLength(3)
    active = true
    hub.trustWaiting({ list: openInput({ prefs: null, state }) })
    await flush()
    expect(reads).toHaveLength(4)
  })

  it('피드가 만든 칸(snapshot)을 주면 그 칸으로 대상을 고른다 — 에이전트 칸이 없는 스냅샷이면 에이전트 대화는 후보가 아니다', async () => {
    const list = openInput({ prefs: null, state: agentWait() })
    const { reads, fake } = screens()
    const { hub } = makeHub({ list: () => list, fake })
    hub.trustWaiting({ list, snapshot: { list: buildMobileList(list), agents: null } })
    await flush()
    expect(reads).toEqual([])
    hub.trustWaiting({ list, snapshot: { list: buildMobileList(list), agents: buildMobileAgents(list) } })
    await flush()
    expect(reads).toEqual(['ag-i'])
  })

  it('R3-04 — 판독 오류·pane 못 찾음(모름)은 직전 값을 지킨다: 신뢰 창으로 판정한 것이 그 간격 때문에 칸에서 빠지지 않는다', async () => {
    const ticker = new Ticker()
    const answers: (() => Promise<TrustScreen | null>)[] = [async () => ({ kind: 'trust', selected: 'exit' }), async () => Promise.reject(new Error('herdr')), async () => null, async () => ({ kind: 'none' })]
    const reads: string[] = []
    const fake = fakeActions({ screen: async ({ paneId }) => (reads.push(paneId), (answers.shift() ?? (async () => ({ kind: 'none' })))()) })
    const changes: string[] = []
    const list = openInput({ prefs: null, state: agentWait() })
    const { hub } = makeHub({ list: () => list, fake, ticker, onChange: () => changes.push('changed') })
    hub.trustWaiting({ list })
    await flush()
    expect(hub.trustWaiting({ list })).toEqual(['ag-i'])
    await ticker.tick()
    await ticker.tick()
    expect(reads).toHaveLength(3)
    expect(hub.trustWaiting({ list })).toEqual(['ag-i'])
    expect(changes).toEqual(['changed'])
    // 성공한 판독이 신뢰 창이 아니라고 하면 거둔다.
    await ticker.tick()
    expect(hub.trustWaiting({ list })).toEqual([])
    expect(changes).toEqual(['changed', 'changed'])
  })

  it('R3-05 — 판독이 던지면 그 항목을 지워 다음 피드 빌드가 새로 연다(같은 막힘이어도)', async () => {
    let throwing = true
    const list = openInput({ prefs: null, state: agentWait() })
    const { reads, fake } = screens({ seq: { 'ag-i': ['trust'] } })
    const hub = new OpenHub({
      read: () => {
        if (throwing) throw new Error('read')
        return list
      },
      actions: () => fake.actions,
      log: () => {},
      onChange: () => {},
      active: () => true,
      sleep: new Ticker().sleep,
    })
    hub.trustWaiting({ list })
    await flush()
    expect(reads).toEqual([])
    throwing = false
    hub.trustWaiting({ list })
    await flush()
    expect(reads).toEqual(['ag-i'])
    expect(hub.trustWaiting({ list })).toEqual(['ag-i'])
  })

})
