// 작업 페이지 (LIFE-601 · LIFE-372 묶음 T2) — 메인 영역만 덮는 페이지. 사이드바는 덮지 않는다(핸드오프 Q1 1a).
//
// - 열고 닫기는 App 이 한다(사이드바 「작업」·⌘I). 이 컴포넌트는 처음 열 때 마운트되고 **닫혀도 마운트를 유지**한다 —
//   닫힌 동안은 `visibility:hidden` + `inert`. 그래서 검색어·스크롤·펼침이 같은 실행 안에서 그대로 남는다(C3). 재시작 뒤 복원은 ui-prefs.
// - 키(C4): `/` 검색 · `1`–`4` 보기(입력 중이면 글자) · `Esc` 단계 = 열린 메뉴 → 입력 blur → 페이지 닫기. IME 조합 중 Esc 는 조합만 끝낸다.
//   `C`(만들기, LIFE-604)는 단축키 레지스트리가 아니라 이 페이지 처리기 몫이다(수정키 없는 키 — F9). 페이지가 열린 동안 워크스페이스 단축키는 App 이 막는다.
//   페이지 키는 **페이지 안(또는 포커스 없음)에서 난 키만** 받고, 위층(설정·팔레트·모달)이 열려 있으면(`yieldKeys`) 하나도 받지 않는다(R1-G).
// - LIFE-604 만들기 진입점 — 머리 「만들기」 · `C` · 보드 칸 「+ 추가」(인라인) · 백로그 섹션 「추가」. 쓰기가 막히면 흐림 + 이유, `C` 는 안 열림.
//   만들기·시작 모달이 열린 동안 페이지 키(`C`·`/`·`1–4`)는 받지 않는다(F10).
// - LIFE-602 · LIFE-682 — 카드·행·검색 결과를 누르면 그 작업 상세(`TaskDetail`)가 **앱 오른쪽 패널의 작업 상세 보기**에 선다(패널 열림 + 상세 보기).
//   선택과 패널 보임은 따로다(닫기 = 숨기기, 선택 유지). 상세에 보이는 그 카드를 다시 누르면 패널을 숨기고, 숨겨졌거나 다른 보기면 연다(Q1).
//   `Esc` 단계 = 열린 메뉴 → 상세의 메뉴·확인 팝오버 → 입력 blur → (전체 모드면 패널로) 상세 보기가 보이면 패널 숨기기 → 페이지 닫기(Q2).
// - LIFE-682 상세 상태 소유 — 상세 상태(`useTaskDetail`·시작·링크)는 여전히 이 컴포넌트가 갖고, **App 이 앱 시작부터 이 페이지를 마운트**한다(닫힌 채).
//   상세 DOM 은 안정된 host 노드 하나에 portal 로 그리고, 그 host 를 패널 자리(`detailPanel.slot`) ↔ 페이지 전체 모드 자리 사이에서 옮긴다 —
//   ⤢ 를 오가도 상세가 한 번만 마운트돼 입력 초안·포커스가 갈리지 않는다(A7). 상세 읽기 조건은 「페이지 열림」이 아니라 「상세가 보이는가」(A5).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import type { RepoRow } from '../../../shared/types.js'
import type { WorkCall, WorkCapabilities, WorkCategory, WorkItem, WorkListFilter, WorkPriority, WorkStatus } from '../../../shared/work.js'
import { partialData, SERVER_PARTIAL, spaceUid, subtreeBlocked } from '../server-filter-model.js'
import { spaceCapabilities, WORK_PRIORITIES } from '../../../shared/work.js'
import { useTaskDrag, type TaskDrop } from '../hooks/useTaskDrag.js'
import { DETAIL_READING, request, useTasksPage, type MoveNotice } from '../hooks/useTasksPage.js'
import { useTaskDetail, type DetailTarget } from '../hooks/useTaskDetail.js'
import { anchorAboveOf, anchorOf, targetOfRow, useItemOps, type OpTarget } from '../hooks/useItemOps.js'
import { useDetailHistory } from '../hooks/useDetailHistory.js'
import { usePrStatus } from '../hooks/usePrStatus.js'
import {
  ALL_SPACES_SHOWN,
  CATEGORY_LABEL,
  NO_FILTERS,
  PRIORITY_LABEL,
  TASKS_SWIMLANES,
  TASKS_SWIMLANE_LABEL,
  TASKS_VIEWS,
  TASKS_VIEW_LABEL,
  activePreset,
  applyPreset,
  boardBands,
  boardDropIntent,
  boardLaneOrder,
  columnZone,
  laneBands,
  missingParents,
  parentInfo,
  parentLanes,
  parentOptions,
  compareRank,
  emptyCause,
  filtersActive,
  itemUid,
  groupRows,
  imeComposing,
  parseUid,
  isHiddenOnBoard,
  listEntryPreset,
  listPrefsOf,
  TASKS_COLUMNS,
  passesFilters,
  passesText,
  rowUid,
  sortRows,
  spaceGroups,
  spaceId,
  viewDisabledReason,
  viewsFor,
  workingTextMatches,
  writeBlock,
  type BoardColumn,
  type DragIntent,
  type EmptyCause,
  type GroupSeed,
  type ParentInfo,
  type TasksColumn,
  type TasksPrefs,
  type TasksSort,
  type TasksFilters,
  parentScopeOf,
  withParentScope,
  type TasksGroup,
  type TasksRow,
  type TasksSpace,
  type TasksView,
  type WorkingTree,
} from '../tasks-model.js'
import './tasks.css'
import './task-detail.css'
import './work-links.css'
import { TaskDetail, type DetailLeave, type DetailManage } from './TaskDetail.js'
import { ArchivedTasks } from './ArchivedTasks.js'
import { StartWorkModal } from './StartWorkModal.js'
import { WorkLinksContext, type DetailWorkActions, type WorkLinksView } from './WorkLinkChips.js'
import { useStartWork } from '../hooks/useStartWork.js'
import { prTargets, treesFor } from '../work-links-model.js'
import type { WorkRepoDefault } from '../../../shared/work.js'
import { InlineAddSlot, QuickCreateModal } from './QuickCreate.js'
import { useQuickCreate, type InlineLane, type ParentSeed } from '../hooks/useQuickCreate.js'
import { ItemOpsLayer } from './ItemOps.js'
import { useParentLookup } from '../hooks/useParentLookup.js'
import { SpaceCreateForm, takenPrefixes } from './SpaceCreateForm.js'
import { useTaskSelection } from '../hooks/useTaskSelection.js'
import { useTaskBulk, type ArchiveOne, type ArchivedNow } from '../hooks/useTaskBulk.js'
import { undoVerdict } from '../undo-rule.js'
import { bulkGate, bulkMenu, type BulkTarget } from '../bulk-model.js'
import { navTarget, rangeBetween, readingOrder, taskKeyOf, type NavLayout } from '../task-nav-model.js'
import { TaskBulkBar, TaskKeyHints } from './TaskBulkBar.js'

/** 사이드바 작업 줄이 여는 작업 — `itemId` 를 모르면(자동 링크) 키로 찾는다. */
export type TasksFocus = { seq: number; connectionId: string; itemId: string | null; key: string }

/** 앱 오른쪽 패널의 작업 상세 보기(LIFE-682) — App 이 준다. */
export type DetailPanel = {
  /** 패널 상세 보기 몸통 — 상세 host 가 여기 붙는다(아직 없으면 null). */
  slot: HTMLElement | null
  /** 패널이 열려 있고 상세 보기다. */
  shown: boolean
  /** 패널을 열고 상세 보기로. */
  show: () => void
  /** 패널 숨기기(선택 유지). */
  hide: () => void
  /** 작업 페이지 열기 — 터미널 화면에서 ⤢ 를 누르면 페이지를 열고 그 위 전체 모드(Q3). */
  openPage: () => void
}

const NO_DEFAULTS: WorkRepoDefault[] = []
import { Backlog, Board, ItemActionsContext, ListView, MoreBar, MultiSelectContext, ParentChipOf, ParentsContext, SpaceDot, WorkingList, capabilityGate, type BoardLane, type CardProps, type ColumnDragView, type ItemActions, type MoreState, type ParentsView, type WorkingView } from './TasksViews.js'

type BacklogSection = { id: 'board' | 'backlog'; label: string; rows: TasksRow[] }

const IDLE: ColumnDragView = { mode: 'idle', reason: null }
const NO_TRANSITION = '워크플로에 이 전이가 없습니다'
/** 묶기=부모 에서 다른 레인으로 놓기 — 끌어서 부모를 바꾸지 않는다(LIFE-745 C6, 쓰기 0). 부모는 상세 「부모」 칸에서 바꾼다(CORR-18 C4). */
const LANE_LOCKED = '부모 바꾸기는 상세 「부모」 칸에서 — 다른 부모 줄로는 옮길 수 없습니다'
const BUSY = '앞 변경을 출처가 확인하는 중…'
const DIFFERENT_SPACE_PARENT = '다른 스페이스의 부모입니다 — 부모 상세에서 자식을 만드세요'

/** 첫 실행 빈 화면(LIFE-860 C7ⓐ) — 비개발자 문(C8). */
const FIRST_SPACE_COPY = {
  title: '첫 스페이스를 만들어 보세요',
  body: '스페이스는 일감을 모아 두는 곳입니다. 이름을 정하면 일감 번호 앞에 붙일 접두사를 추천해 드립니다.',
  action: '스페이스 만들기',
}
/** 연결이 없을 때(C7ⓓ · H6) — 어느 출처든 같은 말(붙여넣을 것을 전제하지 않는다). */
const NO_CONNECTION_BODY = '설정 › 연결에서 작업 출처를 연결하면 작업을 볼 수 있습니다.'
/** 활성 프로필에 보이는 스페이스가 없을 때(CORR-59 R5) — 스페이스가 모두 다른 프로필에 지정됐다. */
const PROFILE_SPACES_BODY = '스페이스가 모두 다른 프로필에 지정되어 있습니다. 설정 › 연결에서 스페이스를 이 프로필이나 「모든 프로필」 로 지정하면 여기에 보입니다.'

const EMPTY_COPY: Record<EmptyCause, { title: string; body: string }> = {
  space: { title: '이 스페이스는 비어 있습니다', body: '연결한 출처에서 만든 작업이 여기에 나타납니다.' },
  search: { title: '검색 결과 없음', body: '다른 낱말이나 키로 찾아보세요.' },
  filter: { title: '필터에 맞는 작업이 없습니다', body: '필터를 지우면 다시 보입니다.' },
  working: { title: '작업 중인 worktree 가 없습니다', body: '브랜치 이름에 작업 키가 들어간 worktree 를 열면 여기에 모입니다.' },
}
/** 빈 스페이스(CORR-29 C4) — 로컬(자격 없는 출처)이면 만들기를 권한다. 다른 출처는 그 이름을 넣은 문구(`spaceEmptyBody`). */
const LOCAL_EMPTY_BODY = '첫 작업을 만들어 보세요.'
const LOCAL_EMPTY_ACTION = '작업 만들기'

export type TasksPageProps = {
  open: boolean
  repos: RepoRow[]
  activeRepoRoot: string | null
  shortcut: string | null
  /** 위층(설정·팔레트·모달)이 열려 있다 — 페이지 키 처리기가 아무 키도 받지 않는다(R1-G). */
  yieldKeys: boolean
  onClose: () => void
  onOpenSettings: () => void
  /** 작업 중 줄 · 칩 · 「열기」 · 시작 모달의 「worktree 열기」 — 모두 같은 경로(C1). */
  onOpenWorktree: (tree: Pick<WorkingTree, 'repoRoot' | 'path'>) => void
  /** 사이드바와 같은 안 읽음 pane 집합 — 링크된 worktree 점(LIFE-603 C10). */
  unreadPanes?: ReadonlySet<string>
  /** 「터미널에서 답하기」 — 페이지를 닫고 그 pane 으로. */
  onRevealPane?: (paneId: string) => void
  /** 사이드바 작업 줄 클릭 — 그 작업 상세를 연다(`seq` 가 바뀔 때마다 한 번). */
  focus?: TasksFocus | null
  detailPanel: DetailPanel
  /** 머리 오른쪽 끝 — 패널이 닫혀 있으면 여는 단추(LIFE-682 A8). App 이 준다. */
  headTail?: React.ReactNode
  /** 페이지 모달(만들기·시작)이 열리고 닫힐 때 — App 이 그동안 단축키를 막는다. */
  onModalChange?: (open: boolean) => void
  /** 상세 쓰기(연결 포함)가 그 연결에 성공했다(LIFE-755 r1·r2 — 페이지가 닫힌 채 패널 상세에서 고친 제목·상태·막힘을 사이드바 작업 줄이 다시 받게). */
  onItemWritten?: (connectionId: string) => void
  /** 활성 프로필에 보이는 스페이스인가(CORR-59) — `useTasksPage` 의 같은 칸. 없으면 모두 보임. */
  spaceShown?: (space: { connectionId: string; spaceKey: string }) => boolean
  /** 사용자가 활성 프로필을 바꾼 횟수(CORR-57 `switchSeq`) — 바뀌면 열린 상세의 스페이스를 다시 본다(CORR-59 R4②). */
  userProfileSwitch?: number
}

