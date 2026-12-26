// @vitest-environment happy-dom
// CORR-60 — 개인 에이전트 지정·그룹 배치. 실제 Sidebar·PersonalAgentSection·AgentBlockList·AgentRowMenu 와 실제 훅(useUserProfileAgents·useRepoGroups)을
// App 과 같은 방식으로 이어 띄우고 화면(DOM)과 원천(`window.corral` 호출 기록)으로 단언한다.
// A5 배치 표(칸 1~8) · A6 에이전트 메뉴(①~④·⑥) · A4 렌더(③ 이유 줄·조작 뒤 화면). 경로·이름은 지어낸 값.
//
// fixture(A5): 활성 프로필 「회사」 — 레포 a·b·c(그룹 「묶음」 = 레포 a + 에이전트 gx, 그룹 「에이전트만」 = 에이전트 gy), 묶이지 않은 레포 b·c,
// 「회사」 지정 그룹 밖 에이전트 wf, 지정 없는 에이전트 = 기본(default). 「개인」 프로필엔 레포 h 하나.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { act, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyAgentState } from '../../../shared/agent-state.js'
import { DEFAULT_SIDEBAR_VIEW, type SidebarView } from '../../../shared/sidebar-view.js'
import { EMPTY_SESSION_DIGEST, type AgentHomeRow, type RepoRow, type UiPrefs, type WorktreeRow } from '../../../shared/types.js'
import { repoGroupStoreToPrefs, type RepoGroupStore } from '../../../shared/repo-groups.js'
import { isRepoVisible, normalizeUserProfiles, type UserProfileStore } from '../../../shared/user-profiles.js'
import { useManualOrder } from '../hooks/useManualOrder.js'
import { useRepoGroups } from '../hooks/useRepoGroups.js'
import { useUserProfileAgents } from '../hooks/useUserProfileAgents.js'
import type { UnreadView } from '../hooks/useUnread.js'
import type { LifecycleActions } from '../lifecycle-types.js'
import { agentMenuGroups } from './AgentRowMenu.js'
import { AgentBlockList, PersonalAgentSection, useAgentArchive, type AgentBlockInput } from './PersonalAgentSection.js'
import { Sidebar } from './Sidebar.js'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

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
const GIT = { branch: 'main', upstream: null, ahead: null, behind: null, staged: 0, unstaged: 0, untracked: 0, conflicted: 0, dirty: false, error: null }
function wt(input: { path: string; repo: string; branch: string; linked: boolean; at: number }): WorktreeRow {
  return {
    path: input.path,
    parentPath: null,
    branch: input.branch,
    isLinked: input.linked,
    head: null,
    repoName: input.repo,
    openWorkspaceId: `w-${input.path}`,
    workspace: {
      workspaceId: `w-${input.path}`,
      label: '',
      number: 1,
      agentStatus: 'idle',
      focused: false,
      tabs: [
        {
          tabId: `t-${input.path}`,
          workspaceId: `w-${input.path}`,
          label: '',
          number: 1,
          order: 0,
          agentStatus: 'idle',
          focused: false,
          digest: EMPTY_SESSION_DIGEST,
          panes: [{ paneId: `p-${input.path}`, tabId: `t-${input.path}`, workspaceId: `w-${input.path}`, title: '', agent: 'claude', agentStatus: 'idle', agentState: { ...emptyAgentState(input.at), observedVia: 'event' }, cwd: null, focused: false, agentSession: null, digest: { ...EMPTY_SESSION_DIGEST, lastActivityAt: input.at } }],
        },
      ],
    },
    gitStatus: { ...GIT, branch: input.branch },
    displayName: null,
    comment: null,
  }
}
/** 활동 시각 — 최근 순서 c(300) > a(200) > b(100). */
const AT: Record<string, number> = { a: 200, b: 100, c: 300, h: 50 }
function repo(name: string): RepoRow {
  const root = `/repo/${name}`
  return { root, name, error: null, worktrees: [wt({ path: root, repo: name, branch: 'main', linked: false, at: AT[name] ?? 0 })] }
}
const REPOS = [repo('a'), repo('b'), repo('c'), repo('h')]
const ROOTS = REPOS.map((item) => item.root)

function agentRow(agentId: string): AgentHomeRow {
  const home = `/agents/${agentId}`
  const workspaceId = `wa-${agentId}`
  return {
    agentId,
    name: agentId === 'default' ? null : agentId,
    home,
    tool: { kind: 'ok', tool: 'claude' },
    workspace: {
      workspaceId, label: agentId, number: 9, agentStatus: 'idle', focused: false,
      tabs: [{ tabId: `t-${agentId}`, workspaceId, label: '', number: 1, order: 0, agentStatus: 'idle', focused: false, digest: EMPTY_SESSION_DIGEST, panes: [{ paneId: `p-${agentId}`, tabId: `t-${agentId}`, workspaceId, title: `대화 ${agentId}`, agent: 'claude', agentStatus: 'idle', agentState: emptyAgentState(0), cwd: home, focused: false, agentSession: null, digest: EMPTY_SESSION_DIGEST }] }],
    },
  }
}
const AGENTS = ['default', 'gx', 'gy', 'wf'].map(agentRow)

