// CORR-73 맥 → 폰 통합 — app/ 의 목록 공급(`ListFeed` — 실제 `UiPrefsStore` 를 임시 폴더에서 읽는다)이 낸 메시지를 새 폰 코어(파서 → 보기 함수)로 읽는다. 실제 폰이 아니다.
//   C1·C2 프로필마다 폰 에이전트 배치 PA(p) = 데스크톱 배치 DA(p)(01-criteria 「기준 비교의 정의」 — 셸·감지 전 행과 끝난 대화를 뺀 것, 순서까지) · S2~S8
//         DA 는 데스크톱 함수(`isAgentShown`·`composeRepoView`·`placeSidebarAgents`·`chatRows` + `Sidebar.tsx` `listBranch` 분기)를 여기서 부른 결과다.
//   C6②  에이전트가 있어도 `list`(repos·waiting)가 base 맥(5170b9f5·b6f5561c — git 사본) `buildMobileList` 와 같다
//   C7   base 폰 파서 두 판(5170b9f5·b6f5561c 사본)이 새 맥 메시지를 읽는다 — null 아님 · repos·waiting 이 base 맥 출력과 같다 · b6f5561c 파서의 프로필 칸이 CORR-72 맥과 같다(S12)
//   C8   b6f5561c 맥 서버(사본)에 새 폰 — 에이전트 자리 없음 · 보기 = b6f5561c 폰 보기 · 보내는 종류가 b6f5561c 폰과 같고 `unknown_type` 0(S13)
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { agentsPrefs, agentsState } from '../../app/src/main/mobile/agents-fixture'
import { ListFeed } from '../../app/src/main/mobile/feed'
import { FIXTURE_NOW } from '../../app/src/main/mobile/list-fixture'
import { buildMobileList, maskPaths, oneLine, opaqueId, phoneOrder, phoneView, TITLE_MAX, type ListInput, type ListState } from '../../app/src/main/mobile/list'
import { mobileListSource } from '../../app/src/main/mobile/list-source'
import { PairingStore } from '../../app/src/main/mobile/pairing'
import { MobileServer } from '../../app/src/main/mobile/server'
import { UiPrefsStore } from '../../app/src/main/ui-prefs'
import { chatRows } from '../../app/src/shared/agent-chats'
import { agentDisplayName } from '../../app/src/shared/agent-name'
import { composeRepoView, readProfileModel, visibleIn } from '../../app/src/shared/profile-view'
import { placeSidebarAgents, readRepoGroupAgents, reconcileRepoGroupAgents } from '../../app/src/shared/repo-groups'
import type { UiPrefs } from '../../app/src/shared/types'
import { isAgentShown, readUserProfileAgents } from '../../app/src/shared/user-profile-agents'
import { createTimerClock } from '../src/core/clock'
import { ConnectionManager, type ConnState, type SocketLike, type Timing } from '../src/core/connection'
import { parseListMessage, type ListMessage } from '../src/core/list'
import { ListStore, type ListSnapshot } from '../src/core/list-store'
import { agentSection, buildListView, homeEmpty, type AgentView } from '../src/core/list-view'
import { ConnectionLog } from '../src/core/log'
import { pickProfile } from '../src/core/profiles'
import { UnreadLedger, type UnreadData } from '../src/core/unread'
import { baseCopy } from './base-copy'
import { MemoryVault } from './fakes'

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** CORR-72 반영 feature(이 일감의 base) — 에이전트 칸이 없는 맥·폰. 옛 폰·옛 맥(5170b9f5)은 `baseCopy()` 기본값. */
const CORR72 = 'b6f5561c'

/** ui-prefs 는 실제 `UiPrefsStore` 로 디스크에 썼다 다시 읽은 값이다. `null` = 저장 없음(프로필 칸 없음). */
function storedPrefs(patch: Partial<UiPrefs>): UiPrefs {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c73i-'))
  const store = new UiPrefsStore(dir)
  store.load()
  store.update(patch)
  const reread = new UiPrefsStore(dir)
  reread.load()
  const value = reread.get()
  fs.rmSync(dir, { recursive: true, force: true })
  return value
}

