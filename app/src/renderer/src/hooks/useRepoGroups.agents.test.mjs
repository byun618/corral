// @vitest-environment happy-dom
/* global document */
// CORR-60 — 실제 `useUserProfiles` + `useUserProfileAgents` + `useRepoGroups` 를 App 과 같은 방식으로 잇고(그룹 훅에 프로필 저장·에이전트 지정을 넘긴다)
// 결과를 훅 값과 `window.corral.setUiPrefs` 기록(원천)으로 단언한다. A1④(조작 전엔 새 칸 쓰기 0) · A4④⑨(정리 한 곳·도착 순서) · 제약 7(읽기 전 조작).
// `useUserProfiles.hydrate` 가 전체 `UiPrefs` 를 받아 부분 prefs 를 `as` 없이 넘기기 어렵다 — .mjs 로 둔다(CORR-58 `useRepoGroups.test.mjs` 와 같다).
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { repoGroupStoreToPrefs } from '../../../shared/repo-groups.js'
import { useRepoGroups } from './useRepoGroups.js'
import { useUserProfileAgents } from './useUserProfileAgents.js'
import { useUserProfiles } from './useUserProfiles.js'

const ROOTS = ['/repo/a', '/repo/b', '/repo/c']
const SIGHTING = { roots: ROOTS, registered: ROOTS }
const PROFILES = {
  userProfiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }],
  activeUserProfileId: 'work',
  userProfileRepos: { '/repo/a': 'work', '/repo/b': 'work', '/repo/c': 'home' },
}
const GROUPS = {
  groups: [
    { id: 'g1', profileId: 'work', name: '묶음' },
    { id: 'g2', profileId: 'work', name: '에이전트만' },
    { id: 'gh', profileId: 'home', name: '개인 묶음' },
  ],
  members: { '/repo/a': 'g1', '/repo/c': 'gh' },
  collapsed: [],
}
const AGENT_PREFS = { userProfileAgents: { x: 'work', y: 'work', p: 'home' }, repoGroupAgents: { x: 'g1', y: 'g2' } }

let current = null
function Harness() {
  const profiles = useUserProfiles(SIGHTING)
  const agents = useUserProfileAgents({ store: profiles.store })
  const groups = useRepoGroups({ profiles: profiles.store, agentOwners: agents.agents })
  current = { profiles, agents, groups }
  return null
}
const now = () => {
  if (current === null) throw new Error('훅 없음')
  return current
}
let patches = []
const NEW_KEYS = ['userProfileAgents', 'repoGroupAgents']
const newFieldPatches = () => patches.filter((patch) => NEW_KEYS.some((key) => key in patch))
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
const hydrateAll = async (prefs) => {
  await run(() => {
    now().profiles.hydrate(prefs)
    now().groups.hydrate({ groups: prefs, profilesRead: true })
    now().agents.hydrate(prefs)
  })
}

