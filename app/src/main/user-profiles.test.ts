// CORR-57 사용자 프로필 모델(`shared/user-profiles.ts`) — C1(이행·저장·깨진 저장)·C2(레포가 사라지지 않는다 — 불변식 P)·C3①④(이름·이름 바꾸기)·E9(삭제).
// 저장 왕복은 실제 `UiPrefsStore` 로 디스크에 쓰고 새 인스턴스로 다시 읽는다(재기동 모사). 레포 경로는 지어낸 값.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { UiPrefsStore } from './ui-prefs.js'
import {
  checkProfileName,
  claimRepos,
  createProfile,
  DEFAULT_USER_PROFILE_NAME,
  deleteProfile,
  forgetRepo,
  hiddenOwnerNames,
  invariantHolds,
  isRepoVisible,
  LAST_PROFILE_REASON,
  moveRepo,
  normalizeUserProfiles,
  ownerOf,
  pruneRepos,
  renameProfile,
  reposOf,
  storeToPrefs,
  switchProfile,
  type UserProfileStore,
} from '../shared/user-profiles.js'

const ids = (): (() => string) => {
  let n = 0
  return () => `p${++n}`
}
const ROOTS = ['/repo/a', '/repo/b', '/repo/c']
const visibleOf = (store: UserProfileStore, roots: readonly string[] = ROOTS): string[] => roots.filter((root) => isRepoVisible({ store, root }))
const ok = (result: ReturnType<typeof createProfile>): UserProfileStore => {
  if (result.kind !== 'ok') throw new Error(`거절: ${result.reason}`)
  return result.store
}
/** 「개인」(a·b)·「회사」(c), 「개인」 활성. */
function twoProfiles(): UserProfileStore {
  const base = claimRepos({ store: normalizeUserProfiles({ prefs: null, newId: () => 'home' }), roots: ['/repo/a', '/repo/b'] })
  const renamed = ok(renameProfile({ store: base, id: 'home', name: '개인' }))
  const withWork = ok(createProfile({ store: renamed, name: '회사', id: 'work' }))
  const claimed = claimRepos({ store: withWork, roots: ROOTS })
  return switchProfile({ store: claimed, id: 'home' })
}

let dir = ''
let saved: string | undefined
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c57-prefs-'))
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