const inputOf = (prefs: UiPrefs | null, state: ListState = agentsState()): ListInput => ({ state, prefs, now: FIXTURE_NOW })

/** 그 공급으로 `ListFeed` 가 낸 첫 메시지(JSON 값). `Feed` 를 주면 그 코드(base 사본)로. */
function messageText(input: { read: () => ListInput; Feed?: typeof ListFeed }): Record<string, unknown> {
  const Feed = input.Feed ?? ListFeed
  const got: string[] = []
  const feed = new Feed({ read: input.read, log: () => {} })
  feed.subscribe((text) => got.push(text))()
  feed.stop()
  const [text] = got
  if (text === undefined) throw new Error('no message')
  return JSON.parse(text)
}

type ChatCell = { id: string; title: string; dot: string }
type AgentCell = { name: string; chats: ChatCell[] }
type Placement = { section: AgentCell[]; groups: { id: string; name: string; repos: string[]; agents: AgentCell[] }[] }

/**
 * DA(p) — 데스크톱 사이드바가 프로필 `p` 를 활성으로 놓고 그리는 에이전트 자리(데스크톱 함수 그대로), 그 뒤 「같다」 정의대로 ⓐ 보일 pane 이 claude 가 아닌
 * 대화 행을 빼고 ⓑ 끝난 대화를 뺀다(`chatRows` 는 보존 행을 내지 않는다 — 데스크톱은 `agentRetainedRows` 를 따로 그린다). 그룹은 폰 목록에 없는 레포를 뺀 뒤
 * 레포·에이전트 둘 다 0 인 것만 뺀다(CORR-72 정의). 제목은 폰 칸의 표시 변환(경로 가림·한 줄 — SURFACE 「에이전트 칸」)을 거친 값으로 견준다.
 */
function desktopPlacement(input: { list: ListInput; profileId: string | null }): Placement {
  const { state, prefs } = input.list
  const homes = state.agentHomes ?? []
  const cell = (agentId: string): AgentCell => {
    const agent = homes.find((one) => one.agentId === agentId)
    if (agent === undefined) throw new Error(agentId)
    const panes = new Map((agent.workspace?.tabs ?? []).flatMap((tab) => tab.panes).map((pane) => [pane.paneId, pane]))
    const chats = chatRows(agent.workspace).flatMap((row): ChatCell[] => {
      const pane = row.paneId === null ? undefined : panes.get(row.paneId)
      if (pane === undefined || pane.agent !== 'claude' || row.dot === null) return []
      return [{ id: pane.paneId, title: oneLine(maskPaths({ text: row.title, worktree: agent.home, home: state.home }), TITLE_MAX), dot: row.dot }]
    })
    return { name: agentDisplayName(agent), chats }
  }
  const model = readProfileModel(prefs)
  // 프로필 저장이 없으면 데스크톱은 모든 에이전트를 섹션에(그룹 없음 — `store === null`).
  if (model === null || input.profileId === null) return { section: homes.map((agent) => cell(agent.agentId)), groups: [] }
  const profileId = input.profileId
  const owners = readUserProfileAgents(prefs?.userProfileAgents)
  const members = reconcileRepoGroupAgents({ store: model.groups, agents: { members: readRepoGroupAgents(prefs?.repoGroupAgents), owners } })
  const shown = homes.filter((agent) => isAgentShown({ store: { profiles: model.profiles.profiles, activeId: profileId }, agents: owners, agentId: agent.agentId })).map((agent) => agent.agentId)
  const view = composeRepoView({ repos: state.repos, isVisible: visibleIn({ profiles: model.profiles, profileId }), view: phoneView(prefs), order: phoneOrder(prefs), now: FIXTURE_NOW, grouping: { store: model.groups, profileId, agents: { members, shown } } })
  const rows = view.arrange(view.sections)
  // `Sidebar.tsx` `listBranch` — 데스크톱 레포 필터는 폰처럼 끈다(`empty-filtered` 없음).
  const listBranch = state.repos.length === 0 ? 'none-registered' : view.shownRepos.length === 0 ? 'empty-profile' : 'rows'
  const drawn = listBranch === 'rows' ? rows : []
  const placement = placeSidebarAgents({ shown, drawnRows: drawn })
  const listed = new Set(buildMobileList(input.list).repos.map((repo) => repo.id))
  const groups = drawn.flatMap((row) => {
    if (row.kind !== 'repo-group') return []
    const repos = row.sections.map((section) => opaqueId(section.repo.root)).filter((id) => listed.has(id))
    return repos.length === 0 && row.agents.length === 0 ? [] : [{ id: row.group.id, name: row.group.name, repos, agents: row.agents.map(cell) }]
  })
  return { section: placement.section.map(cell), groups }
}

