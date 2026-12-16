// CORR-29 C1 — 리스트 진입 기본 프리셋(순수 함수). 걸린 필터가 있으면 덮지 않고, 바뀌는 것이 없으면 null.
import { describe, expect, it } from 'vitest'
import { NO_FILTERS, listEntryPreset } from './tasks-model.js'

describe('listEntryPreset', () => {
  it('필터 없음 + 기본 week → 이번 주 마감 필터 + 마감 순', () => {
    expect(listEntryPreset({ filters: NO_FILTERS, sort: 'rank', defaultPreset: 'week' })).toEqual({ filters: { ...NO_FILTERS, dueWeek: true }, sort: 'due' })
  })
  it('필터 없음 + 기본 blocked → 막힘 필터 · 정렬 그대로', () => {
    expect(listEntryPreset({ filters: NO_FILTERS, sort: 'key', defaultPreset: 'blocked' })).toEqual({ filters: { ...NO_FILTERS, blocked: true }, sort: 'key' })
  })
  it('걸린 필터가 있으면 null(덮지 않음)', () => {
    expect(listEntryPreset({ filters: { ...NO_FILTERS, kinds: ['bug'] }, sort: 'rank', defaultPreset: 'week' })).toBeNull()
  })
  it('기본 all 은 무변경 → null', () => {
    expect(listEntryPreset({ filters: NO_FILTERS, sort: 'rank', defaultPreset: 'all' })).toBeNull()
  })
})