describe('C1 모델·저장·이행', () => {
  it('C1① 프로필 저장이 없는 기존 사용자 — 「기본」 하나에 모든 등록 레포가 귀속', () => {
    fs.writeFileSync(path.join(dir, 'ui-prefs.json'), JSON.stringify({ version: 1, sidebarWidth: 300, collapsedRepos: ['/repo/a'] }))
    const prefs = freshStore().get()
    expect('userProfiles' in prefs).toBe(false)
    const store = claimRepos({ store: normalizeUserProfiles({ prefs, newId: ids() }), roots: ROOTS })
    expect(store.profiles).toEqual([{ id: 'p1', name: DEFAULT_USER_PROFILE_NAME }])
    expect(store.activeId).toBe('p1')
    expect(ROOTS.map((root) => ownerOf({ store, root }))).toEqual(['p1', 'p1', 'p1'])
    expect(visibleOf(store)).toEqual(ROOTS)
    expect(invariantHolds({ store, roots: ROOTS })).toBe(true)
  })

  it('C1② 저장은 ui-prefs 파일의 세 칸 — 다른 영속 파일을 만들지 않는다', () => {
    const prefs = freshStore()
    prefs.update(storeToPrefs(twoProfiles()))
    expect(fs.readdirSync(dir)).toEqual(['ui-prefs.json'])
    const file = JSON.parse(fs.readFileSync(path.join(dir, 'ui-prefs.json'), 'utf8'))
    expect(Object.keys(file).filter((key) => key.toLowerCase().includes('profile')).sort()).toEqual(['activeUserProfileId', 'userProfileRepos', 'userProfiles'])
  })

  it('C1③ 저장 → 새 인스턴스로 다시 읽기(재기동 모사) — 목록·순서·이름·활성·귀속이 같다', () => {
    const before = switchProfile({ store: twoProfiles(), id: 'work' })
    freshStore().update(storeToPrefs(before))
    const after = normalizeUserProfiles({ prefs: freshStore().get(), newId: () => 'never' })
    expect(after).toEqual(before)
  })

  it('C1④ load·get·update 를 거쳐 칸이 남고, 기존 칸·폰이 읽는 칸은 그대로', () => {
    const old = { version: 1, sidebarWidth: 280, manualRepoOrder: ['/repo/b', '/repo/a'], manualWorktreeOrder: { '/repo/a': ['/repo/a-w'] }, sidebarSortBy: 'name' }
    fs.writeFileSync(path.join(dir, 'ui-prefs.json'), JSON.stringify(old))
    const store = freshStore()
    const phoneBefore = ((p) => ({ sidebarSortBy: p.sidebarSortBy, sidebarProjectOrderBy: p.sidebarProjectOrderBy, manualRepoOrder: p.manualRepoOrder, manualWorktreeOrder: p.manualWorktreeOrder, manualFlatOrder: p.manualFlatOrder }))(store.get())
    store.update(storeToPrefs(twoProfiles()))
    // 다른 칸 하나를 써도 프로필 칸이 남는다(얕은 병합).
    store.update({ sidebarWidth: 300 })
    const reread = freshStore().get()
    expect(reread.userProfiles).toEqual([{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }])
    expect(reread.activeUserProfileId).toBe('home')
    expect(reread.userProfileRepos).toEqual({ '/repo/a': 'home', '/repo/b': 'home', '/repo/c': 'work' })
    expect(reread.sidebarWidth).toBe(300)
    const phoneAfter = { sidebarSortBy: reread.sidebarSortBy, sidebarProjectOrderBy: reread.sidebarProjectOrderBy, manualRepoOrder: reread.manualRepoOrder, manualWorktreeOrder: reread.manualWorktreeOrder, manualFlatOrder: reread.manualFlatOrder }
    expect(phoneAfter).toEqual(phoneBefore)
    // get 은 사본 — 바꿔도 저장소 값이 안 바뀐다.
    reread.userProfiles?.push({ id: 'x', name: 'x' })
    expect(freshStore().get().userProfiles).toHaveLength(2)
  })

  const broken: [string, string][] = [
    ['파싱 불가', '{ not json'],
    ['프로필 목록 빔', JSON.stringify({ version: 1, userProfiles: [], activeUserProfileId: 'home', userProfileRepos: { '/repo/a': 'home' } })],
    ['없는 프로필을 가리키는 귀속', JSON.stringify({ version: 1, userProfiles: [{ id: 'home', name: '개인' }], activeUserProfileId: 'home', userProfileRepos: { '/repo/a': 'gone', '/repo/b': 'home' } })],
    ['활성 id 가 없는 프로필', JSON.stringify({ version: 1, userProfiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }], activeUserProfileId: 'gone', userProfileRepos: { '/repo/a': 'work' } })],
    ['타입이 틀린 칸', JSON.stringify({ version: 1, userProfiles: 'oops', activeUserProfileId: 7, userProfileRepos: ['x'] })],
    ['목록 안 항목이 틀림', JSON.stringify({ version: 1, userProfiles: [null, { id: '', name: 'x' }, { id: 'home', name: '   ' }, { id: 'ok', name: '회사' }, { id: 'ok', name: '중복' }], activeUserProfileId: 'ok', userProfileRepos: { '/repo/a': 5 } })],
  ]
  it.each(broken)('C1⑤ 깨진 저장 「%s」 — 예외 없이 뜨고 불변식 P', (_label, text) => {
    fs.writeFileSync(path.join(dir, 'ui-prefs.json'), text)
    const prefs = freshStore().get()
    const store = claimRepos({ store: normalizeUserProfiles({ prefs, newId: () => 'fresh' }), roots: ROOTS })
    expect(store.profiles.length).toBeGreaterThan(0)
    expect(store.profiles.some((profile) => profile.id === store.activeId)).toBe(true)
    expect(invariantHolds({ store, roots: ROOTS })).toBe(true)
  })
  it('C1⑤ 빈 목록이면 「기본」 하나', () => {
    const store = normalizeUserProfiles({ prefs: { userProfiles: [], activeUserProfileId: null, userProfileRepos: {} }, newId: () => 'fresh' })
    expect(store.profiles).toEqual([{ id: 'fresh', name: '기본' }])
  })
  it('C1⑤ 활성 id 가 없는 프로필이면 첫 프로필', () => {
    const store = normalizeUserProfiles({ prefs: { userProfiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }], activeUserProfileId: 'gone', userProfileRepos: {} }, newId: () => 'never' })
    expect(store.activeId).toBe('home')
  })
  it('C1⑤ 없는 프로필 귀속은 지우고 활성 프로필로 기록된다', () => {
    const store = claimRepos({ store: normalizeUserProfiles({ prefs: { userProfiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }], activeUserProfileId: 'work', userProfileRepos: { '/repo/a': 'gone' } }, newId: () => 'never' }), roots: ['/repo/a'] })
    expect(store.repoOwners).toEqual({ '/repo/a': 'work' })
  })
})