/** PA(p) — 새 폰 코어: 메시지 파서 → 프로필 고르기 → 보기 함수(홈이 그리는 섹션·그룹 줄). */
function phonePlacement(input: { message: ListMessage; profileId: string | null }): Placement {
  const { message } = input
  if (!message.list.available) throw new Error('list')
  const picked = message.profiles === undefined ? null : pickProfile({ profiles: message.profiles, chosen: input.profileId })
  const view = buildListView({
    list: message.list,
    isUnread: () => false,
    isCollapsed: () => false,
    flashUntil: {},
    now: 0,
    waitingExpanded: true,
    profile: picked === null ? undefined : { rows: picked.rows, isGroupCollapsed: () => false },
    agents: message.agents,
  })
  const cell = (agent: AgentView): AgentCell => ({ name: agent.name, chats: agent.chats.map((row) => ({ id: row.channel.id, title: row.channel.title, dot: row.dot })) })
  const groups = view.layout.flatMap((row) => (row.kind === 'repo-group' ? [{ id: row.id, name: row.name, repos: row.repos.map((repo) => repo.id), agents: row.agents.map(cell) }] : []))
  return { section: agentSection({ agents: message.agents, profile: picked }).map(cell), groups }
}

function parsed(value: Record<string, unknown>): ListMessage {
  const message = parseListMessage(value)
  if (message === null) throw new Error('parse')
  return message
}