describe('A1④ — 사용자가 지정·그룹 조작을 하기 전에는 새 칸 둘을 쓰지 않는다', () => {
  it('칸 없는 파일 · 프로필 만들기·전환·이름·삭제 · 레포 그룹 만들기·옮기기·접기·삭제 — 새 칸 patch 0', async () => {
    await hydrateAll({ ...PROFILES, ...repoGroupStoreToPrefs(GROUPS) })
    expect(now().groups.store?.groups.map((group) => group.id)).toEqual(['g1', 'gh'])
    await run(() => now().profiles.create('묶음 프로필'))
    await run(() => now().profiles.switchTo('work'))
    await run(() => now().profiles.rename({ id: 'home', name: '개인2' }))
    await run(() => now().groups.create({ root: '/repo/b', repoName: 'b', name: '새' }))
    await run(() => now().groups.setCollapsed({ id: 'g1', collapsed: true }))
    await run(() => now().groups.moveTo({ root: '/repo/b', groupId: 'g1' }))
    await run(() => now().groups.remove('g1'))
    const created = now().profiles.store?.profiles.at(-1)?.id ?? ''
    await run(() => now().profiles.remove(created))
    await run(() => now().agents.moveFrom({ from: created, to: 'work' }))
    expect(patches.length).toBeGreaterThan(0)
    expect(newFieldPatches()).toEqual([])
  })
  it('첫 에이전트 조작에서 처음 쓴다 — 지정은 `userProfileAgents` 만, 그룹 옮기기는 `repoGroupAgents` 만(그룹 칸이 안 바뀌면 그룹 patch 0)', async () => {
    await hydrateAll({ ...PROFILES, ...repoGroupStoreToPrefs(GROUPS) })
    await run(() => now().agents.assign({ agentId: 'x', to: 'work' }))
    expect(newFieldPatches()).toEqual([{ userProfileAgents: { x: 'work' } }])
    patches = []
    await run(() => now().groups.moveAgentTo({ agentId: 'x', groupId: 'g1' }))
    expect(patches).toEqual([{ repoGroupAgents: { x: 'g1' } }])
  })
  it('읽기 전 조작은 저장을 쓰지 않는다(제약 7 — CORR-58 B9 와 같은 결)', async () => {
    await run(() => now().agents.assign({ agentId: 'x', to: 'work' }))
    const moved = now().groups.moveAgentTo({ agentId: 'x', groupId: 'g1' })
    expect(moved.kind).toBe('rejected')
    expect(patches).toEqual([])
    expect(now().agents.shown('x')).toBe(true)
  })
  it('읽기 실패면 메모리만 — 조작해도 쓰지 않는다', async () => {
    await run(() => {
      now().profiles.hydrate(null)
      now().groups.hydrate({ groups: null, profilesRead: false })
      now().agents.hydrate(null)
    })
    await run(() => now().agents.assign({ agentId: 'x', to: now().profiles.store?.activeId ?? '' }))
    expect(newFieldPatches()).toEqual([])
  })
})

