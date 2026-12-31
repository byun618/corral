// CORR-72 — 폰 목록 프로필 칸(맥 쪽). C3(배치 = 데스크톱 그 프로필 보기 D(p) 에서 폰 repos 에 없는 레포를 뺀 것) · S1·S2·S4·S5·S6·S8 ·
// C7②③(새 칸이 있어도 `list` 는 base `buildMobileList` 와 같다 — 새 칸은 그 반환값 밖) · 메시지에 경로가 없다.
// 기대값 D(p) 는 조합 함수(`composeRepoView`)를 거치지 않고 base 부품(거르기 → `buildSidebarSections(phoneView)` → `arrangeRepoGroups`)으로 다시 만든다.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { arrangeRepoGroups, readRepoGroupAgents, readRepoGroupStore, reconcileRepoGroups } from '../../shared/repo-groups.js'
import { buildSidebarSections } from '../../shared/sidebar-sections.js'
import type { UiPrefs } from '../../shared/types.js'
import { readUserProfileAgents } from '../../shared/user-profile-agents.js'
import { normalizeUserProfiles, ownerOf } from '../../shared/user-profiles.js'
import { UiPrefsStore } from '../ui-prefs.js'
import { ListFeed, type ListMessage } from './feed.js'
import { buildMobileList, opaqueId, phoneOrder, phoneView } from './list.js'
import { buildMobileProfiles, type MobileProfileRow } from './profiles.js'
import { dirtyPrefs, FIXTURE_NOW, orderedPrefs, PROFILE_REPOS, profilesPrefs, profilesState, rootOf } from './profiles-fixture.js'

const state = profilesState()
/** ui-prefs 는 실제 `UiPrefsStore` 로 디스크에 썼다 다시 읽은 값이다(모양 그대로 — list.user-profile.test 와 같은 방식). */
function prefsOf(patch: Partial<UiPrefs>): UiPrefs {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c72p-'))
  const store = new UiPrefsStore(dir)
  store.load()
  store.update(patch)
  const reread = new UiPrefsStore(dir)
  reread.load()
  const value = reread.get()
  fs.rmSync(dir, { recursive: true, force: true })
  return value
}

/** 기준 비교의 정의(01-criteria) — D(p) 를 base 부품으로 만들고, 데스크톱 배치 **뒤에** 폰 repos 에 없는 레포·빈 그룹을 뺀다. */
function expectedRows(input: { prefs: UiPrefs; profileId: string }): MobileProfileRow[] {
  const { prefs } = input
  const profiles = normalizeUserProfiles({ prefs, newId: () => 'unused' })
  const groups = reconcileRepoGroups({ store: readRepoGroupStore(prefs), profiles, agents: { members: readRepoGroupAgents(prefs.repoGroupAgents), owners: readUserProfileAgents(prefs.userProfileAgents) } })
  const shown = state.repos.filter((repo) => ownerOf({ store: profiles, root: repo.root }) === input.profileId)
  const sections = buildSidebarSections({ repos: shown, view: phoneView(prefs), order: phoneOrder(prefs), now: FIXTURE_NOW })
  const rows = arrangeRepoGroups({ sections, store: groups, profileId: input.profileId })
  const listed = new Set(buildMobileList({ state, prefs, now: FIXTURE_NOW }).repos.map((repo) => repo.id))
  return rows.flatMap((row): MobileProfileRow[] => {
    if (row.kind === 'section') return row.section.kind === 'repo' && listed.has(opaqueId(row.section.repo.root)) ? [{ kind: 'repo', repo: opaqueId(row.section.repo.root) }] : []
    const repos = row.sections.map((section) => opaqueId(section.repo.root)).filter((id) => listed.has(id))
    return repos.length === 0 ? [] : [{ kind: 'group', id: row.group.id, name: row.group.name, repos }]
  })
}

function profilesFor(prefs: UiPrefs | null) {
  const list = buildMobileList({ state, prefs, now: FIXTURE_NOW })
  return buildMobileProfiles({ list: { state, prefs, now: FIXTURE_NOW }, listed: new Set(list.available ? list.repos.map((repo) => repo.id) : []) })
}

