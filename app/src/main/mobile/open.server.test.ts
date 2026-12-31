// CORR-74 K1·K2·K10ⓑ 재료 — 새 메시지 넷의 모양(목록 id·도구·요청 id 뿐) · `features` 이름 `open` 의 켬 조건 · 인증 전·후 분기 · 결과는 요청한 연결로.
// 실제 loopback 서버 + 실제 페어링, 그리고 `MobileService` 가 열기 허브를 서버·목록에 붙이는 연결.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { opaqueId } from './list.js'
import { FIXTURE_NOW } from './list-fixture.js'
import { openInput, openRoot, openState } from './open-fixture.js'
import { PairingStore } from './pairing.js'
import { CLIENT_TYPES, CLOSE, OPEN_FEATURE, PROTOCOL_VERSION, parseClientMessage, type OpenRequest } from './protocol.js'
import { MobileServer, type OpenSource } from './server.js'
import { MobileService } from './service.js'
import { runTailscale } from './tailscale.js'
import type { ListState } from './list.js'
import type { PaneRow, WorkspaceRow } from '../../shared/types.js'

type Json = Record<string, unknown>
const cleanups: (() => Promise<void> | void)[] = []
const previousFake = process.env.FAKE_TAILSCALE_DIR
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  process.env.FAKE_TAILSCALE_DIR = previousFake
})

const WT = opaqueId(openRoot('r1'))
const AG = opaqueId('agent\u0000default')

describe('K1·K2 파서 — 새 메시지 넷', () => {
  it('클라이언트 타입 = base 15 + 새 4(끝에 추가)', () => {
    // 앞 15 = base 그대로(순서까지)는 K1 검사 스크립트가 git base 와 견준다 — 여기서 base 이름을 다시 적으면 경계 검사(herdr `ping` 지문)에 걸린다.
    expect(CLIENT_TYPES).toHaveLength(19)
    expect(CLIENT_TYPES.slice(15)).toEqual(['agentchat.new', 'agentchat.close', 'session.new', 'trust.accept'])
  })

  it('모양이 맞으면 받는다 — 목록 id·도구 enum·요청 id 뿐', () => {
    expect(parseClientMessage(JSON.stringify({ type: 'agentchat.new', id: 'req-00001', agent: AG }))).toEqual({ ok: true, message: { type: 'agentchat.new', id: 'req-00001', agent: AG } })
    expect(parseClientMessage(JSON.stringify({ type: 'agentchat.close', id: 'req-00002', channel: 'w1:p3' }))).toEqual({ ok: true, message: { type: 'agentchat.close', id: 'req-00002', channel: 'w1:p3' } })
    expect(parseClientMessage(JSON.stringify({ type: 'trust.accept', id: 'req-00003', channel: 'w1:p3' }))).toEqual({ ok: true, message: { type: 'trust.accept', id: 'req-00003', channel: 'w1:p3' } })
    for (const tool of ['claude', 'codex', 'grok']) {
      expect(parseClientMessage(JSON.stringify({ type: 'session.new', id: 'req-00004', worktree: WT, tool }))).toEqual({ ok: true, message: { type: 'session.new', id: 'req-00004', worktree: WT, tool } })
    }
  })

  it('S6 — 도구 셸·모르는 값 · 경로·명령·모델·키 칸을 붙이면 bad_message', () => {
    const bad = [
      { type: 'session.new', id: 'req-00005', worktree: WT, tool: 'shell' },
      { type: 'session.new', id: 'req-00005', worktree: WT, tool: 'bash' },
      { type: 'session.new', id: 'req-00005', worktree: WT },
      { type: 'session.new', id: 'req-00005', worktree: WT, tool: 'claude', model: 'x' },
      { type: 'session.new', id: 'req-00005', worktree: WT, tool: 'claude', path: '/tmp/x' },
      { type: 'session.new', id: 'req-00005', worktree: WT, tool: 'claude', command: 'rm -rf /' },
      { type: 'session.new', id: 'req-00005', worktree: WT, tool: 'claude', args: ['--x'] },
      { type: 'agentchat.new', id: 'req-00005', agent: AG, tool: 'claude' },
      { type: 'agentchat.new', id: 'req-00005', agent: AG, model: 'x' },
      { type: 'agentchat.new', id: 'req-00005', agent: 'default' },
      { type: 'agentchat.new', id: 'req-00005', agent: '/fx-home/agents/default' },
      { type: 'agentchat.close', id: 'req-00005', channel: 'w1:p3', confirmed: false },
      { type: 'trust.accept', id: 'req-00005', channel: 'w1:p3', keys: '\r' },
      { type: 'trust.accept', id: 'req-00005', channel: 'w1:p3', choice: 'exit' },
      { type: 'trust.accept', id: 'short', channel: 'w1:p3' },
      { type: 'trust.accept', id: 'req-00005', channel: '' },
      { type: 'session.new', id: 'req-00005', worktree: '/fx/open/r1', tool: 'claude' },
    ]
    for (const message of bad) expect(parseClientMessage(JSON.stringify(message))).toEqual({ ok: false, code: 'bad_message' })
  })
})