const PROFILE_PREFS = {
  userProfiles: [{ id: 'home', name: '개인' }, { id: 'work', name: '회사' }],
  activeUserProfileId: 'work',
  userProfileRepos: { '/repo/a': 'work', '/repo/b': 'work', '/repo/c': 'work', '/repo/h': 'home' },
}
const GROUPS: RepoGroupStore = { groups: [{ id: 'g1', profileId: 'work', name: '묶음' }, { id: 'g2', profileId: 'work', name: '에이전트만' }], members: { '/repo/a': 'g1' }, collapsed: [] }
const AGENT_PREFS = { userProfileAgents: { gx: 'work', gy: 'work', wf: 'work' }, repoGroupAgents: { gx: 'g1', gy: 'g2' } }

let corralCalls: { name: string; args: unknown[] }[] = []
const setUiPrefsPatches = (): Partial<UiPrefs>[] => corralCalls.filter((call) => call.name === 'setUiPrefs').map((call) => call.args[0] ?? {}).filter(isPatch)
function isPatch(value: unknown): value is Partial<UiPrefs> {
  return typeof value === 'object' && value !== null
}

type HarnessProps = {
  view?: Partial<SidebarView>
  profile?: string
  /** 프로필 귀속 덮어쓰기(칸 7 — 「회사」 레포 0). */
  repoOwners?: Record<string, string>
  groups?: RepoGroupStore
  agentPrefs?: { userProfileAgents?: Record<string, string>; repoGroupAgents?: Record<string, string> }
  collapsedGroups?: string[]
  /** 에이전트 목록 덮어쓰기(D9 대가 — 저장엔 소속이 있는데 목록에서 사라진 에이전트). */
  agentRows?: AgentHomeRow[]
}

function Harness(props: HarnessProps): React.JSX.Element {
  const [view, setView] = useState<SidebarView>({ ...DEFAULT_SIDEBAR_VIEW, groupBy: 'repo', sortBy: 'manual', projectOrderBy: 'manual', ...props.view })
  useEffect(() => setView({ ...DEFAULT_SIDEBAR_VIEW, groupBy: 'repo', sortBy: 'manual', projectOrderBy: 'manual', ...props.view }), [JSON.stringify(props.view)])
  const manual = useManualOrder({ repos: REPOS, registry: { roots: ROOTS, generation: 1 } })
  useEffect(() => manual.hydrate({ manualRepoOrder: ROOTS, manualWorktreeOrder: {}, manualFlatOrder: [] }), [])
  const prefsKey = JSON.stringify([props.profile, props.repoOwners])
  const [stable] = useState(() => new Map<string, UserProfileStore>())
  if (!stable.has(prefsKey))
    stable.set(prefsKey, normalizeUserProfiles({ prefs: { ...PROFILE_PREFS, activeUserProfileId: props.profile ?? 'work', userProfileRepos: props.repoOwners ?? PROFILE_PREFS.userProfileRepos }, newId: () => 'never' }))
  const profiles = stable.get(prefsKey) ?? normalizeUserProfiles({ prefs: null, newId: () => 'never' })
  const agents = useUserProfileAgents({ store: profiles })
  const groups = useRepoGroups({ profiles, agentOwners: agents.agents })
  useEffect(() => {
    const prefs = { ...repoGroupStoreToPrefs({ ...(props.groups ?? GROUPS), collapsed: props.collapsedGroups ?? [] }), ...(props.agentPrefs ?? AGENT_PREFS) }
    groups.hydrate({ groups: prefs, profilesRead: true })
    agents.hydrate(prefs)
  }, [])
  const archive = useAgentArchive({ onArchive: async (agentId) => ({ kind: 'archived', agentId, archivedTo: `/agents/.archive/${agentId}` }) })
  const menuOf: AgentBlockInput['menuOf'] = (agent) => {
    if (agents.agents === null) return undefined
    const ownerId = agents.ownerOf(agent.agentId)
    return {
      profiles: profiles.profiles,
      ownerId,
      groups: agentMenuGroups({ store: groups.store, agentMembers: groups.agentMembers, agentId: agent.agentId, ownerId }),
      onAssign: (to) => agents.assign({ agentId: agent.agentId, to }),
      onMoveToGroup: (groupId) => void groups.moveAgentTo({ agentId: agent.agentId, groupId }),
      onRemoveFromGroup: () => groups.removeAgentFrom(agent.agentId),
    }
  }
  const rows = props.agentRows ?? AGENTS
  const input: AgentBlockInput = { agents: rows, retained: [], activeTabId: null, openingAgentId: null, onEnter: noop, onClose: noop, onNewChat: noop, onDismissRetained: noop, onRequestArchive: archive.request, menuOf }
  const unread: UnreadView = { worktrees: new Set(), panes: new Set(), markRead: noop, markUnread: noop, toggle: noop }
  return (
    <>
      <Sidebar
        sidebarRef={{ current: null }}
        width={280}
        state={{ repos: REPOS, integrations: [], home: '/home-x', retainedAgents: [], orchestrationLineage: { state: 'ready', entries: [] } }}
        activeWorkspaceId={null}
        selectedPane={null}
        selectPane={noop}
        closePane={noop}
        actions={ACTIONS}
        manualOrder={manual.order}
        onReorder={noop}
        view={view}
        onChangeView={(patch) => setView((prev) => ({ ...prev, ...patch }))}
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
        userProfile={{ isVisible: (root) => isRepoVisible({ store: profiles, root }), button: null, moveTargets: [], onMoveRepo: noop }}
        repoGrouping={
          groups.store === null
            ? undefined
            : { store: groups.store, defaultName: groups.defaultName, profileId: profiles.activeId, create: groups.create, moveTo: groups.moveTo, removeFrom: groups.removeFrom, rename: groups.rename, remove: groups.remove, setCollapsed: groups.setCollapsed }
        }
        agents={{
          shown: rows.filter((agent) => agents.shown(agent.agentId)).map((agent) => agent.agentId),
          members: groups.agentMembers,
          section: (ids) => (
            <PersonalAgentSection
              agents={rows}
              retained={[]}
              activeTabId={null}
              openingAgentId={null}
              onEnter={noop}
              onClose={noop}
              onNewChat={noop}
              onDismissRetained={noop}
              onCreate={async () => ({ kind: 'rejected', reason: 'invalid_name', message: '' })}
              onArchive={async (agentId) => ({ kind: 'archived', agentId, archivedTo: '' })}
              sectionIds={ids}
              menuOf={menuOf}
              onRequestArchive={archive.request}
            />
          ),
          blocks: (ids) => <AgentBlockList input={input} ids={ids} />,
        }}
        cards={{ pinned: new Set(), deleting: new Set(), altHeld: false, unread, togglePin: noop, setMeta: async () => null, openDetails: noop, requestDelete: noop, notify: noop, onHoverCard: noop, revealRequest: null, deleteShortcut: null }}
      />
      {archive.dialog}
    </>
  )
}

