// LIFE-855 폰 알림 통로 — 결정 표(C2)·자리 비움(C3)·입력 필요만(C4)·다시 보내기(C6). 순수 함수와 허브만(서버 없이).
import { describe, expect, it } from 'vitest'
import { DEFAULT_PHONE_FILTER, phoneFollows, type PhoneNotifyDecision, type PhoneNotifyFilter } from '../../shared/phone-notify.js'
import { deviceAllows, measureAway, NOTIFY_BUFFER_LIMIT, NOTIFY_BUFFER_MAX_AGE_MS, NotifyHub, type AwayState } from './notify.js'

const EPOCH = 'epoch-a'

function decision(input: Partial<PhoneNotifyDecision> & { id: string }): PhoneNotifyDecision {
  return { kind: 'completed', wait: null, at: 1000, decision: 'surface', channel: 'w1:p1', worktree: 'wt-a', title: '작업 A', ...input }
}

type Frame = { type: string; epoch?: string; seq?: number; event?: { id: string }; events?: { seq: number; event: { id: string } }[] }

function hub(input: { filters?: Map<string, PhoneNotifyFilter>; away?: () => AwayState; now?: () => number; epoch?: string; save?: () => boolean } = {}) {
  const filters = input.filters ?? new Map<string, PhoneNotifyFilter>()
  const logs: { tag: string; fields?: Record<string, unknown> }[] = []
  const notify = new NotifyHub({
    filterOf: (device) => filters.get(device) ?? DEFAULT_PHONE_FILTER,
    saveFilter: ({ device, filter }) => {
      if (input.save !== undefined && !input.save()) return false
      filters.set(device, filter)
      return true
    },
    away: input.away ?? (() => 'idle'),
    log: (tag, fields) => logs.push({ tag, fields }),
    now: input.now,
    epoch: input.epoch ?? EPOCH,
  })
  const frames = new Map<string, Frame[]>()
  const attach = (device: string, since: { epoch: string; seq: number } | null = null) => {
    const list: Frame[] = []
    frames.set(device, list)
    const stop = notify.subscribe({ device, since, sink: (text) => list.push(JSON.parse(text)) })
    return { list, stop }
  }
  return { notify, filters, logs, attach }
}

const liveIds = (frames: Frame[]): string[] => frames.filter((frame) => frame.type === 'notify').map((frame) => frame.event?.id ?? '')

describe('C2 결정 표 — 데스크톱 설정·워커 규칙이 폰에 걸린다 (Q4)', () => {
  // 억제 사유는 렌더러 판정(`suppressedBy`)이 정한다 — kind_off 는 「완료 끔이면 완료·실패·중단」, 「입력 필요 끔이면 입력」 이 그 사유로 온다.
  const table: { name: string; decision: PhoneNotifyDecision['decision']; kind: PhoneNotifyDecision['kind']; phone: boolean }[] = [
    { name: 'disabled(알림 전체 꺼짐) → 폰 0', decision: 'disabled', kind: 'completed', phone: false },
    { name: 'disabled 입력 필요도 → 폰 0', decision: 'disabled', kind: 'input', phone: false },
    { name: 'kind_off — notifyTaskComplete 끔: 완료 → 폰 0', decision: 'kind_off', kind: 'completed', phone: false },
    { name: 'kind_off — notifyTaskComplete 끔: 실패 → 폰 0', decision: 'kind_off', kind: 'failed', phone: false },
    { name: 'kind_off — notifyTaskComplete 끔: 중단 → 폰 0', decision: 'kind_off', kind: 'interrupted', phone: false },
    { name: 'notifyTaskComplete 끔이어도 입력 필요(surface) → 감', decision: 'surface', kind: 'input', phone: true },
    { name: 'kind_off — notifyInputNeeded 끔: 입력 필요 → 폰 0', decision: 'kind_off', kind: 'input', phone: false },
    { name: 'notifyInputNeeded 끔이어도 완료(surface) → 감', decision: 'surface', kind: 'completed', phone: true },
    { name: 'worker(워커 완료) → 폰 0', decision: 'worker', kind: 'completed', phone: false },
    { name: '워커 입력 필요(사유 없음 — surface) → 감', decision: 'surface', kind: 'input', phone: true },
    { name: 'watching(보고 있음)으로만 억제 → 폰은 감', decision: 'watching', kind: 'completed', phone: true },
    { name: 'cooldown 으로만 억제 → 폰은 감', decision: 'cooldown', kind: 'input', phone: true },
    { name: '억제 없음(surface) → 감', decision: 'surface', kind: 'failed', phone: true },
  ]
  for (const row of table) {
    it(row.name, () => {
      expect(phoneFollows(row.decision)).toBe(row.phone)
      const { notify, attach } = hub()
      const device = attach('dev-1')
      notify.publish(decision({ id: `${row.kind}:w1:p1:1`, kind: row.kind, decision: row.decision }))
      expect(liveIds(device.list)).toEqual(row.phone ? [`${row.kind}:w1:p1:1`] : [])
    })
  }

  it('따르지 않는 결정은 버퍼에도 없다 — 재접속에도 0', () => {
    const { notify, attach } = hub()
    const first = attach('dev-1')
    notify.publish(decision({ id: 'completed:w1:p1:1', decision: 'kind_off' }))
    first.stop()
    const again = attach('dev-1', { epoch: EPOCH, seq: 0 })
    expect(again.list[0]?.events).toEqual([])
  })

  it('notifySuppressWhenFocused 는 폰에 걸리지 않는다 — 그 설정이 낸 사유(watching)는 따르지 않는다', () => {
    expect(phoneFollows('watching')).toBe(true)
  })
})

