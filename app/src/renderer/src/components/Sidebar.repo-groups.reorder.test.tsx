// @vitest-environment happy-dom
// CORR-58 B10 (리뷰 r1 R1-claude-4·R1-grok-5·R1-claude-6) — 실제 Sidebar 가 그린 DOM 위에서 **실제** `useSidebarReorder` 가 레포 끌기를 잰다.
// 가짜는 행 사각형(`getBoundingClientRect` — 목록 직계 자식 순서대로 높이를 쌓는다)뿐이다. 측정 키는 Sidebar 가 넘긴 제한 함수에 들어온 `keys` 로 본다 —
// 판정 함수 `limitRepoGroupDrop` 를 그대로 부르고 그 입력만 기록한다(동작은 바꾸지 않는다). 레포 경로·이름은 지어낸 값.
import { act, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SIDEBAR_VIEW, type SidebarView } from '../../../shared/sidebar-view.js'
import type { RepoRow, WorktreeRow } from '../../../shared/types.js'
import { repoGroupKey, repoGroupStoreToPrefs, type RepoGroupStore } from '../../../shared/repo-groups.js'
import { isRepoVisible, normalizeUserProfiles, type UserProfileStore } from '../../../shared/user-profiles.js'
import { useManualOrder } from '../hooks/useManualOrder.js'
import { useRepoGroups } from '../hooks/useRepoGroups.js'
import type { ReorderCommit } from '../hooks/useSidebarReorder.js'
import type { UnreadView } from '../hooks/useUnread.js'
import type { LifecycleActions } from '../lifecycle-types.js'
import { Sidebar } from './Sidebar.js'

const measured = vi.hoisted(() => {
  const holder: { keys: string[][] } = { keys: [] }
  return holder
})
vi.mock('../../../shared/repo-groups.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../shared/repo-groups.js')>()
  return {
    ...real,
    limitRepoGroupDrop: (input: Parameters<typeof real.limitRepoGroupDrop>[0]) => {
      measured.keys.push([...input.keys])
      return real.limitRepoGroupDrop(input)
    },
  }
})

const noop = (): void => {}
const ACTIONS: LifecycleActions = {
  createRow: noop,
  reopenTab: noop,
  launchAgent: noop,
  closeTabs: noop,
  renameRow: noop,
  clearRowName: noop,
  closeWorktree: noop,
  openWorktree: noop,
  openCreateWorktree: noop,
  activateWorkspace: noop,
}
const GIT = { branch: 'x', upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, dirty: false, error: null }
function wt(input: { path: string; repo: string; branch: string; linked: boolean }): WorktreeRow {
  return {
    path: input.path,
    parentPath: null,
    branch: input.branch,
    isLinked: input.linked,
    head: null,
    repoName: input.repo,
    openWorkspaceId: null,
    workspace: null,
    gitStatus: GIT,
    displayName: null,
    comment: null,
  }
}
function repo(name: string): RepoRow {
  const root = `/repo/${name}`
  return { root, name, error: null, worktrees: [wt({ path: root, repo: name, branch: 'main', linked: false }), wt({ path: `${root}-x`, repo: name, branch: `${name}-x`, linked: true })] }
}
const ALL = ['a', 'b', 'c', 'd', 'e'].map(repo)
const G1 = repoGroupKey('g1')
/** 「묶음」 = b·d. 수동 순서 a·b·c·d·e → 화면 a · #g1 · b · d · c · e. */
const GROUPS: RepoGroupStore = { groups: [{ id: 'g1', profileId: 'home', name: '묶음' }], members: { '/repo/b': 'g1', '/repo/d': 'g1' }, collapsed: [] }
const profilesOf = (roots: readonly string[]): UserProfileStore =>
  normalizeUserProfiles({ prefs: { userProfiles: [{ id: 'home', name: '개인' }], activeUserProfileId: 'home', userProfileRepos: Object.fromEntries(roots.map((root) => [root, 'home'])) }, newId: () => 'never' })

let commits: ReorderCommit[] = []
let observedOrder: readonly string[] = []

