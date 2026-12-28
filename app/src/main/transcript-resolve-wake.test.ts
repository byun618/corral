// 그 pane 의 상태 발행이 못 찾은 세션 참조의 재탐색을 다시 이르게 한다 (CORR-53 C1).
// 실제 파일 · 실제 판독 입구(`readSessionDigests`) · main 이 push 마다 부르는 `wakeUnresolvedOnPublish` 그대로, 시계만 고정한다.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentSessionRef, AgentStatus } from '../shared/types'

const logged = vi.hoisted(() => {
  const list: { event: string; data: Record<string, unknown> }[] = []
  return list
})
vi.mock('./log.js', () => ({ log: (event: string, data: Record<string, unknown>) => logged.push({ event, data }) }))

const { RESOLVE_EAGER_MS, RESOLVE_RETRY_MS, RESOLVE_WAKE_COOLDOWN_MS, clearTranscriptCache, readSessionDigests, wakeUnresolvedOnPublish } = await import('./transcript')

const POLL = 1500
const ID = '53535353-2222-4333-8444-555555555555'
const OTHER_ID = '53535353-2222-4333-8444-666666666666'
const ref: AgentSessionRef = { kind: 'id', agent: 'claude', source: 'herdr:claude', id: ID }
const otherRef: AgentSessionRef = { kind: 'id', agent: 'claude', source: 'herdr:claude', id: OTHER_ID }
const PANE = 'w7:p1'
const OTHER = 'w7:p2'

let home = ''
let realHome: string | undefined
let file = ''
beforeEach(() => {
  realHome = process.env['HOME']
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'c53-wake-'))
  process.env['HOME'] = home
  const dir = path.join(home, '.claude', 'projects', 'c53')
  fs.mkdirSync(dir, { recursive: true })
  file = path.join(dir, `${ID}.jsonl`)
  clearTranscriptCache()
  logged.length = 0
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  if (realHome === undefined) delete process.env['HOME']
  else process.env['HOME'] = realHome
  fs.rmSync(home, { recursive: true, force: true })
  clearTranscriptCache()
})

