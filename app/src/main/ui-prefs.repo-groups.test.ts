// CORR-58 B1 — 레포 그룹 저장. 실제 `UiPrefsStore` 로 디스크에 쓰고 새 인스턴스로 다시 읽는다(재기동 모사). 레포 경로는 지어낸 값.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { UiPrefsStore } from './ui-prefs.js'
import { NO_REPO_GROUP_AGENTS, readRepoGroupStore, reconcileRepoGroups, repoGroupStoreToPrefs, type RepoGroupStore } from '../shared/repo-groups.js'
import { normalizeUserProfiles, storeToPrefs } from '../shared/user-profiles.js'

let dir = ''
let saved: string | undefined
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c58-prefs-'))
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
const file = (): Record<string, unknown> => JSON.parse(fs.readFileSync(path.join(dir, 'ui-prefs.json'), 'utf8'))

const PROFILES = normalizeUserProfiles({
  prefs: { userProfiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }], activeUserProfileId: 'home', userProfileRepos: { '/repo/a': 'home', '/repo/b': 'home', '/repo/c': 'home', '/repo/d': 'work' } },
  newId: () => 'never',
})
const GROUPS: RepoGroupStore = {
  groups: [
    { id: 'g1', profileId: 'home', name: '묶음' },
    { id: 'g2', profileId: 'home', name: '사이드' },
    { id: 'g3', profileId: 'work', name: '회사' },
  ],
  members: { '/repo/a': 'g1', '/repo/b': 'g1', '/repo/c': 'g2', '/repo/d': 'g3' },
  collapsed: ['g2'],
}

describe('B1 레포 그룹 저장', () => {
  it('B1① 그룹 칸은 ui-prefs 의 새 선택 칸 셋에만 — 다른 영속 파일을 만들지 않고, 기존 칸(수동 순서·레포 접힘·에이전트 그룹·프로필)을 안 쓴다', () => {
    const old = {
      version: 1,
      manualRepoOrder: ['/repo/b', '/repo/a'],
      manualWorktreeOrder: { '/repo/a': ['/repo/a/w'] },
      manualFlatOrder: ['/repo/a/w'],
      collapsedRepos: ['/repo/a'],
      collapsedGroups: ['x'],
      ...storeToPrefs(PROFILES),
    }
    fs.writeFileSync(path.join(dir, 'ui-prefs.json'), JSON.stringify(old))
    // 한 번 저장해 기본 칸까지 파일에 선 상태를 기준으로 둔다.
    freshStore().update({ sidebarWidth: 300 })
    const before = file()
    freshStore().update(repoGroupStoreToPrefs(GROUPS))
    expect(fs.readdirSync(dir)).toEqual(['ui-prefs.json'])
    const after = file()
    expect(Object.keys(after).filter((key) => !(key in before)).sort()).toEqual(['collapsedRepoGroups', 'repoGroupList', 'repoGroupMembers'])
    for (const key of Object.keys(before)) expect(after[key], key).toEqual(before[key])
    for (const key of ['manualRepoOrder', 'manualWorktreeOrder', 'manualFlatOrder', 'collapsedRepos', 'collapsedGroups', 'userProfiles', 'activeUserProfileId', 'userProfileRepos']) expect(key in before, key).toBe(true)
  })

  it('B1② 그룹 칸이 없는 옛 파일 — 그룹 0 으로 읽히고 get 에 칸이 없다(파일에 기본값을 써 넣지 않는다)', () => {
    fs.writeFileSync(path.join(dir, 'ui-prefs.json'), JSON.stringify({ version: 1, sidebarWidth: 300 }))
    const prefs = freshStore().get()
    expect('repoGroupList' in prefs || 'repoGroupMembers' in prefs || 'collapsedRepoGroups' in prefs).toBe(false)
    expect(readRepoGroupStore(prefs)).toEqual({ groups: [], members: {}, collapsed: [] })
    // 다른 칸을 써도 그룹 칸이 생기지 않는다.
    freshStore().update({ sidebarWidth: 280 })
    expect(Object.keys(file()).filter((key) => key.toLowerCase().includes('repogroup'))).toEqual([])
  })

  it('B1③ 저장 → 새 인스턴스로 다시 읽기(재기동 모사) — 그룹 목록·이름·소속·접힘이 같다, 다른 칸 갱신 뒤에도 남는다(load·get·update)', () => {
    freshStore().update({ ...storeToPrefs(PROFILES), ...repoGroupStoreToPrefs(GROUPS) })
    freshStore().update({ sidebarWidth: 300 })
    const prefs = freshStore().get()
    const reread = reconcileRepoGroups({ agents: NO_REPO_GROUP_AGENTS, store: readRepoGroupStore(prefs), profiles: normalizeUserProfiles({ prefs, newId: () => 'never' }) })
    expect(reread).toEqual(GROUPS)
    // get 은 사본.
    prefs.repoGroupList?.push({ id: 'x', profileId: 'home', name: 'x' })
    prefs.collapsedRepoGroups?.push('x')
    if (prefs.repoGroupMembers !== undefined) prefs.repoGroupMembers['/repo/x'] = 'x'
    expect(readRepoGroupStore(freshStore().get())).toEqual(GROUPS)
  })

  it('B1③ get 은 사본 — 같은 인스턴스에서 받은 그룹 세 칸(과 그 안 객체)을 바꿔도 다음 get 은 그대로다 (R2-claude-2)', () => {
    const store = freshStore()
    store.update({ ...storeToPrefs(PROFILES), ...repoGroupStoreToPrefs(GROUPS) })
    const first = store.get()
    first.repoGroupList?.push({ id: 'x', profileId: 'home', name: 'x' })
    const group = first.repoGroupList?.[0]
    if (group !== undefined) group.name = '바뀐 이름'
    if (first.repoGroupMembers !== undefined) first.repoGroupMembers['/repo/x'] = 'x'
    first.collapsedRepoGroups?.push('x')
    const second = store.get()
    expect(second.repoGroupList).toEqual(GROUPS.groups)
    expect(second.repoGroupMembers).toEqual(GROUPS.members)
    expect(second.collapsedRepoGroups).toEqual(GROUPS.collapsed)
  })

  it('B1④ 깨진 칸 모양은 load 가 칸마다 거르고 다른 칸은 산다', () => {
    fs.writeFileSync(
      path.join(dir, 'ui-prefs.json'),
      JSON.stringify({ version: 1, sidebarWidth: 300, repoGroupList: [null, { id: 'g1', profileId: 'home', name: '묶음' }, { id: 'g1', profileId: 'home', name: 'dup' }], repoGroupMembers: 'oops', collapsedRepoGroups: ['g1', 3, 'g1'] }),
    )
    const prefs = freshStore().get()
    expect(prefs.sidebarWidth).toBe(300)
    expect(prefs.repoGroupList).toEqual([{ id: 'g1', profileId: 'home', name: '묶음' }])
    expect(prefs.repoGroupMembers).toEqual({})
    expect(prefs.collapsedRepoGroups).toEqual(['g1'])
  })
})
