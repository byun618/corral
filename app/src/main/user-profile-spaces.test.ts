// CORR-59 스페이스 → 프로필 지정(`shared/user-profile-spaces.ts`) — C1(저장·옛 파일·재기동·깨진 칸·다른 파일 그대로·폰)·C6①③(삭제 옮기기·없는 프로필).
// 저장 왕복은 실제 `UiPrefsStore` 로 디스크에 쓰고 새 인스턴스로 다시 읽는다(재기동 모사). 연결·스페이스 이름은 지어낸 값.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { UiPrefs } from '../shared/types.js'
import { UiPrefsStore } from './ui-prefs.js'
import { buildMobileList } from './mobile/list.js'
import { FIXTURE_NOW, listFixture } from './mobile/list-fixture.js'
import { assignSpace, isSpaceShown, moveSpaces, readUserProfileSpaces, spaceCountOf, spaceOwnerOf, type SpaceProfiles, type UserProfileSpaces } from '../shared/user-profile-spaces.js'

const PROFILES: SpaceProfiles = { profiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }], activeId: 'home' }
const B = { connectionId: 'c1', spaceKey: 'B' }
const SAME_KEY_OTHER_CONNECTION = { connectionId: 'c2', spaceKey: 'B' }

let dir = ''
let saved: string | undefined
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c59-prefs-'))
  saved = process.env.CORRAL_UI_PREFS
  process.env.CORRAL_UI_PREFS = path.join(dir, 'ui-prefs.json')
})
afterEach(() => {
  if (saved === undefined) delete process.env.CORRAL_UI_PREFS
  else process.env.CORRAL_UI_PREFS = saved
  fs.rmSync(dir, { recursive: true, force: true })
})
const freshStore = (): UiPrefsStore => {
  const store = new UiPrefsStore(dir)
  store.load()
  return store
}
const fileText = (): string => fs.readFileSync(path.join(dir, 'ui-prefs.json'), 'utf8')