describe('C2 레포가 사라지지 않는다 — 불변식 P', () => {
  it('C2① GUI 추가(한 번에 여럿) → 그때 활성 프로필', () => {
    const store = claimRepos({ store: switchProfile({ store: twoProfiles(), id: 'work' }), roots: ['/repo/d', '/repo/e'] })
    expect([ownerOf({ store, root: '/repo/d' }), ownerOf({ store, root: '/repo/e' })]).toEqual(['work', 'work'])
    expect(invariantHolds({ store, roots: [...ROOTS, '/repo/d', '/repo/e'] })).toBe(true)
  })
  it('C2② 상태에 새 root(CLI·앱 꺼진 동안) → 처음 본 그때의 활성 프로필, 그 뒤 전환해도 따라가지 않는다', () => {
    const seen = claimRepos({ store: twoProfiles(), roots: [...ROOTS, '/repo/cli'] })
    expect(ownerOf({ store: seen, root: '/repo/cli' })).toBe('home')
    const switched = claimRepos({ store: switchProfile({ store: seen, id: 'work' }), roots: [...ROOTS, '/repo/cli'] })
    expect(ownerOf({ store: switched, root: '/repo/cli' })).toBe('home')
    expect(visibleOf(switched, [...ROOTS, '/repo/cli'])).toEqual(['/repo/c'])
  })
  it('C2④ GUI 제거 → 귀속 지움, 같은 root 재추가 → 재추가 때의 활성 프로필', () => {
    const removed = forgetRepo({ store: twoProfiles(), root: '/repo/a' })
    expect('/repo/a' in removed.repoOwners).toBe(false)
    const readded = claimRepos({ store: switchProfile({ store: removed, id: 'work' }), roots: ROOTS })
    expect(ownerOf({ store: readded, root: '/repo/a' })).toBe('work')
    expect(invariantHolds({ store: readded, roots: ROOTS })).toBe(true)
  })
  it('C2⑤ 프로필로 옮기기', () => {
    const moved = moveRepo({ store: twoProfiles(), root: '/repo/a', to: 'work' })
    if (moved.kind !== 'ok') throw new Error('거절')
    expect(visibleOf(moved.store)).toEqual(['/repo/b'])
    expect(visibleOf(switchProfile({ store: moved.store, id: 'work' }))).toEqual(['/repo/a', '/repo/c'])
    expect(invariantHolds({ store: moved.store, roots: ROOTS })).toBe(true)
    expect(moveRepo({ store: twoProfiles(), root: '/repo/a', to: 'gone' }).kind).toBe('rejected')
  })
  it('C2⑥ 프로필 삭제 — 숨은 프로필 레포는 삭제 뒤 활성 프로필로, 지운 것이 활성이면 남은 첫 프로필로 전환 뒤 그리로', () => {
    const hidden = deleteProfile({ store: twoProfiles(), id: 'work' })
    if (hidden.kind !== 'ok') throw new Error('거절')
    expect(hidden.store.activeId).toBe('home')
    expect(ownerOf({ store: hidden.store, root: '/repo/c' })).toBe('home')
    const three = ok(createProfile({ store: twoProfiles(), name: '기타', id: 'etc' }))
    const active = deleteProfile({ store: switchProfile({ store: three, id: 'work' }), id: 'work' })
    if (active.kind !== 'ok') throw new Error('거절')
    expect(active.store.activeId).toBe('home')
    expect(ownerOf({ store: active.store, root: '/repo/c' })).toBe('home')
    expect(invariantHolds({ store: active.store, roots: ROOTS })).toBe(true)
  })
  it('C2⑦ 마지막 프로필 삭제 → 거절, 아무것도 안 바뀜', () => {
    const one = claimRepos({ store: normalizeUserProfiles({ prefs: null, newId: () => 'only' }), roots: ROOTS })
    const snapshot = JSON.stringify(one)
    const result = deleteProfile({ store: one, id: 'only' })
    expect(result).toEqual({ kind: 'rejected', reason: LAST_PROFILE_REASON })
    expect(JSON.stringify(one)).toBe(snapshot)
  })
  it('C2 무작위 조작 열(시드 고정, 400 단계) — 매 단계 뒤 P', () => {
    // mulberry32 — 시드 고정.
    let seed = 0x5eed57
    const random = (): number => {
      seed |= 0
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const pick = <T,>(list: readonly T[]): T => {
      const item = list[Math.floor(random() * list.length)]
      if (item === undefined) throw new Error('빈 목록')
      return item
    }
    const pool = Array.from({ length: 8 }, (_, index) => `/repo/r${index}`)
    let roots: string[] = pool.slice(0, 3)
    let next = 0
    let store = claimRepos({ store: normalizeUserProfiles({ prefs: null, newId: () => `g${next++}` }), roots })
    const counts: Record<string, number> = {}
    for (let step = 0; step < 400; step++) {
      const op = pick(['add', 'remove', 'move', 'create', 'delete', 'switch'] as const)
      counts[op] = (counts[op] ?? 0) + 1
      switch (op) {
        case 'add': {
          const candidates = pool.filter((root) => !roots.includes(root))
          if (candidates.length > 0) roots = [...roots, pick(candidates)]
          break
        }
        case 'remove': {
          if (roots.length > 0) {
            const root = pick(roots)
            roots = roots.filter((item) => item !== root)
            store = forgetRepo({ store, root })
          }
          break
        }
        case 'move': {
          if (roots.length > 0) {
            const result = moveRepo({ store, root: pick(roots), to: pick(store.profiles).id })
            if (result.kind === 'ok') store = result.store
          }
          break
        }
        case 'create': {
          const result = createProfile({ store, name: `프로필${next}`, id: `g${next++}` })
          if (result.kind === 'ok') store = result.store
          break
        }
        case 'delete': {
          const result = deleteProfile({ store, id: pick(store.profiles).id })
          if (result.kind === 'ok') store = result.store
          break
        }
        case 'switch':
          store = switchProfile({ store, id: pick(store.profiles).id })
          break
      }
      // 상태 도착 = 처음 본 레포 기록(훅 효과와 같은 자리).
      store = claimRepos({ store, roots })
      expect(invariantHolds({ store, roots }), `단계 ${step} ${op}`).toBe(true)
    }
    expect(Object.keys(counts).sort()).toEqual(['add', 'create', 'delete', 'move', 'remove', 'switch'])
  })
  it('P 점검기 양성 대조 — 기록 안 된 귀속이 둘 이상 프로필에 보이면 거짓', () => {
    const store: UserProfileStore = { profiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }], activeId: 'home', repoOwners: {} }
    expect(invariantHolds({ store, roots: ['/repo/a'] })).toBe(false)
  })
  it('P 점검기 양성 대조 — 없는 프로필을 가리키는 귀속(활성을 따라가 모든 프로필에 보임)은 거짓', () => {
    const store: UserProfileStore = { profiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }], activeId: 'home', repoOwners: { '/repo/a': 'gone' } }
    expect(invariantHolds({ store, roots: ['/repo/a'] })).toBe(false)
    // 대조 — 있는 프로필로 기록하면 참.
    expect(invariantHolds({ store: { ...store, repoOwners: { '/repo/a': 'work' } }, roots: ['/repo/a'] })).toBe(true)
  })
  it('P 점검기 양성 대조 — 중복 귀속(같은 id 의 프로필 둘 — 한 레포가 두 프로필에 보임)은 거짓', () => {
    const store: UserProfileStore = { profiles: [{ id: 'home', name: '개인' }, { id: 'home', name: '개인 사본' }, { id: 'work', name: '회사' }], activeId: 'home', repoOwners: { '/repo/a': 'home', '/repo/c': 'work' } }
    expect(invariantHolds({ store, roots: ['/repo/a', '/repo/c'] })).toBe(false)
    // 대조 — 사본을 빼면 참.
    expect(invariantHolds({ store: { ...store, profiles: store.profiles.filter((profile) => profile.name !== '개인 사본') }, roots: ['/repo/a', '/repo/c'] })).toBe(true)
  })
  it('P 점검기 양성 대조 — 등록 레포가 어느 프로필에도 안 보이면(활성 id 가 없는 프로필) 거짓', () => {
    const store: UserProfileStore = { profiles: [{ id: 'home', name: '개인' }], activeId: 'gone', repoOwners: { '/repo/a': 'home' } }
    expect(invariantHolds({ store, roots: ['/repo/a'] })).toBe(false)
  })
})

