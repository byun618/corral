// CORR-60 A12① — 폰 목록은 에이전트 지정·그룹 에이전트 멤버와 무관하다(G9 · D12). 같은 트리·같은 ui-prefs 에 새 칸 둘(지정·소속 여럿)을 더한 것과 뺀 것으로
// `buildMobileList` 출력이 같은지 — 활성 프로필을 바꿔 가며. 칸은 실제 `UiPrefsStore` 로 디스크에 썼다 다시 읽은 값이다. id 는 지어낸 값.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { UiPrefs } from '../../shared/types.js'
import { UiPrefsStore } from '../ui-prefs.js'
import { buildMobileList } from './list.js'
import { FIXTURE_NOW, listFixture } from './list-fixture.js'

function prefs(patch: Partial<UiPrefs> = {}): UiPrefs {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c60m-'))
  const store = new UiPrefsStore(dir)
  store.load()
  store.update(patch)
  const reread = new UiPrefsStore(dir)
  reread.load()
  const value = reread.get()
  fs.rmSync(dir, { recursive: true, force: true })
  return value
}

describe('A12① 폰 목록은 에이전트 지정·그룹 에이전트 멤버와 무관', () => {
  const state = listFixture()
  const roots = state.repos.map((repo) => repo.root)
  const [first = '', ...rest] = roots
  const base: Partial<UiPrefs> = {
    sidebarSortBy: 'name',
    manualRepoOrder: [...roots].reverse(),
    userProfiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }],
    userProfileRepos: Object.fromEntries([[first, 'home'], ...rest.map((root) => [root, 'work'])]),
    repoGroupList: [{ id: 'g1', profileId: 'work', name: '묶음' }, { id: 'g2', profileId: 'work', name: '에이전트만' }],
    repoGroupMembers: Object.fromEntries(rest.map((root) => [root, 'g1'])),
    collapsedRepoGroups: ['g2'],
  }
  const agentFields: Partial<UiPrefs> = { userProfileAgents: { default: 'work', x: 'work', y: 'work', z: 'home' }, repoGroupAgents: { x: 'g1', y: 'g2' } }

  it('새 칸 둘이 있는 ui-prefs 와 없는 ui-prefs — 활성 프로필마다 출력이 같다', () => {
    expect(roots.length).toBeGreaterThan(1)
    for (const active of ['home', 'work']) {
      const without = buildMobileList({ state, prefs: prefs({ ...base, activeUserProfileId: active }), now: FIXTURE_NOW })
      const withAgents = prefs({ ...base, activeUserProfileId: active, ...agentFields })
      expect(withAgents.userProfileAgents).toEqual(agentFields.userProfileAgents)
      expect(withAgents.repoGroupAgents).toEqual(agentFields.repoGroupAgents)
      expect(buildMobileList({ state, prefs: withAgents, now: FIXTURE_NOW })).toEqual(without)
    }
  })
  it('양성 대조 — 폰이 읽는 칸(수동 순서)을 바꾸면 출력이 달라진다', () => {
    const without = buildMobileList({ state, prefs: prefs({ ...base, activeUserProfileId: 'home' }), now: FIXTURE_NOW })
    const other = buildMobileList({ state, prefs: prefs({ ...base, activeUserProfileId: 'home', sidebarSortBy: 'manual', manualRepoOrder: roots }), now: FIXTURE_NOW })
    expect(other).not.toEqual(without)
  })
})