describe('C1 저장·모델', () => {
  it('C1① 지정은 ui-prefs 의 칸 하나 — 키는 (연결 id, 스페이스 키) 쌍, 값은 프로필 id 하나', () => {
    const spaces = assignSpace({ spaces: assignSpace({ spaces: {}, space: B, to: 'work' }), space: B, to: 'home' })
    // 같은 스페이스를 다시 지정하면 덮는다 — 두 프로필에 걸릴 모양이 없다.
    expect(spaces).toEqual({ c1: { B: 'home' } })
    // 다른 연결의 같은 키는 따로다.
    const both = assignSpace({ spaces, space: SAME_KEY_OTHER_CONNECTION, to: 'work' })
    expect(spaceOwnerOf({ store: PROFILES, spaces: both, space: B })).toBe('home')
    expect(spaceOwnerOf({ store: PROFILES, spaces: both, space: SAME_KEY_OTHER_CONNECTION })).toBe('work')
    freshStore().update({ userProfileSpaces: both })
    expect(JSON.parse(fileText()).userProfileSpaces).toEqual({ c1: { B: 'home' }, c2: { B: 'work' } })
    expect(fs.readdirSync(dir)).toEqual(['ui-prefs.json'])
  })
  it('C1① 「모든 프로필」 로 돌리면 지정을 지운다 · 바뀐 것이 없으면 같은 객체', () => {
    const spaces = assignSpace({ spaces: {}, space: B, to: 'work' })
    expect(assignSpace({ spaces, space: B, to: 'work' })).toBe(spaces)
    expect(assignSpace({ spaces, space: B, to: null })).toEqual({})
  })
  it('C1② 칸이 없는 옛 ui-prefs — 그대로 읽히고(지정 0), 다른 칸을 써도 파일에 지정 칸을 만들지 않는다', () => {
    fs.writeFileSync(path.join(dir, 'ui-prefs.json'), JSON.stringify({ version: 1, sidebarWidth: 280, tasksPage: { view: 'list' } }))
    const store = freshStore()
    expect('userProfileSpaces' in store.get()).toBe(false)
    expect(readUserProfileSpaces(store.get().userProfileSpaces)).toEqual({})
    store.update({ sidebarWidth: 300 })
    expect('userProfileSpaces' in JSON.parse(fileText())).toBe(false)
  })
  it('C1③ 저장 → 새 인스턴스로 다시 읽기(재기동 모사) 뒤 지정이 같다 · get 은 사본', () => {
    const spaces: UserProfileSpaces = { c1: { B: 'work', C: 'home' }, c2: { E: 'work' } }
    freshStore().update({ userProfileSpaces: spaces })
    const reread = freshStore().get()
    expect(reread.userProfileSpaces).toEqual(spaces)
    const copy = reread.userProfileSpaces
    if (copy?.['c1'] !== undefined) copy['c1']['B'] = 'home'
    expect(freshStore().get().userProfileSpaces).toEqual(spaces)
  })
  it('C1④ 깨진 칸(배열·숫자·빈 키·빈 값)은 그것만 버리고 다른 칸은 그대로', () => {
    const others = { tasksPage: { view: 'board', space: { kind: 'all' } }, userProfiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }], activeUserProfileId: 'work', userProfileRepos: { '/repo/a': 'home' }, sidebarWidth: 280 }
    const broken: [string, unknown, UserProfileSpaces][] = [
      ['배열', ['c1'], {}],
      ['숫자', 7, {}],
      ['연결 값이 배열', { c1: ['B'], c2: { E: 'work' } }, { c2: { E: 'work' } }],
      ['빈 연결 키', { '': { B: 'work' }, c2: { E: 'work' } }, { c2: { E: 'work' } }],
      ['빈 스페이스 키·빈 값·숫자 값', { c1: { '': 'work', B: '', C: 5, D: 'home' } }, { c1: { D: 'home' } }],
    ]
    for (const [label, value, expected] of broken) {
      fs.writeFileSync(path.join(dir, 'ui-prefs.json'), JSON.stringify({ version: 1, ...others, userProfileSpaces: value }))
      const prefs = freshStore().get()
      expect(prefs.userProfileSpaces, label).toEqual(expected)
      expect({ tasksPage: prefs.tasksPage, userProfiles: prefs.userProfiles, activeUserProfileId: prefs.activeUserProfileId, userProfileRepos: prefs.userProfileRepos, sidebarWidth: prefs.sidebarWidth }, label).toEqual(others)
    }
  })
  // 판별력 없음(r3 R3-claude-1) — `UiPrefsStore` 는 처음부터 이 파일들을 열지 않아 구현을 지워도 통과한다. 남겨 두는 것은 저장소 쪽 회귀 그물일 뿐,
  // C1⑤ 의 판별 시험은 렌더러 쓰기 경로 장면(`hooks/useUserProfileSpaces.test.tsx` 「C1⑤」)이다.
  it('C1⑤ 지정을 바꿔도 work-connections.json·corral-local.sqlite·repos.json·settings.json 바이트가 같다', () => {
    const files = ['work-connections.json', 'corral-local.sqlite', 'repos.json', 'settings.json']
    for (const name of files) fs.writeFileSync(path.join(dir, name), crypto.randomBytes(64))
    const hash = (): string[] => files.map((name) => crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, name))).digest('hex'))
    const before = hash()
    const store = freshStore()
    store.update({ userProfileSpaces: { c1: { B: 'work' } } })
    store.update({ userProfileSpaces: {} })
    expect(hash()).toEqual(before)
  })
})

describe('C1⑥ 폰 목록은 지정 칸과 무관', () => {
  function prefs(patch: Partial<UiPrefs>): UiPrefs {
    const store = freshStore()
    store.update(patch)
    return freshStore().get()
  }
  it('지정 칸이 없을 때와 있을 때 `buildMobileList` 출력이 같다', () => {
    const state = listFixture()
    const without = buildMobileList({ state, prefs: prefs({ sidebarSortBy: 'name' }), now: FIXTURE_NOW })
    const withSpaces = prefs({ sidebarSortBy: 'name', userProfileSpaces: { c1: { B: 'work', C: 'home' } } })
    expect(withSpaces.userProfileSpaces).toEqual({ c1: { B: 'work', C: 'home' } })
    expect(buildMobileList({ state, prefs: withSpaces, now: FIXTURE_NOW })).toEqual(without)
  })
  it('양성 대조 — 폰이 읽는 칸(정렬)을 바꾸면 출력이 달라진다', () => {
    const state = listFixture()
    const roots = state.repos.map((repo) => repo.root)
    const a = buildMobileList({ state, prefs: prefs({ sidebarSortBy: 'name', manualRepoOrder: [...roots].reverse() }), now: FIXTURE_NOW })
    const b = buildMobileList({ state, prefs: prefs({ sidebarSortBy: 'recent', manualRepoOrder: roots }), now: FIXTURE_NOW })
    expect(b).not.toEqual(a)
  })
})