function Harness(props: { repos: RepoRow[]; groups: RepoGroupStore; profilesRead?: boolean; view?: Partial<SidebarView> }): React.JSX.Element {
  const roots = props.repos.map((item) => item.root)
  const manual = useManualOrder({ repos: props.repos, registry: { roots, generation: 1 } })
  useEffect(() => manual.hydrate({ manualRepoOrder: roots, manualWorktreeOrder: {}, manualFlatOrder: [] }), [])
  const [profileStore] = useState(() => profilesOf(roots))
  const groups = useRepoGroups({ profiles: profileStore })
  useEffect(() => groups.hydrate({ groups: repoGroupStoreToPrefs(props.groups), profilesRead: props.profilesRead ?? true }), [])
  observedOrder = manual.order.repos
  const unread: UnreadView = { worktrees: new Set(), panes: new Set(), markRead: noop, markUnread: noop, toggle: noop }
  return (
    <Sidebar
      sidebarRef={{ current: null }}
      width={280}
      state={{ repos: props.repos, integrations: [], home: '/tmp', retainedAgents: [], orchestrationLineage: { state: 'ready', entries: [] } }}
      activeWorkspaceId={null}
      selectedPane={null}
      selectPane={noop}
      closePane={noop}
      actions={ACTIONS}
      manualOrder={manual.order}
      onReorder={({ commit }) => {
        commits.push(commit)
        void manual.commit({ commit, layout: null })
      }}
      view={{ ...DEFAULT_SIDEBAR_VIEW, groupBy: 'repo', sortBy: 'manual', projectOrderBy: 'manual', ...props.view }}
      onChangeView={noop}
      onOpenSearch={noop}
      searchShortcut={null}
      isRepoCollapsed={() => false}
      toggleRepoCollapsed={noop}
      isGroupExpanded={() => false}
      toggleGroupExpanded={noop}
      onAddRepo={noop}
      onRemoveRepo={noop}
      onRefresh={noop}
      groupGlyphOf={() => null}
      onOpenShortcuts={noop}
      onOpenSettings={noop}
      lineageCollapse={{ values: new Set(), loaded: true, toggle: noop, remove: noop }}
      userProfile={{ isVisible: (root) => isRepoVisible({ store: profileStore, root }), button: null, moveTargets: [], onMoveRepo: noop }}
      repoGrouping={
        groups.store === null
          ? undefined
          : { store: groups.store, agentMembers: groups.agentMembers, profileId: profileStore.activeId, create: groups.create, moveTo: groups.moveTo, removeFrom: groups.removeFrom, rename: groups.rename, remove: groups.remove, setCollapsed: groups.setCollapsed }
      }
      cards={{
        pinned: new Set(),
        deleting: new Set(),
        altHeld: false,
        unread,
        togglePin: noop,
        setMeta: async () => null,
        openDetails: noop,
        requestDelete: noop,
        notify: noop,
        onHoverCard: noop,
        revealRequest: null,
        deleteShortcut: null,
      }}
    />
  )
}

let root: Root
let container: HTMLElement
const q = (selector: string): HTMLElement | null => container.querySelector<HTMLElement>(selector)
const list = (): HTMLElement => {
  const element = q('[data-repo-list]')
  if (element === null) throw new Error('목록 없음')
  return element
}
const show = async (element: React.JSX.Element): Promise<void> => {
  await act(async () => root.render(element))
  await act(async () => {})
}
const click = async (selector: string): Promise<void> => {
  const element = q(selector)
  if (element === null) throw new Error(`없음: ${selector}`)
  await act(async () => {
    element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

/** 목록 직계 자식 높이 — 그룹 헤더·초안 입력 줄 28, 레포 100(머리 28), 그 밖 40. 행 순서대로 쌓는다. */
const heightOf = (child: Element): number => (child.hasAttribute('data-repo-group') || child.hasAttribute('data-repo-group-draft') ? 28 : child.hasAttribute('data-repo') ? 100 : 40)
function boxOf(element: Element): { top: number; bottom: number } {
  const listElement = q('[data-repo-list]')
  if (listElement === null || element === listElement) return { top: 0, bottom: 2000 }
  let top = 0
  for (const child of listElement.children) {
    const height = heightOf(child)
    if (child === element) return { top, bottom: top + height }
    if (child.contains(element)) return element.hasAttribute('data-repo-head') ? { top, bottom: top + 28 } : { top, bottom: top + height }
    top += height
  }
  return { top: 0, bottom: 0 }
}
/** 목록 직계 자식 중 그 키의 행 윗변(y). */
function topOf(key: string): number {
  let top = 0
  for (const child of list().children) {
    if (child.getAttribute('data-repo') === key) return top
    top += heightOf(child)
  }
  throw new Error(`행 없음: ${key}`)
}

/** 레포 머리를 누르고 y 로 끌어 놓는다. */
async function dragRepo(input: { root: string; toY: number }): Promise<{ started: boolean }> {
  const head = q(`[data-repo-toggle="${input.root}"]`)
  if (head === null) throw new Error(`머리 없음: ${input.root}`)
  const fromY = topOf(input.root) + 10
  await act(async () => void head.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 40, clientY: fromY })))
  await act(async () => void document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 40, clientY: input.toY, buttons: 1 })))
  // 시작 = 문턱을 넘은 뒤 끌기 표시(body class)가 섰나 — 놓으면 지워진다.
  const started = document.body.classList.contains('is-sidebar-reorder')
  await act(async () => void document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 40, clientY: input.toY })))
  await act(async () => {})
  return { started }
}

