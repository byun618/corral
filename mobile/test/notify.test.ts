// 폰 알림 순수 함수 (LIFE-855) — C7 알림 내용·채널·권한 · C8 누름 → 경로 · C6 다시 보내기 계획 · C9 폰 설정 기본값 · 프로토콜(옛 맥·모양 오류).
import { describe, expect, it } from 'vitest'
import {
  channelOf,
  DEFAULT_NOTIFY_PREFS,
  eventContent,
  NOTIFY_CHANNELS,
  parseNotifyMessage,
  permissionStep,
  readNotifyData,
  replayPlan,
  routeOf,
  summaryContent,
  type NotifyEvent,
} from '../src/core/notify'
import { parseServerMessage } from '../src/core/protocol'

function event(input: Partial<NotifyEvent> & { id: string }): NotifyEvent {
  return { kind: 'completed', wait: null, at: 1, channel: 'w1:p1', worktree: 'wt-a', title: '작업 A', ...input }
}

const loud = { sound: true, badge: true }

describe('C7 알림 내용 — 사건 → 제목·본문·채널', () => {
  it('제목 = worktree 이름 · pane 제목, 본문 = 종류', () => {
    expect(eventContent({ event: event({ id: 'a' }), prefs: loud })).toEqual({ title: 'wt-a · 작업 A', body: '작업 완료', channelId: 'corral-sound-badge', data: { corral: 'event', channel: 'w1:p1' } })
    expect(eventContent({ event: event({ id: 'b', kind: 'failed' }), prefs: loud }).body).toBe('작업 실패')
    expect(eventContent({ event: event({ id: 'c', kind: 'interrupted' }), prefs: loud }).body).toBe('작업 중단')
  })

  it('입력 필요 — 「나를 기다림」 + 대기 종류(여섯 가지), 대기 종류가 없으면 그 밖', () => {
    const waits = ['question', 'permission', 'login', 'trust', 'update', 'other'] as const
    expect(waits.map((wait) => eventContent({ event: event({ id: wait, kind: 'input', wait }), prefs: loud }).body)).toEqual([
      '나를 기다림 — 질문',
      '나를 기다림 — 권한 승인',
      '나를 기다림 — 로그인 필요',
      '나를 기다림 — 신뢰 확인',
      '나를 기다림 — 업데이트 확인',
      '나를 기다림 — 화면 확인 필요',
    ])
    expect(eventContent({ event: event({ id: 'n', kind: 'input', wait: null }), prefs: loud }).body).toBe('나를 기다림 — 화면 확인 필요')
  })

  it('pane 제목이 비면 worktree 이름만', () => {
    expect(eventContent({ event: event({ id: 'a', title: '' }), prefs: loud }).title).toBe('wt-a')
  })

  it('채널 — 소리 × 배지 네 칸, 설정이 고른다', () => {
    expect(NOTIFY_CHANNELS).toHaveLength(4)
    expect(new Set(NOTIFY_CHANNELS.map((channel) => channel.id)).size).toBe(4)
    for (const sound of [true, false]) {
      for (const badge of [true, false]) {
        const channel = channelOf({ sound, badge })
        expect([channel.sound, channel.badge]).toEqual([sound, badge])
        expect(eventContent({ event: event({ id: 'x' }), prefs: { sound, badge } }).channelId).toBe(channel.id)
      }
    }
  })

  it('요약 — 「놓친 알림 N건」, 누르면 목록', () => {
    expect(summaryContent({ count: 3, prefs: { sound: false, badge: true } })).toEqual({ title: '놓친 알림 3건', body: '눌러서 목록을 봅니다', channelId: 'corral-silent-badge', data: { corral: 'summary' } })
  })
})

describe('C7 권한 — 거절이면 다시 묻지 않는다', () => {
  it('받음 → granted · 안 물었고 물을 수 있음 → ask · 물었음 → denied · 물을 수 없음 → denied', () => {
    expect(permissionStep({ status: { granted: true, canAskAgain: true }, asked: false })).toBe('granted')
    expect(permissionStep({ status: { granted: true, canAskAgain: false }, asked: true })).toBe('granted')
    expect(permissionStep({ status: { granted: false, canAskAgain: true }, asked: false })).toBe('ask')
    expect(permissionStep({ status: { granted: false, canAskAgain: true }, asked: true })).toBe('denied')
    expect(permissionStep({ status: { granted: false, canAskAgain: false }, asked: false })).toBe('denied')
  })
})