export function TasksPage({ open, repos, activeRepoRoot, shortcut, yieldKeys, onClose, onOpenSettings, onOpenWorktree, unreadPanes, onRevealPane, focus, detailPanel, headTail, onModalChange, onItemWritten, spaceShown = ALL_SPACES_SHOWN, userProfileSwitch = 0 }: TasksPageProps): React.JSX.Element {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const [menu, setMenu] = useState<'space' | 'kind' | 'priority' | 'parent' | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const notify = (notice: MoveNotice): void => {
    switch (notice.kind) {
      case 'moved': {
        const id = toast(
          <div className="tasks-toast" data-toast="moved">
            <span className="tasks-toast-label">{notice.label}</span>
            <button type="button" className="tasks-toast-undo" data-toast-undo="" onClick={() => { if (notice.undo()) toast.dismiss(id) }}>되돌리기</button>
          </div>,
          { duration: 6000 },
        )
        notice.bind?.(() => toast.dismiss(id))
        return
      }
      case 'undone':
        toast(<div className="tasks-toast" data-toast="undone">{notice.label}</div>, { duration: 4000 })
        return
      case 'failed':
        toast(<div className="tasks-toast is-error" data-toast="failed">{notice.message}</div>, { duration: 6000 })
        return
      case 'delayed':
        toast(<div className="tasks-toast" data-toast="delayed">{notice.message}</div>, { duration: 6000 })
        return
      case 'final':
        toast(<div className="tasks-toast" data-toast="final">{notice.label}</div>, { duration: 6000 })
        return
      case 'outside':
        // 한 자리(id)를 다시 쓴다 — 바깥 변경 줄은 늘 하나, 다른 토스트(되돌리기)는 그대로(CORR-32 C10).
        toast(<div className="tasks-toast" data-toast="outside">{notice.label}</div>, { id: 'tasks-outside', duration: 5000 })
        return
    }
  }
  const page = useTasksPage({ open, detailShown: detailPanel.shown, repos, activeRepoRoot, notify, unreadPanes, spaceShown })
  const { prefs, setPrefs, space, settings, groups, load, rows: receivedRows, banner, query, setQuery, selectedId, setSelectedId } = page
  // 화면 행(CORR-33) — 서버 필터 결과가 있는 스페이스는 그 결과(`page.shownRows`). 받아 둔 행(`receivedRows`)은 부모 필터 선택지에만 쓴다(R2 · C14).
  const rows = page.shownRows
  const all = space?.kind === 'all'

  // --- 상세 (LIFE-602 · LIFE-682) ---
  // 전체 모드(⤢)는 작업 페이지 위에서만 — 페이지가 닫혀 있으면 패널 상세다. 상세가 보이는 동안만 그리고 읽는다(A5 — 새 폴링 없음).
  const fullActive = open && prefs.detailFull && selectedId !== null
  const detailShown = detailPanel.shown
  const detailMounted = selectedId !== null && (fullActive || detailShown)
  const detailTarget = useMemo(() => (selectedId === null ? null : parseUid(selectedId)), [selectedId])
  const detail = useTaskDetail({ open: detailMounted, target: detailTarget, page, notify })
  // CORR-59 R4② — 사용자가 활성 프로필을 바꾸면(저장 읽기·지정 변경은 아니다) 열린 상세의 항목 스페이스가 새 프로필에서 가려졌는지 본다. 가려졌으면 닫는다.
  // 항목 스페이스를 아직 모르면(불러오는 중·패널이 숨어 상세를 안 읽음) 안 뒤 판정하고, 그 사이 다른 상세를 열었거나 다시 전환했으면 앞 판정을 버린다(C4⑤).
  // 판정 뒤 명시 이동으로 다시 여는 것은 막지 않는다(R2). 판정을 기다리는 동안 사용자가 명시로 다시 열면(같은 항목 포함 — 목록·focus·키 검색·상세 링크·부모 링크)
  // 그 열기가 이긴다 — 여는 자리(`openDetail`·`parents.open`)에서 대기 판정을 버린다(r2 R2-claude-2).
  const [switchCheck, setSwitchCheck] = useState<{ seq: number; uid: string } | null>(null)
  const switchSeen = useRef(userProfileSwitch)
  useEffect(() => {
    if (switchSeen.current === userProfileSwitch) return
    switchSeen.current = userProfileSwitch
    setSwitchCheck(selectedId === null ? null : { seq: userProfileSwitch, uid: selectedId })
  }, [userProfileSwitch])
  const checkedSpace = ((): string | null => {
    if (switchCheck === null || detailTarget === null) return null
    if (detail.item !== null && detail.item.id === detailTarget.itemId) return detail.item.spaceKey
    return receivedRows.find((row) => rowUid(row) === switchCheck.uid)?.item.spaceKey ?? null
  })()
  useEffect(() => {
    if (switchCheck === null) return
    // 다시 전환했으면(순번이 앞섬) 앞 판정은 위 효과가 같은 커밋에서 새 순번의 판정으로 **대체**한다 — 여기서 지우면 그 새 판정까지 지운다(r1 R1-claude-1).
    if (userProfileSwitch !== switchCheck.seq) return
    if (selectedId !== switchCheck.uid || detailTarget === null) {
      setSwitchCheck(null)
      return
    }
    if (checkedSpace === null) return
    setSwitchCheck(null)
    if (!spaceShown({ connectionId: detailTarget.connectionId, spaceKey: checkedSpace })) setSelectedId(null)
  }, [switchCheck, selectedId, userProfileSwitch, detailTarget, checkedSpace, spaceShown])
  const detailEscape = useRef<(() => boolean) | null>(null)
  /** 상세의 이동 확인(CORR-18 C7) — 본문 초안이 바뀐 채 카드·검색·닫기로 상세를 바꾸려 하면 상세가 묻는다. */
  const detailLeave = useRef<DetailLeave | null>(null)
  const leaveDetail = (action: () => void): void => {
    if (detailMounted && detailLeave.current?.(action) === true) return
    action()
  }
  // 상세 이동 이력(CORR-18 C8) — 상세가 보이는 동안 고른 작업의 바뀜을 쌓는다(상세 밖 이동 포함 — H6).
  const detailHistory = useDetailHistory({ selectedId, shown: detailMounted, select: setSelectedId })
  const openDetail = (uid: string): void => {
    setSwitchCheck(null)
    setSelectedId(uid)
    detailPanel.show()
  }
  // 상대 시간(작업 중 보기·마감·상세)은 페이지가 열렸거나 상세가 보이는 동안 분 단위로 흐른다(R2-P).
  const ticking = open || detailMounted
  useEffect(() => {
    if (!ticking) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [ticking])
  // 상세 host — 한 노드를 패널 자리와 페이지 전체 모드 자리 사이에서 옮긴다(portal 대상이 안 바뀌어 리마운트 없음).
  const [detailHost] = useState(() => {
    const element = document.createElement('div')
    element.className = 'task-detail-host'
    element.setAttribute('data-task-detail-host', '')
    return element
  })
  const fullSlotRef = useRef<HTMLDivElement | null>(null)
  const panelSlot = detailPanel.slot
  useLayoutEffect(() => {
    const place = fullActive ? fullSlotRef.current : panelSlot
    if (place === null) { detailHost.remove(); return }
    if (detailHost.parentNode === place) return
    // 노드를 옮기면 브라우저가 포커스를 body 로 돌리고 스크롤 그릇의 위치를 0 으로 되돌린다(r1 지적 7) — 옮기기 전 값을 잡아 되돌린다.
    const active = document.activeElement
    const focused = active instanceof HTMLElement && detailHost.contains(active) ? active : null
    const scroller = detailHost.querySelector<HTMLElement>('.issue-detail-scroll')
    const top = scroller?.scrollTop ?? 0
    place.appendChild(detailHost)
    if (scroller !== null) scroller.scrollTop = top
    if (focused !== null && document.activeElement !== focused) focused.focus({ preventScroll: true })
  }, [fullActive, panelSlot, detailHost])
  useEffect(() => () => detailHost.remove(), [detailHost])

  // --- 작업에서 시작 · 링크 (LIFE-603) ---
  const machine = settings?.machine ?? null
  const detailTrees = detail.item === null || detailTarget === null ? [] : treesFor({ trees: page.linked, connectionId: detailTarget.connectionId, itemId: detail.item.id, key: detail.item.key })
  const detailSource = detail.descriptor?.name ?? detail.connection?.name ?? '출처'
  const starter = useStartWork({ detail, repos, repoDefaults: settings?.repoDefaults ?? NO_DEFAULTS, activeRepoRoot, sourceName: detailSource, notifyFailure: (message) => notify({ kind: 'failed', message }) })
  // 활동의 PR 줄(C10) — 상세가 열릴 때 열린 채 기록된 PR 을 URL 로 다시 본다(사라진 worktree 의 머지). 브랜치 조회 쪽 다시 읽기는 아래 PR 상태 절.
  const reloadActivity = detail.reloadActivity
  const detailItemKey = detail.item?.key ?? null
  useEffect(() => {
    if (!detailMounted || detailTarget === null || detailItemKey === null) return
    let live = true
    void Promise.resolve()
      .then(() => window.corral.prRefreshItem({ connectionId: detailTarget.connectionId, itemId: detailTarget.itemId, itemKey: detailItemKey }))
      .then((result) => { if (live && result.ok && result.recorded > 0) reloadActivity() })
      .catch(() => undefined)
    return () => { live = false }
  }, [detailMounted, detailTarget, detailItemKey])
  // --- 보관·꺼내기·삭제 (LIFE-862) ---
  // 「보관된 작업」 보기 — 한 스페이스를 보는 동안만, 그 연결에 보관 능력이 보일 때만. 스페이스를 바꾸면 닫힌다.
  const [archivedOpen, setArchivedOpen] = useState(false)
  const [archivedSeq, setArchivedSeq] = useState(0)
  const spaceKeyOfPage = space === null ? '' : spaceId(space)
  useEffect(() => { setArchivedOpen(false) }, [spaceKeyOfPage])
  const archiveCap = space?.kind === 'space' ? settings?.connections.find((connection) => connection.id === space.connectionId)?.capabilities?.itemArchive ?? null : null
  const archivedSpace = space?.kind === 'space' && archiveCap !== null && archiveCap.state !== 'hidden' ? space : null
  const showArchived = archivedOpen && archivedSpace !== null
  const { setArchivedView } = page
  useEffect(() => { setArchivedView(showArchived) }, [showArchived, setArchivedView])
  // 상세의 ⋯ 메뉴가 보낸다 — 성공하면 목록·보관 목록을 다시 읽고, 지웠으면 선택을 비운다(지운 작업의 상세를 남기지 않는다). 상세는 단건을 다시 받는다.
  const manageTarget = useRef(detailTarget)
  manageTarget.current = detailTarget
  const reloadDetail = useRef(detail.reloadFromServer)
  reloadDetail.current = detail.reloadFromServer
  /** 보관 성공 토스트(되돌리기 포함 — 아래 `notifyArchived`) — 상세 ⋯ 메뉴(memo)가 최신 것을 부르게. */
  const archivedRef = useRef<(input: { target: { connectionId: string; itemId: string }; key: string }) => void>(() => {})
  const manage = useMemo((): DetailManage => ({
    send: async (call: WorkCall): Promise<string | null> => {
      const target = manageTarget.current
      if (target === null) return '작업을 고르지 않았습니다.'
      const response = await request({ requestId: `manage:${call.op}:${target.itemId}:${Date.now()}`, connectionId: target.connectionId, call })
      if (!response.ok) return response.error.message
      setArchivedSeq((value) => value + 1)
      void page.reload({ quiet: true })
      const result = response.result
      if (result.op === 'deleteItem') {
        if (manageTarget.current === target) setSelectedId(null)
        notify({ kind: 'final', label: `${result.key} 을(를) 지웠습니다` })
      } else if (result.op === 'archiveItem') {
        if (manageTarget.current === target) reloadDetail.current()
        archivedRef.current({ target, key: result.item.key })
      } else if (result.op === 'unarchiveItem') {
        if (manageTarget.current === target) reloadDetail.current()
        notify({ kind: 'final', label: `${result.item.key} 을(를) 보관에서 꺼냈습니다` })
      }
      return null
    },
  }), [page.reload, setSelectedId])
  const workActions = useMemo((): DetailWorkActions => ({ start: (mode) => starter.begin(mode), reveal: (paneId) => onRevealPane?.(paneId) }), [starter.begin, onRevealPane])
  // --- 카드·행 「▶ 시작」(CORR-30 C6) — 상세를 열지 않고 그 작업으로 시작 창. 상세와 같은 시작 경로(`useStartWork`)에 그 작업만 읽는 상세 모델을 따로 둔다
  // (선택·패널은 그대로 — R3). 그 작업을 읽으면 시작 창을 열고, 창이 닫히면 내린다. 보이는 상세의 작업이면 상세의 시작을 그대로 쓴다.
  const [cardStart, setCardStart] = useState<{ target: DetailTarget; begun: boolean } | null>(null)
  const cardDetail = useTaskDetail({ open: cardStart !== null, target: cardStart?.target ?? null, page, notify })
  const cardTrees = cardDetail.item === null || cardStart === null ? [] : treesFor({ trees: page.linked, connectionId: cardStart.target.connectionId, itemId: cardDetail.item.id, key: cardDetail.item.key })
  const cardStarter = useStartWork({ detail: cardDetail, repos, repoDefaults: settings?.repoDefaults ?? NO_DEFAULTS, activeRepoRoot, sourceName: cardDetail.descriptor?.name ?? cardDetail.connection?.name ?? '출처', notifyFailure: (message) => notify({ kind: 'failed', message }) })
  const cardItemId = cardDetail.item?.id ?? null
  const cardFailed = cardStart !== null && cardDetail.item === null && cardDetail.phase.state === 'error' ? (cardDetail.phase.message ?? '작업을 받지 못했습니다') : null
  useEffect(() => {
    if (cardStart === null || cardStart.begun || cardItemId !== cardStart.target.itemId) return
    cardStarter.begin('first')
    setCardStart({ ...cardStart, begun: true })
  }, [cardStart, cardItemId])
  useEffect(() => { if (cardStart?.begun === true && !cardStarter.open) setCardStart(null) }, [cardStart, cardStarter.open])
  useEffect(() => {
    if (cardFailed === null) return
    notify({ kind: 'failed', message: `시작 창을 열지 못했습니다 — ${cardFailed}` })
    setCardStart(null)
  }, [cardFailed])
  const startFromCard = (target: OpTarget): void => {
    if (detailMounted && selectedId === target.uid && detail.item !== null) { starter.begin('first'); return }
    if (cardStarter.open || cardStarter.running) return
    setCardStart({ target: { connectionId: target.connectionId, itemId: target.item.id }, begun: false })
  }
  // 사이드바 작업 줄 → 패널 상세 보기 + 그 작업(A4). 작업 id 를 모르면(자동 링크) 키로 한 번 찾는다. 페이지가 앱 시작부터 마운트돼 있어 페이지 열림을 기다리지 않는다 —
  // 작업 줄은 페이지를 열지 않는다(LIFE-755, 본문 그대로).
  const focusSeq = focus?.seq ?? 0
  useEffect(() => {
    if (focus == null) return
    // 사용자 조작이다 — 본문 초안이 바뀐 상세면 먼저 묻는다(C7, r1 D).
    if (focus.itemId !== null) { focusRef.current(itemUid({ connectionId: focus.connectionId, itemId: focus.itemId })); return }
    let live = true
    void window.corral.workRequest({ requestId: `focus-${focus.seq}-${Date.now()}`, connectionId: focus.connectionId, call: { op: 'findByKey', key: focus.key } }).then((response) => {
      if (!live || !response.ok || response.result.op !== 'findByKey' || response.result.item === null) return
      focusRef.current(itemUid({ connectionId: focus.connectionId, itemId: response.result.item.id }))
    })
    return () => { live = false }
  }, [focusSeq])
  /** 스페이스 키 → 이름·색 — 보이는 스페이스면 그 색 번호, 숨긴 스페이스도 설정 목록에서 이름을 찾는다. */
  const spaceOf = (spaceKey: string): { name: string; color: string | null; index: number } | null => {
    if (detailTarget === null) return null
    const row = groups.flatMap((group) => group.rows).find((entry) => entry.connectionId === detailTarget.connectionId && entry.key === spaceKey)
    if (row !== undefined) return { name: row.name, color: row.color, index: row.colorIndex }
    const spaces = settings?.connections.find((connection) => connection.id === detailTarget.connectionId)?.spaces ?? []
    const at = spaces.findIndex((entry) => entry.key === spaceKey)
    const known = spaces[at]
    return known === undefined ? null : { name: known.name, color: known.color, index: (at % 7) + 1 }
  }

  // --- 능력 ---
  const capsOf = (connectionId: string): WorkCapabilities | null => settings?.connections.find((connection) => connection.id === connectionId)?.capabilities ?? null
  /** 스페이스 하나의 능력(LIFE-605 C7) — 연결 능력을 그 스페이스 칸으로 좁힌다(같은 연결 안에서도 보드 없는 스페이스는 순서 흐림). */
  const spaceCapsOf = (row: TasksRow): WorkCapabilities | null => {
    const connection = settings?.connections.find((entry) => entry.id === row.space.connectionId)
    if (connection === undefined || connection.capabilities === null) return null
    return spaceCapabilities({ capabilities: connection.capabilities, space: connection.spaces?.find((entry) => entry.key === row.space.spaceKey) ?? null })
  }
  const shownCaps = useMemo(() => {
    if (settings === null || space === null) return []
    const ids = space.kind === 'all' ? settings.connections.map((connection) => connection.id) : [space.connectionId]
    return ids.flatMap((id) => {
      const caps = settings.connections.find((connection) => connection.id === id)?.capabilities
      return caps === null || caps === undefined ? [] : [caps]
    })
  }, [settings, space])
  const views = viewsFor(shownCaps)
  const viewReason = (entry: TasksView): string | null => viewDisabledReason({ capabilities: shownCaps, view: entry })
  const view: TasksView = views.includes(prefs.view) && viewReason(prefs.view) === null ? prefs.view : 'board'

  // --- 거르기 ---
  const passes = (item: WorkItem, connectionId: string, filters: TasksFilters = prefs.filters): boolean => passesFilters({ item, connectionId, filters, workingKeys: page.workingKeys, now })
  /**
   * 행 하나의 칩 거르기(R3) — 서버 필터 결과 행은 출처가 이미 맞춘 조건(아래 전체 → 부모)을 다시 보지 않는다. 나머지 칩은 같은 함수 그대로.
   * 찾는 중·실패한 스페이스는 받아 둔 행에 base 거르기(직계 부모·키·제목) 그대로(R4).
   */
  const appliedOf = (row: TasksRow): WorkListFilter | undefined => page.server.applied.get(spaceUid(row.space))
  const passesChips = (row: TasksRow): boolean => passes(row.item, row.space.connectionId, appliedOf(row)?.rootId === undefined ? prefs.filters : { ...prefs.filters, parent: null })
  const passesQuery = (row: TasksRow): boolean => appliedOf(row)?.text !== undefined || passesText({ item: row.item, query })
  // 키 일치(E2) — 필터를 우회하지 않고(R1-I), 정확히 그 키인 작업은 맨 앞 영역으로 옮기고 나머지 목록에서 뺀다(R1-J).
  // 「아래 전체」 가 걸린 스페이스의 키 일치는 부모 칩 대신 그 결과(자손 전부)에 드는지로 본다 — 갈래를 따른다(리뷰 r2 SC2-4).
  const subtreeUids = new Set(rows.filter((row) => appliedOf(row)?.rootId !== undefined).map(rowUid))
  const hits = page.hits.filter((hit) => {
    if (page.server.applied.get(spaceUid({ connectionId: hit.connectionId, spaceKey: hit.item.spaceKey }))?.rootId === undefined) return passes(hit.item, hit.connectionId)
    return passes(hit.item, hit.connectionId, { ...prefs.filters, parent: null }) && subtreeUids.has(itemUid({ connectionId: hit.connectionId, itemId: hit.item.id }))
  })
  const hitUids = new Set(hits.map((hit) => itemUid({ connectionId: hit.connectionId, itemId: hit.item.id })))
  const filtered = useMemo(
    () => rows.filter((row) => passesChips(row) && passesQuery(row) && !hitUids.has(rowUid(row))),
    [rows, prefs.filters, page.workingKeys, now, query, page.hits, page.server],
  )
  // 오래된 완료 숨김(LIFE-702) — 보드·백로그 보기에서 검색어가 없을 때만. 필터·프리셋은 풀지 않는다.
  // 숨긴 건수 안내 「N건 숨김 · 보이기」(CORR-29 C3) — 「보이기」 는 이 실행 안의 화면 토글이다(영속하지 않는다). 켜면 숨기지 않는다.
  const [shelfOpen, setShelfOpen] = useState(false)
  const shelfApplies = (view === 'board' || view === 'backlog') && query.trim().length === 0
  const shelving = shelfApplies && !shelfOpen
  const onShelf = (item: WorkItem): boolean => !shelving || !isHiddenOnBoard({ item, now })
  // `now` 는 `filtered` 도 이미 의존하지만, 이 계산이 직접 쓰는 값이라 의존 목록에 둔다(LIFE-702 G4).
  const shelved = useMemo(() => (shelving ? filtered.filter((row) => onShelf(row.item)) : filtered), [filtered, shelving, now])
  // 숨긴 행은 세지 않는다 — 필터를 통과한 숨긴 행만 남은 빈 상태가 「검색 결과 없음」 으로 꾸며지지 않게(LIFE-702 H4 — G4 에서 뺀 것을 되살림).
  const afterFilter = useMemo(() => rows.filter((row) => passesChips(row) && onShelf(row.item)).length, [rows, prefs.filters, page.workingKeys, now, shelving, page.server])
  const statuses: WorkStatus[] = load.data.length === 1 ? (load.data[0]?.statuses ?? []) : []
  const kinds = useMemo(() => {
    const map = new Map<string, string>()
    for (const entry of load.data) for (const kind of entry.kinds) map.set(kind.key, kind.label)
    return [...map.entries()].map(([key, label]) => ({ key, label }))
  }, [load.data])

  // --- 작업 중 ---
  // 스페이스 범위 → 공통 필터(R1-I) → 글자 거르기 순으로 세 단계를 나눠 센다 — 빈 상태 원인(작업 중 없음 vs 필터 vs 검색)을 가린다(R2-H·R3-H).
  // 「전체」 에서도 숨긴 스페이스(보이는 스페이스 목록에 없는 곳)의 작업은 뺀다(R3-G, C2). 아직 못 찾은 항목은 스페이스를 모르니 연결만 본다.
  const visibleSpaces = new Set(groups.flatMap((group) => group.rows.map((entry) => `${entry.connectionId}::${entry.key}`)))
  const workingInSpace: WorkingView[] = page.workingEntries.flatMap((entry) => {
    const lookup = page.working.get(`${entry.connectionId}::${entry.key}`) ?? { state: 'loading' }
    if (space === null) return []
    if (space.kind === 'space') {
      if (entry.connectionId !== space.connectionId) return []
      if (lookup.state === 'found' && lookup.item.spaceKey !== space.spaceKey) return []
    } else if (lookup.state === 'found' && !visibleSpaces.has(`${entry.connectionId}::${lookup.item.spaceKey}`)) {
      return []
    }
    return [{ entry, lookup }]
  })
  // 같은 필터(R1-I) — 작업을 찾았으면 그 작업으로, 아직 못 찾았으면(찾는 중·없음·실패) 「작업 중」 밖의 필터가 켜져 있을 때 뺀다.
  const workingScoped = workingInSpace.filter(({ entry, lookup }) => (lookup.state === 'found' ? passes(lookup.item, entry.connectionId) : !filtersActive({ ...prefs.filters, working: false })))
  const workingAfterFilter = workingScoped.length
  // 글자 거르기 — 찾은 작업은 키·제목으로, 아직 못 찾은 항목(찾는 중·없음·실패)은 키·브랜치로(R2-H). 키 일치 결과는 위에 따로 보인다
  // (작업 중 항목은 worktree 열기 버튼을 갖고 있어 겹쳐도 빼지 않는다).
  const workingViews = workingScoped.filter(({ entry, lookup }) => (lookup.state === 'found'
    ? passesText({ item: lookup.item, query })
    : workingTextMatches({ key: entry.key, branches: entry.trees.map((tree) => tree.branch), query })))

  // --- PR 상태 (LIFE-624) — 칩이 지금 보이는 면의 worktree 만 묻는다: 작업 중 보기에 그려진 행 · 열린 상세 실행 영역의 행(C11 · r1 c1-3).
  // 페이지가 열려 있어도 보드·백로그·리스트 보기면 작업 중 행은 묻지 않는다. 새 줄이 남았으면(recorded) 상세 활동을 다시 읽는다(C8).
  const pr = usePrStatus({ targets: prTargets({ workingTrees: open && view === 'working' ? workingViews.flatMap(({ entry }) => entry.trees) : [], detailTrees: detailMounted ? detailTrees : [] }) })
  const links = useMemo((): WorkLinksView => ({ trees: page.linked, open: onOpenWorktree, machine, pr: pr.lookups }), [page.linked, onOpenWorktree, machine, pr.lookups])
  useEffect(() => {
    if (pr.recordedSeq > 0 && detailMounted) reloadActivity()
  }, [pr.recordedSeq])

  // --- 부모 (LIFE-745) ---
  // 받은 행에 없는 부모만 단건으로 보충한다 — 보드·백로그·리스트 행, 키 일치 결과, 작업 중 머리의 부모. 스페이스 자료를 다시 읽으면 다시 받는다.
  // 부모를 찾을 행 — 받아 둔 행 + 서버 결과에만 있는 행(결과의 부모가 받아 둔 쪽에 있으면 단건으로 다시 묻지 않는다).
  const knownRows = useMemo(() => {
    const seen = new Set(receivedRows.map(rowUid))
    return [...receivedRows, ...rows.filter((row) => !seen.has(rowUid(row)))]
  }, [receivedRows, rows])
  const parentNeeds = missingParents({
    entries: [
      ...rows.map((row) => ({ connectionId: row.space.connectionId, item: row.item })),
      ...page.hits.map((hit) => ({ connectionId: hit.connectionId, item: hit.item })),
      ...workingInSpace.flatMap(({ entry, lookup }) => (lookup.state === 'found' ? [{ connectionId: entry.connectionId, item: lookup.item }] : [])),
    ],
    rows: knownRows,
  })
  const fetchedParents = useParentLookup({ needs: parentNeeds, epoch: `${load.spaceId ?? ''}#${page.readSeq}`, active: open })
  const parentOfRow = (row: TasksRow): ParentInfo | null => parentInfo({ connectionId: row.space.connectionId, item: row.item, rows: knownRows, fetched: fetchedParents })
  const parents = useMemo((): ParentsView => ({
    parentOf: ({ connectionId, item }) => parentInfo({ connectionId, item, rows: knownRows, fetched: fetchedParents }),
    open: (uid) => leaveRef.current(() => {
      setSwitchCheck(null)
      setSelectedId(uid)
    }),
    statusLabel: (parent) => {
      if (parent.lookup.state !== 'found') return null
      const { item } = parent.lookup
      const statuses = load.data.find((entry) => entry.connectionId === parent.connectionId && entry.spaceKey === item.spaceKey)?.statuses ?? []
      return statuses.find((status) => status.key === item.statusKey)?.label ?? CATEGORY_LABEL[item.category]
    },
  }), [knownRows, fetchedParents, load.data, setSelectedId])
  const leaveRef = useRef(leaveDetail)
  leaveRef.current = leaveDetail
  /** 사이드바 작업 줄 진입 — 지금 보는 작업이면 확인 없이 패널만 보인다(r2 R2-C), 다른 작업이면 초안 확인(C7). */
  const focusDetail = (uid: string): void => {
    if (uid === selectedId) openDetail(uid)
    else leaveDetail(() => openDetail(uid))
  }
  const focusRef = useRef(focusDetail)
  focusRef.current = focusDetail
  // 받아 둔 목록 기준(R2 · C14) — 서버 필터로 선택지가 줄거나 늘지 않는다.
  const parentChoices = useMemo(() => parentOptions({ rows: receivedRows, fetched: fetchedParents }), [receivedRows, fetchedParents])
  /** 「아래 전체」 갈래를 못 쓰는 이유 — 고른 부모 연결의 능력(CORR-33). */
  const scopeBlocked = subtreeBlocked({ settings, parentUid: prefs.filters.parent })
  // 막힌 출처의 부모면 갈래는 직계로 그린다(저장된 갈래가 아래 전체여도 동작은 직계다 — SC3-6).
  const parentScope = scopeBlocked === null ? parentScopeOf(prefs.filters) : 'direct'
  /** 수가 받은 것만의 집계인가(CORR-33 C10) — 보드 칸·띠·레인·백로그 수에 「받은 것」. */
  const countPartial = partialData(page.shown)

  // --- 끌기 (C7·C8) ---
  const writeBlockOf = (connectionId: string): string | null => {
    const status = settings?.connections.find((connection) => connection.id === connectionId)?.status ?? null
    if (banner !== null && (banner.kind === 'forbidden' || banner.kind === 'offline' || banner.kind === 'auth')) return writeBlock(banner.kind === 'offline' ? 'offline' : banner.kind)?.reason ?? null
    return writeBlock(status)?.reason ?? null
  }
  // --- 만들기 (LIFE-604) ---
  const creator = useQuickCreate({
    page,
    space,
    writeBlockOf,
    openItem: (target) => leaveDetail(() => openDetail(itemUid(target))),
    notifyFailure: (message) => notify({ kind: 'failed', message }),
    onCreated: ({ connectionId, item }) => {
      const uid = itemUid({ connectionId, itemId: item.id })
      // 열린 상세의 자식으로 만들었으면(C12) 상세 자식 목록을 다시 읽는다.
      if (detailTarget !== null && detailTarget.connectionId === connectionId && item.parentId === detailTarget.itemId) detail.reloadChildren()
      const id = toast(
        <div className="tasks-toast" data-toast="created">
          <span className="tasks-toast-label">{item.key} 를 만들었습니다</span>
          <button type="button" className="tasks-toast-undo" data-toast-open="" onClick={() => { leaveDetail(() => openDetail(uid)); toast.dismiss(id) }}>열기</button>
        </div>,
        { duration: 6000 },
      )
    },
  })
  const createBlocked = creator.blockedReason()
  // 스페이스 만들기 폼(LIFE-860) — 스페이스 메뉴의 「+ 스페이스 만들기」 · 첫 실행 빈 화면이 연다. `origin` = 폼을 연 때의 스페이스(만든 뒤 전환의 적용 조건 — useTasksPage `adoptSpace`).
  const [spaceCreate, setSpaceCreate] = useState<{ connectionId: string; origin: TasksSpace | null } | null>(null)
  const openSpaceCreate = (connectionId: string): void => {
    setMenu(null)
    setSpaceCreate({ connectionId, origin: space })
  }
  const spaceCreateConnection = spaceCreate === null ? null : settings?.connections.find((connection) => connection.id === spaceCreate.connectionId) ?? null
  /** 이 연결에서 스페이스를 만들 수 있나 — 능력이 켜져 있고 목록을 안다(추천이 기존 접두사와 겹치지 않게). */
  const canCreateSpace = (connectionId: string): boolean => {
    const connection = settings?.connections.find((entry) => entry.id === connectionId)
    return connection !== undefined && connection.capabilities?.spaceCreate.state === 'on' && connection.spaces !== null
  }
  /** 폼이 만들기 답을 기다리는 중 — 그동안 배경 클릭으로 닫지 않는다(답·전환을 버리지 않게, LIFE-860 r1 H). */
  const [spaceCreateBusy, setSpaceCreateBusy] = useState(false)
  // 페이지가 닫히면 만들기 모달·인라인 입력도 닫는다 — 보이지 않는 모달이 앱의 Esc 를 가로채지 않게(R1-I). 글은 초안으로 남는다.
  // 스페이스 만들기 모달도 같다(LIFE-860 r1 A) — 남으면 `overlay` 가 참으로 남아 앱 단축키·터미널 포커스를 막는다. 답이 늦게 오면 폼이 없어 버려지고, 전환도 `adoptSpace` 의 열림 조건이 버린다.
  const closeCreate = creator.close
  const closeInline = creator.closeInline
  useEffect(() => {
    if (open) return
    closeCreate()
    closeInline()
    setSpaceCreate(null)
    setSpaceCreateBusy(false)
  }, [open, closeCreate, closeInline])

  // 끄는 행 — 끌기 id 는 `(연결, 작업 id)`(R1-L). 놓기 판정은 이 행을 **인자로** 받는다(R1-A: 놓기 전에 지우면 판정이 idle 로 끝났다).
  const dragRow = useRef<TasksRow | null>(null)
  const { drag, onMouseDown } = useTaskDrag({
    rootRef,
    // 페이지가 닫히거나 위층(설정·팔레트·모달)이 열리면 끄는 중이라도 취소한다(R2-K).
    active: open && !yieldKeys,
    scope: space === null ? '' : spaceId(space),
    onStart: (uid) => {
      const row = rows.find((entry) => rowUid(entry) === uid) ?? null
      dragRow.current = row
      if (row !== null) void page.beginDrag(row, capsOf(row.space.connectionId)?.transition.mode ?? 'any')
    },
    onEnd: () => page.endDrag(),
    onDrop: (drop) => {
      const row = dragRow.current
      if (row !== null) commitDrop({ row, drop })
      dragRow.current = null
    },
  })
  // 확인 안 된 쓰기가 있는 카드·상세가 다시 받는 중인 카드는 잠근다 — 손잡이 흐림 + 이유(R2-A · R6-D).
  const lockOf = (row: TasksRow): string | null => writeBlockOf(row.space.connectionId) ?? (page.busy.has(rowUid(row)) ? BUSY : null) ?? (page.reading.has(rowUid(row)) ? `${DETAIL_READING}…` : null)
  const handleOf = (row: TasksRow): CardProps['handle'] => ({
    blocked: lockOf(row),
    onMouseDown: (event) => onMouseDown(rowUid(row), event, lockOf(row)),
  })
  // --- 카드·행 조작 (CORR-30) — 메뉴·칸 편집·시작 버튼·완료 칸 갈래. 잠금 이유는 끌기 손잡이와 같다(R2). ---
  const lockFor = ({ connectionId, uid }: { connectionId: string; uid: string }): string | null => writeBlockOf(connectionId) ?? (page.busy.has(uid) ? BUSY : null) ?? (page.reading.has(uid) ? `${DETAIL_READING}…` : null)
  /**
   * 보관·꺼내기 한 건(토스트 없이) — 상세 ⋯ 메뉴·우클릭 「보관」·일괄 보관(CORR-31)과 그 되돌리기가 같은 요청을 쓴다. 열린 상세가 그 작업이면 상세가 단건을 다시 받는다.
   * 목록·보관 목록 다시 읽기는 부르는 쪽이 한 번(`afterArchive`).
   */
  const archiveCall = (op: 'archiveItem' | 'unarchiveItem'): ArchiveOne => async (target) => {
    const response = await request({ requestId: `manage:${op}:${target.itemId}:${Date.now()}`, connectionId: target.connectionId, call: { op, itemId: target.itemId } })
    if (!response.ok) return { ok: false, message: response.error.message }
    if (response.result.op !== op) return { ok: false, message: '출처 응답 모양이 다릅니다.' }
    const shown = manageTarget.current
    if (shown !== null && itemUid(shown) === itemUid(target)) reloadDetail.current()
    return { ok: true, key: response.result.item.key }
  }
  const archiveOne = archiveCall('archiveItem')
  const unarchiveOne = archiveCall('unarchiveItem')
  /** 보관 되돌리기의 값 검사(CORR-34 R2 보관 행) — 누를 때 단건 읽기 1회(그 전 바깥 신호를 다 본다 — R1 ②). */
  const archivedNow: ArchivedNow = async (target) => {
    const response = await request({ requestId: `undo-archive:${target.itemId}:${Date.now()}`, connectionId: target.connectionId, call: { op: 'getItem', itemId: target.itemId } })
    if (!response.ok) return { state: 'failed', message: response.error.message }
    if (response.result.op !== 'getItem') return { state: 'failed', message: '출처 응답 모양이 다릅니다.' }
    return response.result.item.archived === true ? { state: 'archived' } : { state: 'changed' }
  }
  const afterArchive = (): void => {
    setArchivedSeq((value) => value + 1)
    void page.reload({ quiet: true })
  }
  /**
   * 단건 보관 성공 토스트 — 「되돌리기」 = `unarchiveItem` 1회(CORR-31 C11, 묶음 코디 결정 — 일괄 보관과 같은 되돌리기). 보관한 작업은 목록에서 빠지는 것이 정상이라
   * 「목록에 있나」 는 보지 않는다. R1 한 규칙(CORR-34): ① 쓰기 잠금(연결 막힘)이면 보내지 않고 단추를 남긴다. ②·③ = 누를 때 단건 읽기 1회 —
   * 보관된 채가 아니면(그 뒤 꺼내짐) 보내지 않고 단추를 거둔다, 읽기 실패면 보내지 않고 단추를 남긴다(R2 — 쓰기 0). 읽는 동안 다시 누르면 받지 않는다.
   */
  const notifyArchived = ({ target, key }: { target: { connectionId: string; itemId: string }; key: string }): void => {
    let dismiss: () => void = () => {}
    let checking = false
    notify({
      kind: 'moved',
      label: `${key} 을(를) 보관했습니다`,
      bind: (close) => { dismiss = close },
      undo: () => {
        if (checking) return false
        const verdict = undoVerdict({ lock: writeBlockOf(target.connectionId), outside: null, holds: () => true })
        if (verdict.kind === 'skip') { notify({ kind: 'failed', message: `${key} — ${verdict.reason}` }); return !verdict.keep }
        checking = true
        void archivedNow(target).then(async (read) => {
          checking = false
          if (read.state === 'failed') { notify({ kind: 'failed', message: `${key} — 보관 상태를 확인하지 못해 되돌리지 않았습니다(${read.message}). 다시 되돌리세요.` }); return }
          const settled = undoVerdict({ lock: null, outside: null, holds: () => read.state === 'archived' })
          dismiss()
          if (settled.kind === 'skip') { notify({ kind: 'failed', message: `${key} — ${settled.reason}` }); return }
          const result = await unarchiveOne(target)
          if (!result.ok) { notify({ kind: 'failed', message: `${key} — ${result.message}` }); return }
          afterArchive()
          notify({ kind: 'undone', label: `${key} 을(를) 보관에서 꺼냈습니다` })
        })
        return false
      },
    })
  }
  archivedRef.current = notifyArchived
  /** 우클릭 「보관」 — 상세 ⋯ 메뉴의 보관과 같은 경로(CORR-30 C4) · 같은 토스트(되돌리기 포함). */
  const archiveFromMenu = async (target: { connectionId: string; itemId: string }): Promise<string | null> => {
    const result = await archiveOne(target)
    if (!result.ok) return result.message
    afterArchive()
    notifyArchived({ target, key: result.key })
    return null
  }
  const ops = useItemOps({
    // 메뉴·편집기 대상 찾기는 화면 행으로 — 서버 결과에만 있는 행도 메뉴가 열려 있다(CORR-33 C13).
    page: { ...page, rows }, open,
    spaceCapsOf: ({ connectionId, spaceKey }) => {
      const connection = settings?.connections.find((entry) => entry.id === connectionId)
      if (connection === undefined || connection.capabilities === null) return null
      return spaceCapabilities({ capabilities: connection.capabilities, space: connection.spaces?.find((entry) => entry.key === spaceKey) ?? null })
    },
    lockOf: lockFor, notify, archive: archiveFromMenu, start: startFromCard, openTree: onOpenWorktree,
  })
  const itemActions: ItemActions = {
    menu: ({ event, target }) => ops.openMenu({ target, anchor: event.type === 'contextmenu' && 'clientX' in event ? { x: event.clientX, y: event.clientY, opener: event.currentTarget } : anchorOf(event.currentTarget) }),
    cell: ({ event, target, field }) => ops.openCell({ target, field, anchor: anchorOf(event.currentTarget) }),
    cellBlock: ops.cellBlock,
    trees: (target) => ops.treesOf(target),
    start: startFromCard,
    open: onOpenWorktree,
    openTrees: ({ event, target }) => ops.openTrees({ target, anchor: anchorOf(event.currentTarget) }),
  }
  /** 마지막 포인터 자리 — 완료 칸 놓기의 갈래 고르기를 놓은 자리에 띄운다(C12). */
  const pointer = useRef({ x: 0, y: 0 })
  /** 완료 칸에 놓기 — 갈래를 고를 수 있는 출처(능력 `resolution` on)면 고른 뒤 보낸다(C12). Jira 등 꺼진 출처·완료 아닌 칸은 지금처럼 즉시. */
  const asksResolution = ({ row, statusKey }: { row: TasksRow; statusKey: string }): boolean => {
    if (spaceCapsOf(row)?.resolution.state !== 'on') return false
    return row.space.statuses.find((status) => status.key === statusKey)?.category === 'done'
  }
  /** 상태 전이 막힘 이유 — 허용 전이만인 출처는 그 작업의 허용 전이를 **받은 뒤에만** 연다(받는 중·실패 = 흐림, fail-closed). */
  const transitionBlock = (row: TasksRow, statusKey: string): string | null => {
    if (capsOf(row.space.connectionId)?.transition.mode !== 'allowed' || statusKey === row.item.statusKey) return null
    const known = page.transitions
    if (known === null || known.uid !== rowUid(row) || known.state === 'loading') return '허용 전이를 받는 중…'
    if (known.state === 'error') return `허용 전이를 받지 못했습니다 — ${known.message}`
    if (known.keys.includes(statusKey)) return null
    // 출처가 이유를 준 막힌 전이(LIFE-605 — 필수 필드를 묻는 전이)는 그 이유를.
    return known.blocked.find((entry) => entry.statusKey === statusKey)?.reason ?? NO_TRANSITION
  }
  const statusesOf = (row: TasksRow): WorkStatus[] => row.space.statuses
  const columnView = (column: BoardColumn): ColumnDragView => (dragRow.current === null ? IDLE : columnViewFor({ row: dragRow.current, column }))
  const columnViewFor = ({ row, column }: { row: TasksRow; column: BoardColumn }): ColumnDragView => {
    // 묶기=부모 — 레인 사이 놓기는 막는다(부모 바꾸기 금지, C6). 레인 안은 묶기 없음과 같다.
    // 이유 문구는 포인터가 올라간 칸에만(R1-1) — 다른 레인 칸 전부가 끌기 시작과 함께 문구를 늘려 보드를 밀지 않게.
    if (column.lane !== null && column.lane !== (parentOfRow(row)?.uid ?? 'none')) return { mode: 'blocked', reason: LANE_LOCKED, hoverOnly: true }
    const intent = boardDropIntent({ row, column, afterId: null, statusesOf })
    switch (intent.kind) {
      case 'none':
        return { mode: 'blocked', reason: column.unmapped ? '칸 없는 상태로는 옮길 수 없습니다' : NO_TRANSITION }
      case 'status': {
        const reason = transitionBlock(row, intent.statusKey)
        return reason === null ? { mode: 'target', reason: null } : { mode: 'blocked', reason }
      }
      case 'reorder': {
        const order = capabilityGate(spaceCapsOf(row), 'order')
        if (order.state === 'on') return { mode: 'target', reason: null }
        return order.state === 'disabled' ? { mode: 'blocked', reason: `순서를 바꿀 수 없습니다 — ${order.reason}` } : { mode: 'source', reason: null }
      }
      case 'placement':
        return IDLE
    }
  }
  const sectionView = (id: 'board' | 'backlog'): ColumnDragView => (dragRow.current === null ? IDLE : sectionViewFor({ row: dragRow.current, id }))
  const sectionViewFor = ({ row, id }: { row: TasksRow; id: 'board' | 'backlog' }): ColumnDragView => {
    const same = (row.item.placement ?? 'board') === id
    const gate = capabilityGate(spaceCapsOf(row), same ? 'order' : 'placement')
    if (gate.state === 'on') return { mode: 'target', reason: null }
    if (gate.state === 'hidden') return { mode: 'source', reason: null }
    return { mode: 'blocked', reason: same ? `순서를 바꿀 수 없습니다 — ${gate.reason}` : gate.reason }
  }
  /**
   * 놓인 번호 → 「이 작업 뒤로」. **같은 연결·스페이스의 작업만** 기준으로 삼는다(R2-L) — 「전체」 칸에는 다른 연결 작업이 섞여 있고,
   * 그 id 는 이 연결에서 뜻이 없다. 놓인 자리 앞의 같은 스페이스 작업이 있으면 그 뒤로, 없으면 뒤쪽 첫 같은 스페이스 작업의 (스페이스 전체 순서에서) 앞 작업, 그것도 없으면 null.
   */
  const afterIdFor = ({ row, laneRows, index }: { row: TasksRow; laneRows: TasksRow[]; index: number }): string | null => {
    const others = laneRows.filter((entry) => rowUid(entry) !== rowUid(row))
    const sameSpace = (entry: TasksRow): boolean => entry.space.connectionId === row.space.connectionId && entry.space.spaceKey === row.space.spaceKey
    const previous = others.slice(0, index).filter(sameSpace).at(-1)
    if (previous !== undefined) return previous.item.id
    const first = others.slice(index).find(sameSpace)
    if (first === undefined) return null
    const global = [...row.space.items].filter((item) => item.id !== row.item.id).sort(compareRank)
    const at = global.findIndex((item) => item.id === first.item.id)
    return at > 0 ? (global[at - 1]?.id ?? null) : null
  }
  const commitDrop = ({ row, drop }: { row: TasksRow; drop: TaskDrop }): void => {
    let intent: DragIntent = { kind: 'none' }
    if (drop.zone.startsWith('col:')) {
      const column = (boardLanes?.flatMap((lane) => lane.bands) ?? bands).flatMap((band) => band.columns).find((entry) => columnZone(entry) === drop.zone)
      if (column === undefined || columnViewFor({ row, column }).mode !== 'target') return
      const afterId = afterIdFor({ row, laneRows: column.rows, index: drop.index })
      intent = boardDropIntent({ row, column, afterId, statusesOf })
      if (intent.kind === 'reorder' && unchangedPosition({ row, laneRows: column.rows, index: drop.index })) return
      // 완료 칸(C12) — 카드는 원래 칸에 남고(낙관 이동 없음) 놓은 자리에 「완료함 / 취소함」. 고르기 전에는 쓰기 0(R3).
      if (intent.kind === 'status' && asksResolution({ row, statusKey: intent.statusKey })) {
        // 닫힌 뒤 포커스 자리 = 끌던 카드(R3 — 카드는 원래 칸에 남아 있다).
        const uid = rowUid(row)
        const opener = [...document.querySelectorAll<HTMLElement>('[data-tasks-board] [data-drag-item]')].find((element) => element.getAttribute('data-drag-item') === uid) ?? null
        ops.askResolution({ uid, key: row.item.key, statusKey: intent.statusKey, anchor: { x: pointer.current.x, y: pointer.current.y, opener } })
        return
      }
    } else if (drop.zone.startsWith('sec:')) {
      const id = drop.zone === 'sec:backlog' ? 'backlog' : 'board'
      if (sectionViewFor({ row, id }).mode !== 'target') return
      const section = backlogSections.find((entry) => entry.id === id)
      if (section === undefined) return
      if ((row.item.placement ?? 'board') !== id) intent = { kind: 'placement', placement: id }
      else if (!unchangedPosition({ row, laneRows: section.rows, index: drop.index })) intent = { kind: 'reorder', afterId: afterIdFor({ row, laneRows: section.rows, index: drop.index }) }
    }
    if (intent.kind !== 'none') void page.move({ row, intent })
  }

  // --- 보기 자료 ---
  const placementHidden = shownCaps.length > 0 && shownCaps.every((caps) => caps.placement.state === 'hidden')
  // 숨긴 건수(C3ⓐ) — 필터를 통과하고 이 보기에 들어갈(보드는 백로그 배치 제외) 오래된 완료. 받아 둔 행 기준.
  const inView = (row: TasksRow): boolean => view !== 'board' || placementHidden || row.item.placement !== 'backlog'
  const shelfCount = shelfApplies ? filtered.filter((row) => inView(row) && isHiddenOnBoard({ item: row.item, now })).length : 0
  const boardRows = placementHidden ? shelved : shelved.filter((row) => row.item.placement !== 'backlog')
  const bands = useMemo(() => boardBands({ rows: boardRows, statuses, all }), [boardRows, statuses, all])
  // 묶기=부모(LIFE-745 C5) — 레인마다 묶기 없음과 같은 칸 구성, 칸마다 그 레인의 카드만.
  const boardLanes = useMemo((): BoardLane[] | null => {
    if (prefs.swimlane !== 'parent') return null
    // 완료 레인은 진행 레인 뒤·「부모 없음」 앞(LIFE-746) — 완료 판정은 레인 머리 진행과 같은 행(`rows`)으로.
    // 검색 중(레인 = 일치 카드만)이거나 상세가 열린 카드가 든 레인은 완료여도 기본 펼침(r1 지적 1).
    const searching = query.trim().length > 0
    return boardLaneOrder({ lanes: parentLanes({ rows: boardRows, parentOf: parentOfRow }), rows: page.progressRows }).map(({ lane, complete }) => ({
      lane, complete, reveal: searching || (detailMounted && lane.rows.some((row) => rowUid(row) === selectedId)), bands: laneBands({ bands, lane }),
    }))
  }, [prefs.swimlane, boardRows, bands, rows, page.progressRows, fetchedParents, query, detailMounted, selectedId])
  // 레인 토글 기록(LIFE-746 C1 ⓒ) — 보드가 빠지는 보기 전환·빈 상태를 넘어 이 페이지가 살아 있는 동안 남는다. 영속하지 않는다.
  // 부모 레인 id(부모 uid)는 연결·부모로 이미 유일하다. 「부모 없음」 은 스페이스·「전체」 마다 다른 레인이라 지금 보는 범위로 가른다(r2 지적 1).
  const [laneToggles, setLaneToggles] = useState<ReadonlyMap<string, boolean>>(new Map())
  const toggleKey = (laneId: string): string => (laneId === 'none' ? `none@${space === null ? '' : spaceId(space)}` : laneId)
  const shownToggles = new Map((boardLanes ?? []).flatMap(({ lane }): [string, boolean][] => {
    const folded = laneToggles.get(toggleKey(lane.id))
    return folded === undefined ? [] : [[lane.id, folded]]
  }))
  const backlogSections = useMemo((): BacklogSection[] => {
    const sorted = [...shelved].sort((a, b) => compareRank(a.item, b.item))
    return [
      { id: 'board', label: '보드', rows: sorted.filter((row) => row.item.placement !== 'backlog') },
      { id: 'backlog', label: '백로그', rows: sorted.filter((row) => row.item.placement === 'backlog') },
    ]
  }, [shelved])
  const listPrefs = listPrefsOf(prefs)
  const listGroups = useMemo(() => groupRows({ rows: sortRows({ rows: filtered, sort: prefs.sort, dir: listPrefs.sortDir }), group: prefs.group, statuses, all, parentOf: parentOfRow }), [filtered, prefs.sort, listPrefs.sortDir, prefs.group, statuses, all, rows, fetchedParents])
  // 리스트 열(C14) — 고를 수 있는 열(스페이스는 「전체」 에서만) 중 끄지 않은 것, 정한 순서대로.
  const listColumns: TasksColumn[] = TASKS_COLUMNS.filter((column) => (column !== 'space' || all) && !listPrefs.hidden.includes(column))

  // --- 키 이동 · 다중 선택 · 일괄 (CORR-31) ---
  // 지금 그려진 배치 — 렌더마다 보기 자료로 새로 만든다(R4 「키 이동」 — 캐시하지 않는다). 접힌 레인·숨긴 완료·필터로 빠진 작업은 없다.
  // 「작업 중」 보기·보관함은 범위 밖(이동·다중 선택 없음).
  const columnsOf = (laneBands: { columns: BoardColumn[] }[]): string[][] => laneBands.flatMap((band) => band.columns.map((column) => column.rows.map(rowUid)))
  const navLayout = ((): NavLayout | null => {
    if (showArchived) return null
    switch (view) {
      case 'board':
        if (boardLanes === null) return { kind: 'board', lanes: [columnsOf(bands)] }
        return { kind: 'board', lanes: boardLanes.filter(({ lane, complete, reveal }) => !(shownToggles.get(lane.id) ?? (complete && !reveal))).map((entry) => columnsOf(entry.bands)) }
      case 'backlog': return { kind: 'flat', order: backlogSections.flatMap((section) => section.rows.map(rowUid)) }
      case 'list': return { kind: 'flat', order: listGroups.flatMap((group) => group.rows.map(rowUid)) }
      case 'working': return null
    }
  })()
  const navOrder = navLayout === null ? [] : readingOrder(navLayout)
  const selector = useTaskSelection({ rows, scope: spaceKeyOfPage, open })
  const { selection } = selector
  // 일괄 대상 = 선택 ∩ 지금 그려진 항목(R4) — 막대 수 = 대상 수. 그려진 순서대로.
  const rowByUid = new Map(rows.map((row) => [rowUid(row), row]))
  const bulkTargets: BulkTarget[] = navOrder.flatMap((uid) => {
    const row = rowByUid.get(uid)
    if (row === undefined || !selection.uids.has(uid)) return []
    // 일괄 부모 후보는 받아 둔 목록에서(CORR-31 인계 3 · CORR-33 C14) — 서버 결과 행이어도 그 스페이스의 받아 둔 자료를 싣는다.
    const received = load.data.find((entry) => entry.connectionId === row.space.connectionId && entry.spaceKey === row.space.spaceKey) ?? row.space
    return [{ row: { ...row, space: received }, caps: spaceCapsOf(row), lock: lockOf(row) }]
  })
  const bulk = useTaskBulk({ page: { ...page, rows }, notify, targetsNow: () => bulkTargets, lockOf, archiveOne, unarchiveOne, archivedNow, afterArchive })
  /** 카드·행 요소 — 키 이동 대상(`data-nav-uid`). */
  const navElement = (uid: string): HTMLElement | null => [...(rootRef.current?.querySelectorAll<HTMLElement>('[data-nav-uid]') ?? [])].find((element) => element.getAttribute('data-nav-uid') === uid) ?? null
  const focusNav = (uid: string): void => {
    const element = navElement(uid)
    if (element === null) return
    element.focus({ preventScroll: true })
    if (typeof element.scrollIntoView === 'function') element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  /** 눌린 자리의 카드·행 — 안의 버튼·입력(▶ 시작·열기·부모 칩·칸 편집)은 그쪽 몫이라 null. */
  const navHit = (target: EventTarget | null): { uid: string; element: HTMLElement } | null => {
    if (!(target instanceof Element)) return null
    const element = target.closest<HTMLElement>('[data-nav-uid]')
    const uid = element?.getAttribute('data-nav-uid') ?? null
    if (element === null || uid === null) return null
    const control = target.closest('button, input, select, textarea, a')
    return control !== null && element.contains(control) && control !== element ? null : { uid, element }
  }
  /** ⌘·Shift 누른 채 누름 — 상세를 열지 않고 끌기를 시작하지 않는다(C6). 일반 누름 = 다중 선택 비움 + 기존 동작(결정 1). */
  const onNavMouseDown = (event: React.MouseEvent): void => {
    if (!(event.metaKey || event.shiftKey) || navHit(event.target) === null) return
    event.preventDefault()
    event.stopPropagation()
  }
  const onNavClick = (event: React.MouseEvent): void => {
    const hit = navHit(event.target)
    if (hit === null) return
    if (!event.metaKey && !event.shiftKey) { selector.clear(hit.uid); return }
    event.preventDefault()
    event.stopPropagation()
    if (event.metaKey) selector.toggle(hit.uid)
    else selector.add({ uids: rangeBetween({ order: navOrder, from: selection.anchor, to: hit.uid }), anchor: hit.uid })
    hit.element.focus({ preventScroll: true })
  }
  /** Enter 열기(C3) — 일반 클릭과 같은 상세 열기, 단 이미 그 작업 상세가 보이면 닫지 않는다. 상세는 J/K 를 따라가지 않는다(결정 11). */
  const openFromKey = (uid: string): void => {
    if (selectedId === uid && detailShown) return
    if (selectedId === uid) { openDetail(uid); return }
    leaveDetail(() => openDetail(uid))
  }
  /** 다중 선택 중 S·P(C4·C9) — 막대의 그 고르기. 막혔으면 이유만(쓰기 0). 닫힌 뒤 포커스는 연 카드(없으면 막대 단추)로. */
  const openBulkFromKey = ({ action, from }: { action: 'status' | 'priority'; from: HTMLElement | null }): void => {
    const gate = bulkGate({ targets: bulkTargets, action })
    if (gate.state === 'off') { notify({ kind: 'failed', message: gate.reason }); return }
    const button = rootRef.current?.querySelector<HTMLElement>(`[data-bulk-action="${action}"]`) ?? null
    if (button === null) return
    const anchor = anchorAboveOf(button)
    bulk.open({ action, anchor: { x: anchor.x, y: anchor.y, opener: from ?? button } })
  }
  /**
   * 페이지 새 키(C1~C4·C6) — 페이지 키 처리기가 양보 조건(위층·모달·입력·수정키)을 거른 뒤 부른다. 여기서 더 양보한다(R3):
   * 전체 화면 상세 · IME 조합 · 필터·스페이스 메뉴 · 떠 있는 표면(메뉴·칸 편집기·날짜·피커·완료 갈래) · 막대 고르기 · 상세 host 안 · 「작업 중」 보기·보관함 ·
   * 포커스가 카드·행·페이지 몸통이 아닌 곳(머리 버튼 등). 처리했으면 true.
   */
  const onTaskKey = (event: KeyboardEvent): boolean => {
    // 전체 화면 상세(⤢)가 보기를 덮은 동안은 가려진 카드를 움직이거나 고르지 않는다(r1 B — 기준 R3 정정).
    if (navLayout === null || fullActive || imeComposing(event) || menu !== null || ops.surface !== null || bulk.picker !== null) return false
    const target = event.target
    if (target instanceof Node && detailHost.contains(target)) return false
    const key = taskKeyOf(event)
    if (key === null) return false
    const hit = target instanceof Element ? target.closest<HTMLElement>('[data-nav-uid]') : null
    const current = hit === null ? null : hit.getAttribute('data-nav-uid')
    const onBody = target === document.body || target === document.documentElement || target === rootRef.current
    if (current === null && !onBody) return false
    switch (key.kind) {
      case 'move': {
        event.preventDefault()
        const next = navTarget({ layout: navLayout, from: current, move: key.move })
        if (next === null) return true
        if (key.extend) selector.add({ uids: current === null ? [next] : [current, next], anchor: current ?? next })
        focusNav(next)
        return true
      }
      case 'open':
        // 카드·행 안 버튼(▶ 시작·열기·부모 칩)에 포커스가 있으면 Enter 는 그 버튼 몫이다.
        if (current === null || hit !== target) return false
        event.preventDefault()
        selector.clear(current)
        openFromKey(current)
        return true
      case 'toggle':
        if (current === null) return false
        event.preventDefault()
        selector.toggle(current)
        return true
      case 'menu': {
        if (bulkTargets.length > 0) {
          event.preventDefault()
          // 막대에 마감이 없어 다중 선택 중 D 는 아무 일 없음(결정 9).
          if (key.field !== 'due') openBulkFromKey({ action: key.field, from: hit })
          return true
        }
        const row = current === null ? undefined : rowByUid.get(current)
        if (row === undefined || hit === null) return false
        event.preventDefault()
        ops.openMenu({ target: targetOfRow(row), anchor: anchorOf(hit), sub: `menu:${key.field}` })
        return true
      }
    }
  }
  /**
   * 열 머리가 아닌 경로(정렬 select·프리셋·리스트 들어가기·앱 시작)가 정렬을 바꾸면 방향은 오름(C13 — r2 F 코디 결정) — 앞 열의 내림이 새 열에 따라가지 않는다.
   * 정렬이 그대로면 방향도 그대로.
   */
  const sortReset = (sort: TasksSort): Partial<TasksPrefs> => (sort !== prefs.sort && listPrefs.sortDir === 'desc' ? { list: { ...listPrefs, sortDir: 'asc' } } : {})
  /** 열 머리 정렬(C13) — 같은 열이면 방향만 뒤집고, 다른 열이면 그 열 + 오름. */
  const headSort = (sort: TasksSort): void => {
    page.invalidateMore()
    if (prefs.sort === sort) setPrefs({ list: { ...listPrefs, sortDir: listPrefs.sortDir === 'asc' ? 'desc' : 'asc' } })
    else setPrefs({ sort, list: { ...listPrefs, sortDir: 'asc' } })
  }

  // --- 빠른 추가 진입점 (C7–C10) ---
  /**
   * 레인·그룹 자리의 부모 시드(C8·C10) — 부모를 받았고 같은 스페이스 종류 중 그 부모가 받는 자식 종류가 있어야 한다. 없으면 이유.
   * 시드는 종류 = 받는 첫 자식 종류, 고를 수 있는 종류 = 받는 자식 종류(만들기 창이 좁힌다). 보드 레인 분류 칸 · 리스트 부모 그룹 · 레인 인라인이 이 시드를 쓴다.
   */
  const parentSeed = (parent: ParentInfo): { ok: true; seed: ParentSeed & { childKinds: string[] } } | { ok: false; reason: string } => {
    const { lookup } = parent
    if (lookup.state === 'loading') return { ok: false, reason: '부모를 받는 중…' }
    if (lookup.state === 'error') return { ok: false, reason: `부모를 불러오지 못함 — ${lookup.message}` }
    // 단일 스페이스 보기에서 다른 스페이스 부모 — 종류보다 먼저 이 이유(r4 C).
    if (space?.kind === 'space' && lookup.item.spaceKey !== space.spaceKey) return { ok: false, reason: DIFFERENT_SPACE_PARENT }
    const kinds = load.data.find((entry) => entry.connectionId === parent.connectionId && entry.spaceKey === lookup.item.spaceKey)?.kinds ?? []
    const childKinds = lookup.item.kind.childKinds.filter((key) => kinds.some((kind) => kind.key === key))
    if (childKinds.length === 0) return { ok: false, reason: `${lookup.item.key}(${lookup.item.kind.label})는 자식 종류를 받지 않습니다` }
    return { ok: true, seed: { target: { connectionId: parent.connectionId, spaceKey: lookup.item.spaceKey }, parentId: lookup.item.id, kindKey: childKinds[0] ?? '', childKinds } }
  }
  /** 묶기=부모 레인의 인라인 추가(C8) — 「부모 없음」 레인은 부모 없이. */
  const laneOf = (laneId: string): InlineLane => {
    if (laneId === 'none') return { parentId: null, childKinds: null, reason: null }
    const parent = boardLanes?.find((entry) => entry.lane.id === laneId)?.lane.parent ?? null
    if (parent === null) return { parentId: null, childKinds: null, reason: '부모를 찾지 못했습니다' }
    const found = parentSeed(parent)
    if (!found.ok) return { parentId: parent.itemId, childKinds: [], reason: found.reason }
    return { parentId: found.seed.parentId, childKinds: found.seed.childKinds, reason: null }
  }
  /** 만들기 창으로 여는 추가 버튼(「전체」 분류 칸 C9 · 리스트 그룹 끝 C10) — 쓰기가 막혔으면 흐림 + 이유. */
  const addButton = ({ attrs, reason, onOpen }: { attrs: Record<string, string>; reason: string | null; onOpen: () => void }): React.JSX.Element => (
    <button
      type="button"
      className={`qc-inline-open${reason === null ? '' : ' is-disabled'}`}
      {...attrs}
      aria-disabled={reason === null ? undefined : true}
      title={reason ?? '새 작업'}
      onClick={(event) => { event.stopPropagation(); if (reason === null) onOpen() }}
    >+ 추가</button>
  )
  /**
   * 「전체」 보드 분류 칸 추가(C9) — 묶기=부모 의 부모 레인 안이면 그 레인 부모(와 그 부모의 스페이스)를 채워 연다(C8):
   * 종류 = 부모가 받는 첫 자식 종류(리스트 부모 그룹 끝 추가와 같다), 상태 = 그 스페이스의 그 분류 첫 상태. 「부모 없음」 레인·레인 없음은 분류만.
   */
  const categoryAdd = ({ category, lane }: { category: WorkCategory; lane: string | null }): React.JSX.Element => {
    const attrs = { 'data-category-add': category }
    if (lane === null || lane === 'none') return addButton({ attrs, reason: createBlocked, onOpen: () => creator.openModal({ category }) })
    const parent = boardLanes?.find((entry) => entry.lane.id === lane)?.lane.parent ?? null
    if (parent === null) return addButton({ attrs, reason: '부모를 찾지 못했습니다', onOpen: () => {} })
    const found = parentSeed(parent)
    if (!found.ok) return addButton({ attrs, reason: found.reason, onOpen: () => {} })
    const { seed } = found
    return addButton({ attrs, reason: writeBlockOf(seed.target.connectionId), onOpen: () => creator.openModal({ category, parent: seed }) })
  }
  /** 리스트 그룹 끝 추가(C10) — 그룹 값(상태·분류·우선순위·부모)으로 채운 만들기 창. 칸 없는 상태 그룹은 채울 값이 없어 없다. */
  const groupAdd = ({ seed, id }: { seed: GroupSeed; id: string }): React.ReactNode => {
    const attrs = { 'data-group-add': id }
    switch (seed.kind) {
      case 'unmapped': return null
      case 'status': return addButton({ attrs, reason: createBlocked, onOpen: () => creator.openModal({ statusKey: seed.statusKey }) })
      case 'category': return addButton({ attrs, reason: createBlocked, onOpen: () => creator.openModal({ category: seed.category }) })
      case 'priority': return addButton({ attrs, reason: createBlocked, onOpen: () => creator.openModal({ priority: seed.priority }) })
      case 'none': return addButton({ attrs, reason: createBlocked, onOpen: () => creator.openModal() })
      case 'parent': {
        const parent = seed.lane.parent
        if (parent === null) return addButton({ attrs, reason: createBlocked, onOpen: () => creator.openModal({ placement: 'board' }) })
        const found = parentSeed(parent)
        if (!found.ok) return addButton({ attrs, reason: found.reason, onOpen: () => {} })
        return addButton({ attrs, reason: writeBlockOf(found.seed.target.connectionId), onOpen: () => creator.openModal({ parent: found.seed }) })
      }
    }
  }
  const more = ((): MoreState => {
    if (page.shown.some((entry) => entry.nextCursor !== null)) return { kind: 'cursor', loaded: rows.length, loading: load.loadingMore }
    const capped = page.shown.find((entry) => entry.truncated)
    if (capped === undefined) return null
    // 서버 필터 결과가 상한·출처에서 잘렸다(CORR-33 C10ⓑ) — 더 받는 길은 없다(검색어를 좁힌다).
    if (page.server.applied.has(spaceUid(capped))) return { kind: 'capped', loaded: capped.items.length, reason: SERVER_PARTIAL }
    const paging = capsOf(capped.connectionId)?.cursorPaging
    return { kind: 'capped', loaded: capped.items.length, reason: paging?.state === 'disabled' ? paging.reason : null }
  })()

  // --- 키 (C4) ---
  const viewsRef = useRef(views)
  viewsRef.current = views
  const overlay = creator.modal !== null || starter.open || cardStarter.open || spaceCreate !== null
  // 상세는 **선택이 있는 한 마운트를 유지**한다(r1 지적 1 — 패널 숨기기·보기 전환에 코멘트·본문 초안을 잃지 않게). 보이지 않는 동안은 host 를 hidden + inert 로
  // 두어 포커스·Tab·읽기 대상이 되지 않는다(읽기는 `detailMounted` 가 막는다, A5). 만들기·시작 모달이 열린 동안도 host 는 inert(r1 지적 4 — 옛 aside 는 `.tasks-main` 안이라 inert 였다).
  const detailHidden = selectedId !== null && !detailMounted
  useLayoutEffect(() => {
    detailHost.hidden = detailHidden
    detailHost.inert = detailHidden || overlay
  }, [detailHidden, overlay, detailHost])
  // 페이지 모달 열림을 App 에 알린다 — 모달이 열린 동안 App 단축키(⌘L·⌘⇧E·⌘, …)가 모달 뒤에 작용하지 않게(r1 지적 3). 시작 모달은 페이지가 닫힌 터미널 화면에서도 뜬다.
  useEffect(() => { onModalChange?.(overlay) }, [overlay])
  // 회차가 바뀐 연결마다 한 번씩 알린다(r3 T — 연결별 회차라 묶인 렌더에서도 빠지지 않는다).
  const written = page.writtenRound
  const seenWritten = useRef<ReadonlyMap<string, number>>(written)
  useEffect(() => {
    const before = seenWritten.current
    seenWritten.current = written
    for (const [connectionId, seq] of written) if (before.get(connectionId) !== seq) onItemWritten?.(connectionId)
  }, [written])
  // 보기 바꾸기(탭·숫자키) — 다른 보기에서 리스트로 들어갈 때 기본 프리셋을 적용한다(CORR-29 C1ⓐ). 걸린 필터가 있으면 덮지 않는다(C1ⓓ).
  const enterView = (next: TasksView): void => {
    const preset = next === 'list' && view !== 'list' ? listEntryPreset({ filters: prefs.filters, sort: prefs.sort, defaultPreset: prefs.defaultPreset }) : null
    if (preset === null) { setPrefs({ view: next }); return }
    page.invalidateMore()
    setPrefs({ view: next, ...preset, ...sortReset(preset.sort) })
  }
  // 앱 시작 뒤 처음 그리는 보기가 리스트면(저장된 보기 복원) 한 번 적용한다(C1ⓑ). 그 뒤 페이지 닫았다 열기·스페이스 바꾸기에는 다시 적용하지 않는다(C1ⓒ).
  const startupPreset = useRef(false)
  useEffect(() => {
    if (!page.prefsReady || startupPreset.current) return
    startupPreset.current = true
    if (prefs.view !== 'list') return
    const preset = listEntryPreset({ filters: prefs.filters, sort: prefs.sort, defaultPreset: prefs.defaultPreset })
    if (preset !== null) setPrefs({ ...preset, ...sortReset(preset.sort) })
  }, [page.prefsReady])
  const leaveFull = (): void => {
    setPrefs({ detailFull: false })
    detailPanel.show()
  }
  const hidePanel = (): void => leaveDetail(detailPanel.hide)
  const latest = useRef({ menu, onClose, enterView, yieldKeys, viewReason, overlay, openCreate: creator.openModal, fullActive, detailVisible: detailShown && selectedId !== null, detailMounted, leaveFull, hidePanel, onTaskKey, selected: bulkTargets.length, clearSelection: selector.clear })
  latest.current = { menu, onClose, enterView, yieldKeys, viewReason, overlay, openCreate: creator.openModal, fullActive, detailVisible: detailShown && selectedId !== null, detailMounted, leaveFull, hidePanel, onTaskKey, selected: bulkTargets.length, clearSelection: selector.clear }
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || latest.current.yieldKeys) return
      // 페이지 안 모달(만들기·시작)이 열린 동안은 페이지 키가 새지 않는다(F10) — Esc 는 모달이 capture 로 먼저 받는다.
      if (latest.current.overlay) return
      const target = event.target
      // 페이지 밖(사이드바 입력·위층)에서 난 키는 그쪽 몫이다 — 포커스가 없을 때(body)만 페이지가 받는다(R1-G).
      // 오른쪽 패널의 상세(host)는 페이지 몫으로 본다 — 상세가 페이지 안 aside 였을 때와 같은 사슬(LIFE-682).
      if (target instanceof Node && target !== document.body && target !== document.documentElement && !(rootRef.current?.contains(target) ?? false) && !detailHost.contains(target)) return
      const typing = target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select') !== null)
      if (event.key === 'Escape') {
        if (imeComposing(event)) return
        event.preventDefault()
        if (latest.current.menu !== null) { setMenu(null); return }
        // 숨긴 상세의 메뉴·팝오버는 Esc 를 받지 않는다 — 보이지 않는 메뉴를 닫느라 Esc 를 삼키지 않게(r1 지적 2).
        if (latest.current.detailMounted && detailEscape.current?.() === true) return
        if (typing && target instanceof HTMLElement) { target.blur(); return }
        // 다중 선택 해제(CORR-31 C8 — 결정 10 자리) — 지금 그려진 선택 대상이 있으면 Esc 한 번은 선택 전체 해제만(상세 패널·페이지 그대로).
        // 그려진 대상이 0 이면(다른 보기·필터로 가려짐) 이 단계를 건너뛴다(r1 G — 기준 C8 정정).
        if (latest.current.selected > 0) { latest.current.clearSelection(); return }
        if (latest.current.fullActive) { latest.current.leaveFull(); return }
        // 옛 「상세 닫기(선택 해제)」 단계 자리 — 고른 작업의 상세가 패널에 보이면 패널을 숨긴다(선택 유지, Q2). 빈 상세 보기는 이 단계를 거치지 않는다.
        if (latest.current.detailVisible) { latest.current.hidePanel(); return }
        latest.current.onClose()
        return
      }
      if (typing || event.metaKey || event.ctrlKey || event.altKey) return
      // 키 이동·Enter 열기·X 선택·S·P·D 메뉴(CORR-31) — 처리했으면 끝.
      if (latest.current.onTaskKey(event)) return
      // `C` = 만들기(LIFE-604). 수정키·입력 중·IME 조합·열린 메뉴·위층이면 무시, 쓰기가 막혀 있으면 열리지 않는다(openCreate 가 거절).
      // 자판 배열과 무관하게 물리 키(`KeyC`)도 받는다 — 한글 자판이면 `key` 가 `ㅊ` 다(R1-E, keybindings.ts 관례).
      // 조합은 `isComposing` 만 본다(R3-A) — 입력 칸 밖(`typing` 은 위에서 걸렀다)이라 조합 중일 수 없고, 한글 자판 keydown 은 `keyCode 229` 로 올 수 있다.
      if ((event.key === 'c' || event.key === 'C' || event.code === 'KeyC') && !event.shiftKey && !event.isComposing) {
        if (latest.current.menu !== null) return
        if (latest.current.openCreate()) event.preventDefault()
        return
      }
      if (event.key === '/') {
        event.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
        return
      }
      const digit = ['1', '2', '3', '4'].indexOf(event.key)
      if (digit >= 0) {
        const next = TASKS_VIEWS[digit]
        if (next !== undefined && viewsRef.current.includes(next) && latest.current.viewReason(next) === null) {
          event.preventDefault()
          latest.current.enterView(next)
        }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])
  // 터미널 화면(페이지 닫힘)에서 상세 안 Esc 는 팝오버·입력까지만(Q2) — 패널을 닫지 않는다(터미널 Esc 와 겹치지 않게).
  useEffect(() => {
    if (open || !detailMounted) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || imeComposing(event)) return
      const target = event.target
      if (!(target instanceof Node) || !detailHost.contains(target)) return
      if (detailEscape.current?.() === true) { event.preventDefault(); return }
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select') !== null)) {
        event.preventDefault()
        target.blur()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, detailMounted, detailHost])
  // 열면 페이지가 포커스를 받는다 — 덮인 터미널(inert)에 포커스가 남지 않게.
  useEffect(() => {
    if (open) requestAnimationFrame(() => { if (!(document.activeElement instanceof HTMLInputElement)) rootRef.current?.focus({ preventScroll: true }) })
  }, [open])

  // --- 필터 ---
  const setFilters = (filters: TasksFilters): void => {
    page.invalidateMore()
    setPrefs({ filters })
  }
  const toggleList = <T extends string>(list: T[], value: T): T[] => (list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value])
  const currentSpaceLabel = ((): { name: string; color: string | null; index: number } | null => {
    if (space === null) return null
    if (space.kind === 'all') return { name: '전체', color: null, index: 0 }
    const row = groups.flatMap((group) => group.rows).find((entry) => entry.connectionId === space.connectionId && entry.key === space.spaceKey)
    return { name: row?.name ?? load.data[0]?.spaceName ?? '스페이스', color: row?.color ?? null, index: row?.colorIndex ?? 1 }
  })()

  // Q1 — 상세에 보이는 그 카드를 다시 누르면 패널 숨기기(선택 유지), 아니면 패널 열고 상세 보기 + 그 작업.
  const toggleSelect = (uid: string): void => {
    if (selectedId === uid && detailShown) { hidePanel(); return }
    if (selectedId === uid) { openDetail(uid); return }
    leaveDetail(() => openDetail(uid))
  }
  // ⤢ — 페이지에서는 전체 모드 ↔ 패널(돌아오면 패널 상세). 터미널 화면에서는 페이지를 열고 그 위 전체 모드(Q3).
  const toggleFull = (): void => {
    if (!open) {
      setPrefs({ detailFull: true })
      detailPanel.openPage()
      return
    }
    if (prefs.detailFull) leaveFull()
    else setPrefs({ detailFull: true })
  }
  // ✕ — 전체 모드면 패널 상세로 돌아가고, 패널이면 패널 숨기기(선택 유지, A6).
  const closeDetail = (): void => {
    if (fullActive) leaveFull()
    else detailPanel.hide()
  }
  // 「이 작업의 자식으로 만들기」(CORR-18 C12) — 만들기 창을 이 작업의 스페이스·부모·첫 자식 종류로 연다.
  const createChild = ({ parentId, kindKey }: { parentId: string; kindKey: string }): void => {
    const current = detail.item
    if (detailTarget === null || current === null) return
    // 종류 목록은 좁히지 않는다(childKinds null) — 종류를 바꿔 부모가 안 맞으면 기존 안내(CORR-18 C12).
    const opened = creator.openModal({ parent: { target: { connectionId: detailTarget.connectionId, spaceKey: current.spaceKey }, parentId, kindKey, childKinds: null } })
    // 열리지 않았으면(쓰기 막힘·창이 이미 열림) 그 사유를 알린다(r1 L).
    if (!opened) notify({ kind: 'failed', message: `${current.key} — 만들기 창을 열지 못했습니다: ${writeBlockOf(detailTarget.connectionId) ?? '만들기 창이 이미 열려 있습니다.'}` })
  }
  // LIFE-682 — 상세가 앱 오른쪽 패널(가운데 영역의 flex 형제)로 나가 보기 영역은 레이아웃이 자연히 남은 폭을 준다. LIFE-670 밀기 장치는 없앴다.
  const mainRef = useRef<HTMLDivElement | null>(null)
  // 카드·행 강조 = 상세가 보이는 그 작업(패널을 숨기면 선택은 남지만 강조는 빠진다 — 옛 「다시 누르면 해제」 와 같은 눈).
  const shownId = detailMounted ? selectedId : null
  // LIFE-670 P3 — 상세를 열거나 바꿀 때만 선택 카드를 보기 영역 안으로 맞춘다. 재렌더(데이터 갱신)에는 다시 끌어오지 않는다.
  // 선택 카드가 아직 없으면(열린 상세 복원 — 보드 자료가 뒤에 온다, r1 L4) 그 카드가 처음 나타나는 렌더에서 1회 맞춘다.
  // 자료를 다 받았는데도(ready·error) 없으면 지금 보기·필터에 없는 카드다 — 기다림을 푼다. 나중에 필터를 풀어 나타나도 끌어오지 않는다(r2 L-E).
  const pendingReveal = useRef<string | null>(null)
  useEffect(() => { pendingReveal.current = shownId }, [shownId])
  useEffect(() => {
    if (pendingReveal.current === null) return
    const selected = mainRef.current?.querySelector<HTMLElement>('.tasks-body .is-selected') ?? null
    if (selected === null) {
      if (load.phase === 'ready' || load.phase === 'error') pendingReveal.current = null
      return
    }
    pendingReveal.current = null
    if (typeof selected.scrollIntoView === 'function') selected.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })

  // --- 본문 ---
  // 자격 없는 연결(로컬)에 스페이스가 하나도 없으면 연결이 없는 것과 같다 — base 와 같은 안내·「연결 설정 열기」(LIFE-859 r1 판정 D).
  // 스페이스 목록을 아직 모르면(null) 그 연결은 있는 것으로 본다. 로컬 스페이스 만들기 안내는 LIFE-860.
  const tokenless = (sourceId: string): boolean => settings?.sources.find((source) => source.id === sourceId)?.credential === 'none'
  const noSpaces = settings !== null && settings.connections.every((connection) => tokenless(connection.sourceId) && connection.spaces !== null && connection.spaces.length === 0)
  // 첫 실행(LIFE-860 C7) — 연결이 자격 없는 것(로컬)뿐이고, 그 목록을 다 알며 스페이스가 0 이고, 스페이스를 만들 수 있으면 「연결 없음」 대신 만들기를 안내한다.
  // LA·Jira 연결이 하나라도 있으면(ⓒ) 또는 목록을 아직 모르면(ⓑ) 여기 오지 않는다 — `noSpaces` 가 거짓이다.
  const firstSpace = noSpaces && settings !== null ? settings.connections.find((connection) => connection.capabilities?.spaceCreate.state === 'on') ?? null : null
  const noConnection = noSpaces && firstSpace === null
  // CORR-59 R5 — 스페이스는 있는데(첫 실행 아님) 활성 프로필에 보이는 것이 0개면(남은 것이 모두 다른 프로필 지정) 이 프로필의 안내와 설정 열기. 지정은 막지 않는다.
  // 목록을 모르는 연결(받는 중·받기 실패 — `spaces` null)이 하나라도 있으면 안내하지 않는다 — 기존 로딩·연결 오류 안내가 보이게(`noSpaces` 와 같은 사정, r1 R1-claude-2).
  // 「프로필을 빼면 보이는 행이 있다」 는 같은 `spaceGroups` 로 센다 — 숨김 규칙을 한 곳에 둔다(r2 R2-claude-4).
  const unprofiledGroups = settings === null ? [] : spaceGroups({ settings, repoRoot: null, shown: ALL_SPACES_SHOWN })
  const profileEmpty = !noSpaces && settings !== null && settings.connections.every((connection) => connection.spaces !== null) && groups.every((group) => group.rows.length === 0)
    && unprofiledGroups.some((group) => group.rows.length > 0)
  // 스페이스 메뉴 — 프로필 보기 때문에만 행이 0 인 연결(목록을 알고, 프로필을 빼면 보이는 행이 있음)은 머리째 뺀다(r3 R3-claude-3).
  // 받는 중·받기 실패·숨김만으로 0 인 연결은 기존대로 머리와 안내 줄을 그린다.
  const menuGroups = groups.filter((group) => group.rows.length > 0 || !unprofiledGroups.some((entry) => entry.connectionId === group.connectionId && entry.rows.length > 0))
  const loading = (load.phase === 'loading' && load.data.length === 0) || page.choosing
  // 「스페이스가 비었다」 는 받아 둔 목록으로 가른다 — 서버 필터 결과가 비면 검색·필터 원인이다(CORR-33).
  const total = view === 'working' ? workingInSpace.length : receivedRows.length
  // 백로그는 화면에 그리는 `shelved` 를 센다 — `filtered` 를 세도 결과는 같지만(숨김뿐인 0 은 `shelvedOnly` 가 가린다) 보이는 것을 센다는 뜻을 지킨다(LIFE-702 G4).
  const shown = view === 'working' ? workingViews.length : view === 'board' ? boardRows.length : view === 'backlog' ? shelved.length : filtered.length
  // 숨김이 걸린 0 은 필터를 지웠을 때 이 보기(보드는 백로그 배치 제외)에 보일 카드가 없으면 빈 상태 대신 보기를 그대로 그린다 —
  // 「검색 결과 없음」·「필터를 지우면 다시 보입니다」 가 거짓이 되지 않게(LIFE-702 D6 · H4: F4·G3·리뷰 r3 Grok 장면을 한 원칙으로). 숨긴 건수 안내(C3)가 꺼낼 길이다.
  const shelvedOnly = shelving && shown === 0 && rows.some((row) => isHiddenOnBoard({ item: row.item, now }))
    && !rows.some((row) => inView(row) && !isHiddenOnBoard({ item: row.item, now }))
  // 다음 쪽이 있으면 거른 결과가 0 이어도 빈 상태로 갈아 끼우지 않는다 — 「더 불러오기」·목록 도구가 남아야 한다(R2-M).
  const empty = !noSpaces && banner === null && !loading && load.phase !== 'idle' && shown === 0 && !shelvedOnly && hits.length === 0 && (view === 'working' || more?.kind !== 'cursor')
  // 빈 스페이스의 출처(C4) — 스페이스 하나를 볼 때만 정한다(「전체」 는 출처 하나로 정할 수 없다). 갈래는 `credential`, 이름은 표시에만(K3).
  const emptySpaceSource = ((): { local: boolean; name: string } | null => {
    if (space?.kind !== 'space') return null
    const sourceId = settings?.connections.find((connection) => connection.id === space.connectionId)?.sourceId
    const source = settings?.sources.find((entry) => entry.id === sourceId)
    return source === undefined ? null : { local: source.credential === 'none', name: source.name }
  })()
  const cause = emptyCause({ total, afterFilter: view === 'working' ? workingAfterFilter : afterFilter, query, view })

  const body = ((): React.ReactNode => {
    if (showArchived && archivedSpace !== null) {
      return <ArchivedTasks connectionId={archivedSpace.connectionId} spaceKey={archivedSpace.spaceKey} seq={archivedSeq} selectedId={shownId} onSelect={toggleSelect} />
    }
    if (firstSpace !== null) {
      return (
        <div className="tasks-empty" data-tasks-empty="first-space">
          <div className="tasks-empty-title">{FIRST_SPACE_COPY.title}</div>
          <div className="tasks-empty-body">{FIRST_SPACE_COPY.body}</div>
          <button type="button" className="tasks-empty-action" data-tasks-empty-create="" onClick={() => openSpaceCreate(firstSpace.id)}>{FIRST_SPACE_COPY.action}</button>
        </div>
      )
    }
    if (noConnection) {
      return (
        <div className="tasks-empty" data-tasks-empty="no-connection">
          <div className="tasks-empty-title">연결된 작업 출처가 없습니다</div>
          <div className="tasks-empty-body">{NO_CONNECTION_BODY}</div>
          <button type="button" className="tasks-empty-action" onClick={onOpenSettings}>연결 설정 열기</button>
        </div>
      )
    }
    if (profileEmpty) {
      return (
        <div className="tasks-empty" data-tasks-empty="profile-spaces">
          <div className="tasks-empty-title">이 프로필에 보이는 스페이스가 없습니다</div>
          <div className="tasks-empty-body">{PROFILE_SPACES_BODY}</div>
          <button type="button" className="tasks-empty-action" data-tasks-empty-settings="" onClick={onOpenSettings}>연결 설정 열기</button>
        </div>
      )
    }
    if (loading) {
      return (
        <div className="tasks-loading" data-tasks-loading="">
          {[0, 1, 2].map((index) => <div key={index} className="tasks-skeleton-col"><span /><span /><span /></div>)}
        </div>
      )
    }
    // 오류 배너가 있으면 빈 상태를 그리지 않는다(C5) — 받은 것이 있으면 그대로 보인다.
    if (banner !== null && rows.length === 0 && view !== 'working') return null
    if (empty) {
      const copy = EMPTY_COPY[cause]
      const spaceSource = cause === 'space' ? emptySpaceSource : null
      return (
        <div className="tasks-empty" data-tasks-empty={cause}>
          <div className="tasks-empty-title">{copy.title}</div>
          <div className="tasks-empty-body">{spaceSource === null ? copy.body : spaceSource.local ? LOCAL_EMPTY_BODY : `${spaceSource.name}에서 만든 작업이 여기에 나타납니다.`}</div>
          {spaceSource?.local === true ? (
            <button
              type="button"
              className={`tasks-empty-action${createBlocked === null ? '' : ' is-disabled'}`}
              data-tasks-empty-create-item=""
              aria-disabled={createBlocked === null ? undefined : true}
              title={createBlocked ?? undefined}
              onClick={() => { if (createBlocked === null) creator.openModal() }}
            >{LOCAL_EMPTY_ACTION}</button>
          ) : null}
          {cause === 'filter' ? <button type="button" className="tasks-empty-action" onClick={() => setFilters(NO_FILTERS)}>필터 지우기</button> : null}
          {cause === 'search' ? <button type="button" className="tasks-empty-action" onClick={() => setQuery('')}>검색어 지우기</button> : null}
        </div>
      )
    }
    switch (view) {
      case 'board':
        return (
          <div className="tasks-scroll" data-tasks-scroll="board">
            {hits.length > 0 ? <KeyHits hits={hits} selectedId={shownId} onSelect={toggleSelect} /> : null}
            <Board
              bands={bands} lanes={boardLanes} laneToggles={shownToggles} onLaneToggle={({ id, folded }) => setLaneToggles((current) => new Map(current).set(toggleKey(id), folded))} rows={page.progressRows} all={all} density={prefs.density} selectedId={shownId} drag={drag} now={now} columnView={columnView} handleOf={handleOf} onSelect={(row) => toggleSelect(rowUid(row))} partial={countPartial}
              columnFooter={(column) => {
                if (column.unmapped) return null
                // 「전체」 분류 칸(C9) — 만들기 창(스페이스는 창 머리에서), 고른 스페이스의 그 분류 첫 상태로. 부모 레인 안이면 그 레인 부모의 자식으로(C8).
                if (column.statusKey === null) return categoryAdd({ category: column.category, lane: column.lane })
                // 묶기=부모 레인(C8) — 그 레인 부모의 자식으로. 칸 id 는 레인마다 갈린다(놓기 영역 id).
                const lane = column.lane === null ? null : laneOf(column.lane)
                const columnId = column.lane === null ? column.id : columnZone(column)
                return <InlineAddSlot view={creator.inlineView({ statusKey: column.statusKey, columnId, unmapped: column.unmapped, lane })} model={creator} statusKey={column.statusKey} columnId={columnId} lane={lane} />
              }}
            />
            <MoreBar more={more} onLoadMore={() => void page.loadMore()} />
          </div>
        )
      case 'backlog':
        return (
          <div className="tasks-scroll" data-tasks-scroll="backlog">
            {hits.length > 0 ? <KeyHits hits={hits} selectedId={shownId} onSelect={toggleSelect} /> : null}
            <Backlog
              sections={backlogSections} all={all} selectedId={shownId} drag={drag} now={now} sectionView={sectionView} handleOf={handleOf} onSelect={(row) => toggleSelect(rowUid(row))} partial={countPartial}
              sectionAdd={(id) => (
                <button
                  type="button"
                  className={`tasks-section-add${createBlocked === null ? '' : ' is-disabled'}`}
                  data-section-add={id}
                  aria-disabled={createBlocked === null ? undefined : true}
                  title={createBlocked ?? `${id === 'board' ? '보드' : '백로그'}에 새 작업`}
                  onClick={() => { if (createBlocked === null) creator.openModal({ placement: id }) }}
                >+ 추가</button>
              )}
            />
            <MoreBar more={more} onLoadMore={() => void page.loadMore()} />
          </div>
        )
      case 'list':
        return (
          <ListView
            groups={listGroups}
            allRows={page.progressRows}
            all={all}
            now={now}
            selectedId={shownId}
            sort={prefs.sort}
            group={prefs.group}
            preset={activePreset(prefs.filters)}
            defaultPreset={prefs.defaultPreset}
            groupLabel={(group: TasksGroup) => (group === 'status' ? (all ? '분류' : '상태') : group === 'priority' ? '우선순위' : group === 'parent' ? '부모' : '없음')}
            hits={hits}
            more={more}
            onSort={(sort) => { page.invalidateMore(); setPrefs({ sort, ...sortReset(sort) }) }}
            onGroup={(group) => setPrefs({ group })}
            onPreset={(preset) => { page.invalidateMore(); const next = applyPreset({ preset, sort: prefs.sort }); setPrefs({ ...next, ...sortReset(next.sort) }) }}
            onDefaultPreset={(preset) => { setPrefs({ defaultPreset: preset }); toast(<div className="tasks-toast" data-toast="preset">리스트 기본 프리셋을 정했습니다</div>, { duration: 3000 }) }}
            onSelect={toggleSelect}
            onLoadMore={() => void page.loadMore()}
            sortDir={listPrefs.sortDir}
            columns={listColumns}
            hidden={listPrefs.hidden}
            onHeadSort={headSort}
            onColumns={(hidden) => setPrefs({ list: { ...listPrefs, hidden } })}
            groupAdd={(group) => groupAdd({ seed: group.seed, id: group.id })}
          />
        )
      case 'working':
        return (
          <div className="tasks-scroll" data-tasks-scroll="working">
            {/* 키 일치(E2)는 작업 중 보기에서도 맨 앞에 보인다(R2-H) — 다른 스페이스의 작업이어도. */}
            {hits.length > 0 ? <KeyHits hits={hits} selectedId={shownId} onSelect={toggleSelect} /> : null}
            <WorkingList views={workingViews} now={now} onOpen={onOpenWorktree} pr={pr.lookups} />
          </div>
        )
    }
  })()

  return (
    <div
      ref={rootRef}
      className={`tasks-page${open ? '' : ' is-closed'}`}
      data-tasks-page=""
      data-tasks-view={view}
      data-tasks-space={space === null ? '' : spaceId(space)}
      inert={!open}
      tabIndex={-1}
      onMouseDown={(event) => { if (menu !== null && !(event.target instanceof Element && event.target.closest('[data-tasks-menu]'))) setMenu(null) }}
      onMouseMoveCapture={(event) => { pointer.current = { x: event.clientX, y: event.clientY } }}
      onMouseUpCapture={(event) => { pointer.current = { x: event.clientX, y: event.clientY } }}
    >
      <div className="tasks-drag-strip" aria-hidden />
      {/* 모달이 열린 동안 뒤 페이지(머리·본문)는 inert — Tab 이 scrim 뒤 카드·「+ 추가」 에 닿지 않는다(R4-G). 모달은 그 바깥 형제. */}
      <header className="tasks-head" inert={overlay}>
        <span className="tasks-title">작업</span>
        <div className="tasks-space-anchor">
          <button type="button" className="tasks-space-btn" data-space-switch="" onClick={() => setMenu(menu === 'space' ? null : 'space')} aria-expanded={menu === 'space'}>
            {currentSpaceLabel === null ? '스페이스 없음' : (
              <>
                {currentSpaceLabel.index > 0 ? <SpaceDot color={currentSpaceLabel.color} index={currentSpaceLabel.index} /> : null}
                <span>{currentSpaceLabel.name}</span>
              </>
            )}
            <span className="tasks-caret" aria-hidden>▾</span>
          </button>
          {menu === 'space' ? (
            <div className="tasks-menu tasks-space-menu" data-tasks-menu="space" role="menu">
              <button type="button" className={`tasks-menu-row${all ? ' is-on' : ''}`} data-space-row="all" onClick={() => { page.chooseSpace({ kind: 'all' }); setMenu(null) }}>
                <span className="tasks-space-all" aria-hidden>◎</span>
                <span className="tasks-menu-name">전체</span>
              </button>
              {menuGroups.map((group) => (
                <div key={group.connectionId} className="tasks-menu-group" data-space-connection={group.connectionId}>
                  <div className="tasks-menu-head"><span>{group.name}</span><span className="tasks-menu-sub" data-connection-sub="">{group.sub}</span></div>
                  {group.rows.length === 0 ? <div className="tasks-menu-note">{settings?.connections.find((connection) => connection.id === group.connectionId)?.spaces === null ? '스페이스를 받는 중…' : '보이는 스페이스가 없습니다'}</div> : null}
                  {group.rows.map((row) => {
                    const on = space?.kind === 'space' && space.connectionId === row.connectionId && space.spaceKey === row.key
                    return (
                      <button key={row.key} type="button" className={`tasks-menu-row${on ? ' is-on' : ''}`} data-space-row={row.key} onClick={() => { page.chooseSpace({ kind: 'space', connectionId: row.connectionId, spaceKey: row.key }); setMenu(null) }}>
                        <SpaceDot color={row.color} index={row.colorIndex} />
                        <span className="tasks-menu-name">{row.name}</span>
                        {row.repoDefault ? <span className="tasks-chip" data-repo-default-chip="">레포 기본</span> : null}
                        <span className="tasks-menu-count">{row.openCount ?? ''}</span>
                      </button>
                    )
                  })}
                  {canCreateSpace(group.connectionId) ? (
                    <button type="button" className="tasks-menu-row is-link" data-space-create-open={group.connectionId} onClick={() => openSpaceCreate(group.connectionId)}>+ 스페이스 만들기</button>
                  ) : null}
                </div>
              ))}
              <div className="tasks-menu-sep" />
              <button type="button" className="tasks-menu-row is-link" data-space-settings="" onClick={() => { setMenu(null); onOpenSettings() }}>연결 · 스페이스 설정…</button>
            </div>
          ) : null}
        </div>
        <div className="tasks-views" data-tasks-views="" role="tablist">
          {views.map((entry) => {
            // 능력이 꺼진(disabled) 보기 = 흐림 + 이유(R1-O). 숨김(hidden)이면 탭이 없다(viewsFor).
            const reason = viewReason(entry)
            return (
              <button
                key={entry}
                type="button"
                role="tab"
                aria-selected={view === entry}
                aria-disabled={reason === null ? undefined : true}
                title={reason ?? undefined}
                className={`tasks-view-tab${view === entry ? ' is-on' : ''}${reason === null ? '' : ' is-disabled'}`}
                data-tasks-view-tab={entry}
                onClick={() => { if (reason === null) enterView(entry) }}
              >
                {TASKS_VIEW_LABEL[entry]}
              </button>
            )
          })}
        </div>
        <span className="tasks-head-spacer" />
        {view === 'board' ? (
          <label className="tasks-select tasks-swimlane">묶기
            <select value={prefs.swimlane} onChange={(event) => setPrefs({ swimlane: TASKS_SWIMLANES.find((entry) => entry === event.target.value) ?? 'none' })} data-tasks-swimlane={prefs.swimlane}>
              {TASKS_SWIMLANES.map((entry) => <option key={entry} value={entry}>{TASKS_SWIMLANE_LABEL[entry]}</option>)}
            </select>
          </label>
        ) : null}
        <button type="button" className="tasks-density" data-tasks-density={prefs.density} onClick={() => setPrefs({ density: prefs.density === 'detailed' ? 'compact' : 'detailed' })} title="카드 밀도">
          {prefs.density === 'detailed' ? '자세히' : '간단히'}
        </button>
        <input
          ref={searchRef}
          className="tasks-search"
          data-tasks-search=""
          type="search"
          placeholder="키 또는 제목 검색  /"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          spellCheck={false}
        />
        <button
          type="button"
          className={`tasks-create${createBlocked === null ? '' : ' is-disabled'}`}
          data-tasks-create=""
          aria-disabled={createBlocked === null ? undefined : true}
          title={createBlocked ?? '새 작업 (C)'}
          onClick={() => { if (createBlocked === null) creator.openModal() }}
        >
          <span aria-hidden>+</span><span>만들기</span><span className="tasks-create-kbd">C</span>
        </button>
        <button type="button" className="tasks-close" data-tasks-close="" onClick={onClose} title={shortcut === null ? '닫기 (Esc)' : `닫기 (Esc · ${shortcut})`} aria-label="작업 페이지 닫기">✕</button>
        {headTail}
      </header>

      <div ref={mainRef} className="tasks-main" inert={overlay}>
      <div className="tasks-filters" data-tasks-filters="">
        <FilterMenu
          id="kind"
          label="종류"
          open={menu === 'kind'}
          onToggle={() => setMenu(menu === 'kind' ? null : 'kind')}
          options={kinds.map((kind) => ({ key: kind.key, label: kind.label }))}
          selected={prefs.filters.kinds}
          onPick={(key) => setFilters({ ...prefs.filters, kinds: toggleList(prefs.filters.kinds, key) })}
        />
        <FilterMenu
          id="priority"
          label="우선순위"
          open={menu === 'priority'}
          onToggle={() => setMenu(menu === 'priority' ? null : 'priority')}
          options={WORK_PRIORITIES.map((priority) => ({ key: priority, label: PRIORITY_LABEL[priority] }))}
          selected={prefs.filters.priorities}
          onPick={(key) => {
            const priority = WORK_PRIORITIES.find((entry): entry is WorkPriority => entry === key)
            if (priority !== undefined) setFilters({ ...prefs.filters, priorities: toggleList(prefs.filters.priorities, priority) })
          }}
        />
        <FilterMenu
          id="parent"
          label="부모"
          open={menu === 'parent'}
          onToggle={() => setMenu(menu === 'parent' ? null : 'parent')}
          options={parentChoices.map((choice) => ({ key: choice.uid, label: `${choice.item.key} ${choice.item.title}` }))}
          selected={prefs.filters.parent === null ? [] : [prefs.filters.parent]}
          onPick={(uid) => setFilters(prefs.filters.parent === uid
            ? withParentScope({ filters: { ...prefs.filters, parent: null }, scope: 'direct' })
            // 다른 부모로 바꾸면 갈래는 이어 가되, 그 부모의 출처가 「아래 전체」 를 못 하면 직계로(리뷰 r3 SC3-6 — 두 칩 모두 안 눌린 모양을 만들지 않는다).
            : withParentScope({ filters: { ...prefs.filters, parent: uid }, scope: subtreeBlocked({ settings, parentUid: uid }) === null ? parentScope : 'direct' }))}
        />
        {prefs.filters.parent === null ? null : (
          // 부모 갈래(CORR-33) — 직계 · 아래 전체. 막힌 출처는 흐림 + 이유(요청 없음 — 직계로 거른다).
          <span className="tasks-scope" data-parent-scope={parentScope}>
            <button type="button" className={`tasks-filter${parentScope === 'direct' ? ' is-on' : ''}`} data-scope="direct" aria-pressed={parentScope === 'direct'} onClick={() => setFilters(withParentScope({ filters: prefs.filters, scope: 'direct' }))}>직계</button>
            <button
              type="button"
              className={`tasks-filter${parentScope === 'subtree' && scopeBlocked === null ? ' is-on' : ''}${scopeBlocked === null ? '' : ' is-disabled'}`}
              data-scope="subtree"
              aria-pressed={parentScope === 'subtree' && scopeBlocked === null}
              aria-disabled={scopeBlocked === null ? undefined : true}
              title={scopeBlocked ?? '고른 부모의 자손 전부(깊이 무관)'}
              onClick={() => { if (scopeBlocked === null) setFilters(withParentScope({ filters: prefs.filters, scope: 'subtree' })) }}
            >아래 전체</button>
            {scopeBlocked === null ? null : <span className="tasks-search-note" data-scope-blocked="" title={scopeBlocked}>{scopeBlocked}</span>}
          </span>
        )}
        <button type="button" className={`tasks-filter${prefs.filters.blocked ? ' is-on' : ''}`} data-filter="blocked" aria-pressed={prefs.filters.blocked} onClick={() => setFilters({ ...prefs.filters, blocked: !prefs.filters.blocked })}>막힘</button>
        <button type="button" className={`tasks-filter${prefs.filters.working ? ' is-on' : ''}`} data-filter="working" aria-pressed={prefs.filters.working} onClick={() => setFilters({ ...prefs.filters, working: !prefs.filters.working })}>작업 중</button>
        {prefs.filters.dueWeek ? <span className="tasks-filter is-on is-static" data-filter="due-week">이번 주 마감</span> : null}
        {filtersActive(prefs.filters) ? <button type="button" className="tasks-clear" data-clear-filters="" onClick={() => setFilters(NO_FILTERS)}>필터 지우기</button> : null}
        {/* 출처 질의 검색의 안내(LIFE-605 C5 — 질의를 거부해 텍스트로 찾은 사유 등). 출처가 준 글 그대로. */}
        {page.searchNotes.map((note) => <span key={`${note.connectionId}:${note.text}`} className="tasks-search-note" data-search-note={note.connectionId} title={note.text}>{note.text}</span>)}
        {/* 서버 필터(CORR-33) — 찾는 중 · 실패(「결과 없음」 이 아니다 — 받아 둔 작업만 거른다) · 잘린 결과 · 본문 검색이 막힌 출처의 이유. */}
        {page.server.searching.length > 0 ? <span className="tasks-search-note" data-server-searching="">찾는 중…</span> : null}
        {page.server.errors.map((entry) => <span key={entry.uid} className="tasks-search-note is-error" data-server-error={entry.uid} title={entry.message}>서버에서 찾지 못했습니다 — 받아 둔 작업만 거릅니다 ({entry.message})</span>)}
        {page.server.partial.map((entry) => <span key={entry.uid} className="tasks-search-note" data-server-partial={entry.uid} title={SERVER_PARTIAL}>결과가 많아 앞 {entry.count}건만 보입니다</span>)}
        {page.server.blocks.map((entry) => <span key={entry.connectionId} className="tasks-search-note" data-server-blocked={entry.connectionId} title={entry.text}>{entry.text}</span>)}
        {shelfCount > 0 ? (
          <button type="button" className="tasks-shelf" data-tasks-shelf={shelfOpen ? 'shown' : 'hidden'} onClick={() => setShelfOpen(!shelfOpen)}>
            {shelfOpen ? `오래된 완료 ${shelfCount}건 보임 · 숨기기` : `${shelfCount}건 숨김 · 보이기`}
          </button>
        ) : null}
        <span className="tasks-head-spacer" />
        {archivedSpace === null ? null : (
          <button type="button" className={`tasks-filter${showArchived ? ' is-on' : ''}`} data-archived-open="" aria-pressed={showArchived} onClick={() => { setArchivedOpen(!showArchived); setArchivedSeq((value) => value + 1) }}>보관된 작업</button>
        )}
        {load.phase === 'loading' && load.data.length > 0 ? <span className="tasks-refreshing" data-tasks-refreshing="">새로 받는 중…</span> : null}
      </div>

      {banner === null ? null : (
        <div className={`tasks-banner is-${banner.kind}`} data-tasks-banner={banner.kind === 'error' ? 'error' : banner.kind} role="status">
          <span className="tasks-banner-dot" aria-hidden />
          <span className="tasks-banner-text">
            {banner.kind === 'auth' ? '인증에 실패했습니다' : banner.kind === 'forbidden' ? '권한이 부족합니다' : banner.kind === 'offline' ? '출처에 닿지 않습니다' : '작업을 불러오지 못했습니다'}
            {banner.message.length > 0 ? ` — ${banner.message}` : ''}
          </span>
          {banner.kind === 'auth' ? <button type="button" className="tasks-banner-action" onClick={onOpenSettings}>토큰 다시 붙여넣기</button> : null}
          {banner.kind === 'offline' || banner.kind === 'error' ? <button type="button" className="tasks-banner-action" data-tasks-retry="" onClick={page.retry}>다시 시도</button> : null}
        </div>
      )}

      {/* 카드·행의 worktree 칩도 같은 링크 문맥을 읽는다(상세는 아래 portal 이 따로 감싼다). */}
      <WorkLinksContext.Provider value={links}>
      <ParentsContext.Provider value={parents}>
      <ItemActionsContext.Provider value={itemActions}>
      <MultiSelectContext.Provider value={selection.uids}>
      <div className="tasks-body" onMouseDownCapture={onNavMouseDown} onClickCapture={onNavClick}>{body}</div>
      </MultiSelectContext.Provider>
      </ItemActionsContext.Provider>
      </ParentsContext.Provider>
      </WorkLinksContext.Provider>
      {bulkTargets.length > 0 ? (
        <TaskBulkBar
          count={bulkTargets.length}
          gateOf={(action) => bulkGate({ targets: bulkTargets, action })}
          menuOf={(action) => bulkMenu({ targets: bulkTargets, action })}
          bulk={bulk}
          onBlocked={(reason) => notify({ kind: 'failed', message: reason })}
          onClear={() => selector.clear()}
        />
      ) : null}
      {showArchived ? null : <TaskKeyHints selected={bulkTargets.length} navigable={navOrder.length > 0} board={view === 'board'} />}
      {/* 전체 모드(⤢) 자리 — 상세 host 가 여기로 옮겨 와 보기 영역 위를 덮는다(머리 줄은 덮지 않는다). */}
      <div ref={fullSlotRef} className="tasks-detail-full-slot" data-detail-full-slot="" />
      </div>
      <QuickCreateModal model={creator} yieldKeys={yieldKeys} />
      {spaceCreate !== null && spaceCreateConnection !== null ? (
        <div className="modal-scrim" data-modal-scrim="" data-space-create-modal="" onClick={() => { if (!spaceCreateBusy) setSpaceCreate(null) }}>
          <div className="modal modal-create" role="dialog" aria-label="스페이스 만들기" onClick={(event) => event.stopPropagation()}>
            <SpaceCreateForm
              connectionId={spaceCreate.connectionId}
              taken={takenPrefixes(spaceCreateConnection.spaces)}
              onBusyChange={setSpaceCreateBusy}
              onCancel={() => setSpaceCreate(null)}
              onCreated={(created) => {
                setSpaceCreate(null)
                setSpaceCreateBusy(false)
                page.adoptSpace({ connectionId: spaceCreate.connectionId, spaceKey: created.key, origin: spaceCreate.origin })
              }}
            />
          </div>
        </div>
      ) : null}
      {createPortal(
        <WorkLinksContext.Provider value={links}>
          {selectedId !== null ? (
            <TaskDetail
              work={workActions}
              manage={manage}
              detail={detail}
              full={fullActive}
              now={now}
              escapeRef={detailEscape}
              onToggleFull={toggleFull}
              onClose={closeDetail}
              spaceOf={spaceOf}
              history={detailHistory}
              leaveRef={detailLeave}
              onCreateChild={createChild}
            />
          ) : selectedId === null ? (
            <div className="right-panel-empty" data-detail-empty="">작업을 고르면 여기에 상세가 보입니다</div>
          ) : null}
        </WorkLinksContext.Provider>,
        detailHost,
      )}
      {fullActive && panelSlot !== null ? createPortal(<div className="right-panel-empty" data-detail-empty="full">작업 페이지에서 크게 보는 중입니다</div>, panelSlot) : null}
      {/* 시작 모달은 페이지 밖(body)에 — 페이지가 닫힌 터미널 화면에서도 상세의 「작업에서 시작」 이 열린다(A5ⓒ, 닫힌 페이지는 inert). */}
      {detail.item === null ? null : createPortal(
        <StartWorkModal model={starter} itemKey={detail.item.key} itemTitle={detail.item.title} repos={repos} trees={detailTrees} onOpen={onOpenWorktree} />,
        document.body,
      )}
      {/* 카드·행 「▶ 시작」 의 시작 창(C6) — 상세와 같은 모달, 그 작업만 읽은 모델로. */}
      {cardDetail.item === null ? null : createPortal(
        <StartWorkModal model={cardStarter} itemKey={cardDetail.item.key} itemTitle={cardDetail.item.title} repos={repos} trees={cardTrees} onOpen={onOpenWorktree} />,
        document.body,
      )}
      <ItemOpsLayer ops={ops} />
    </div>
  )
}

