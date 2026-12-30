// CORR-73 최종 관문 R2-02 — `MobileService` 가 `phoneHubs()` 결과를 서버에 붙이는 연결(`this.chat`·`this.input` → 서버)을 실제 서비스로 본다.
// 페어링된 폰이 목록 에이전트 칸의 대화로 `chat.subscribe`·`input.send` 를 보내면 그 허브가 받는다(`unknown_type`·`not_listed` 가 아니다).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { agentsState } from './agents-fixture.js'
import { FIXTURE_NOW } from './list-fixture.js'
import { PROTOCOL_VERSION } from './protocol.js'
import { MobileService } from './service.js'
import { runTailscale } from './tailscale.js'

const FAKE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../scripts/mobile-repro/fake-tailscale.mjs')
const DNS = 'fake-mac.example.ts.net'

type Json = Record<string, unknown>
const cleanups: (() => Promise<void> | void)[] = []
const previousFake = process.env.FAKE_TAILSCALE_DIR
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  process.env.FAKE_TAILSCALE_DIR = previousFake
})

/** 노출된 서비스 — 목록 재료 = 에이전트 fixture, 쓰기 백엔드 = 없음(슬래시 거절은 넣기 전이라 백엔드를 부르지 않는다). */
async function exposedService(): Promise<MobileService> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'c73s-'))
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
  const fakeDir = path.join(root, 'fake')
  fs.mkdirSync(fakeDir, { recursive: true })
  fs.writeFileSync(path.join(fakeDir, 'state.json'), JSON.stringify({ backendState: 'Running', dnsName: DNS, certDomains: [DNS], serve: {}, hang: [], failAdd: false }))
  process.env.FAKE_TAILSCALE_DIR = fakeDir
  const service = new MobileService({
    userData: path.join(root, 'userData'),
    appVersion: '0.0.0-test',
    log: () => {},
    onStatus: () => {},
    locate: async () => FAKE,
    run: (input) => runTailscale(input),
    recheckMs: 60_000,
    listSource: () => ({ state: agentsState(), prefs: null, now: FIXTURE_NOW }),
    resolveChatFile: () => null,
    inputBackend: () => null,
  })
  cleanups.push(() => service.shutdown(3000))
  await service.start(true)
  return service
}

/** 페어링한 연결 — `paired` 뒤 인증된 상태. 받은 메시지는 차례로 꺼낸다. */
async function pairedPhone(service: MobileService): Promise<{ send: (message: Json) => void; next: (type: string) => Promise<Json> }> {
  const pairing = service.createPairing()
  if (!pairing.ok) throw new Error(pairing.error)
  const ws = new WebSocket(`ws://127.0.0.1:${service.status().serverPort}/ws`)
  cleanups.push(() => ws.terminate())
  const queue: Json[] = []
  ws.on('message', (data) => queue.push(JSON.parse(data.toString())))
  await new Promise((resolve) => ws.once('open', resolve))
  const next = async (type: string): Promise<Json> => {
    const started = Date.now()
    for (;;) {
      const index = queue.findIndex((message) => message.type === type || message.type === 'error')
      if (index >= 0) return queue.splice(index, 1)[0] ?? {}
      if (Date.now() - started > 3000) throw new Error(`timeout ${type}`)
      await new Promise((done) => setTimeout(done, 10))
    }
  }
  ws.send(JSON.stringify({ type: 'pair', protocol: PROTOCOL_VERSION, code: pairing.code, name: 'p' }))
  expect((await next('paired')).type).toBe('paired')
  return { send: (message) => ws.send(JSON.stringify(message)), next }
}

describe('R2-02 MobileService 허브 연결 — 에이전트 대화', () => {
  it('페어링된 폰의 `chat.subscribe`(에이전트 대화) → 대화 허브가 받는다(목록에 있음 — 기록 없음으로 재시도)', async () => {
    const phone = await pairedPhone(await exposedService())
    phone.send({ type: 'chat.subscribe', channel: 'ag-i' })
    expect(await phone.next('chat.unavailable')).toEqual({ type: 'chat.unavailable', channel: 'ag-i', reason: 'no_file', retrying: true })
    phone.send({ type: 'chat.subscribe', channel: 'nope' })
    expect(await phone.next('chat.unavailable')).toMatchObject({ channel: 'nope', reason: 'not_listed' })
  })
  it('페어링된 폰의 `input.send`(에이전트 대화에 슬래시) → 쓰기 허브가 받아 `failed/slash`, 목록 밖은 `not_listed`', async () => {
    const phone = await pairedPhone(await exposedService())
    phone.send({ type: 'input.send', id: 'send-slash-1', channel: 'ag-i', text: '/help' })
    expect(await phone.next('input.state')).toMatchObject({ id: 'send-slash-1', state: 'failed', reason: 'slash' })
    phone.send({ type: 'input.send', id: 'send-nope-1', channel: 'nope', text: '연습' })
    expect(await phone.next('input.state')).toMatchObject({ id: 'send-nope-1', state: 'failed', reason: 'not_listed' })
  })
})
