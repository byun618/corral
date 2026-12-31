// CORR-75 폰 에이전트 알림 통합 — app/ 의 실제 MobileServer + NotifyHub + ListFeed 에 폰 코어(새 코어·base 사본)를 node `ws` 로 붙인다. 실제 폰이 아니다.
//   C1  같은 상태로 렌더러 판정(`notifyInputOf` → `notifyTick` — 훅과 같은 함수)이 낸 에이전트 사건의 channel·worktree·title = 맥 `list` 메시지 `agents` 칸 값
//   C3  새 폰 코어가 받은 에이전트 사건 → 알림 내용 → 누름(`routeOf`) → `findChannel` 이 그 대화를 agent:true 로(머리 `에이전트 이름 › 대화 제목`)
//   C4  accepts 폰(새 코어) + accepts 없는 폰 셋(5170b9f5·b6f5561c·66c6d3c3 폰 코어 — git 사본)을 한 맥에 — 에이전트 사건은 새 폰만 실시간·다시 보내기, 레포 사건은 넷 다 ·
//       세 base 파서가 새 맥 `list` 를 읽은 repos·waiting = 그 base 맥 출력
//   P6  새 폰은 pair 한 그 연결(재접속 전)에서 받는다 — pair.client.accepts
//   C5  새 폰 → 옛 맥(66c6d3c3 서버 사본): 인증·목록·알림 구독·레포 사건 수신, 보낸 메시지 종류가 base 폰과 같고 unknown_type 0 ·
//       client 를 실은 pair 로 옛 맥 셋(5170b9f5·b6f5561c·66c6d3c3 서버 사본)에 페어링 — 성공·paired 응답 모양이 client 없는 pair 와 같다
//   C7③ 폰 사본 accepts 이름 = 맥 이름 · hello.client 모양 · server.features 가 base 맥과 같다(새 이름 0)
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { agentsPrefs, agentsState } from '../../app/src/main/mobile/agents-fixture'
import { ListFeed } from '../../app/src/main/mobile/feed'
import { FIXTURE_NOW } from '../../app/src/main/mobile/list-fixture'
import type { ListInput } from '../../app/src/main/mobile/list'
import { mobileListSource } from '../../app/src/main/mobile/list-source'
import { NotifyHub, readClientAccepts } from '../../app/src/main/mobile/notify'
import { PairingStore } from '../../app/src/main/mobile/pairing'
import { MobileServer } from '../../app/src/main/mobile/server'
import { UiPrefsStore } from '../../app/src/main/ui-prefs'
import { agentPhoneDecisionOf, EMPTY_NOTIFY_MODELS, notifyInputOf, notifyTick } from '../../app/src/renderer/src/notify-events'
import { EMPTY_UNREAD } from '../../app/src/renderer/src/unread'
import { PHONE_ACCEPTS, type PhoneNotifyDecision } from '../../app/src/shared/phone-notify'
import { DEFAULT_SETTINGS } from '../../app/src/shared/terminal-settings'
import type { AgentHomeRow, PaneRow } from '../../app/src/shared/types'
import { createTimerClock } from '../src/core/clock'
import { ConnectionManager, helloClient, type ConnState, type SocketLike, type Timing } from '../src/core/connection'
import { findChannel, type ListMessage } from '../src/core/list'
import { ListStore, type ListSnapshot } from '../src/core/list-store'
import { ConnectionLog } from '../src/core/log'
import { eventContent, NotifyStore, routeOf, type NotifyContent, type NotifyLedger } from '../src/core/notify'
import { CLIENT_ACCEPTS } from '../src/core/protocol'
import { UnreadLedger, type UnreadData } from '../src/core/unread'
import { baseCopy } from './base-copy'
import { MemoryVault } from './fakes'

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** accepts 없는 폰·옛 맥 — 묶음 base · CORR-72 반영 · CORR-73 반영(이 일감 base). */
const BASES = ['5170b9f5', 'b6f5561c', '66c6d3c3'] as const

const realClock = createTimerClock()
const FAST: Partial<Timing> = { pingIntervalMs: 300, pongDeadlineMs: 300, probeDeadlineMs: 300, connectDeadlineMs: 1_000, backoffMs: [100, 200, 400], offlineAfterMs: 2_000 }

type Wire = { sent: string[]; errors: string[] }
function nodeSocket(wire: Wire) {
  return (url: string): SocketLike => {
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

async function until<T>(read: () => T, pred: (value: T) => boolean, timeoutMs = 5_000): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (pred(read())) return
    await new Promise((done) => setTimeout(done, 10))
  }
  throw new Error(`시간 초과 — ${JSON.stringify(read()).slice(0, 300)}`)
}

