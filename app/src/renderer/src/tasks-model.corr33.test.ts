// CORR-33 C8 — 부모 필터 갈래(직계·아래 전체)의 영속 모양. 칸이 없는 옛 설정은 직계, 직계는 칸을 쓰지 않는다(옛 모양 그대로).
import { describe, expect, it } from 'vitest'
import { NO_FILTERS, parentScopeOf, readTasksPrefs, withParentScope } from './tasks-model.js'

describe('CORR-33 부모 필터 갈래', () => {
  it('갈래 칸이 없는 옛 설정 → 직계(칸 없음 · 옛 모양 그대로)', () => {
    const prefs = readTasksPrefs({ filters: { parent: 'c1::x' } })
    expect(parentScopeOf(prefs.filters)).toBe('direct')
    expect('parentScope' in prefs.filters).toBe(false)
  })

  it('아래 전체는 저장·복원된다 · 부모 없이 남은 아래 전체·모르는 값은 직계', () => {
    expect(parentScopeOf(readTasksPrefs({ filters: { parent: 'c1::x', parentScope: 'subtree' } }).filters)).toBe('subtree')
    expect(readTasksPrefs({ filters: { parent: null, parentScope: 'subtree' } }).filters).toEqual(NO_FILTERS)
    expect(parentScopeOf(readTasksPrefs({ filters: { parent: 'c1::x', parentScope: 'deep' } }).filters)).toBe('direct')
  })

  it('withParentScope — 직계는 칸을 지우고, 부모가 없으면 아래 전체도 직계', () => {
    const on = withParentScope({ filters: { ...NO_FILTERS, parent: 'c1::x' }, scope: 'subtree' })
    expect(on.parentScope).toBe('subtree')
    expect('parentScope' in withParentScope({ filters: on, scope: 'direct' })).toBe(false)
    expect(withParentScope({ filters: NO_FILTERS, scope: 'subtree' })).toEqual(NO_FILTERS)
  })
})