function KeyHits({ hits, selectedId, onSelect }: { hits: { connectionId: string; item: WorkItem; spaceName: string; via: 'key' | 'query' }[]; selectedId: string | null; onSelect: (uid: string) => void }): React.JSX.Element {
  return (
    <div className="tasks-key-hits" data-search-hits="">
      {hits.map((hit) => {
        const uid = itemUid({ connectionId: hit.connectionId, itemId: hit.item.id })
        // 부모 칩(LIFE-745)은 행 버튼 옆 형제다 — 버튼 안에 버튼을 두지 않는다.
        return (
          <div key={uid} className="tasks-key-hit-line">
            <button type="button" className={`tasks-key-hit-row${selectedId === uid ? ' is-selected' : ''}`} data-issue-row={hit.item.key} onClick={() => onSelect(uid)}>
              <span className="tasks-key-hit" data-search-hit={hit.via === 'key' ? '' : hit.via}>{hit.via === 'key' ? '키 일치' : '질의'}</span>
              <span className="tasks-row-key">{hit.item.key}</span>
              <span className="tasks-row-title">{hit.item.title}</span>
              <span className="tasks-row-space">{hit.spaceName}</span>
            </button>
            <ParentChipOf connectionId={hit.connectionId} item={hit.item} compact={false} />
          </div>
        )
      })}
    </div>
  )
}

