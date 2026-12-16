// CORR-32 C3 — main → 렌더러 전달: 창이 살아 있을 때만 보내고, 없거나 파괴됐거나 보내기가 던져도 던지지 않는다.
import { describe, expect, it } from 'vitest'
import { WORK_CHANGE_CHANNEL, type LocalWorkChange } from '../../shared/local-work.js'
import { pushWorkChange, relayWorkChange, type ChangeWindow } from './live.js'

const change: LocalWorkChange = { op: 'updateItem', origin: 'outside', spaceKey: 's', item: { id: 'i', key: 'DEMO-1' }, related: [], statusKey: null, fields: ['title'], changed: true }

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

describe('r1 B 바깥 스페이스 연산 → 스페이스 목록 다시 받기', () => {
  it('바깥·바뀜·스페이스 연산이면 로컬 출처로 한 번 · 자기·무변화·작업 연산이면 0 · 창이 없어도 받는다', async () => {
    const asked: string[] = []
    const refreshSpaces = async (sourceId: string): Promise<void> => { asked.push(sourceId) }
    const space = (over: Partial<LocalWorkChange>): LocalWorkChange => ({ ...change, op: 'deleteSpace', item: null, fields: [], ...over })
    await relayWorkChange({ window: null, change: space({}), refreshSpaces })
    const ops: LocalWorkChange['op'][] = ['createSpace', 'updateSpace', 'archiveSpace', 'unarchiveSpace']
    for (const op of ops) await relayWorkChange({ window: fakeWindow().window, change: space({ op }), refreshSpaces })
    expect(asked).toEqual(['local', 'local', 'local', 'local', 'local'])
    expect(relayWorkChange({ window: null, change: space({ origin: 'app' }), refreshSpaces })).toBeNull()
    expect(relayWorkChange({ window: null, change: space({ changed: false }), refreshSpaces })).toBeNull()
    expect(relayWorkChange({ window: null, change, refreshSpaces })).toBeNull()
    expect(asked).toHaveLength(5)
    // 다시 받기가 실패해도 던지지 않는다.
    await expect(relayWorkChange({ window: null, change: space({}), refreshSpaces: async () => { throw new Error('boom') } })).resolves.toBeUndefined()
  })
})
