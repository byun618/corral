// design-handoff.md §1 — 사이드바 4단 전개(repo 헤더 → worktree 2줄 블록 → 세션 행). 이 파일은
// C6 이 나열한 개별 컴포넌트(SidebarSearch 등 — 머리는 LIFE-527 부터 App 의 SidebarHead)를 엮는 조립부다 — 자체는 판정표에 없는 이름이라
// 자유롭게 구조화했다.
import { Fragment, useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { AgentKind, AppState, RepoRow as RepoRowData, WorktreeMetaUpdate, WorktreeRow } from '../../../shared/types.js'
import { showsInlineAgents, type SidebarView } from '../../../shared/sidebar-view.js'
import type { LifecycleActions } from '../lifecycle-types.js'
import type { UnreadView } from '../hooks/useUnread.js'
import { useNowTick } from '../hooks/useNowTick.js'
import { useSettledSections } from '../hooks/useSettledSections.js'
import { useSidebarReorder, type NestCommit, type ReorderCommit } from '../hooks/useSidebarReorder.js'
import type { LayoutGroup, ManualOrder } from '../manual-order.js'
import {
  activeFilterCount,
  collapsedAncestors,
  lineageAncestors,
  lineageGraph,
  nestSectionItems,
  PINNED_SECTION_KEY,
  sectionKey,
  sectionLayout,
  visibleCardCount,
  type LineageRow,
  type LineageUnit,
  type SidebarSection,
  type SortItem,
} from '../sidebar-sections.js'
import { cardMenuEntries, parentCandidates, type CardMenuAction } from '../card-menu.js'
import { worktreeDisplayName } from '../worktree-name.js'
import { ContextMenu } from './ContextMenu.js'
import { ParentPicker } from './ParentPicker.js'
import { activateWorktreeCard } from '../worktree-activate.js'
import { flashPaneRim } from '../pane-rim-flash.js'
import { livePaneIdsOf, retainedByWorktree } from '../sidebar-agents.js'
import { hiddenWaitingCounts, waitingWorktrees } from '../card-waiting.js'
import { RepoRow } from './RepoRow.js'
import type { RepoGroupMenuEntries } from './RepoRowMenu.js'
import { RepoGroupNameInput, RepoGroupRow } from './RepoGroupRow.js'
import {
  expandRepoGroupDrop,
  limitRepoGroupDrop,
  placeSidebarAgents,
  REPO_GROUP_KEY_PREFIX,
  repoGroupKey,
  type RepoGroup,
  type RepoGroupAgents,
  type RepoGroupChange,
  type RepoGroupStore,
  type RepoSection,
} from '../../../shared/repo-groups.js'
import { composeRepoView } from '../../../shared/profile-view.js'
import { RevealConfirmDialog } from './RevealConfirmDialog.js'
import { ReposSectionHeader } from './ReposSectionHeader.js'
import { SidebarFooterToolbar } from './SidebarFooterToolbar.js'
import { SidebarSearch } from './SidebarSearch.js'
import { CircleXIcon, ListIcon, PinIcon } from './SidebarIcons.js'
import { WorktreeBlock, type CardNest } from './WorktreeBlock.js'
import type { WorktreeTaskLine } from './WorktreeTask.js'

/**
 * 카드 메뉴 쪽 입력 (LIFE-478) — 고정·삭제 중·대화는 App 이 갖고(단축키·대화가 App 층), 메뉴·피커·rename·Reveal 실행은 Sidebar 가 한다
 * (구획·스크롤·접힘을 아는 곳).
 */
export type SidebarCardProps = {
  pinned: ReadonlySet<string>
  togglePin: (path: string) => void
  /** 안 읽음 장부 (LIFE-471) — pane 안 읽음(행)·벨(카드)·Mark Read/Unread. */
  unread: UnreadView
  deleting: ReadonlySet<string>
  /** Option 을 누르고 있다 — hover 카드에 휴지통(K7ⓗ). */
  altHeld: boolean
  /** 레지스트리 메타 쓰기(CLI `worktree set` 경로). 오류면 문자열. */
  setMeta: (update: WorktreeMetaUpdate) => Promise<string | null>
  openDetails: (worktree: WorktreeRow) => void
  requestDelete: (worktree: WorktreeRow) => void
  notify: (message: string) => void
  /** hover 중인 카드 — ⌘⇧⌫ 대상(198 은 hover 카드를 지운다). */
  onHoverCard: (path: string | null) => void
  /** 밖(⌘⌥R 등)에서 오는 드러내기 요청 — `seq` 가 바뀔 때마다 한 번. */
  revealRequest: { path: string; rename: boolean; seq: number } | null
  deleteShortcut: string | null
}

/**
 * 레포 그룹 (CORR-58) — 활성 프로필(`profileId`)의 그룹만 그린다. 조작은 App 의 `useRepoGroups` 로 간다(동기 상태 변경 + ui-prefs 저장 — IPC 는 그것뿐).
 * 없으면(그룹 칸·프로필 저장을 아직 못 읽음) 화면은 base 그대로다.
 */
export type SidebarRepoGroups = {
  store: RepoGroupStore
  /** 「새 그룹으로」 기본 이름(CORR-60 — 훅이 지금 에이전트 소속과 함께 계산한다, R1-grok-1 부류·R2-claude-2). 읽기 전이면 null. */
  defaultName: (input: { root: string; repoName: string; profileId: string }) => string | null
  profileId: string
  create: (input: { root: string; repoName: string; name: string }) => RepoGroupChange
  moveTo: (input: { root: string; groupId: string }) => void
  removeFrom: (root: string) => void
  rename: (input: { id: string; name: string }) => RepoGroupChange
  remove: (id: string) => void
  setCollapsed: (input: { id: string; collapsed: boolean }) => void
}

/**
 * 개인 에이전트 배치 (CORR-60) — 보이는 에이전트(활성 프로필 보기)를 그려지는 레포 그룹 안 또는 「개인 에이전트」 섹션 중 **한 곳에** 그린다(D3).
 * 블록은 App 이 그린다(섹션·그룹 줄 같은 입력 — `AgentBlockList`). 없으면 `agentSection` 그대로(base).
 */
export type SidebarAgents = {
  /** 지금 보이는 에이전트 id(목록 순서 — 기본 먼저). */
  shown: readonly string[]
  /** 정리된 그룹 에이전트 소속(`repoGroupAgents`). 그룹을 못 읽었으면 빈 값. */
  members: RepoGroupAgents
  /** 섹션 — 그룹 밖 보이는 에이전트 id 를 받는다. */
  section: (ids: readonly string[]) => React.ReactNode
  /** 그룹 줄 안 블록. */
  blocks: (ids: readonly string[]) => React.ReactNode
}

/** 「N 하위」 접기 (LIFE-576 D6) — 접은 부모 경로 집합(ui-prefs `collapsedLineage`). */
export type LineageCollapse = { values: ReadonlySet<string>; toggle: (path: string) => void; remove: (path: string) => void; loaded: boolean }

/** Reveal 번쩍 길이 — 198 `use-reveal-highlight.ts:37-53` 1500ms. */
const REVEAL_FLASH_MS = 1500
/** 카드가 아직 안 그려졌을 때 다시 볼 프레임 수 — 198 `MAX_REVEAL_RETRIES`(8). */
const REVEAL_RETRIES = 8
/** sticky 헤더 아래 여백 — 198 `worktree-sidebar-reveal.ts:3-5`(28px 헤더 + 6px). 헤더 높이는 실측한다. */
const REVEAL_GAP = 6

export function Sidebar({
  sidebarRef,
  width,
  state,
  activeWorkspaceId,
  selectedPane,
  selectPane,
  returnToWorktree,
  closePane,
  actions,
  manualOrder,
  onReorder,
  view,
  onChangeView,
  onOpenSearch,
  tasks,
  taskLineOf,
  searchShortcut,
  isRepoCollapsed,
  toggleRepoCollapsed,
  isGroupExpanded,
  toggleGroupExpanded,
  onAddRepo,
  onRemoveRepo,
  onRefresh,
  groupGlyphOf,
  cards,
  lineageCollapse,
  onOpenShortcuts,
  onOpenSettings,
  agentSection,
  leaveAgentChat,
  personalAgentOpen = false,
  userProfile,
  repoGrouping,
  agents,
}: {
  repoGrouping?: SidebarRepoGroups
  /** 개인 에이전트 배치 (CORR-60) — 주면 `agentSection` 대신 이것으로 섹션을 그린다. */
  agents?: SidebarAgents
  /**
   * 사용자 프로필 (CORR-57) — 보기만 거른다: 구획·Projects 필터 메뉴·빈 문구는 보이는 레포로, 계보 그래프·행 찾기는 전체 그대로(00-analysis 3.1).
   * 프로필 거르기는 「필터」 가 아니다(E7) — `filtersOn`·「필터 지우기」·Reveal 확인 대화에 들어가지 않는다. 없으면 base 그대로.
   */
  userProfile?: {
    isVisible: (root: string) => boolean
    /** 좌하단 툴바 왼쪽 첫 칸(C9①). */
    button: React.ReactNode
    /** 레포 ⋯ 「프로필로 옮기기」 대상 — 지금 프로필 제외, 만든 순서(E14). */
    moveTargets: readonly { id: string; name: string }[]
    onMoveRepo: (input: { root: string; to: string }) => void
  }
  cards: SidebarCardProps
  lineageCollapse: LineageCollapse
  /** 하단 ? 메뉴 「단축키」 (K8ⓐ) — LIFE-511 부터 설정 › 단축키. */
  onOpenShortcuts: () => void
  /** 하단 ⚙ — 설정 페이지 (LIFE-511). */
  onOpenSettings: () => void
  sidebarRef: RefObject<HTMLDivElement | null>
  width: number
  /** 사이드바가 읽는 칸만(LIFE-576 — 배선 시험이 앱 상태 전체 없이 띄운다). */
  state: Pick<AppState, 'repos' | 'integrations' | 'home' | 'retainedAgents' | 'orchestrationLineage'>
  activeWorkspaceId: string | null
  selectedPane: string | null
  selectPane: (paneId: string) => void
  /** LIFE-824 C7 — 카드 클릭이 그 worktree 배치가 보던 탭으로 돌아간다(갔으면 참). 없으면 옛 규칙(첫 탭). */
  returnToWorktree?: (worktree: WorktreeRow) => boolean
  closePane: (paneId: string) => void
  actions: LifecycleActions
  /** 레포·워크트리 수동 순서 (LIFE-469) — 표시 순서는 여기서 나온다. */
  manualOrder: ManualOrder
  /** `layout` = 놓는 순간 화면에 보이는 그룹별 카드 배치(필터 뒤) — 비-manual → Manual 전환 드롭에서 확정에 쓴다(LIFE-470 R2-01). */
  onReorder: (input: { commit: ReorderCommit; layout: LayoutGroup[] }) => void
  /** Workspace options 값 (LIFE-470) — 그룹·정렬·필터. */
  view: SidebarView
  onChangeView: (patch: Partial<SidebarView>) => void
  /** Search 줄 → 391 팔레트 (LIFE-470 D28a). */
  onOpenSearch: () => void
  /** 사이드바 「작업」 진입 (LIFE-601) — 작업 페이지 열기/닫기. */
  tasks?: { open: boolean; onToggle: () => void; shortcut: string | null }
  /** 링크된 worktree 카드의 작업 줄(LIFE-603 C11) — App 의 제목 캐시가 만든다. */
  taskLineOf?: (worktree: WorktreeRow) => WorktreeTaskLine | null
  /** Search 줄 hover 키캡 — ⌘J 의 지금 조합(비켜 서 없으면 null). */
  searchShortcut: string | null
  isRepoCollapsed: (root: string) => boolean
  toggleRepoCollapsed: (root: string) => void
  /** 에이전트 묶음 알약이 펼쳐져 있나 (LIFE-467 — 기본 접힘, 펼친 것만 영속). */
  isGroupExpanded: (worktreePath: string) => boolean
  toggleGroupExpanded: (worktreePath: string) => void
  onAddRepo: () => void
  onRemoveRepo: (root: string) => void
  onRefresh: () => void
  /** 비활성 worktree 의 보존된 영역 레이아웃 글리프 (LIFE-373). 없으면 null. */
  groupGlyphOf: (worktreePath: string) => string | null
  /** 개인 에이전트 섹션 (CORR-47) — 레포 섹션 위, 따로 머리가 있는 자리. App 이 그린다. */
  agentSection?: React.ReactNode
  /** 레포 세션·카드로 가는 길이 개인 에이전트 화면을 닫는다(CORR-47 C6 — 「작업」 나가기와 같은 자리). */
  leaveAgentChat?: () => void
  /**
   * 개인 에이전트 화면이 가운데를 덮고 있다 (CORR-50 C2) — 그동안 레포 쪽 「현재」 표시(카드 선택 강조·선택 세션 행·상위 피커 「현재」 칩)를 끈다.
   * **표시만** 바꾼다: 레포 활성 값(`activeWorkspaceId`·layout·`selectPane`)은 그대로다. 「작업」 페이지는 base 그대로(강조 유지).
   */
  personalAgentOpen?: boolean
}): React.JSX.Element {
  // 경과 시간이 얼지 않게 **한 곳에서만** 시계를 돌린다 (LIFE-366 D1) — 행마다 타이머를 두면
  // 세션 수만큼 타이머가 생긴다.
  const now = useNowTick()
  // 블록 클릭 시 첫 세션 자동 활성(§4 — 에이전트 세션이 아니라 전체 탭의 첫 번째, 09-gate1-fix.md D)은 `worktree-activate.ts` 로 옮겼다(LIFE-601 — 작업 중 줄이 같은 경로).

  /**
   * 세션 행 클릭 — **그 탭의 workspace 를 먼저 활성화**하고 pane 을 고른다 (11-gate1-fix3.md I-6).
   *
   * 전에는 `selectPane` 만 불렀다. 그래서 활성이 아닌 worktree 의 세션을 누르면 터미널만 바뀌고
   * 탭바·상태바는 딴 workspace 를 계속 가리켰다 — `App.tsx` 의 `activeWorkspace` 가
   * `activeWorkspaceId` 를 따르기 때문이다. `onSelectBlock` 이
   * `activateWorkspace` → 첫 세션 선택 순으로 하는 것과 같은 결로 맞춘다.
   *
   * 행이 주는 것은 pane id 하나다(LIFE-467 — 서브에이전트 행은 부모 pane, 보존 행은 아직 살아 있는 그 pane).
   * 그 pane 의 workspace 는 지금 상태에서 찾는다. 고른 뒤 pane 테두리를 한 번 번쩍인다(D11 — Orca 림 플래시 1.5s).
   */
  const onSelectSession = (paneId: string): void => {
    const workspaceId = workspaceOfPane(paneId)
    if (workspaceId === null) return
    leaveTasks()
    if (workspaceId !== activeWorkspaceId) actions.activateWorkspace(workspaceId)
    selectPane(paneId)
    flashPaneRim(paneId)
  }
  const workspaceOfPane = (paneId: string): string | null => {
    for (const repo of state.repos)
      for (const worktree of repo.worktrees)
        for (const tab of worktree.workspace?.tabs ?? []) if (tab.panes.some((pane) => pane.paneId === paneId)) return tab.workspaceId
    return null
  }
  const listRef = useRef<HTMLDivElement | null>(null)
  // 놓는 때 부른다 — 그 렌더의 `sections`(아래에서 계산, 잡아 둔 배치 포함)가 화면 그대로다.
  const reorder = useSidebarReorder({
    listRef,
    onCommit: (commit) => {
      // 순서 줄에 놓은 카드는 lineage 가 유효하면 부모를 푼다 — 부모가 화면에 보이든 아니든(D4 · 수정 r1 M2, Orca main
      // `getReorderedWorktreeIdsToUnnest` 「un-nest escape hatch」). 끈 카드의 후손 링크는 그대로, 부모 없는 카드는 lineage 를 안 쓴다.
      // 부모를 푸는 드롭은 평면 목록이 같아도 표시 줄 자리에 착지한다(`unnest` — 수정 r3 R2-A, Orca 와 다르게: Orca 는 no-op 이라 저장
      // 순서가 드러나 카드가 부모 위로 튄다). 비수동 정렬이면 이 드롭도 「바뀐 드롭」 이라 Manual 로 간다.
      const path = commit.source.kind === 'repo' ? null : commit.source.path
      const unnest = path !== null && lineage.parentOf.has(path)
      if (unnest) removeParent(path)
      // CORR-58 — 그룹 헤더 측정 키를 저장용 레포 목록으로 편다(접힌 그룹은 그 멤버, 펼친 그룹은 없음 — 멤버 행이 이미 있다).
      const flat = commit.source.kind === 'repo' && repoGrouping !== undefined ? { ...commit, ...expandRepoGroupDrop({ keys: commit.keys, slot: commit.slot, hiddenMembersOf: hiddenRepoGroupMembersOf }) } : commit
      onReorder({ commit: unnest ? { ...flat, unnest: true } : flat, layout: sectionLayout(sections) })
    },
    limitRepoSlot: repoGrouping === undefined ? undefined : (input) => limitRepoGroupDrop({ ...input, groupOf: repoGroupOfKey }),
    // 아래에서 정의하는 후보 — 드래그 시작 때 한 번 부른다(R2-E). 그때는 이 렌더가 끝난 뒤다.
    nestCandidates: (path) => nestCandidatesOf(path),
    onNest: (nest: NestCommit) => {
      void cards.setMeta({ path: nest.path, parentPath: nest.parentPath }).then((error) => {
        if (error !== null) cards.notify(`상위 워크트리를 지정하지 못했습니다: ${error}`)
      })
    },
  })
  const dragSource = reorder.state?.source ?? null
  /** 끄는 덩어리(끄는 카드 + 보이는 후손) — 원래 자리를 다 투명하게(R2-C). 하위 카드의 손자는 그 카드 행 밖에 평평하게 그려진다. */
  const dragBlock = new Set(reorder.state?.block ?? [])
  const livePaneIds = livePaneIdsOf(state.repos)
  const retainedOf = retainedByWorktree({ repos: state.repos, retained: state.retainedAgents })
  // CORR-57 — 활성 프로필의 레포만 보기에 넣는다(고정 카드도 — 숨은 레포 핀은 안 보인다, C4②).
  // CORR-58 — 다 지은 구획을 화면 줄로 묶기만 한다(구획 빌드·지연·폰은 그대로). 그룹이 없으면 구획마다 한 줄 = base.
  // CORR-60 — 그룹이 그려지는 모드(groupBy repo)에서만 그룹에 에이전트를 싣는다(D3·D4 — 그 밖의 모드는 에이전트가 섹션).
  // CORR-72 — 거르기·빌드·배치는 폰 목록과 같은 조합 함수(`composeRepoView`). 지연(`useSettledSections`)만 그 사이에 끼운다.
  const repoView = composeRepoView({
    repos: state.repos,
    isVisible: userProfile?.isVisible,
    view,
    order: manualOrder,
    now,
    pinned: cards.pinned,
    grouping: repoGrouping === undefined ? undefined : { store: repoGrouping.store, profileId: repoGrouping.profileId, agents: agents === undefined || view.groupBy !== 'repo' ? undefined : { members: agents.members, shown: agents.shown } },
  })
  const shownRepos = repoView.shownRepos
  const sections = useSettledSections({ sections: repoView.sections, view, order: manualOrder })
  const rows = repoView.arrange(sections)
  /** 그린 그룹 id → 그 줄. 끌기 키·드러내기가 본다. */
  const shownRepoGroups = new Map(rows.flatMap((row) => (row.kind === 'repo-group' ? [[row.group.id, row] as const] : [])))
  const repoGroupIdOf = (root: string): string | null => {
    const id = repoGrouping?.store.members[root]
    return id !== undefined && shownRepoGroups.has(id) ? id : null
  }
  const repoGroupOfKey = (key: string): string | null => (key.startsWith(REPO_GROUP_KEY_PREFIX) ? key.slice(REPO_GROUP_KEY_PREFIX.length) : repoGroupIdOf(key))
  const hiddenRepoGroupMembersOf = (key: string): readonly string[] | null => {
    if (!key.startsWith(REPO_GROUP_KEY_PREFIX)) return null
    const row = shownRepoGroups.get(key.slice(REPO_GROUP_KEY_PREFIX.length))
    return row === undefined || !row.collapsed ? [] : row.sections.map((section) => section.repo.root)
  }
  /** 「새 그룹으로」 이름 입력 중인 레포 — 그 레포 행 앞에 입력 줄을 그린다(Esc = 만들지 않음). */
  const [repoGroupDraft, setRepoGroupDraft] = useState<{ root: string; repoName: string; name: string } | null>(null)
  // 초안의 대상 레포 행이 이번 그리기에 없으면(보기 바뀜·레포 사라짐·그룹 접힘) 초안을 버린다 — 입력 노드가 blur 없이 사라지므로, 행이 돌아와도 초안이 되살아나지 않게(R2-claude-4).
  const drawnRepoRoots = rows.flatMap((row): string[] => {
    switch (row.kind) {
      case 'section':
        return row.section.kind === 'repo' ? [row.section.repo.root] : []
      case 'repo-group':
        return row.collapsed ? [] : row.sections.map((section) => section.repo.root)
    }
  })
  const draftShown = repoGroupDraft === null || drawnRepoRoots.includes(repoGroupDraft.root)
  useEffect(() => {
    if (!draftShown) setRepoGroupDraft(null)
  }, [draftShown])
  // 계보 덩어리 (LIFE-576) — 구획은 평면 그대로 두고 그리기 직전에만 묶는다(`nestSectionItems`).
  // 유효 간선·순환은 표시 구획이 아니라 전체 그래프에서 한 번(수정 r3 R2-D) — 중첩·순서 줄 부모 해제·조상 펼침이 공유한다.
  const lineage = lineageGraph(state.repos)
  const unitsOf = new Map<string, LineageUnit[]>(sections.map((section) => [sectionKey(section), nestSectionItems({ items: section.items, collapsed: lineageCollapse.values, graph: lineage })]))
  /** 지금 부모 카드 안에 중첩돼 그려진 카드 — `↳ 부모` 칩을 생략한다(부모 해제 판정은 전체 그래프 `lineage.parentOf`). */
  const nestedPaths = new Set<string>()
  for (const units of unitsOf.values()) for (const unit of units) for (const row of unit.descendants) nestedPaths.add(row.item.worktree.path)
  // 기다리는 카드 (LIFE-868) — 받은 함 「나를 기다림」 줄을 worktree 로 모은 것. 상태가 올 때마다 다시 센다(C4).
  const waiting = waitingWorktrees({ state, unreadPanes: cards.unread.panes })
  /** 구획별 「접힌 상위 → 가린 후손 중 기다리는 카드 수」 (C3). */
  const hiddenWaitingOf = new Map(sections.map((section) => [sectionKey(section), hiddenWaitingCounts({ items: section.items, graph: lineage, collapsed: lineageCollapse.values, waiting })]))
  const filtersOn = activeFilterCount({ view, repos: shownRepos }) > 0
  /** 레포 목록 분기 — 줄(그룹 헤더 포함)을 실제로 그리는 것은 `rows` 뿐이다. */
  const listBranch: 'none-registered' | 'empty-profile' | 'empty-filtered' | 'rows' =
    state.repos.length === 0 ? 'none-registered' : shownRepos.length === 0 ? 'empty-profile' : filtersOn && visibleCardCount(sections) === 0 ? 'empty-filtered' : 'rows'
  // CORR-60 D3 — 「한 번만 그린다」: 실제로 그리는 그룹 줄에 실린 에이전트는 그룹 안, 나머지 보이는 에이전트는 섹션.
  const agentPlacement = agents === undefined ? null : placeSidebarAgents({ shown: agents.shown, drawnRows: listBranch === 'rows' ? rows : [] })
  /** 레포 헤더 드래그 게이트 — Project 그룹 + Project order Manual 일 때만(198 `use-header-drag.ts:81-82`, K6ⓒ). 그 밖은 클릭(접기)만. */
  const repoDragEnabled = view.groupBy === 'repo' && view.projectOrderBy === 'manual'

  /** 에이전트 목록을 카드에 그리나 (LIFE-477) — 에이전트 활동 켬 + Detailed. Compact 카드는 그리지 않는다(198 F4). */
  const showAgents = showsInlineAgents(view)

  // --- 카드 메뉴 · rename · 상위 피커 · Reveal (LIFE-478) ------------------------------------------------
  const [menu, setMenu] = useState<{ path: string; x: number; y: number } | null>(null)
  const [renamingPath, setRenamingPath] = useState<string | null>(null)
  const [picker, setPicker] = useState<{ path: string; anchor: { left: number; right: number; top: number } } | null>(null)
  const [flashPath, setFlashPath] = useState<string | null>(null)
  const [revealConfirm, setRevealConfirm] = useState<{ path: string; rename: boolean } | null>(null)
  const pendingReveal = useRef<{ path: string; rename: boolean; tries: number } | null>(null)
  /** 필터를 지운 뒤 다시 드러낼 대상 — 구획이 새로 서면 `reveal` 을 다시 부른다(접힘 펼치기는 그때 본다). */
  const revealAfterFilters = useRef<{ path: string; rename: boolean } | null>(null)
  const [revealTick, setRevealTick] = useState(0)
  const flashTimer = useRef<number | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const closePicker = useCallback(() => setPicker(null), [])

  const rowsByPath = new Map<string, { repo: RepoRowData; worktree: WorktreeRow }>()
  for (const repo of state.repos) for (const worktree of repo.worktrees) rowsByPath.set(worktree.path, { repo, worktree })
  const activePath = state.repos.flatMap((repo) => repo.worktrees).find((row) => row.openWorkspaceId !== null && row.openWorkspaceId === activeWorkspaceId)?.path ?? null

  /** 끌어서 상위 지정 후보 — 메뉴 피커와 **같은 술어**(`parentCandidates`, K3ⓒ). 자기·후손·다른 레포·현재 부모는 여기서 빠진다. */
  const nestCandidatesOf = (path: string): ReadonlySet<string> => {
    const found = rowsByPath.get(path)
    return new Set(found === undefined ? [] : parentCandidates({ worktree: found.worktree, repo: found.repo }).map((row) => row.path))
  }
  const removeParent = (path: string): void => {
    void cards.setMeta({ path, parentPath: null }).then((error) => {
      if (error !== null) cards.notify(`상위에서 빼지 못했습니다: ${error}`)
    })
  }
  /**
   * 접힌 조상 펼치기 (K2ⓓ · Orca #25950) — 활성·드러낼 카드가 접힌 「N 하위」 안에 숨지 않게. 사슬이 순환이면 한 바퀴에서 멈춘다.
   * 사용자가 활성 카드의 부모를 직접 접는 것은 막지 않는다 — 그 조작 뒤에는 다음 활성화·드러내기 때 다시 펼친다.
   */
  const expandAncestors = (path: string): void => {
    for (const parent of collapsedAncestors({ graph: lineage, path, collapsed: lineageCollapse.values })) lineageCollapse.remove(parent)
  }
  // 접힘 집합 적재(`loaded`) 뒤에도 한 번 더 — 활성 경로가 적재보다 먼저 서면 첫 실행이 빈 집합을 보고 지나간다(수정 r2 R1-C).
  // 활성 카드의 **조상 경로**가 바뀌어도(끌어서 상위 지정·메뉴·CLI 로 부모 변경) 한 번 더 — 접힌 새 조상 아래로 숨지 않게(수정 r3 R2-B).
  // 집합 값 자체는 의존성에 넣지 않는다 — 넣으면 사용자가 활성 카드의 조상을 접는 즉시 다시 펼친다(위 주석의 허용 동작).
  const activeAncestry = activePath === null ? '' : lineageAncestors({ graph: lineage, path: activePath }).join('\n')
  useEffect(() => {
    if (activePath !== null && lineageCollapse.loaded) expandAncestors(activePath)
  }, [activePath, activeAncestry, lineageCollapse.loaded])

  const sectionOf = (sectionList: readonly SidebarSection[], path: string): SidebarSection | null =>
    sectionList.find((section) => section.items.some((item) => item.worktree.path === path)) ?? null

  /**
   * 카드 드러내기 (K9 · 198 `use-reveal-requests.ts` → `use-pending-reveal.ts`) — ① 필터에 가려졌으면 확인 대화(보이면 필터를 안 건드린다,
   * Orca #17543) ② 접힌 구획 펼치기 ③ 잘렸을 때만 최소 스크롤 ④ 번쩍 1.5s ⑤ `rename` 이면 그 카드에서 인라인 rename(⌘⌥R).
   */
  const reveal = useCallback(
    (input: { path: string; rename: boolean }): void => {
      if (!rowsByPath.has(input.path)) return
      const section = sectionOf(sections, input.path)
      if (section === null) {
        if (filtersOn) setRevealConfirm(input)
        return
      }
      if (section.kind === 'pinned' && isRepoCollapsed(PINNED_SECTION_KEY)) toggleRepoCollapsed(PINNED_SECTION_KEY)
      if (section.kind === 'repo' && isRepoCollapsed(section.repo.root)) toggleRepoCollapsed(section.repo.root)
      // CORR-58 — 접힌 그룹 안 카드면 그룹 접힘도 푼다(레포 접힘을 푸는 자리와 같은 자리).
      const groupId = section.kind === 'repo' ? repoGroupIdOf(section.repo.root) : null
      if (groupId !== null && repoGrouping?.store.collapsed.includes(groupId) === true) repoGrouping.setCollapsed({ id: groupId, collapsed: false })
      expandAncestors(input.path)
      pendingReveal.current = { ...input, tries: 0 }
      setRevealTick((value) => value + 1)
    },
    // rowsByPath·sectionOf 는 렌더마다 새로 서지만 state.repos·sections 가 바뀔 때만 다시 만든다.
    [sections, filtersOn, isRepoCollapsed, toggleRepoCollapsed, state.repos, lineageCollapse.values, lineageCollapse.remove, repoGrouping],
  )

  useEffect(() => {
    const pending = pendingReveal.current
    if (pending === null) return
    const list = listRef.current
    const card = list?.querySelector<HTMLElement>(`[data-worktree="${CSS.escape(pending.path)}"]`) ?? null
    if (list === null || card === null) {
      if (pending.tries++ < REVEAL_RETRIES) requestAnimationFrame(() => setRevealTick((value) => value + 1))
      else pendingReveal.current = null
      return
    }
    pendingReveal.current = null
    scrollCardIntoView({ list, card })
    if (flashTimer.current !== null) window.clearTimeout(flashTimer.current)
    setFlashPath(pending.path)
    flashTimer.current = window.setTimeout(() => setFlashPath(null), REVEAL_FLASH_MS)
    if (pending.rename) setRenamingPath(pending.path)
  }, [revealTick, sections])

  useEffect(() => {
    const retry = revealAfterFilters.current
    if (retry === null || sectionOf(sections, retry.path) === null) return
    revealAfterFilters.current = null
    reveal(retry)
  }, [sections])

  // 밖에서 온 요청(⌘⌥R · 상위 열기) — seq 마다 한 번.
  const lastRequest = useRef<number | null>(null)
  useEffect(() => {
    const request = cards.revealRequest
    if (request === null || request.seq === lastRequest.current) return
    lastRequest.current = request.seq
    reveal({ path: request.path, rename: request.rename })
  }, [cards.revealRequest, reveal])

  useEffect(() => () => {
    if (flashTimer.current !== null) window.clearTimeout(flashTimer.current)
  }, [])

  // 작업 페이지가 열려 있으면 카드·세션으로 가는 길은 페이지를 닫는다 — 페이지가 터미널을 계속 가리지 않게(LIFE-601 R1-H · 핸드오프 §1 Q1).
  const leaveTasks = (): void => {
    if (tasks?.open === true) tasks.onToggle()
    leaveAgentChat?.()
  }
  const activateRow = (input: { repoRoot: string; worktree: WorktreeRow }): void => {
    leaveTasks()
    activateWorktreeCard({ actions, repoRoot: input.repoRoot, worktree: input.worktree, selectPane, returnTo: returnToWorktree })
  }

  const runMenuAction = (input: { path: string; action: CardMenuAction }): void => {
    const found = rowsByPath.get(input.path)
    if (found === undefined) return
    const { worktree } = found
    const shellFailed = (label: string) => (result: { ok: true } | { ok: false; error: string }) => {
      if (!result.ok) cards.notify(`${label}: ${result.error}`)
    }
    switch (input.action) {
      case 'update':
        cards.openDetails(worktree)
        return
      case 'open-in':
        return
      case 'reveal-finder':
        void window.corral.revealInFinder({ path: worktree.path, kind: 'worktree' }).then(shellFailed('Finder 에서 열지 못했습니다'))
        return
      case 'open-editor':
        void window.corral.openInEditor({ path: worktree.path }).then(shellFailed('VS Code 를 열지 못했습니다'))
        return
      case 'copy-path':
        // 198 처럼 알림 없음 — 실패만 알린다.
        void window.corral.copyPath({ path: worktree.path }).then(shellFailed('경로를 복사하지 못했습니다'))
        return
      case 'toggle-pin':
        cards.togglePin(worktree.path)
        return
      case 'toggle-unread':
        if (cards.unread.worktrees.has(worktree.path)) cards.unread.markRead(worktree.path)
        else cards.unread.markUnread(worktree.path)
        return
      case 'set-parent': {
        const surface = listRef.current?.querySelector<HTMLElement>(`[data-worktree="${CSS.escape(worktree.path)}"] [data-worktree-card-surface]`)
        const rect = surface?.getBoundingClientRect()
        if (rect === undefined) return
        setPicker({ path: worktree.path, anchor: { left: rect.left, right: rect.right, top: rect.top } })
        return
      }
      case 'open-parent': {
        const parent = worktree.parentPath === null ? undefined : rowsByPath.get(worktree.parentPath)
        if (parent === undefined) return
        activateRow({ repoRoot: parent.repo.root, worktree: parent.worktree })
        reveal({ path: parent.worktree.path, rename: false })
        return
      }
      case 'remove-parent':
        void cards.setMeta({ path: worktree.path, parentPath: null }).then((error) => {
          if (error !== null) cards.notify(`상위에서 빼지 못했습니다: ${error}`)
        })
        return
      case 'detach-task':
        void window.corral.detachWorkLink({ path: worktree.path }).then((result) => {
          if (!result.ok) cards.notify(`작업을 떼지 못했습니다: ${result.error}`)
          else if (result.sourceLink?.state === 'failed') cards.notify(`작업을 뗐지만 출처의 링크는 지우지 못했습니다: ${result.sourceLink.message ?? ''}`)
        })
        return
      case 'delete':
        if (worktree.isLinked && !cards.deleting.has(worktree.path)) cards.requestDelete(worktree)
        return
    }
  }

  const menuRow = menu === null ? undefined : rowsByPath.get(menu.path)
  const pickerRow = picker === null ? undefined : rowsByPath.get(picker.path)

  const renderCard = (input: {
    item: SortItem
    onCardMouseDown: (event: React.MouseEvent) => void
    dragging: boolean
    repoLabel: string | null
    reorderable?: boolean
    nest?: CardNest
  }): React.JSX.Element => {
    const { worktree, repoRoot } = input.item
    const active = worktree.openWorkspaceId !== null && worktree.openWorkspaceId === activeWorkspaceId
    // C2 — 에이전트 화면 동안은 카드 강조를 끈다(「현재」 표시가 둘이 되지 않게). 글리프는 실제 활성 기준 그대로 — 활성 카드에 새로 나타나지 않는다.
    const selected = active && !personalAgentOpen
    // 부모 카드 안에 중첩돼 보이면 `↳ 부모` 칩은 겹말이라 뺀다 — 칩은 부모가 같은 구획에 안 보일 때만(D1).
    const parent = worktree.parentPath === null || nestedPaths.has(worktree.path) ? undefined : rowsByPath.get(worktree.parentPath)
    return (
      <WorktreeBlock
        key={worktree.path}
        card={{
          reorderable: input.reorderable !== false,
          pinned: cards.pinned.has(worktree.path),
          deleting: cards.deleting.has(worktree.path),
          renaming: renamingPath === worktree.path,
          flash: flashPath === worktree.path,
          showTrash: cards.altHeld,
          parentName: parent === undefined ? null : worktreeDisplayName(parent.worktree),
          unread: cards.unread.worktrees.has(worktree.path),
          onToggleUnread: () => cards.unread.toggle(worktree.path),
          onContextMenu: (point) => {
            // #14545 — 다른 앱이 앞이면 창부터 앞으로(키보드가 메뉴로 오게). 강조는 hover 상태라 포커스 없이도 선다.
            window.corral.activateWindow()
            setMenu({ path: worktree.path, ...point })
          },
          onBeginRename: () => setRenamingPath(worktree.path),
          onRenameCommit: (name) => {
            setRenamingPath(null)
            void cards.setMeta({ path: worktree.path, displayName: name }).then((error) => {
              if (error !== null) cards.notify(`이름을 바꾸지 못했습니다: ${error}`)
            })
          },
          onRenameCancel: () => setRenamingPath(null),
          onOpenDetails: () => cards.openDetails(worktree),
          onDelete: () => cards.requestDelete(worktree),
          onHover: (hovered) => cards.onHoverCard(hovered ? worktree.path : null),
        }}
        nest={input.nest}
        waiting={waiting.has(worktree.path)}
        worktree={worktree}
        repoLabel={input.repoLabel}
        taskLine={taskLineOf?.(worktree) ?? null}
        layout={view.cardLayout}
        showAgents={showAgents}
        agentLayout={view.agentActivityLayout}
        reordering={reorder.state !== null}
        dragging={input.dragging}
        // 주 체크아웃도 옮긴다(게이트 ① 사용자 수정 1 — 198 `section-order.ts:66-74` 고정과 의도적 차이).
        onCardMouseDown={input.onCardMouseDown}
        integrations={state.integrations}
        home={state.home}
        now={now}
        retained={retainedOf.get(worktree.path) ?? []}
        lineage={state.orchestrationLineage}
        livePaneIds={livePaneIds}
        unreadPanes={cards.unread.panes}
        selected={selected}
        selectedPane={personalAgentOpen ? null : selectedPane}
        groupGlyph={active ? null : groupGlyphOf(worktree.path)}
        groupExpanded={isGroupExpanded(worktree.path)}
        onToggleGroup={() => toggleGroupExpanded(worktree.path)}
        onSelectBlock={() => activateRow({ repoRoot, worktree })}
        onSelectSession={onSelectSession}
        onCloseSession={closePane}
        onCloseWorktree={() => {
          if (worktree.openWorkspaceId !== null) actions.closeWorktree(worktree.openWorkspaceId)
        }}
        // CORR-47 R2-claude-1 — 카드 「+」 는 그 worktree 를 활성으로 만들고 새 탭을 고른다 = 레포 화면으로 가는 길. 개인 에이전트 화면을 먼저 닫는다.
        onCreateShell={() => {
          if (worktree.openWorkspaceId === null) return
          leaveAgentChat?.()
          actions.createRow(worktree.openWorkspaceId, 'shell')
        }}
        onCreateAgent={(kind: AgentKind) => {
          if (worktree.openWorkspaceId === null) return
          leaveAgentChat?.()
          actions.createRow(worktree.openWorkspaceId, kind)
        }}
      />
    )
  }

  /**
   * 덩어리 하나 — 루트 카드 행 안에 펼친 후손을 평면으로(각자 깊이만큼 들여) 그린다(Orca `lineage-group`). 끌기 손잡이는 카드마다
   * 같은 구획 손잡이를 쓴다 — 후손을 끌면 그 카드(와 그 아래)만 움직이고, 순서 줄에 놓으면 부모가 풀린다(D4).
   */
  const renderUnit = (input: {
    unit: LineageUnit
    /** 이 덩어리의 구획 키 — 접힌 상위의 대기 수(`hiddenWaitingOf`)를 찾는다. */
    section: string
    repoLabel: (item: SortItem) => string | null
    reorderable: boolean
    isDragging: (path: string) => boolean
    onCardMouseDown: (input: { event: React.MouseEvent; path: string }) => void
  }): React.JSX.Element => {
    const lineageTarget = reorder.state?.lineageTarget ?? null
    const cardOf = (row: LineageRow, children: React.ReactNode | null): React.JSX.Element => {
      const path = row.item.worktree.path
      return renderCard({
        item: row.item,
        repoLabel: input.repoLabel(row.item),
        reorderable: input.reorderable,
        dragging: input.isDragging(path),
        onCardMouseDown: (event) => input.onCardMouseDown({ event, path }),
        nest: {
          depth: row.depth,
          childCount: row.childCount,
          collapsed: row.collapsed,
          onToggle: () => lineageCollapse.toggle(path),
          dropTarget: lineageTarget === path,
          hiddenWaiting: hiddenWaitingOf.get(input.section)?.get(path) ?? 0,
          children,
        },
      })
    }
    const { unit } = input
    return cardOf(unit.root, unit.descendants.length === 0 ? null : unit.descendants.map((row) => cardOf(row, null)))
  }

  const renderSection = ({ section, member }: { section: SidebarSection; member: boolean }): React.JSX.Element => {
    switch (section.kind) {
      case 'pinned': {
        // 198 Pinned 구획(`pinned-group-rows.ts`) — 맨 위, 접을 수 있다. 카드는 끌기 대상이 아니고(K5ⓕ) 레포 이름을 **글자로**
        // 보인다(Orca #24304 — 198 은 아이콘+툴팁뿐이라 여러 레포의 `main` 이 구분되지 않는다).
        const collapsed = isRepoCollapsed(PINNED_SECTION_KEY)
        return (
          <div key={PINNED_SECTION_KEY} className="repo-row-group pinned-group" data-pinned-section="">
            <div className="all-group-head pinned-group-head" data-pinned-head="" role="button" aria-expanded={!collapsed} onClick={() => toggleRepoCollapsed(PINNED_SECTION_KEY)}>
              <PinIcon className="all-group-icon" />
              <span className="all-group-label">고정됨</span>
              <span className="all-group-count" data-pinned-count="">
                {section.items.length}
              </span>
            </div>
            {collapsed
              ? null
              : (unitsOf.get(PINNED_SECTION_KEY) ?? []).map((unit) =>
                  renderUnit({ unit, section: PINNED_SECTION_KEY, repoLabel: (item) => item.repoName, reorderable: false, isDragging: () => false, onCardMouseDown: () => {} }),
                )}
          </div>
        )
      }
      case 'all':
        return (
          <div key="*all" className="repo-row-group all-group" data-reorder-all="">
            <div className="all-group-head" data-all-group-head="">
              <ListIcon className="all-group-icon" />
              <span className="all-group-label">전체</span>
              <span className="all-group-count" data-all-group-count="">
                {section.items.length}
              </span>
            </div>
            {(unitsOf.get(sectionKey(section)) ?? []).map((unit) =>
              renderUnit({
                section: sectionKey(section),
                unit,
                repoLabel: (item) => item.repoName,
                reorderable: true,
                isDragging: (path) => dragSource?.kind === 'all-card' && dragBlock.has(path),
                onCardMouseDown: ({ event, path }) => reorder.onAllCardMouseDown({ event, path }),
              }),
            )}
          </div>
        )
      case 'repo': {
        const repo = section.repo
        const draft = repoGroupDraft?.root === repo.root ? repoGroupDraft : null
        return (
          <Fragment key={repo.root}>
            {draft === null ? null : (
              <div className="repo-group-row is-draft" data-repo-group-draft={repo.root}>
                <div className="repo-group-head">
                  <RepoGroupNameInput
                    initial={draft.name}
                    label="새 그룹 이름"
                    onSubmit={(name) => {
                      const result = repoGrouping?.create({ root: repo.root, repoName: repo.name, name }) ?? { kind: 'rejected', reason: '그룹을 아직 읽지 못했습니다' }
                      if (result.kind === 'ok') setRepoGroupDraft(null)
                      return result
                    }}
                    onCancel={() => setRepoGroupDraft(null)}
                  />
                </div>
              </div>
            )}
            <RepoRow
              repo={repo}
              reordering={reorder.state !== null}
              dragging={dragSource?.kind === 'repo' && dragSource.root === repo.root}
              onHeadMouseDown={(event) => {
                if (repoDragEnabled) reorder.onRepoMouseDown({ event, root: repo.root })
              }}
              collapsed={isRepoCollapsed(repo.root)}
              onToggleCollapse={() => toggleRepoCollapsed(repo.root)}
              onCreateWorktree={() => actions.openCreateWorktree(repo.root)}
              onRemove={() => onRemoveRepo(repo.root)}
              moveTargets={userProfile?.moveTargets}
              onMoveToProfile={userProfile === undefined ? undefined : (to) => userProfile.onMoveRepo({ root: repo.root, to })}
              repoGroupMenu={repoGroupMenuOf(repo)}
              repoGroupMember={member}
              onRevealInFinder={() => {
                void window.corral.revealInFinder({ path: repo.root, kind: 'repo' }).then((result) => {
                  if (!result.ok) cards.notify(`Finder 에서 열지 못했습니다: ${result.error}`)
                })
              }}
            >
              {(unitsOf.get(sectionKey(section)) ?? []).map((unit) =>
                renderUnit({
                  section: sectionKey(section),
                  unit,
                  repoLabel: () => null,
                  reorderable: true,
                  isDragging: (path) => dragSource?.kind === 'card' && dragSource.repoRoot === repo.root && dragBlock.has(path),
                  onCardMouseDown: ({ event, path }) => reorder.onCardMouseDown({ event, repoRoot: repo.root, path }),
                }),
              )}
            </RepoRow>
          </Fragment>
        )
      }
    }
  }

  /** 레포 ⋯ 의 그룹 항목(CORR-58) — 같은 프로필(활성)의 그룹만. 그룹 칸을 못 읽었으면 없음. */
  const repoGroupMenuOf = (repo: RepoRowData): RepoGroupMenuEntries | undefined => {
    if (repoGrouping === undefined) return undefined
    const currentId = repoGrouping.store.members[repo.root]
    const own = repoGrouping.store.groups.filter((group) => group.profileId === repoGrouping.profileId)
    const current = own.find((group) => group.id === currentId) ?? null
    return {
      current: current === null ? null : { id: current.id, name: current.name },
      targets: own.filter((group) => group.id !== current?.id).map((group) => ({ id: group.id, name: group.name })),
      onCreate: () => {
        const name = repoGrouping.defaultName({ root: repo.root, repoName: repo.name, profileId: repoGrouping.profileId })
        if (name !== null) setRepoGroupDraft({ root: repo.root, repoName: repo.name, name })
      },
      onMoveTo: (groupId) => repoGrouping.moveTo({ root: repo.root, groupId }),
      onRemoveFrom: () => repoGrouping.removeFrom(repo.root),
    }
  }

  /** 그룹 줄 — 헤더 + (펼쳤으면) 멤버 레포 구획. 헤더·멤버 행 모두 레포 목록의 직계 자식이다(끌기 측정). */
  const renderRepoGroup = (row: { group: RepoGroup; sections: RepoSection[]; collapsed: boolean; agents: string[] }): React.JSX.Element => (
    <Fragment key={repoGroupKey(row.group.id)}>
      <RepoGroupRow
        id={row.group.id}
        measureKey={repoGroupKey(row.group.id)}
        name={row.group.name}
        // CORR-60 D4 — 보이는 멤버 레포 구획 + 이 그룹에 그려지는 에이전트.
        count={row.sections.length + row.agents.length}
        collapsed={row.collapsed}
        reordering={reorder.state !== null}
        onToggleCollapse={() => repoGrouping?.setCollapsed({ id: row.group.id, collapsed: !row.collapsed })}
        onRename={(name) => repoGrouping?.rename({ id: row.group.id, name }) ?? { kind: 'rejected', reason: '그룹을 아직 읽지 못했습니다' }}
        onDelete={() => repoGrouping?.remove(row.group.id)}
      />
      {row.collapsed ? null : row.sections.map((section) => renderSection({ section, member: true }))}
      {row.collapsed || row.agents.length === 0 || agents === undefined ? null : (
        <div className="repo-group-agents" data-repo-group-agents={row.group.id} data-reorder-follow="">
          {agents.blocks(row.agents)}
        </div>
      )}
    </Fragment>
  )

  return (
    <div className={`sidebar ${reorder.state !== null ? 'is-reordering' : ''}`} data-sidebar ref={sidebarRef} style={{ width }}>
      <SidebarSearch shortcut={searchShortcut} onOpen={onOpenSearch} tasks={tasks} />
      {agents === undefined || agentPlacement === null ? agentSection : agents.section(agentPlacement.section)}
      <ReposSectionHeader view={view} repos={shownRepos} onChangeView={onChangeView} onAddRepo={onAddRepo} />
      <div className="repo-list" data-repo-list ref={listRef}>
        {listBranch === 'none-registered' ? (
          <p className="sidebar-empty" data-empty>
            등록된 레포가 없다. 위의 「+」 로 폴더를 고른다.
          </p>
        ) : listBranch === 'empty-profile' ? (
          // CORR-57 C3② — 등록 레포는 있는데 이 프로필 것이 없다(등록 0 문구와 다르다). 프로필은 필터가 아니라 「필터 지우기」 를 두지 않는다(E7).
          <div className="sidebar-empty sidebar-empty-profile" data-empty-profile="">
            <span>이 프로필에 레포가 없습니다</span>
            <button type="button" className="sidebar-empty-clear" data-empty-profile-add="" onClick={onAddRepo}>
              레포 추가…
            </button>
          </div>
        ) : listBranch === 'empty-filtered' ? (
          // 198 `EmptyState.tsx` — 필터로 목록이 비면 문구 + 「필터 지우기」(K2ⓕ).
          <div className="sidebar-empty" data-empty-filtered="">
            <span>워크스페이스가 없다</span>
            <button
              type="button"
              className="sidebar-empty-clear"
              data-clear-filters=""
              onClick={() => onChangeView({ repoFilter: [], hideDefaultBranch: false, hideDetachedHead: false })}
            >
              <CircleXIcon className="sidebar-empty-clear-icon" />
              필터 지우기
            </button>
          </div>
        ) : (
          rows.map((row) => {
            switch (row.kind) {
              case 'section':
                return renderSection({ section: row.section, member: false })
              case 'repo-group':
                return renderRepoGroup(row)
            }
          })
        )}
        {reorder.state?.indicatorY != null ? <ReorderDropIndicator y={reorder.state.indicatorY} /> : null}
      </div>
      <SidebarFooterToolbar onRefresh={onRefresh} onReveal={() => {
        if (activePath !== null) reveal({ path: activePath, rename: false })
      }} onOpenShortcuts={onOpenShortcuts} onOpenSettings={onOpenSettings} profileButton={userProfile?.button} />
      {menu !== null && menuRow !== undefined ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          attrs={{ 'data-card-menu': menu.path }}
          entries={cardMenuEntries({
            worktree: menuRow.worktree,
            pinned: cards.pinned.has(menu.path),
            unread: cards.unread.worktrees.has(menu.path),
            deleting: cards.deleting.has(menu.path),
            candidateCount: parentCandidates({ worktree: menuRow.worktree, repo: menuRow.repo }).length,
            parentInTree: menuRow.worktree.parentPath !== null && rowsByPath.has(menuRow.worktree.parentPath),
            deleteShortcut: cards.deleteShortcut,
          })}
          onAction={(action) => runMenuAction({ path: menu.path, action })}
          onClose={closeMenu}
        />
      ) : null}
      {picker !== null && pickerRow !== undefined ? (
        <ParentPicker
          child={pickerRow.worktree}
          candidates={parentCandidates({ worktree: pickerRow.worktree, repo: pickerRow.repo })}
          anchor={picker.anchor}
          activePath={personalAgentOpen ? null : activePath}
          onPick={(parent) => {
            setPicker(null)
            void cards.setMeta({ path: pickerRow.worktree.path, parentPath: parent.path }).then((error) => {
              if (error !== null) cards.notify(`상위 워크트리를 지정하지 못했습니다: ${error}`)
            })
          }}
          onClose={closePicker}
        />
      ) : null}
      {revealConfirm === null ? null : (
        <RevealConfirmDialog
          path={revealConfirm.path}
          onKeep={() => setRevealConfirm(null)}
          onClear={() => {
            revealAfterFilters.current = revealConfirm
            setRevealConfirm(null)
            onChangeView({ repoFilter: [], hideDefaultBranch: false, hideDetachedHead: false })
          }}
        />
      )}
    </div>
  )
}

