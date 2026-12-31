// CORR-74 맥 ↔ 폰 통합 — app/ 의 실제 서버·목록 공급·열기 허브(동작은 가짜 — 호출 기록)와 새 폰 코어(연결 관리자·목록·열기 저장소). 실제 폰이 아니다.
//   K10ⓐ 옛 폰(5170b9f5·b6f5561c·66c6d3c3 파서 — git 사본)이 새 맥 메시지(열 수 있는 워크트리·신뢰 대기 칸, 신뢰 창 대화·세션 없는 워크트리 포함)를 읽는다 —
//        null 아님 · `list`·`profiles`·`agents` 가 같은 입력의 66c6d3c3 맥 출력과 바이트로 같다
//   K10ⓑ 새 폰 → 옛 맥(66c6d3c3 서버 사본) — 열기 버튼 근거(`supported`) 거짓 · 새 메시지 송신 0 · unknown_type 0(S1)
//   K3·K6·H8 새 폰 → 새 맥 — `open` 이름을 보고 보낸 요청이 열기 허브에 닿고 결과가 돌아온다 · 결과 전 둘째 요청은 폰이 보내지 않는다
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { ChatHub } from '../../app/src/main/mobile/chat'
import { ListFeed } from '../../app/src/main/mobile/feed'
import { FIXTURE_NOW } from '../../app/src/main/mobile/list-fixture'
import { opaqueId, type ListInput } from '../../app/src/main/mobile/list'
import { openInput, openPrefs, openRoot } from '../../app/src/main/mobile/open-fixture'
import { OpenHub, type OpenActions } from '../../app/src/main/mobile/open'
import { PairingStore } from '../../app/src/main/mobile/pairing'
import { MobileServer } from '../../app/src/main/mobile/server'
import { UiPrefsStore } from '../../app/src/main/ui-prefs'
import type { UiPrefs } from '../../app/src/shared/types'
import { createTimerClock } from '../src/core/clock'
import { ConnectionManager, type ConnState, type SocketLike, type Timing } from '../src/core/connection'
import { parseChatMessage } from '../src/core/chat'
import { parseListMessage } from '../src/core/list'
import { ListStore } from '../src/core/list-store'
import { ConnectionLog } from '../src/core/log'
import { OpenStore } from '../src/core/open'
import { UnreadLedger, type UnreadData } from '../src/core/unread'
import { baseCopy } from './base-copy'
import { MemoryVault } from './fakes'

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const CORR72 = 'b6f5561c'
const CORR73 = '66c6d3c3'

function storedPrefs(patch: Partial<UiPrefs>): UiPrefs {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c74i-'))
  const store = new UiPrefsStore(dir)
  store.load()
  store.update(patch)
  const reread = new UiPrefsStore(dir)
  reread.load()
  const value = reread.get()
  fs.rmSync(dir, { recursive: true, force: true })
  return value
}

/** 그 공급으로 `ListFeed` 가 낸 첫 메시지(JSON 값). `Feed` 를 주면 그 코드(base 사본)로 — 열기가 없는 맥. */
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

/** 신뢰 창 화면 — o3-t 만 Claude 신뢰 창(나머지는 아님). 판독 함수 자리만 가짜고, 그 밖 동작은 부르지 않는다. */
const trustScreenActions: OpenActions = {
  openAgentChat: async () => Promise.reject(new Error('안 부름')),
  closeTab: async () => Promise.reject(new Error('안 부름')),
  openWorktree: async () => Promise.reject(new Error('안 부름')),
  createRow: async () => Promise.reject(new Error('안 부름')),
  trust: async () => Promise.reject(new Error('안 부름')),
  screen: async ({ paneId }) => (paneId === 'o3-t' ? { kind: 'trust', selected: 'exit' } : { kind: 'none' }),
}

/**
 * 열기가 켜진 새 맥의 실제 경로(R1-10) — `ListFeed` + `OpenHub`(서비스와 같은 연결: 피드 → `trustWaiting` → 판독 → 피드 다시). 신뢰 대기 칸이 실린 메시지가 올 때까지 받는다.
 */
