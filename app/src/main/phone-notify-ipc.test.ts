// 폰 알림 배선 (LIFE-855) — `readPhoneDecision` 검증 · IPC 가 우리 창의 것만 받아 그대로 폰 통로로 넘긴다(main 은 판정하지 않는다 — C1).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({ handlers: new Map<string, (event: unknown, input?: unknown) => void>(), idleArgs: new Array<number>() }))
vi.mock('electron', () => ({
  ipcMain: { on: (channel: string, handler: (event: unknown, input?: unknown) => void) => electron.handlers.set(channel, handler) },
  powerMonitor: {
    getSystemIdleState: (seconds: number) => {
      electron.idleArgs.push(seconds)
      return 'locked'
    },
  },
}))

import type { PhoneNotifyDecision } from '../shared/phone-notify.js'
import { macAwayState, readPhoneDecision, registerPhoneNotify } from './phone-notify-ipc.js'

beforeEach(() => {
  electron.handlers.clear()
  electron.idleArgs.length = 0
})

const valid: PhoneNotifyDecision = { id: 'input:w1:p1:5', kind: 'input', wait: 'question', at: 5, decision: 'watching', channel: 'w1:p1', worktree: 'wt-a', title: '작업 A' }

describe('readPhoneDecision', () => {
  it('알려진 칸만 옮긴다 — 다른 칸은 버린다', () => {
    expect(readPhoneDecision({ ...valid, extra: 'x' })).toEqual(valid)
  })

  it('모양이 틀리면 null', () => {
    expect(readPhoneDecision(null)).toBeNull()
    expect(readPhoneDecision({ ...valid, kind: 'done' })).toBeNull()
    expect(readPhoneDecision({ ...valid, wait: 'nope' })).toBeNull()
    expect(readPhoneDecision({ ...valid, decision: 'maybe' })).toBeNull()
    expect(readPhoneDecision({ ...valid, channel: '' })).toBeNull()
    expect(readPhoneDecision({ ...valid, at: 'x' })).toBeNull()
  })

  it('wait null 허용 · 긴 제목은 자른다', () => {
    expect(readPhoneDecision({ ...valid, kind: 'completed', wait: null, title: 'x'.repeat(1000) })?.title).toHaveLength(300)
  })
})

describe('registerPhoneNotify', () => {
  it('우리 창의 결정만 그대로 넘긴다 · 틀린 모양은 로그만', () => {
    const published: PhoneNotifyDecision[] = []
    const logs: string[] = []
    let ours = true
    registerPhoneNotify({ fromOurWindow: () => ours, publish: (decision) => published.push(decision), log: (event) => logs.push(event) })
    const handler = electron.handlers.get('corral:phoneNotify')
    if (handler === undefined) throw new Error('등록 안 됨')
    handler({}, valid)
    handler({}, { id: 1 })
    ours = false
    handler({}, valid)
    expect(published).toEqual([valid])
    expect(logs).toEqual(['mobile.notify_rejected'])
  })

  it('자리 비움 측정 — 180초 기준으로 부를 때마다 잰다', () => {
    expect(macAwayState()).toBe('locked')
    expect(macAwayState()).toBe('locked')
    expect(electron.idleArgs).toEqual([180, 180])
  })
})
