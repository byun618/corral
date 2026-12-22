// @vitest-environment happy-dom
// CORR-43 C1·C6 — 실제 `useScm` + `ScmView` 에 허브 push 를 넣어 본다.
// C1: 파일 행 꼬리, 상태 글자 바로 왼쪽의 `+N −M`(추가·삭제 색), 0 인 쪽은 안 그림, 둘 다 0·값 없음이면 칩 없음, 「N줄 추가, M줄 삭제」 문구, 그룹 머리·폴더 행·병합 행엔 없음.
// C6: 상태 표 — 목록이 오면 같은 그룹·경로 행은 앞 값 유지·새 행은 없음·사라졌다 다시 생긴 행도 없음 · 줄 수가 오면 바꾼다 · 실패·생략이면 비운다 ·
//     늦게 시작한 회차 값을 받은 뒤 앞서 시작한 회차 값이 오면 버린다(요청 없이 회차가 겹친 장면) · base ↔ 작업 트리는 자기 출처만 · 루트마다 따로.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ExplorerPush } from '../../../shared/explorer.js'
import type { ScmBaseInfo, ScmChange, ScmLineEntry, ScmLinesPush } from '../../../shared/scm.js'
import { useScm, type ScmApi } from '../hooks/useScm.js'
import { ScmView } from './ScmView.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

let host: HTMLDivElement
let root: Root
let listener: ((event: ExplorerPush) => void) | null
let api: ScmApi | null

function Probe({ scmRoot, mode }: { scmRoot: string; mode: 'list' | 'tree' }): React.JSX.Element {
  const scm = useScm({ root: scmRoot, active: true })
  api = scm
  return createElement(ScmView, { scm, title: null, mode, onChangeMode: () => {}, focusToken: 0, onOpen: () => {} })
}

