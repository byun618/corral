// 폰 알림 실제 서버 통합 (LIFE-855) — app/ 의 MobileServer + NotifyHub 에 앱 연결 관리자·알림 상태(NotifyStore)를 node `ws` 로 붙인다.
// C5 인증된 연결로 사건 · C6 재접속 다섯 장면(0·1·2 이상·겹침·epoch) · C9 설정이 맥 등록부에 기기별로 · 옛 맥엔 notify.* 를 보내지 않는다.
// 겹침·해제는 가짜 연결로 본다(시점을 정확히 맞추려고).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { NotifyHub } from '../../app/src/main/mobile/notify'
import { PairingStore } from '../../app/src/main/mobile/pairing'
import { MobileServer } from '../../app/src/main/mobile/server'
import type { PhoneNotifyDecision } from '../../app/src/shared/phone-notify'
import { createTimerClock } from '../src/core/clock'
import { ConnectionManager, type ConnState, type SessionEvent, type SocketLike, type Timing } from '../src/core/connection'
import { ConnectionLog } from '../src/core/log'
import { NotifyStore, type NotifyConnection, type NotifyContent, type NotifyLedger, type NotifyMessage } from '../src/core/notify'
import { MemoryVault } from './fakes'

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const realClock = createTimerClock()

function nodeSocket(url: string): SocketLike {
  const ws = new WebSocket(url)
  const adapter: SocketLike = {
    get readyState() {
      return ws.readyState
    },
    send: (data) => ws.send(data),
    close: (code, reason) => ws.close(code, reason),
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
  }
  ws.on('open', () => adapter.onopen?.({}))
  ws.on('message', (data) => adapter.onmessage?.({ data: data.toString() }))
  ws.on('close', (code) => adapter.onclose?.({ code }))
  ws.on('error', () => adapter.onerror?.({}))
  cleanups.push(() => ws.terminate())
  return adapter
}

const FAST: Partial<Timing> = { pingIntervalMs: 300, pongDeadlineMs: 300, probeDeadlineMs: 300, connectDeadlineMs: 1_000, backoffMs: [100, 200, 400], offlineAfterMs: 2_000 }

class MemoryStore<T> {
  data: T | null = null
  load(): T | null {
    return this.data === null ? null : JSON.parse(JSON.stringify(this.data))
  }
  save(data: T): void {
    this.data = JSON.parse(JSON.stringify(data))
  }
}

function decision(id: string, extra: Partial<PhoneNotifyDecision> = {}): PhoneNotifyDecision {
  return { id, kind: 'completed', wait: null, at: 1, decision: 'surface', channel: 'w1:p1', worktree: 'wt-a', title: '작업 A', ...extra }
}