const settle = () => new Promise((done) => setTimeout(done, 200))

type ServerParts = { PairingStore: typeof PairingStore; MobileServer: typeof MobileServer; ListFeed: typeof ListFeed; NotifyHub: typeof NotifyHub }
const CURRENT: ServerParts = { PairingStore, MobileServer, ListFeed, NotifyHub }

async function serverParts(commit: string): Promise<ServerParts> {
  const base = baseCopy(commit)
  return {
    PairingStore: (await import(`${base}/app/src/main/mobile/pairing.ts`)).PairingStore,
    MobileServer: (await import(`${base}/app/src/main/mobile/server.ts`)).MobileServer,
    ListFeed: (await import(`${base}/app/src/main/mobile/feed.ts`)).ListFeed,
    NotifyHub: (await import(`${base}/app/src/main/mobile/notify.ts`)).NotifyHub,
  }
}

/** 맥 — 에이전트 고정 상태(`agentsState`)로 목록, 실제 허브로 알림. 자리 비움은 늘 `idle`(폰 기본 필터 awayOnly 를 지난다). */
async function startMac(parts: ServerParts = CURRENT) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c75i-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const uiPrefs = new UiPrefsStore(path.join(dir, 'user-data'))
  uiPrefs.load()
  uiPrefs.update(agentsPrefs({ active: 'home' }))
  const store = new parts.PairingStore({ dir: path.join(dir, 'mobile') })
  store.load()
  const read = (): ListInput => {
    const source = mobileListSource({ state: agentsState(), uiPrefs })
    if (source === null) throw new Error('list source')
    return { ...source, now: FIXTURE_NOW }
  }
  const feed = new parts.ListFeed({ read, log: () => {} })
  const logs: { tag: string; fields?: Record<string, unknown> }[] = []
  const hub = new parts.NotifyHub({ filterOf: (device) => store.notifyFilter(device), saveFilter: ({ device, filter }) => store.setNotifyFilter({ id: device, filter }), away: () => 'idle', log: () => {} })
  const server = new parts.MobileServer({ pairing: store, appVersion: '0.0.0-it', macName: () => '시험 맥', log: (tag, fields) => logs.push({ tag, fields }), onChange: () => {}, list: feed, notify: hub })
  const port = await server.start()
  cleanups.push(() => server.stop())
  cleanups.push(() => feed.stop())
  return { store, hub, logs, url: () => `ws://127.0.0.1:${port}/ws`, disconnectAll: () => server.disconnectAll() }
}

type PhoneParts = { ConnectionManager: typeof ConnectionManager; ListStore: typeof ListStore; NotifyStore: typeof NotifyStore }
const NEW_PHONE: PhoneParts = { ConnectionManager, ListStore, NotifyStore }

async function phoneParts(commit: string): Promise<PhoneParts> {
  const base = baseCopy(commit)
  return {
    ConnectionManager: (await import(`${base}/mobile/src/core/connection.ts`)).ConnectionManager,
    ListStore: (await import(`${base}/mobile/src/core/list-store.ts`)).ListStore,
    NotifyStore: (await import(`${base}/mobile/src/core/notify.ts`)).NotifyStore,
  }
}

const messageOf = (snapshot: ListSnapshot): ListMessage | null => (snapshot.phase.kind === 'ready' ? snapshot.phase.message : null)

/** 폰 하나 — 실제 pair 로 붙고(그 연결을 그대로 쓴다), 목록·알림 구독(빈 replay)까지 기다린다. */
async function phone(input: { mac: Awaited<ReturnType<typeof startMac>>; parts: PhoneParts; name: string }) {
  const { parts } = input
  const wire: Wire = { sent: [], errors: [] }
  const log = new ConnectionLog(() => Date.now())
  const m = new parts.ConnectionManager({ openSocket: nodeSocket(wire), vault: new MemoryVault(), clock: realClock, log, appVersion: '0.1.0', deviceName: input.name, timing: FAST })
  const list = new parts.ListStore({ connection: m, ledger: new UnreadLedger({ store: new MemoryStore<UnreadData>(), now: () => Date.now() }), now: () => Date.now(), timer: realClock, log })
  const shown: NotifyContent[] = []
  const file = new MemoryStore<NotifyLedger>()
  new parts.NotifyStore({ connection: m, file, presenter: { present: (content) => shown.push(content) } })
  cleanups.push(() => m.setForeground(false))
  await m.start()
  m.pair({ url: input.mac.url(), host: '127.0.0.1', code: input.mac.store.createCode().code })
  await until(() => m.getSnapshot().conn, (conn: ConnState) => conn.kind === 'connected')
  await until(() => list.getSnapshot(), (snapshot) => messageOf(snapshot) !== null)
  await until(() => file.data, (data) => data !== null && Object.keys(data.watermarks).length > 0)
  return { m, list, shown, wire }
}

