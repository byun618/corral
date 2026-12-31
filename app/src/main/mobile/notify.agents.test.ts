// 폰 에이전트 알림 — 연결별 거름 (CORR-75 · 묶음 D4). 에이전트 사건(`requires:'agents'`)은 그 이름을 `client.accepts` 에 실은 연결에만 — 실시간·다시 보내기 둘 다.
//   P1 accepts 폰 실시간 1 · since 로 다시 구독하면 notify.replay 에 포함
//   P2 accepts 없는 폰 실시간 0 · 다시 보내기 0 · 같은 때 레포 사건은 받는다
//   P3 accepts 모양 틀림(문자열·객체·숫자 섞임·모르는 이름만) → 빈 목록 — 연결·레포 사건 정상
//   P5 기기 필터 inputOnly·awayOnly 가 에이전트 사건에도 · 걸러진 것은 그 기기 다시 보내기에서 빠진다
//   P6 pair 로 막 붙은 같은 연결(재접속 전)에서 pair.client.accepts 로 받는다
// 허브 단위(가짜 sink)와 실제 loopback 서버 + 실제 페어링(hello·pair 모양 그대로) 둘 다.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { isRecord } from '../../shared/json.js'
import type { PhoneAccept, PhoneNotifyDecision } from '../../shared/phone-notify.js'
import { NotifyHub, readClientAccepts, type AwayState } from './notify.js'
import { PairingStore } from './pairing.js'
import { PROTOCOL_VERSION } from './protocol.js'
import { MobileServer } from './server.js'

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const repoEvent = (id: string): PhoneNotifyDecision => ({ id, kind: 'input', wait: 'question', at: 1, decision: 'surface', channel: 'p-repo', worktree: 'wt-a', title: '레포 작업' })
const agentEvent = (id: string, extra: Partial<PhoneNotifyDecision> = {}): PhoneNotifyDecision => ({ id, kind: 'input', wait: 'question', at: 2, decision: 'surface', channel: 'p-agent', worktree: '비서', title: '자리 고르기', requires: 'agents', ...extra })

describe('readClientAccepts (P3)', () => {
  it.each([
    ['없음', undefined, []],
    ['client 가 문자열', 'corral-mobile', []],
    ['accepts 없음', { name: 'x', version: '1' }, []],
    ['accepts 문자열', { accepts: 'agents' }, []],
    ['accepts 객체', { accepts: { agents: true } }, []],
    ['숫자 섞임', { accepts: ['agents', 5] }, []],
    ['모르는 이름만', { accepts: ['future', 'Agents'] }, []],
    ['상한 넘음', { accepts: Array.from({ length: 33 }, () => 'agents') }, []],
    ['아는 이름', { accepts: ['agents'] }, ['agents']],
    ['모르는 이름 섞임', { accepts: ['future', 'agents', 'agents'] }, ['agents']],
  ])('%s', (_, client, expected) => {
    expect([...readClientAccepts(client)]).toEqual(expected)
  })
})

function hub(input: { away?: () => AwayState; filters?: Record<string, { awayOnly: boolean; inputOnly: boolean }> } = {}) {
  const logs: { tag: string; fields?: Record<string, unknown> }[] = []
  const made = new NotifyHub({ filterOf: (device) => input.filters?.[device] ?? { awayOnly: false, inputOnly: false }, saveFilter: () => true, away: input.away ?? (() => 'idle'), log: (tag, fields) => logs.push({ tag, fields }), epoch: 'e1' })
  return { hub: made, logs }
}

function sink() {
  const got: { type: string; event?: { id: string }; events?: { event: { id: string } }[] }[] = []
  return { got, send: (text: string) => void got.push(JSON.parse(text)), ids: () => got.flatMap((message) => (message.type === 'notify' ? [message.event!.id] : message.type === 'notify.replay' ? message.events!.map((entry) => entry.event.id) : [])) }
}