const id = (key: string): string => opaqueId(rootOf(key))

describe('C3 프로필 배치 = D(p) − 폰에 없는 레포', () => {
  for (const active of ['home', 'work'] as const) {
    it(`맥 활성 ${active} — 프로필마다 기준식과 같다`, () => {
      const prefs = prefsOf(profilesPrefs({ active }))
      const got = profilesFor(prefs)
      if (got === null) throw new Error('profiles')
      expect(got.activeId).toBe(active)
      expect(got.profiles.map((profile) => [profile.id, profile.name])).toEqual([
        ['home', '개인'],
        ['work', '회사'],
      ])
      for (const profile of got.profiles) expect(profile.rows).toEqual(expectedRows({ prefs, profileId: profile.id }))
    })
  }

  it('S3·S4·S5·S6 — 그대로 적은 기대(개인 활성): 묶음 A 는 데스크톱 자리(a3 자리)에 a2 만 · 묶음 C 없음 · u1·d1 은 활성(개인)', () => {
    const got = profilesFor(prefsOf(profilesPrefs({ active: 'home' })))
    expect(got?.profiles).toEqual([
      { id: 'home', name: '개인', rows: [{ kind: 'group', id: 'ga', name: '묶음 A', repos: [id('a2')] }, { kind: 'repo', repo: id('a1') }, { kind: 'repo', repo: id('u1') }, { kind: 'repo', repo: id('d1') }] },
      { id: 'work', name: '회사', rows: [{ kind: 'group', id: 'gb', name: '묶음 B', repos: [id('b1'), id('b2')] }, { kind: 'repo', repo: id('b3') }] },
    ])
  })

  it('S5 대조 — 먼저 빼고 배치하면 자리가 다르다(기준이 그 차이를 가른다)', () => {
    const prefs = prefsOf(profilesPrefs({ active: 'home' }))
    const profiles = normalizeUserProfiles({ prefs, newId: () => 'unused' })
    const groups = reconcileRepoGroups({ store: readRepoGroupStore(prefs), profiles, agents: { members: {}, owners: {} } })
    const listed = new Set(buildMobileList({ state, prefs, now: FIXTURE_NOW }).repos.map((repo) => repo.id))
    const early = state.repos.filter((repo) => ownerOf({ store: profiles, root: repo.root }) === 'home' && listed.has(opaqueId(repo.root)))
    const rows = arrangeRepoGroups({ sections: buildSidebarSections({ repos: early, view: phoneView(prefs), order: phoneOrder(prefs), now: FIXTURE_NOW }), store: groups, profileId: 'home' })
    expect(rows[0]?.kind).toBe('section')
    expect(profilesFor(prefs)?.profiles[0]?.rows[0]?.kind).toBe('group')
  })

  it('다른 프로필 레포가 0개 · 폰 repos 의 레포는 정확히 한 프로필에', () => {
    const got = profilesFor(prefsOf(profilesPrefs({ active: 'work' })))
    if (got === null) throw new Error('profiles')
    const listed = buildMobileList({ state, prefs: prefsOf(profilesPrefs({ active: 'work' })), now: FIXTURE_NOW }).repos.map((repo) => repo.id)
    const where = (repo: string) => got.profiles.filter((profile) => profile.rows.some((row) => (row.kind === 'repo' ? row.repo === repo : row.repos.includes(repo)))).length
    for (const repo of listed) expect(where(repo)).toBe(1)
    const home = got.profiles.find((profile) => profile.id === 'home')
    const homeRepos = home?.rows.flatMap((row) => (row.kind === 'repo' ? [row.repo] : row.repos)) ?? []
    expect(homeRepos.sort()).toEqual([id('a1'), id('a2')].sort())
  })

  it('S8 — 맥 groupBy none·레포 필터·기본 브랜치 숨김을 켜도 배치는 레포로 묶기·그룹 보임', () => {
    const base = profilesPrefs({ active: 'home' })
    const plain = profilesFor(prefsOf(base))
    const odd = profilesFor(prefsOf({ ...base, sidebarGroupBy: 'none', sidebarRepoFilter: [rootOf('b1')], sidebarHideDefaultBranch: true }))
    expect(odd).toEqual(plain)
  })

  it('맥 접힘(collapsedRepoGroups)은 보내지 않는다(H6) — 바꿔도 칸이 같다', () => {
    const base = profilesPrefs({ active: 'home' })
    expect(profilesFor(prefsOf({ ...base, collapsedRepoGroups: [] }))).toEqual(profilesFor(prefsOf({ ...base, collapsedRepoGroups: ['ga', 'gb'] })))
  })
})

