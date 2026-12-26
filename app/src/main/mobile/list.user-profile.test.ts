// CORR-57 C12① — 폰 목록은 사용자 프로필과 무관하다(G9). 같은 트리에 프로필 칸이 있는 ui-prefs / 없는 ui-prefs 를 넣어 `buildMobileList` 출력이 같은지 —
// 여러 프로필·활성 프로필을 바꿔 가며. 프로필 칸은 실제 `UiPrefsStore` 로 디스크에 썼다 다시 읽은 값이다(모양 그대로).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { UiPrefs } from '../../shared/types.js'
import { UiPrefsStore } from '../ui-prefs.js'
import { buildMobileList } from './list.js'
import { FIXTURE_NOW, listFixture } from './list-fixture.js'

function prefs(patch: Partial<UiPrefs> = {}): UiPrefs {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c57m-'))
  const store = new UiPrefsStore(dir)
  store.load()
  store.update(patch)
  const reread = new UiPrefsStore(dir)
  reread.load()
  const value = reread.get()
  fs.rmSync(dir, { recursive: true, force: true })
  return value
}

describe('C12① 폰 목록은 프로필과 무관', () => {
  const state = listFixture()
  const roots = state.repos.map((repo) => repo.root)
  const base = { sidebarSortBy: 'name', manualRepoOrder: [...roots].reverse() } as const satisfies Partial<UiPrefs>
  const without = buildMobileList({ state, prefs: prefs(base), now: FIXTURE_NOW })

  it('프로필 칸이 없는 ui-prefs 와 있는 ui-prefs(여러 프로필 · 활성 프로필마다) — 출력이 같다', () => {
    expect(roots.length).toBeGreaterThan(1)
    expect(without.repos.length).toBeGreaterThan(0)
    const [first = '', ...rest] = roots
    const profiles = { userProfiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }], userProfileRepos: Object.fromEntries([[first, 'home'], ...rest.map((root) => [root, 'work'])]) }
    for (const active of ['home', 'work']) {
      const withProfiles = prefs({ ...base, ...profiles, activeUserProfileId: active })
      expect(withProfiles.activeUserProfileId).toBe(active)
      expect(buildMobileList({ state, prefs: withProfiles, now: FIXTURE_NOW })).toEqual(without)
    }
  })
  it('프로필 하나(「기본」)·빈 귀속도 같다', () => {
    const one = prefs({ ...base, userProfiles: [{ id: 'only', name: '기본' }], activeUserProfileId: 'only', userProfileRepos: {} })
    expect(buildMobileList({ state, prefs: one, now: FIXTURE_NOW })).toEqual(without)
  })
  it('양성 대조 — 폰이 읽는 칸(정렬)을 바꾸면 출력이 달라진다(같음 판정이 무딘 비교가 아니다)', () => {
    const other = buildMobileList({ state, prefs: prefs({ ...base, sidebarSortBy: 'recent', manualRepoOrder: roots }), now: FIXTURE_NOW })
    expect(other).not.toEqual(without)
  })
})