let root: Root
let container: HTMLElement
let docKeys: string[] = []
const recordDocKey = (event: KeyboardEvent): void => void docKeys.push(event.key)
beforeEach(() => {
  corralCalls = []
  docKeys = []
  const record = (name: string) => (...args: unknown[]): unknown => {
    corralCalls.push({ name, args })
    return name === 'activateWindow' || name === 'setUiPrefs' ? undefined : Promise.resolve({ ok: true })
  }
  Reflect.set(window, 'corral', new Proxy({}, { get: (_target, key) => record(String(key)) }))
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  document.addEventListener('keydown', recordDocKey, true)
})
afterEach(async () => {
  document.removeEventListener('keydown', recordDocKey, true)
  await act(async () => root.unmount())
  container.remove()
  Reflect.deleteProperty(window, 'corral')
})
const show = async (element: React.JSX.Element): Promise<void> => {
  await act(async () => root.render(element))
  await act(async () => {})
}
const q = (selector: string): HTMLElement | null => document.querySelector<HTMLElement>(selector)
const click = async (selector: string): Promise<void> => {
  const element = q(selector)
  if (element === null) throw new Error(`없음: ${selector}`)
  await act(async () => {
    element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}
/** 키 — 본문(포커스 없는 화면의 키 대상)에 보낸다. 경로 = window 캡처(메뉴) → document 캡처(앱 단축키 층 — 기록기) → body. */
const key = async (keyName: string, init: KeyboardEventInit = {}): Promise<KeyboardEvent> => {
  const event = new KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true, ...init })
  await act(async () => void document.body.dispatchEvent(event))
  return event
}

/** 레포 목록 직계 자식을 줄로 — 그룹 헤더(이름:수:접힘) · 레포 · 그룹 안 에이전트 덩어리. */
function listRows(): string[] {
  const list = q('[data-repo-list]')
  if (list === null) return []
  return [...list.children].flatMap((child): string[] => {
    const group = child.getAttribute('data-repo-group')
    if (child.hasAttribute('data-repo-group-agents')) return [`agents(${child.getAttribute('data-repo-group-agents')}):${[...child.querySelectorAll('[data-personal-agent]')].map((block) => block.getAttribute('data-personal-agent')).join(',')}`]
    if (group !== null) {
      const count = child.querySelector('[data-repo-group-count]')?.textContent ?? ''
      return [`group:${group}:${count}${child.querySelector('[data-repo-group-toggle][aria-expanded="false"]') === null ? '' : ':접힘'}`]
    }
    if (child.hasAttribute('data-repo')) return [`repo:${child.getAttribute('data-repo')}`]
    if (child.hasAttribute('data-empty-filtered')) return ['empty-filtered']
    if (child.hasAttribute('data-empty-profile')) return ['empty-profile']
    return [child.getAttribute('class') ?? '?']
  })
}
const sectionAgents = (): string[] => [...document.querySelectorAll('[data-personal-agent-section] [data-personal-agent]')].map((block) => block.getAttribute('data-personal-agent') ?? '')
const allAgentBlocks = (): string[] => [...document.querySelectorAll('[data-personal-agent]')].map((block) => block.getAttribute('data-personal-agent') ?? '')