describe('C1·C2 PA(p) = DA(p) — 맥 메시지를 새 폰 코어로', () => {
  for (const active of ['home', 'work'] as const) {
    it(`프로필마다(개인·회사·여분) 섹션·그룹 에이전트·대화 행(순서·제목·점·채널 id) — 맥 활성 ${active}`, () => {
      const list = inputOf(storedPrefs(agentsPrefs({ active })))
      const message = parsed(messageText({ read: () => list }))
      expect(message.profiles?.profiles.map((profile) => profile.id)).toEqual(['home', 'work', 'side'])
      for (const profileId of ['home', 'work', 'side']) {
        const phone = phonePlacement({ message, profileId })
        expect(phone).toEqual(desktopPlacement({ list, profileId }))
      }
    })
  }
  it('장면 값 고정 — 회사: 섹션 「비서」, 「묶음 B」(레포+「정리」)·「묶음 C」(멤버가 폰에 없음 → 「메모」 만)·「묶음 D」(「기록」 만) / 여분: 그룹 없이 「비서」·「여분」(S3~S6)', () => {
    const list = inputOf(storedPrefs(agentsPrefs({ active: 'home' })))
    const message = parsed(messageText({ read: () => list }))
    const work = phonePlacement({ message, profileId: 'work' })
    expect(work.section.map((agent) => agent.name)).toEqual(['비서'])
    expect(work.groups.map((group) => [group.name, group.repos.length > 0, group.agents.map((agent) => agent.name)])).toEqual([
      ['묶음 B', true, ['정리']],
      ['묶음 C', false, ['메모']],
      ['묶음 D', false, ['기록']],
    ])
    const side = phonePlacement({ message, profileId: 'side' })
    expect(side).toEqual({ section: [expect.objectContaining({ name: '비서' }), expect.objectContaining({ name: '여분' })], groups: [] })
    // S7·S8 — 「비서」 대화 = 탭 순서 둘(쪼갠 탭·감지 전·끝난 대화 없음), 질문 대기 점.
    expect(work.section[0]?.chats).toEqual([
      { id: 'ag-i', title: 'notes/today.md 와 ~/other/plan.md 정리해 줘', dot: 'idle' },
      { id: 'ag-q', title: '자리 고르기', dot: 'waiting' },
    ])
  })
  it('S2 — ui-prefs 에 프로필 칸이 없으면 프로필 칸 없이 모든 에이전트가 섹션(그룹 없음)', () => {
    const list = inputOf(storedPrefs({}))
    const message = parsed(messageText({ read: () => list }))
    expect(message.profiles).toBeUndefined()
    const phone = phonePlacement({ message, profileId: null })
    expect(phone).toEqual(desktopPlacement({ list, profileId: null }))
    expect(phone.section.map((agent) => agent.name)).toEqual(['비서', '메모', '정리', '기록', '여분'])
  })
  it('S11 — 레포 세션 0 · 에이전트 대화 있음 → 홈은 빈 화면이 아니다 / S1 에이전트 0 → 칸 없음, 빈 화면', () => {
    const noRepos = { ...agentsState(), repos: [] }
    const message = parsed(messageText({ read: () => inputOf(storedPrefs({}), noRepos) }))
    if (!message.list.available) throw new Error('list')
    const view = buildListView({ list: message.list, isUnread: () => false, isCollapsed: () => false, flashUntil: {}, now: 0, waitingExpanded: true, agents: message.agents })
    expect(view.empty).toBe(true)
    expect(homeEmpty({ view, section: agentSection({ agents: message.agents, profile: null }) })).toBe(false)
    const none = parsed(messageText({ read: () => inputOf(storedPrefs({}), { ...noRepos, agentHomes: [] }) }))
    expect(none.agents).toBeUndefined()
    expect(homeEmpty({ view, section: agentSection({ agents: none.agents, profile: null }) })).toBe(true)
  })
})

describe('C6② · C7 base 와의 호환 (git 사본)', () => {
  it('C6② 에이전트가 있어도 `list` = base 맥(5170b9f5·b6f5561c) `buildMobileList` 출력', async () => {
    for (const commit of [undefined, CORR72]) {
      const base = baseCopy(commit)
      const baseList: { buildMobileList: typeof buildMobileList } = await import(`${base}/app/src/main/mobile/list.ts`)
      for (const active of ['home', 'work'] as const) {
        const list = inputOf(storedPrefs(agentsPrefs({ active })))
        expect(buildMobileList(list)).toEqual(baseList.buildMobileList(list))
        expect(messageText({ read: () => list }).list).toEqual(baseList.buildMobileList(list))
      }
    }
  })
  it('C7 옛 폰(5170b9f5)·CORR-72 폰(b6f5561c) 파서가 새 맥 메시지를 읽는다 — null 아님 · repos·waiting 이 base 맥 출력과 같다 · CORR-72 파서의 프로필 칸 = CORR-72 맥', async () => {
    for (const commit of [undefined, CORR72]) {
      const base = baseCopy(commit)
      const baseParser: { parseListMessage: (value: Record<string, unknown>) => { list: unknown; profiles?: unknown } | null } = await import(`${base}/mobile/src/core/list.ts`)
      const baseFeed: { ListFeed: typeof ListFeed } = await import(`${base}/app/src/main/mobile/feed.ts`)
      for (const active of ['home', 'work'] as const) {
        const list = inputOf(storedPrefs(agentsPrefs({ active })))
        const fresh = messageText({ read: () => list })
        const old = messageText({ read: () => list, Feed: baseFeed.ListFeed })
        expect('agents' in fresh).toBe(true)
        expect('agents' in old).toBe(false)
        const fromFresh = baseParser.parseListMessage(fresh)
        expect(fromFresh).not.toBeNull()
        expect(fromFresh?.list).toEqual(baseParser.parseListMessage(old)?.list)
        if (commit === CORR72) {
          // 에이전트만 남은 그룹(새 줄 종류)은 건너뛰고, 레포 그룹 줄의 여분 칸은 무시한다 — 칸은 버려지지 않는다(B7).
          expect(fromFresh?.profiles).not.toBeUndefined()
          expect(fromFresh?.profiles).toEqual(baseParser.parseListMessage(old)?.profiles)
        }
      }
    }
  })
})