describe('C3 자리 비움 필터 — 보낼 때마다 새로 잰다', () => {
  const awayOn: PhoneNotifyFilter = { awayOnly: true, inputOnly: false }
  const awayOff: PhoneNotifyFilter = { awayOnly: false, inputOnly: false }
  const event = { kind: 'completed' as const }

  it('켬: locked → 감 · idle → 감 · active → 안 감 · unknown → 감', () => {
    expect(deviceAllows({ event, filter: awayOn, away: 'locked' })).toBe(true)
    expect(deviceAllows({ event, filter: awayOn, away: 'idle' })).toBe(true)
    expect(deviceAllows({ event, filter: awayOn, away: 'active' })).toBe(false)
    expect(deviceAllows({ event, filter: awayOn, away: 'unknown' })).toBe(true)
  })

  it('측정 실패(던짐) → 모름 → 감', () => {
    expect(measureAway(() => { throw new Error('측정 불가') })).toBe('unknown')
    const { notify, attach } = hub({ filters: new Map([['dev-1', awayOn]]), away: () => { throw new Error('측정 불가') } })
    const device = attach('dev-1')
    notify.publish(decision({ id: 'completed:w1:p1:1' }))
    expect(liveIds(device.list)).toEqual(['completed:w1:p1:1'])
  })

  it('끔: 상태 무관 감', () => {
    for (const away of ['active', 'idle', 'locked', 'unknown'] as const) expect(deviceAllows({ event, filter: awayOff, away })).toBe(true)
  })

  it('보낼 때마다 측정한다 — 캐시하지 않는다(active → idle 사이 요청 없이 바뀌어도 다음 사건은 새 값)', () => {
    let state: AwayState = 'active'
    let calls = 0
    const { notify, attach } = hub({ filters: new Map([['dev-1', awayOn]]), away: () => { calls += 1; return state } })
    const device = attach('dev-1')
    notify.publish(decision({ id: 'completed:w1:p1:1' }))
    state = 'idle'
    notify.publish(decision({ id: 'completed:w1:p1:2' }))
    state = 'active'
    notify.publish(decision({ id: 'completed:w1:p1:3' }))
    expect(liveIds(device.list)).toEqual(['completed:w1:p1:2'])
    expect(calls).toBe(3)
  })

  it('기기마다 그 기기 값 — 한 사건이 켠 기기엔 안 가고 끈 기기엔 간다', () => {
    const { notify, attach } = hub({ filters: new Map([['on', awayOn], ['off', awayOff]]), away: () => 'active' })
    const on = attach('on')
    const off = attach('off')
    notify.publish(decision({ id: 'completed:w1:p1:1' }))
    expect(liveIds(on.list)).toEqual([])
    expect(liveIds(off.list)).toEqual(['completed:w1:p1:1'])
  })
})