describe('A5 배치 표 — 「한 번만 그린다」', () => {
  it('칸 1 — groupBy repo · 프로젝트 순서 수동', async () => {
    await show(<Harness />)
    expect(listRows()).toEqual(['group:g1:2', 'repo:/repo/a', 'agents(g1):gx', 'repo:/repo/b', 'repo:/repo/c', 'group:g2:1', 'agents(g2):gy'])
    expect(sectionAgents()).toEqual(['default', 'wf'])
    expect(allAgentBlocks().sort()).toEqual(['default', 'gx', 'gy', 'wf'])
  })
  it('칸 2 — groupBy repo · 최근(「묶음」 은 최근 규칙 자리, 「에이전트만」 은 끝)', async () => {
    await show(<Harness view={{ projectOrderBy: 'recent' }} />)
    expect(listRows()).toEqual(['repo:/repo/c', 'group:g1:2', 'repo:/repo/a', 'agents(g1):gx', 'repo:/repo/b', 'group:g2:1', 'agents(g2):gy'])
    expect(sectionAgents()).toEqual(['default', 'wf'])
  })
  it('칸 3 — 「묶음」 접힘: 헤더만, 그 에이전트 블록·대화 행 DOM 0(섹션에도 없음), 헤더 수 그대로', async () => {
    await show(<Harness collapsedGroups={['g1']} />)
    expect(listRows()).toEqual(['group:g1:2:접힘', 'repo:/repo/b', 'repo:/repo/c', 'group:g2:1', 'agents(g2):gy'])
    expect(q('[data-personal-agent="gx"]')).toBeNull()
    expect(q('[data-agent-chat-row="t-gx"]')).toBeNull()
    expect(sectionAgents()).toEqual(['default', 'wf'])
  })
  it('칸 4 — groupBy none: 그룹 헤더 0, 에이전트 4개 모두 섹션', async () => {
    await show(<Harness view={{ groupBy: 'none' }} />)
    expect(listRows().filter((row) => row.startsWith('group:') || row.startsWith('agents('))).toEqual([])
    expect(sectionAgents()).toEqual(['default', 'gx', 'gy', 'wf'])
  })
  it('칸 5 — 레포 필터로 「묶음」 의 레포가 안 보임: 「묶음」 = 에이전트만 → 끝, 헤더 수 1', async () => {
    await show(<Harness view={{ repoFilter: ['/repo/b', '/repo/c'] }} />)
    expect(listRows()).toEqual(['repo:/repo/b', 'repo:/repo/c', 'group:g1:1', 'agents(g1):gx', 'group:g2:1', 'agents(g2):gy'])
    expect(sectionAgents()).toEqual(['default', 'wf'])
  })
  it('칸 6 — 필터로 카드 0(「필터 지우기」 분기): 그룹 헤더 0, 에이전트 4개 모두 섹션', async () => {
    await show(<Harness view={{ hideDefaultBranch: true }} />)
    expect(listRows()).toEqual(['empty-filtered'])
    expect(sectionAgents()).toEqual(['default', 'gx', 'gy', 'wf'])
  })
  it('칸 7 — 「회사」 에 레포 0(빈 안내 분기): 그룹 헤더 0, 보이는 에이전트 모두 섹션', async () => {
    await show(<Harness repoOwners={{ '/repo/a': 'home', '/repo/b': 'home', '/repo/c': 'home', '/repo/h': 'home' }} groups={{ ...GROUPS, members: {} }} />)
    expect(listRows()).toEqual(['empty-profile'])
    expect(sectionAgents()).toEqual(['default', 'gx', 'gy', 'wf'])
  })
  it('칸 8 — 「개인」 으로 전환: 「회사」 그룹·지정 에이전트 DOM 0, 지정 없는 에이전트(기본)만 섹션', async () => {
    await show(<Harness profile="home" />)
    expect(listRows()).toEqual(['repo:/repo/h'])
    expect(allAgentBlocks()).toEqual(['default'])
    for (const hidden of ['gx', 'gy', 'wf']) {
      expect(q(`[data-personal-agent-row="${hidden}"]`)).toBeNull()
      expect(q(`[data-agent-chat-row="t-${hidden}"]`)).toBeNull()
    }
  })
})

