// CORR-72 실제 서버 통합 — app/ 의 MobileServer + ListFeed(실제 `UiPrefsStore` 를 임시 폴더에서 읽는다)에 새 폰 코어(연결 관리자 → 목록 → 파서 →
// 고르기·보기 함수)를 node `ws` 로 붙인다. 실제 폰이 아니다.
//   C3  프로필마다 폰 보기 P(p) = 데스크톱 그 프로필 보기 D(p) − 폰 repos 에 없는 레포(그룹 자리는 배치 뒤에 뺀다) · S3·S4·S5·S7
//   C4  그룹 이름·멤버·순서 · 접으면 멤버 행 없음 · 앱 재시작(장부 다시 읽기) 뒤에도 접힘 · 기본 펼침
//   C5② 프로필 전환·그룹 접기 각 5회 전·후 맥 ui-prefs 파일 바이트·mtime 같음 + 양성 대조(같은 내용 재기록이면 잡힌다)
//   C8  base(5170b9f5 — git 에서 꺼낸 사본) 폰 파서가 새 맥 메시지를 읽고 repos·waiting 가 base 맥 출력과 같다(S10)
//   C9  base 맥 서버(사본)에 새 폰 — 프로필 UI 없는 지금 화면 · 보내는 메시지 종류가 base 폰과 같고 `unknown_type` 0(S9)
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { ListFeed } from '../../app/src/main/mobile/feed'
import { buildMobileList, opaqueId, phoneOrder, phoneView, type ListInput } from '../../app/src/main/mobile/list'
import { mobileListSource } from '../../app/src/main/mobile/list-source'
import { PairingStore } from '../../app/src/main/mobile/pairing'
import { dirtyPrefs, FIXTURE_NOW, orderedPrefs, profilesPrefs, profilesState } from '../../app/src/main/mobile/profiles-fixture'
import { MobileServer } from '../../app/src/main/mobile/server'
import { UiPrefsStore } from '../../app/src/main/ui-prefs'
import { arrangeRepoGroups, readRepoGroupAgents, readRepoGroupStore, reconcileRepoGroups } from '../../app/src/shared/repo-groups'
import { buildSidebarSections } from '../../app/src/shared/sidebar-sections'
import type { UiPrefs } from '../../app/src/shared/types'
import { readUserProfileAgents } from '../../app/src/shared/user-profile-agents'
import { normalizeUserProfiles, ownerOf } from '../../app/src/shared/user-profiles'
import { createTimerClock } from '../src/core/clock'
import { ConnectionManager, type ConnState, type SocketLike, type Timing } from '../src/core/connection'
import type { ListMessage, ProfileRow } from '../src/core/list'
import { ListStore, type ListSnapshot } from '../src/core/list-store'
import { buildListView } from '../src/core/list-view'
import { ConnectionLog } from '../src/core/log'
import { pickProfile, ProfileMemory, readProfileData, type ProfileData } from '../src/core/profiles'
import { UnreadLedger, type UnreadData } from '../src/core/unread'
import { baseCopy } from './base-copy'
import { MemoryVault } from './fakes'

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const realClock = createTimerClock()
const FAST: Partial<Timing> = { pingIntervalMs: 300, pongDeadlineMs: 300, probeDeadlineMs: 300, connectDeadlineMs: 1_000, backoffMs: [100, 200, 400], offlineAfterMs: 2_000 }

/** 소켓 기록기 — 폰이 보낸 메시지 종류와 받은 오류 코드를 적는다(C9). */
type Wire = { sent: string[]; errors: string[] }