// --- C8 — b6f5561c 맥 서버 사본에 새 폰 ---

const realClock = createTimerClock()
const FAST: Partial<Timing> = { pingIntervalMs: 300, pongDeadlineMs: 300, probeDeadlineMs: 300, connectDeadlineMs: 1_000, backoffMs: [100, 200, 400], offlineAfterMs: 2_000 }
type Wire = { sent: string[]; errors: string[] }

function nodeSocket(wire: Wire): (url: string) => SocketLike {
  return (url) => {
    const ws = new WebSocket(url)
    const adapter: SocketLike = {
      get readyState() {
        return ws.readyState
      },
      send: (data) => {
        const value: unknown = JSON.parse(data)
        if (typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string') wire.sent.push(value.type)
        ws.send(data)
      },
      close: (code, reason) => ws.close(code, reason),
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
    }
    ws.on('open', () => adapter.onopen?.({}))
    ws.on('message', (data) => {
      const text = data.toString()
      const value: unknown = JSON.parse(text)
      if (typeof value === 'object' && value !== null && 'type' in value && value.type === 'error' && 'code' in value && typeof value.code === 'string') wire.errors.push(value.code)
      adapter.onmessage?.({ data: text })
    })
    ws.on('close', (code) => adapter.onclose?.({ code }))
    ws.on('error', () => adapter.onerror?.({}))
    cleanups.push(() => ws.terminate())
    return adapter
  }
}

class MemoryStore<T> {
  data: T | null = null
  load(): T | null {
    return this.data === null ? null : JSON.parse(JSON.stringify(this.data))
  }
  save(data: T): void {
    this.data = JSON.parse(JSON.stringify(data))
  }
}

type ServerParts = { PairingStore: typeof PairingStore; MobileServer: typeof MobileServer; ListFeed: typeof ListFeed }

async function startMac(input: { prefs: Partial<UiPrefs>; parts: ServerParts }) {
  const { parts } = input
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c73m-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const uiPrefs = new UiPrefsStore(path.join(dir, 'user-data'))
  uiPrefs.load()
  uiPrefs.update(input.prefs)
  const store = new parts.PairingStore({ dir: path.join(dir, 'mobile') })
  store.load()
  const state = agentsState()
  const read = (): ListInput => {
    const source = mobileListSource({ state, uiPrefs })
    if (source === null) throw new Error('list source')
    return { ...source, now: FIXTURE_NOW }
  }
  const feed = new parts.ListFeed({ read, log: () => {} })
  const server = new parts.MobileServer({ pairing: store, appVersion: '0.2.0-it', macName: () => '시험 맥', log: () => {}, onChange: () => {}, list: feed })
  const port = await server.start()
  cleanups.push(() => server.stop())
  cleanups.push(() => feed.stop())
  return { store, url: () => `ws://127.0.0.1:${port}/ws` }
}

async function until<T>(read: () => T, pred: (value: T) => boolean, timeoutMs = 5_000): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (pred(read())) return
    await new Promise((done) => setTimeout(done, 10))
  }
  throw new Error(`시간 초과 — ${JSON.stringify(read()).slice(0, 300)}`)
}

const messageOf = (snapshot: ListSnapshot): ListMessage | null => (snapshot.phase.kind === 'ready' ? snapshot.phase.message : null)

