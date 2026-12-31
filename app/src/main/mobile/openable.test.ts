// CORR-74 K5 — 「열 수 있는 워크트리」 칸 = 데스크톱 사이드바(필터 끈 보기)가 레포 아래 그리는 워크트리 행 전부·그 순서. 같은 고정 상태로 데스크톱 쪽 걸음과 대조.
// S5 재료(세션 있음 · 세션 없고 workspace 있음 · workspace 없음 주·linked) · AI 세션 0 인 레포 · 하위 워크트리 · 프로필 2·그룹 1 · 칸 없음 조건 · 경로 미기재.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { composeRepoView, readProfileModel, visibleIn } from '../../shared/profile-view.js'
import { lineageGraph, nestSectionItems } from '../../shared/sidebar-sections.js'
import type { UiPrefs } from '../../shared/types.js'
import { UiPrefsStore } from '../ui-prefs.js'
import { FIXTURE_NOW } from './list-fixture.js'
import { buildMobileList, opaqueId, phoneOrder, phoneView, worktreeLabels, type ListInput } from './list.js'
import { openInput, openPrefs, openRoot, openState } from './open-fixture.js'
import { buildMobileOpenable, findOpenable } from './openable.js'

function prefsOf(patch: Partial<UiPrefs>): UiPrefs {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c74o-'))
  const store = new UiPrefsStore(dir)
  store.load()
  store.update(patch)
  const reread = new UiPrefsStore(dir)
  reread.load()
  const value = reread.get()
  fs.rmSync(dir, { recursive: true, force: true })
  return value
}

/** 데스크톱 사이드바 걸음 — `Sidebar.tsx` 와 같은 조합(`composeRepoView` → `arrange`) 뒤 레포 구획마다 `nestSectionItems`(접힘 없음)로 그리는 워크트리 행. */
function desktopRows(input: { list: ListInput; profileId: string | null }): { repo: string; worktrees: { id: string; name: string }[] }[] {
  const { state, prefs } = input.list
  const model = readProfileModel(prefs)
  const profileId = input.profileId
  const composed = composeRepoView({
    repos: state.repos,
    isVisible: model === null || profileId === null ? undefined : visibleIn({ profiles: model.profiles, profileId }),
    view: phoneView(prefs),
    order: phoneOrder(prefs),
    now: FIXTURE_NOW,
    grouping: model === null || profileId === null ? undefined : { store: model.groups, profileId },
  })
  const sections = composed.arrange(composed.sections).flatMap((row) => (row.kind === 'section' ? [row.section] : row.sections))
  return sections.flatMap((section) => {
    if (section.kind !== 'repo') return []
    const units = nestSectionItems({ items: section.items, collapsed: new Set(), graph: lineageGraph(state.repos) })
    const worktrees = units.flatMap((unit) => [unit.root.item.worktree, ...unit.descendants.map((row) => row.item.worktree)])
    return worktrees.length === 0 ? [] : [{ repo: opaqueId(section.repo.root), worktrees: worktrees.map((row) => ({ id: opaqueId(row.path), name: worktreeLabels(row).label })) }]
  })
}