async function startServer(input: { notify?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l855i-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const store = new PairingStore({ dir: path.join(dir, 'mobile') })
  store.load()
  const makeHub = () =>
    new NotifyHub({ filterOf: (device) => store.notifyFilter(device), saveFilter: ({ device, filter }) => store.setNotifyFilter({ id: device, filter }), away: () => 'idle', log: () => {} })
  let hub = makeHub()
  const make = () => new MobileServer({ pairing: store, appVersion: '0.0.0-it', macName: () => '시험 맥', log: () => {}, onChange: () => {}, notify: input.notify === false ? undefined : hub })
  let server = make()
  let port = await server.start()
  cleanups.push(() => server.stop())
  return {
    store,
    hub: () => hub,
    url: () => `ws://127.0.0.1:${port}/ws`,
    disconnectAll: () => server.disconnectAll(),
    /** 맥 corral 재기동 — 새 허브(새 epoch, 빈 버퍼), 새 포트. */
    restart: async () => {
      await server.stop()
      hub = makeHub()
      server = make()
      port = await server.start()
    },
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

async function phone(srv: Awaited<ReturnType<typeof startServer>>) {
  const log = new ConnectionLog(() => Date.now())
  const vault = new MemoryVault()
  const m = new ConnectionManager({ openSocket: nodeSocket, vault, clock: realClock, log, appVersion: '0.1.0', deviceName: 'it-phone', timing: FAST })
  const shown: NotifyContent[] = []
  const file = new MemoryStore<NotifyLedger>()
  const notify = new NotifyStore({ connection: m, file, presenter: { present: (content) => shown.push(content) } })
  cleanups.push(() => m.setForeground(false))
  await m.start()
  m.pair({ url: srv.url(), host: '127.0.0.1', code: srv.store.createCode().code })
  await until(() => m.getSnapshot().conn, (conn: ConnState) => conn.kind === 'connected')
  // 구독(빈 replay) 이 돌아와 워터마크가 잡힐 때까지.
  await until(() => file.data, (data) => data !== null && Object.keys(data.watermarks).length > 0)
  return { m, notify, shown, file, log, vault }
}

/** 끊고(서버가 닫음) 사건을 낸 뒤 다시 붙기를 기다린다 — 재연결은 앱이 알아서. */
async function missWhile(input: { srv: Awaited<ReturnType<typeof startServer>>; m: ConnectionManager; during: () => void }) {
  input.srv.disconnectAll()
  await until(() => input.m.getSnapshot().conn, (conn) => conn.kind !== 'connected')
  input.during()
  await until(() => input.m.getSnapshot().conn, (conn) => conn.kind === 'connected', 6_000)
}

describe('폰 알림 — 실제 서버', () => {
  it('C5 연결된 폰 — 사건 1건 → 알림 1(내용·채널·누름 데이터)', async () => {
    const srv = await startServer()
    const a = await phone(srv)
    srv.hub().publish(decision('input:w1:p2:7', { kind: 'input', wait: 'permission', channel: 'w1:p2', title: '작업 B' }))
    await until(() => a.shown.length, (n) => n === 1)
    expect(a.shown[0]).toEqual({ title: 'wt-a · 작업 B', body: '나를 기다림 — 권한 승인', channelId: 'corral-sound-badge', data: { corral: 'event', channel: 'w1:p2' } })
  })

  it('C9 연결 때 폰 필터를 맥 등록부에 기기별로 맞춘다 — 바꾸면 바로 다시 맞춘다', async () => {
    const srv = await startServer()
    const a = await phone(srv)
    const deviceId = srv.store.list()[0]?.id ?? ''
    await until(() => a.notify.getSnapshot().hostSync, (sync) => sync === 'saved')
    expect(srv.store.notifyFilter(deviceId)).toEqual({ awayOnly: true, inputOnly: false })
    a.notify.setPrefs({ inputOnly: true, awayOnly: false })
    await until(() => srv.store.notifyFilter(deviceId), (filter) => filter.inputOnly && !filter.awayOnly)
    // 맥이 거는 값 — 완료는 안 오고 입력 필요만 온다.
    srv.hub().publish(decision('completed:w1:p1:1'))
    srv.hub().publish(decision('input:w1:p1:2', { kind: 'input', wait: 'question' }))
    await until(() => a.shown.length, (n) => n === 1)
    expect(a.shown[0]?.body).toBe('나를 기다림 — 질문')
  })

  it('C6 장면 1 — 끊긴 동안 0건 → 재접속 알림 0', async () => {
    const srv = await startServer()
    const a = await phone(srv)
    await missWhile({ srv, m: a.m, during: () => {} })
    await new Promise((done) => setTimeout(done, 200))
    expect(a.shown).toEqual([])
  })

  it('C6 장면 2 — 끊긴 동안 1건 → 재접속에서 그 사건 1', async () => {
    const srv = await startServer()
    const a = await phone(srv)
    await missWhile({ srv, m: a.m, during: () => srv.hub().publish(decision('completed:w1:p1:9')) })
    await until(() => a.shown.length, (n) => n === 1)
    expect(a.shown[0]?.title).toBe('wt-a · 작업 A')
    expect(a.shown[0]?.data).toEqual({ corral: 'event', channel: 'w1:p1' })
  })

  it('C6 장면 3 — 끊긴 동안 2건 이상 → 요약 1(누르면 목록)', async () => {
    const srv = await startServer()
    const a = await phone(srv)
    await missWhile({
      srv,
      m: a.m,
      during: () => {
        srv.hub().publish(decision('completed:w1:p1:1'))
        srv.hub().publish(decision('input:w1:p2:2', { kind: 'input', wait: 'question', channel: 'w1:p2' }))
      },
    })
    await until(() => a.shown.length, (n) => n === 1)
    await new Promise((done) => setTimeout(done, 200))
    expect(a.shown).toEqual([{ title: '놓친 알림 2건', body: '눌러서 목록을 봅니다', channelId: 'corral-sound-badge', data: { corral: 'summary' } }])
  })

  it('C6 장면 5 — 맥 재기동(epoch 바뀜) → 재접속 다시 보내기 0, 워터마크는 새 epoch 로', async () => {
    const srv = await startServer()
    const a = await phone(srv)
    srv.hub().publish(decision('completed:w1:p1:1'))
    await until(() => a.shown.length, (n) => n === 1)
    const old = Object.values(a.file.data?.watermarks ?? {})[0]
    const record = a.vault.record
    if (old === undefined || record === null) throw new Error('워터마크·페어링 기록 없음')
    a.m.setForeground(false)
    // 맥 재기동 = 새 허브(새 epoch·빈 버퍼). 재기동 뒤 사건 1건이 새 버퍼에 있다 — 옛 epoch 워터마크로는 받지 않는다.
    await srv.restart()
    srv.hub().publish(decision('completed:w1:p1:2'))
    expect(srv.hub().epoch).not.toBe(old.epoch)
    // 같은 폰(같은 토큰·장부)이 다시 붙는다 — 시험 서버는 재기동하면 포트가 바뀌어 주소만 새 값으로(실제 맥은 tailnet 주소가 같다).
    const url = srv.url()
    const file = new MemoryStore<NotifyLedger>()
    file.data = { ...(a.file.data ?? { v: 1, prefs: { awayOnly: true, inputOnly: false, sound: true, badge: true }, permissionAsked: false, seen: [], watermarks: {} }), watermarks: { [url]: old } }
    const m = new ConnectionManager({ openSocket: nodeSocket, vault: new MemoryVault({ ...record, url }), clock: realClock, log: new ConnectionLog(() => Date.now()), appVersion: '0.1.0', deviceName: 'it-phone', timing: FAST })
    const shown: NotifyContent[] = []
    new NotifyStore({ connection: m, file, presenter: { present: (content) => shown.push(content) } })
    cleanups.push(() => m.setForeground(false))
    await m.start()
    await until(() => file.data?.watermarks[url]?.epoch, (epoch) => epoch === srv.hub().epoch)
    await new Promise((done) => setTimeout(done, 200))
    expect(shown).toEqual([])
    expect(file.data?.watermarks[url]).toEqual({ epoch: srv.hub().epoch, seq: 1 })
  })

  it('옛 맥(기능 표에 notify 없음) — notify.* 를 보내지 않고 목록 실패도 없다', async () => {
    const srv = await startServer({ notify: false })
    const log = new ConnectionLog(() => Date.now())
    const m = new ConnectionManager({ openSocket: nodeSocket, vault: new MemoryVault(), clock: realClock, log, appVersion: '0.1.0', deviceName: 'it-phone', timing: FAST })
    const events: SessionEvent[] = []
    m.onSession((event) => events.push(event))
    const notify = new NotifyStore({ connection: m, file: new MemoryStore<NotifyLedger>(), presenter: { present: () => {} } })
    cleanups.push(() => m.setForeground(false))
    await m.start()
    m.pair({ url: srv.url(), host: '127.0.0.1', code: srv.store.createCode().code })
    await until(() => m.getSnapshot().conn, (conn: ConnState) => conn.kind === 'connected')
    await new Promise((done) => setTimeout(done, 200))
    expect(m.serverSupports('notify')).toBe(false)
    expect(events.filter((event) => event.kind === 'server_error' || event.kind === 'list_failed')).toEqual([])
    expect(notify.getSnapshot().hostSync).toBe('pending')
  })
})

/** 가짜 연결 — 시점을 시험이 정한다. */
function fakeConnection(input: { supports?: boolean } = {}) {
  const listeners = new Set<(event: SessionEvent) => void>()
  const snapshotListeners = new Set<() => void>()
  const sent: Record<string, unknown>[] = []
  let snapshot: { conn: ConnState; info: { url: string } | null } = { conn: { kind: 'connected', since: 0, lastAliveAt: 0 }, info: { url: 'wss://mac/ws' } }
  const connection: NotifyConnection = {
    onSession: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    liveAttempt: () => null,
    send: (message) => {
      sent.push(message)
      return true
    },
    serverSupports: () => input.supports ?? true,
    subscribe: (listener) => {
      snapshotListeners.add(listener)
      return () => snapshotListeners.delete(listener)
    },
    getSnapshot: () => snapshot,
  }
  return {
    connection,
    sent,
    live: () => listeners.forEach((listener) => listener({ kind: 'live', attempt: 1, reason: 'connect' })),
    deliver: (message: NotifyMessage) => listeners.forEach((listener) => listener({ kind: 'notify', attempt: 1, message })),
    setConn: (conn: ConnState) => {
      snapshot = { ...snapshot, conn }
      snapshotListeners.forEach((listener) => listener())
    },
  }
}

const wire = (id: string) => ({ id, kind: 'completed' as const, wait: null, at: 1, channel: 'w1:p1', worktree: 'wt-a', title: '작업 A' })

describe('폰 알림 상태 — 가짜 연결', () => {
  it('C6 장면 4 — 같은 id 는 두 번 울리지 않는다(실시간 뒤 다시 보내기 겹침)', () => {
    const fake = fakeConnection()
    const shown: NotifyContent[] = []
    new NotifyStore({ connection: fake.connection, file: new MemoryStore<NotifyLedger>(), presenter: { present: (content) => shown.push(content) } })
    fake.deliver({ type: 'notify', epoch: 'e', seq: 1, event: wire('a') })
    fake.deliver({ type: 'notify', epoch: 'e', seq: 1, event: wire('a') })
    fake.deliver({ type: 'notify.replay', epoch: 'e', seq: 2, events: [wire('a'), wire('b')] })
    expect(shown.map((content) => content.title)).toEqual(['wt-a · 작업 A', 'wt-a · 작업 A'])
    fake.deliver({ type: 'notify.replay', epoch: 'e', seq: 2, events: [wire('a'), wire('b')] })
    expect(shown).toHaveLength(2)
  })

  it('재인증 때 그 호스트의 워터마크로 구독하고 필터를 먼저 맞춘다', () => {
    const fake = fakeConnection()
    new NotifyStore({ connection: fake.connection, file: new MemoryStore<NotifyLedger>(), presenter: { present: () => {} } })
    fake.live()
    fake.deliver({ type: 'notify', epoch: 'e', seq: 4, event: wire('a') })
    fake.live()
    expect(fake.sent).toEqual([
      { type: 'notify.filter', awayOnly: true, inputOnly: false },
      { type: 'notify.subscribe', since: null },
      { type: 'notify.filter', awayOnly: true, inputOnly: false },
      { type: 'notify.subscribe', since: { epoch: 'e', seq: 4 } },
    ])
  })

  it('옛 맥이면 아무것도 보내지 않는다', () => {
    const fake = fakeConnection({ supports: false })
    const store = new NotifyStore({ connection: fake.connection, file: new MemoryStore<NotifyLedger>(), presenter: { present: () => {} } })
    fake.live()
    store.setPrefs({ inputOnly: true })
    expect(fake.sent).toEqual([])
  })

  it('소리·배지는 맥에 보내지 않고 채널만 바꾼다', () => {
    const fake = fakeConnection()
    const shown: NotifyContent[] = []
    const store = new NotifyStore({ connection: fake.connection, file: new MemoryStore<NotifyLedger>(), presenter: { present: (content) => shown.push(content) } })
    store.setPrefs({ sound: false, badge: false })
    expect(fake.sent).toEqual([])
    fake.deliver({ type: 'notify', epoch: 'e', seq: 1, event: wire('a') })
    expect(shown[0]?.channelId).toBe('corral-silent')
  })

  it('C9 맥 저장 실패 → hostSync failed(설정 화면 한 줄)', () => {
    const fake = fakeConnection()
    const store = new NotifyStore({ connection: fake.connection, file: new MemoryStore<NotifyLedger>(), presenter: { present: () => {} } })
    fake.deliver({ type: 'notify.filter', ok: false, awayOnly: true, inputOnly: false })
    expect(store.getSnapshot().hostSync).toBe('failed')
  })

  it('C9 페어링 해제 → 폰 알림 설정·워터마크·울린 기록을 지운다(권한을 물었다는 기록은 남긴다)', () => {
    const fake = fakeConnection()
    const file = new MemoryStore<NotifyLedger>()
    const store = new NotifyStore({ connection: fake.connection, file, presenter: { present: () => {} } })
    store.setPrefs({ awayOnly: false, sound: false })
    store.markPermissionAsked()
    fake.deliver({ type: 'notify', epoch: 'e', seq: 1, event: wire('a') })
    fake.setConn({ kind: 'unpairing', reason: 'user' })
    fake.setConn({ kind: 'unpaired', reason: 'user' })
    expect(store.getSnapshot().prefs).toEqual({ awayOnly: true, inputOnly: false, sound: true, badge: true })
    expect(file.data).toEqual({ v: 1, prefs: { awayOnly: true, inputOnly: false, sound: true, badge: true }, permissionAsked: true, watermarks: {}, seen: [] })
  })

  it('앱 재시작 — 저장된 설정·워터마크·울린 기록을 다시 읽는다', () => {
    const fake = fakeConnection()
    const file = new MemoryStore<NotifyLedger>()
    const first = new NotifyStore({ connection: fake.connection, file, presenter: { present: () => {} } })
    first.setPrefs({ inputOnly: true })
    fake.deliver({ type: 'notify', epoch: 'e', seq: 3, event: wire('a') })
    const again = fakeConnection()
    const shown: NotifyContent[] = []
    const second = new NotifyStore({ connection: again.connection, file, presenter: { present: (content) => shown.push(content) } })
    expect(second.getSnapshot().prefs.inputOnly).toBe(true)
    again.deliver({ type: 'notify.replay', epoch: 'e', seq: 3, events: [wire('a')] })
    expect(shown).toEqual([])
    again.live()
    expect(again.sent[1]).toEqual({ type: 'notify.subscribe', since: { epoch: 'e', seq: 3 } })
  })
})