describe('정리 한 곳 (A4④⑤⑦ · D8·D9 — 훅 배선)', () => {
  const ALL = { ...PROFILES, ...repoGroupStoreToPrefs(GROUPS), ...AGENT_PREFS }
  it('읽은 그대로면 되쓰기 0 · 에이전트만 있는 그룹(g2)이 산다', async () => {
    await hydrateAll(ALL)
    expect(now().groups.store?.groups.map((group) => group.id)).toEqual(['g1', 'g2', 'gh'])
    expect(now().groups.agentMembers).toEqual({ x: 'g1', y: 'g2' })
    expect(patches).toEqual([])
  })
  it('④ 지정을 다른 프로필로 → 소속 지움 · 빈 그룹(g2) 없어짐 — 두 칸 각각 한 번씩 되쓴다', async () => {
    await hydrateAll(ALL)
    await run(() => now().agents.assign({ agentId: 'y', to: 'home' }))
    expect(now().groups.agentMembers).toEqual({ x: 'g1' })
    expect(now().groups.store?.groups.map((group) => group.id)).toEqual(['g1', 'gh'])
    expect(patches.filter((patch) => 'repoGroupAgents' in patch).at(-1)).toEqual({ repoGroupAgents: { x: 'g1' } })
    expect(patches.filter((patch) => 'repoGroupList' in patch).at(-1)?.repoGroupList.map((group) => group.id)).toEqual(['g1', 'gh'])
  })
  it('④ 「모든 프로필」 로 되돌려도 같은 규칙', async () => {
    await hydrateAll(ALL)
    await run(() => now().agents.assign({ agentId: 'x', to: null }))
    expect(now().groups.agentMembers).toEqual({ y: 'g2' })
  })
  it('⑤ 그룹 삭제 → 에이전트 소속 지움, 지정 그대로', async () => {
    await hydrateAll(ALL)
    await run(() => now().groups.remove('g2'))
    expect(now().groups.agentMembers).toEqual({ x: 'g1' })
    expect(now().agents.agents).toEqual(AGENT_PREFS.userProfileAgents)
  })
  it('⑤ R1-grok-1 — 레포 그룹 g1 삭제 뒤 다른 에이전트만 그룹 g2 와 그 소속·접힘이 남는다(저장 칸도)', async () => {
    await hydrateAll({ ...ALL, ...repoGroupStoreToPrefs({ ...GROUPS, collapsed: ['g2'] }) })
    expect(now().groups.store?.collapsed).toEqual(['g2'])
    await run(() => now().groups.remove('g1'))
    expect(now().groups.store?.groups).toEqual([{ id: 'g2', profileId: 'work', name: '에이전트만' }, { id: 'gh', profileId: 'home', name: '개인 묶음' }])
    expect(now().groups.store?.collapsed).toEqual(['g2'])
    expect(now().groups.agentMembers).toEqual({ y: 'g2' })
    // 원천 — 마지막으로 쓴 그룹 칸·소속 칸.
    expect(patches.filter((patch) => 'repoGroupList' in patch).at(-1)?.repoGroupList.map((group) => group.id)).toEqual(['g2', 'gh'])
    expect(patches.filter((patch) => 'repoGroupAgents' in patch).at(-1)).toEqual({ repoGroupAgents: { y: 'g2' } })
  })
  it('⑦ 프로필 삭제(App 과 같은 두 단계) → 그 프로필 그룹 없어짐 · 에이전트는 활성 프로필 지정 · 그룹 밖', async () => {
    await hydrateAll(ALL)
    await run(() => {
      const result = now().profiles.remove('work')
      if (result.kind === 'ok') now().agents.moveFrom({ from: 'work', to: result.store.activeId })
    })
    expect(now().profiles.store?.activeId).toBe('home')
    expect(now().agents.agents).toEqual({ x: 'home', y: 'home', p: 'home' })
    expect(now().groups.store?.groups.map((group) => group.id)).toEqual(['gh'])
    expect(now().groups.agentMembers).toEqual({})
  })
  it('D9 보관 성공 정리 — 지정 `forget` 한 길만 부른다 → 소속은 정리 한 곳이 지운다(R1-claude-5 — 소속을 지우는 두 번째 호출 없음)', async () => {
    await hydrateAll(ALL)
    await run(() => now().agents.forget('y'))
    expect(now().groups.agentMembers).toEqual({ x: 'g1' })
    expect(now().agents.agents).toEqual({ x: 'work', p: 'home' })
    expect(now().groups.store?.groups.map((group) => group.id)).toEqual(['g1', 'gh'])
    // 원천 — 소속 칸도 정리가 되쓴다.
    expect(patches.filter((patch) => 'repoGroupAgents' in patch).at(-1)).toEqual({ repoGroupAgents: { x: 'g1' } })
  })
})

describe('A4⑨ — 그룹 칸·지정 칸·프로필 칸의 도착 순서', () => {
  const ALL = { ...PROFILES, ...repoGroupStoreToPrefs(GROUPS), ...AGENT_PREFS }
  const steps = {
    profiles: () => now().profiles.hydrate(ALL),
    groups: () => now().groups.hydrate({ groups: ALL, profilesRead: true }),
    agents: () => now().agents.hydrate(ALL),
  }
  const orders = [
    ['profiles', 'groups', 'agents'],
    ['agents', 'groups', 'profiles'],
    ['groups', 'agents', 'profiles'],
    ['groups', 'profiles', 'agents'],
  ]
  it.each(orders)('%s → %s → %s : 화면 값·저장이 같다', async (...order) => {
    const seen = []
    for (const name of order) {
      await run(steps[name])
      // 중간 상태 — 셋이 다 서기 전엔 그룹 0(그룹 칸만 먼저 서도 지정 없이 정리해 소속을 지우지 않는다).
      seen.push(now().groups.store === null ? null : now().groups.store.groups.length)
    }
    expect(seen.slice(0, -1).every((value) => value === null)).toBe(true)
    expect(now().groups.store?.groups.map((group) => group.id)).toEqual(['g1', 'g2', 'gh'])
    expect(now().groups.agentMembers).toEqual({ x: 'g1', y: 'g2' })
    expect(patches).toEqual([])
  })
})

