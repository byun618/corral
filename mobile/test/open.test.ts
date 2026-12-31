// CORR-74 폰 열기 코어 — 결과 파서·요청 잠금(H8)·결과 뒤 이동 규칙(H7·S9)·고르기 레포·목록 새 칸 읽기.
// 연결은 가짜(세션 사건을 시험이 낸다). 화면은 `open.screens.test.tsx`.
import { describe, expect, it } from 'vitest'
import type { SessionEvent } from '../src/core/connection'
import { parseListMessage, readOpenable } from '../src/core/list'
import { OPEN_GIVEUP_MS, OPEN_REFUSALS, OpenStore, newOpenId, openFailureText, openMessage, parseOpenResult, pickerRepos, type OpenConnection, type OpenOp, type OpenRefusal } from '../src/core/open'
import { parseServerMessage } from '../src/core/protocol'
import { FakeClock } from './fakes'

class FakeConnection implements OpenConnection {
  sent: Record<string, unknown>[] = []
  supports = true
  attempt: number | null = 1
  canSend = true
  private listeners = new Set<(event: SessionEvent) => void>()
  onSession(listener: (event: SessionEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  send(message: Record<string, unknown>): boolean {
    if (!this.canSend) return false
    this.sent.push(message)
    return true
  }
  serverSupports(feature: string): boolean {
    return this.supports && feature === 'open'
  }
  liveAttempt(): number | null {
    return this.attempt
  }
  emit(event: SessionEvent): void {
    for (const listener of [...this.listeners]) listener(event)
  }
  result(input: { id: string; channel?: string; reason?: string }): void {
    const value = input.channel === undefined ? { type: 'open.result', id: input.id, ok: false, reason: input.reason ?? 'failed' } : { type: 'open.result', id: input.id, ok: true, channel: input.channel }
    const parsed = parseServerMessage(JSON.stringify(value))
    if (parsed.type !== 'open') throw new Error('parse')
    this.emit({ kind: 'open', attempt: this.attempt ?? 0, message: parsed.message })
  }
}

function setup() {
  const connection = new FakeConnection()
  const clock = new FakeClock()
  const store = new OpenStore({ connection, now: () => clock.now(), timer: clock, random: () => 0.5 })
  return { connection, clock, store }
}

const NEW_CHAT: OpenOp = { kind: 'agentchat.new', agent: '0123456789abcdef' }

describe('메시지', () => {
  it('보낼 메시지 — 넷, 목록 id·도구·요청 id 뿐', () => {
    expect(openMessage({ id: 'x', op: NEW_CHAT })).toEqual({ type: 'agentchat.new', id: 'x', agent: '0123456789abcdef' })
    expect(openMessage({ id: 'x', op: { kind: 'agentchat.close', channel: 'p1' } })).toEqual({ type: 'agentchat.close', id: 'x', channel: 'p1' })
    expect(openMessage({ id: 'x', op: { kind: 'session.new', worktree: 'w', tool: 'grok' } })).toEqual({ type: 'session.new', id: 'x', worktree: 'w', tool: 'grok' })
    expect(openMessage({ id: 'x', op: { kind: 'trust.accept', channel: 'p1' } })).toEqual({ type: 'trust.accept', id: 'x', channel: 'p1' })
  })
  it('요청 id 는 입력 id 모양', () => {
    expect(newOpenId({ now: 1_000_000, random: Math.random })).toMatch(/^[A-Za-z0-9_-]{8,64}$/)
  })
  it('결과 파서 — 성공·거절·모르는 거절은 other·틀린 모양은 null', () => {
    expect(parseOpenResult({ id: 'a', ok: true, channel: 'p' })).toEqual({ id: 'a', ok: true, channel: 'p' })
    expect(parseOpenResult({ id: 'a', ok: false, reason: 'busy' })).toEqual({ id: 'a', ok: false, reason: 'busy' })
    expect(parseOpenResult({ id: 'a', ok: false, reason: 'later_code' })).toEqual({ id: 'a', ok: false, reason: 'other' })
    expect(parseOpenResult({ id: 'a', ok: true })).toBeNull()
    expect(parseOpenResult({ ok: true, channel: 'p' })).toBeNull()
    expect(parseServerMessage(JSON.stringify({ type: 'open.result', id: 1 }))).toEqual({ type: 'other' })
  })
  it('실패 문구 — 거절마다 다르고 「확인 못 함」 은 다시 보내지 않는다는 안내', () => {
    const reasons: (OpenRefusal | 'unconfirmed')[] = [...OPEN_REFUSALS, 'unconfirmed']
    const texts = reasons.map((reason) => openFailureText({ op: NEW_CHAT, reason }))
    expect(new Set(texts).size).toBe(texts.length)
    expect(openFailureText({ op: NEW_CHAT, reason: 'unconfirmed' })).toContain('확인하지 못했습니다')
    // R3-01·R4-04 — 닫기 실패만 「실행 중이면 맥에서 닫아 주세요」 를 덧붙인다. 다른 동작의 failed 는 「맥에서 실패했습니다」 로 끝난다.
    expect(openFailureText({ op: { kind: 'agentchat.close', channel: 'p1' }, reason: 'failed' })).toBe('대화를 닫지 못했습니다 · 맥에서 실패했습니다 — 실행 중인 프로세스가 있으면 맥에서 닫아 주세요')
    const others: OpenOp[] = [NEW_CHAT, { kind: 'session.new', worktree: 'w1', tool: 'claude' }, { kind: 'trust.accept', channel: 'p1' }]
    for (const op of others) {
      const text = openFailureText({ op, reason: 'failed' })
      expect(text.endsWith(' · 맥에서 실패했습니다')).toBe(true)
      expect(text).not.toContain('맥에서 닫아 주세요')
    }
  })
})

describe('S1 옛 맥 — 보내지 않는다', () => {
  it('맥이 open 을 알리지 않으면 supported 거짓·요청 null·송신 0', () => {
    const { connection, store } = setup()
    connection.supports = false
    connection.emit({ kind: 'live', attempt: 2, reason: 'connect' })
    expect(store.getSnapshot().supported).toBe(false)
    expect(store.request({ op: NEW_CHAT, origin: 'home' })).toBeNull()
    expect(connection.sent).toEqual([])
  })
  it('연결 뒤 open 을 알리면 켜진다', () => {
    const { connection, store } = setup()
    connection.supports = false
    connection.emit({ kind: 'live', attempt: 1, reason: 'connect' })
    connection.supports = true
    connection.emit({ kind: 'live', attempt: 1, reason: 'connect' })
    expect(store.getSnapshot().supported).toBe(true)
  })
})

describe('H8 결과 전 잠금', () => {
  it('두 번 눌러도 한 번만 보낸다 — 결과 뒤 다시 보낼 수 있다', () => {
    const { connection, store } = setup()
    const id = store.request({ op: NEW_CHAT, origin: 'home' })
    expect(id).not.toBeNull()
    expect(store.request({ op: NEW_CHAT, origin: 'home' })).toBeNull()
    expect(store.request({ op: { kind: 'trust.accept', channel: 'p' }, origin: 'channel:p' })).toBeNull()
    expect(connection.sent).toHaveLength(1)
    connection.result({ id: id ?? '', reason: 'failed' })
    expect(store.getSnapshot().pending).toBeNull()
    expect(store.request({ op: NEW_CHAT, origin: 'home' })).not.toBeNull()
    expect(connection.sent).toHaveLength(2)
  })
  it('소켓이 없어 못 보내면 잠그지 않는다', () => {
    const { connection, store } = setup()
    connection.canSend = false
    expect(store.request({ op: NEW_CHAT, origin: 'home' })).toBeNull()
    expect(store.getSnapshot().pending).toBeNull()
  })
  it('다른 id 의 결과는 무시', () => {
    const { connection, store } = setup()
    store.request({ op: NEW_CHAT, origin: 'home' })
    connection.result({ id: 'someone-else', channel: 'p' })
    expect(store.getSnapshot().pending).not.toBeNull()
  })
})

describe('S9 결과 뒤 이동 — 요청 화면에 머물렀고 앱이 앞일 때만', () => {
  it('① 머묾 → 이동(한 번만)', () => {
    const { connection, store } = setup()
    store.enter('home')
    const id = store.request({ op: NEW_CHAT, origin: 'home' }) ?? ''
    connection.result({ id, channel: 'p-new' })
    expect(store.getSnapshot().last).toMatchObject({ navigate: true, outcome: { ok: true, channel: 'p-new' } })
    store.consume(id)
    expect(store.getSnapshot().last?.navigate).toBe(false)
  })
  it('② 결과 전에 다른 화면으로(떠남) → 이동 없음, 결과는 남는다', () => {
    const { connection, store } = setup()
    store.enter('home')
    const id = store.request({ op: NEW_CHAT, origin: 'home' }) ?? ''
    store.leave('home')
    store.enter('channel:x')
    connection.result({ id, channel: 'p-new' })
    expect(store.getSnapshot().last).toMatchObject({ navigate: false, outcome: { ok: true } })
  })
  it('③ 떠났다 돌아온 뒤 결과 → 이동(결과가 도착한 순간 머물러 있다)', () => {
    const { connection, store } = setup()
    store.enter('home')
    const id = store.request({ op: NEW_CHAT, origin: 'home' }) ?? ''
    store.leave('home')
    store.enter('home')
    connection.result({ id, channel: 'p-new' })
    expect(store.getSnapshot().last?.navigate).toBe(true)
  })
  it('④ 앱이 배경 → 이동 없음', () => {
    const { connection, store } = setup()
    store.enter('home')
    const id = store.request({ op: NEW_CHAT, origin: 'home' }) ?? ''
    store.setActive(false)
    connection.result({ id, channel: 'p-new' })
    expect(store.getSnapshot().last?.navigate).toBe(false)
  })
  it('⑤ 결과 전 재연결(새 시도의 live) → 확인 못 함, 다시 보내지 않는다 · 늦게 온 결과는 무시', () => {
    const { connection, store } = setup()
    store.enter('home')
    const id = store.request({ op: NEW_CHAT, origin: 'home' }) ?? ''
    connection.attempt = 2
    connection.emit({ kind: 'live', attempt: 2, reason: 'connect' })
    expect(store.getSnapshot().last).toMatchObject({ navigate: false, outcome: { ok: false, reason: 'unconfirmed' } })
    expect(connection.sent).toHaveLength(1)
    connection.result({ id, channel: 'p-late' })
    expect(store.getSnapshot().last?.outcome).toEqual({ ok: false, reason: 'unconfirmed' })
  })
  it('같은 시도의 live(정보 갱신)는 대기를 닫지 않는다', () => {
    const { connection, store } = setup()
    store.request({ op: NEW_CHAT, origin: 'home' })
    connection.emit({ kind: 'live', attempt: 1, reason: 'connect' })
    expect(store.getSnapshot().pending).not.toBeNull()
  })
  it('답 없음 마감 → 확인 못 함', () => {
    const { clock, store } = setup()
    store.request({ op: NEW_CHAT, origin: 'home' })
    clock.advance(OPEN_GIVEUP_MS)
    expect(store.getSnapshot().last?.outcome).toEqual({ ok: false, reason: 'unconfirmed' })
    expect(store.getSnapshot().pending).toBeNull()
  })
  it('거절은 이동하지 않는다', () => {
    const { connection, store } = setup()
    store.enter('home')
    const id = store.request({ op: NEW_CHAT, origin: 'home' }) ?? ''
    connection.result({ id, reason: 'not_ready' })
    expect(store.getSnapshot().last).toMatchObject({ navigate: false, outcome: { ok: false, reason: 'not_ready' } })
  })
})

describe('준비 중 기억', () => {
  it('새 대화·새 세션 결과 채널을 잠시 기억한다 — 닫기·신뢰는 아니다', () => {
    const { connection, clock, store } = setup()
    const first = store.request({ op: NEW_CHAT, origin: 'home' }) ?? ''
    connection.result({ id: first, channel: 'p-a' })
    const second = store.request({ op: { kind: 'trust.accept', channel: 'p-b' }, origin: 'channel:p-b' }) ?? ''
    connection.result({ id: second, channel: 'p-b' })
    expect(store.getSnapshot().opened).toEqual(['p-a'])
    clock.advance(10 * 60_000)
    const third = store.request({ op: { kind: 'session.new', worktree: 'w', tool: 'claude' }, origin: 'open' }) ?? ''
    connection.result({ id: third, channel: 'p-c' })
    expect(store.getSnapshot().opened).toEqual(['p-c'])
  })
})

describe('목록 새 칸 · 고르기 레포', () => {
  const base = { type: 'list', epoch: 'e', seq: 1, at: 1, list: { available: true, repos: [], waiting: [] } }
  const openable = {
    repos: [
      { id: 'r1', name: '레포 하나', worktrees: [{ id: 'w1', name: 'main' }] },
      { id: 'r2', name: '레포 둘', worktrees: [] },
      { id: 'r3', name: '레포 셋', worktrees: [{ id: 'w3', name: 'main' }] },
    ],
    profiles: [{ id: 'work', repos: ['r3', 'gone'] }],
  }
  it('openable·trust 를 읽는다 — 워크트리 0 레포는 건너뛴다', () => {
    const message = parseListMessage({ ...base, openable, trust: ['p1'] })
    expect(message?.openable?.repos.map((repo) => repo.id)).toEqual(['r1', 'r3'])
    expect(message?.trust).toEqual(['p1'])
  })
  it('틀린 모양은 그 칸만 버린다 · 목록이 없으면 칸도 없다', () => {
    expect(readOpenable({ repos: 'x' })).toBeNull()
    expect(readOpenable({ repos: [{ id: 'r', name: 'n', worktrees: [{ id: 1 }] }] })).toBeNull()
    expect(readOpenable({ repos: [], profiles: [] })).toBeNull()
    expect(parseListMessage({ ...base, openable: { repos: 1 }, trust: 'x' })).toMatchObject({ list: { available: true } })
    expect(parseListMessage({ ...base, list: { available: false, reason: 'not_running' }, openable, trust: ['p'] })).not.toHaveProperty('openable')
  })
  it('고르기 레포 — 프로필 순서가 있으면 그 레포만, 없으면 전부', () => {
    const read = readOpenable(openable)
    if (read === null) throw new Error('openable')
    expect(pickerRepos({ openable: read, profileId: 'work' }).map((repo) => repo.id)).toEqual(['r3'])
    expect(pickerRepos({ openable: read, profileId: 'home' }).map((repo) => repo.id)).toEqual(['r1', 'r3'])
    expect(pickerRepos({ openable: read, profileId: null }).map((repo) => repo.id)).toEqual(['r1', 'r3'])
  })
})