describe('C8 새 폰 → CORR-72 맥(b6f5561c 사본)', () => {
  it('에이전트 자리 없음 · 보기 = CORR-72 폰 보기 · 보내는 종류가 CORR-72 폰과 같고 unknown_type 0(S13)', async () => {
    const base = baseCopy(CORR72)
    const parts: ServerParts = {
      PairingStore: (await import(`${base}/app/src/main/mobile/pairing.ts`)).PairingStore,
      MobileServer: (await import(`${base}/app/src/main/mobile/server.ts`)).MobileServer,
      ListFeed: (await import(`${base}/app/src/main/mobile/feed.ts`)).ListFeed,
    }
    const baseView: { buildListView: (input: Parameters<typeof buildListView>[0]) => unknown } = await import(`${base}/mobile/src/core/list-view.ts`)
    const mac = await startMac({ prefs: agentsPrefs({ active: 'work' }), parts })
    const connect = async (Manager: typeof ConnectionManager, Store: typeof ListStore, deviceName: string, wire: Wire) => {
      const log = new ConnectionLog(() => Date.now())
      const m = new Manager({ openSocket: nodeSocket(wire), vault: new MemoryVault(), clock: realClock, log, appVersion: '0.1.0', deviceName, timing: FAST })
      const list = new Store({ connection: m, ledger: new UnreadLedger({ store: new MemoryStore<UnreadData>(), now: () => Date.now() }), now: () => Date.now(), timer: realClock, log })
      cleanups.push(() => m.setForeground(false))
      await m.start()
      m.pair({ url: mac.url(), host: '127.0.0.1', code: mac.store.createCode().code })
      await until(() => m.getSnapshot().conn, (conn: ConnState) => conn.kind === 'connected')
      await until(() => list.getSnapshot(), (snapshot) => messageOf(snapshot) !== null)
      return list
    }
    const wire: Wire = { sent: [], errors: [] }
    const fresh = await connect(ConnectionManager, ListStore, 'it-new', wire)
    const message = messageOf(fresh.getSnapshot())
    if (message === null || !message.list.available) throw new Error('message')
    expect(message.agents).toBeUndefined()
    expect(message.profiles).not.toBeUndefined()
    const picked = message.profiles === undefined ? null : pickProfile({ profiles: message.profiles, chosen: 'work' })
    const input = {
      list: message.list,
      isUnread: () => false,
      isCollapsed: () => false,
      flashUntil: {},
      now: 0,
      waitingExpanded: true,
      profile: picked === null ? undefined : { rows: picked.rows, isGroupCollapsed: () => false },
    }
    const view = buildListView({ ...input, agents: message.agents })
    // CORR-72 폰 보기와 같다 — 그룹 줄의 여분 칸 `agents` 는 늘 비어 있다(에이전트 칸이 없다).
    expect(view.layout.every((row) => row.kind === 'repo' || row.agents.length === 0)).toBe(true)
    const strip = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, field: unknown) => (key === 'agents' ? undefined : field)))
    expect(strip(view)).toEqual(strip(baseView.buildListView(input)))
    expect(agentSection({ agents: message.agents, profile: picked })).toEqual([])
    // 같은 서버에 CORR-72 폰(사본) — 보낸 종류를 견준다(ping 은 시간에 달려 뺀다).
    const baseConn: { ConnectionManager: typeof ConnectionManager } = await import(`${base}/mobile/src/core/connection.ts`)
    const baseStore: { ListStore: typeof ListStore } = await import(`${base}/mobile/src/core/list-store.ts`)
    const baseWire: Wire = { sent: [], errors: [] }
    await connect(baseConn.ConnectionManager, baseStore.ListStore, 'it-old', baseWire)
    const kinds = (sent: string[]) => [...new Set(sent.filter((type) => type !== 'ping'))].sort()
    expect(kinds(wire.sent)).toEqual(kinds(baseWire.sent))
    expect(wire.errors.filter((code) => code === 'unknown_type')).toEqual([])
  })
})