describe('C4 입력 필요만 필터', () => {
  it('켬: input 만 감, completed·failed·interrupted 안 감', () => {
    const filter: PhoneNotifyFilter = { awayOnly: false, inputOnly: true }
    expect(deviceAllows({ event: { kind: 'input' }, filter, away: 'active' })).toBe(true)
    for (const kind of ['completed', 'failed', 'interrupted'] as const) expect(deviceAllows({ event: { kind }, filter, away: 'active' })).toBe(false)
  })

  it('끔: 넷 다 감', () => {
    const filter: PhoneNotifyFilter = { awayOnly: false, inputOnly: false }
    for (const kind of ['completed', 'failed', 'interrupted', 'input'] as const) expect(deviceAllows({ event: { kind }, filter, away: 'active' })).toBe(true)
  })

  it('허브 — 입력 필요만 켠 기기는 완료를 받지 않는다', () => {
    const { notify, attach } = hub({ filters: new Map([['dev-1', { awayOnly: false, inputOnly: true }]]) })
    const device = attach('dev-1')
    notify.publish(decision({ id: 'completed:w1:p1:1' }))
    notify.publish(decision({ id: 'input:w1:p1:2', kind: 'input', wait: 'question' }))
    expect(liveIds(device.list)).toEqual(['input:w1:p1:2'])
  })
})

