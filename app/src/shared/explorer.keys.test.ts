// CORR-42 C1 — 탐색기 순수 규칙: 트리 타이핑 → 필터(`typeToFilter` — ⓐⓑⓒⓕ)·PageUp/PageDown(`keyAction` — ⓔ).
import { describe, expect, it } from 'vitest'
import { keyAction, typeToFilter, type ExplorerRow } from './explorer.js'

const plain = { metaKey: false, ctrlKey: false, altKey: false, isComposing: false, keyCode: 0, defaultPrevented: false }
const row = (rel: string): ExplorerRow => ({ rel, name: rel, depth: 1, kind: 'file', link: 'none', expanded: false, loading: false, ignored: false })
const rows = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(row)

describe('typeToFilter', () => {
  it('ⓐ 인쇄 글자 한 개 → 그 글자로(⇧ 대문자·숫자·기호 포함)', () => {
    expect(typeToFilter({ ...plain, key: 's' })).toEqual({ kind: 'seed', text: 's' })
    expect(typeToFilter({ ...plain, key: 'S' })).toEqual({ kind: 'seed', text: 'S' })
    expect(typeToFilter({ ...plain, key: '1' })).toEqual({ kind: 'seed', text: '1' })
    expect(typeToFilter({ ...plain, key: '.' })).toEqual({ kind: 'seed', text: '.' })
  })
  it('ⓑ / → 글 없이 포커스', () => {
    expect(typeToFilter({ ...plain, key: '/' })).toEqual({ kind: 'focus' })
  })
  it('ⓕ 조합 없이 온 한글 자모 → 그 자모로', () => {
    expect(typeToFilter({ ...plain, key: 'ㄱ', keyCode: 82 })).toEqual({ kind: 'seed', text: 'ㄱ' })
  })
  it('ⓒ 열지 않는다 — 수식 키·조합 중·막힌 키·여러 글자 키·공백', () => {
    const none = { kind: 'none' }
    expect(typeToFilter({ ...plain, key: 's', metaKey: true })).toEqual(none)
    expect(typeToFilter({ ...plain, key: 's', ctrlKey: true })).toEqual(none)
    expect(typeToFilter({ ...plain, key: 'ß', altKey: true })).toEqual(none)
    expect(typeToFilter({ ...plain, key: '/', metaKey: true })).toEqual(none)
    expect(typeToFilter({ ...plain, key: 'ㄱ', isComposing: true })).toEqual(none)
    expect(typeToFilter({ ...plain, key: 'ㄱ', keyCode: 229 })).toEqual(none)
    expect(typeToFilter({ ...plain, key: 'Process' })).toEqual(none)
    expect(typeToFilter({ ...plain, key: 's', defaultPrevented: true })).toEqual(none)
    for (const key of ['Enter', 'Escape', 'Tab', 'F2', 'ArrowDown', 'Home', 'End', 'PageDown', 'Dead', 'Unidentified']) expect(typeToFilter({ ...plain, key })).toEqual(none)
    expect(typeToFilter({ ...plain, key: ' ' })).toEqual(none)
  })
})

describe('keyAction PageUp/PageDown', () => {
  it('page 행만큼 이동, 끝에서 멈춘다', () => {
    expect(keyAction({ key: 'PageDown', rows, selected: 'a', page: 3 })).toEqual({ kind: 'select', rel: 'd' })
    expect(keyAction({ key: 'PageDown', rows, selected: 'e', page: 3 })).toEqual({ kind: 'select', rel: 'g' })
    expect(keyAction({ key: 'PageDown', rows, selected: 'g', page: 3 })).toEqual({ kind: 'select', rel: 'g' })
    expect(keyAction({ key: 'PageUp', rows, selected: 'g', page: 3 })).toEqual({ kind: 'select', rel: 'd' })
    expect(keyAction({ key: 'PageUp', rows, selected: 'b', page: 3 })).toEqual({ kind: 'select', rel: 'a' })
  })
  it('선택 없음 — PageDown = 첫 행, PageUp = 끝 행', () => {
    expect(keyAction({ key: 'PageDown', rows, selected: null, page: 3 })).toEqual({ kind: 'select', rel: 'a' })
    expect(keyAction({ key: 'PageUp', rows, selected: null, page: 3 })).toEqual({ kind: 'select', rel: 'g' })
  })
  it('page 없음·0 이하면 1행', () => {
    expect(keyAction({ key: 'PageDown', rows, selected: 'a' })).toEqual({ kind: 'select', rel: 'b' })
    expect(keyAction({ key: 'PageDown', rows, selected: 'a', page: 0 })).toEqual({ kind: 'select', rel: 'b' })
  })
  it('행 없음 — none', () => {
    expect(keyAction({ key: 'PageDown', rows: [], selected: null, page: 3 })).toEqual({ kind: 'none' })
  })
  it('글자 키는 여전히 none(공백만 base 동작)', () => {
    expect(keyAction({ key: 's', rows, selected: 'a', page: 3 })).toEqual({ kind: 'none' })
  })
})