describe('A6 에이전트 메뉴', () => {
  const items = (): string[] => [...document.querySelectorAll('[data-agent-menu] [data-menu-action], [data-agent-menu] [data-menu-label]')].map((item) => `${item.getAttribute('data-menu-action') ?? 'label'}:${item.textContent ?? ''}`)
  it('① 에이전트 행마다 메뉴 단추 하나(기본 포함) · 항목 — 지정 에이전트(그룹 안)', async () => {
    await show(<Harness />)
    for (const agentId of ['default', 'gx', 'gy', 'wf']) expect(document.querySelectorAll(`[data-agent-menu-toggle="${agentId}"]`).length).toBe(1)
    await click('[data-agent-menu-toggle="gx"]')
    expect(items()).toEqual(['label:프로필', 'profile-all:모든 프로필', 'profile:home:개인', 'profile:work:✓회사', 'label:그룹으로 옮기기', 'group:g2:에이전트만', 'group-leave:그룹에서 빼기'])
  })
  it('① 지정 없는 에이전트는 그룹 항목 대신 이유 한 줄(A4③), 지금 값 = 모든 프로필', async () => {
    await show(<Harness />)
    await click('[data-agent-menu-toggle="default"]')
    expect(items()).toEqual(['label:프로필', 'profile-all:✓모든 프로필', 'profile:home:개인', 'profile:work:회사', 'label:그룹에 넣으려면 먼저 이 에이전트를 프로필 하나에 지정하세요'])
  })
  it('① 그룹 밖 지정 에이전트 — 「그룹으로 옮기기」 하위 목록(만든 순서), 「그룹에서 빼기」 없음', async () => {
    await show(<Harness />)
    await click('[data-agent-menu-toggle="wf"]')
    expect(items().slice(4)).toEqual(['label:그룹으로 옮기기', 'group:g1:묶음', 'group:g2:에이전트만'])
  })
  it('② 고르면 메뉴가 닫히고 사이드바가 바로 바뀐다 — 그룹으로 옮기기 · 빼기 · 지정 바꾸기(다른 프로필 → 숨음)', async () => {
    await show(<Harness />)
    // 하네스의 수동 순서 훅이 띄울 때 쓰는 것은 빼고, 메뉴 조작부터 센다.
    corralCalls = []
    await click('[data-agent-menu-toggle="wf"]')
    await click('[data-agent-menu] [data-menu-action="group:g1"]')
    expect(q('[data-agent-menu]')).toBeNull()
    expect(listRows()).toContain('agents(g1):gx,wf')
    expect(listRows()).toContain('group:g1:3')
    expect(sectionAgents()).toEqual(['default'])
    await click('[data-agent-menu-toggle="gx"]')
    await click('[data-agent-menu] [data-menu-action="group-leave"]')
    expect(listRows()).toContain('agents(g1):wf')
    expect(sectionAgents()).toEqual(['default', 'gx'])
    await click('[data-agent-menu-toggle="gx"]')
    await click('[data-agent-menu] [data-menu-action="profile:home"]')
    expect(allAgentBlocks()).not.toContain('gx')
    // 조작은 setUiPrefs 뿐(A13 의 사이드바 몫 — 전 메서드 기록).
    expect([...new Set(corralCalls.map((call) => call.name))].sort()).toEqual(['setUiPrefs'])
    // 폰이 읽는 칸을 쓰지 않는다(A12②).
    for (const patch of setUiPrefsPatches()) for (const banned of ['manualRepoOrder', 'manualWorktreeOrder', 'manualFlatOrder', 'collapsedRepos']) expect(banned in patch, banned).toBe(false)
  })
  it('② 「모든 프로필」 로 되돌리면 그룹에서 빠진다(정리 한 곳) · 마지막 멤버였던 「에이전트만」 그룹은 없어진다', async () => {
    await show(<Harness />)
    await click('[data-agent-menu-toggle="gy"]')
    await click('[data-agent-menu] [data-menu-action="profile-all"]')
    expect(listRows().some((row) => row.startsWith('group:g2'))).toBe(false)
    expect(sectionAgents()).toEqual(['default', 'gy', 'wf'])
  })
  it('③ 메뉴 하나 규칙 — 에이전트 메뉴가 열린 채 다른 에이전트·레포 ⋯ 를 열면 먼저 것이 닫힌다 · Esc · 바깥 누름', async () => {
    await show(<Harness />)
    await click('[data-agent-menu-toggle="gx"]')
    await click('[data-agent-menu-toggle="wf"]')
    expect(document.querySelectorAll('[data-agent-menu]').length).toBe(1)
    expect(q('[data-agent-menu="wf"]')).not.toBeNull()
    await click('[data-repo-menu-toggle="/repo/b"]')
    expect(q('[data-agent-menu]')).toBeNull()
    expect(q('[data-repo-menu="/repo/b"]')).not.toBeNull()
    await click('[data-agent-menu-toggle="wf"]')
    expect(q('[data-repo-menu]')).toBeNull()
    await key('Escape')
    expect(q('[data-agent-menu]')).toBeNull()
    await click('[data-agent-menu-toggle="wf"]')
    await click('[data-repo-list]')
    expect(q('[data-agent-menu]')).toBeNull()
    // 같은 단추를 다시 누르면 닫힌다(토글).
    await click('[data-agent-menu-toggle="wf"]')
    await click('[data-agent-menu-toggle="wf"]')
    expect(q('[data-agent-menu]')).toBeNull()
  })
  it('④ 키 표 — 메뉴가 열린 동안 표의 키는 아래(문서 캡처 = 앱 단축키·터미널·목록 층)로 새지 않는다', async () => {
    await show(<Harness />)
    await click('[data-agent-menu-toggle="wf"]')
    docKeys = []
    const swallowed: [string, KeyboardEventInit][] = [
      ['a', {}],
      ['ㄱ', {}],
      ['/', {}],
      ['PageUp', {}],
      ['PageDown', {}],
      ['k', { metaKey: true }],
      ['j', { metaKey: true }],
      ['1', { metaKey: true }],
    ]
    for (const [name, init] of swallowed) {
      const event = await key(name, init)
      expect(event.defaultPrevented, name).toBe(true)
      expect(q('[data-agent-menu]'), `${name} 뒤 메뉴`).not.toBeNull()
    }
    for (const name of ['ArrowDown', 'ArrowUp', 'Home', 'End', 'ArrowRight', 'ArrowLeft']) expect((await key(name)).defaultPrevented, name).toBe(true)
    expect(docKeys).toEqual([])
    // ↑↓·Enter 로 고른다 — Home(첫 항목 「모든 프로필」) → ↓(「개인」) → Enter.
    await key('Home')
    await key('ArrowDown')
    const enter = await key('Enter')
    expect(enter.defaultPrevented).toBe(true)
    expect(q('[data-agent-menu]')).toBeNull()
    expect(allAgentBlocks()).not.toContain('wf')
    expect(docKeys).toEqual([])
    // Tab·⇧Tab·Space 도 메뉴 것.
    await click('[data-agent-menu-toggle="gx"]')
    expect((await key('Tab')).defaultPrevented).toBe(true)
    expect(q('[data-agent-menu]')).toBeNull()
    await click('[data-agent-menu-toggle="gx"]')
    expect((await key('Tab', { shiftKey: true })).defaultPrevented).toBe(true)
    expect(q('[data-agent-menu]')).toBeNull()
    expect(docKeys).toEqual([])
    // Space 도 고르기(R1-grok-2) — Home(「모든 프로필」) → Space: gx 는 지정이 풀려 그룹 「묶음」 에서 섹션으로.
    await click('[data-agent-menu-toggle="gx"]')
    await key('Home')
    const space = await key(' ')
    expect(space.defaultPrevented).toBe(true)
    expect(q('[data-agent-menu]')).toBeNull()
    expect(sectionAgents()).toContain('gx')
    expect(docKeys).toEqual([])
    // 메뉴가 닫힌 뒤엔 키가 다시 아래로 간다(삼킴 층이 남지 않는다 — 양성 대조).
    await key('a')
    expect(docKeys).toEqual(['a'])
  })
  it('⑥ 쉬는 화면에서 메뉴 단추가 보이지 않는다 — 레포 ⋯ 와 같은 조건(평소 폭·불투명도 0, 메뉴 열림 때 보임)', async () => {
    const css = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'personal-agent.css'), 'utf8')
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
    try {
      await show(<Harness />)
      const toggle = q('[data-agent-menu-toggle="wf"]')
      const row = q('[data-personal-agent-row="wf"]')
      if (toggle === null || row === null) throw new Error('없음')
      expect(row.className).toBe('personal-agent-row')
      expect(getComputedStyle(toggle).opacity).toBe('0')
      expect(getComputedStyle(toggle).maxWidth).toBe('0')
      expect(getComputedStyle(toggle).marginLeft).toBe('-6px')
      await click('[data-agent-menu-toggle="wf"]')
      expect(row.className).toBe('personal-agent-row is-menu-open')
      expect(getComputedStyle(toggle).opacity).toBe('1')
      expect(getComputedStyle(toggle).maxWidth).toBe('16px')
    } finally {
      style.remove()
    }
    // hover·focus 조건은 규칙 문구로 본다(happy-dom 은 :hover 를 계산하지 않는다).
    expect(css).toMatch(/\.personal-agent-row:hover \.personal-agent-menu-toggle,\n\.personal-agent-row:focus-within \.personal-agent-menu-toggle,\n\.personal-agent-row\.is-menu-open \.personal-agent-menu-toggle \{ max-width: 16px; margin-left: 0; opacity: 1; \}/)
    expect(css).toMatch(/^\.personal-agent-menu-toggle \{ align-self: center; max-width: 0; margin-top: -8px; margin-bottom: -8px; margin-left: -6px; overflow: hidden; opacity: 0; \}/m)
  })
  it('CORR-61 — 메뉴 단추는 행 높이를 키우지 않는다: 위아래 여백 −8px(높이 16 의 절반)로 바깥 높이 0, 쉴 때·메뉴 열림 때 같고 보이는 조건 규칙이 덮지 않는다', async () => {
    const css = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'personal-agent.css'), 'utf8')
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
    try {
      await show(<Harness />)
      const toggle = q('[data-agent-menu-toggle="wf"]')
      if (toggle === null) throw new Error('없음')
      const outer = (): number => Number.parseFloat(getComputedStyle(toggle).height) + Number.parseFloat(getComputedStyle(toggle).marginTop) + Number.parseFloat(getComputedStyle(toggle).marginBottom)
      expect(getComputedStyle(toggle).height).toBe('16px')
      expect(outer()).toBe(0)
      await click('[data-agent-menu-toggle="wf"]')
      expect(q('[data-personal-agent-row="wf"]')?.className).toBe('personal-agent-row is-menu-open')
      expect(outer()).toBe(0)
    } finally {
      style.remove()
    }
    // hover·focus 는 happy-dom 이 계산하지 않는다 — 메뉴 단추를 고르는 규칙 가운데 기본 규칙 말고는 높이·위아래 여백을 건드리지 않는다.
    const rules = [...css.matchAll(/([^{}]*\.personal-agent-menu-toggle[^{}]*)\{([^}]*)\}/g)]
    expect(rules.length).toBeGreaterThan(1)
    for (const [, selector, body] of rules) {
      if (selector?.replace(/\/\*[\s\S]*?\*\//g, '').trim() === '.personal-agent-menu-toggle') continue
      expect(body).not.toMatch(/(^|;)\s*(height|min-height|margin|margin-block|margin-top|margin-bottom)\s*:/)
    }
  })
})

