// CORR-32 C3 — main → 렌더러 전달: 창이 살아 있을 때만 보내고, 없거나 파괴됐거나 보내기가 던져도 던지지 않는다.
import { describe, expect, it } from 'vitest'
import { WORK_CHANGE_CHANNEL, type LocalWorkChange } from '../../shared/local-work.js'
import { pushWorkChange, type ChangeWindow } from './live.js'

const change: LocalWorkChange = { op: 'updateItem', origin: 'outside', spaceKey: 's', item: { id: 'i', key: 'DEMO-1' }, related: [], statusKey: null, fields: ['title'] }

function fakeWindow({ destroyed = false, throws = false }: { destroyed?: boolean; throws?: boolean } = {}): { window: ChangeWindow; sent: { channel: string; payload: LocalWorkChange }[] } {
  const sent: { channel: string; payload: LocalWorkChange }[] = []
  return { sent, window: { isDestroyed: () => destroyed, webContents: { send: (channel, payload) => { if (throws) throw new Error('send boom'); sent.push({ channel, payload }) } } } }
}

describe('C3 main 전달', () => {
  it('살아 있는 창이면 `corral:workChange` 로 그대로 보낸다(양성 대조)', () => {
    const live = fakeWindow()
    expect(pushWorkChange({ window: live.window, change })).toBe(true)
    expect(live.sent).toEqual([{ channel: WORK_CHANGE_CHANNEL, payload: change }])
    expect(WORK_CHANGE_CHANNEL).toBe('corral:workChange')
  })

  it('창 없음·파괴됨이면 보내지 않고, 보내기가 던져도 던지지 않는다', () => {
    expect(pushWorkChange({ window: null, change })).toBe(false)
    const destroyed = fakeWindow({ destroyed: true })
    expect(pushWorkChange({ window: destroyed.window, change })).toBe(false)
    expect(destroyed.sent).toEqual([])
    expect(() => pushWorkChange({ window: fakeWindow({ throws: true }).window, change })).not.toThrow()
  })
})