/** 맥 고정 상태에서 렌더러 판정이 낸 에이전트 사건 — 「비서」 의 질문 대기 대화(`ag-q`)와 제목에 경로가 든 대화(`ag-i`)가 첫 묶음 뒤 대기에 들어선다. */
function rendererDecisions(): PhoneNotifyDecision[] {
  const state = agentsState()
  const settled = { ...state, agentHomes: (state.agentHomes ?? []).map((agent) => withPanes(agent, (pane) => (pane.paneId === 'ag-q' ? { ...pane, agentStatus: 'idle', agentState: { ...pane.agentState, blockedReason: null }, digest: { ...pane.digest, pendingQuestions: null } } : pane))) }
  const blocked = {
    ...state,
    agentHomes: (state.agentHomes ?? []).map((agent) => withPanes(agent, (pane) => (pane.paneId === 'ag-i' ? { ...pane, agentStatus: 'blocked', agentState: { ...pane.agentState, blockedReason: 'permission', observedAt: FIXTURE_NOW + 5, history: [{ status: 'idle', observedAt: FIXTURE_NOW - 1, observedVia: 'event' }] } } : pane))),
  }
  const input = (now: number, current: typeof state) => notifyInputOf({ now, state: { ...current, agentHomes: [...(current.agentHomes ?? [])] }, shadow: EMPTY_UNREAD, ledger: new Map(), watching: null, settings: DEFAULT_SETTINGS })
  const first = notifyTick(EMPTY_NOTIFY_MODELS, input(FIXTURE_NOW, settled))
  const second = notifyTick(first.models, input(FIXTURE_NOW + 10, blocked))
  return [...first.agentDecisions, ...second.agentDecisions].map(agentPhoneDecisionOf)
}

function withPanes(agent: AgentHomeRow, map: (pane: PaneRow) => PaneRow): AgentHomeRow {
  if (agent.workspace === null) return agent
  return { ...agent, workspace: { ...agent.workspace, tabs: agent.workspace.tabs.map((tab) => ({ ...tab, panes: tab.panes.map((pane) => map(pane)) })) } }
}

const repoDecision = (id: string): PhoneNotifyDecision => ({ id, kind: 'input', wait: 'question', at: 1, decision: 'surface', channel: 'p-repo', worktree: 'wt-a', title: '레포 작업' })

describe('C1·C3 새 폰 — 렌더러 판정 사건 → 맥 → 알림 → 누르면 그 대화 (P6 — pair 한 그 연결)', () => {
  it('사건 칸 = 같은 상태의 맥 list agents 칸 · 알림 문구 · routeOf → findChannel agent:true', async () => {
    const decisions = rendererDecisions()
    // ag-q 는 첫 묶음에서 풀려 있다가 고정 상태의 질문 대기로 돌아온다(새 대기) · ag-i 는 권한 대기에 들어선다.
    expect(decisions.map((decision) => [decision.channel, decision.wait, decision.requires])).toEqual([['ag-i', 'permission', 'agents'], ['ag-q', 'question', 'agents']])
    const mac = await startMac()
    const fresh = await phone({ mac, parts: NEW_PHONE, name: 'it-new' })
    // P6 — pair 뒤 hello 로 다시 붙지 않았다(같은 연결).
    expect(mac.logs.filter((entry) => entry.tag === 'mobile.hello')).toEqual([])
    expect(mac.logs.filter((entry) => entry.tag === 'mobile.paired').map((entry) => entry.fields?.accepts)).toEqual([['agents']])
    const message = messageOf(fresh.list.getSnapshot())
    if (message === null) throw new Error('list')
    // C1 — 같은 상태로 만든 맥 list 의 agents 칸과 견준다(이 시험 상태에서 대기 전·후 제목·이름은 같다).
    const listed = (message.agents ?? []).flatMap((agent) => agent.chats.map((chat) => ({ channel: chat.id, worktree: agent.name, title: chat.title })))
    for (const decision of decisions) expect(listed).toContainEqual({ channel: decision.channel, worktree: decision.worktree, title: decision.title })
    for (const decision of decisions) mac.hub.publish(decision)
    await until(() => fresh.shown.length, (n) => n === decisions.length)
    const [content] = fresh.shown
    const decision = decisions[0]!
    expect(fresh.shown.map((shown) => shown.data)).toEqual(decisions.map((one) => ({ corral: 'event', channel: one.channel })))
    expect(content).toEqual(eventContent({ event: { id: decision.id, kind: 'input', wait: 'permission', at: decision.at, channel: decision.channel, worktree: decision.worktree, title: decision.title }, prefs: { sound: true, badge: true } }))
    expect(content?.title).toBe(`비서 · ${decision.title}`)
    expect(content?.body).toBe('나를 기다림 — 권한 승인')
    const route = routeOf(content?.data)
    expect(route).toEqual({ pathname: '/channel/[id]', params: { id: 'ag-i' } })
    if (route === null || route.pathname !== '/channel/[id]') throw new Error('route')
    const found = findChannel(message, route.params.id)
    expect(found?.agent).toBe(true)
    expect(found?.crumb).toBe(`비서 › ${decision.title}`)
  })
})

