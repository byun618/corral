// CORR-60 A1 — 에이전트 지정·그룹 에이전트 멤버 저장. 실제 `UiPrefsStore` 로 디스크에 쓰고 새 인스턴스로 다시 읽는다(재기동 모사). 경로·id 는 지어낸 값.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { UiPrefsStore } from './ui-prefs.js'
import { readRepoGroupAgents, readRepoGroupStore, reconcileRepoGroupAgents, reconcileRepoGroups, repoGroupStoreToPrefs, type RepoGroupStore } from '../shared/repo-groups.js'
import { normalizeUserProfiles, storeToPrefs } from '../shared/user-profiles.js'
import { isAgentShown, readUserProfileAgents } from '../shared/user-profile-agents.js'

let dir = ''
let saved: string | undefined
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c60-prefs-'))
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
  prefs: { userProfiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }], activeUserProfileId: 'work', userProfileRepos: { '/repo/a': 'work', '/repo/b': 'home' } },
  newId: () => 'never',
})
const GROUPS: RepoGroupStore = { groups: [{ id: 'g1', profileId: 'work', name: '묶음' }, { id: 'g2', profileId: 'work', name: '에이전트만' }], members: { '/repo/a': 'g1' }, collapsed: ['g2'] }
const OWNERS = { x: 'work', y: 'work', p: 'home' }
const AGENT_MEMBERS = { x: 'g1', y: 'g2' }

describe('A1 에이전트 지정·그룹 에이전트 멤버 저장', () => {
  it('A1① 새 칸 둘에만 — 다른 영속 파일을 만들지 않고 기존 칸 바이트가 그대로다', () => {
    const old = {
      version: 1,
      manualRepoOrder: ['/repo/b', '/repo/a'],
      manualWorktreeOrder: { '/repo/a': ['/repo/a/w'] },
      manualFlatOrder: ['/repo/a/w'],
      collapsedRepos: ['/repo/a'],
      collapsedGroups: ['x'],
      ...storeToPrefs(PROFILES),
      ...repoGroupStoreToPrefs(GROUPS),
    }
    fs.writeFileSync(path.join(dir, 'ui-prefs.json'), JSON.stringify(old))
    freshStore().update({ sidebarWidth: 300 })
    const before = file()
    freshStore().update({ userProfileAgents: OWNERS })
    freshStore().update({ repoGroupAgents: AGENT_MEMBERS })
    expect(fs.readdirSync(dir)).toEqual(['ui-prefs.json'])
    const after = file()
    expect(Object.keys(after).filter((key) => !(key in before)).sort()).toEqual(['repoGroupAgents', 'userProfileAgents'])
    for (const key of Object.keys(before)) expect(after[key], key).toEqual(before[key])
  })

  it('A1② 칸이 없는 파일은 지정 0·소속 0 으로 읽히고 load·get 이 칸을 만들지 않는다 — 다른 칸 바이트 그대로', () => {
    fs.writeFileSync(path.join(dir, 'ui-prefs.json'), JSON.stringify({ version: 1, sidebarWidth: 250, ...storeToPrefs(PROFILES) }))
    const store = freshStore()
    const prefs = store.get()
    expect('userProfileAgents' in prefs).toBe(false)
    expect('repoGroupAgents' in prefs).toBe(false)
    expect(readUserProfileAgents(prefs.userProfileAgents)).toEqual({})
    expect(readRepoGroupAgents(prefs.repoGroupAgents)).toEqual({})
    // 다른 칸을 저장해도 새 칸은 생기지 않는다.
    store.update({ sidebarWidth: 260 })
    expect(Object.keys(file()).filter((key) => key === 'userProfileAgents' || key === 'repoGroupAgents')).toEqual([])
  })

  it('A1② get 은 사본 — 돌려준 값을 고쳐도 다음 get 이 그대로다', () => {
    const store = freshStore()
    store.update({ userProfileAgents: { ...OWNERS }, repoGroupAgents: { ...AGENT_MEMBERS } })
    const first = store.get()
    if (first.userProfileAgents !== undefined) first.userProfileAgents['x'] = 'home'
    if (first.repoGroupAgents !== undefined) delete first.repoGroupAgents['x']
    expect(store.get().userProfileAgents).toEqual(OWNERS)
    expect(store.get().repoGroupAgents).toEqual(AGENT_MEMBERS)
  })

  it('A1② 모양이 틀린 칸은 그 줄만 버린다', () => {
    fs.writeFileSync(path.join(dir, 'ui-prefs.json'), JSON.stringify({ version: 1, userProfileAgents: { x: 'work', y: 3, '': 'home' }, repoGroupAgents: ['g1'] }))
    const prefs = freshStore().get()
    expect(prefs.userProfileAgents).toEqual({ x: 'work' })
    expect(prefs.repoGroupAgents).toEqual({})
  })

  it('A1③ 재기동 모사 — 저장 → 새 load → 정리 → 보기에서 지정·소속 유지', () => {
    freshStore().update({ ...storeToPrefs(PROFILES), ...repoGroupStoreToPrefs(GROUPS), userProfileAgents: OWNERS, repoGroupAgents: AGENT_MEMBERS })
    const prefs = freshStore().get()
    const profiles = normalizeUserProfiles({ prefs, newId: () => 'never' })
    const owners = readUserProfileAgents(prefs.userProfileAgents)
    const agents = { members: readRepoGroupAgents(prefs.repoGroupAgents), owners }
    const groups = reconcileRepoGroups({ store: readRepoGroupStore(prefs), profiles, agents })
    expect(groups).toEqual(GROUPS)
    expect(reconcileRepoGroupAgents({ store: groups, agents })).toEqual(AGENT_MEMBERS)
    expect(isAgentShown({ store: profiles, agents: owners, agentId: 'p' })).toBe(false)
    expect(isAgentShown({ store: profiles, agents: owners, agentId: 'x' })).toBe(true)
  })
})