function nodeSocket(wire: Wire): (url: string) => SocketLike {
  return (url) => {
    const ws = new WebSocket(url)
    const adapter: SocketLike = {
      get readyState() {
        return ws.readyState
      },
      send: (data) => {
        const parsed: unknown = JSON.parse(data)
        if (typeof parsed === 'object' && parsed !== null && 'type' in parsed && typeof parsed.type === 'string') wire.sent.push(parsed.type)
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
      const parsed: unknown = JSON.parse(text)
      if (typeof parsed === 'object' && parsed !== null && 'type' in parsed && parsed.type === 'error' && 'code' in parsed && typeof parsed.code === 'string') wire.errors.push(parsed.code)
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

class ProfileStoreFile {
  data: ProfileData | null = null
  load(): ProfileData | null {
    return this.data === null ? null : readProfileData(JSON.parse(JSON.stringify(this.data)))
  }
  save(data: ProfileData): void {
    this.data = JSON.parse(JSON.stringify(data))
  }
}

type ServerParts = { PairingStore: typeof PairingStore; MobileServer: typeof MobileServer; ListFeed: typeof ListFeed }

/** 맥 — 실제 `UiPrefsStore`(임시 폴더)를 main 의 목록 공급 함수(`mobileListSource`)가 읽는다. `parts` 를 주면 그 코드(base 사본)로. */
async function startMac(input: { prefs: Partial<UiPrefs> | null; parts?: ServerParts }) {
  const parts: ServerParts = input.parts ?? { PairingStore, MobileServer, ListFeed }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c72i-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const prefsDir = path.join(dir, 'user-data')
  const uiPrefs = new UiPrefsStore(prefsDir)
  uiPrefs.load()
  if (input.prefs !== null) uiPrefs.update(input.prefs)
  const store = new parts.PairingStore({ dir: path.join(dir, 'mobile') })
  store.load()
  const state = profilesState()
  // main 이 실제로 쓰는 공급 경로(`mobileListSource` — index.ts `listSource`)를 거친다. 시각만 fixture 로 고정.
  const read = (): ListInput => {
    const source = mobileListSource({ state, uiPrefs: input.prefs === null ? null : uiPrefs })
    if (source === null) throw new Error('list source')
    return { ...source, now: FIXTURE_NOW }
  }
  const feed = new parts.ListFeed({ read, log: () => {} })
  const server = new parts.MobileServer({ pairing: store, appVersion: '0.2.0-it', macName: () => '시험 맥', log: () => {}, onChange: () => {}, list: feed })
  const port = await server.start()
  cleanups.push(() => server.stop())
  cleanups.push(() => feed.stop())
  const file = path.join(prefsDir, 'ui-prefs.json')
  return { store, feed, uiPrefs, read, url: () => `ws://127.0.0.1:${port}/ws`, file }
}

function phone(wire: Wire) {
  const log = new ConnectionLog(() => Date.now())
  const m = new ConnectionManager({ openSocket: nodeSocket(wire), vault: new MemoryVault(), clock: realClock, log, appVersion: '0.1.0', deviceName: 'it-phone', timing: FAST })
  const ledger = new UnreadLedger({ store: new MemoryStore<UnreadData>(), now: () => Date.now() })
  const list = new ListStore({ connection: m, ledger, now: () => Date.now(), timer: realClock, log })
  cleanups.push(() => m.setForeground(false))
  return { m, list }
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

async function paired(mac: { url: () => string; store: { createCode: () => { code: string } } }, wire: Wire = { sent: [], errors: [] }) {
  const a = phone(wire)
  await a.m.start()
  a.m.pair({ url: mac.url(), host: '127.0.0.1', code: mac.store.createCode().code })
  await until(() => a.m.getSnapshot().conn, (conn: ConnState) => conn.kind === 'connected')
  await until(() => a.list.getSnapshot(), (snapshot) => messageOf(snapshot) !== null)
  return { ...a, wire }
}

/** 폰 보기 P(p) — 받은 메시지에서 고른 프로필로 홈 화면이 그리는 줄(그룹 머리 + 멤버, 그룹 밖 레포). 접힌 그룹은 머리만. */
function phoneRows(input: { message: ListMessage; memory: ProfileMemory }): { profile: string | null; rows: ProfileRow[]; drawnRepos: string[] } {
  const { message, memory } = input
  if (!message.list.available) throw new Error('list')
  const picked = message.profiles === undefined ? null : pickProfile({ profiles: message.profiles, chosen: memory.chosen() })
  const view = buildListView({
    list: message.list,
    isUnread: () => false,
    isCollapsed: () => false,
    flashUntil: {},
    now: 0,
    waitingExpanded: true,
    profile: picked === null ? undefined : { rows: picked.rows, isGroupCollapsed: (id) => memory.isGroupCollapsed(id) },
  })
  const rows = view.layout.map((row): ProfileRow => (row.kind === 'repo' ? { kind: 'repo', repo: row.repo.id } : { kind: 'group', id: row.id, name: row.name, repos: row.repos.map((repo) => repo.id) }))
  const drawnRepos = view.layout.flatMap((row) => (row.kind === 'repo' ? [row.repo.id] : row.collapsed ? [] : row.repos.map((repo) => repo.id)))
  return { profile: picked?.id ?? null, rows, drawnRepos }
}

/** 데스크톱 보기 D(p)(01-criteria 「기준 비교의 정의」) — base 부품으로: 프로필 거르기 → `buildSidebarSections(phoneView·phoneOrder)` → `arrangeRepoGroups`, 그 뒤 폰 repos 에 없는 레포·빈 그룹을 뺀다. */
function desktopRows(input: { list: ListInput; profileId: string }): ProfileRow[] {
  const { state, prefs } = input.list
  if (prefs === null) throw new Error('prefs')
  const profiles = normalizeUserProfiles({ prefs, newId: () => 'unused' })
  const groups = reconcileRepoGroups({ store: readRepoGroupStore(prefs), profiles, agents: { members: readRepoGroupAgents(prefs.repoGroupAgents), owners: readUserProfileAgents(prefs.userProfileAgents) } })
  const shown = state.repos.filter((repo) => ownerOf({ store: profiles, root: repo.root }) === input.profileId)
  const rows = arrangeRepoGroups({ sections: buildSidebarSections({ repos: shown, view: phoneView(prefs), order: phoneOrder(prefs), now: FIXTURE_NOW }), store: groups, profileId: input.profileId })
  const listed = new Set(buildMobileList(input.list).repos.map((repo) => repo.id))
  return rows.flatMap((row): ProfileRow[] => {
    if (row.kind === 'section') return row.section.kind === 'repo' && listed.has(opaqueId(row.section.repo.root)) ? [{ kind: 'repo', repo: opaqueId(row.section.repo.root) }] : []
    const repos = row.sections.map((section) => opaqueId(section.repo.root)).filter((id) => listed.has(id))
    return repos.length === 0 ? [] : [{ kind: 'group', id: row.group.id, name: row.group.name, repos }]
  })
}

function fileFacts(file: string): { sha256: string; mtimeMs: number; size: number } {
  const bytes = fs.readFileSync(file)
  return { sha256: createHash('sha256').update(bytes).digest('hex'), mtimeMs: fs.statSync(file).mtimeMs, size: bytes.length }
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

describe('C3·C4 프로필 전환·그룹 — 실제 서버 + 새 폰 코어', () => {
  for (const active of ['home', 'work'] as const) {
    it(`맥 활성 ${active}: 첫 값 = 맥 활성(H7) · 프로필마다 P(p) = D(p) · 다른 프로필 레포 0 · 기다림은 그 프로필 것만`, async () => {
      const mac = await startMac({ prefs: profilesPrefs({ active }) })
      const a = await paired(mac)
      const memory = new ProfileMemory({ store: new ProfileStoreFile(), now: () => Date.now() })
      const message = messageOf(a.list.getSnapshot())
      if (message === null || message.profiles === undefined) throw new Error('profiles 칸이 없다')
      expect(phoneRows({ message, memory }).profile).toBe(active)
      for (const profileId of ['home', 'work']) {
        memory.choose(profileId)
        const got = phoneRows({ message, memory })
        expect(got.profile).toBe(profileId)
        // 맥이 칸을 접어 보낸 그룹(collapsedRepoGroups: gb)도 폰은 펼친다(H6) — 그린 레포 = 배치의 모든 레포.
        const expected = desktopRows({ list: mac.read(), profileId })
        expect(got.rows).toEqual(expected)
        expect(got.drawnRepos).toEqual(expected.flatMap((row) => (row.kind === 'repo' ? [row.repo] : row.repos)))
        const others = desktopRows({ list: mac.read(), profileId: profileId === 'home' ? 'work' : 'home' }).flatMap((row) => (row.kind === 'repo' ? [row.repo] : row.repos))
        expect(got.drawnRepos.filter((id) => others.includes(id))).toEqual([])
      }
      // C6 — 기다림: a1(개인 질문)·b1(회사 권한).
      if (!message.list.available) throw new Error('list')
      memory.choose('home')
      const homeWaiting = buildListView({ list: message.list, isUnread: () => false, isCollapsed: () => false, flashUntil: {}, now: 0, waitingExpanded: true, profile: { rows: pickProfile({ profiles: message.profiles, chosen: 'home' }).rows, isGroupCollapsed: () => false } }).waiting
      expect(homeWaiting.map((row) => row.channel.id)).toEqual(['a1-p'])
      expect(message.list.waiting.sort()).toEqual(['a1-p', 'b1-p'])
    })
  }

  // 리뷰 r2 지적 1·2 — 정렬 입력(수동 순서 ≠ 등록 순서 · 프로젝트 순서 수동/최근)과 오염된 장부(겹친 이름 그룹 · 활성 id 가 지운 프로필).
  const scenes: [string, Partial<UiPrefs>, string][] = [
    ['정렬 수동(섞은 수동 순서)', orderedPrefs({ active: 'work', projectOrder: 'manual' }), 'work'],
    ['정렬 최근 활동', orderedPrefs({ active: 'home', projectOrder: 'recent' }), 'home'],
    ['오염된 장부', dirtyPrefs(), 'home'],
  ]
  for (const [name, prefs, active] of scenes) {
    it(`${name} — 맥 칸 activeId = 정리된 활성 · 프로필마다 P(p) = D(p)`, async () => {
      const mac = await startMac({ prefs })
      const a = await paired(mac)
      const memory = new ProfileMemory({ store: new ProfileStoreFile(), now: () => Date.now() })
      const message = messageOf(a.list.getSnapshot())
      if (message === null || message.profiles === undefined) throw new Error('profiles 칸이 없다')
      expect(message.profiles.activeId).toBe(active)
      for (const profileId of ['home', 'work']) {
        memory.choose(profileId)
        expect(phoneRows({ message, memory }).rows).toEqual(desktopRows({ list: mac.read(), profileId }))
      }
    })
  }

  it('C4 그룹 접기 — 접으면 멤버 행 없음 · 펴면 돌아옴 · 앱 재시작(장부 다시 읽기) 뒤에도 접힘', async () => {
    const mac = await startMac({ prefs: profilesPrefs({ active: 'work' }) })
    const a = await paired(mac)
    const file = new ProfileStoreFile()
    const memory = new ProfileMemory({ store: file, now: () => Date.now() })
    const message = messageOf(a.list.getSnapshot())
    if (message === null) throw new Error('message')
    const open = phoneRows({ message, memory })
    expect(open.rows[0]).toEqual({ kind: 'group', id: 'gb', name: '묶음 B', repos: [opaqueId('/fx/b1'), opaqueId('/fx/b2')] })
    memory.toggleGroup('gb')
    const closed = phoneRows({ message, memory })
    expect(closed.drawnRepos).not.toContain(opaqueId('/fx/b1'))
    expect(closed.drawnRepos).toContain(opaqueId('/fx/b3'))
    const restarted = new ProfileMemory({ store: file, now: () => Date.now() })
    expect(phoneRows({ message, memory: restarted }).drawnRepos).toEqual(closed.drawnRepos)
    restarted.toggleGroup('gb')
    expect(phoneRows({ message, memory: restarted }).drawnRepos).toEqual(open.drawnRepos)
  })

  it('S7 맥에서 프로필을 지웠다 되살림(요청 없이 목록이 오감) — 폴백 뒤 같은 id 가 돌아오면 되살아남 · 맥에 보낸 것 없음', async () => {
    const prefs = profilesPrefs({ active: 'home' })
    const mac = await startMac({ prefs })
    const wire: Wire = { sent: [], errors: [] }
    const a = await paired(mac, wire)
    const memory = new ProfileMemory({ store: new ProfileStoreFile(), now: () => Date.now() })
    memory.choose('work')
    const seqOf = () => messageOf(a.list.getSnapshot())?.seq ?? 0
    const before = seqOf()
    const sentBefore = [...wire.sent]
    // 데스크톱이 「회사」 를 지웠다(레포는 개인으로 옮겨짐) — 맥 쪽 쓰기이고 폰은 push 만 받는다.
    mac.uiPrefs.update({ userProfiles: [{ id: 'home', name: '개인' }], userProfileRepos: Object.fromEntries(Object.keys(prefs.userProfileRepos ?? {}).map((root) => [root, 'home'])), repoGroupList: [{ id: 'ga', profileId: 'home', name: '묶음 A' }] })
    mac.feed.changed()
    await until(seqOf, (seq) => seq > before)
    const gone = messageOf(a.list.getSnapshot())
    if (gone === null) throw new Error('message')
    expect(phoneRows({ message: gone, memory }).profile).toBe('home')
    expect(memory.chosen()).toBe('work')
    mac.uiPrefs.update(prefs)
    mac.feed.changed()
    const mid = seqOf()
    await until(seqOf, (seq) => seq > mid)
    const back = messageOf(a.list.getSnapshot())
    if (back === null) throw new Error('message')
    expect(phoneRows({ message: back, memory }).profile).toBe('work')
    expect(wire.sent.slice(sentBefore.length).filter((type) => type !== 'ping')).toEqual([])
  })
})

describe('C5② 폰 전환·접기는 맥 ui-prefs 를 바꾸지 않는다', () => {
  it('프로필 전환 5회·그룹 접기 5회(맥 목록 다시 만들기 사이사이) 전·후 파일 sha256·mtime 같음 · 양성 대조: 같은 내용 재기록은 잡힌다', async () => {
    const mac = await startMac({ prefs: profilesPrefs({ active: 'home' }) })
    const wire: Wire = { sent: [], errors: [] }
    const a = await paired(mac, wire)
    const memory = new ProfileMemory({ store: new ProfileStoreFile(), now: () => Date.now() })
    const before = fileFacts(mac.file)
    const sentBefore = wire.sent.length
    await sleep(30)
    for (let round = 0; round < 5; round += 1) {
      memory.choose(round % 2 === 0 ? 'work' : 'home')
      memory.toggleGroup(round % 2 === 0 ? 'gb' : 'ga')
      const message = messageOf(a.list.getSnapshot())
      if (message === null) throw new Error('message')
      phoneRows({ message, memory })
      // 맥이 목록을 다시 만든다(ui-prefs 를 읽는 경로) — 그 경로도 쓰지 않아야 한다.
      mac.feed.changed()
      a.list.refresh()
      await sleep(20)
    }
    const after = fileFacts(mac.file)
    expect(after).toEqual(before)
    expect(wire.sent.slice(sentBefore).filter((type) => type !== 'ping' && type !== 'list.subscribe')).toEqual([])
    // 양성 대조 — 맥 경로가 같은 값을 다시 쓰면(내용은 같음) mtime 이 바뀌어 위 단언이 잡는다.
    mac.uiPrefs.update({})
    const rewritten = fileFacts(mac.file)
    expect(rewritten.sha256).toBe(before.sha256)
    expect(rewritten.mtimeMs).not.toBe(before.mtimeMs)
  })
})

describe('C8·C9 옛 폰·옛 맥 (base 5170b9f5 사본)', () => {
  it('C8 base 폰 파서가 새 맥 메시지를 읽는다 — null 아님 · repos·waiting 가 base 맥 출력과 같다', async () => {
    const base = baseCopy()
    const baseParser: { parseListMessage: (value: Record<string, unknown>) => { list: unknown } | null } = await import(`${base}/mobile/src/core/list.ts`)
    const baseFeedModule: { ListFeed: typeof ListFeed } = await import(`${base}/app/src/main/mobile/feed.ts`)
    for (const prefs of [profilesPrefs({ active: 'home' }), profilesPrefs({ active: 'work' })]) {
      const mac = await startMac({ prefs })
      const texts = (Feed: typeof ListFeed): Record<string, unknown> => {
        const got: string[] = []
        const feed = new Feed({ read: mac.read, log: () => {} })
        feed.subscribe((text) => got.push(text))()
        feed.stop()
        const [text] = got
        if (text === undefined) throw new Error('no message')
        return JSON.parse(text)
      }
      const fresh = texts(ListFeed)
      const old = texts(baseFeedModule.ListFeed)
      expect('profiles' in fresh).toBe(true)
      expect('profiles' in old).toBe(false)
      const parsedFresh = baseParser.parseListMessage(fresh)
      expect(parsedFresh).not.toBeNull()
      expect(parsedFresh?.list).toEqual(baseParser.parseListMessage(old)?.list)
      expect(fresh.list).toEqual(old.list)
    }
  })

  it('C9 base 맥 서버에 새 폰 — 프로필 칸 없음 → 지금 화면 · 보내는 종류가 base 폰과 같고 unknown_type 0', async () => {
    const base = baseCopy()
    const parts: ServerParts = {
      PairingStore: (await import(`${base}/app/src/main/mobile/pairing.ts`)).PairingStore,
      MobileServer: (await import(`${base}/app/src/main/mobile/server.ts`)).MobileServer,
      ListFeed: (await import(`${base}/app/src/main/mobile/feed.ts`)).ListFeed,
    }
    const baseView: { buildListView: (input: Parameters<typeof buildListView>[0]) => unknown } = await import(`${base}/mobile/src/core/list-view.ts`)
    const mac = await startMac({ prefs: profilesPrefs({ active: 'home' }), parts })
    const wire: Wire = { sent: [], errors: [] }
    const a = await paired(mac, wire)
    const message = messageOf(a.list.getSnapshot())
    if (message === null || !message.list.available) throw new Error('message')
    expect(message.profiles).toBeUndefined()
    const memory = new ProfileMemory({ store: new ProfileStoreFile(), now: () => Date.now() })
    memory.choose('work')
    const got = phoneRows({ message, memory })
    expect(got.profile).toBeNull()
    expect(got.rows.every((row) => row.kind === 'repo')).toBe(true)
    const input = { list: message.list, isUnread: () => false, isCollapsed: () => false, flashUntil: {}, now: 0, waitingExpanded: true }
    const { layout: _layout, ...rest } = buildListView(input)
    expect(rest).toEqual(baseView.buildListView(input))
    // base 폰(사본) 을 같은 서버에 붙여 보낸 종류를 견준다.
    const baseConn: { ConnectionManager: typeof ConnectionManager } = await import(`${base}/mobile/src/core/connection.ts`)
    const baseWire: Wire = { sent: [], errors: [] }
    const log = new ConnectionLog(() => Date.now())
    const old = new baseConn.ConnectionManager({ openSocket: nodeSocket(baseWire), vault: new MemoryVault(), clock: realClock, log, appVersion: '0.1.0', deviceName: 'it-old', timing: FAST })
    const oldList: { ListStore: typeof ListStore } = await import(`${base}/mobile/src/core/list-store.ts`)
    const oldStore = new oldList.ListStore({ connection: old, ledger: new UnreadLedger({ store: new MemoryStore<UnreadData>(), now: () => Date.now() }), now: () => Date.now(), timer: realClock, log })
    cleanups.push(() => old.setForeground(false))
    await old.start()
    old.pair({ url: mac.url(), host: '127.0.0.1', code: mac.store.createCode().code })
    await until(() => oldStore.getSnapshot(), (snapshot) => snapshot.phase.kind === 'ready')
    // ping 은 연결 유지 주기(시각)에 달렸다 — 두 폰이 붙어 있던 시간이 달라 생기고 말고 한다. 나머지 종류가 같은지가 판정이다.
    const kinds = (sent: string[]) => [...new Set(sent.filter((type) => type !== 'ping'))].sort()
    expect(kinds(wire.sent)).toEqual(kinds(baseWire.sent))
    expect(wire.errors.filter((code) => code === 'unknown_type')).toEqual([])
  })
})