describe('NotifyHub 연결별 거름 (P1·P2·P5 — 허브 단위)', () => {
  it('P1·P2 실시간 — 에이전트 사건은 accepts 연결만, 레포 사건은 둘 다 · 폰 사건 칸에 requires 없음', () => {
    const { hub: h, logs } = hub()
    const fresh = sink()
    const old = sink()
    h.subscribe({ device: 'new', since: null, accepts: new Set<PhoneAccept>(['agents']), sink: fresh.send })
    h.subscribe({ device: 'old', since: null, sink: old.send })
    expect(h.publish(agentEvent('a1'))).toBe(1)
    expect(h.publish(repoEvent('r1'))).toBe(2)
    expect(fresh.ids()).toEqual(['a1', 'r1'])
    expect(old.ids()).toEqual(['r1'])
    const sent = fresh.got.find((message) => message.type === 'notify' && message.event?.id === 'a1')
    expect(sent?.event).toEqual({ id: 'a1', kind: 'input', wait: 'question', at: 2, channel: 'p-agent', worktree: '비서', title: '자리 고르기' })
    expect(logs.filter((entry) => entry.tag === 'mobile.notify').map((entry) => entry.fields?.devices)).toEqual([1, 2])
  })

  it('P1·P2 다시 보내기 — since 로 다시 구독: accepts 연결은 에이전트 사건 포함, 없는 연결은 레포만', () => {
    const { hub: h } = hub()
    h.publish(repoEvent('r0'))
    h.publish(agentEvent('a1'))
    h.publish(repoEvent('r1'))
    const fresh = sink()
    const old = sink()
    h.subscribe({ device: 'new', since: { epoch: 'e1', seq: 0 }, accepts: new Set<PhoneAccept>(['agents']), sink: fresh.send })
    h.subscribe({ device: 'old', since: { epoch: 'e1', seq: 0 }, accepts: new Set(), sink: old.send })
    expect(fresh.ids()).toEqual(['r0', 'a1', 'r1'])
    expect(old.ids()).toEqual(['r0', 'r1'])
  })

  it('P5 inputOnly — 에이전트 사건(입력 필요)은 통과 · awayOnly + 맥 사용 중 → 걸러지고 그 기기 다시 보내기에서도 빠진다', () => {
    let away: AwayState = 'active'
    const { hub: h } = hub({ away: () => away, filters: { input: { awayOnly: false, inputOnly: true }, away: { awayOnly: true, inputOnly: false } } })
    const input = sink()
    const awayPhone = sink()
    h.subscribe({ device: 'input', since: null, accepts: new Set<PhoneAccept>(['agents']), sink: input.send })
    const stop = h.subscribe({ device: 'away', since: null, accepts: new Set<PhoneAccept>(['agents']), sink: awayPhone.send })
    h.publish(agentEvent('a1'))
    expect(input.ids()).toEqual(['a1'])
    expect(awayPhone.ids()).toEqual([])
    expect(h.filteredCount('away')).toBe(1)
    stop()
    away = 'idle'
    const again = sink()
    h.subscribe({ device: 'away', since: { epoch: 'e1', seq: 0 }, accepts: new Set<PhoneAccept>(['agents']), sink: again.send })
    expect(again.ids()).toEqual([])
  })

  it('P5 대조 — 끊긴 동안 난 에이전트 사건은 다시 보내기 때 그 순간 기기 값으로(자리 비움이면 간다)', () => {
    const { hub: h } = hub({ away: () => 'idle', filters: { away: { awayOnly: true, inputOnly: false } } })
    h.publish(agentEvent('a1'))
    const again = sink()
    h.subscribe({ device: 'away', since: { epoch: 'e1', seq: 0 }, accepts: new Set<PhoneAccept>(['agents']), sink: again.send })
    expect(again.ids()).toEqual(['a1'])
  })

  it('따르지 않는 사유(disabled·kind_off)의 에이전트 결정 → 버퍼에도 없음', () => {
    const { hub: h } = hub()
    expect(h.publish(agentEvent('a1', { decision: 'disabled' }))).toBe(0)
    expect(h.publish(agentEvent('a2', { decision: 'kind_off' }))).toBe(0)
    const again = sink()
    h.subscribe({ device: 'new', since: { epoch: 'e1', seq: 0 }, accepts: new Set<PhoneAccept>(['agents']), sink: again.send })
    expect(again.ids()).toEqual([])
  })
})

