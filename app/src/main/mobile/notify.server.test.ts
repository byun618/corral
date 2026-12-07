// LIFE-855 C5 — 서버→폰 `notify` 는 인증된 연결에만, 기기별 필터를 그 기기 값으로. 실제 loopback 서버 + 실제 페어링.
// C9 — 기기 필터 영속(옛 등록부 = 기본값 · 쓰기 실패가 등록을 깨지 않음 · 해지 시 삭제).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { DEFAULT_PHONE_FILTER, type PhoneNotifyDecision } from '../../shared/phone-notify.js'
import { NotifyHub, type AwayState } from './notify.js'
import { PairingStore } from './pairing.js'
import { CLOSE, PROTOCOL_VERSION } from './protocol.js'
import { MobileServer } from './server.js'

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function tempDir(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'l855n-'))
  cleanups.push(() => {
    fs.chmodSync(root, 0o700)
    const mobile = path.join(root, 'mobile')
    if (fs.existsSync(mobile)) fs.chmodSync(mobile, 0o700)
    fs.rmSync(root, { recursive: true, force: true })
  })
  return path.join(root, 'mobile')
}

async function setup(input: { away?: () => AwayState } = {}) {
  const dir = tempDir()
  const store = new PairingStore({ dir })
  store.load()
  const hub = new NotifyHub({
    filterOf: (device) => store.notifyFilter(device),
    saveFilter: ({ device, filter }) => store.setNotifyFilter({ id: device, filter }),
    away: input.away ?? (() => 'idle'),
    log: () => {},
    epoch: 'epoch-s',
  })
  const server = new MobileServer({ pairing: store, appVersion: '0.0.0-test', macName: () => '시험 맥', log: () => {}, onChange: () => {}, notify: hub })
  const port = await server.start()
  cleanups.push(() => server.stop())
  return { store, hub, server, port, dir }
}

type Client = { ws: WebSocket; frames: Record<string, unknown>[]; next: (type: string) => Promise<Record<string, unknown>>; closed: Promise<number> }