describe('귀속 찌꺼기 정리 · 숨은 프로필 이름 (R1-claude-2 · R1-9)', () => {
  it('pruneRepos — 등록 목록에 없는 root 의 귀속만 지우고, 같은 root 가 다시 나타나면 그때의 활성', () => {
    const store: UserProfileStore = { profiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }], activeId: 'home', repoOwners: { '/repo/a': 'home', '/repo/gone': 'work' } }
    const pruned = pruneRepos({ store, registered: ['/repo/a'] })
    expect(pruned.repoOwners).toEqual({ '/repo/a': 'home' })
    expect(pruneRepos({ store: pruned, registered: ['/repo/a'] })).toBe(pruned)
    expect(claimRepos({ store: pruned, roots: ['/repo/a', '/repo/gone'] }).repoOwners['/repo/gone']).toBe('home')
  })
  it('hiddenOwnerNames — 숨은 프로필 이름만(만든 순서, 겹침 없이)', () => {
    const store: UserProfileStore = { profiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }, { id: 'etc', name: '기타' }], activeId: 'home', repoOwners: { '/repo/a': 'home', '/repo/c': 'work', '/repo/d': 'work', '/repo/e': 'etc' } }
    expect(hiddenOwnerNames({ store, roots: ['/repo/e', '/repo/c', '/repo/d', '/repo/a'] })).toEqual(['회사', '기타'])
    expect(hiddenOwnerNames({ store, roots: ['/repo/a'] })).toEqual([])
  })
})

