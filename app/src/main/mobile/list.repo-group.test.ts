// CORR-58 B11① — 폰 목록은 레포 그룹과 무관하다(G9). 같은 트리에 그룹 칸이 있는 ui-prefs / 없는 ui-prefs 로 `buildMobileList` 출력이 같은지 —
// 그룹 여럿·접힘·여러 프로필, 활성 프로필을 바꿔 가며. 그룹 칸은 실제 `UiPrefsStore` 로 디스크에 썼다 다시 읽은 값이다.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { UiPrefs } from '../../shared/types.js'
import { UiPrefsStore } from '../ui-prefs.js'
import { buildMobileList } from './list.js'
import { FIXTURE_NOW, listFixture } from './list-fixture.js'

function prefs(patch: Partial<UiPrefs> = {}): UiPrefs {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c58m-'))
  const store = new UiPrefsStore(dir)
  store.load()
  store.update(patch)
  const reread = new UiPrefsStore(dir)
  reread.load()
  const value = reread.get()
  fs.rmSync(dir, { recursive: true, force: true })
  return value
}

describe('B11① 폰 목록은 레포 그룹과 무관', () => {
  const state = listFixture()
  const roots = state.repos.map((repo) => repo.root)
  const [first = '', second = '', ...rest] = roots
  const base = { sidebarSortBy: 'name', manualRepoOrder: [...roots].reverse() } as const satisfies Partial<UiPrefs>
  const profiles = { userProfiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }], userProfileRepos: Object.fromEntries([[first, 'home'], [second, 'work'], ...rest.map((root) => [root, 'work'])]) }
  const without = buildMobileList({ state, prefs: prefs(base), now: FIXTURE_NOW })

  it('그룹 칸이 없는 ui-prefs 와 있는 ui-prefs(그룹 여럿·접힘·여러 프로필 · 활성 프로필마다) — 출력이 같다', () => {
    expect(roots.length).toBeGreaterThan(1)
    const groups = {
      repoGroupList: [{ id: 'g2', profileId: 'work', name: '회사' }, { id: 'g1', profileId: 'home', name: '묶음' }],
      repoGroupMembers: Object.fromEntries([[first, 'g1'], [second, 'g2'], ...rest.map((root) => [root, 'g2'])]),
      collapsedRepoGroups: ['g1'],
    }
    for (const active of ['home', 'work']) {
      const withGroups = prefs({ ...base, ...profiles, activeUserProfileId: active, ...groups })
      expect(withGroups.repoGroupList).toHaveLength(2)
      expect(buildMobileList({ state, prefs: withGroups, now: FIXTURE_NOW })).toEqual(without)
    }
  })
  it('그룹 0 개인 칸도 같다', () => {
    const empty = prefs({ ...base, ...profiles, activeUserProfileId: 'home', repoGroupList: [], repoGroupMembers: {}, collapsedRepoGroups: [] })
    expect(buildMobileList({ state, prefs: empty, now: FIXTURE_NOW })).toEqual(without)
  })
  it('양성 대조 — 폰이 읽는 칸(수동 순서)을 바꾸면 출력이 달라진다(같음 판정이 무딘 비교가 아니다)', () => {
    const other = buildMobileList({ state, prefs: prefs({ ...base, sidebarSortBy: 'manual', manualRepoOrder: roots }), now: FIXTURE_NOW })
    expect(other).not.toEqual(without)
  })
})
