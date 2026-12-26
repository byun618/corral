// @vitest-environment happy-dom
// CORR-58 레포 그룹 — 실제 Sidebar·useManualOrder·useRepoGroups 를 띄우고 화면(DOM)과 원천(구획 데이터·`window.corral` 호출 기록)으로 단언한다.
// 끌기 hook 은 가짜로 바꿔 Sidebar 가 넘긴 `limitRepoSlot`·`onCommit` 을 직접 부른다(기하는 `hooks/useSidebarReorder.repo-group.test.mjs`).
// fixture: 「개인」 프로필에 레포 5개(그룹 「묶음」 = b·d, 그룹 「사이드」 = c, 묶이지 않은 a·e) · 「회사」 프로필에 레포 w(그룹 「회사」).
// 워크트리 여럿·고정 카드 1개(그룹 멤버 b 의 것)·주 체크아웃·detached 포함. 레포 경로·이름은 지어낸 값.
import { act, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyAgentState } from '../../../shared/agent-state.js'
import { DEFAULT_SIDEBAR_VIEW, type SidebarView } from '../../../shared/sidebar-view.js'
import { EMPTY_SESSION_DIGEST, type PaneRow, type RepoRow, type UiPrefs, type WorktreeRow } from '../../../shared/types.js'
import { EMPTY_REPO_GROUPS, repoGroupStoreToPrefs, rowCardPaths, type RepoGroupStore, type SidebarRow } from '../../../shared/repo-groups.js'
import { isRepoVisible, normalizeUserProfiles, type UserProfileStore } from '../../../shared/user-profiles.js'
import { useManualOrder } from '../hooks/useManualOrder.js'
import { useRepoGroups } from '../hooks/useRepoGroups.js'
import type { ReorderCommit, ReorderState } from '../hooks/useSidebarReorder.js'
import type { UnreadView } from '../hooks/useUnread.js'
import type { LifecycleActions } from '../lifecycle-types.js'
import { Sidebar } from './Sidebar.js'

type DragInput = { onCommit: (commit: ReorderCommit) => void; limitRepoSlot?: (input: { keys: readonly string[]; root: string; slot: number }) => number }
const drag = vi.hoisted(() => {
  const holder: { input: DragInput | null; state: ReorderState | null } = { input: null, state: null }
  return holder
})
/** Sidebar 가 마지막 그리기에 쓴 배치(R1-grok-3) — 판정 함수는 그대로 부르고 반환값만 기록한다. */
const arranged = vi.hoisted(() => {
  const holder: { last: SidebarRow[] | null } = { last: null }
  return holder
})
vi.mock('../../../shared/repo-groups.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../shared/repo-groups.js')>()
  return {
    ...real,
    arrangeRepoGroups: (input: Parameters<typeof real.arrangeRepoGroups>[0]) => {
      const rows = real.arrangeRepoGroups(input)
      arranged.last = rows
      return rows
    },
  }
})
vi.mock('../hooks/useSidebarReorder.js', () => ({
  useSidebarReorder: (input: DragInput) => {
    drag.input = input
    return { state: drag.state, onRepoMouseDown() {}, onCardMouseDown() {}, onAllCardMouseDown() {} }
  },
}))

const noop = (): void => {}
/** lifecycle 호출 기록(B13) — 그룹 조작이 하나도 부르지 않는다. */
let lifecycleCalls: string[] = []
const record = (name: string) => (...args: unknown[]): void => void lifecycleCalls.push(`${name}(${JSON.stringify(args)})`)
const ACTIONS: LifecycleActions = {
  createRow: record('createRow'),
  reopenTab: record('reopenTab'),
  launchAgent: record('launchAgent'),
  closeTabs: record('closeTabs'),
  renameRow: record('renameRow'),
  clearRowName: record('clearRowName'),
  closeWorktree: record('closeWorktree'),
  openWorktree: record('openWorktree'),
  openCreateWorktree: record('openCreateWorktree'),
  activateWorkspace: record('activateWorkspace'),
}

const GIT = { branch: 'x', upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, dirty: false, error: null }
function pane(input: { id: string; at: number }): PaneRow {
  return {
    paneId: input.id,
    tabId: `t-${input.id}`,
    workspaceId: `w-${input.id}`,
    title: '',
    agent: 'claude',
    agentStatus: 'idle',
    agentState: { ...emptyAgentState(input.at), observedVia: 'event' },
    cwd: null,
    focused: false,
    agentSession: null,
    digest: { ...EMPTY_SESSION_DIGEST, lastActivityAt: input.at },
  }
}
function wt(input: { path: string; repo: string; branch: string | null; linked?: boolean; at?: number; open?: boolean; parentPath?: string | null }): WorktreeRow {
  const panes = input.at === undefined ? null : [pane({ id: input.path, at: input.at })]
  const workspaceId = panes === null && input.open !== true ? null : `w-${input.path}`
  return {
    path: input.path,
    parentPath: input.parentPath ?? null,
    branch: input.branch,
    isLinked: input.linked ?? true,
    head: input.branch === null ? 'abcdef1234567' : null,
    repoName: input.repo,
    openWorkspaceId: workspaceId,
    workspace:
      panes === null
        ? null
        : {
            workspaceId: `w-${input.path}`,
            label: '',
            number: 1,
            agentStatus: 'idle',
            focused: false,
            tabs: panes.map((row, index) => ({ tabId: row.tabId, workspaceId: `w-${input.path}`, label: '', number: index + 1, order: index, agentStatus: 'idle', focused: false, panes: [row], digest: EMPTY_SESSION_DIGEST })),
          },
    gitStatus: GIT,
    displayName: null,
    comment: null,
  }
}
/** 활동 시각 — m2(프로젝트 순서 최근): e(500) > d(400) > a(300) > c(200) > b(100). 「묶음」(b·d) 의 최근 = 400. */
const AT: Record<string, number> = { a: 300, b: 100, c: 200, d: 400, e: 500, w: 50 }
function repo(name: string, extra: WorktreeRow[] = []): RepoRow {
  const root = `/repo/${name}`
  return {
    root,
    name,
    error: null,
    worktrees: [wt({ path: root, repo: name, branch: 'main', linked: false }), wt({ path: `${root}-x`, repo: name, branch: `${name}-x`, at: AT[name] }), wt({ path: `${root}-y`, repo: name, branch: `${name}-y` }), ...extra],
  }
}
const REPOS: RepoRow[] = [
  repo('a', [wt({ path: '/repo/a-det', repo: 'a', branch: null })]),
  repo('b'),
  repo('c'),
  repo('d'),
  repo('e'),
  repo('w'),
]
const ROOTS = REPOS.map((item) => item.root)
const PINNED = ['/repo/b-y']
const PROFILE_PREFS = {
  userProfiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }],
  activeUserProfileId: 'home',
  userProfileRepos: { '/repo/a': 'home', '/repo/b': 'home', '/repo/c': 'home', '/repo/d': 'home', '/repo/e': 'home', '/repo/w': 'work' },
}
const GROUPS: RepoGroupStore = {
  groups: [
    { id: 'g1', profileId: 'home', name: '묶음' },
    { id: 'g2', profileId: 'home', name: '사이드' },
    { id: 'gw', profileId: 'work', name: '회사' },
  ],
  members: { '/repo/b': 'g1', '/repo/d': 'g1', '/repo/c': 'g2', '/repo/w': 'gw' },
  collapsed: [],
}
const profilesFor = (active: string): UserProfileStore => normalizeUserProfiles({ prefs: { ...PROFILE_PREFS, activeUserProfileId: active }, newId: () => 'never' })