const user = JSON.stringify({ type: 'user', sessionId: ID, timestamp: '2026-12-25T00:42:15.000Z', message: { role: 'user', content: '점심 메뉴 질문 해 줘' } })
const question = JSON.stringify({ type: 'assistant', sessionId: ID, timestamp: '2026-12-25T00:42:17.000Z', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_q1', name: 'AskUserQuestion', input: { questions: [{ question: '점심 뭐 먹을까?', options: [{ label: '김밥' }, { label: '라면' }] }] } }] } })
/** 첫 발화 — Claude Code 가 기록 파일을 이때 만든다. 곧 질문 tool_use 가 붙는다. */
const firstPrompt = (): void => fs.writeFileSync(file, `${user}\n${question}\n`)

/**
 * 판독 주기 하나 — 그 pane 의 질문 수와 이번 주기에 그 참조의 디스크를 훑었나(`statOnly` 가 아니면 훑었다).
 * 다른 pane 의 참조(파일 없음)도 같은 시각에 읽는다 — 훑은 횟수는 그 pane 몫만 세려고 따로 부른다.
 */
function cycle(at: number): { questions: number; scanned: boolean } {
  vi.setSystemTime(at)
  const read = readSessionDigests(new Map([[PANE, ref]]))
  readSessionDigests(new Map([[OTHER, otherRef]]))
  const digest = read.digests.get(PANE)
  if (digest === undefined) throw new Error('지문 없음')
  return { questions: digest.pendingQuestions?.length ?? 0, scanned: read.cost.statOnly === 0 }
}

/** 그 pane 몫의 재탐색 로그. */
const wakesOf = (paneId: string) => logged.filter((entry) => entry.event === 'transcript.resolve_wake' && entry.data['paneId'] === paneId)

/** main 이 store 변경(push)마다 넘기는 지금 pane 전부. */
function publish(input: { at: number; mine: AgentStatus; other: AgentStatus }): void {
  vi.setSystemTime(input.at)
  wakeUnresolvedOnPublish([
    { paneId: PANE, agentStatus: input.mine, agentSession: ref },
    { paneId: OTHER, agentStatus: input.other, agentSession: otherRef },
  ])
}

/** 지금 pane 목록을 그대로 넘긴다 — 사라진 pane·참조 없는 pane 장면용. */
function publishPanes(input: { at: number; panes: { paneId: string; agentStatus: AgentStatus; agentSession: AgentSessionRef | null }[] }): void {
  vi.setSystemTime(input.at)
  wakeUnresolvedOnPublish(input.panes)
}

/** 대화를 열고(둘 다 idle 로 처음 보임) 파일 없이 105초 — 1.5초 주기로 읽어 throttled 상태에 들어간다. 마지막 주기 시각을 준다. */
function idleOpen(): number {
  publish({ at: 0, mine: 'idle', other: 'idle' })
  let at = 0
  for (; at <= 105_000; at += POLL) expect(cycle(at).questions).toBe(0)
  return at - POLL
}

/** 파일이 생긴 뒤 질문 지문이 처음 보인 주기 시각 — `until` 까지 못 보면 null. */
function seenAfter(input: { from: number; until: number }): number | null {
  for (let at = input.from; at <= input.until; at += POLL) if (cycle(at).questions > 0) return at
  return null
}

describe('C1 그 pane 의 상태 발행 → 못 찾은 참조를 다시 이르게 훑는다', () => {
  it('ⓐ throttled 참조 → 그 pane working 발행 → 첫 발화 파일 → 파일이 생긴 다음 주기에 질문 1건 · 로그 한 줄', () => {
    const last = idleOpen()
    publish({ at: last + 750, mine: 'working', other: 'idle' })
    vi.setSystemTime(last + 900)
    firstPrompt()
    const next = cycle(last + POLL)
    expect(next.questions, '파일이 생긴 다음 주기 — 기대 1건').toBe(1)
    const wakes = wakesOf(PANE)
    expect(wakes).toHaveLength(1)
    expect(wakes[0]?.data).toMatchObject({ paneId: PANE, agent: 'claude', from: 'idle', to: 'working', throttled: true })
  })

  it('ⓑ 발행 뒤 몇 주기 지나서 파일이 생겨도 생긴 다음 주기에 1건', () => {
    const last = idleOpen()
    publish({ at: last + 750, mine: 'working', other: 'idle' })
    let at = last + POLL
    for (let n = 0; n < 6; n += 1, at += POLL) expect(cycle(at).questions).toBe(0)
    vi.setSystemTime(at - 600)
    firstPrompt()
    expect(cycle(at).questions, '발행 뒤 6주기 지나 생긴 파일 — 다음 주기 기대 1건').toBe(1)
  })

  it('ⓒ working 없이 blocked 로 바로 와도 같다', () => {
    const last = idleOpen()
    publish({ at: last + 750, mine: 'blocked', other: 'idle' })
    vi.setSystemTime(last + 900)
    firstPrompt()
    expect(cycle(last + POLL).questions, 'idle → blocked 발행 — 기대 1건').toBe(1)
  })

  it('ⓓ 다른 pane 의 발행만 있으면 이르게 되지 않는다 — 기존 15초 격자 그대로', () => {
    const last = idleOpen()
    publish({ at: last + 750, mine: 'idle', other: 'working' })
    vi.setSystemTime(last + 900)
    firstPrompt()
    expect(cycle(last + POLL).questions).toBe(0)
    // 같은 상태 재발행도 계기가 아니다.
    publish({ at: last + POLL + 750, mine: 'idle', other: 'blocked' })
    // 대조 — 발행이 아예 없는 판(같은 시각표)에서 질문이 처음 보이는 주기와 같다.
    const seen = seenAfter({ from: last + 2 * POLL, until: last + 30_000 })
    expect(wakesOf(PANE)).toHaveLength(0)
    // 다른 pane 자신의 참조는 그 pane 발행으로 깨어난다 — 판별이 pane 단위다.
    expect(wakesOf(OTHER)).toHaveLength(2)

    clearTranscriptCache()
    fs.rmSync(file)
    idleOpen()
    vi.setSystemTime(last + 900)
    firstPrompt()
    const control = seenAfter({ from: last + POLL, until: last + 30_000 })
    if (control === null) throw new Error('대조 판에서 30초 안에 질문 없음')
    expect(control - last).toBeGreaterThan(POLL)
    expect(seen).toBe(control)
  })

  it('ⓔ 비용 의도 — 발행 없는 throttled 참조는 15초에 한 번만, 발행 한 번 뒤 매 주기 훑기는 30초 이하 뒤 15초 간격', () => {
    publish({ at: 0, mine: 'idle', other: 'idle' })
    const scans: number[] = []
    let at = 0
    for (; at <= 105_000; at += POLL) if (cycle(at).scanned) scans.push(at)
    // 발행 없는 구간: 30초가 지난 뒤로는 간격이 15초 이상.
    const throttled = scans.filter((time) => time >= RESOLVE_EAGER_MS)
    expect(throttled.length).toBeGreaterThan(0)
    for (let index = 1; index < throttled.length; index += 1) expect(throttled[index]! - throttled[index - 1]!).toBeGreaterThanOrEqual(RESOLVE_RETRY_MS)
    expect(throttled.length).toBeLessThanOrEqual(Math.ceil((105_000 - RESOLVE_EAGER_MS) / RESOLVE_RETRY_MS))

    // 발행 한 번 — 파일은 끝내 안 생긴다(영영 안 생기는 참조).
    const woke = at - POLL + 750
    publish({ at: woke, mine: 'working', other: 'idle' })
    const after: number[] = []
    for (; at <= woke + 120_000; at += POLL) if (cycle(at).scanned) after.push(at)
    const eager = after.filter((time) => time < woke + RESOLVE_EAGER_MS)
    const tail = after.filter((time) => time >= woke + RESOLVE_EAGER_MS)
    // 발행 뒤 30초는 매 주기.
    expect(eager.length).toBe(Math.ceil(RESOLVE_EAGER_MS / POLL))
    for (let index = 1; index < eager.length; index += 1) expect(eager[index]! - eager[index - 1]!).toBe(POLL)
    // 그 뒤로는 다시 15초 간격 — 매 주기 훑기가 유한하다.
    expect(tail.length).toBeGreaterThan(0)
    expect(tail[0]! - eager[eager.length - 1]!).toBeGreaterThanOrEqual(RESOLVE_RETRY_MS)
    for (let index = 1; index < tail.length; index += 1) expect(tail[index]! - tail[index - 1]!).toBeGreaterThanOrEqual(RESOLVE_RETRY_MS)
  })
})

// CORR-53 r2 — 장면 표 S1~S9(reviews.md r1 수정 명세). 기존 C1 ⓐ~ⓔ 가 덮는 부류는 raw/claude/r2-scenes.md 에 이름을 적는다.
describe('r2 장면 표 — 계기·재연결·비용 상한', () => {
  const mine = (agentStatus: AgentStatus) => ({ paneId: PANE, agentStatus, agentSession: ref })
  const other = (agentStatus: AgentStatus) => ({ paneId: OTHER, agentStatus, agentSession: otherRef })

  it('S1 working → blocked 전이도 계기 — 파일이 생긴 다음 주기에 1건', () => {
    publish({ at: 0, mine: 'working', other: 'idle' })
    let at = 0
    for (; at <= 105_000; at += POLL) cycle(at)
    const last = at - POLL
    publish({ at: last + 750, mine: 'blocked', other: 'idle' })
    vi.setSystemTime(last + 900)
    firstPrompt()
    expect(cycle(last + POLL).questions, 'working → blocked — 기대 1건').toBe(1)
    expect(wakesOf(PANE)[0]?.data).toMatchObject({ trigger: 'transition', from: 'working', to: 'blocked', woke: true })
  })

  it('S2 참조 없는 pane 의 전이는 계기 아님 — 참조가 붙은 뒤에도 그 전이로 깨지 않는다', () => {
    const last = idleOpen()
    publishPanes({ at: last + 300, panes: [{ ...mine('idle'), agentSession: null }, other('idle')] })
    publishPanes({ at: last + 600, panes: [{ ...mine('working'), agentSession: null }, other('idle')] })
    publishPanes({ at: last + 700, panes: [mine('working'), other('idle')] })
    vi.setSystemTime(last + 900)
    firstPrompt()
    expect(cycle(last + POLL).questions).toBe(0)
    expect(wakesOf(PANE)).toHaveLength(0)
  })

  it('S3 앱 첫 관측(못 찾은 참조 없음) — 이미 working 이어도 아무 일 없고, 첫 판독은 평소대로 찾는다', () => {
    publish({ at: 0, mine: 'working', other: 'blocked' })
    expect(logged.filter((entry) => entry.event === 'transcript.resolve_wake')).toHaveLength(0)
    vi.setSystemTime(100)
    firstPrompt()
    expect(cycle(POLL).questions).toBe(1)
  })

  it('S4 같은 세션 재연결 — 빈 목록 뒤 스냅샷에서 이미 working/blocked 면 다음 주기에 1건(파일이 새로 생김·이미 있음)', () => {
    for (const status of ['working', 'blocked'] satisfies AgentStatus[]) {
      for (const fileFirst of [false, true]) {
        clearTranscriptCache()
        logged.length = 0
        if (fs.existsSync(file)) fs.rmSync(file)
        const last = idleOpen()
        publishPanes({ at: last + 100, panes: [] })
        if (fileFirst) {
          vi.setSystemTime(last + 200)
          firstPrompt()
        }
        publishPanes({ at: last + 750, panes: [mine(status), other('idle')] })
        if (!fileFirst) {
          vi.setSystemTime(last + 900)
          firstPrompt()
        }
        expect(cycle(last + POLL).questions, `재연결 ${status} · 파일 먼저 ${String(fileFirst)} — 기대 1건`).toBe(1)
        expect(wakesOf(PANE)[0]?.data).toMatchObject({ trigger: 'reappear', from: null, to: status, woke: true })
      }
    }
  })

  it('S5 같은 재연결에서 idle·done·unknown 으로 다시 보이면 깨우지 않는다 — 15초 격자 그대로', () => {
    for (const status of ['idle', 'done', 'unknown'] satisfies AgentStatus[]) {
      clearTranscriptCache()
      logged.length = 0
      if (fs.existsSync(file)) fs.rmSync(file)
      const last = idleOpen()
      publishPanes({ at: last + 100, panes: [] })
      publishPanes({ at: last + 750, panes: [mine(status), other('idle')] })
      vi.setSystemTime(last + 900)
      firstPrompt()
      expect(cycle(last + POLL).questions, `재연결 ${status} — 기대 0건`).toBe(0)
      expect(wakesOf(PANE), `재연결 ${status} — 깨우기 로그 기대 0`).toHaveLength(0)
    }
  })

  it('S6 목록에서 사라졌다 같은 id 로 다시 보이면 처음 보는 pane — working 이던 pane 이 idle 로 돌아와도 전이로 세지 않는다', () => {
    const last = idleOpen()
    publish({ at: last + 100, mine: 'working', other: 'idle' })
    // 그 깨우기의 창이 끝나고(파일 없음) 쿨다운도 지난 뒤 — 깨울 수 있는 상태에서 사라졌다 돌아온다.
    let at = last + POLL
    const back = last + RESOLVE_WAKE_COOLDOWN_MS + 10_000
    for (; at < back; at += POLL) cycle(at)
    logged.length = 0
    publishPanes({ at: back, panes: [other('idle')] })
    publishPanes({ at: back + 100, panes: [mine('idle'), other('idle')] })
    expect(wakesOf(PANE), 'working → (사라짐) → idle — 전이 아님').toHaveLength(0)
    publishPanes({ at: back + 200, panes: [other('idle')] })
    publishPanes({ at: back + 300, panes: [mine('blocked'), other('idle')] })
    vi.setSystemTime(back + 400)
    firstPrompt()
    expect(cycle(at).questions, '사라졌다 blocked 로 다시 보임 — 기대 1건').toBe(1)
    expect(wakesOf(PANE).map((entry) => entry.data['trigger'])).toEqual(['reappear'])
  })

  it('S7 영영 안 생기는 참조 + 21초마다 전이 600초 — 실제 훑기 ≤ 116(발행 없음의 2배)', () => {
    const count = (flap: boolean): number => {
      clearTranscriptCache()
      publish({ at: 0, mine: 'idle', other: 'idle' })
      let scans = 0
      let status: AgentStatus = 'idle'
      let nextFlip = 21_000
      for (let at = 0; at <= 600_000; at += POLL) {
        while (flap && nextFlip <= at) {
          status = status === 'idle' ? 'working' : 'idle'
          publish({ at: nextFlip, mine: status, other: 'idle' })
          nextFlip += 21_000
        }
        if (cycle(at).scanned) scans += 1
      }
      return scans
    }
    const quiet = count(false)
    const flapping = count(true)
    console.log(`S7 훑기 — 발행 없음 ${quiet} · 21초 전이 ${flapping} (401주기)`)
    expect(quiet).toBe(58)
    expect(flapping).toBeLessThanOrEqual(2 * quiet)
    // 막힌 깨우기도 로그로 구별된다.
    expect(wakesOf(PANE).some((entry) => entry.data['woke'] === false)).toBe(true)
  })

  it('S8 기동 중 잦은 전이(처음 30초 안) 뒤 108초 첫 발화 — 다음 주기에 1건(상한이 막지 않는다)', () => {
    publish({ at: 0, mine: 'unknown', other: 'idle' })
    let at = 0
    const flips: [number, AgentStatus][] = [[2000, 'idle'], [5000, 'unknown'], [8000, 'idle'], [20_000, 'working'], [26_000, 'idle']]
    // 첫 발화를 108초로 — 다음 주기(109.5초)가 15초 격자의 훑기 주기(106.5·121.5초)와 겹치지 않아, 상한이 깨우기를 막으면 질문 단언이 실패한다(C2 변이 f).
    for (; at <= 108_000; at += POLL) {
      for (const [time, status] of flips) if (time > at - POLL && time <= at) publish({ at: time, mine: status, other: 'idle' })
      cycle(at)
    }
    const last = at - POLL
    publish({ at: last + 750, mine: 'working', other: 'idle' })
    vi.setSystemTime(last + 900)
    firstPrompt()
    expect(cycle(last + POLL).questions, '기동 전이 뒤 첫 발화 — 기대 1건').toBe(1)
    expect(wakesOf(PANE).at(-1)?.data).toMatchObject({ woke: true, counted: true })
  })

  it('S9 깨우기 창이 파일 없이 끝나고 쿨다운 안의 전이는 막히고(로그 woke:false), 쿨다운 뒤 진짜 첫 발화는 다음 주기에 1건', () => {
    const last = idleOpen()
    publish({ at: last + 750, mine: 'working', other: 'idle' })
    let at = last + POLL
    publish({ at: at + 10_000, mine: 'idle', other: 'idle' })
    const blockedWake = wakesOf(PANE).at(-1)?.data
    expect(blockedWake).toMatchObject({ woke: false, to: 'idle' })
    const real = last + 750 + RESOLVE_WAKE_COOLDOWN_MS + 1000
    for (; at < real; at += POLL) expect(cycle(at).questions).toBe(0)
    publish({ at: real, mine: 'working', other: 'idle' })
    vi.setSystemTime(real + 100)
    firstPrompt()
    expect(cycle(at).questions, '쿨다운 뒤 첫 발화 — 기대 1건').toBe(1)
    expect(wakesOf(PANE).at(-1)?.data).toMatchObject({ woke: true, counted: true })
  })
})