async function freshMessage(input: { read: () => ListInput }): Promise<Record<string, unknown>> {
  const holder: { hub: OpenHub | null } = { hub: null }
  const feed = new ListFeed({ read: input.read, log: () => {}, coalesceMs: 5, open: { trust: (list) => holder.hub?.trustWaiting(list) ?? [] } })
  holder.hub = new OpenHub({ read: input.read, actions: () => trustScreenActions, log: () => {}, onChange: () => feed.changed(), active: () => feed.subscriberCount() > 0 })
  const got: Record<string, unknown>[] = []
  const stop = feed.subscribe((text) => got.push(JSON.parse(text)))
  try {
    await until(() => got, (all) => all.some((message) => 'trust' in message))
  } finally {
    stop()
    feed.stop()
  }
  const found = got.find((message) => 'trust' in message)
  if (found === undefined) throw new Error('no trust message')
  return found
}

/** 같은 상태에서 신뢰 창 대화를 여는 대화 허브의 첫 메시지(실제 `ChatHub` — 기록 파일 없음). */
async function trustChatFrame(input: { read: () => ListInput; channelId: string }): Promise<Record<string, unknown>> {
  const hub = new ChatHub({ read: input.read, resolveFile: () => null, log: () => {}, pollMs: 20, graceMs: 50, refreshMs: 10 })
  const frames: Record<string, unknown>[] = []
  const subscription = hub.subscribe({ channelId: input.channelId, resume: null, sink: (text) => frames.push(JSON.parse(text)) })
  try {
    await until(() => frames, (all) => all.length > 0)
  } finally {
    subscription.close()
    hub.stop()
  }
  const [first] = frames
  if (first === undefined) throw new Error('no chat frame')
  return first
}

type OldParser = { parseListMessage: (value: Record<string, unknown>) => Record<string, unknown> | null }
type OldChatParser = { parseChatMessage: (value: Record<string, unknown>) => Record<string, unknown> | null }

describe('K10ⓐ 옛 폰 → 새 맥 (git 사본)', () => {
  it('세 판의 옛 파서가 새 맥 메시지를 읽는다 — null 아님 · list·profiles·agents 가 66c6d3c3 맥 출력과 같다', async () => {
    const base73 = baseCopy(CORR73)
    const oldFeed: { ListFeed: typeof ListFeed } = await import(`${base73}/app/src/main/mobile/feed.ts`)
    for (const active of ['home', 'work'] as const) {
      const list = openInput({ prefs: storedPrefs(openPrefs({ active })) })
      // 신뢰 창 대화(o3-t — 막힘·사유 trust)·세션 없는 워크트리가 든 상태, 열기가 켜진 맥(신뢰 대기 칸은 실제 허브 판독 경로로).
      const fresh = await freshMessage({ read: () => list })
      const old = messageText({ read: () => list, Feed: oldFeed.ListFeed })
      expect(fresh.trust).toEqual(['o3-t'])
      expect(fresh.openable).toBeDefined()
      for (const key of ['list', 'profiles', 'agents']) expect(JSON.stringify(fresh[key])).toBe(JSON.stringify(old[key]))
      for (const commit of [undefined, CORR72, CORR73]) {
        const parser: OldParser = await import(`${baseCopy(commit)}/mobile/src/core/list.ts`)
        const fromFresh = parser.parseListMessage(fresh)
        expect(fromFresh).not.toBeNull()
        // epoch·시각은 피드마다 다르다 — 목록 칸만 견준다.
        const fromOld = parser.parseListMessage(old)
        for (const key of ['list', 'profiles', 'agents']) expect(fromFresh?.[key]).toEqual(fromOld?.[key])
      }
    }
  })

  it('R1-10 — 신뢰 창 대화의 대화 메시지(실제 대화 허브 출력)를 세 판의 옛 파서가 읽는다(chat_invalid 0)', async () => {
    const list = openInput({ prefs: null })
    const frame = await trustChatFrame({ read: () => list, channelId: 'o3-t' })
    expect(frame.type).toBe('chat.unavailable')
    for (const commit of [undefined, CORR72, CORR73]) {
      const parser: OldChatParser = await import(`${baseCopy(commit)}/mobile/src/core/chat.ts`)
      expect(parser.parseChatMessage(frame)).not.toBeNull()
    }
    expect(parseChatMessage(frame)).not.toBeNull()
  })

  it('새 칸이 틀려도 그 칸만 버린다(새 폰) — 목록은 산다', async () => {
    const list = openInput({ prefs: null })
    const fresh = await freshMessage({ read: () => list })
    const broken = parseListMessage({ ...fresh, openable: { repos: [{ id: 1 }] }, trust: [1] })
    expect(broken).not.toBeNull()
    expect(broken?.openable).toBeUndefined()
    expect(broken?.trust).toBeUndefined()
    expect(broken?.list).toEqual(parseListMessage(fresh)?.list)
    expect(parseListMessage(fresh)?.openable?.repos.map((repo) => repo.id)).toContain(opaqueId(openRoot('r2')))
  })
})