/** `window.corral` 전 메서드 호출 기록(B13·B11②) — setUiPrefs patch 도 여기서 읽는다. */
let corralCalls: { name: string; args: unknown[] }[] = []
const setUiPrefsPatches = (): Partial<UiPrefs>[] => corralCalls.filter((call) => call.name === 'setUiPrefs').map((call) => call.args[0] ?? {}).filter(isPatch)
function isPatch(value: unknown): value is Partial<UiPrefs> {
  return typeof value === 'object' && value !== null
}

type HarnessProps = {
  view?: Partial<SidebarView>
  /** null = ui-prefs 에 그룹 칸이 없다. */
  groups: RepoGroupStore | null
  profile?: string
  pinned?: string[]
  collapsedRepos?: string[]
  active?: string | null
  revealRequest?: { path: string; rename: boolean; seq: number } | null
  repos?: RepoRow[]
}
let observed: { order: ReturnType<typeof useManualOrder>['order']; collapsedRepos: ReadonlySet<string>; view: SidebarView; setView: (view: SidebarView) => void } | null = null

function Harness(props: HarnessProps): React.JSX.Element {
  const repos = props.repos ?? REPOS
  const [collapsedRepos, setCollapsedRepos] = useState<ReadonlySet<string>>(new Set(props.collapsedRepos ?? []))
  const [view, setView] = useState<SidebarView>({ ...DEFAULT_SIDEBAR_VIEW, groupBy: 'repo', sortBy: 'manual', projectOrderBy: 'manual', ...props.view })
  useEffect(() => setView({ ...DEFAULT_SIDEBAR_VIEW, groupBy: 'repo', sortBy: 'manual', projectOrderBy: 'manual', ...props.view }), [JSON.stringify(props.view)])
  const manual = useManualOrder({ repos, registry: { roots: repos.map((item) => item.root), generation: 1 } })
  useEffect(() => manual.hydrate({ manualRepoOrder: ROOTS, manualWorktreeOrder: {}, manualFlatOrder: [] }), [])
  const profiles = profilesFor(props.profile ?? 'home')
  const [stable] = useState(() => new Map<string, UserProfileStore>())
  const key = props.profile ?? 'home'
  if (!stable.has(key)) stable.set(key, profiles)
  const profileStore = stable.get(key) ?? profiles
  const groups = useRepoGroups({ profiles: profileStore })
  useEffect(() => groups.hydrate({ groups: props.groups === null ? {} : repoGroupStoreToPrefs(props.groups), profilesRead: true }), [])
  observed = { order: manual.order, collapsedRepos, view, setView }
  const unread: UnreadView = { worktrees: new Set(), panes: new Set(), markRead: noop, markUnread: noop, toggle: noop }
  const activeWorkspace = props.active === undefined || props.active === null ? null : `w-${props.active}`
  return (
    <Sidebar
      sidebarRef={{ current: null }}
      width={280}
      state={{ repos, integrations: [], home: '/tmp', retainedAgents: [], orchestrationLineage: { state: 'ready', entries: [] } }}
      activeWorkspaceId={activeWorkspace}
      selectedPane={null}
      selectPane={noop}
      closePane={noop}
      actions={ACTIONS}
      manualOrder={manual.order}
      onReorder={({ commit }) => void manual.commit({ commit, layout: null })}
      view={view}
      onChangeView={(patch) => setView((prev) => ({ ...prev, ...patch }))}
      onOpenSearch={noop}
      searchShortcut={null}
      isRepoCollapsed={(root) => collapsedRepos.has(root)}
      toggleRepoCollapsed={(root) => setCollapsedRepos((prev) => (prev.has(root) ? new Set([...prev].filter((item) => item !== root)) : new Set([...prev, root])))}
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
        pinned: new Set(props.pinned ?? PINNED),
        deleting: new Set(),
        altHeld: false,
        unread,
        togglePin: noop,
        setMeta: async () => null,
        openDetails: noop,
        requestDelete: noop,
        notify: noop,
        onHoverCard: noop,
        revealRequest: props.revealRequest ?? null,
        deleteShortcut: null,
      }}
    />
  )
}