describe('보이는 스페이스 판정 (R1·R7)', () => {
  const spaces: UserProfileSpaces = { c1: { B: 'work', C: 'home', G: 'gone' } }
  it('미지정·활성 프로필 지정은 보이고, 다른 프로필 지정은 가린다', () => {
    expect(isSpaceShown({ store: PROFILES, spaces, space: { connectionId: 'c1', spaceKey: 'A' } })).toBe(true)
    expect(isSpaceShown({ store: PROFILES, spaces, space: { connectionId: 'c1', spaceKey: 'C' } })).toBe(true)
    expect(isSpaceShown({ store: PROFILES, spaces, space: B })).toBe(false)
    expect(isSpaceShown({ store: { ...PROFILES, activeId: 'work' }, spaces, space: B })).toBe(true)
    expect(isSpaceShown({ store: { ...PROFILES, activeId: 'work' }, spaces, space: { connectionId: 'c1', spaceKey: 'C' } })).toBe(false)
  })
  it('프로필 저장을 읽기 전(store null)에는 모두 보인다', () => {
    expect(isSpaceShown({ store: null, spaces, space: B })).toBe(true)
  })
  it('C6③ 없는 프로필 id 를 가리키는 지정은 미지정으로 읽힌다(모든 프로필에서 보임)', () => {
    const G = { connectionId: 'c1', spaceKey: 'G' }
    expect(spaceOwnerOf({ store: PROFILES, spaces, space: G })).toBeNull()
    expect(isSpaceShown({ store: PROFILES, spaces, space: G })).toBe(true)
    expect(isSpaceShown({ store: { ...PROFILES, activeId: 'work' }, spaces, space: G })).toBe(true)
  })
})

describe('C6 프로필 삭제·남은 지정 (R6·R7)', () => {
  it('C6① 지운 프로필의 지정은 삭제 뒤 활성 프로필로 옮겨지고, 다른 지정은 그대로', () => {
    const spaces: UserProfileSpaces = { c1: { B: 'work', C: 'home' }, c2: { E: 'work' } }
    expect(moveSpaces({ spaces, from: 'work', to: 'home' })).toEqual({ c1: { B: 'home', C: 'home' }, c2: { E: 'home' } })
    // 옮길 것이 없으면 같은 객체(파일 쓰기 없음).
    expect(moveSpaces({ spaces, from: 'side', to: 'home' })).toBe(spaces)
  })
  it('C6② 삭제 확인 수 — 지금 있는 스페이스의 그 프로필 지정만(없어진 연결·스페이스는 세지 않고, 목록을 모르는 연결은 센다)', () => {
    const spaces: UserProfileSpaces = { c1: { B: 'work', C: 'home', X: 'work' }, c2: { E: 'work' }, gone: { Z: 'work' } }
    const known = new Map<string, readonly string[] | null>([['c1', ['A', 'B', 'C']], ['c2', null]])
    expect(spaceCountOf({ spaces, id: 'work', known })).toBe(2)
    expect(spaceCountOf({ spaces, id: 'home', known })).toBe(1)
    expect(spaceCountOf({ spaces, id: 'side', known })).toBe(0)
  })
  it('C6② 작업 설정을 아직 못 받았으면(known null) 그 프로필 지정을 전부 센다(r2 R2-grok-3)', () => {
    const spaces: UserProfileSpaces = { c1: { B: 'work', C: 'home', X: 'work' }, c2: { E: 'work' }, gone: { Z: 'work' } }
    expect(spaceCountOf({ spaces, id: 'work', known: null })).toBe(4)
    expect(spaceCountOf({ spaces, id: 'home', known: null })).toBe(1)
  })
})
