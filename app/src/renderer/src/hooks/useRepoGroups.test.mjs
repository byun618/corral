// @vitest-environment happy-dom
/* global document */
// CORR-58 B8(프로필과의 관계)·B9(읽기 전 조작·읽기 실패) — 실제 `useUserProfiles` + `useRepoGroups` 를 App 과 같은 방식으로 잇고(그룹 훅에 프로필 저장을 넘긴다)
// 결과를 훅 값과 `window.corral.setUiPrefs` 기록(원천)으로 단언한다. 레포 경로는 지어낸 값.
// `useUserProfiles.hydrate` 가 전체 `UiPrefs` 를 받아 부분 prefs 를 `as` 없이 넘기기 어렵다 — .mjs 로 둔다(`App.user-profile.test.mjs` 와 같다).
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { repoGroupStoreToPrefs } from '../../../shared/repo-groups.js'
import { useRepoGroups } from './useRepoGroups.js'
import { useUserProfiles } from './useUserProfiles.js'

const ROOTS = ['/repo/a', '/repo/b', '/repo/c', '/repo/d']
const PROFILES = {
  userProfiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }],
  activeUserProfileId: 'home',
  userProfileRepos: { '/repo/a': 'home', '/repo/b': 'home', '/repo/c': 'home', '/repo/d': 'work' },
}
const GROUPS = {
  groups: [
    { id: 'g1', profileId: 'home', name: '묶음' },
    { id: 'g2', profileId: 'home', name: '사이드' },
    { id: 'gw', profileId: 'work', name: '회사' },
  ],
  members: { '/repo/a': 'g1', '/repo/b': 'g1', '/repo/c': 'g2', '/repo/d': 'gw' },
  collapsed: ['g2'],
}

let current = null
function Harness() {
  const [sighting, setSighting] = useState({ roots: ROOTS, registered: ROOTS })
  const profiles = useUserProfiles(sighting)
  const groups = useRepoGroups({ profiles: profiles.store })
  current = { profiles, groups, setSighting }
  return null
}
const now = () => {
  if (current === null) throw new Error('훅 없음')
  return current
}
let patches = []
const groupPatches = () => patches.filter((patch) => 'repoGroupList' in patch)
let root
let container
const run = async (step) => {
  await act(async () => step())
  await act(async () => {})
}

beforeEach(async () => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)
  patches = []
  current = null
  vi.stubGlobal('corral', { setUiPrefs: (patch) => void patches.push(patch) })
  container = document.createElement('div')
  root = createRoot(container)
  await act(async () => root.render(createElement(Harness)))
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})
const hydrateBoth = async (groups = GROUPS) => {
  const prefs = { ...PROFILES, ...repoGroupStoreToPrefs(groups) }
  await run(() => {
    now().profiles.hydrate(prefs)
    now().groups.hydrate({ groups: prefs, profilesRead: true })
  })
}