describe('C3 이름·이름 바꾸기 (E10)', () => {
  const profiles = [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }]
  it.each([
    ['빈 이름', '   ', '이름을 입력하세요'],
    ['41자', 'a'.repeat(41), '이름은 40자 이하로 입력하세요'],
    ['제어 문자', 'a\u0007b', '이름에 제어 문자를 쓸 수 없습니다'],
    ['같은 이름(대소문자 무시)', ' 회사 ', '같은 이름의 프로필이 이미 있습니다'],
  ])('C3① %s → 이유 있는 거절', (_label, name, reason) => {
    expect(checkProfileName({ profiles, name })).toEqual({ kind: 'rejected', reason })
  })
  it('C3① 대소문자만 다른 이름도 거절 · 40자는 통과 · 앞뒤 공백은 뗀다', () => {
    expect(checkProfileName({ profiles: [{ id: 'x', name: 'Work' }], name: 'work' }).kind).toBe('rejected')
    expect(checkProfileName({ profiles, name: 'a'.repeat(40) }).kind).toBe('ok')
    expect(checkProfileName({ profiles, name: '  기타 ' })).toEqual({ kind: 'ok', name: '기타' })
  })
  it('C3① 거절이면 저장 변화 0', () => {
    const store = twoProfiles()
    const snapshot = JSON.stringify(store)
    expect(createProfile({ store, name: '개인', id: 'x' }).kind).toBe('rejected')
    expect(renameProfile({ store, id: 'work', name: '' }).kind).toBe('rejected')
    expect(JSON.stringify(store)).toBe(snapshot)
  })
  it('C3② 만들기 → 목록 끝에 추가되고 그 프로필로 전환', () => {
    const store = ok(createProfile({ store: twoProfiles(), name: '기타', id: 'etc' }))
    expect(store.profiles.map((profile) => profile.id)).toEqual(['home', 'work', 'etc'])
    expect(store.activeId).toBe('etc')
    expect(visibleOf(store)).toEqual([])
  })
  it('C3④ 이름 바꾸기는 순서·귀속·활성을 바꾸지 않는다 · 자기 이름 그대로는 통과', () => {
    const before = twoProfiles()
    const after = ok(renameProfile({ store: before, id: 'work', name: '회사2' }))
    expect(after.profiles.map((profile) => profile.id)).toEqual(['home', 'work'])
    expect(after.repoOwners).toEqual(before.repoOwners)
    expect(after.activeId).toBe(before.activeId)
    expect(renameProfile({ store: before, id: 'work', name: '회사' }).kind).toBe('ok')
  })
  it('E9 삭제 확인 수 — 그 프로필의 등록 레포 수', () => {
    expect(reposOf({ store: twoProfiles(), id: 'home', roots: ROOTS })).toEqual(['/repo/a', '/repo/b'])
    expect(reposOf({ store: twoProfiles(), id: 'work', roots: ROOTS })).toEqual(['/repo/c'])
  })
})