let root: Root
let container: HTMLElement
const show = async (element: React.JSX.Element): Promise<void> => {
  await act(async () => root.render(element))
  await act(async () => {})
}
const q = (selector: string): HTMLElement | null => container.querySelector<HTMLElement>(selector)
const click = async (selector: string | Element): Promise<void> => {
  const element = typeof selector === 'string' ? q(selector) : selector
  if (element === null) throw new Error(`없음: ${String(selector)}`)
  await act(async () => {
    element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}
const list = (): HTMLElement => {
  const element = q('[data-repo-list]')
  if (element === null) throw new Error('목록 없음')
  return element
}

/** 목록 직계 자식을 줄로 읽는다 — 고정됨(카드) · 그룹 헤더 · 레포(카드, 접혔으면 없음) · 전체(카드). */
type ScreenRow = { kind: 'pinned' | 'all'; cards: string[] } | { kind: 'group'; id: string; name: string; count: string; collapsed: boolean } | { kind: 'repo'; root: string; member: boolean; cards: string[] }
function screen(): ScreenRow[] {
  const cardsIn = (element: Element): string[] => [...element.querySelectorAll('[data-worktree]')].map((card) => card.getAttribute('data-worktree') ?? '')
  return [...list().children].flatMap((child): ScreenRow[] => {
    if (child.hasAttribute('data-pinned-section')) return [{ kind: 'pinned', cards: cardsIn(child) }]
    if (child.hasAttribute('data-reorder-all')) return [{ kind: 'all', cards: cardsIn(child) }]
    const groupId = child.getAttribute('data-repo-group')
    if (groupId !== null)
      return [
        {
          kind: 'group',
          id: groupId,
          name: child.querySelector('[data-repo-group-name]')?.textContent ?? '',
          count: child.querySelector('[data-repo-group-count]')?.textContent ?? '',
          collapsed: child.querySelector('[data-repo-group-toggle]')?.getAttribute('aria-expanded') === 'false',
        },
      ]
    const repoRoot = child.getAttribute('data-repo')
    if (repoRoot !== null) return [{ kind: 'repo', root: repoRoot, member: child.classList.contains('is-repo-group-member'), cards: cardsIn(child) }]
    return []
  })
}
/** 줄 모양 요약 — 「고정됨」·「#g1」(그룹 헤더)·「 /repo/b」(멤버)·「/repo/a」·「전체」. */
const shape = (): string[] =>
  screen().map((row) => {
    switch (row.kind) {
      case 'pinned':
        return '고정됨'
      case 'all':
        return '전체'
      case 'group':
        return `#${row.id}${row.collapsed ? '(접힘)' : ''}`
      case 'repo':
        return `${row.member ? ' ' : ''}${row.root}`
    }
  })
const screenCards = (): string[] => screen().flatMap((row) => (row.kind === 'group' ? [] : row.cards))

/**
 * 카드 한 번 — 화면의 카드 + 접힌 그룹의 카드(원천 — **Sidebar 가 이번 그리기에 실제로 쓴 배치**(`arrangeRepoGroups` 반환값 기록)에서 센다,
 * 리뷰 r1 R1-grok-3: 시험이 라이브러리를 다시 돌려 세지 않는다). 같은 모드의 「그룹 없음」 화면 카드 집합과 같아야 한다.
 */
function sourceCollapsedCards(input: { collapsedRepos: ReadonlySet<string> }): string[] {
  const rows = arranged.last
  if (rows === null) throw new Error('Sidebar 가 배치를 만들지 않았다')
  // 접힌 그룹 안이면서 그 레포가 접히지 않은 것만 — 레포 접힘은 그룹이 없어도 카드를 숨긴다(같은 쪽 기준).
  return rowCardPaths(rows.filter((row) => row.kind === 'repo-group' && row.collapsed).map((row) => (row.kind === 'repo-group' ? { ...row, collapsed: false, sections: row.sections.filter((section) => !input.collapsedRepos.has(section.repo.root)) } : row)))
}
function expectCardsOnce(input: { baseline: string[]; groups: RepoGroupStore; profile?: string; collapsedRepos?: ReadonlySet<string> }): void {
  const counted = [...screenCards(), ...sourceCollapsedCards({ collapsedRepos: input.collapsedRepos ?? new Set() })]
  expect(counted.length, '카드 한 번(중복 없음)').toBe(new Set(counted).size)
  expect([...counted].sort(), '그룹 없을 때와 같은 집합').toEqual([...input.baseline].sort())
}
async function baselineCards(props: Omit<HarnessProps, 'groups'>): Promise<string[]> {
  await show(<Harness {...props} groups={null} key="baseline" />)
  return screenCards()
}

beforeEach(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)
  drag.input = null
  drag.state = null
  arranged.last = null
  corralCalls = []
  lifecycleCalls = []
  vi.stubGlobal(
    'corral',
    new Proxy(
      {},
      {
        get: (_target, name) => (...args: unknown[]) => {
          corralCalls.push({ name: String(name), args })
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
  vi.unstubAllGlobals()
})

describe('B3 모드 표 — 칸마다 렌더(카드 한 번은 원천 구획 데이터로 센다)', () => {
  it('m1 repo · 수동 — 고정됨 → 최상위 수동 순서, 그룹은 첫 멤버 자리에 헤더 + 멤버(수동 순서) · 고정 카드는 원래 레포에서 빠짐', async () => {
    const baseline = await baselineCards({})
    await show(<Harness groups={GROUPS} />)
    expect(shape()).toEqual(['고정됨', '/repo/a', '#g1', ' /repo/b', ' /repo/d', '#g2', ' /repo/c', '/repo/e'])
    expect(screen()[0]).toEqual({ kind: 'pinned', cards: ['/repo/b-y'] })
    expect(screen().find((row) => row.kind === 'repo' && row.root === '/repo/b')).toEqual({ kind: 'repo', root: '/repo/b', member: true, cards: ['/repo/b', '/repo/b-x'] })
    expect(screen().filter((row) => row.kind === 'group').map((row) => (row.kind === 'group' ? [row.name, row.count] : []))).toEqual([['묶음', '2'], ['사이드', '1']])
    expectCardsOnce({ baseline, groups: GROUPS })
  })
  it('m2 repo · 최근 — 최상위 키 = 레포 자기 최근 / 그룹은 멤버 최근 최댓값, 그룹 안은 최근순', async () => {
    const view = { projectOrderBy: 'recent' as const }
    const baseline = await baselineCards({ view })
    expect(shape()).toEqual(['고정됨', '/repo/e', '/repo/d', '/repo/a', '/repo/c', '/repo/b'])
    await show(<Harness groups={GROUPS} view={view} />)
    // e(500) > 「묶음」 max(d 400, b 100) = 400 > a(300) > 「사이드」(c 200). 그룹 안 d → b.
    expect(shape()).toEqual(['고정됨', '/repo/e', '#g1', ' /repo/d', ' /repo/b', '/repo/a', '#g2', ' /repo/c'])
    expectCardsOnce({ baseline, groups: GROUPS })
  })
  it('m2 같은 최근 시각이면 수동 순서(지금 `orderRepoSections` 규칙) — 활동 없는 레포끼리', async () => {
    const quiet = REPOS.map((item) => ({ ...item, worktrees: item.worktrees.map((row) => ({ ...row, workspace: null, openWorkspaceId: null })) }))
    await show(<Harness groups={GROUPS} view={{ projectOrderBy: 'recent' }} repos={quiet} />)
    expect(shape()).toEqual(['고정됨', '/repo/a', '#g1', ' /repo/b', ' /repo/d', '#g2', ' /repo/c', '/repo/e'])
  })
  for (const sortBy of ['name', 'smart', 'recent', 'repo', 'manual'] as const) {
    it(`m3 repo · 수동 · sortBy ${sortBy} — 각 레포 안 카드 순서가 그룹 없을 때와 같다`, async () => {
      const view = { sortBy }
      const baseline = await baselineCards({ view })
      const byRepo = new Map(screen().flatMap((row) => (row.kind === 'repo' ? [[row.root, row.cards] as const] : [])))
      await show(<Harness groups={GROUPS} view={view} />)
      for (const row of screen()) if (row.kind === 'repo') expect(row.cards, row.root).toEqual(byRepo.get(row.root))
      expectCardsOnce({ baseline, groups: GROUPS })
    })
  }
  it('m4 Projects 레포 필터로 한 그룹(「묶음」)의 멤버 전부를 뺌 — 그 헤더 없음, 다른 그룹·레포 그대로', async () => {
    const view = { repoFilter: ['/repo/a', '/repo/c', '/repo/e'] }
    const baseline = await baselineCards({ view })
    await show(<Harness groups={GROUPS} view={view} />)
    expect(shape()).toEqual(['/repo/a', '#g2', ' /repo/c', '/repo/e'])
    expectCardsOnce({ baseline, groups: GROUPS })
  })
  it('m5 스위치 필터로 그룹 멤버 카드가 0 — 그 레포 구획이 빠지고, 남은 멤버가 없으면 그룹 헤더도 없음', async () => {
    // 「사이드」(c) 의 카드를 전부 기본 브랜치·detached 로 만든다 → 두 스위치로 0.
    const repos = REPOS.map((item) => (item.root === '/repo/c' ? { ...item, worktrees: [wt({ path: '/repo/c', repo: 'c', branch: 'main', linked: false }), wt({ path: '/repo/c-det', repo: 'c', branch: null })] } : item))
    const view = { hideDefaultBranch: true, hideDetachedHead: true }
    const baseline = await baselineCards({ view, repos })
    await show(<Harness groups={GROUPS} view={view} repos={repos} />)
    expect(shape()).toEqual(['고정됨', '/repo/a', '#g1', ' /repo/b', ' /repo/d', '/repo/e'])
    expect(screenCards()).not.toContain('/repo/a-det')
    const counted = screenCards()
    expect(counted.length).toBe(new Set(counted).size)
    expect([...counted].sort()).toEqual([...baseline].sort())
  })
  it('m6 한 그룹 접힘 — 헤더만(멤버 레포 헤더·카드 없음), 카드 한 번은 접힌 그룹을 원천에서 센다', async () => {
    const baseline = await baselineCards({})
    const groups = { ...GROUPS, collapsed: ['g1'] }
    await show(<Harness groups={groups} />)
    expect(shape()).toEqual(['고정됨', '/repo/a', '#g1(접힘)', '#g2', ' /repo/c', '/repo/e'])
    expect(q('[data-repo="/repo/b"]')).toBeNull()
    expect(q('[data-worktree="/repo/d-x"]')).toBeNull()
    expectCardsOnce({ baseline, groups })
  })
  it('m7 고정 카드의 레포가 접힌 그룹 멤버 — 고정 카드는 고정됨에만 보인다', async () => {
    const groups = { ...GROUPS, collapsed: ['g1'] }
    await show(<Harness groups={groups} />)
    expect(screen()[0]).toEqual({ kind: 'pinned', cards: ['/repo/b-y'] })
    expect([...container.querySelectorAll('[data-worktree="/repo/b-y"]')]).toHaveLength(1)
  })
  it('m8 groupBy none — 「전체」 평면, 그룹 흔적 0(그룹 없는 렌더와 HTML 같음 — B4②)', async () => {
    const view = { groupBy: 'none' as const }
    await show(<Harness groups={null} view={view} key="none-base" />)
    const html = list().innerHTML
    const baseline = screenCards()
    await show(<Harness groups={{ ...GROUPS, collapsed: ['g1'] }} view={view} key="none-groups" />)
    expect(list().innerHTML).toBe(html)
    expect(q('[data-repo-group]')).toBeNull()
    expect(shape()).toEqual(['고정됨', '전체'])
    expect(screenCards()).toEqual(baseline)
  })
  it('m9 두 프로필 — 활성 프로필 그룹만(B8①), 바꾸면 다른 프로필 그룹 헤더·이름 DOM 0', async () => {
    await show(<Harness groups={GROUPS} profile="home" />)
    expect(container.textContent).not.toContain('회사')
    expect(q('[data-repo-group="gw"]')).toBeNull()
    await show(<Harness groups={GROUPS} profile="work" />)
    expect(shape()).toEqual(['#gw', ' /repo/w'])
    expect(q('[data-repo-group="g1"]')).toBeNull()
    expect(container.textContent).not.toContain('묶음')
    expect(container.textContent).not.toContain('사이드')
    await show(<Harness groups={GROUPS} profile="home" />)
    expect(q('[data-repo-group="gw"]')).toBeNull()
    expect(shape()).toContain('#g1')
  })
  it('m10 그룹 0 — 그룹 칸이 없는 렌더와 HTML 같음, 그룹 있는 렌더에서 그룹을 지운 뒤도 같다', async () => {
    await show(<Harness groups={null} key="m10-none" />)
    const html = list().innerHTML
    await show(<Harness groups={EMPTY_REPO_GROUPS} key="m10-empty" />)
    expect(list().innerHTML).toBe(html)
    await show(<Harness groups={GROUPS} key="m10-groups" />)
    expect(list().innerHTML).not.toBe(html)
    for (const id of ['g1', 'g2']) {
      await click(`[data-repo-group-menu-toggle="${id}"]`)
      await click(`[data-repo-group-menu-delete="${id}"]`)
    }
    expect(list().innerHTML).toBe(html)
  })
})

const openRepoMenu = async (repoRoot: string): Promise<HTMLElement> => {
  await click(`[data-repo-menu-toggle="${repoRoot}"]`)
  const menu = q(`[data-repo-menu="${repoRoot}"]`)
  if (menu === null) throw new Error('레포 메뉴 없음')
  return menu
}
const menuItems = (menu: Element): string[] =>
  [...menu.querySelectorAll('.repo-row-menu-item, .repo-row-menu-label')].map((element) => [...element.attributes].map((attr) => attr.name).find((name) => name.startsWith('data-repo-menu-')) ?? '?')

describe('B5 레포 ⋯ 메뉴', () => {
  it('B5①② 묶이지 않은 레포 — 「새 그룹으로」 + 「그룹으로 옮기기」(같은 프로필 그룹, 만든 순서) · 「그룹에서 빼기」 없음 · B5⑤ 기존 항목 상대 순서 그대로', async () => {
    await show(<Harness groups={GROUPS} />)
    const menu = await openRepoMenu('/repo/a')
    expect(menuItems(menu)).toEqual([
      'data-repo-menu-create-worktree',
      'data-repo-menu-reveal',
      'data-repo-menu-group-new',
      'data-repo-menu-group-move-label',
      'data-repo-menu-group-move',
      'data-repo-menu-group-move',
      'data-repo-menu-remove',
    ])
    expect([...menu.querySelectorAll('[data-repo-menu-group-move]')].map((element) => [element.getAttribute('data-repo-menu-group-move'), element.textContent])).toEqual([
      ['g1', '→묶음'],
      ['g2', '→사이드'],
    ])
  })
  it('B5②③ 묶인 레포 — 하위 목록에 지금 그룹 제외 · 「그룹에서 빼기」 있음', async () => {
    await show(<Harness groups={GROUPS} />)
    const menu = await openRepoMenu('/repo/b')
    expect([...menu.querySelectorAll('[data-repo-menu-group-move]')].map((element) => element.getAttribute('data-repo-menu-group-move'))).toEqual(['g2'])
    expect(menu.querySelector('[data-repo-menu-group-leave]')).not.toBeNull()
  })
  it('B5② 같은 프로필에 다른 그룹이 없으면 「그룹으로 옮기기」 없음 · 그룹 0 이면 「새 그룹으로」 만', async () => {
    await show(<Harness groups={{ ...GROUPS, groups: GROUPS.groups.filter((group) => group.id !== 'g2'), members: { '/repo/b': 'g1', '/repo/d': 'g1', '/repo/w': 'gw' } }} />)
    const menu = await openRepoMenu('/repo/b')
    expect(menu.querySelector('[data-repo-menu-group-move-label]')).toBeNull()
    expect(menu.querySelector('[data-repo-menu-group-leave]')).not.toBeNull()
    await show(<Harness groups={null} key="no-groups" />)
    const plain = await openRepoMenu('/repo/a')
    expect(menuItems(plain)).toEqual(['data-repo-menu-create-worktree', 'data-repo-menu-reveal', 'data-repo-menu-group-new', 'data-repo-menu-remove'])
  })
  it('B5④ 「그룹으로 옮기기」·「그룹에서 빼기」 — 고르면 메뉴가 닫히고 사이드바가 바로 바뀐다', async () => {
    await show(<Harness groups={GROUPS} />)
    await openRepoMenu('/repo/a')
    await click('[data-repo-menu-group-move="g2"]')
    expect(q('[data-repo-menu="/repo/a"]')).toBeNull()
    // 「사이드」 의 첫 멤버가 a 가 되어 그룹이 a 의 수동 순서 자리로 선다(해석 I-d — 그룹 자리 = 첫 멤버 자리).
    expect(shape()).toEqual(['고정됨', '#g2', ' /repo/a', ' /repo/c', '#g1', ' /repo/b', ' /repo/d', '/repo/e'])
    await openRepoMenu('/repo/c')
    await click('[data-repo-menu-group-leave="/repo/c"]')
    expect(q('[data-repo-menu="/repo/c"]')).toBeNull()
    expect(shape()).toEqual(['고정됨', '#g2', ' /repo/a', '#g1', ' /repo/b', ' /repo/d', '/repo/c', '/repo/e'])
  })
  it('B5④ 「새 그룹으로」 — 메뉴가 닫히고 그 레포 앞에 이름 입력(기본 이름), Enter 로 만들면 바로 그룹 헤더', async () => {
    await show(<Harness groups={GROUPS} />)
    await openRepoMenu('/repo/e')
    await click('[data-repo-menu-group-new="/repo/e"]')
    expect(q('[data-repo-menu="/repo/e"]')).toBeNull()
    const input = q('[data-repo-group-draft="/repo/e"] [data-repo-group-name-input]')
    if (!(input instanceof HTMLInputElement)) throw new Error('입력 없음')
    expect(input.value).toBe('e 그룹')
    await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    expect(q('[data-repo-group-draft]')).toBeNull()
    expect(shape().slice(-2)).toEqual([expect.stringMatching(/^#/), ' /repo/e'])
    expect(screen().filter((row) => row.kind === 'group').map((row) => (row.kind === 'group' ? row.name : ''))).toEqual(['묶음', '사이드', 'e 그룹'])
  })
})

/** React 가 보는 입력값 바꾸기(제어 입력). */
async function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const nameInput = (): HTMLInputElement => {
  const element = q('[data-repo-group-name-input]')
  if (!(element instanceof HTMLInputElement)) throw new Error('이름 입력 없음')
  return element
}
const keyOn = async (target: Element, init: KeyboardEventInit): Promise<KeyboardEvent> => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  await act(async () => target.dispatchEvent(event))
  return event
}

describe('B6 그룹 헤더 ⋯ 메뉴·이름 입력', () => {
  it('B6① 헤더 = 이름 + 멤버 레포 수 + 접힘 화살표 + ⋯', async () => {
    await show(<Harness groups={GROUPS} />)
    const head = q('[data-repo-group="g1"]')
    expect(head?.querySelector('[data-repo-group-name]')?.textContent).toBe('묶음')
    expect(head?.querySelector('[data-repo-group-count]')?.textContent).toBe('2')
    expect(head?.querySelector('.repo-group-caret')).not.toBeNull()
    expect(head?.querySelector('[data-repo-group-menu-toggle]')).not.toBeNull()
  })
  it('B6② ⋯ = 「이름 바꾸기」·「그룹 삭제」 — 삭제는 확인 없이 바로(멤버는 묶이지 않은 레포)', async () => {
    await show(<Harness groups={GROUPS} />)
    await click('[data-repo-group-menu-toggle="g1"]')
    const menu = q('[data-repo-group-menu="g1"]')
    expect([...(menu?.querySelectorAll('.repo-row-menu-item') ?? [])].map((element) => element.textContent)).toEqual(['✎이름 바꾸기', '−그룹 삭제'])
    await click('[data-repo-group-menu-delete="g1"]')
    expect(q('[data-repo-group-menu="g1"]')).toBeNull()
    expect(shape()).toEqual(['고정됨', '/repo/a', '/repo/b', '#g2', ' /repo/c', '/repo/d', '/repo/e'])
  })
  it('B6② 메뉴 하나 규칙 · Esc · 바깥 누름 닫힘', async () => {
    await show(<Harness groups={GROUPS} />)
    await click('[data-repo-group-menu-toggle="g1"]')
    await openRepoMenu('/repo/a')
    expect(q('[data-repo-group-menu="g1"]')).toBeNull()
    await click('[data-repo-group-menu-toggle="g1"]')
    expect(q('[data-repo-menu="/repo/a"]')).toBeNull()
    await keyOn(document.body, { key: 'Escape' })
    expect(q('[data-repo-group-menu="g1"]')).toBeNull()
    await click('[data-repo-group-menu-toggle="g1"]')
    await act(async () => document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })))
    expect(q('[data-repo-group-menu="g1"]')).toBeNull()
  })
  it('B6③ 이름 바꾸기 — Enter 확정 · Esc 취소(변화 0) · 거절이면 이유 표시·입력 유지', async () => {
    await show(<Harness groups={GROUPS} />)
    const writes = (): number => setUiPrefsPatches().length
    await click('[data-repo-group-menu-toggle="g1"]')
    await click('[data-repo-group-menu-rename="g1"]')
    expect(document.activeElement).toBe(nameInput())
    await typeInto(nameInput(), '다른 이름')
    const before = writes()
    await keyOn(nameInput(), { key: 'Escape' })
    expect(q('[data-repo-group-name-input]')).toBeNull()
    expect(q('[data-repo-group-name="g1"]')?.textContent).toBe('묶음')
    expect(writes()).toBe(before)
    await click('[data-repo-group-menu-toggle="g1"]')
    await click('[data-repo-group-menu-rename="g1"]')
    await typeInto(nameInput(), ' 사이드 ')
    await keyOn(nameInput(), { key: 'Enter' })
    expect(q('[data-repo-group-name-error]')?.textContent).toBe('같은 이름의 그룹이 이미 있습니다')
    expect(nameInput().value).toBe(' 사이드 ')
    expect(writes()).toBe(before)
    await typeInto(nameInput(), ' 개인 묶음 ')
    await keyOn(nameInput(), { key: 'Enter' })
    expect(q('[data-repo-group-name-input]')).toBeNull()
    expect(q('[data-repo-group-name="g1"]')?.textContent).toBe('개인 묶음')
    expect(setUiPrefsPatches().at(-1)?.repoGroupList?.find((group) => group.id === 'g1')?.name).toBe('개인 묶음')
  })
  it('B6③ 새 그룹 이름 — Esc 는 만들지 않음(변화 0) · 거절이면 이유·입력 유지', async () => {
    await show(<Harness groups={GROUPS} />)
    const before = setUiPrefsPatches().length
    await openRepoMenu('/repo/a')
    await click('[data-repo-menu-group-new="/repo/a"]')
    await keyOn(nameInput(), { key: 'Escape' })
    expect(q('[data-repo-group-draft]')).toBeNull()
    expect(setUiPrefsPatches().length).toBe(before)
    expect(shape()).toEqual(['고정됨', '/repo/a', '#g1', ' /repo/b', ' /repo/d', '#g2', ' /repo/c', '/repo/e'])
    await openRepoMenu('/repo/a')
    await click('[data-repo-menu-group-new="/repo/a"]')
    await typeInto(nameInput(), '묶음')
    await keyOn(nameInput(), { key: 'Enter' })
    expect(q('[data-repo-group-name-error]')?.textContent).toBe('같은 이름의 그룹이 이미 있습니다')
    expect(q('[data-repo-group-draft="/repo/a"]')).not.toBeNull()
    expect(setUiPrefsPatches().length).toBe(before)
  })
  it('R1-grok-4 포커스를 잃으면 취소 — 새 그룹 초안·이름 바꾸기 둘 다 값을 고친 뒤 blur → 변화 0(저장·화면)', async () => {
    await show(<Harness groups={GROUPS} />)
    const before = setUiPrefsPatches().length
    const shown = shape()
    await openRepoMenu('/repo/a')
    await click('[data-repo-menu-group-new="/repo/a"]')
    expect(document.activeElement).toBe(nameInput())
    await typeInto(nameInput(), '고친 새 이름')
    await act(async () => nameInput().blur())
    expect(q('[data-repo-group-draft]')).toBeNull()
    expect(shape()).toEqual(shown)
    await click('[data-repo-group-menu-toggle="g1"]')
    await click('[data-repo-group-menu-rename="g1"]')
    expect(document.activeElement).toBe(nameInput())
    await typeInto(nameInput(), '고친 이름')
    await act(async () => nameInput().blur())
    expect(q('[data-repo-group-name-input]')).toBeNull()
    expect(q('[data-repo-group-name="g1"]')?.textContent).toBe('묶음')
    expect(shape()).toEqual(shown)
    expect(setUiPrefsPatches().length).toBe(before)
  })
  it('R2-claude-4 초안을 연 채 (i) groupBy none → repo (ii) 대상 레포가 상태에서 사라졌다 돌아옴 — 초안 줄이 되살아나지 않는다', async () => {
    await show(<Harness groups={GROUPS} />)
    await openRepoMenu('/repo/a')
    await click('[data-repo-menu-group-new="/repo/a"]')
    expect(q('[data-repo-group-draft="/repo/a"]')).not.toBeNull()
    await act(async () => observed?.setView({ ...(observed?.view ?? DEFAULT_SIDEBAR_VIEW), groupBy: 'none' }))
    expect(q('[data-repo-group-draft]')).toBeNull()
    await act(async () => observed?.setView({ ...(observed?.view ?? DEFAULT_SIDEBAR_VIEW), groupBy: 'repo' }))
    expect(q('[data-repo="/repo/a"]')).not.toBeNull()
    expect(q('[data-repo-group-draft]')).toBeNull()
    await openRepoMenu('/repo/a')
    await click('[data-repo-menu-group-new="/repo/a"]')
    expect(q('[data-repo-group-draft="/repo/a"]')).not.toBeNull()
    await show(<Harness groups={GROUPS} repos={REPOS.filter((item) => item.root !== '/repo/a')} />)
    expect(q('[data-repo-group-draft]')).toBeNull()
    await show(<Harness groups={GROUPS} repos={REPOS} />)
    expect(q('[data-repo="/repo/a"]')).not.toBeNull()
    expect(q('[data-repo-group-draft]')).toBeNull()
    expect(shape()).toEqual(['고정됨', '/repo/a', '#g1', ' /repo/b', ' /repo/d', '#g2', ' /repo/c', '/repo/e'])
  })
  it('R1-claude-3 유일한 멤버인 레포의 「새 그룹으로」 — 기본 이름은 곧 없어질 옛 그룹 이름과 같을 수 있고, 같은 이름 입력도 받는다', async () => {
    const sole: RepoGroupStore = { ...GROUPS, groups: GROUPS.groups.map((group) => (group.id === 'g2' ? { ...group, name: 'c 그룹' } : group)) }
    await show(<Harness groups={sole} />)
    await openRepoMenu('/repo/c')
    await click('[data-repo-menu-group-new="/repo/c"]')
    expect(nameInput().value).toBe('c 그룹')
    await keyOn(nameInput(), { key: 'Enter' })
    expect(q('[data-repo-group-name-error]')).toBeNull()
    expect(q('[data-repo-group-draft]')).toBeNull()
    expect(q('[data-repo-group="g2"]')).toBeNull()
    expect(screen().filter((row) => row.kind === 'group').map((row) => (row.kind === 'group' ? row.name : ''))).toEqual(['묶음', 'c 그룹'])
  })
})

// B6④ 키 표는 `RepoGroupRow.keys.test.mjs`(실제 `useKeybindings` 와 같이 띄운다).

describe('B7 접힘', () => {
  it('B7① 그룹 헤더를 누르면 접힌다(헤더만 남음) · B7② 멤버 레포의 자기 접힘은 따로 남아 펼치면 돌아온다 · collapsedRepos 를 안 쓴다', async () => {
    await show(<Harness groups={GROUPS} collapsedRepos={['/repo/b']} />)
    expect(screen().find((row) => row.kind === 'repo' && row.root === '/repo/b')).toEqual({ kind: 'repo', root: '/repo/b', member: true, cards: [] })
    await click('[data-repo-group-toggle="g1"]')
    expect(shape()).toEqual(['고정됨', '/repo/a', '#g1(접힘)', '#g2', ' /repo/c', '/repo/e'])
    expect(observed?.collapsedRepos.has('/repo/b')).toBe(true)
    await click('[data-repo-group-toggle="g1"]')
    expect(screen().find((row) => row.kind === 'repo' && row.root === '/repo/b')).toEqual({ kind: 'repo', root: '/repo/b', member: true, cards: [] })
    expect(screen().find((row) => row.kind === 'repo' && row.root === '/repo/d')?.kind === 'repo' ? 'ok' : '').toBe('ok')
    expect(setUiPrefsPatches().every((patch) => !('collapsedRepos' in patch))).toBe(true)
  })
  it('B7③ 재기동 모사 — 저장된 그룹 칸으로 다시 띄우면 접힘이 남는다', async () => {
    await show(<Harness groups={GROUPS} key="first" />)
    await click('[data-repo-group-toggle="g2"]')
    const last = setUiPrefsPatches().at(-1)
    expect(last?.collapsedRepoGroups).toEqual(['g2'])
    await act(async () => root.unmount())
    root = createRoot(container)
    const saved: RepoGroupStore = { groups: last?.repoGroupList ?? [], members: last?.repoGroupMembers ?? {}, collapsed: last?.collapsedRepoGroups ?? [] }
    await show(<Harness groups={saved} key="second" />)
    expect(shape()).toEqual(['고정됨', '/repo/a', '#g1', ' /repo/b', ' /repo/d', '#g2(접힘)', '/repo/e'])
  })
  it('B7⑤ 그룹 접힘은 프로필 전환·이름 바꾸기 너머 유지, 그룹이 없어지면 그 접힘 값도 지운다', async () => {
    // 한 하니스(같은 그룹 훅·같은 저장)에서 사용자가 접은 뒤 **프로필만** 바꿨다 돌아온다 — 그룹 칸은 마운트 때 한 번만 읽고 다시 넣지 않는다(R2-grok-3).
    await show(<Harness groups={GROUPS} profile="home" />)
    await click('[data-repo-group-toggle="g1"]')
    expect(shape()).toContain('#g1(접힘)')
    await show(<Harness groups={GROUPS} profile="work" />)
    expect(shape()).not.toContain('#g1(접힘)')
    expect(shape()).toContain('#gw')
    await show(<Harness groups={GROUPS} profile="home" />)
    expect(shape()).toContain('#g1(접힘)')
    expect(setUiPrefsPatches().at(-1)?.collapsedRepoGroups).toEqual(['g1'])
    await click('[data-repo-group-menu-toggle="g1"]')
    await click('[data-repo-group-menu-rename="g1"]')
    await typeInto(nameInput(), '새 이름')
    await keyOn(nameInput(), { key: 'Enter' })
    expect(shape()).toContain('#g1(접힘)')
    await click('[data-repo-group-menu-toggle="g1"]')
    await click('[data-repo-group-menu-delete="g1"]')
    expect(setUiPrefsPatches().at(-1)?.collapsedRepoGroups).toEqual([])
  })

  // B7④ 레포 접힘을 푸는 기존 자리 전부(raw/claude/collapse-sites.md) — `Sidebar` `reveal` 의 네 입구. 대상 카드가 접힌 그룹 안이면 그룹 접힘도 푼다.
  const collapsed = { ...GROUPS, collapsed: ['g1'] }
  const expandedAfter = (): void => {
    expect(shape()).toContain('#g1')
    expect(shape()).not.toContain('#g1(접힘)')
    expect(q('[data-worktree="/repo/d-x"]')).not.toBeNull()
    expect(setUiPrefsPatches().at(-1)?.collapsedRepoGroups).toEqual([])
  }
  it('B7④-1 밖에서 온 드러내기 요청(⌘⌥R · 상위 열기 — `cards.revealRequest`)', async () => {
    await show(<Harness groups={collapsed} collapsedRepos={['/repo/d']} />)
    await show(<Harness groups={collapsed} collapsedRepos={['/repo/d']} revealRequest={{ path: '/repo/d-x', rename: false, seq: 1 }} />)
    expandedAfter()
  })
  it('B7④-2 하단 「활성 워크스페이스 보기」(활성 카드가 접힌 그룹 안)', async () => {
    await show(<Harness groups={collapsed} active="/repo/d-x" />)
    expect(q('[data-worktree="/repo/d-x"]')).toBeNull()
    await click('[data-reveal-active]')
    expandedAfter()
  })
  it('B7④-3 카드 메뉴 「상위 워크트리 열기」(부모가 접힌 그룹 안)', async () => {
    const repos = REPOS.map((item) => (item.root === '/repo/a' ? { ...item, worktrees: [...item.worktrees, wt({ path: '/repo/a-child', repo: 'a', branch: 'child', parentPath: '/repo/a-x' })] } : item))
    // 부모(/repo/d-x)는 다른 레포라 「상위 열기」 대상이 아니다 — 같은 레포 부모가 접힌 그룹 안이도록 a 를 「묶음」 에 넣는다.
    const groups = { ...collapsed, members: { ...collapsed.members, '/repo/e': 'g1' } }
    const repos2 = repos.map((item) => (item.root === '/repo/e' ? { ...item, worktrees: [...item.worktrees, wt({ path: '/repo/e-child', repo: 'e', branch: 'echild', parentPath: '/repo/e-x' })] } : item))
    await show(<Harness groups={groups} repos={repos2} pinned={['/repo/e-child']} />)
    expect(q('[data-worktree="/repo/e-x"]')).toBeNull()
    const card = q('[data-worktree="/repo/e-child"]')
    if (card === null) throw new Error('카드 없음')
    await act(async () => card.querySelector('[data-worktree-card-surface]')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 5, clientY: 5 })))
    await click('[data-menu-action="open-parent"]')
    expect(shape()).not.toContain('#g1(접힘)')
    expect(q('[data-worktree="/repo/e-x"]')).not.toBeNull()
  })
  it('B7④-4 필터에 가려진 카드 — 「필터 지우기」 뒤 다시 드러낼 때(`revealAfterFilters`)', async () => {
    await show(<Harness groups={collapsed} view={{ repoFilter: ['/repo/a'] }} />)
    await show(<Harness groups={collapsed} view={{ repoFilter: ['/repo/a'] }} revealRequest={{ path: '/repo/d-x', rename: false, seq: 1 }} />)
    await click('[data-reveal-clear-filters]')
    expandedAfter()
  })
  it('B7④ 양성 대조 — 펼친 그룹 안 카드 드러내기는 그룹 접힘을 쓰지 않는다', async () => {
    await show(<Harness groups={GROUPS} />)
    const before = setUiPrefsPatches().length
    await show(<Harness groups={GROUPS} revealRequest={{ path: '/repo/d-x', rename: false, seq: 1 }} />)
    expect(setUiPrefsPatches().length).toBe(before)
  })
})