describe('C4 accepts 폰 + accepts 없는 폰 셋(base 폰 코어 사본) — 한 맥', () => {
  it('에이전트 사건은 새 폰만 실시간·다시 보내기 · 레포 사건은 넷 다', async () => {
    const mac = await startMac()
    const fresh = await phone({ mac, parts: NEW_PHONE, name: 'it-new' })
    const olds: Array<{ commit: string } & Awaited<ReturnType<typeof phone>>> = []
    for (const commit of BASES) olds.push({ commit, ...(await phone({ mac, parts: await phoneParts(commit), name: `it-${commit}` })) })
    // 실시간
    mac.hub.publish({ ...repoDecision('input:x:1'), channel: 'ag-q', worktree: '비서', title: '자리 고르기', requires: 'agents' })
    mac.hub.publish(repoDecision('input:p-repo:2'))
    await until(() => fresh.shown.length, (n) => n === 2)
    await until(() => olds.map((old) => old.shown.length), (counts) => counts.every((n) => n === 1))
    await settle()
    expect(fresh.shown.map((content) => content.data)).toEqual([{ corral: 'event', channel: 'ag-q' }, { corral: 'event', channel: 'p-repo' }])
    expect(Object.fromEntries(olds.map((old) => [old.commit, old.shown.map((content) => content.data)]))).toEqual(Object.fromEntries(BASES.map((commit) => [commit, [{ corral: 'event', channel: 'p-repo' }]])))
    // 다시 보내기 — 끊긴 동안 에이전트 사건 1건: 새 폰은 그 1건, 옛 폰은 0.
    mac.disconnectAll()
    await until(() => [fresh, ...olds].map((one) => one.m.getSnapshot().conn.kind), (kinds) => kinds.every((kind) => kind !== 'connected'))
    mac.hub.publish({ ...repoDecision('input:x:3'), channel: 'ag-q', worktree: '비서', title: '자리 고르기', requires: 'agents' })
    await until(() => [fresh, ...olds].map((one) => one.m.getSnapshot().conn.kind), (kinds) => kinds.every((kind) => kind === 'connected'), 8_000)
    await until(() => fresh.shown.length, (n) => n === 3)
    await settle()
    expect(fresh.shown[2]?.data).toEqual({ corral: 'event', channel: 'ag-q' })
    expect(olds.map((old) => old.shown.length)).toEqual([1, 1, 1])
    // disconnectAll 은 `unavailable` 로 닫는다 — 그 밖의 오류(특히 unknown_type)는 0.
    expect([fresh, ...olds].flatMap((one) => one.wire.errors).filter((code) => code !== 'unavailable')).toEqual([])
  }, 30_000)

  it('세 base 파서가 새 맥 list 를 읽은 repos·waiting = 그 base 맥 출력', async () => {
    const read = (): ListInput => ({ state: agentsState(), prefs: null, now: FIXTURE_NOW })
    const first = (Feed: typeof ListFeed): Record<string, unknown> => {
      const got: string[] = []
      const feed = new Feed({ read, log: () => {} })
      feed.subscribe((text) => got.push(text))()
      feed.stop()
      return JSON.parse(got[0] ?? 'null')
    }
    const fresh = first(ListFeed)
    expect(fresh.agents).not.toBeUndefined()
    for (const commit of BASES) {
      const base = baseCopy(commit)
      const parser: { parseListMessage: (value: Record<string, unknown>) => { list: { repos: unknown; waiting: unknown } } | null } = await import(`${base}/mobile/src/core/list.ts`)
      const baseFeed: { ListFeed: typeof ListFeed } = await import(`${base}/app/src/main/mobile/feed.ts`)
      const got = parser.parseListMessage(fresh)
      const expected = parser.parseListMessage(first(baseFeed.ListFeed))
      expect(got, commit).not.toBeNull()
      expect({ repos: got?.list.repos, waiting: got?.list.waiting }, commit).toEqual({ repos: expected?.list.repos, waiting: expected?.list.waiting })
    }
  }, 30_000)
})