describe('K5 열 수 있는 워크트리 칸', () => {
  const list = openInput({ prefs: prefsOf(openPrefs()) })
  const openable = buildMobileOpenable(list)

  it('필터 끈 보기 — 레포·워크트리 집합·순서가 데스크톱 걸음과 같다', () => {
    expect(openable).not.toBeNull()
    expect(openable?.repos.map((repo) => ({ repo: repo.id, worktrees: repo.worktrees }))).toEqual(desktopRows({ list, profileId: null }))
  })

  it('S5 재료 — 세션 있음·세션 없고 workspace 있음·workspace 없음(주·linked)·하위 워크트리가 다 실린다', () => {
    const ids = openable?.repos.flatMap((repo) => repo.worktrees.map((row) => row.id)) ?? []
    for (const key of ['r1', 'r1/.wt/feat', 'r2', 'r2/.wt/side', 'r3', 'r3/.wt/trust', 'r3/.wt/trust-sub']) expect(ids).toContain(opaqueId(openRoot(key)))
    expect(ids).toHaveLength(7)
    // 하위 워크트리는 부모 바로 뒤(데스크톱 중첩 카드 순서).
    const three = openable?.repos.find((repo) => repo.id === opaqueId(openRoot('r3')))?.worktrees.map((row) => row.id) ?? []
    expect(three.indexOf(opaqueId(openRoot('r3/.wt/trust-sub')))).toBe(three.indexOf(opaqueId(openRoot('r3/.wt/trust'))) + 1)
  })

  it('AI 세션 0 인 레포(r2)도 실린다 — 대화방 목록 `repos` 에는 없다', () => {
    const r2 = opaqueId(openRoot('r2'))
    expect(buildMobileList(list).repos.map((repo) => repo.id)).not.toContain(r2)
    expect(openable?.repos.map((repo) => repo.id)).toContain(r2)
  })

  it('프로필 2·그룹 1 — 프로필마다 레포 순서가 데스크톱 그 프로필 보기와 같다', () => {
    expect(openable?.profiles?.map((profile) => profile.id)).toEqual(['home', 'work'])
    for (const profileId of ['home', 'work']) {
      expect(openable?.profiles?.find((profile) => profile.id === profileId)?.repos).toEqual(desktopRows({ list, profileId }).map((row) => row.repo))
    }
    expect(openable?.profiles?.find((profile) => profile.id === 'home')?.repos).toEqual([opaqueId(openRoot('r1'))])
    expect(new Set(openable?.profiles?.find((profile) => profile.id === 'work')?.repos)).toEqual(new Set([opaqueId(openRoot('r2')), opaqueId(openRoot('r3'))]))
  })

  it('프로필 칸이 없는 맥 — `profiles` 키 없음, 레포는 그대로', () => {
    const none = buildMobileOpenable(openInput({ prefs: null }))
    expect(none?.profiles).toBeUndefined()
    expect(none?.repos.map((repo) => repo.id)).toEqual(desktopRows({ list: openInput({ prefs: null }), profileId: null }).map((row) => row.repo))
  })

  it('칸 없음 — 목록이 아직(link 가 live 아님) · 고를 워크트리 0', () => {
    const state = openState()
    expect(buildMobileOpenable(openInput({ prefs: null, state: { ...state, link: { ...state.link, phase: 'connecting' } } }))).toBeNull()
    expect(buildMobileOpenable(openInput({ prefs: null, state: { ...state, repos: [] } }))).toBeNull()
  })

  it('경로·브랜치 원문을 싣지 않는다 — 이름은 데스크톱 행 이름, 홈 아래 경로는 가린다', () => {
    const text = JSON.stringify(openable)
    expect(text).not.toContain('/fx/open')
    expect(text).not.toContain('/fx-home')
    const state = openState()
    const [first, ...rest] = state.repos
    if (first === undefined) throw new Error('fixture')
    const named = { ...first, worktrees: first.worktrees.map((row, index) => (index === 1 ? { ...row, displayName: '/fx-home/secret/place' } : row)) }
    const masked = buildMobileOpenable(openInput({ prefs: null, state: { ...state, repos: [named, ...rest] } }))
    expect(JSON.stringify(masked)).not.toContain('/fx-home')
  })

  it('findOpenable — 칸의 id 만 되찾고(경로·linked·workspace), 다른 종류의 id·모르는 id 는 null', () => {
    expect(findOpenable({ list, worktreeId: opaqueId(openRoot('r2/.wt/side')) })).toEqual({ repoRoot: openRoot('r2'), path: openRoot('r2/.wt/side'), isLinked: true, workspaceId: null })
    expect(findOpenable({ list, worktreeId: opaqueId(openRoot('r1/.wt/feat')) })).toEqual({ repoRoot: openRoot('r1'), path: openRoot('r1/.wt/feat'), isLinked: true, workspaceId: 'ws-feat' })
    // 레포 id 가 주 체크아웃 id 와 같은 해시다(경로가 같다) — 주 체크아웃은 그 워크트리로 찾는다.
    expect(findOpenable({ list, worktreeId: opaqueId(openRoot('r2')) })?.isLinked).toBe(false)
    expect(findOpenable({ list, worktreeId: opaqueId('agent\u0000default') })).toBeNull()
    expect(findOpenable({ list, worktreeId: '0123456789abcdef' })).toBeNull()
  })
})