describe('A4 렌더 — 보관 확인 창은 한 곳', () => {
  it('그룹 안 블록의 보관 단추도 같은 확인 창 하나 — 보관하면 그 id 의 소속·지정이 지워진 화면(창은 하나뿐)', async () => {
    await show(<Harness />)
    await click('[data-agent-archive="gx"]')
    expect(document.querySelectorAll('[data-agent-archive-confirm]').length).toBe(1)
    await click('[data-agent-archive="wf"]')
    expect(document.querySelectorAll('[data-agent-archive-confirm]').length).toBe(1)
  })
})

describe('R1-grok-1 부류 — 레포 「새 그룹으로」 기본 이름도 에이전트 멤버를 센다', () => {
  it('레포 a 가 빠져도 에이전트 gx 가 살리는 그룹 「a 그룹」 과 겹치지 않는 이름(「a 그룹 2」) · Enter 로 만들어진다', async () => {
    const groups: RepoGroupStore = { ...GROUPS, groups: [{ id: 'g1', profileId: 'work', name: 'a 그룹' }, { id: 'g2', profileId: 'work', name: '에이전트만' }] }
    await show(<Harness groups={groups} />)
    await click('[data-repo-menu-toggle="/repo/a"]')
    await click('[data-repo-menu-group-new="/repo/a"]')
    const input = q('[data-repo-group-draft="/repo/a"] [data-repo-group-name-input]')
    if (!(input instanceof HTMLInputElement)) throw new Error('입력 없음')
    expect(input.value).toBe('a 그룹 2')
    await act(async () => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    await act(async () => {})
    expect(q('[data-repo-group-draft]')).toBeNull()
    // 옛 그룹 g1 은 gx 덕에 남고, 새 그룹이 끝에 선다.
    expect(listRows().filter((row) => row.startsWith('group:')).length).toBe(3)
    const names = [...document.querySelectorAll('[data-repo-group-name]')].map((element) => element.textContent)
    expect(names).toContain('a 그룹')
    expect(names).toContain('a 그룹 2')
  })
})

describe('R1-claude-7 — 레포 끌기 행 밀림에 그룹 안 에이전트 덩어리가 앞 행과 같이 밀린다', () => {
  /** 목록 직계 자식 높이 — 그룹 헤더 28, 레포 100(머리 28), 그 밖(에이전트 덩어리 등) 40. 행 순서대로 쌓는다(Sidebar.repo-groups.reorder.test 와 같은 가짜). */
  const heightOf = (child: Element): number => (child.hasAttribute('data-repo-group') ? 28 : child.hasAttribute('data-repo') ? 100 : 40)
  function boxOf(element: Element): { top: number; bottom: number } {
    const list = q('[data-repo-list]')
    if (list === null || element === list) return { top: 0, bottom: 2000 }
    let top = 0
    for (const child of list.children) {
      const height = heightOf(child)
      if (child === element) return { top, bottom: top + height }
      if (child.contains(element)) return element.hasAttribute('data-repo-head') ? { top, bottom: top + 28 } : { top, bottom: top + height }
      top += height
    }
    return { top: 0, bottom: 0 }
  }
  const topOf = (key: string): number => {
    const list = q('[data-repo-list]')
    let top = 0
    for (const child of list?.children ?? []) {
      if (child.getAttribute('data-repo') === key) return top
      top += heightOf(child)
    }
    throw new Error(`행 없음: ${key}`)
  }
  const frames = async (): Promise<void> => {
    for (let index = 0; index < 3; index++) await act(async () => void (await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))))
  }
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const box = boxOf(this)
      return { x: 0, y: box.top, left: 0, right: 200, top: box.top, bottom: box.bottom, width: 200, height: box.bottom - box.top, toJSON: () => ({}) }
    })
  })
  afterEach(() => vi.restoreAllMocks())

  it('그룹 멤버 a 를 끄는 동안 — 덩어리는 측정 키가 아니고 · 덩어리 transform = 바로 앞 행 transform(실제로 밀림 — g1 은 b, g2 는 헤더) · 놓으면 지워진다', async () => {
    await show(<Harness groups={{ ...GROUPS, members: { '/repo/a': 'g1', '/repo/b': 'g1' } }} />)
    expect(listRows()).toEqual(['group:g1:3', 'repo:/repo/a', 'repo:/repo/b', 'agents(g1):gx', 'repo:/repo/c', 'group:g2:1', 'agents(g2):gy'])
    // 측정 키 = 목록 직계 `[data-repo]` — 덩어리는 `[data-repo]` 가 아니다(자리 계산 불변, 밀림만 따라간다).
    expect(q('[data-repo-group-agents="g1"]')?.hasAttribute('data-repo')).toBe(false)
    const head = q('[data-repo-toggle="/repo/a"]')
    if (head === null) throw new Error('머리 없음')
    const fromY = topOf('/repo/a') + 10
    await act(async () => void head.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 40, clientY: fromY })))
    // 첫 이동은 문턱을 넘겨 끌기를 시작하고, 다음 이동이 목적지(b 의 아래쪽) — 프레임마다 자리·밀림을 다시 잰다.
    // 가짜 사각형 위 목적지 y=300(c 안) — 실측으로 이 자리에서 b·c 이하가 밀린다(원자료 worklog).
    for (const y of [fromY + 40, 300]) {
      await act(async () => void document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 40, clientY: y, buttons: 1 })))
      await frames()
    }
    expect(document.body.classList.contains('is-sidebar-reorder')).toBe(true)
    const wrapper = q('[data-repo-group-agents="g1"]')
    const before = q('[data-repo-list] > [data-repo="/repo/b"]')
    if (wrapper === null || before === null) throw new Error('행 없음')
    expect(before.style.transform).toMatch(/^translateY\(-?\d+(\.\d+)?px\)$/)
    expect(wrapper.style.transform).toBe(before.style.transform)
    // 에이전트만 그룹(g2)의 덩어리도 바로 앞 행(g2 헤더)과 같다.
    const g2Head = q('[data-repo-list] > [data-repo-group="g2"]')
    expect(g2Head?.style.transform).not.toBe('')
    expect(q('[data-repo-group-agents="g2"]')?.style.transform).toBe(g2Head?.style.transform)
    await act(async () => void document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 40, clientY: 300 })))
    await act(async () => {})
    expect(q('[data-repo-group-agents="g1"]')?.style.transform ?? '').toBe('')
  })

  it('CORR-61 — 덩어리 주인(마지막 멤버 b)을 a 앞으로 끄는 동안: a 는 b 높이(100)만큼만 밀리고 덩어리·c 는 제자리(밀림 없음)', async () => {
    // 실제 화면처럼 사각형에 밀림(transform)을 더한다 — 훅은 잰 사각형에서 밀림을 빼고 밀리기 전 자리를 쓴다. 안 더하면 다음 프레임에 자리가 뒤집힌다.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const box = boxOf(this)
      let shift = 0
      for (let node: HTMLElement | null = this; node !== null && !node.hasAttribute('data-repo-list'); node = node.parentElement) shift += Number(/translateY\((-?[\d.]+)px\)/.exec(node.style.transform)?.[1] ?? 0)
      return { x: 0, y: box.top + shift, left: 0, right: 200, top: box.top + shift, bottom: box.bottom + shift, width: 200, height: box.bottom - box.top, toJSON: () => ({}) }
    })
    await show(<Harness groups={{ ...GROUPS, members: { '/repo/a': 'g1', '/repo/b': 'g1' } }} />)
    expect(listRows()).toEqual(['group:g1:3', 'repo:/repo/a', 'repo:/repo/b', 'agents(g1):gx', 'repo:/repo/c', 'group:g2:1', 'agents(g2):gy'])
    const head = q('[data-repo-toggle="/repo/b"]')
    if (head === null) throw new Error('머리 없음')
    const fromY = topOf('/repo/b') + 10
    await act(async () => void head.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 40, clientY: fromY })))
    // 목적지 y = a 윗부분(a 앞 경계).
    for (const y of [fromY - 40, topOf('/repo/a') + 10]) {
      await act(async () => void document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 40, clientY: y, buttons: 1 })))
      await frames()
    }
    expect(document.body.classList.contains('is-sidebar-reorder')).toBe(true)
    // b45bcdab 는 b 뒤 틈(덩어리 40)까지 끌고 가 a 가 140 밀려 덩어리와 겹쳤다.
    expect(q('[data-repo-list] > [data-repo="/repo/a"]')?.style.transform).toBe('translateY(100px)')
    expect(q('[data-repo-group-agents="g1"]')?.style.transform ?? '').toBe('')
    expect(q('[data-repo-list] > [data-repo="/repo/c"]')?.style.transform ?? '').toBe('')
    await act(async () => void document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 40, clientY: topOf('/repo/a') + 10 })))
    await act(async () => {})
    expect(q('[data-repo-list] > [data-repo="/repo/a"]')?.style.transform ?? '').toBe('')
  })

  it('CORR-61 — 덧붙임 없는 행(묶이지 않은 c)을 그룹 위로 끌면 맞바꾸지 않는다: 헤더·a·b·덩어리 +100(c 높이 + c 뒤 틈 0), g2 제자리 — b45bcdab 와 같다', async () => {
    // b 뒤 틈 40(덩어리)과 c 뒤 틈 0 이 달라, c 에서도 맞바꾸면 +140 이 된다(판별 장면).
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const box = boxOf(this)
      let shift = 0
      for (let node: HTMLElement | null = this; node !== null && !node.hasAttribute('data-repo-list'); node = node.parentElement) shift += Number(/translateY\((-?[\d.]+)px\)/.exec(node.style.transform)?.[1] ?? 0)
      return { x: 0, y: box.top + shift, left: 0, right: 200, top: box.top + shift, bottom: box.bottom + shift, width: 200, height: box.bottom - box.top, toJSON: () => ({}) }
    })
    await show(<Harness groups={{ ...GROUPS, members: { '/repo/a': 'g1', '/repo/b': 'g1' } }} />)
    expect(listRows()).toEqual(['group:g1:3', 'repo:/repo/a', 'repo:/repo/b', 'agents(g1):gx', 'repo:/repo/c', 'group:g2:1', 'agents(g2):gy'])
    const head = q('[data-repo-toggle="/repo/c"]')
    if (head === null) throw new Error('머리 없음')
    const fromY = topOf('/repo/c') + 10
    await act(async () => void head.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 40, clientY: fromY })))
    // 목적지 y = g1 헤더 윗부분(목록 맨 앞 경계).
    for (const y of [fromY - 40, 5]) {
      await act(async () => void document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 40, clientY: y, buttons: 1 })))
      await frames()
    }
    expect(document.body.classList.contains('is-sidebar-reorder')).toBe(true)
    expect(q('[data-repo-list] > [data-repo-group="g1"]')?.style.transform).toBe('translateY(100px)')
    expect(q('[data-repo-list] > [data-repo="/repo/a"]')?.style.transform).toBe('translateY(100px)')
    expect(q('[data-repo-list] > [data-repo="/repo/b"]')?.style.transform).toBe('translateY(100px)')
    expect(q('[data-repo-group-agents="g1"]')?.style.transform).toBe('translateY(100px)')
    expect(q('[data-repo-list] > [data-repo-group="g2"]')?.style.transform ?? '').toBe('')
    await act(async () => void document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 40, clientY: 5 })))
    await act(async () => {})
  })
})