describe('생존 표 — 에이전트가 살리는 그룹이 이름·접힘·소속과 함께 남는다(R2-claude-1 · 묶음 코디 덧붙임)', () => {
  // 그룹 g1(회사 — 레포 a + 에이전트 x) · g2(회사 — 에이전트 y 만) · gh(개인 — 레포 c), g1·g2 접힘. 행마다 조작 하나 뒤 `target` 그룹이 `agent` 덕에 남아야 한다.
  const START = { ...PROFILES, ...repoGroupStoreToPrefs({ ...GROUPS, collapsed: ['g1', 'g2'] }), ...AGENT_PREFS }
  const NAMES = { g1: '묶음', g2: '에이전트만' }
  const rows = [
    { path: 'removeFrom — 마지막 레포 멤버 빼기', target: 'g1', agent: 'x', act: () => now().groups.removeFrom('/repo/a') },
    { path: 'forgetRepo — GUI 제거', target: 'g1', agent: 'x', act: () => now().groups.forgetRepo('/repo/a') },
    { path: 'moveTo — 마지막 레포 멤버를 다른 그룹으로', target: 'g1', agent: 'x', act: () => now().groups.moveTo({ root: '/repo/a', groupId: 'g2' }) },
    { path: 'create — 마지막 레포 멤버로 새 그룹', target: 'g1', agent: 'x', act: () => now().groups.create({ root: '/repo/a', repoName: 'a', name: '새 묶음' }) },
    { path: 'remove — 다른 그룹(g1) 삭제', target: 'g2', agent: 'y', act: () => now().groups.remove('g1') },
    { path: 'rename — 다른 그룹(g1) 이름 바꾸기', target: 'g2', agent: 'y', act: () => now().groups.rename({ id: 'g1', name: '새 이름' }) },
    {
      path: '프로필 삭제(개인) — App 과 같은 두 단계',
      target: 'g2',
      agent: 'y',
      act: () => {
        const result = now().profiles.remove('home')
        if (result.kind === 'ok') now().agents.moveFrom({ from: 'home', to: result.store.activeId })
      },
    },
  ]
  it.each(rows)('$path → $target($agent) 생존', async ({ target, agent, act }) => {
    await hydrateAll(START)
    // 전제 — 시작 화면에 g1·g2 가 둘 다 접힌 채 있고 소속이 선다.
    expect(now().groups.store?.groups.map((group) => group.id)).toEqual(['g1', 'g2', 'gh'])
    expect(now().groups.agentMembers).toEqual({ x: 'g1', y: 'g2' })
    await run(act)
    const store = now().groups.store
    expect(store?.groups.find((group) => group.id === target)).toEqual({ id: target, profileId: 'work', name: NAMES[target] })
    expect(store?.collapsed).toContain(target)
    expect(now().groups.agentMembers[agent]).toBe(target)
    // 원천 — 저장에 쓴 그룹 칸·소속 칸도 그 그룹·소속을 지킨다(쓴 것이 있으면).
    const lastList = patches.filter((patch) => 'repoGroupList' in patch).at(-1)
    if (lastList !== undefined) expect(lastList.repoGroupList.map((group) => group.id)).toContain(target)
    const lastAgents = patches.filter((patch) => 'repoGroupAgents' in patch).at(-1)
    if (lastAgents !== undefined) expect(lastAgents.repoGroupAgents[agent]).toBe(target)
  })
})