beforeEach(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)
  measured.keys = []
  commits = []
  observedOrder = []
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const box = boxOf(this)
    return { x: 0, y: box.top, left: 0, right: 200, top: box.top, bottom: box.bottom, width: 200, height: box.bottom - box.top, toJSON: () => ({}) }
  })
  vi.stubGlobal(
    'corral',
    new Proxy(
      {},
      {
        get: (_target, name) => (): unknown => {
          if (name === 'getKeybindings') return Promise.resolve({})
          if (name === 'onShortcut') return noop
          return Promise.resolve({ ok: true })
        },
      },
    ),
  )
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('B10 실제 Sidebar DOM × 실제 useSidebarReorder — 측정 키·놓기', () => {
  it('펼친 그룹 — 측정 키 = a · 그룹 헤더 · 멤버 b·d · c · e', async () => {
    await show(<Harness repos={ALL} groups={GROUPS} />)
    await dragRepo({ root: '/repo/e', toY: 5 })
    expect(measured.keys.at(-1)).toEqual(['/repo/a', G1, '/repo/b', '/repo/d', '/repo/c', '/repo/e'])
  })
  it('접힌 그룹 — 측정 키에 헤더만(멤버 행 없음)', async () => {
    await show(<Harness repos={ALL} groups={{ ...GROUPS, collapsed: ['g1'] }} />)
    expect(q('[data-repo="/repo/b"]')).toBeNull()
    await dragRepo({ root: '/repo/e', toY: 5 })
    expect(measured.keys.at(-1)).toEqual(['/repo/a', G1, '/repo/c', '/repo/e'])
  })
  it('초안 입력 줄(「새 그룹으로」)이 떠 있어도 측정 키에 들어가지 않는다', async () => {
    await show(<Harness repos={ALL} groups={GROUPS} />)
    await click('[data-repo-menu-toggle="/repo/c"]')
    await click('[data-repo-menu-group-new="/repo/c"]')
    expect(q('[data-repo-group-draft="/repo/c"]')).not.toBeNull()
    await dragRepo({ root: '/repo/e', toY: 5 })
    expect(q('[data-repo-group-draft="/repo/c"]')).not.toBeNull()
    expect(measured.keys.at(-1)).toEqual(['/repo/a', G1, '/repo/b', '/repo/d', '/repo/c', '/repo/e'])
  })
  it('접힌 그룹 바로 뒤에 놓은 묶이지 않은 e 의 커밋 = 펼친 그룹의 마지막 멤버 뒤에 놓은 커밋(저장 순서도 같다)', async () => {
    await show(<Harness repos={ALL} groups={{ ...GROUPS, collapsed: ['g1'] }} />)
    await dragRepo({ root: '/repo/e', toY: topOf('/repo/c') + 5 })
    const collapsed = { commit: commits.at(-1), order: observedOrder }
    await act(async () => root.unmount())
    root = createRoot(container)
    commits = []
    await show(<Harness repos={ALL} groups={GROUPS} />)
    await dragRepo({ root: '/repo/e', toY: topOf('/repo/c') + 5 })
    const expanded = { commit: commits.at(-1), order: observedOrder }
    expect(collapsed.commit).toBeDefined()
    expect(collapsed).toEqual(expanded)
    // e 가 그룹 덩어리(b·d) 뒤 · c 앞으로 — 그룹 헤더 키는 저장 순서에 남지 않는다.
    expect(expanded.order).toEqual(['/repo/a', '/repo/b', '/repo/d', '/repo/e', '/repo/c'])
  })
})