describe('C6 재접속 다시 보내기', () => {
  const replayOf = (frames: Frame[]) => {
    const replay = frames.find((frame) => frame.type === 'notify.replay')
    if (replay === undefined) throw new Error('notify.replay 없음')
    return replay
  }

  it('장면 1 — 놓친 것 0: 빈 replay(워터마크만)', () => {
    const { notify, attach } = hub()
    const first = attach('dev-1')
    notify.publish(decision({ id: 'completed:w1:p1:1' }))
    const seen = first.list.find((frame) => frame.type === 'notify')
    first.stop()
    const again = attach('dev-1', { epoch: EPOCH, seq: seen?.seq ?? -1 })
    expect(replayOf(again.list)).toEqual({ type: 'notify.replay', epoch: EPOCH, seq: 1, events: [] })
  })

  it('장면 2 — 놓친 것 1: 그 사건 하나', () => {
    const { notify, attach } = hub()
    const first = attach('dev-1')
    first.stop()
    notify.publish(decision({ id: 'completed:w1:p1:1' }))
    const again = attach('dev-1', { epoch: EPOCH, seq: 0 })
    expect(replayOf(again.list).events?.map((entry) => entry.event.id)).toEqual(['completed:w1:p1:1'])
  })

  it('장면 3 — 놓친 것 2 이상: 전부 한 replay 로(요약은 폰이 고른다)', () => {
    const { notify, attach } = hub()
    notify.publish(decision({ id: 'completed:w1:p1:1' }))
    notify.publish(decision({ id: 'input:w1:p2:2', kind: 'input', wait: 'permission', channel: 'w1:p2' }))
    notify.publish(decision({ id: 'failed:w1:p3:3', kind: 'failed', channel: 'w1:p3' }))
    const again = attach('dev-1', { epoch: EPOCH, seq: 1 })
    const replay = replayOf(again.list)
    expect(replay.events?.map((entry) => [entry.seq, entry.event.id])).toEqual([[2, 'input:w1:p2:2'], [3, 'failed:w1:p3:3']])
    expect(replay.seq).toBe(3)
  })

  it('장면 4 — 같은 id 는 두 번 버퍼에 들지 않는다(실시간·다시 보내기 겹침은 폰이 id 로 거른다)', () => {
    const { notify, attach } = hub()
    const live = attach('dev-1')
    notify.publish(decision({ id: 'completed:w1:p1:1' }))
    notify.publish(decision({ id: 'completed:w1:p1:1' }))
    expect(liveIds(live.list)).toEqual(['completed:w1:p1:1'])
    const again = attach('dev-2', { epoch: EPOCH, seq: 0 })
    expect(replayOf(again.list).events?.map((entry) => entry.event.id)).toEqual(['completed:w1:p1:1'])
  })

  it('장면 5 — epoch 가 바뀌면(맥 앱 재기동) 다시 보내기 0', () => {
    const before = hub({ epoch: 'epoch-old' })
    before.notify.publish(decision({ id: 'completed:w1:p1:1' }))
    const after = hub({ epoch: 'epoch-new' })
    after.notify.publish(decision({ id: 'completed:w1:p1:2' }))
    const again = after.attach('dev-1', { epoch: 'epoch-old', seq: 0 })
    expect(replayOf(again.list)).toEqual({ type: 'notify.replay', epoch: 'epoch-new', seq: 1, events: [] })
  })

  it('처음 구독(since 없음) — 다시 보내기 0, 지금 위치만', () => {
    const { notify, attach } = hub()
    notify.publish(decision({ id: 'completed:w1:p1:1' }))
    expect(replayOf(attach('dev-1').list)).toEqual({ type: 'notify.replay', epoch: EPOCH, seq: 1, events: [] })
  })

  it('기기 필터는 보낼 때 그 기기 값으로 — 끊긴 사이 바꾼 필터가 다시 보내기에 걸린다', () => {
    const filters = new Map<string, PhoneNotifyFilter>([['dev-1', { awayOnly: false, inputOnly: false }]])
    const { notify, attach } = hub({ filters, away: () => 'active' })
    notify.publish(decision({ id: 'completed:w1:p1:1' }))
    notify.publish(decision({ id: 'input:w1:p1:2', kind: 'input', wait: 'question' }))
    filters.set('dev-1', { awayOnly: false, inputOnly: true })
    const again = attach('dev-1', { epoch: EPOCH, seq: 0 })
    expect(replayOf(again.list).events?.map((entry) => entry.event.id)).toEqual(['input:w1:p1:2'])
    filters.set('dev-1', { awayOnly: true, inputOnly: false })
    const away = attach('dev-1', { epoch: EPOCH, seq: 0 })
    expect(replayOf(away.list).events).toEqual([])
  })

  it('장면 6 — 연결된 채 기기 필터가 거른 사건은 놓친 것이 아니다(active 동안 c1~c3 → idle 로 옛 워터마크 재구독 → 0)', () => {
    let away: AwayState = 'active'
    const { notify, attach } = hub({ filters: new Map([['dev-1', { awayOnly: true, inputOnly: false }]]), away: () => away })
    const live = attach('dev-1')
    for (const n of [1, 2, 3]) notify.publish(decision({ id: `completed:w1:p1:c${n}` }))
    expect(liveIds(live.list)).toEqual([])
    live.stop()
    away = 'idle'
    // 폰 워터마크는 거른 사건을 받은 적이 없어 0 그대로 — resume·재접속 재구독.
    const again = attach('dev-1', { epoch: EPOCH, seq: 0 })
    expect(replayOf(again.list).events).toEqual([])
    expect(replayOf(again.list).seq).toBe(3)
  })

  it('장면 6 대조 — 끊긴 동안 난 사건은 여전히 다시 보낸다(거른 것만 빠진다)', () => {
    let away: AwayState = 'active'
    const { notify, attach } = hub({ filters: new Map([['dev-1', { awayOnly: true, inputOnly: false }]]), away: () => away })
    const live = attach('dev-1')
    notify.publish(decision({ id: 'completed:w1:p1:c1' }))
    live.stop()
    notify.publish(decision({ id: 'completed:w1:p1:c2' }))
    away = 'idle'
    const again = attach('dev-1', { epoch: EPOCH, seq: 0 })
    expect(replayOf(again.list).events?.map((entry) => entry.event.id)).toEqual(['completed:w1:p1:c2'])
  })

  it('장면 6 대조 — 연결 중 보냈으나 폰이 못 받은 사건(워터마크 그대로)은 다시 보낸다', () => {
    const { notify, attach } = hub({ filters: new Map([['dev-1', { awayOnly: false, inputOnly: false }]]) })
    const live = attach('dev-1')
    notify.publish(decision({ id: 'completed:w1:p1:1' }))
    expect(liveIds(live.list)).toEqual(['completed:w1:p1:1'])
    live.stop()
    const again = attach('dev-1', { epoch: EPOCH, seq: 0 })
    expect(replayOf(again.list).events?.map((entry) => entry.event.id)).toEqual(['completed:w1:p1:1'])
  })

  it('장면 6 — 거른 기억은 기기별이다(다른 기기의 놓친 것은 그대로)', () => {
    let away: AwayState = 'active'
    const { notify, attach } = hub({ filters: new Map([['on', { awayOnly: true, inputOnly: false }]]), away: () => away })
    attach('on')
    notify.publish(decision({ id: 'completed:w1:p1:1' }))
    away = 'idle'
    expect(replayOf(attach('other', { epoch: EPOCH, seq: 0 }).list).events?.map((entry) => entry.event.id)).toEqual(['completed:w1:p1:1'])
    expect(replayOf(attach('on', { epoch: EPOCH, seq: 0 }).list).events).toEqual([])
  })

  it('거른 기억은 버퍼에서 빠지면 같이 잊는다', () => {
    const { notify, attach } = hub({ filters: new Map([['dev-1', { awayOnly: false, inputOnly: true }]]) })
    attach('dev-1')
    for (let i = 1; i <= NOTIFY_BUFFER_LIMIT + 10; i += 1) notify.publish(decision({ id: `completed:w1:p1:${i}` }))
    expect(notify.filteredCount('dev-1')).toBe(NOTIFY_BUFFER_LIMIT)
  })

  it('거른 기억은 나이(1시간) 정리에서도 같이 잊는다', () => {
    let now = 0
    const { notify, attach } = hub({ filters: new Map([['dev-1', { awayOnly: false, inputOnly: true }]]), now: () => now })
    attach('dev-1')
    notify.publish(decision({ id: 'completed:w1:p1:1' }))
    expect(notify.filteredCount('dev-1')).toBe(1)
    now = NOTIFY_BUFFER_MAX_AGE_MS + 1
    attach('dev-2', { epoch: EPOCH, seq: 0 })
    expect(notify.filteredCount('dev-1')).toBe(0)
  })

  it('버퍼 나이 경계 — 정확히 1시간은 남고 1ms 넘으면 빠진다', () => {
    let now = 0
    const { notify, attach } = hub({ now: () => now })
    notify.publish(decision({ id: 'completed:w1:p1:1' }))
    now = NOTIFY_BUFFER_MAX_AGE_MS
    expect(replayOf(attach('dev-1', { epoch: EPOCH, seq: 0 }).list).events?.map((entry) => entry.event.id)).toEqual(['completed:w1:p1:1'])
    now = NOTIFY_BUFFER_MAX_AGE_MS + 1
    expect(replayOf(attach('dev-2', { epoch: EPOCH, seq: 0 }).list).events).toEqual([])
  })

  it('버퍼 상한 — 최근 50건, 1시간', () => {
    let now = 0
    const { notify, attach } = hub({ now: () => now })
    for (let i = 1; i <= NOTIFY_BUFFER_LIMIT + 5; i += 1) notify.publish(decision({ id: `completed:w1:p1:${i}` }))
    const all = replayOf(attach('dev-1', { epoch: EPOCH, seq: 0 }).list)
    expect(all.events).toHaveLength(NOTIFY_BUFFER_LIMIT)
    expect(all.events?.[0]?.seq).toBe(6)
    now = NOTIFY_BUFFER_MAX_AGE_MS + 1
    notify.publish(decision({ id: 'completed:w1:p1:late' }))
    expect(replayOf(attach('dev-2', { epoch: EPOCH, seq: 0 }).list).events?.map((entry) => entry.event.id)).toEqual(['completed:w1:p1:late'])
  })

  it('다시 보내기는 자리 비움을 그 순간 잰다 — 다시 보낼 것이 없으면 재지 않는다', () => {
    let calls = 0
    const { notify, attach } = hub({ away: () => { calls += 1; return 'idle' } })
    attach('dev-1', { epoch: EPOCH, seq: 0 })
    expect(calls).toBe(0)
    notify.publish(decision({ id: 'completed:w1:p1:1' }))
    const before = calls
    attach('dev-2', { epoch: EPOCH, seq: 0 })
    expect(calls).toBe(before + 1)
  })
})

describe('기기 필터 저장', () => {
  it('성공 → 새 값 · 실패 → 이전 값과 ok:false', () => {
    let allow = true
    const { notify } = hub({ save: () => allow })
    expect(notify.setFilter({ device: 'dev-1', filter: { awayOnly: false, inputOnly: true } })).toEqual({ ok: true, filter: { awayOnly: false, inputOnly: true } })
    allow = false
    expect(notify.setFilter({ device: 'dev-1', filter: { awayOnly: true, inputOnly: false } })).toEqual({ ok: false, filter: { awayOnly: false, inputOnly: true } })
  })
})
