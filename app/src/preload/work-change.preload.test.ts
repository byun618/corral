// @vitest-environment happy-dom
// CORR-32 C3 — preload 가 `onWorkChange` 를 기존 `on*` 모양으로 노출한다: 구독 → 공유 채널(= main 이 보내는 채널)에 붙고, 해제 함수가 같은 처리기를 뗀다.
import { describe, expect, it, vi } from 'vitest'

type Handler = (event: unknown, payload: unknown) => void
const listeners = new Map<string, Set<Handler>>()
let exposed: Record<string, unknown> = {}

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: (_key: string, api: Record<string, unknown>) => { exposed = api } },
  ipcRenderer: {
    invoke: () => Promise.resolve(null),
    on: (channel: string, handler: Handler) => { listeners.set(channel, (listeners.get(channel) ?? new Set()).add(handler)) },
    removeListener: (channel: string, handler: Handler) => { listeners.get(channel)?.delete(handler) },
    send: () => {},
    sendSync: () => null,
  },
  webUtils: { getPathForFile: () => '' },
}))

describe('preload onWorkChange (C3)', () => {
  it('구독하면 main 채널의 값이 그대로 오고, 해제 뒤에는 처리 0', async () => {
    await import('./index.js')
    const { WORK_CHANGE_CHANNEL } = await import('../shared/local-work.js')
    const subscribe = exposed.onWorkChange
    if (typeof subscribe !== 'function') throw new Error('onWorkChange 이 노출되지 않았다')
    const got: unknown[] = []
    const off: unknown = subscribe((change: unknown) => got.push(change))
    const emit = (payload: unknown): void => { for (const handler of listeners.get(WORK_CHANGE_CHANNEL) ?? []) handler({}, payload) }
    emit({ op: 'updateItem' })
    expect(got).toEqual([{ op: 'updateItem' }])
    if (typeof off !== 'function') throw new Error('해제 함수가 없다')
    off()
    emit({ op: 'createItem' })
    expect(got).toEqual([{ op: 'updateItem' }])
    expect(listeners.get(WORK_CHANGE_CHANNEL)?.size ?? 0).toBe(0)
  })
})