function connect(port: number): Promise<Client> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`)
    const frames: Record<string, unknown>[] = []
    const waiters: { type: string; done: (value: Record<string, unknown>) => void }[] = []
    ws.on('message', (data) => {
      const parsed: Record<string, unknown> = JSON.parse(data.toString())
      frames.push(parsed)
      for (const waiter of [...waiters]) {
        if (waiter.type !== parsed.type) continue
        waiters.splice(waiters.indexOf(waiter), 1)
        waiter.done(parsed)
        break
      }
    })
    const closed = new Promise<number>((done) => ws.on('close', (code) => done(code)))
    const next = (type: string): Promise<Record<string, unknown>> => new Promise((done) => waiters.push({ type, done }))
    ws.once('open', () => resolve({ ws, frames, next, closed }))
    ws.once('error', reject)
    cleanups.push(() => ws.terminate())
  })
}

async function pairDevice(input: { port: number; store: PairingStore; name: string }): Promise<{ client: Client; id: string; token: string }> {
  const { code } = input.store.createCode()
  const client = await connect(input.port)
  const paired = client.next('paired')
  client.ws.send(JSON.stringify({ type: 'pair', protocol: PROTOCOL_VERSION, code, name: input.name }))
  const reply = await paired
  const device = reply.device
  if (typeof reply.token !== 'string' || typeof device !== 'object' || device === null || !('id' in device) || typeof device.id !== 'string') throw new Error('paired 모양')
  return { client, id: device.id, token: reply.token }
}

async function subscribe(client: Client, since: { epoch: string; seq: number } | null = null): Promise<Record<string, unknown>> {
  const replay = client.next('notify.replay')
  client.ws.send(JSON.stringify({ type: 'notify.subscribe', since }))
  return replay
}

async function setFilter(client: Client, filter: { awayOnly: boolean; inputOnly: boolean }): Promise<Record<string, unknown>> {
  const reply = client.next('notify.filter')
  client.ws.send(JSON.stringify({ type: 'notify.filter', ...filter }))
  return reply
}

function decision(id: string, extra: Partial<PhoneNotifyDecision> = {}): PhoneNotifyDecision {
  return { id, kind: 'completed', wait: null, at: 1000, decision: 'surface', channel: 'w1:p1', worktree: 'wt-a', title: '작업 A', ...extra }
}

/** 지금까지 들어온 프레임을 한 바퀴 비운다 — 「안 왔다」 를 보려면 뒤에 확실히 오는 프레임(pong)을 기다린다. */
async function flush(client: Client): Promise<void> {
  const pong = client.next('pong')
  client.ws.send(JSON.stringify({ type: 'ping', id: 'flush' }))
  await pong
}

/** 프레임 안 사건 id — 모양이 틀리면 null. */
function idOf(value: unknown): string | null {
  return typeof value === 'object' && value !== null && 'id' in value && typeof value.id === 'string' ? value.id : null
}

const notifyIds = (client: Client): (string | null)[] => client.frames.filter((frame) => frame.type === 'notify').map((frame) => idOf(frame.event))
const replayIds = (frame: Record<string, unknown>): (string | null)[] =>
  Array.isArray(frame.events) ? frame.events.map((entry: unknown) => (typeof entry === 'object' && entry !== null && 'event' in entry ? idOf(entry.event) : null)) : []

describe('C5 전송 — 인증된 연결에만', () => {
  it('인증 전 notify.subscribe → not_authenticated 로 닫힘, 사건 0', async () => {
    const { port, hub } = await setup()
    const client = await connect(port)
    client.ws.send(JSON.stringify({ type: 'notify.subscribe', since: null }))
    expect(await client.closed).toBe(CLOSE.unauthorized)
    hub.publish(decision('completed:w1:p1:1'))
    expect(client.frames.map((frame) => frame.type)).toEqual(['error'])
    expect(client.frames[0]?.code).toBe('not_authenticated')
  })

  it('인증 전 notify.filter → not_authenticated', async () => {
    const { port } = await setup()
    const client = await connect(port)
    client.ws.send(JSON.stringify({ type: 'notify.filter', awayOnly: false, inputOnly: false }))
    expect(await client.closed).toBe(CLOSE.unauthorized)
  })

  it('인증된 기기 — 사건 페이로드에 id·kind·wait·at·channel·문구', async () => {
    const { port, store, hub } = await setup()
    const { client } = await pairDevice({ port, store, name: '폰 1' })
    await subscribe(client)
    const frame = client.next('notify')
    hub.publish(decision('input:w1:p2:5', { kind: 'input', wait: 'question', at: 5, channel: 'retained:w1:p2', worktree: 'wt-b', title: '작업 B' }))
    expect(await frame).toEqual({ type: 'notify', epoch: 'epoch-s', seq: 1, event: { id: 'input:w1:p2:5', kind: 'input', wait: 'question', at: 5, channel: 'retained:w1:p2', worktree: 'wt-b', title: '작업 B' } })
  })

  it('구독하지 않은 인증 연결엔 가지 않는다', async () => {
    const { port, store, hub } = await setup()
    const { client } = await pairDevice({ port, store, name: '폰 1' })
    hub.publish(decision('completed:w1:p1:1'))
    await flush(client)
    expect(notifyIds(client)).toEqual([])
  })

  it('해지된 기기 — 연결이 닫히고 그 뒤 사건 0', async () => {
    const { port, store, hub, server } = await setup()
    const { client, id } = await pairDevice({ port, store, name: '폰 1' })
    await subscribe(client)
    store.revoke(id)
    // 연결 닫기 전 틈 — 보내기 직전 확인이 막는다.
    hub.publish(decision('completed:w1:p1:1'))
    expect(await client.closed).toBe(CLOSE.revoked)
    server.disconnectDevice(id)
    hub.publish(decision('completed:w1:p1:2'))
    expect(notifyIds(client)).toEqual([])
  })

  it('다른 기기 필터 값으로 새지 않는다 — 두 기기가 각자 값으로 받는다', async () => {
    const { port, store, hub } = await setup({ away: () => 'active' })
    const one = await pairDevice({ port, store, name: '폰 1' })
    const two = await pairDevice({ port, store, name: '폰 2' })
    expect((await setFilter(one.client, { awayOnly: false, inputOnly: true })).ok).toBe(true)
    expect((await setFilter(two.client, { awayOnly: false, inputOnly: false })).ok).toBe(true)
    await subscribe(one.client)
    await subscribe(two.client)
    hub.publish(decision('completed:w1:p1:1'))
    hub.publish(decision('input:w1:p1:2', { kind: 'input', wait: 'permission' }))
    await flush(one.client)
    await flush(two.client)
    expect(notifyIds(one.client)).toEqual(['input:w1:p1:2'])
    expect(notifyIds(two.client)).toEqual(['completed:w1:p1:1', 'input:w1:p1:2'])
  })

  it('같은 기기 재구독 — 이전 구독은 끊겨 두 번 오지 않는다', async () => {
    const { port, store, hub } = await setup()
    const { client } = await pairDevice({ port, store, name: '폰 1' })
    await subscribe(client)
    await subscribe(client)
    hub.publish(decision('completed:w1:p1:1'))
    await flush(client)
    expect(notifyIds(client)).toEqual(['completed:w1:p1:1'])
  })

  it('재접속 — 끊긴 사이 사건을 새 연결의 replay 로', async () => {
    const { port, store, hub } = await setup()
    const first = await pairDevice({ port, store, name: '폰 1' })
    const replay = await subscribe(first.client)
    first.client.ws.close()
    await first.client.closed
    hub.publish(decision('completed:w1:p1:9'))
    const again = await connect(port)
    const hello = again.next('hello')
    again.ws.send(JSON.stringify({ type: 'hello', protocol: PROTOCOL_VERSION, token: first.token }))
    await hello
    const missed = await subscribe(again, { epoch: String(replay.epoch), seq: Number(replay.seq) })
    expect(replayIds(missed)).toEqual(['completed:w1:p1:9'])
  })

  it('모양이 틀린 notify.* — 인증 뒤면 bad_message, 연결 유지', async () => {
    const { port, store } = await setup()
    const { client } = await pairDevice({ port, store, name: '폰 1' })
    const error = client.next('error')
    client.ws.send(JSON.stringify({ type: 'notify.filter', awayOnly: 'yes', inputOnly: false }))
    expect((await error).code).toBe('bad_message')
    const error2 = client.next('error')
    client.ws.send(JSON.stringify({ type: 'notify.subscribe', since: { epoch: 'e', seq: -1 } }))
    expect((await error2).code).toBe('bad_message')
    await flush(client)
  })
})

describe('C9 기기 필터 영속', () => {
  it('옛 등록부(notify 칸 없음)를 읽으면 기본값 — 기존 기기 인증은 그대로', async () => {
    const dir = tempDir()
    const first = new PairingStore({ dir })
    first.load()
    const { code } = first.createCode()
    const paired = first.pair({ code, name: '옛 폰' })
    if (!paired.ok) throw new Error('pair 실패')
    // 옛 형식 그대로 — notify 칸이 없다.
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'devices.json'), 'utf8'))
    expect(raw.devices[0].notify).toBeUndefined()
    const reread = new PairingStore({ dir })
    reread.load()
    expect(reread.notifyFilter(paired.device.id)).toEqual(DEFAULT_PHONE_FILTER)
    expect(DEFAULT_PHONE_FILTER).toEqual({ awayOnly: true, inputOnly: false })
    expect(reread.authenticate(paired.token)?.id).toBe(paired.device.id)
  })

  it('저장한 값은 다시 읽어도 그대로 — 다른 칸(이름·토큰)은 안 바뀐다, 접속 기록(touch)도 값을 지우지 않는다', () => {
    const dir = tempDir()
    const store = new PairingStore({ dir })
    store.load()
    const { code } = store.createCode()
    const paired = store.pair({ code, name: '폰 1' })
    if (!paired.ok) throw new Error('pair 실패')
    expect(store.setNotifyFilter({ id: paired.device.id, filter: { awayOnly: false, inputOnly: true } })).toBe(true)
    store.touch(paired.device.id)
    const reread = new PairingStore({ dir })
    reread.load()
    expect(reread.notifyFilter(paired.device.id)).toEqual({ awayOnly: false, inputOnly: true })
    expect(reread.authenticate(paired.token)?.name).toBe('폰 1')
  })

  it('깨진 notify 칸은 기본값 — 기기 행은 살아 있다', () => {
    const dir = tempDir()
    fs.mkdirSync(dir, { recursive: true })
    const hash = 'a'.repeat(64)
    fs.writeFileSync(path.join(dir, 'devices.json'), JSON.stringify({ version: 1, devices: [{ id: 'd1', name: '폰', tokenHash: hash, pairedAt: 1, lastSeenAt: null, notify: { awayOnly: 'no' } }] }))
    const store = new PairingStore({ dir })
    store.load()
    expect(store.list().map((device) => device.id)).toEqual(['d1'])
    expect(store.notifyFilter('d1')).toEqual(DEFAULT_PHONE_FILTER)
  })

  it('쓰기 실패 — false, 기존 등록(메모리·파일) 그대로', () => {
    const dir = tempDir()
    const store = new PairingStore({ dir })
    store.load()
    const { code } = store.createCode()
    const paired = store.pair({ code, name: '폰 1' })
    if (!paired.ok) throw new Error('pair 실패')
    const before = fs.readFileSync(path.join(dir, 'devices.json'), 'utf8')
    fs.chmodSync(dir, 0o500)
    expect(store.setNotifyFilter({ id: paired.device.id, filter: { awayOnly: false, inputOnly: true } })).toBe(false)
    fs.chmodSync(dir, 0o700)
    expect(store.notifyFilter(paired.device.id)).toEqual(DEFAULT_PHONE_FILTER)
    expect(fs.readFileSync(path.join(dir, 'devices.json'), 'utf8')).toBe(before)
    expect(store.authenticate(paired.token)?.id).toBe(paired.device.id)
    const reread = new PairingStore({ dir })
    reread.load()
    expect(reread.authenticate(paired.token)?.id).toBe(paired.device.id)
  })

  it('같은 값이면 쓰지 않는다 — 쓸 수 없는 폴더에서도 ok(true), 파일 그대로', () => {
    const dir = tempDir()
    const store = new PairingStore({ dir })
    store.load()
    const paired = store.pair({ code: store.createCode().code, name: '폰 1' })
    if (!paired.ok) throw new Error('pair 실패')
    const before = fs.readFileSync(path.join(dir, 'devices.json'), 'utf8')
    fs.chmodSync(dir, 0o500)
    // 칸 없음(기본값)과 같은 값 · 저장한 뒤 같은 값 둘 다.
    expect(store.setNotifyFilter({ id: paired.device.id, filter: { awayOnly: true, inputOnly: false } })).toBe(true)
    fs.chmodSync(dir, 0o700)
    expect(fs.readFileSync(path.join(dir, 'devices.json'), 'utf8')).toBe(before)
    expect(store.setNotifyFilter({ id: paired.device.id, filter: { awayOnly: false, inputOnly: true } })).toBe(true)
    const saved = fs.readFileSync(path.join(dir, 'devices.json'), 'utf8')
    fs.chmodSync(dir, 0o500)
    expect(store.setNotifyFilter({ id: paired.device.id, filter: { awayOnly: false, inputOnly: true } })).toBe(true)
    fs.chmodSync(dir, 0o700)
    expect(fs.readFileSync(path.join(dir, 'devices.json'), 'utf8')).toBe(saved)
  })

  it('같은 값이면 쓰기 실패 폴더에서도 서버 응답 ok:true', async () => {
    const { port, store, dir } = await setup()
    const { client } = await pairDevice({ port, store, name: '폰 1' })
    fs.chmodSync(dir, 0o500)
    const reply = await setFilter(client, { awayOnly: true, inputOnly: false })
    fs.chmodSync(dir, 0o700)
    expect(reply).toEqual({ type: 'notify.filter', ok: true, awayOnly: true, inputOnly: false })
  })

  it('쓰기 실패 — 서버 응답 ok:false 와 이전 값', async () => {
    const { port, store, dir } = await setup()
    const { client } = await pairDevice({ port, store, name: '폰 1' })
    fs.chmodSync(dir, 0o500)
    const reply = await setFilter(client, { awayOnly: false, inputOnly: true })
    fs.chmodSync(dir, 0o700)
    expect(reply).toEqual({ type: 'notify.filter', ok: false, awayOnly: true, inputOnly: false })
  })

  it('해지 — 그 기기 값도 지워진다(행과 함께), 다른 기기 값은 그대로', () => {
    const dir = tempDir()
    const store = new PairingStore({ dir })
    store.load()
    const one = store.pair({ code: store.createCode().code, name: '폰 1' })
    const two = store.pair({ code: store.createCode().code, name: '폰 2' })
    if (!one.ok || !two.ok) throw new Error('pair 실패')
    store.setNotifyFilter({ id: one.device.id, filter: { awayOnly: false, inputOnly: true } })
    store.setNotifyFilter({ id: two.device.id, filter: { awayOnly: false, inputOnly: false } })
    expect(store.revoke(one.device.id)).toBe(true)
    const raw = fs.readFileSync(path.join(dir, 'devices.json'), 'utf8')
    expect(raw).not.toContain(one.device.id)
    expect(store.notifyFilter(one.device.id)).toEqual(DEFAULT_PHONE_FILTER)
    expect(store.notifyFilter(two.device.id)).toEqual({ awayOnly: false, inputOnly: false })
    expect(store.setNotifyFilter({ id: one.device.id, filter: { awayOnly: false, inputOnly: false } })).toBe(false)
  })
})
