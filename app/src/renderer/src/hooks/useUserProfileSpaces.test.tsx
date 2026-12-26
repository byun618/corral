// @vitest-environment happy-dom
// CORR-59 `useUserProfileSpaces` — `shown` 의 신원(r1 R1-claude-7). 레포 귀속(`repoOwners`)만 바뀐 store 가 와도 같은 함수다 —
// 작업 화면은 이 함수가 바뀔 때마다 스페이스 묶음·불러오는 대상을 다시 계산한다(상태 도착마다 `claimRepos` 가 새 store 를 만든다).
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { UserProfileStore } from '../../../shared/user-profiles.js'
import { useUserProfileSpaces, type UserProfileSpaceView } from './useUserProfileSpaces.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

let host: HTMLDivElement
let root: Root
let seen: UserProfileSpaceView[]
beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  seen = []
  Reflect.set(window, 'corral', { getWorkSettings: async () => null, onWorkSettings: () => () => {}, setUiPrefs: () => {} })
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  Reflect.deleteProperty(window, 'corral')
})

function Probe({ store }: { store: UserProfileStore | null }): null {
  seen.push(useUserProfileSpaces({ store }))
  return null
}
const draw = (store: UserProfileStore | null): void => { act(() => root.render(createElement(Probe, { store }))) }
const last = (): UserProfileSpaceView => {
  const view = seen.at(-1)
  if (view === undefined) throw new Error('그린 적 없음')
  return view
}

const PROFILES = [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }]

it('레포 귀속만 바뀐 store(같은 프로필 배열·같은 활성 id)로 다시 그려도 shown 이 같은 함수다', () => {
  const store: UserProfileStore = { profiles: PROFILES, activeId: 'home', repoOwners: { '/repo/a': 'home' } }
  draw(store)
  act(() => last().hydrate({ userProfileSpaces: { c1: { B: 'work' } } }))
  const before = last().shown
  draw({ ...store, repoOwners: { '/repo/a': 'home', '/repo/b': 'work' } })
  draw({ ...store, repoOwners: {} })
  expect(last().shown).toBe(before)
  expect(last().shown({ connectionId: 'c1', spaceKey: 'B' })).toBe(false)
})

it('대조 — 활성 프로필이 바뀌면 새 함수이고 판정이 따른다', () => {
  const store: UserProfileStore = { profiles: PROFILES, activeId: 'home', repoOwners: {} }
  draw(store)
  act(() => last().hydrate({ userProfileSpaces: { c1: { B: 'work' } } }))
  const before = last().shown
  draw({ ...store, activeId: 'work' })
  expect(last().shown).not.toBe(before)
  expect(last().shown({ connectionId: 'c1', spaceKey: 'B' })).toBe(true)
})

it('삭제 확인 수 — 작업 설정 받기가 실패해 아직 모르면 지정을 전부 센다 · 그 뒤 push 가 오면 지금 있는 스페이스만(r2 R2-grok-3)', async () => {
  let push: ((value: unknown) => void) | null = null
  Reflect.set(window, 'corral', {
    getWorkSettings: async () => { throw new Error('받기 실패') },
    onWorkSettings: (listener: (value: unknown) => void) => { push = listener; return () => { push = null } },
    setUiPrefs: () => {},
  })
  draw({ profiles: PROFILES, activeId: 'home', repoOwners: {} })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  act(() => last().hydrate({ userProfileSpaces: { c1: { B: 'work', Z: 'work' }, gone: { Q: 'work' } } }))
  expect(last().countOf('work')).toBe(3)
  const connection = { id: 'c1', spaces: [{ key: 'A' }, { key: 'B' }] }
  act(() => { push?.({ sources: [], connections: [connection], repoDefaults: [] }) })
  expect(last().countOf('work')).toBe(1)
})

it('C1⑤ 지정 바꾸기·삭제 옮기기의 쓰기는 setUiPrefs 뿐 — 다른 쓰기 메서드(작업 요청·숨김·레포 기본 등)는 0 회(r3 R3-claude-1)', () => {
  const calls: string[] = []
  const reads = new Set(['getWorkSettings', 'onWorkSettings'])
  Reflect.set(window, 'corral', new Proxy({}, {
    get: (_target, key) => () => {
      calls.push(String(key))
      if (key === 'onWorkSettings') return () => {}
      return Promise.resolve(null)
    },
  }))
  draw({ profiles: PROFILES, activeId: 'home', repoOwners: {} })
  act(() => last().hydrate({ userProfileSpaces: { c1: { B: 'work' } } }))
  act(() => last().assign({ space: { connectionId: 'c1', spaceKey: 'C' }, to: 'work' }))
  act(() => last().assign({ space: { connectionId: 'c1', spaceKey: 'B' }, to: null }))
  act(() => last().moveFrom({ from: 'work', to: 'home' }))
  const writes = calls.filter((name) => !reads.has(name))
  expect(writes).toEqual(['setUiPrefs', 'setUiPrefs', 'setUiPrefs'])
})

it('첫 읽기보다 push 가 먼저 왔으면 늦게 온 첫 읽기는 버린다(r3 R3-claude-4)', async () => {
  let push: ((value: unknown) => void) | null = null
  let answer: ((value: unknown) => void) | null = null
  Reflect.set(window, 'corral', {
    getWorkSettings: () => new Promise<unknown>((resolve) => { answer = resolve }),
    onWorkSettings: (listener: (value: unknown) => void) => { push = listener; return () => { push = null } },
    setUiPrefs: () => {},
  })
  draw({ profiles: PROFILES, activeId: 'home', repoOwners: {} })
  act(() => last().hydrate({ userProfileSpaces: { c1: { B: 'work', C: 'work' } } }))
  act(() => { push?.({ sources: [], connections: [{ id: 'c1', spaces: [{ key: 'B' }, { key: 'C' }] }], repoDefaults: [] }) })
  expect(last().countOf('work')).toBe(2)
  // 옛 값(B 만 있던 때)이 늦게 온다.
  await act(async () => { answer?.({ sources: [], connections: [{ id: 'c1', spaces: [{ key: 'B' }] }], repoDefaults: [] }); await new Promise((resolve) => setTimeout(resolve, 0)) })
  expect(last().countOf('work')).toBe(2)
})