describe('C5 새 폰 → 옛 맥', () => {
  it('66c6d3c3 맥 서버 사본 — 인증·목록·알림 구독·레포 사건, 보낸 종류가 base 폰과 같고 unknown_type 0', async () => {
    const mac = await startMac(await serverParts('66c6d3c3'))
    const fresh = await phone({ mac, parts: NEW_PHONE, name: 'it-new' })
    const old = await phone({ mac, parts: await phoneParts('66c6d3c3'), name: 'it-old' })
    mac.hub.publish(repoDecision('input:p-repo:1'))
    await until(() => [fresh.shown.length, old.shown.length], ([a, b]) => a === 1 && b === 1)
    expect(fresh.shown).toEqual(old.shown)
    const kinds = (sent: string[]) => [...new Set(sent.filter((type) => type !== 'ping'))].sort()
    expect(kinds(fresh.wire.sent)).toEqual(kinds(old.wire.sent))
    expect(fresh.wire.errors).toEqual([])
  }, 20_000)

  it.each(BASES)('client 를 실은 pair 로 옛 맥(%s 서버 사본)에 페어링 — 성공·paired 응답 모양이 client 없는 pair 와 같다', async (commit) => {
    const parts = await serverParts(commit)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c75p-'))
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
    const store = new parts.PairingStore({ dir: path.join(dir, 'mobile') })
    store.load()
    const server = new parts.MobileServer({ pairing: store, appVersion: '0.0.0-it', macName: () => '시험 맥', log: () => {}, onChange: () => {} })
    const port = await server.start()
    cleanups.push(() => server.stop())
    const pairOnce = (client: unknown) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`)
        cleanups.push(() => ws.terminate())
        ws.on('message', (data) => resolve(JSON.parse(data.toString())))
        ws.once('error', reject)
        ws.once('open', () => ws.send(JSON.stringify({ type: 'pair', protocol: 1, code: store.createCode().code, name: '시험 폰', ...(client === undefined ? {} : { client }) })))
      })
    const withClient = await pairOnce({ name: 'corral-mobile', version: '0.16.0', accepts: ['agents'] })
    const without = await pairOnce(undefined)
    const shape = (reply: Record<string, unknown>) => ({ ...reply, token: typeof reply.token, device: Object.keys(reply.device as object).sort() })
    expect(withClient.type).toBe('paired')
    expect(shape(withClient)).toEqual(shape(without))
    expect(store.list()).toHaveLength(2)
  })
})

describe('C7③ hello.client 모양 — 폰 사본과 맥이 같다 · 새 메시지·features 이름 0', () => {
  it('폰 CLIENT_ACCEPTS = 맥 PHONE_ACCEPTS · helloClient = {name, version, accepts} · 맥이 그 accepts 를 그대로 읽는다', () => {
    expect([...CLIENT_ACCEPTS]).toEqual([...PHONE_ACCEPTS])
    const client = helloClient('0.16.0')
    expect(Object.keys(client).sort()).toEqual(['accepts', 'name', 'version'])
    expect([...readClientAccepts(client)]).toEqual([...CLIENT_ACCEPTS])
  })

  it('맥 hello 응답의 server.features 가 66c6d3c3 맥과 같다', async () => {
    const features = async (parts: ServerParts) => {
      const mac = await startMac(parts)
      const { token } = await new Promise<{ token: string }>((resolve, reject) => {
        const ws = new WebSocket(mac.url())
        cleanups.push(() => ws.terminate())
        ws.on('message', (data) => resolve(JSON.parse(data.toString())))
        ws.once('error', reject)
        ws.once('open', () => ws.send(JSON.stringify({ type: 'pair', protocol: 1, code: mac.store.createCode().code, name: '시험 폰' })))
      })
      return new Promise<unknown>((resolve, reject) => {
        const ws = new WebSocket(mac.url())
        cleanups.push(() => ws.terminate())
        ws.on('message', (data) => resolve((JSON.parse(data.toString()) as { server?: { features?: unknown } }).server?.features))
        ws.once('error', reject)
        ws.once('open', () => ws.send(JSON.stringify({ type: 'hello', protocol: 1, token, client: helloClient('0.16.0') })))
      })
    }
    expect(await features(CURRENT)).toEqual(await features(await serverParts('66c6d3c3')))
  })
})