function tempDir(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'c74s-'))
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
  return path.join(root, 'mobile')
}

type Client = { ws: WebSocket; frames: Json[]; next: (type: string) => Promise<Json>; closed: Promise<number> }

function connect(port: number): Promise<Client> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`)
    const frames: Json[] = []
    const waiters: { type: string; done: (value: Json) => void }[] = []
    ws.on('message', (data) => {
      const parsed: Json = JSON.parse(data.toString())
      frames.push(parsed)
      const waiter = waiters.find((entry) => entry.type === parsed.type)
      if (waiter === undefined) return
      waiters.splice(waiters.indexOf(waiter), 1)
      waiter.done(parsed)
    })
    const closed = new Promise<number>((done) => ws.on('close', (code) => done(code)))
    ws.once('open', () => resolve({ ws, frames, next: (type) => new Promise((done) => waiters.push({ type, done })), closed }))
    ws.once('error', reject)
    cleanups.push(() => ws.terminate())
  })
}

async function serverWith(open: OpenSource | undefined): Promise<{ port: number; store: PairingStore }> {
  const store = new PairingStore({ dir: tempDir() })
  store.load()
  const server = new MobileServer({ pairing: store, appVersion: '0.0.0-test', macName: () => '시험 맥', log: () => {}, onChange: () => {}, ...(open === undefined ? {} : { open }) })
  const port = await server.start()
  cleanups.push(() => server.stop())
  return { port, store }
}

async function paired(input: { port: number; store: PairingStore }): Promise<{ client: Client; reply: Json }> {
  const { code } = input.store.createCode()
  const client = await connect(input.port)
  const next = client.next('paired')
  client.ws.send(JSON.stringify({ type: 'pair', protocol: PROTOCOL_VERSION, code, name: 'p' }))
  return { client, reply: await next }
}

const featuresOf = (reply: Json): unknown => {
  const server = reply.server
  return typeof server === 'object' && server !== null && 'features' in server ? server.features : null
}

const MESSAGES: Json[] = [
  { type: 'agentchat.new', id: 'req-00011', agent: AG },
  { type: 'agentchat.close', id: 'req-00012', channel: 'w1:p3' },
  { type: 'session.new', id: 'req-00013', worktree: WT, tool: 'claude' },
  { type: 'trust.accept', id: 'req-00014', channel: 'w1:p3' },
]

describe('K1 서버 — `open` 이름 켬 조건·인증 전후', () => {
  it('열기 공급이 없으면 `features` 에 `open` 이 없고 넷 다 unknown_type(연결 유지)', async () => {
    const setup = await serverWith(undefined)
    const { client, reply } = await paired(setup)
    expect(featuresOf(reply)).toEqual([])
    for (const message of MESSAGES) {
      const error = client.next('error')
      client.ws.send(JSON.stringify(message))
      expect(await error).toMatchObject({ type: 'error', code: 'unknown_type' })
    }
    expect(client.ws.readyState).toBe(WebSocket.OPEN)
  })

  it('열기 공급이 있으면 `features` 에 `open`, 넷 다 공급에 기기 id 와 함께 간다 — 결과는 그 연결로', async () => {
    const seen: { device: string; message: OpenRequest }[] = []
    const setup = await serverWith({
      request: ({ device, message, reply }) => {
        seen.push({ device, message })
        reply(JSON.stringify({ type: 'open.result', id: message.id, ok: false, reason: 'not_listed' }))
      },
    })
    const { client, reply } = await paired(setup)
    expect(featuresOf(reply)).toEqual([OPEN_FEATURE])
    for (const message of MESSAGES) {
      const result = client.next('open.result')
      client.ws.send(JSON.stringify(message))
      expect(await result).toEqual({ type: 'open.result', id: message.id, ok: false, reason: 'not_listed' })
    }
    expect(seen.map((entry) => entry.message.type)).toEqual(['agentchat.new', 'agentchat.close', 'session.new', 'trust.accept'])
    const device = reply.device
    expect(seen.every((entry) => typeof device === 'object' && device !== null && 'id' in device && entry.device === device.id)).toBe(true)
  })

  it('인증 전에 보내면 넷 다 not_authenticated 로 닫는다(공급은 부르지 않는다)', async () => {
    let called = 0
    const setup = await serverWith({ request: () => (called += 1) })
    for (const message of MESSAGES) {
      const client = await connect(setup.port)
      const error = client.next('error')
      client.ws.send(JSON.stringify(message))
      expect(await error).toMatchObject({ code: 'not_authenticated' })
      expect(await client.closed).toBe(CLOSE.unauthorized)
    }
    expect(called).toBe(0)
  })

  it('모양이 틀린 열기(칸 더함)는 bad_message — 공급은 부르지 않는다', async () => {
    let called = 0
    const setup = await serverWith({ request: () => (called += 1) })
    const { client } = await paired(setup)
    const error = client.next('error')
    client.ws.send(JSON.stringify({ type: 'session.new', id: 'req-00015', worktree: WT, tool: 'claude', path: '/x' }))
    expect(await error).toMatchObject({ code: 'bad_message' })
    expect(called).toBe(0)
  })

  it('해지된 기기에는 늦은 결과가 가지 않는다', async () => {
    const late: { reply: ((text: string) => void) | null } = { reply: null }
    const setup = await serverWith({ request: ({ reply }) => (late.reply = reply) })
    const { client, reply } = await paired(setup)
    client.ws.send(JSON.stringify(MESSAGES[0]))
    await new Promise((resolve) => setTimeout(resolve, 50))
    const device = reply.device
    if (typeof device !== 'object' || device === null || !('id' in device) || typeof device.id !== 'string') throw new Error('device')
    setup.store.revoke(device.id)
    expect(late.reply).not.toBeNull()
    late.reply?.(JSON.stringify({ type: 'open.result', id: 'req-00011', ok: true, channel: 'x' }))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(client.frames.some((frame) => frame.type === 'open.result')).toBe(false)
  })
})

const FAKE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../scripts/mobile-repro/fake-tailscale.mjs')
const DNS = 'fake-mac.example.ts.net'

/** 에이전트 칸 대화 ag-i 만 신뢰 대기(막힘)인 상태 — 레포 채널 o3-t 는 한가(R4-02, open.test.ts `agentWait` 와 같은 모양). */
function agentWaitState(): ListState {
  const change = (pane: PaneRow): PaneRow => (pane.paneId === 'ag-i' ? { ...pane, agentStatus: 'blocked', agentState: { ...pane.agentState, observedAt: FIXTURE_NOW - 3000 } } : pane.paneId === 'o3-t' ? { ...pane, agentStatus: 'idle' } : pane)
  const workspace = <T extends WorkspaceRow | null>(row: T): T => (row === null ? row : { ...row, tabs: row.tabs.map((tab) => ({ ...tab, panes: tab.panes.map(change) })) })
  const state = openState()
  return {
    ...state,
    agentHomes: (state.agentHomes ?? []).map((home) => ({ ...home, workspace: workspace(home.workspace) })),
    repos: state.repos.map((repo) => ({ ...repo, worktrees: repo.worktrees.map((row) => ({ ...row, workspace: workspace(row.workspace) })) })),
  }
}

async function exposedService(input: { open: boolean; state?: ListState }): Promise<MobileService> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'c74v-'))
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
    run: (args) => runTailscale(args),
    recheckMs: 60_000,
    listSource: () => openInput({ prefs: null, ...(input.state === undefined ? {} : { state: input.state }) }),
    resolveChatFile: () => null,
    inputBackend: () => null,
    ...(input.open
      ? {
          open: () => ({
            openAgentChat: async ({ agentId }) => ({ kind: 'opened', agentId, workspaceId: 'w', tabId: 't', paneId: 'p-new', createdWorkspace: false }),
            closeTab: async ({ tabId }) => ({ outcome: 'closed', closed: [tabId] }),
            openWorktree: async () => ({ ok: true, workspaceId: 'w', rejection: null, error: null }),
            createRow: async () => ({ ok: true, paneId: 'p-row', tabId: 't', retries: 0, error: null }),
            trust: async () => ({ ok: true }),
            screen: async ({ paneId }) => (paneId === 'o3-t' || paneId === 'ag-i' ? { kind: 'trust', selected: 'exit' } : { kind: 'none' }),
          }),
        }
      : {}),
  })
  cleanups.push(() => service.shutdown(3000))
  await service.start(true)
  return service
}

async function servicePhone(service: MobileService): Promise<{ client: Client; reply: Json }> {
  const pairing = service.createPairing()
  if (!pairing.ok) throw new Error(pairing.error)
  const client = await connect(service.status().serverPort ?? 0)
  const next = client.next('paired')
  client.ws.send(JSON.stringify({ type: 'pair', protocol: PROTOCOL_VERSION, code: pairing.code, name: 'p' }))
  return { client, reply: await next }
}

describe('MobileService 연결 — 열기 허브를 서버·목록에 붙인다', () => {
  it('열기 동작이 주입되면 `open` 이름·목록 칸 `openable`·신뢰 대기 `trust`(에이전트 칸 대화 ag-i)·결과 메시지', async () => {
    const service = await exposedService({ open: true, state: agentWaitState() })
    const { client, reply } = await servicePhone(service)
    // 서비스는 폰 알림(`notify`)을 늘 켠다 — 그 뒤에 `open`.
    expect(featuresOf(reply)).toEqual(['notify', OPEN_FEATURE])
    const first = client.next('list')
    client.ws.send(JSON.stringify({ type: 'list.subscribe' }))
    const list = await first
    const openable = list.openable
    expect(typeof openable === 'object' && openable !== null && 'repos' in openable && Array.isArray(openable.repos)).toBe(true)
    // 신뢰 대기 판독은 목록 메시지를 만들 때 시작하고, 신뢰 창이면 목록을 다시 보낸다(R1-11 — 피드 경로).
    const next = client.next('list')
    service.listChanged()
    expect((await next).trust).toEqual(['ag-i'])
    const result = client.next('open.result')
    client.ws.send(JSON.stringify({ type: 'session.new', id: 'req-00021', worktree: WT, tool: 'codex' }))
    expect(await result).toEqual({ type: 'open.result', id: 'req-00021', ok: true, channel: 'p-row' })
  })

  it('H5 레포 — 레포 Claude 채널(o3-t)의 신뢰 창도 목록 `trust` 에 실린다', async () => {
    const service = await exposedService({ open: true })
    const { client } = await servicePhone(service)
    const first = client.next('list')
    client.ws.send(JSON.stringify({ type: 'list.subscribe' }))
    await first
    const next = client.next('list')
    service.listChanged()
    expect((await next).trust).toEqual(['o3-t'])
  })

  it('주입이 없으면 이름도 칸도 없다', async () => {
    const service = await exposedService({ open: false })
    const { client, reply } = await servicePhone(service)
    expect(featuresOf(reply)).toEqual(['notify'])
    const first = client.next('list')
    client.ws.send(JSON.stringify({ type: 'list.subscribe' }))
    const list = await first
    expect('openable' in list).toBe(false)
    expect('trust' in list).toBe(false)
  })
})