describe('B8 프로필과의 관계', () => {
  it('B8② 레포 프로필 옮기기 → 그룹에서 빠지고 대상 프로필에서 묶이지 않은 레포(마지막 멤버였으면 그룹 없어짐) — 저장에도', async () => {
    await hydrateBoth()
    await run(() => now().profiles.moveRepo({ root: '/repo/c', to: 'work' }))
    const store = now().groups.store
    expect(store?.members).toEqual({ '/repo/a': 'g1', '/repo/b': 'g1', '/repo/d': 'gw' })
    expect(store?.groups.map((group) => group.id)).toEqual(['g1', 'gw'])
    expect(store?.collapsed).toEqual([])
    expect(groupPatches().at(-1)).toEqual(repoGroupStoreToPrefs({ groups: [GROUPS.groups[0], GROUPS.groups[2]].flatMap((group) => (group === undefined ? [] : [group])), members: { '/repo/a': 'g1', '/repo/b': 'g1', '/repo/d': 'gw' }, collapsed: [] }))
    await run(() => now().profiles.moveRepo({ root: '/repo/a', to: 'work' }))
    expect(now().groups.store?.members).toEqual({ '/repo/b': 'g1', '/repo/d': 'gw' })
  })
  it('B8③ 프로필 삭제 → 그 프로필의 그룹은 없어지고 옮겨진 레포는 묶이지 않은 레포', async () => {
    await hydrateBoth()
    await run(() => void now().profiles.remove('work'))
    expect(now().profiles.store?.repoOwners['/repo/d']).toBe('home')
    expect(now().groups.store?.groups.map((group) => group.id)).toEqual(['g1', 'g2'])
    expect(now().groups.store?.members['/repo/d']).toBeUndefined()
  })
  it('B8④ GUI 제거 → 소속 지움, 같은 root 재추가는 묶이지 않은 레포', async () => {
    await hydrateBoth()
    await run(() => {
      now().profiles.forgetRepo('/repo/a')
      now().groups.forgetRepo('/repo/a')
    })
    expect(now().groups.store?.members['/repo/a']).toBeUndefined()
    await run(() => now().profiles.claim(['/repo/a']))
    expect(now().profiles.store?.repoOwners['/repo/a']).toBe('home')
    expect(now().groups.store?.members['/repo/a']).toBeUndefined()
    expect(groupPatches().at(-1)?.repoGroupMembers?.['/repo/a']).toBeUndefined()
  })
  it('B8④ 그룹 훅의 forget 없이 프로필 forget 만 와도(경로 하나 빠짐) 정리가 소속을 지운다', async () => {
    await hydrateBoth()
    await run(() => now().profiles.forgetRepo('/repo/a'))
    await run(() => now().profiles.claim(['/repo/a']))
    expect(now().groups.store?.members['/repo/a']).toBeUndefined()
  })
  it('B8⑤ 등록에서 사라짐(레지스트리 읽기 성공) → 소속 지움 · 읽기 실패 상태에서는 지우지 않음', async () => {
    await hydrateBoth()
    await run(() => now().profiles.observe({ roots: ['/repo/b', '/repo/c', '/repo/d'], registered: null }))
    expect(now().groups.store?.members['/repo/a']).toBe('g1')
    await run(() => now().profiles.observe({ roots: ['/repo/b', '/repo/c', '/repo/d'], registered: ['/repo/b', '/repo/c', '/repo/d'] }))
    expect(now().groups.store?.members['/repo/a']).toBeUndefined()
    expect(groupPatches().at(-1)?.repoGroupMembers).toEqual({ '/repo/b': 'g1', '/repo/c': 'g2', '/repo/d': 'gw' })
  })
  it('B8⑥ 그룹 칸이 프로필 저장보다 먼저/나중에 도착해도 결과가 같다', async () => {
    const prefs = { ...PROFILES, ...repoGroupStoreToPrefs(GROUPS) }
    await run(() => now().groups.hydrate({ groups: prefs, profilesRead: true }))
    expect(now().groups.store).toBeNull()
    await run(() => now().profiles.hydrate(prefs))
    const groupsFirst = now().groups.store
    await act(async () => root.unmount())
    root = createRoot(container)
    await act(async () => root.render(createElement(Harness)))
    await run(() => now().profiles.hydrate(prefs))
    expect(now().groups.store).toBeNull()
    await run(() => now().groups.hydrate({ groups: prefs, profilesRead: true }))
    expect(now().groups.store).toEqual(groupsFirst)
    expect(groupsFirst).toEqual(GROUPS)
  })
  it('B8⑦ 보이는 레포 집합 불변 — 그룹·접힘이 있든 없든 isVisible 이 같다(전환 전후)', async () => {
    const visible = () => ROOTS.map((rootKey) => now().profiles.isVisible(rootKey))
    await hydrateBoth({ groups: [], members: {}, collapsed: [] })
    const plain = [visible()]
    await run(() => now().profiles.switchTo('work'))
    plain.push(visible())
    await act(async () => root.unmount())
    root = createRoot(container)
    await act(async () => root.render(createElement(Harness)))
    await hydrateBoth({ ...GROUPS, collapsed: ['g1', 'g2', 'gw'] })
    const grouped = [visible()]
    await run(() => now().profiles.switchTo('work'))
    grouped.push(visible())
    expect(grouped).toEqual(plain)
    expect(plain).toEqual([[true, true, true, false], [false, false, false, true]])
  })
})