// --- 실제 loopback 서버 ---------------------------------------------------------------------------

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c75n-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const store = new PairingStore({ dir: path.join(dir, 'mobile') })
  store.load()
  const logs: { tag: string; fields?: Record<string, unknown> }[] = []
  const h = new NotifyHub({ filterOf: (device) => store.notifyFilter(device), saveFilter: ({ device, filter }) => store.setNotifyFilter({ id: device, filter }), away: () => 'idle', log: () => {}, epoch: 'e-s' })
  const server = new MobileServer({ pairing: store, appVersion: '0.0.0-test', macName: () => '시험 맥', log: (tag, fields) => logs.push({ tag, fields }), onChange: () => {}, notify: h })
  const port = await server.start()
  cleanups.push(() => server.stop())
  return { store, hub: h, port, logs }
}

type Client = { ws: WebSocket; frames: Record<string, unknown>[]; next: (type: string) => Promise<Record<string, unknown>> }

function connect(port: number): Promise<Client> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`)
    const frames: Record<string, unknown>[] = []
    const waiters: { type: string; done: (value: Record<string, unknown>) => void }[] = []
    ws.on('message', (data) => {
      const parsed: Record<string, unknown> = JSON.parse(data.toString())
      frames.push(parsed)
      const waiter = waiters.find((one) => one.type === parsed.type)
      if (waiter === undefined) return
      waiters.splice(waiters.indexOf(waiter), 1)
      waiter.done(parsed)
    })
    const next = (type: string): Promise<Record<string, unknown>> => new Promise((done) => waiters.push({ type, done }))
    ws.once('open', () => resolve({ ws, frames, next }))
    ws.once('error', reject)
    cleanups.push(() => ws.terminate())
  })
}

/** 페어링 — `client` 를 주면 pair 에 싣는다(P6). 그 연결을 그대로 돌려준다(폰처럼). */
async function pair(input: { port: number; store: PairingStore; client?: unknown }): Promise<{ client: Client; token: string }> {
  const { code } = input.store.createCode()
  const client = await connect(input.port)
  const paired = client.next('paired')
  client.ws.send(JSON.stringify({ type: 'pair', protocol: PROTOCOL_VERSION, code, name: '시험 폰', ...(input.client === undefined ? {} : { client: input.client }) }))
  const reply = await paired
  if (typeof reply.token !== 'string') throw new Error('paired')
  return { client, token: reply.token }
}

async function hello(input: { port: number; token: string; client?: unknown }): Promise<Client> {
  const client = await connect(input.port)
  const ok = client.next('hello')
  client.ws.send(JSON.stringify({ type: 'hello', protocol: PROTOCOL_VERSION, token: input.token, ...(input.client === undefined ? {} : { client: input.client }) }))
  await ok
  return client
}

async function subscribe(client: Client, since: { epoch: string; seq: number } | null = null): Promise<Record<string, unknown>> {
  const replay = client.next('notify.replay')
  client.ws.send(JSON.stringify({ type: 'notify.filter', awayOnly: false, inputOnly: false }))
  client.ws.send(JSON.stringify({ type: 'notify.subscribe', since }))
  return replay
}

/** 사건 칸의 `id` — 모양이 아니면 null. */
const eventId = (event: unknown): string | null => (isRecord(event) && typeof event.id === 'string' ? event.id : null)
const notifyIds = (client: Client): string[] => client.frames.flatMap((frame) => (frame.type === 'notify' ? (eventId(frame.event) ?? []) : []))
const replayIds = (frame: Record<string, unknown>): string[] => (Array.isArray(frame.events) ? frame.events.flatMap((entry: unknown) => (isRecord(entry) ? (eventId(entry.event) ?? []) : [])) : [])
const settle = () => new Promise((done) => setTimeout(done, 50))

describe('실제 서버 — hello·pair 의 client.accepts (P1·P2·P3·P6)', () => {
  it('hello: accepts 폰은 에이전트 사건을 받고, 칸 없는 폰·모양 틀린 폰은 레포 사건만 · 연결은 정상', async () => {
    // 등록 상한(5대)이 있어 모양마다 맥을 따로 띄운다 — 맥마다 accepts 폰 하나 + 그 모양의 폰 하나.
    const shapes: Array<[string, unknown]> = [
      ['none', { name: 'corral-mobile', version: '0.15.0' }],
      ['string', { name: 'x', version: '1', accepts: 'agents' }],
      ['mixed', { name: 'x', version: '1', accepts: ['agents', 1] }],
      ['unknown', { name: 'x', version: '1', accepts: ['future'] }],
      ['object', 'corral-mobile'],
      ['absent', undefined],
    ]
    const got: Record<string, unknown> = {}
    for (const [label, shape] of shapes) {
      const mac = await setup()
      const join = async (client: unknown) => {
        const { token, client: pairing } = await pair({ port: mac.port, store: mac.store })
        pairing.ws.close()
        const connected = await hello({ port: mac.port, token, client })
        await subscribe(connected)
        return connected
      }
      const fresh = await join({ name: 'corral-mobile', version: '0.16.0', accepts: ['agents'] })
      const other = await join(shape)
      mac.hub.publish(agentEvent('a1'))
      mac.hub.publish(repoEvent('r1'))
      await settle()
      got[label] = {
        live: [notifyIds(fresh), notifyIds(other)],
        replay: [replayIds(await subscribe(fresh, { epoch: 'e-s', seq: 0 })), replayIds(await subscribe(other, { epoch: 'e-s', seq: 0 }))],
        accepts: mac.logs.filter((entry) => entry.tag === 'mobile.hello').map((entry) => entry.fields?.accepts),
        errors: [...fresh.frames, ...other.frames].filter((frame) => frame.type === 'error'),
      }
    }
    const expected = { live: [['a1', 'r1'], ['r1']], replay: [['a1', 'r1'], ['r1']], accepts: [['agents'], []], errors: [] }
    expect(got).toEqual(Object.fromEntries(shapes.map(([label]) => [label, expected])))
  }, 20_000)

  it('P6 pair.client.accepts — 페어링한 그 연결(재접속 전)에서 실시간·다시 보내기로 받는다 · client 없는 pair 연결은 레포만', async () => {
    const mac = await setup()
    const fresh = await pair({ port: mac.port, store: mac.store, client: { name: 'corral-mobile', version: '0.16.0', accepts: ['agents'] } })
    const old = await pair({ port: mac.port, store: mac.store })
    await subscribe(fresh.client)
    await subscribe(old.client)
    mac.hub.publish(agentEvent('a1'))
    mac.hub.publish(repoEvent('r1'))
    await settle()
    expect(notifyIds(fresh.client)).toEqual(['a1', 'r1'])
    expect(notifyIds(old.client)).toEqual(['r1'])
    expect(replayIds(await subscribe(fresh.client, { epoch: 'e-s', seq: 0 }))).toEqual(['a1', 'r1'])
    expect(replayIds(await subscribe(old.client, { epoch: 'e-s', seq: 0 }))).toEqual(['r1'])
    expect(mac.logs.filter((entry) => entry.tag === 'mobile.paired').map((entry) => entry.fields?.accepts)).toEqual([['agents'], []])
  })

  it('P6 paired 응답 모양은 client 를 실었든 안 실었든 같다', async () => {
    const mac = await setup()
    const shape = (frames: Record<string, unknown>[]) => {
      const paired = frames.find((frame) => frame.type === 'paired')!
      return { ...paired, token: typeof paired.token, device: isRecord(paired.device) ? Object.keys(paired.device).sort() : null }
    }
    const fresh = await pair({ port: mac.port, store: mac.store, client: { name: 'corral-mobile', version: '0.16.0', accepts: ['agents'] } })
    const old = await pair({ port: mac.port, store: mac.store })
    expect(shape(fresh.client.frames)).toEqual(shape(old.client.frames))
  })
})