beforeEach(() => {
  listener = null
  api = null
  Reflect.set(window, 'corral', {
    explorerWatch: async () => ({ ok: true }),
    explorerUnwatch: () => {},
    explorerRefreshGit: () => {},
    scmRemoteState: async () => ({ action: null }),
    onScmRemoteEvent: () => () => {},
    onExplorerEvent: (next: (event: ExplorerPush) => void) => {
      listener = next
      return () => {}
    },
    getUiPrefs: async () => ({}),
    setUiPrefs: () => {},
    scmBaseMode: () => {},
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const render = (scmRoot = '/r', mode: 'list' | 'tree' = 'list'): void => act(() => root.render(createElement(Probe, { scmRoot, mode })))
const push = (event: ExplorerPush): void => act(() => listener?.(event))
const c = (group: ScmChange['group'], status: ScmChange['status'], rel: string): ScmChange => ({ group, status, rel, orig: null })
const list = (changes: ScmChange[], at = '/r', seq = 0): void => push({ kind: 'git', root: at, git: { marks: [], ignored: [] }, error: null, changes, changesTotal: changes.length, seq })
const e = (group: ScmLineEntry['group'], rel: string, added: number, deleted: number, untracked = false): ScmLineEntry => ({ group, rel, untracked, added, deleted })
const lines = (input: { seq: number; entries?: ScmLineEntry[]; fail?: ScmLinesPush; source?: 'working' | 'base'; at?: string }): void =>
  push({ kind: 'scmLines', root: input.at ?? '/r', source: input.source ?? 'working', seq: input.seq, lines: input.fail ?? { ok: true, entries: input.entries ?? [] } })

/** 행의 칩 — [보이는 글자, 문구] 또는 null. 행 선택자는 그룹·경로·상태로 고른다. */
const chip = (rel: string, status?: ScmChange['status']): [string, string | null] | null => {
  const row = host.querySelector<HTMLElement>(`[data-scm-file="${rel}"]${status === undefined ? '' : `[data-scm-status="${status}"]`}`)
  if (row === null) throw new Error(`행 없음 ${rel}`)
  const element = row.querySelector<HTMLElement>('.scm-lines')
  return element === null ? null : [element.textContent ?? '', element.getAttribute('aria-label')]
}

const CHANGES: ScmChange[] = [
  c('index', 'INDEX_MODIFIED', 'src/a.ts'),
  c('workingTree', 'MODIFIED', 'src/a.ts'),
  c('workingTree', 'DELETED', 'gone.ts'),
  c('workingTree', 'UNTRACKED', 'new.txt'),
  c('workingTree', 'MODIFIED', 'bin.png'),
  c('merge', 'BOTH_MODIFIED', 'conflict.txt'),
]

describe('C1 칩 모양', () => {
  it('+N −M · 추가·삭제 색 · 상태 글자 바로 왼쪽 · 문구 · 0 인 쪽 생략 · 0/0·값 없음·병합 행은 칩 없음', () => {
    render()
    list(CHANGES)
    lines({ seq: 1, entries: [e('index', 'src/a.ts', 3, 1), e('workingTree', 'src/a.ts', 0, 2), e('workingTree', 'new.txt', 4, 0, true), e('workingTree', 'gone.ts', 0, 0), e('merge', 'conflict.txt', 1, 1)] })
    expect(chip('src/a.ts', 'INDEX_MODIFIED')).toEqual(['+3−1', '3줄 추가, 1줄 삭제'])
    expect(chip('src/a.ts', 'MODIFIED')).toEqual(['−2', '2줄 삭제'])
    expect(chip('new.txt')).toEqual(['+4', '4줄 추가'])
    expect(chip('gone.ts')).toBeNull()
    expect(chip('bin.png')).toBeNull()
    expect(chip('conflict.txt')).toBeNull()
    const element = host.querySelector<HTMLElement>('[data-scm-file="src/a.ts"][data-scm-status="INDEX_MODIFIED"] .scm-lines')
    expect(element?.getAttribute('title')).toBe('3줄 추가, 1줄 삭제')
    expect(element?.getAttribute('role')).toBe('img')
    expect(element?.querySelector<HTMLElement>('.scm-lines-added')?.style.color).toBe('#73c991')
    expect(element?.querySelector<HTMLElement>('.scm-lines-deleted')?.style.color).toBe('#f48771')
    expect([...(element?.children ?? [])].every((child) => child.getAttribute('aria-hidden') === 'true')).toBe(true)
    expect(element?.nextElementSibling?.classList.contains('scm-letter')).toBe(true)
    // 그룹 머리에는 칩이 없다.
    expect(host.querySelectorAll('[data-scm-group] .scm-lines')).toHaveLength(0)
  })
  it('트리 모드 — 파일 행에만, 폴더 행에는 없다', () => {
    render('/r', 'tree')
    list(CHANGES)
    lines({ seq: 1, entries: [e('workingTree', 'src/a.ts', 5, 0)] })
    expect(host.querySelectorAll('[data-scm-dir]').length).toBeGreaterThan(0)
    expect(host.querySelectorAll('[data-scm-dir] .scm-lines')).toHaveLength(0)
    expect(chip('src/a.ts', 'MODIFIED')).toEqual(['+5', '5줄 추가'])
  })
})

describe('C6 상태 표', () => {
  it('새 목록 — 같은 그룹·경로는 앞 값 유지, 새 행은 없음, 사라졌다 다시 생긴 행도 없음 → 그 회차 줄 수가 오면 바뀐다', () => {
    render()
    list([c('workingTree', 'MODIFIED', 'a.ts'), c('workingTree', 'MODIFIED', 'b.ts')])
    lines({ seq: 1, entries: [e('workingTree', 'a.ts', 1, 0), e('workingTree', 'b.ts', 2, 0)] })
    list([c('workingTree', 'MODIFIED', 'a.ts'), c('workingTree', 'MODIFIED', 'c.ts')])
    expect(chip('a.ts')).toEqual(['+1', '1줄 추가'])
    expect(chip('c.ts')).toBeNull()
    list([c('workingTree', 'MODIFIED', 'a.ts'), c('workingTree', 'MODIFIED', 'b.ts'), c('workingTree', 'MODIFIED', 'c.ts')])
    expect(chip('b.ts')).toBeNull()
    lines({ seq: 3, entries: [e('workingTree', 'a.ts', 7, 7), e('workingTree', 'b.ts', 1, 0), e('workingTree', 'c.ts', 0, 9)] })
    expect([chip('a.ts')?.[0], chip('b.ts')?.[0], chip('c.ts')?.[0]]).toEqual(['+7−7', '+1', '−9'])
  })
  it('같은 경로라도 그룹이 바뀌면(스테이지로 옮김) 앞 값을 쓰지 않는다', () => {
    render()
    list([c('workingTree', 'MODIFIED', 'a.ts')])
    lines({ seq: 1, entries: [e('workingTree', 'a.ts', 1, 0)] })
    list([c('index', 'INDEX_MODIFIED', 'a.ts')])
    expect(chip('a.ts')).toBeNull()
  })
  it('줄 수가 실패·생략으로 끝난 회차 — 앞 값도 지운다(목록·상태 글자는 그대로)', () => {
    render()
    list([c('workingTree', 'MODIFIED', 'a.ts')])
    lines({ seq: 1, entries: [e('workingTree', 'a.ts', 1, 0)] })
    expect(chip('a.ts')).not.toBeNull()
    list([c('workingTree', 'MODIFIED', 'a.ts')])
    lines({ seq: 2, fail: { ok: false, reason: 'failed', error: 'boom' } })
    expect(chip('a.ts')).toBeNull()
    expect(host.querySelector('[data-scm-file="a.ts"] [data-scm-letter]')?.textContent).toBe('M')
    lines({ seq: 3, entries: [e('workingTree', 'a.ts', 2, 0)] })
    expect(chip('a.ts')?.[0]).toBe('+2')
    lines({ seq: 4, fail: { ok: false, reason: 'truncated', error: null } })
    expect(chip('a.ts')).toBeNull()
  })
  it('회차가 겹쳐 늦게 시작한 회차 값이 먼저 오면 — 앞서 시작한 회차 값이 뒤에 와도 버린다(화면엔 늦게 시작한 회차 값)', () => {
    render()
    list([c('workingTree', 'MODIFIED', 'a.ts')])
    list([c('workingTree', 'MODIFIED', 'a.ts')])
    lines({ seq: 6, entries: [e('workingTree', 'a.ts', 6, 0)] })
    lines({ seq: 5, entries: [e('workingTree', 'a.ts', 5, 0)] })
    expect(chip('a.ts')?.[0]).toBe('+6')
    // 앞서 시작한 회차의 실패도 버린다.
    lines({ seq: 4, fail: { ok: false, reason: 'failed', error: 'late' } })
    expect(chip('a.ts')?.[0]).toBe('+6')
  })
  it('(r1 R1-A) 더 늦게 시작한 회차의 목록이 먼저 왔고 앞선 회차의 줄 수가 뒤에 왔다 — 버린다(성공이면 덮지 않고, 실패면 유지 값을 지우지 않는다)', () => {
    render()
    list([c('workingTree', 'MODIFIED', 'a.ts')], '/r', 1)
    lines({ seq: 1, entries: [e('workingTree', 'a.ts', 1, 0)] })
    // 회차 2 시작 · 회차 3 의 목록이 먼저 나가고, 도는 중이던 회차 2 줄 수가 뒤에 온다.
    list([c('workingTree', 'MODIFIED', 'a.ts'), c('workingTree', 'MODIFIED', 'w.ts')], '/r', 3)
    lines({ seq: 2, entries: [e('workingTree', 'a.ts', 2, 0), e('workingTree', 'w.ts', 2, 0)] })
    expect(chip('a.ts')?.[0]).toBe('+1')
    expect(chip('w.ts')).toBeNull()
    lines({ seq: 2, fail: { ok: false, reason: 'failed', error: 'late' } })
    expect(chip('a.ts')?.[0]).toBe('+1')
    // 그 목록 회차의 줄 수는 붙는다.
    lines({ seq: 3, entries: [e('workingTree', 'a.ts', 3, 0), e('workingTree', 'w.ts', 3, 0)] })
    expect([chip('a.ts')?.[0], chip('w.ts')?.[0]]).toEqual(['+3', '+3'])
  })
  it('(r1 R1-A) base 출처도 같다 — base 목록보다 앞선 회차의 base 줄 수는 버린다', () => {
    const info: ScmBaseInfo = { name: 'main', source: 'repo', mergeBase: 'a'.repeat(40) }
    render()
    list([c('workingTree', 'MODIFIED', 'a.ts')], '/r', 1)
    act(() => api?.setCompare('base'))
    push({ kind: 'scmBase', root: '/r', base: { ok: true, info, changes: [c('base', 'MODIFIED', 'a.ts')], total: 1 }, seq: 1 })
    lines({ seq: 1, source: 'base', entries: [e('base', 'a.ts', 1, 0)] })
    push({ kind: 'scmBase', root: '/r', base: { ok: true, info, changes: [c('base', 'MODIFIED', 'a.ts'), c('base', 'ADDED', 'n.ts')], total: 2 }, seq: 4 })
    lines({ seq: 2, source: 'base', entries: [e('base', 'a.ts', 2, 0), e('base', 'n.ts', 2, 0)] })
    expect([chip('a.ts')?.[0], chip('n.ts')]).toEqual(['+1', null])
    lines({ seq: 3, source: 'base', fail: { ok: false, reason: 'failed', error: 'late' } })
    expect(chip('a.ts')?.[0]).toBe('+1')
    lines({ seq: 4, source: 'base', entries: [e('base', 'a.ts', 4, 0), e('base', 'n.ts', 4, 0)] })
    expect([chip('a.ts')?.[0], chip('n.ts')?.[0]]).toEqual(['+4', '+4'])
  })
  it('(r1 R1-B) 같은 그룹·같은 경로에서 상태만 바뀌면(추적 안 함 → intent-to-add) 앞 값 유지', () => {
    render()
    list([c('workingTree', 'UNTRACKED', 'a.txt')], '/r', 1)
    lines({ seq: 1, entries: [e('workingTree', 'a.txt', 3, 0, true)] })
    expect(chip('a.txt')?.[0]).toBe('+3')
    list([c('workingTree', 'INTENT_TO_ADD', 'a.txt')], '/r', 2)
    expect(chip('a.txt', 'INTENT_TO_ADD')?.[0]).toBe('+3')
    lines({ seq: 2, entries: [e('workingTree', 'a.txt', 4, 0)] })
    expect(chip('a.txt')?.[0]).toBe('+4')
  })
  it('(r4 R4-2) base 그룹에 같은 경로가 D·U 두 줄이면 각 행이 자기 칩', () => {
    const info: ScmBaseInfo = { name: 'main', source: 'repo', mergeBase: 'a'.repeat(40) }
    render()
    list([c('workingTree', 'UNTRACKED', 'x.txt')], '/r', 1)
    act(() => api?.setCompare('base'))
    push({ kind: 'scmBase', root: '/r', base: { ok: true, info, changes: [c('base', 'DELETED', 'x.txt'), c('base', 'UNTRACKED', 'x.txt')], total: 2 }, seq: 1 })
    lines({ seq: 1, source: 'base', entries: [e('base', 'x.txt', 0, 5), e('base', 'x.txt', 3, 0, true)] })
    expect(chip('x.txt', 'DELETED')?.[0]).toBe('−5')
    expect(chip('x.txt', 'UNTRACKED')?.[0]).toBe('+3')
  })
  it('base ↔ 작업 트리 — 각 모드는 자기 출처 값만, base 를 켠 직후엔 첫 base 회차까지 없음', () => {
    const info: ScmBaseInfo = { name: 'main', source: 'repo', mergeBase: 'a'.repeat(40) }
    render()
    list([c('workingTree', 'MODIFIED', 'a.ts')])
    lines({ seq: 1, entries: [e('workingTree', 'a.ts', 1, 1)] })
    act(() => api?.setCompare('base'))
    push({ kind: 'scmBase', root: '/r', base: { ok: true, info, changes: [c('base', 'MODIFIED', 'a.ts'), c('base', 'UNTRACKED', 'u.txt')], total: 2 }, seq: 0 })
    expect(chip('a.ts')).toBeNull()
    lines({ seq: 2, source: 'base', entries: [e('base', 'a.ts', 9, 0), e('base', 'u.txt', 2, 0, true)] })
    expect([chip('a.ts')?.[0], chip('u.txt')?.[0]]).toEqual(['+9', '+2'])
    act(() => api?.setCompare('working'))
    expect(chip('a.ts')?.[0]).toBe('+1−1')
    // 다시 켜면 앞 base 값은 버린다 — 첫 base 회차까지 없음.
    act(() => api?.setCompare('base'))
    push({ kind: 'scmBase', root: '/r', base: { ok: true, info, changes: [c('base', 'MODIFIED', 'a.ts')], total: 1 }, seq: 0 })
    expect(chip('a.ts')).toBeNull()
    // 꺼져 있던 동안 앞서 시작한 base 회차 값이 늦게 와도 버린다.
    lines({ seq: 1, source: 'base', entries: [e('base', 'a.ts', 1, 0)] })
    expect(chip('a.ts')).toBeNull()
    lines({ seq: 3, source: 'base', entries: [e('base', 'a.ts', 3, 0)] })
    expect(chip('a.ts')?.[0]).toBe('+3')
  })
  it('루트마다 따로 — 다른 루트의 값이 섞이지 않는다 · 목록 없는 루트의 줄 수는 버린다', () => {
    render('/r')
    list([c('workingTree', 'MODIFIED', 'a.ts')])
    lines({ seq: 1, entries: [e('workingTree', 'a.ts', 1, 0)] })
    lines({ seq: 2, at: '/other', entries: [e('workingTree', 'a.ts', 8, 0)] })
    list([c('workingTree', 'MODIFIED', 'a.ts')], '/other')
    expect(chip('a.ts')?.[0]).toBe('+1')
    render('/other')
    expect(chip('a.ts')).toBeNull()
    lines({ seq: 3, at: '/other', entries: [e('workingTree', 'a.ts', 4, 0)] })
    expect(chip('a.ts')?.[0]).toBe('+4')
    render('/r')
    expect(chip('a.ts')?.[0]).toBe('+1')
  })
})
