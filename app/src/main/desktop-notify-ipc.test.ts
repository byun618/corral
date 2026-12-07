// 데스크톱 알림 배선 (LIFE-854 리뷰 r1 H③) — `revealWindow` 순서 · `readNotifyRequest` 검증 · IPC 가 우리 창의 것만 받는다(`fromOurWindow`).
// Electron 은 가짜로 바꾼다 — 부른 순서를 한 줄로 센다.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type FakeElectron = {
  calls: string[]
  handlers: Map<string, (event: unknown, input?: unknown) => void>
  created: Array<{ title: string; body: string; silent: boolean }>
  opened: string[]
}
const electron = vi.hoisted((): FakeElectron => ({ calls: [], handlers: new Map(), created: [], opened: [] }))
vi.mock('electron', () => ({
  app: { focus: (options: { steal: boolean }) => electron.calls.push(`app.focus steal=${String(options.steal)}`) },
  ipcMain: { on: (channel: string, handler: (event: unknown, input?: unknown) => void) => electron.handlers.set(channel, handler) },
  shell: { openExternal: async (url: string) => void electron.opened.push(url) },
  Notification: class {
    static isSupported(): boolean {
      return true
    }
    constructor(options: { title: string; body: string; silent: boolean }) {
      electron.created.push(options)
    }
    on(): this {
      return this
    }
    show(): void {}
  },
}))

import { NOTIFICATION_SETTINGS_URL, readNotifyRequest, registerDesktopNotify, revealWindow } from './desktop-notify-ipc.js'

beforeEach(() => {
  electron.calls.length = 0
  electron.handlers.clear()
  electron.created.length = 0
  electron.opened.length = 0
})

function fakeWindow(input: { minimized: boolean; destroyed?: boolean }) {
  return {
    isDestroyed: () => input.destroyed ?? false,
    isMinimized: () => input.minimized,
    restore: () => void electron.calls.push('restore'),
    show: () => void electron.calls.push('show'),
    focus: () => void electron.calls.push('focus'),
  }
}

describe('revealWindow — 누름에서 창을 앞으로 (G3)', () => {
  it('최소화면 restore → show → app.focus(steal) → focus', () => {
    revealWindow(fakeWindow({ minimized: true }))
    expect(electron.calls).toEqual(['restore', 'show', 'app.focus steal=true', 'focus'])
  })
  it('최소화가 아니면 restore 없이 show → app.focus → focus', () => {
    revealWindow(fakeWindow({ minimized: false }))
    expect(electron.calls).toEqual(['show', 'app.focus steal=true', 'focus'])
  })
  it('창이 없거나 파괴됐으면 아무것도 안 한다', () => {
    revealWindow(null)
    revealWindow(fakeWindow({ minimized: true, destroyed: true }))
    expect(electron.calls).toEqual([])
  })
})

describe('readNotifyRequest — 렌더러 요청 검증', () => {
  const good = { id: 'input:p:1', title: '입력 필요 — a', body: '가짜 행', sound: 'glass', volume: 40 }
  it('모양이 맞으면 그대로', () => {
    expect(readNotifyRequest(good)).toEqual(good)
  })
  it('칸이 빠지거나 타입이 틀리거나 모르는 소리면 null', () => {
    expect(readNotifyRequest(null)).toBeNull()
    expect(readNotifyRequest('x')).toBeNull()
    expect(readNotifyRequest({ ...good, id: 3 })).toBeNull()
    expect(readNotifyRequest({ ...good, title: undefined })).toBeNull()
    expect(readNotifyRequest({ ...good, body: null })).toBeNull()
    expect(readNotifyRequest({ ...good, sound: 'Glass' })).toBeNull()
    expect(readNotifyRequest({ ...good, volume: '40' })).toBeNull()
  })
})

describe('registerDesktopNotify — 우리 창의 IPC 만', () => {
  const logs: Array<[string, Record<string, unknown>]> = []
  const register = (ours: boolean): void => {
    logs.length = 0
    registerDesktopNotify({ window: () => null, fromOurWindow: () => ours, log: (event, fields) => logs.push([event, fields]) })
  }
  const request = { id: 'input:p:1', title: '입력 필요 — a', body: '가짜 행', sound: 'system', volume: 70 }

  it('우리 창이면 알림을 만들고 판정 로그를 알려진 칸만 옮긴다', () => {
    register(true)
    electron.handlers.get('corral:desktopNotify')?.({}, request)
    expect(electron.created).toEqual([{ title: '입력 필요 — a', body: '가짜 행', silent: false }])
    electron.handlers.get('corral:notifyLog')?.({}, { id: 'x', kind: 'input', wait: 'question', paneId: 'p', at: 1, decidedAt: 2, decision: 'surface', title: '가짜 행' })
    expect(logs.filter(([event]) => event === 'notify.decision')).toEqual([['notify.decision', { id: 'x', kind: 'input', wait: 'question', paneId: 'p', at: 1, decidedAt: 2, decision: 'surface' }]])
    electron.handlers.get('corral:openNotificationSettings')?.({})
    expect(electron.opened).toEqual([NOTIFICATION_SETTINGS_URL])
  })

  it('다른 창(fromOurWindow false)의 요청·로그·설정 열기는 버린다', () => {
    register(false)
    electron.handlers.get('corral:desktopNotify')?.({}, request)
    electron.handlers.get('corral:notifyLog')?.({}, { id: 'x', kind: 'input', wait: null, paneId: 'p', at: 1, decidedAt: 2, decision: 'surface' })
    electron.handlers.get('corral:openNotificationSettings')?.({})
    expect(electron.created).toEqual([])
    expect(logs).toEqual([])
    expect(electron.opened).toEqual([])
  })

  it('모양이 틀린 요청은 알림 없이 notify.rejected 한 줄', () => {
    register(true)
    electron.handlers.get('corral:desktopNotify')?.({}, { ...request, sound: 'nope' })
    expect(electron.created).toEqual([])
    expect(logs).toEqual([['notify.rejected', { reason: 'bad_request' }]])
  })
})