// --- 연결 ---

const realClock = createTimerClock()
const FAST: Partial<Timing> = { pingIntervalMs: 300, pongDeadlineMs: 300, probeDeadlineMs: 300, connectDeadlineMs: 1_000, backoffMs: [100, 200, 400], offlineAfterMs: 2_000 }
type Wire = { sent: string[]; errors: string[]; received: string[] }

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
      if (typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string') wire.received.push(value.type)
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

type ServerParts = { PairingStore: typeof PairingStore; MobileServer: typeof MobileServer; ListFeed: typeof ListFeed }

/** 맥 — 목록 공급 + (주면) 열기 허브. 동작은 가짜로 호출을 센다. */
async function startMac(input: { parts: ServerParts; actions?: OpenActions }) {
  const { parts } = input
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c74m-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const store = new parts.PairingStore({ dir: path.join(dir, 'mobile') })
  store.load()
  const read = (): ListInput => ({ ...openInput({ prefs: null }), now: FIXTURE_NOW })
  const actions = input.actions
  const holder: { hub: OpenHub | null } = { hub: null }
  const feed = new parts.ListFeed({ read, log: () => {}, ...(actions === undefined ? {} : { open: { trust: (input) => holder.hub?.trustWaiting(input) ?? [] } }) })
  holder.hub = actions === undefined ? null : new OpenHub({ read, actions: () => actions, log: () => {}, onChange: () => feed.changed(), active: () => true })
  const hub = holder.hub
  const server = new parts.MobileServer({ pairing: store, appVersion: '0.2.0-it', macName: () => '시험 맥', log: () => {}, onChange: () => {}, list: feed, ...(hub === null ? {} : { open: hub }) })
  const port = await server.start()
  cleanups.push(() => server.stop())
  cleanups.push(() => feed.stop())
  return { store, url: () => `ws://127.0.0.1:${port}/ws` }
}

async function connectPhone(input: { mac: Awaited<ReturnType<typeof startMac>>; wire: Wire }) {
  const log = new ConnectionLog(() => Date.now())
  const manager = new ConnectionManager({ openSocket: nodeSocket(input.wire), vault: new MemoryVault(), clock: realClock, log, appVersion: '0.1.0', deviceName: 'it-phone', timing: FAST })
  const list = new ListStore({ connection: manager, ledger: new UnreadLedger({ store: new MemoryStore<UnreadData>(), now: () => Date.now() }), now: () => Date.now(), timer: realClock, log })
  const open = new OpenStore({ connection: manager, now: () => Date.now(), timer: realClock, log })
  cleanups.push(() => manager.setForeground(false))
  await manager.start()
  manager.pair({ url: input.mac.url(), host: '127.0.0.1', code: input.mac.store.createCode().code })
  await until(() => manager.getSnapshot().conn, (conn: ConnState) => conn.kind === 'connected')
  await until(() => list.getSnapshot().phase.kind, (kind) => kind === 'ready')
  return { manager, list, open }
}

const NEW_TYPES = ['agentchat.new', 'agentchat.close', 'session.new', 'trust.accept']

describe('K10ⓑ 새 폰 → 옛 맥(66c6d3c3 서버 사본)', () => {
  it('열기 버튼 근거 거짓 · 요청은 보내지 않는다 · unknown_type 0', async () => {
    const base = baseCopy(CORR73)
    const parts: ServerParts = {
      PairingStore: (await import(`${base}/app/src/main/mobile/pairing.ts`)).PairingStore,
      MobileServer: (await import(`${base}/app/src/main/mobile/server.ts`)).MobileServer,
      ListFeed: (await import(`${base}/app/src/main/mobile/feed.ts`)).ListFeed,
    }
    const wire: Wire = { sent: [], errors: [], received: [] }
    const phone = await connectPhone({ mac: await startMac({ parts }), wire })
    expect(phone.open.getSnapshot().supported).toBe(false)
    const snapshot = phone.list.getSnapshot()
    expect(snapshot.phase.kind === 'ready' ? snapshot.phase.message.openable : 'none').toBeUndefined()
    expect(phone.open.request({ op: { kind: 'agentchat.new', agent: opaqueId('agent\u0000default') }, origin: 'home' })).toBeNull()
    expect(phone.open.request({ op: { kind: 'session.new', worktree: opaqueId(openRoot('r1')), tool: 'claude' }, origin: 'open' })).toBeNull()
    await new Promise((done) => setTimeout(done, 100))
    expect(wire.sent.filter((type) => NEW_TYPES.includes(type))).toEqual([])
    expect(wire.errors.filter((code) => code === 'unknown_type')).toEqual([])
  })
})

describe('K3·K6·H8 새 폰 → 새 맥', () => {
  it('`open` 을 보고 보낸 새 세션·새 대화가 허브에 닿고 결과 채널이 돌아온다 · 결과 전 둘째 요청은 보내지 않는다', async () => {
    const calls: string[] = []
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const actions: OpenActions = {
      openAgentChat: async ({ agentId }) => {
        calls.push(`openAgentChat ${agentId}`)
        return { kind: 'opened', agentId, workspaceId: 'w', tabId: 't', paneId: 'p-agent', createdWorkspace: false }
      },
      closeTab: async ({ tabId }) => ({ outcome: 'closed', closed: [tabId] }),
      openWorktree: async ({ path: target }) => {
        calls.push(`openWorktree ${target}`)
        return { ok: true, workspaceId: 'ws-opened', rejection: null, error: null }
      },
      createRow: async ({ workspaceId, kind }) => {
        await gate
        calls.push(`createRow ${workspaceId} ${kind}`)
        return { ok: true, paneId: 'p-row', tabId: 't', retries: 0, error: null }
      },
      trust: async () => ({ ok: true }),
      screen: async ({ paneId }) => (paneId === 'o3-t' ? { kind: 'trust', selected: 'exit' } : { kind: 'none' }),
    }
    const parts: ServerParts = { PairingStore, MobileServer, ListFeed }
    const wire: Wire = { sent: [], errors: [], received: [] }
    const phone = await connectPhone({ mac: await startMac({ parts, actions }), wire })
    await until(() => phone.open.getSnapshot().supported, (supported) => supported)
    const snapshot = phone.list.getSnapshot()
    const message = snapshot.phase.kind === 'ready' ? snapshot.phase.message : null
    const side = message?.openable?.repos.flatMap((repo) => repo.worktrees).find((row) => row.id === opaqueId(openRoot('r2/.wt/side')))
    expect(side).toBeDefined()
    const first = phone.open.request({ op: { kind: 'session.new', worktree: side?.id ?? '', tool: 'codex' }, origin: 'open' })
    expect(first).not.toBeNull()
    // 결과 전 — 폰이 둘째를 만들지 않는다(버튼 잠김과 같은 규칙).
    expect(phone.open.request({ op: { kind: 'agentchat.new', agent: opaqueId('agent\u0000default') }, origin: 'home' })).toBeNull()
    release()
    await until(() => phone.open.getSnapshot().last, (last) => last !== null)
    expect(phone.open.getSnapshot().last?.outcome).toEqual({ ok: true, channel: 'p-row' })
    expect(calls).toEqual([`openWorktree ${openRoot('r2/.wt/side')}`, 'createRow ws-opened codex'])
    expect(phone.open.request({ op: { kind: 'agentchat.new', agent: opaqueId('agent\u0000default') }, origin: 'home' })).not.toBeNull()
    await until(() => phone.open.getSnapshot().last?.outcome, (outcome) => outcome !== undefined && outcome.ok && outcome.channel === 'p-agent')
    expect(wire.sent.filter((type) => NEW_TYPES.includes(type))).toEqual(['session.new', 'agentchat.new'])
    expect(wire.errors).toEqual([])
    // 새 폰이 받은 종류 — 결과 메시지가 왔다.
    expect(wire.received.filter((type) => type === 'open.result')).toHaveLength(2)
  })
})