describe('C8 누름 → 경로', () => {
  it('사건 → /channel/[id] (id = 사건의 채널 id) · 요약 → 목록', () => {
    expect(routeOf(eventContent({ event: event({ id: 'a', channel: 'retained:w1:p2' }), prefs: loud }).data)).toEqual({ pathname: '/channel/[id]', params: { id: 'retained:w1:p2' } })
    expect(routeOf(summaryContent({ count: 2, prefs: loud }).data)).toEqual({ pathname: '/home' })
  })

  it('우리 알림이 아니거나 모양이 틀리면 아무 데도 가지 않는다', () => {
    expect(routeOf(null)).toBeNull()
    expect(routeOf({})).toBeNull()
    expect(routeOf({ corral: 'event' })).toBeNull()
    expect(routeOf({ corral: 'event', channel: '' })).toBeNull()
    expect(routeOf('x')).toBeNull()
  })
})

describe('C6 다시 보내기 계획 — 폰이 고른다', () => {
  it('0 → 없음 · 1 → 그 사건 · 2 이상 → 요약 N', () => {
    expect(replayPlan({ events: [], seen: new Set() })).toEqual({ kind: 'none' })
    expect(replayPlan({ events: [event({ id: 'a' })], seen: new Set() })).toEqual({ kind: 'single', event: event({ id: 'a' }) })
    expect(replayPlan({ events: [event({ id: 'a' }), event({ id: 'b' }), event({ id: 'c' })], seen: new Set() })).toEqual({ kind: 'summary', count: 3 })
  })

  it('이미 울린 id 는 빼고 센다 — 겹침으로 2건이 1건이 되면 그 사건 그대로', () => {
    expect(replayPlan({ events: [event({ id: 'a' }), event({ id: 'b' })], seen: new Set(['a']) })).toEqual({ kind: 'single', event: event({ id: 'b' }) })
    expect(replayPlan({ events: [event({ id: 'a' })], seen: new Set(['a']) })).toEqual({ kind: 'none' })
    expect(replayPlan({ events: [event({ id: 'a' }), event({ id: 'a' })], seen: new Set() })).toEqual({ kind: 'single', event: event({ id: 'a' }) })
  })
})

describe('C9 폰 설정 기본값·저장 파일', () => {
  it('기본 — 자리 비움 켬 · 입력 필요만 끔 · 소리 켬 · 배지 켬', () => {
    expect(DEFAULT_NOTIFY_PREFS).toEqual({ awayOnly: true, inputOnly: false, sound: true, badge: true })
    expect(readNotifyData(null).prefs).toEqual(DEFAULT_NOTIFY_PREFS)
  })

  it('없는 칸은 기본값, 틀린 칸은 버린다', () => {
    const data = readNotifyData({ v: 1, prefs: { sound: false, badge: 'x' }, watermarks: { h: { epoch: 'e', seq: 3 }, bad: { epoch: 1 } }, seen: ['a', 2], permissionAsked: true })
    expect(data).toEqual({ v: 1, prefs: { awayOnly: true, inputOnly: false, sound: false, badge: true }, permissionAsked: true, watermarks: { h: { epoch: 'e', seq: 3 } }, seen: ['a'] })
  })
})

describe('프로토콜 — 알림 메시지', () => {
  const wire = { id: 'completed:w1:p1:1', kind: 'completed', wait: null, at: 1, channel: 'w1:p1', worktree: 'wt-a', title: '작업 A' }

  it('notify · notify.replay · notify.filter 를 읽는다', () => {
    expect(parseServerMessage(JSON.stringify({ type: 'notify', epoch: 'e', seq: 1, event: wire }))).toEqual({ type: 'notify', message: { type: 'notify', epoch: 'e', seq: 1, event: wire } })
    expect(parseNotifyMessage({ type: 'notify.replay', epoch: 'e', seq: 2, events: [{ seq: 2, event: wire }, { seq: 3, event: { id: 1 } }] })).toEqual({ type: 'notify.replay', epoch: 'e', seq: 2, events: [wire] })
    expect(parseNotifyMessage({ type: 'notify.filter', ok: false, awayOnly: true, inputOnly: false })).toEqual({ type: 'notify.filter', ok: false, awayOnly: true, inputOnly: false })
  })

  it('모양이 틀리면 other(무시)', () => {
    expect(parseServerMessage(JSON.stringify({ type: 'notify', epoch: 'e', seq: -1, event: wire }))).toEqual({ type: 'other' })
    expect(parseServerMessage(JSON.stringify({ type: 'notify', epoch: 'e', seq: 1, event: { ...wire, kind: 'nope' } }))).toEqual({ type: 'other' })
  })

  it('서버 기능 표 — 칸이 없는 옛 맥은 빈 배열', () => {
    const hello = parseServerMessage(JSON.stringify({ type: 'hello', ok: true, server: { version: '1', macName: 'm' }, device: { id: 'd', name: 'n' } }))
    expect(hello.type === 'hello' ? hello.server.features : null).toEqual([])
    const next = parseServerMessage(JSON.stringify({ type: 'hello', ok: true, server: { version: '1', macName: 'm', features: ['notify', 3] }, device: { id: 'd', name: 'n' } }))
    expect(next.type === 'hello' ? next.server.features : null).toEqual(['notify'])
  })
})