/**
 * 잘렸을 때만 최소 거리 스크롤 (198 `worktree-sidebar-reveal.ts:21-36` — `nearest` 같은 최소 이동, 위 여백 = sticky 헤더 + 6px).
 * reduced motion 이면 즉시(198 `:60-67`).
 */
function scrollCardIntoView(input: { list: HTMLElement; card: HTMLElement }): void {
  const { list, card } = input
  const listRect = list.getBoundingClientRect()
  const rect = card.getBoundingClientRect()
  const head = card.closest('.repo-row-group')?.querySelector<HTMLElement>('[data-repo-head]') ?? null
  const inset = (head !== null && getComputedStyle(head).position === 'sticky' ? head.offsetHeight : 0) + REVEAL_GAP
  let delta = 0
  if (rect.top < listRect.top + inset) delta = rect.top - (listRect.top + inset)
  else if (rect.bottom > listRect.bottom) delta = Math.min(rect.bottom - listRect.bottom, rect.top - (listRect.top + inset))
  if (delta === 0) return
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  list.scrollTo({ top: list.scrollTop + delta, behavior: reduced ? 'auto' : 'smooth' })
}

/**
 * 드롭 표시 줄 — 198 `WorktreeSidebarDropIndicator.tsx:17-25` 대응: 양끝 점 6px(`size-1.5`) + 가운데 막대 2px(`h-0.5`),
 * 색 `--worktree-sidebar-ring`, 바탕색 2px 그림자 테두리, `left-3 right-2 z-30`(sticky 헤더 z 20 위), 세로 가운데 맞춤.
 */
function ReorderDropIndicator({ y }: { y: number }): React.JSX.Element {
  return (
    <div className="reorder-drop-indicator" data-reorder-indicator="" role="presentation" style={{ top: `${y}px` }}>
      <span className="reorder-drop-dot" />
      <span className="reorder-drop-bar" />
      <span className="reorder-drop-dot" />
    </div>
  )
}
