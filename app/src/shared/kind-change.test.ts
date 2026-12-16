// 종류 바꾸기 계약 (기준 C1) — 연산 손검증 · 능력 대응.
import { describe, expect, it } from 'vitest'
import { capabilitiesOf, capabilityOf, readWorkCall, WORK_HISTORY_FIELDS, type WorkCall } from './work.js'
import { LOCAL_CAPABILITIES } from './local-work.js'

describe('changeKind 손검증 (C1)', () => {
  it('모양이 맞으면 그대로 — 판 없음은 null', () => {
    expect(readWorkCall({ op: 'changeKind', itemId: 'i1', kindKey: 'bug', ifVersion: '3' })).toEqual({ op: 'changeKind', itemId: 'i1', kindKey: 'bug', ifVersion: '3' })
    expect(readWorkCall({ op: 'changeKind', itemId: 'i1', kindKey: 'bug' })).toEqual({ op: 'changeKind', itemId: 'i1', kindKey: 'bug', ifVersion: null })
    // IPC 빈 자리(undefined 칸)는 없는 칸.
    expect(readWorkCall({ op: 'changeKind', itemId: 'i1', kindKey: 'bug', ifVersion: null, spaceKey: undefined })).toEqual({ op: 'changeKind', itemId: 'i1', kindKey: 'bug', ifVersion: null })
  })
  it('빈 키 · 모르는 칸 · 잘못된 타입 → null', () => {
    for (const value of [
      { op: 'changeKind', itemId: '', kindKey: 'bug', ifVersion: null },
      { op: 'changeKind', itemId: 'i1', kindKey: '', ifVersion: null },
      { op: 'changeKind', itemId: 'i1', ifVersion: null },
      { op: 'changeKind', itemId: 'i1', kindKey: 'x'.repeat(65), ifVersion: null },
      { op: 'changeKind', itemId: 'i1', kindKey: 'bug', ifVersion: null, parentId: null },
      { op: 'changeKind', itemId: 'i1', kindKey: 'bug', ifVersion: null, title: 'x' },
      { op: 'changeKind', itemId: 'i1', kindKey: 7, ifVersion: null },
      { op: 'changeKind', itemId: 1, kindKey: 'bug', ifVersion: null },
      { op: 'changeKind', itemId: 'i1', kindKey: 'bug', ifVersion: 3 },
      { op: 'changeKind', itemId: 'i1', kindKey: ['bug'], ifVersion: null },
    ]) expect(readWorkCall(value), JSON.stringify(value)).toBeNull()
  })
})

describe('changeKind 능력 (C1)', () => {
  const call = (ifVersion: string | null): WorkCall => ({ op: 'changeKind', itemId: 'i1', kindKey: 'bug', ifVersion })
  it('자기 능력 kindChange · 판이 있으면 conflictCheck 도', () => {
    expect(capabilityOf(call(null))).toBe('kindChange')
    expect(capabilitiesOf(call(null))).toEqual(['kindChange'])
    expect(capabilitiesOf(call('2'))).toEqual(['kindChange', 'conflictCheck'])
  })
  it('로컬은 켜짐 · 이력 칸 이름에 kind', () => {
    expect(LOCAL_CAPABILITIES.kindChange).toEqual({ state: 'on' })
    expect(WORK_HISTORY_FIELDS).toContain('kind')
  })
})