describe('정렬 입력 — 수동 순서 ≠ 등록 순서 · 프로젝트 순서 수동/최근(리뷰 r2 지적 1)', () => {
  const plain = (active: 'home' | 'work') => profilesFor(prefsOf(profilesPrefs({ active })))?.profiles.map((profile) => profile.rows)
  for (const projectOrder of ['manual', 'recent'] as const) {
    for (const active of ['home', 'work'] as const) {
      it(`${projectOrder} · 맥 활성 ${active} — 프로필마다 기준식과 같다 · 기본 장면과 순서가 다르다(장면이 정렬 입력을 가른다)`, () => {
        const prefs = prefsOf(orderedPrefs({ active, projectOrder }))
        const got = profilesFor(prefs)
        if (got === null) throw new Error('profiles')
        for (const profile of got.profiles) expect(profile.rows).toEqual(expectedRows({ prefs, profileId: profile.id }))
        expect(got.profiles.map((profile) => profile.rows)).not.toEqual(plain(active))
      })
    }
  }

  it('그대로 적은 기대(수동, 개인 활성): 개인 = u1 · 묶음 A{a2} · d1 · a1 / 회사 = b3 · 묶음 B{b2, b1}', () => {
    const got = profilesFor(prefsOf(orderedPrefs({ active: 'home', projectOrder: 'manual' })))
    expect(got?.profiles.map((profile) => profile.rows)).toEqual([
      [{ kind: 'repo', repo: id('u1') }, { kind: 'group', id: 'ga', name: '묶음 A', repos: [id('a2')] }, { kind: 'repo', repo: id('d1') }, { kind: 'repo', repo: id('a1') }],
      [{ kind: 'repo', repo: id('b3') }, { kind: 'group', id: 'gb', name: '묶음 B', repos: [id('b2'), id('b1')] }],
    ])
  })

  it('최근 활동 순은 수동 순서와 다르다(같은 수동 순서에서)', () => {
    const manual = profilesFor(prefsOf(orderedPrefs({ active: 'home', projectOrder: 'manual' })))
    const recent = profilesFor(prefsOf(orderedPrefs({ active: 'home', projectOrder: 'recent' })))
    expect(recent?.profiles.map((profile) => profile.rows)).not.toEqual(manual?.profiles.map((profile) => profile.rows))
  })
})

describe('오염된 장부 — 데스크톱과 같은 정리(리뷰 r2 지적 2, S4 위)', () => {
  it('같은 프로필 안 겹친 이름의 뒤쪽 그룹은 버린다(a1 은 그룹 밖) · 활성 id 가 지운 프로필이면 첫 프로필', () => {
    const prefs = prefsOf(dirtyPrefs())
    const got = profilesFor(prefs)
    if (got === null) throw new Error('profiles')
    expect(got.activeId).toBe('home')
    for (const profile of got.profiles) expect(profile.rows).toEqual(expectedRows({ prefs, profileId: profile.id }))
    const home = got.profiles.find((profile) => profile.id === 'home')
    expect(home?.rows).toEqual([{ kind: 'group', id: 'ga', name: '묶음 A', repos: [id('a2')] }, { kind: 'repo', repo: id('a1') }, { kind: 'repo', repo: id('u1') }, { kind: 'repo', repo: id('d1') }])
  })
})