describe('B10 수동 순서 드래그(repo 모드 + 프로젝트 순서 수동)', () => {
  /** 측정이 보는 키 — 실제 측정 선택자(`:scope > [data-repo]`). */
  const measuredKeys = (): string[] => [...list().querySelectorAll(':scope > [data-repo]')].map((element) => element.getAttribute('data-repo') ?? '')
  const dragInput = (): DragInput => {
    if (drag.input === null) throw new Error('useSidebarReorder 가 불리지 않았다')
    return drag.input
  }
  /** 끌기 — 측정 키·잰 자리(제한 전)로 놓는다. 제한 뒤 자리를 돌려준다. */
  const dropRepo = async (rootKey: string, slot: number): Promise<number> => {
    const keys = measuredKeys()
    const limited = dragInput().limitRepoSlot?.({ keys, root: rootKey, slot }) ?? slot
    await act(async () => dragInput().onCommit({ source: { kind: 'repo', root: rootKey }, keys, slot: limited }))
    return limited
  }
  it('측정 키에 그룹 헤더 키가 들고 멤버 레포 행도 목록 직계 자식이다', async () => {
    await show(<Harness groups={GROUPS} pinned={[]} />)
    expect(measuredKeys()).toEqual(['/repo/a', '*repo-group:g1', '/repo/b', '/repo/d', '*repo-group:g2', '/repo/c', '/repo/e'])
  })
  it('B10① 묶인 레포는 같은 그룹 멤버 사이에만, 소속 그대로 · B10③ 놓은 뒤 화면 = 저장 순서로 다시 계산한 화면', async () => {
    await show(<Harness groups={GROUPS} pinned={[]} />)
    // d 를 맨 위(경계 0)로 끌어도 「묶음」 헤더 뒤로 잘린다.
    expect(await dropRepo('/repo/d', 0)).toBe(2)
    expect(shape()).toEqual(['/repo/a', '#g1', ' /repo/d', ' /repo/b', '#g2', ' /repo/c', '/repo/e'])
    expect(observed?.order.repos).toEqual(['/repo/a', '/repo/d', '/repo/b', '/repo/c', '/repo/e', '/repo/w'])
    // 맨 아래로 끌어도 멤버 끝까지만.
    expect(await dropRepo('/repo/d', 7)).toBe(4)
    expect(shape()).toEqual(['/repo/a', '#g1', ' /repo/b', ' /repo/d', '#g2', ' /repo/c', '/repo/e'])
    expect(setUiPrefsPatches().every((patch) => !('repoGroupMembers' in patch))).toBe(true)
  })
  it('B10② 묶이지 않은 레포는 최상위 칸 사이에만 — 그룹 안 경계는 덩어리 끝으로 · B10③', async () => {
    await show(<Harness groups={GROUPS} pinned={[]} />)
    // e 를 「묶음」 b·d 사이(경계 3)에 놓으면 「묶음」 뒤(경계 4)로.
    expect(await dropRepo('/repo/e', 3)).toBe(4)
    expect(shape()).toEqual(['/repo/a', '#g1', ' /repo/b', ' /repo/d', '/repo/e', '#g2', ' /repo/c'])
    // a 를 「묶음」 헤더와 b 사이(경계 2)에 놓으면 헤더 앞(경계 1 — 제자리)으로.
    expect(await dropRepo('/repo/a', 2)).toBe(1)
    expect(shape()).toEqual(['/repo/a', '#g1', ' /repo/b', ' /repo/d', '/repo/e', '#g2', ' /repo/c'])
    // a 를 맨 아래로.
    await dropRepo('/repo/a', 7)
    expect(shape()).toEqual(['#g1', ' /repo/b', ' /repo/d', '/repo/e', '#g2', ' /repo/c', '/repo/a'])
  })
  it('B10② 접힌 그룹도 최상위 한 칸 — 그 앞뒤로 놓은 자리가 그대로 보인다(멤버가 뒤로 튀지 않음)', async () => {
    await show(<Harness groups={{ ...GROUPS, collapsed: ['g1'] }} pinned={[]} />)
    expect(measuredKeys()).toEqual(['/repo/a', '*repo-group:g1', '*repo-group:g2', '/repo/c', '/repo/e'])
    // e 를 접힌 「묶음」 바로 뒤(경계 2)로.
    await dropRepo('/repo/e', 2)
    expect(shape()).toEqual(['/repo/a', '#g1(접힘)', '/repo/e', '#g2', ' /repo/c'])
    expect(observed?.order.repos).toEqual(['/repo/a', '/repo/b', '/repo/d', '/repo/e', '/repo/c', '/repo/w'])
    // a 를 접힌 「묶음」 뒤로.
    await dropRepo('/repo/a', 2)
    expect(shape()).toEqual(['#g1(접힘)', '/repo/a', '/repo/e', '#g2', ' /repo/c'])
  })
  it('B10④ 그룹 헤더는 끌기 대상이 아니다 — 헤더 mousedown 이 끌기를 시작하지 않고 누르면 접힘만', async () => {
    await show(<Harness groups={GROUPS} pinned={[]} />)
    const head = q('[data-repo-group-toggle="g1"]')
    expect(head?.getAttribute('data-repo-toggle')).toBeNull()
    await click('[data-repo-group-toggle="g1"]')
    expect(shape()).toContain('#g1(접힘)')
    expect(observed?.order.repos).toEqual(ROOTS)
  })
  it('B10⑥ 그룹이 없으면 제한·펴기가 없다(측정 키 = 레포만, 경계 그대로)', async () => {
    await show(<Harness groups={null} pinned={[]} />)
    const keys = measuredKeys()
    expect(keys).toEqual(['/repo/a', '/repo/b', '/repo/c', '/repo/d', '/repo/e'])
    for (const rootKey of keys) for (let slot = 0; slot <= keys.length; slot++) expect(dragInput().limitRepoSlot?.({ keys, root: rootKey, slot }) ?? slot).toBe(slot)
    // 놓기도 base 와 같다 — c 를 맨 위로.
    await act(async () => dragInput().onCommit({ source: { kind: 'repo', root: '/repo/c' }, keys, slot: 0 }))
    expect(observed?.order.repos).toEqual(['/repo/c', '/repo/a', '/repo/b', '/repo/d', '/repo/e', '/repo/w'])
  })
})