/** 주 체크아웃 하나뿐인 레포 — Hide default branch 면 빈 레포라 구획이 없다. */
function mainOnly(name: string): RepoRow {
  const root = `/repo/${name}`
  return { root, name, error: null, worktrees: [wt({ path: root, repo: name, branch: 'main', linked: false })] }
}
const ONE_GROUP = (members: Record<string, string>, collapsed: string[] = []): RepoGroupStore => ({ groups: GROUPS.groups, members, collapsed })

// 부류 표: specs raw/claude/drag-start-classes.md — 정의: 끄는 레포가 놓일 수 있는 서로 다른 자리(제자리 포함)가 둘 이상이면 시작(B10).
describe('끌기 시작 부류 (R2-grok-1 · R1-claude-6)', () => {
  it('1 그룹 없음 · 레포 1 — 시작 안 함(base)', async () => {
    await show(<Harness repos={[repo('a')]} groups={ONE_GROUP({})} />)
    expect((await dragRepo({ root: '/repo/a', toY: 200 })).started).toBe(false)
  })
  it('2 그룹 없음 · 레포 2 — 시작(base)', async () => {
    await show(<Harness repos={[repo('a'), repo('b')]} groups={ONE_GROUP({})} />)
    expect((await dragRepo({ root: '/repo/a', toY: 200 })).started).toBe(true)
    expect(observedOrder).toEqual(['/repo/b', '/repo/a'])
  })
  it('3 묶이지 않은 1 + 접힌 그룹 — 시작, 접힌 헤더 뒤에 놓으면 저장 순서가 그룹 덩어리 뒤', async () => {
    await show(<Harness repos={[repo('a'), repo('b')]} groups={ONE_GROUP({ '/repo/b': 'g1' }, ['g1'])} />)
    expect(q('[data-repo="/repo/b"]')).toBeNull()
    expect((await dragRepo({ root: '/repo/a', toY: topOf(G1) + 27 })).started).toBe(true)
    expect(observedOrder).toEqual(['/repo/b', '/repo/a'])
  })
  it('4 묶이지 않은 1 + 펼친 그룹 — 시작, 덩어리 뒤에 놓으면 같은 저장 순서', async () => {
    await show(<Harness repos={[repo('a'), repo('b')]} groups={ONE_GROUP({ '/repo/b': 'g1' })} />)
    expect((await dragRepo({ root: '/repo/a', toY: topOf('/repo/b') + 99 })).started).toBe(true)
    expect(observedOrder).toEqual(['/repo/b', '/repo/a'])
  })
  it('5 묶이지 않은 1 + 그룹 둘(접힘·펼침) — 시작', async () => {
    const store: RepoGroupStore = { groups: [...GROUPS.groups, { id: 'g2', profileId: 'home', name: '사이드' }], members: { '/repo/b': 'g1', '/repo/c': 'g2' }, collapsed: ['g1'] }
    await show(<Harness repos={[repo('a'), repo('b'), repo('c')]} groups={store} />)
    expect((await dragRepo({ root: '/repo/a', toY: 400 })).started).toBe(true)
  })
  it('6 유일 멤버 · 프로필에 레포 1 — 시작 안 함(r1 음성 대조)', async () => {
    await show(<Harness repos={[repo('b')]} groups={ONE_GROUP({ '/repo/b': 'g1' })} />)
    expect(q(`[data-repo="${G1}"]`)).not.toBeNull()
    expect((await dragRepo({ root: '/repo/b', toY: 5 })).started).toBe(false)
    expect(commits).toEqual([])
  })
  it('7 유일 멤버 + 다른 칸(묶이지 않은 레포) — 시작 안 함(그룹 밖으로 못 간다)', async () => {
    await show(<Harness repos={[repo('a'), repo('b')]} groups={ONE_GROUP({ '/repo/b': 'g1' })} />)
    expect((await dragRepo({ root: '/repo/b', toY: 5 })).started).toBe(false)
    expect(commits).toEqual([])
  })
  it('8 멤버 2 — 시작, 그룹 안에서 자리 바꿈', async () => {
    await show(<Harness repos={[repo('a'), repo('b'), repo('c')]} groups={ONE_GROUP({ '/repo/b': 'g1', '/repo/c': 'g1' })} />)
    expect((await dragRepo({ root: '/repo/c', toY: topOf('/repo/b') + 5 })).started).toBe(true)
    expect(observedOrder).toEqual(['/repo/a', '/repo/c', '/repo/b'])
  })
  it('9 그룹 하나만(묶이지 않은 레포 0, 멤버 2) — 시작', async () => {
    await show(<Harness repos={[repo('b'), repo('c')]} groups={ONE_GROUP({ '/repo/b': 'g1', '/repo/c': 'g1' })} />)
    expect((await dragRepo({ root: '/repo/c', toY: topOf('/repo/b') + 5 })).started).toBe(true)
    expect(observedOrder).toEqual(['/repo/c', '/repo/b'])
  })
  it('11 레포 필터로 그룹 멤버가 전부 빠짐(칸 1) — 시작 안 함 · 양성 대조: 필터 없으면 시작', async () => {
    await show(<Harness repos={[repo('a'), repo('b')]} groups={ONE_GROUP({ '/repo/b': 'g1' })} view={{ repoFilter: ['/repo/a'] }} />)
    expect(q(`[data-repo="${G1}"]`)).toBeNull()
    expect((await dragRepo({ root: '/repo/a', toY: 200 })).started).toBe(false)
    await act(async () => root.unmount())
    root = createRoot(container)
    await show(<Harness repos={[repo('a'), repo('b')]} groups={ONE_GROUP({ '/repo/b': 'g1' })} />)
    expect((await dragRepo({ root: '/repo/a', toY: 200 })).started).toBe(true)
  })
  it('12 레포 필터로 묶이지 않은 레포 0(멤버 2 보임) — 묶인 레포 끌기 시작', async () => {
    await show(<Harness repos={[repo('a'), repo('b'), repo('c')]} groups={ONE_GROUP({ '/repo/b': 'g1', '/repo/c': 'g1' })} view={{ repoFilter: ['/repo/b', '/repo/c'] }} />)
    expect(q('[data-repo="/repo/a"]')).toBeNull()
    expect((await dragRepo({ root: '/repo/c', toY: topOf('/repo/b') + 5 })).started).toBe(true)
  })
  it('13 레포 필터로 보이는 멤버가 1 — 시작 안 함', async () => {
    await show(<Harness repos={[repo('a'), repo('b'), repo('c')]} groups={ONE_GROUP({ '/repo/b': 'g1', '/repo/c': 'g1' })} view={{ repoFilter: ['/repo/a', '/repo/b'] }} />)
    expect(q('[data-repo="/repo/c"]')).toBeNull()
    expect((await dragRepo({ root: '/repo/b', toY: 5 })).started).toBe(false)
  })
  it('14 스위치 필터(Hide default branch)로 그룹 멤버 레포가 빈 레포 — 칸 1 이라 시작 안 함 · 양성 대조: 필터 없으면 시작', async () => {
    await show(<Harness repos={[repo('a'), mainOnly('b')]} groups={ONE_GROUP({ '/repo/b': 'g1' })} view={{ hideDefaultBranch: true }} />)
    expect(q(`[data-repo="${G1}"]`)).toBeNull()
    expect((await dragRepo({ root: '/repo/a', toY: 200 })).started).toBe(false)
    await act(async () => root.unmount())
    root = createRoot(container)
    await show(<Harness repos={[repo('a'), mainOnly('b')]} groups={ONE_GROUP({ '/repo/b': 'g1' })} />)
    expect((await dragRepo({ root: '/repo/a', toY: 200 })).started).toBe(true)
  })
})

describe('R1-claude-5 그룹 저장을 쓸 수 없는 세션 — 그룹 메뉴·헤더를 넘기지 않는다(그룹 0, B9②)', () => {
  it('프로필 칸 읽기 실패면 그룹 헤더 0 · 레포 ⋯ 에 그룹 항목 없음 · 양성 대조(읽기 성공이면 있다)', async () => {
    await show(<Harness repos={ALL} groups={GROUPS} profilesRead={false} />)
    expect(q('[data-repo-group]')).toBeNull()
    await click('[data-repo-menu-toggle="/repo/a"]')
    expect(q('[data-repo-menu-group-new]')).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)
    await show(<Harness repos={ALL} groups={GROUPS} />)
    expect(q('[data-repo-group="g1"]')).not.toBeNull()
    await click('[data-repo-menu-toggle="/repo/a"]')
    expect(q('[data-repo-menu-group-new="/repo/a"]')).not.toBeNull()
  })
})