function FilterMenu({ id, label, open, onToggle, options, selected, onPick }: {
  id: 'kind' | 'priority' | 'parent'
  label: string
  open: boolean
  onToggle: () => void
  options: { key: string; label: string }[]
  selected: string[]
  onPick: (key: string) => void
}): React.JSX.Element {
  const on = selected.length > 0
  const names = options.filter((option) => selected.includes(option.key)).map((option) => option.label)
  return (
    <div className="tasks-filter-anchor">
      <button type="button" className={`tasks-filter${on ? ' is-on' : ''}`} data-filter={id} aria-pressed={on} aria-expanded={open} onClick={onToggle}>
        {label}{on ? ` · ${names.join(', ')}` : ''} <span className="tasks-caret" aria-hidden>▾</span>
      </button>
      {open ? (
        <div className="tasks-menu tasks-filter-menu" data-tasks-menu={id} role="menu">
          {options.length === 0 ? <div className="tasks-menu-note">선택지가 없습니다</div> : null}
          {options.map((option) => (
            <button key={option.key} type="button" className={`tasks-menu-row${selected.includes(option.key) ? ' is-on' : ''}`} role="menuitemcheckbox" aria-checked={selected.includes(option.key)} onClick={() => onPick(option.key)}>
              <span className="tasks-check" aria-hidden>{selected.includes(option.key) ? '✓' : ''}</span>
              <span className="tasks-menu-name">{option.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** 같은 영역 안에서 제자리에 놓았나 — 순서 요청을 보내지 않는다. */
function unchangedPosition({ row, laneRows, index }: { row: TasksRow; laneRows: TasksRow[]; index: number }): boolean {
  const at = laneRows.findIndex((entry) => rowUid(entry) === rowUid(row))
  return at === index
}