describe('B13 부수 효과 0 — 그룹 조작 전부가 setUiPrefs 말고 아무 IPC·lifecycle 도 부르지 않는다', () => {
  it('만들기·옮기기·빼기·이름·삭제·접기', async () => {
    await show(<Harness groups={GROUPS} active="/repo/a-x" />)
    const selectedBefore = q('[data-worktree-card-active]')?.closest('[data-worktree]')?.getAttribute('data-worktree') ?? null
    corralCalls = []
    lifecycleCalls = []
    await openRepoMenu('/repo/e')
    await click('[data-repo-menu-group-new="/repo/e"]')
    await keyOn(nameInput(), { key: 'Enter' })
    await openRepoMenu('/repo/a')
    await click('[data-repo-menu-group-move="g1"]')
    await openRepoMenu('/repo/b')
    await click('[data-repo-menu-group-leave="/repo/b"]')
    await click('[data-repo-group-menu-toggle="g2"]')
    await click('[data-repo-group-menu-rename="g2"]')
    await typeInto(nameInput(), '사이드 2')
    await keyOn(nameInput(), { key: 'Enter' })
    await click('[data-repo-group-toggle="g1"]')
    await click('[data-repo-group-toggle="g1"]')
    await click('[data-repo-group-menu-toggle="g2"]')
    await click('[data-repo-group-menu-delete="g2"]')
    expect(corralCalls.map((call) => call.name).filter((name) => name !== 'setUiPrefs')).toEqual([])
    expect(lifecycleCalls).toEqual([])
    // B11② — 보낸 patch 에 폰이 읽는 칸·레포 접힘이 없다.
    const keys = new Set(setUiPrefsPatches().flatMap((patch) => Object.keys(patch)))
    expect([...keys].sort()).toEqual(['collapsedRepoGroups', 'repoGroupList', 'repoGroupMembers'])
    expect(setUiPrefsPatches().length).toBeGreaterThanOrEqual(7)
    const selectedAfter = q('[data-worktree-card-active]')?.closest('[data-worktree]')?.getAttribute('data-worktree') ?? null
    expect(selectedAfter).toBe(selectedBefore)
  })
})