describe('프로필 1개(데스크톱이 만든 「기본」, 그룹 0) — 리뷰 r1 지적 4', () => {
  it('칸은 보낸다 · 프로필 하나 · 줄은 전부 레포 줄 · 폰 repos 전부가 그 순서대로(기록 없는 레포 = 활성)', () => {
    const prefs = prefsOf({ manualRepoOrder: PROFILE_REPOS.map(rootOf), userProfiles: [{ id: 'p0', name: '기본' }], activeUserProfileId: 'p0' })
    const got = profilesFor(prefs)
    if (got === null) throw new Error('profiles')
    expect(got.activeId).toBe('p0')
    expect(got.profiles.map((profile) => [profile.id, profile.name])).toEqual([['p0', '기본']])
    const only = got.profiles[0]
    if (only === undefined) throw new Error('profile')
    expect(only.rows).toEqual(expectedRows({ prefs, profileId: 'p0' }))
    expect(only.rows.every((row) => row.kind === 'repo')).toBe(true)
    expect(only.rows.map((row) => (row.kind === 'repo' ? row.repo : ''))).toEqual(buildMobileList({ state, prefs, now: FIXTURE_NOW }).repos.map((repo) => repo.id))
  })
})

describe('S1·S2 — 프로필 칸이 없으면 새 칸 없음(H4)', () => {
  it('프로필 칸 없음 · 빈 목록 · prefs null → null', () => {
    const none = prefsOf({ manualRepoOrder: PROFILE_REPOS.map(rootOf) })
    expect(none.userProfiles).toBeUndefined()
    expect(profilesFor(none)).toBeNull()
    expect(profilesFor(prefsOf({ userProfiles: [] }))).toBeNull()
    expect(profilesFor(null)).toBeNull()
  })
})

async function messageOf(prefs: UiPrefs | null, overrides: { link?: 'down' } = {}): Promise<ListMessage> {
  const read = () => ({ state: overrides.link === undefined ? state : { ...state, link: { ...state.link, phase: 'connecting' as const } }, prefs, now: FIXTURE_NOW })
  const feed = new ListFeed({ read, log: () => {} })
  const got: string[] = []
  const stop = feed.subscribe((text) => got.push(text))
  stop()
  feed.stop()
  const [text] = got
  if (text === undefined) throw new Error('no message')
  return JSON.parse(text)
}

describe('C7② 새 칸은 buildMobileList 밖 — list 는 같다', () => {
  it('프로필 칸이 있는·없는 ui-prefs 에서 list 가 같고 base buildMobileList 와 같다 · 프로필 칸 유무만 다르다', async () => {
    const none = prefsOf({ manualRepoOrder: PROFILE_REPOS.map(rootOf) })
    const withProfiles = prefsOf(profilesPrefs({ active: 'home' }))
    const a = await messageOf(none)
    const b = await messageOf(withProfiles)
    expect(a.list).toEqual(buildMobileList({ state, prefs: none, now: FIXTURE_NOW }))
    expect(b.list).toEqual(a.list)
    expect('profiles' in a).toBe(false)
    expect(b.profiles).toEqual(profilesFor(withProfiles))
    expect(Object.keys(b).sort()).toEqual(['at', 'changedAt', 'epoch', 'list', 'profiles', 'seq', 'type'])
  })

  it('S2 prefs null · 목록 준비 전 — 새 칸 없음', async () => {
    expect('profiles' in (await messageOf(null))).toBe(false)
    const down = await messageOf(prefsOf(profilesPrefs({ active: 'home' })), { link: 'down' })
    expect(down.list.available).toBe(false)
    expect('profiles' in down).toBe(false)
  })

  it('경로를 싣지 않는다 — 프로필 칸 글에 레포 root 가 없다', async () => {
    const text = JSON.stringify((await messageOf(prefsOf(profilesPrefs({ active: 'home' })))).profiles)
    for (const key of PROFILE_REPOS) expect(text).not.toContain(rootOf(key))
    expect(text).not.toContain('/fx')
  })
})