describe('B9 읽기 전 조작·읽기 실패', () => {
  it('B9① 읽기 전 조작은 저장을 쓰지 않는다(거절) — 읽은 뒤 저장된 그룹을 잃지 않음', async () => {
    const before = now().groups
    expect(before.store).toBeNull()
    await run(() => {
      expect(before.create({ root: '/repo/c', repoName: 'c', name: '새' }).kind).toBe('rejected')
      before.moveTo({ root: '/repo/a', groupId: 'g2' })
      before.removeFrom('/repo/a')
      before.remove('g1')
      before.setCollapsed({ id: 'g1', collapsed: true })
      expect(before.rename({ id: 'g1', name: '새' }).kind).toBe('rejected')
    })
    expect(groupPatches()).toEqual([])
    await hydrateBoth()
    expect(now().groups.store).toEqual(GROUPS)
    expect(groupPatches()).toEqual([])
  })
  it('B9② getUiPrefs 읽기 실패면 그룹 0(store null — App 이 그룹 메뉴·헤더를 넘기지 않는다)이고 그 세션에서 그룹 칸을 파일에 쓰지 않는다', async () => {
    await run(() => {
      now().profiles.hydrate(null)
      now().groups.hydrate({ groups: null, profilesRead: false })
    })
    expect(now().groups.store).toBeNull()
    await run(() => now().profiles.claim(ROOTS))
    expect(now().groups.store).toBeNull()
    expect(now().groups.create({ root: '/repo/a', repoName: 'a', name: '묶음' }).kind).toBe('rejected')
    await run(() => {})
    expect(now().groups.store).toBeNull()
    expect(groupPatches()).toEqual([])
    expect(patches).toEqual([])
  })
  it('R1-grok-2 갈라 hydrate — 그룹 칸은 읽기 성공·프로필은 읽기 실패(메모리 「기본」)면 그룹 0 이고 그룹 칸 patch 0(저장된 그룹을 비우지 않는다)', async () => {
    const prefs = { ...PROFILES, ...repoGroupStoreToPrefs(GROUPS) }
    await run(() => {
      now().profiles.hydrate(null)
      now().groups.hydrate({ groups: prefs, profilesRead: false })
    })
    await run(() => now().profiles.claim(ROOTS))
    expect(now().profiles.store).not.toBeNull()
    expect(now().groups.store).toBeNull()
    expect(groupPatches()).toEqual([])
  })
  it('R1-grok-2 양성 대조 — 같은 갈라 hydrate 에서 프로필도 읽기 성공이면 정리가 되쓴다(잠금이 아니면 위 장면도 patch 가 났을 길)', async () => {
    const prefs = { ...PROFILES, userProfileRepos: { ...PROFILES.userProfileRepos, '/repo/c': 'work' }, ...repoGroupStoreToPrefs(GROUPS) }
    await run(() => {
      now().profiles.hydrate(prefs)
      now().groups.hydrate({ groups: prefs, profilesRead: true })
    })
    expect(now().groups.store?.members['/repo/c']).toBeUndefined()
    expect(groupPatches()).toHaveLength(1)
  })
  it('양성 대조 — 읽은 뒤 조작은 그룹 칸 셋만 저장한다', async () => {
    await hydrateBoth()
    await run(() => void now().groups.create({ root: '/repo/c', repoName: 'c', name: '새' }))
    expect(groupPatches()).toHaveLength(1)
    expect(Object.keys(groupPatches()[0] ?? {}).sort()).toEqual(['collapsedRepoGroups', 'repoGroupList', 'repoGroupMembers'])
  })
})