describe('묶음 코디 ② — D9 의 대가: 목록에서 사라진 에이전트만 남은 그룹의 화면', () => {
  it('에이전트만 그룹 「에이전트만」(g2 = gy) 에서 gy 가 목록에서 빠지면 — 그룹 줄이 그려지지 않는다(헤더 없음) · 저장 칸은 그대로(쓰기 0)', async () => {
    await show(<Harness agentRows={AGENTS.filter((agent) => agent.agentId !== 'gy')} />)
    expect(listRows()).toEqual(['group:g1:2', 'repo:/repo/a', 'agents(g1):gx', 'repo:/repo/b', 'repo:/repo/c'])
    expect(q('[data-repo-group="g2"]')).toBeNull()
    expect(allAgentBlocks()).not.toContain('gy')
    // 저장 칸(그룹 목록·소속)은 지우지 않는다 — 집 폴더가 돌아오면 그대로 다시 선다.
    expect(setUiPrefsPatches().filter((patch) => 'repoGroupList' in patch || 'repoGroupAgents' in patch)).toEqual([])
  })
  it('대조 — 같은 저장에서 gy 가 목록에 있으면 「에이전트만」 헤더(수 1)와 그 덩어리가 끝에 선다', async () => {
    await show(<Harness />)
    expect(listRows().slice(-2)).toEqual(['group:g2:1', 'agents(g2):gy'])
  })
})
