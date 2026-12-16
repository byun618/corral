// 작업 페이지 보기 4 (LIFE-601) — 보드 · 백로그 · 리스트 · 작업 중. 계산은 `tasks-model.ts`, 자료·쓰기는 `useTasksPage`, 끌기는 `useTaskDrag`.
// 출처 이름으로 분기하지 않는다 — 능력 표(흐림 + 이유 / 숨김)와 상태 목록만 본다(K3).
import { createContext, Fragment, useContext, useEffect, useRef, useState } from 'react'
import type { PrLookup } from '../../../shared/pr-status.js'
import type { WorkCapabilities, WorkCategory, WorkItem, WorkStatus } from '../../../shared/work.js'
import { elapsedLabel } from '../../../shared/session-activity.js'
import { AGENT_DOT_LABEL } from '../agent-dot.js'
import type { TaskDragState } from '../hooks/useTaskDrag.js'
import type { WorkingLookup } from '../hooks/useTasksPage.js'
import type { OpTarget } from '../hooks/useItemOps.js'
import type { LinkedTree } from '../work-links-model.js'
import {
  PRIORITY_GLYPH,
  PRIORITY_LABEL,
  TASKS_PRESET_LABEL,
  TASKS_PRESETS,
  TASKS_GROUPS,
  TASKS_SORT_LABEL,
  TASKS_SORTS,
  TASKS_COLUMN_LABEL,
  COLUMN_SORT,
  blockedLabel,
  childProgress,
  columnZone,
  laneProgress,
  parentLabel,
  dueLabel,
  dueTone,
  itemUid,
  rowUid,
  type BoardBand,
  type BoardColumn,
  type ListGroup,
  type ParentInfo,
  type ParentLane,
  type TasksDensity,
  type TasksGroup,
  type TasksPreset,
  type TasksRow,
  type TasksSort,
  type TasksSortDir,
  type TasksColumn,
  type WorkingEntry,
  type WorkingTree,
} from '../tasks-model.js'
import { AgentStateDot } from './AgentStateDot.js'
import { PrChip, WorktreeChip, WorktreeDotMark } from './WorkLinkChips.js'

const IDLE_VIEW: ColumnDragView = { mode: 'idle', reason: null }

// --- 카드·행 조작 (CORR-30) ---

/**
 * 카드·행이 부르는 조작 — 페이지(`useItemOps`)가 준다. 없으면(null) 메뉴·버튼·칸 편집이 없다(키 일치 결과 등 페이지 밖에서 그린 행).
 * 우클릭·키(Shift+F10·메뉴 키)·버튼·칸 클릭은 카드 선택(상세 열기)을 일으키지 않는다(R3 — 이벤트가 카드 onClick 으로 올라가지 않는다).
 */
export type ItemActions = {
  menu: (input: { event: React.MouseEvent<HTMLElement> | React.KeyboardEvent<HTMLElement>; target: OpTarget }) => void
  cell: (input: { event: React.MouseEvent<HTMLElement>; target: OpTarget; field: 'status' | 'priority' | 'due' }) => void
  /** 칸이 편집기를 못 여는 이유(R1) — 없으면 null. */
  cellBlock: (input: { target: OpTarget; field: 'status' | 'priority' | 'due' }) => string | null
  trees: (target: OpTarget) => LinkedTree[]
  start: (target: OpTarget) => void
  open: (tree: LinkedTree) => void
  openTrees: (input: { event: React.MouseEvent<HTMLElement>; target: OpTarget }) => void
}
export const ItemActionsContext = createContext<ItemActions | null>(null)

/**
 * 다중 선택(CORR-31 C6) — 고른 작업 uid. 카드·행은 표지(`data-multi-selected` + 체크)를 갖고 상세 선택 표시(`is-selected`)와 구별된다.
 * 키 이동 대상은 `data-nav-uid`(받은 행이고 페이지 조작이 있을 때만 — 키 일치 결과·보관함·작업 중은 빠진다).
 */
export const MultiSelectContext = createContext<ReadonlySet<string>>(new Set())

/** 다중 선택 체크 표지 — 선택되지 않았으면 없다. */
function MultiMark({ on }: { on: boolean }): React.JSX.Element | null {
  return on ? <span className="tasks-multi-check" data-multi-check="" aria-hidden>✓</span> : null
}

/** 우클릭·메뉴 키 — 카드·행 자신에서 난 키만(안의 버튼·입력에서 난 키는 그쪽 몫). */
function menuHandlers({ actions, target }: { actions: ItemActions | null; target: OpTarget | null }): { onContextMenu?: (event: React.MouseEvent<HTMLElement>) => void; onKeyDown?: (event: React.KeyboardEvent<HTMLElement>) => void } {
  if (actions === null || target === null) return {}
  return {
    onContextMenu: (event) => {
      event.preventDefault()
      event.stopPropagation()
      actions.menu({ event, target })
    },
    onKeyDown: (event) => {
      if (event.target !== event.currentTarget) return
      if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return
      event.preventDefault()
      event.stopPropagation()
      actions.menu({ event, target })
    },
  }
}

/** 「▶ 시작 / 열기」 한 버튼(C6) — 연결된 worktree 0 = 시작(시작 창), 1 = 열기, 2+ = 열기 ▾(목록). 누름은 카드 선택·끌기를 일으키지 않는다. */
export function WorkStartButton({ target }: { target: OpTarget }): React.JSX.Element | null {
  const actions = useContext(ItemActionsContext)
  if (actions === null) return null
  const trees = actions.trees(target)
  const first = trees[0]
  const stop = (event: React.MouseEvent<HTMLElement>): void => event.stopPropagation()
  if (first === undefined) {
    return <button type="button" className="tasks-work-btn" data-item-work="start" title="이 작업으로 시작" onClick={(event) => { stop(event); actions.start(target) }}>▶ 시작</button>
  }
  if (trees.length === 1) {
    return <button type="button" className="tasks-work-btn is-open" data-item-work="open" title={`${first.repoName} / ${first.branch}`} onClick={(event) => { stop(event); actions.open(first) }}>열기</button>
  }
  return <button type="button" className="tasks-work-btn is-open" data-item-work="open-menu" title={`worktree ${trees.length}개`} aria-haspopup="menu" onClick={(event) => { stop(event); actions.openTrees({ event, target }) }}>열기 ▾</button>
}

// --- 부모 (LIFE-745) ---

/** 부모 칩이 쓰는 것 — 페이지가 준다. 없으면(null) 칩을 그리지 않는다. */
export type ParentsView = {
  parentOf: (entry: { connectionId: string; item: WorkItem }) => ParentInfo | null
  /** 칩·레인 머리 클릭 — 부모 상세를 오른쪽 패널에 연다(카드 선택과 같은 경로, 대상만 부모). */
  open: (uid: string) => void
  /** 부모의 상태 라벨 — 받은 부모만. */
  statusLabel: (parent: ParentInfo) => string | null
}
export const ParentsContext = createContext<ParentsView | null>(null)

/**
 * 부모 칩 — 자세히 = 종류 아이콘 + 키 + 제목(한 줄 말줄임), 간단히 = 종류 아이콘 + 키(제목은 title). title 에 조상 경로.
 * 받는 중 = 「상위 작업…」, 실패 = 「부모를 불러오지 못함」 + title 오류(숨기지 않는다). 버튼이라 끌기 손잡이가 되지 않는다(`useTaskDrag` NON_HANDLE).
 */
export function ParentChip({ parent, compact }: { parent: ParentInfo; compact: boolean }): React.JSX.Element | null {
  const view = useContext(ParentsContext)
  if (view === null) return null
  const { lookup } = parent
  const title = lookup.state === 'found' ? parent.path : lookup.state === 'loading' ? '상위 작업을 받는 중…' : `부모를 불러오지 못함 — ${lookup.message}`
  return (
    <button
      type="button"
      className={`tasks-parent-chip is-${lookup.state}${compact ? ' is-compact' : ''}`}
      data-parent-chip={lookup.state === 'found' ? lookup.item.key : ''}
      data-parent-state={lookup.state}
      title={title}
      aria-label={`부모 열기 — ${parentLabel(parent)}`}
      onClick={(event) => { event.stopPropagation(); view.open(parent.uid) }}
    >
      {lookup.state === 'found' ? <KindIcon kind={lookup.item.kind} /> : null}
      <span className="tasks-parent-key">{lookup.state === 'found' ? lookup.item.key : parentLabel(parent)}</span>
      {lookup.state === 'found' && !compact ? <span className="tasks-parent-title">{lookup.item.title}</span> : null}
    </button>
  )
}

/** 작업 하나의 부모 칩 — 부모가 없거나 페이지가 부모를 주지 않으면 null. */
export function ParentChipOf({ connectionId, item, compact }: { connectionId: string | null; item: WorkItem; compact: boolean }): React.JSX.Element | null {
  const view = useContext(ParentsContext)
  if (view === null || connectionId === null) return null
  const parent = view.parentOf({ connectionId, item })
  return parent === null ? null : <ParentChip parent={parent} compact={compact} />
}

/**
 * 수 자리 하나(CORR-33 C10) — 받은 것만의 집계면 「/ 받은 것」(리스트 그룹 수와 같은 글). `data-count-partial` 은 시험이 수 자리마다 본다.
 */
function Count({ value, partial, className = 'tasks-column-count' }: { value: number; partial: boolean; className?: string }): React.JSX.Element {
  return <span className={className} data-count={value} data-count-partial={partial ? '' : undefined} title={partial ? '받아 둔 작업 기준 — 더 있을 수 있습니다' : undefined}>{value}{partial ? ' / 받은 것' : ''}</span>
}

/** 레인·그룹 머리의 진행 n/m — 받은 자식 기준, 덜 받았으면 「받은 것」. */
function LaneProgress({ parent, rows }: { parent: ParentInfo; rows: TasksRow[] }): React.JSX.Element | null {
  const progress = laneProgress({ parent, rows })
  if (progress === null) return null
  return (
    <span className="tasks-lane-progress" data-lane-progress={`${progress.done}/${progress.total}`} title={progress.partial ? '이 스페이스의 작업을 아직 다 받지 않았습니다 — 받은 자식만 셉니다' : undefined}>
      <span>자식 {progress.done}/{progress.total}{progress.partial ? ' · 받은 것' : ''}</span>
      <span className="tasks-progress-bar"><span style={{ width: `${(progress.done / progress.total) * 100}%` }} /></span>
    </span>
  )
}

// --- 작은 조각 ---

/** 작업 상태 원 — 분류 색, 진행 중은 워크플로 위치만큼 채움(핸드오프 Q4). */
export function StatusCircle({ category, fill, size = 10 }: { category: WorkCategory; fill: number; size?: number }): React.JSX.Element {
  const r = size / 2 - 1
  const c = size / 2
  return (
    <svg className={`tasks-status-circle cat-${category}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
      <circle cx={c} cy={c} r={r} fill="none" stroke="currentColor" strokeWidth="1.5" />
      {category === 'done' ? <circle cx={c} cy={c} r={r - 1.5} fill="currentColor" /> : null}
      {category === 'in_progress' ? <path d={describeArc({ c, r: r - 1.5, ratio: fill })} fill="currentColor" /> : null}
    </svg>
  )
}

function describeArc({ c, r, ratio }: { c: number; r: number; ratio: number }): string {
  const clamped = Math.min(0.999, Math.max(0.05, ratio))
  const angle = clamped * 2 * Math.PI
  const x = c + r * Math.sin(angle)
  const y = c - r * Math.cos(angle)
  return `M ${c} ${c} L ${c} ${c - r} A ${r} ${r} 0 ${clamped > 0.5 ? 1 : 0} 1 ${x} ${y} Z`
}

/** 종류 모양 아이콘 — 종류 키로 모양·색 하나(출처 이름이 아니라 종류 키만 본다). epic·checkpoint·project·bug 는 저마다 다른 모양, 그 밖은 사각(CORR-29 C5). */
export function KindIcon({ kind }: { kind: { key: string; label: string } }): React.JSX.Element {
  const shape = kindShape(kind.key)
  return (
    <svg className={`tasks-kind kind-${shape}`} width="12" height="12" viewBox="0 0 12 12" aria-label={kind.label} role="img">
      <title>{kind.label}</title>
      {shape === 'epic' ? <path d="M6 1 L11 6 L6 11 L1 6 Z" fill="none" stroke="currentColor" strokeWidth="1.4" /> : null}
      {shape === 'checkpoint' ? <path d="M2.5 11 V1.5 H9.5 L8 4 L9.5 6.5 H2.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" /> : null}
      {shape === 'project' ? <path d="M6 1 L10.5 3.5 V8.5 L6 11 L1.5 8.5 V3.5 Z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" /> : null}
      {shape === 'bug' ? <circle cx="6" cy="6" r="4" fill="currentColor" /> : null}
      {shape === 'square' ? <rect x="1.5" y="1.5" width="9" height="9" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" /> : null}
    </svg>
  )
}

function kindShape(key: string): 'epic' | 'checkpoint' | 'project' | 'bug' | 'square' {
  switch (key.toLowerCase()) {
    case 'epic': return 'epic'
    case 'checkpoint': return 'checkpoint'
    case 'project': return 'project'
    case 'bug': return 'bug'
    default: return 'square'
  }
}

export function SpaceDot({ color, index }: { color: string | null; index: number }): React.JSX.Element {
  return <span className="tasks-space-dot" style={{ background: color ?? `var(--space-${index})` }} aria-hidden />
}

function PriorityMark({ item }: { item: WorkItem }): React.JSX.Element | null {
  if (item.priority === null) return null
  const glyph = PRIORITY_GLYPH[item.priority]
  return glyph === null ? null : <span className={`tasks-prio prio-${item.priority}`} title={PRIORITY_LABEL[item.priority]}>{glyph}</span>
}

function DueMark({ item, now }: { item: WorkItem; now: number }): React.JSX.Element | null {
  const tone = dueTone({ dueAt: item.dueAt, now })
  const label = dueLabel(item.dueAt)
  return tone === null || label === null ? null : <span className={`tasks-due due-${tone}`} title={`마감 ${label}`}>{label}</span>
}

function BlockedBadge({ item }: { item: WorkItem }): React.JSX.Element | null {
  const label = blockedLabel(item)
  if (label === null) return null
  return (
    <span className="tasks-blocked" data-issue-blocked="" title={item.openBlockers.map((blocker) => `${blocker.key} ${blocker.title}`).join('\n')}>
      <span className="tasks-blocked-dot" aria-hidden />
      {label}
    </span>
  )
}

// --- 카드 (C6) ---

export type CardProps = {
  row: TasksRow
  rows: TasksRow[]
  all: boolean
  density: TasksDensity
  selected: boolean
  dragging: boolean
  now: number
  handle: { blocked: string | null; onMouseDown: (event: React.MouseEvent<HTMLElement>) => void } | null
  onSelect: () => void
  /** 묶기=부모 레인 안 — 레인 머리가 부모라 칩을 그리지 않는다(LIFE-745). */
  hideParent?: boolean
}

export function IssueCard({ row, rows, all, density, selected, dragging, now, handle, onSelect, hideParent = false }: CardProps): React.JSX.Element {
  const { item } = row
  const [expanded, setExpanded] = useState(false)
  const progress = childProgress({ row, rows })
  const uid = rowUid(row)
  const actions = useContext(ItemActionsContext)
  const multi = useContext(MultiSelectContext).has(uid)
  const target: OpTarget = { uid, connectionId: row.space.connectionId, item, row }
  const className = `tasks-card${density === 'compact' ? ' is-compact' : ''}${selected ? ' is-selected' : ''}${multi ? ' is-multi-selected' : ''}${dragging ? ' is-drag-source' : ''}${handle?.blocked ? ' is-locked' : ''}`
  const common = {
    className,
    'data-issue-card': item.key,
    'data-drag-item': uid,
    'data-nav-uid': actions === null ? undefined : uid,
    'data-multi-selected': multi ? '' : undefined,
    'aria-selected': selected,
    title: handle?.blocked ?? undefined,
    tabIndex: actions === null ? undefined : 0,
    onMouseDown: handle?.onMouseDown,
    onClick: onSelect,
    ...menuHandlers({ actions, target }),
  }
  if (density === 'compact') {
    return (
      <div {...common}>
        <div className="tasks-card-line">
          <MultiMark on={multi} />
          <KindIcon kind={item.kind} />
          <span className="tasks-key">{item.key}</span>
          <span className="tasks-card-title-one">{item.title}</span>
          {hideParent ? null : <ParentChipOf connectionId={row.space.connectionId} item={item} compact />}
          <PriorityMark item={item} />
          {item.openBlockerCount > 0 ? <span className="tasks-blocked-dot" data-issue-blocked="" title={blockedLabel(item) ?? ''} /> : null}
          <WorktreeDotMark connectionId={row.space.connectionId} item={item} />
          <WorkStartButton target={target} />
        </div>
      </div>
    )
  }
  return (
    <div {...common}>
      <div className="tasks-card-line">
        <MultiMark on={multi} />
        <KindIcon kind={item.kind} />
        <span className="tasks-key">{item.key}</span>
        {all ? <span className="tasks-card-space"><SpaceDot color={row.space.color} index={row.space.colorIndex} />{row.space.spaceName}</span> : null}
        <span className="tasks-card-spacer" />
        <PriorityMark item={item} />
        <DueMark item={item} now={now} />
        <WorkStartButton target={target} />
      </div>
      {hideParent ? null : <ParentChipOf connectionId={row.space.connectionId} item={item} compact={false} />}
      <div className="tasks-card-title">{item.title}</div>
      {all ? <div className="tasks-card-status"><StatusCircle category={item.category} fill={0.5} size={8} />{row.status?.label ?? '보드에 칸이 없는 상태'}</div> : null}
      <BlockedBadge item={item} />
      <WorktreeChip connectionId={row.space.connectionId} item={item} />
      {progress === null ? null : (
        <div className="tasks-progress" data-issue-progress="" data-progress-partial={progress.partial ? '' : undefined}>
          <button type="button" className="tasks-progress-toggle" data-no-drag="" title={progress.partial ? '이 스페이스의 작업을 아직 다 받지 않았습니다 — 받은 자식만 셉니다' : undefined} onClick={(event) => { event.stopPropagation(); setExpanded((value) => !value) }} aria-expanded={expanded}>
            {expanded ? '▾' : '▸'} 자식 {progress.done}/{progress.total}{progress.partial ? ' · 받은 것' : ''}
          </button>
          <div className="tasks-progress-bar"><span style={{ width: `${(progress.done / progress.total) * 100}%` }} /></div>
          {expanded ? (
            <div className="tasks-children">
              {progress.children.map((child) => (
                <div key={rowUid(child)} className="tasks-child-row">
                  <StatusCircle category={child.item.category} fill={0.5} size={8} />
                  <span className="tasks-key">{child.item.key}</span>
                  <span className="tasks-child-title">{child.item.title}</span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}

// --- 보드 ---

/**
 * `hoverOnly` = 이유 문구를 포인터가 올라간 칸에만 그린다(나머지는 흐림 + title) — 묶기=부모 의 다른 레인 칸이 끌기 시작과 함께
 * 한꺼번에 문구를 늘려 보드를 밀지 않게(LIFE-745 R1-1). 없으면 기존대로 칸마다 그린다.
 */
export type ColumnDragView = { mode: 'target' | 'source' | 'blocked' | 'idle'; reason: string | null; hoverOnly?: boolean }

/**
 * 묶기=부모 의 레인 하나 — 레인과 그 레인의 밴드(칸 구성은 묶기 없음과 같다). `complete` = 완료 레인(기본 접힘, LIFE-746).
 * `reveal` = 검색 중이거나 상세가 열린 카드가 이 레인에 있다 — 완료 레인이어도 기본 펼침(r1 지적 1).
 */
export type BoardLane = { lane: ParentLane; complete: boolean; reveal: boolean; bands: BoardBand[] }

type BandsProps = {
  rows: TasksRow[]
  all: boolean
  density: TasksDensity
  selectedId: string | null
  drag: TaskDragState | null
  now: number
  columnView: (column: BoardColumn) => ColumnDragView
  handleOf: (row: TasksRow) => CardProps['handle']
  onSelect: (row: TasksRow) => void
  /** 칸 끝 「+ 추가」(LIFE-604 C7) — 그리지 않으면 null. */
  columnFooter?: (column: BoardColumn) => React.ReactNode
  /** 수가 받은 것만의 집계인가(CORR-33 C10) — 칸·띠·레인 수 옆에 「받은 것」. */
  partial?: boolean
}

export function Board({ bands, lanes = null, laneToggles, onLaneToggle, ...rest }: BandsProps & {
  bands: BoardBand[]
  /** 묶기=부모(LIFE-745) — 있으면 레인마다 밴드를 그린다. null = 묶기 없음. */
  lanes?: BoardLane[] | null
  /**
   * 사용자가 토글한 레인(id → 접힘) — 그 선택이 이긴다. 적지 않은 레인은 데이터를 따른다(완료 레인 = 접힘, 검색·선택이 있으면 펼침, LIFE-746).
   * 페이지가 들고 있어 보기 전환·빈 상태를 넘어 남고, 영속하지 않는다(02-kickoff).
   */
  laneToggles: ReadonlyMap<string, boolean>
  onLaneToggle: (toggle: { id: string; folded: boolean }) => void
}): React.JSX.Element {
  if (lanes === null) return <div className="tasks-board" data-tasks-board=""><Bands bands={bands} hideParent={false} {...rest} /></div>
  return (
    <div className="tasks-lanes" data-tasks-board="" data-tasks-lanes="">
      {lanes.map(({ lane, complete, reveal, bands: laneBands }) => {
        const folded = laneToggles.get(lane.id) ?? (complete && !reveal)
        const name = lane.parent === null ? '부모 없음' : parentLabel(lane.parent)
        // 레인 머리·레인 안 띠·칸의 부분 표기는 그 레인 행의 스페이스로(리뷰 r3 GK3-1) — 끝까지 온 스페이스의 레인에 다른 스페이스 때문에 「받은 것」 을 붙이지 않는다.
        const lanePartial = rest.partial === true && lane.rows.some((row) => row.space.nextCursor !== null || row.space.truncated)
        return (
          <section key={lane.id} className={`tasks-lane${folded ? ' is-collapsed' : ''}`} data-board-lane={lane.id} data-lane-complete={complete ? '' : undefined} aria-label={`${name} 레인`}>
            <LaneHead lane={lane} name={name} rows={rest.rows} folded={folded} partial={lanePartial} onToggle={() => onLaneToggle({ id: lane.id, folded: !folded })} />
            {folded ? null : <div className="tasks-board"><Bands bands={laneBands} hideParent {...rest} partial={lanePartial} /></div>}
          </section>
        )
      })}
    </div>
  )
}

function LaneHead({ lane, name, rows, folded, partial, onToggle }: { lane: ParentLane; name: string; rows: TasksRow[]; folded: boolean; partial: boolean; onToggle: () => void }): React.JSX.Element {
  const view = useContext(ParentsContext)
  const { parent } = lane
  const status = parent === null ? null : (view?.statusLabel(parent) ?? null)
  return (
    <header className="tasks-lane-head" data-lane-head={lane.id}>
      <button type="button" className="tasks-lane-toggle" data-lane-toggle="" aria-expanded={!folded} aria-label={`${name} 레인 ${folded ? '펼치기' : '접기'}`} onClick={onToggle}>{folded ? '▸' : '▾'}</button>
      {parent === null ? <span className="tasks-lane-none">부모 없음</span> : (
        <>
          <ParentChip parent={parent} compact={false} />
          {status === null ? null : <span className="tasks-lane-status" data-lane-status="">{status}</span>}
          <LaneProgress parent={parent} rows={rows} />
        </>
      )}
      <Count value={lane.rows.length} partial={partial} />
    </header>
  )
}

function Bands({ bands, rows, all, density, selectedId, drag, now, columnView, handleOf, onSelect, columnFooter, hideParent, partial = false }: BandsProps & { bands: BoardBand[]; hideParent: boolean }): React.JSX.Element {
  return (
    <>
      {bands.map((band) => (
        <section key={band.id} className={`tasks-band cat-${band.category}${band.id === 'unmapped' ? ' is-unmapped' : ''}`} data-board-band={band.id}>
          <header className="tasks-band-head"><span className="tasks-band-label">{band.label}</span><Count value={band.count} partial={partial} className="tasks-band-count" /></header>
          <div className="tasks-band-columns">
            {band.columns.map((column) => {
              const view = drag === null ? IDLE_VIEW : columnView(column)
              const zone = columnZone(column)
              // 레인 안 빈 칸은 얇게(LIFE-746) — 머리 줄만 남기고 놓기 영역은 칸 전체에 겹친다(끌기 중에도 높이가 그대로라 보드가 밀리지 않는다).
              // 틈은 그리지 않는다(놓일 번호는 늘 0 — 칸 강조로 보인다).
              const thin = column.lane !== null && column.rows.length === 0
              const showGap = !thin && drag !== null && drag.zone === zone && view.mode === 'target'
              const visible = column.rows
              // 칸마다 그리는 이유(묶기 없음)는 목록 위 줄. hoverOnly(묶기=부모 의 다른 레인)는 포인터가 올라간 칸에만, 목록 **안** 오버레이로 —
              // 줄로 끼우면 목록이 밀려 포인터가 영역 밖으로 나가고 문구가 사라졌다 다시 생기는 토글이 난다(LIFE-745 r2 L1).
              // 묶기=부모 의 같은 레인 막힌 칸(순서 금지 LIFE-612 등)도 같다 — 줄로 끼우면 끌기 시작과 함께 그 칸 목록을 민다(LIFE-746).
              const hoverOnly = view.hoverOnly === true || (column.lane !== null && view.reason !== null)
              const showReason = view.reason !== null && !hoverOnly
              const overlayReason = view.reason !== null && hoverOnly && drag?.zone === zone
              return (
                <div key={column.id} className={`tasks-column${column.unmapped ? ' is-unmapped' : ''}${thin ? ' is-thin' : ''} drag-${view.mode}${drag?.zone === zone ? ' is-over' : ''}`} data-board-column={column.id} data-column-thin={thin ? '' : undefined} title={hoverOnly ? (view.reason ?? undefined) : undefined}>
                  <header className="tasks-column-head">
                    {column.unmapped ? <span className="tasks-unmapped-mark" aria-hidden>⋯</span> : <StatusCircle category={column.category} fill={column.fill} />}
                    <span className="tasks-column-label">{column.label}</span>
                    <Count value={column.rows.length} partial={partial} />
                  </header>
                  {column.unmapped ? <div className="tasks-column-note">출처 워크플로에 칸이 없는 상태입니다 — 여기로 옮길 수는 없습니다.</div> : null}
                  {showReason ? <div className="tasks-column-reason" data-column-reason="">{view.reason}</div> : null}
                  <div className="tasks-column-list" data-drop-zone={zone}>
                    {overlayReason ? <div className="tasks-column-reason is-overlay" data-column-reason="overlay" aria-live="polite">{view.reason}</div> : null}
                    {withGap({ rows: visible, drag, showGap }).map((entry) => (entry.kind === 'gap'
                      ? <div key="gap" className="tasks-drop-gap" style={{ height: entry.height }} data-drop-gap="" />
                      : (
                          <IssueCard
                            key={rowUid(entry.row)}
                            row={entry.row}
                            rows={rows}
                            all={all}
                            density={density}
                            selected={selectedId === rowUid(entry.row)}
                            dragging={drag?.itemId === rowUid(entry.row)}
                            now={now}
                            handle={handleOf(entry.row)}
                            onSelect={() => onSelect(entry.row)}
                            hideParent={hideParent}
                          />
                        )))}
                    {columnFooter?.(column) ?? null}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      ))}
    </>
  )
}

/** 끄는 중이면 놓일 번호(끄는 항목을 뺀 순서 기준)에 틈을 끼운다 — 다른 카드가 밀린다. */
function withGap({ rows, drag, showGap }: { rows: TasksRow[]; drag: TaskDragState | null; showGap: boolean }): ({ kind: 'row'; row: TasksRow } | { kind: 'gap'; height: number })[] {
  const entries: ({ kind: 'row'; row: TasksRow } | { kind: 'gap'; height: number })[] = []
  let position = 0
  for (const row of rows) {
    const isSource = drag?.itemId === rowUid(row)
    if (showGap && drag !== null && !isSource && position === drag.index) entries.push({ kind: 'gap', height: drag.height })
    entries.push({ kind: 'row', row })
    if (!isSource) position += 1
  }
  if (showGap && drag !== null && position <= drag.index) entries.push({ kind: 'gap', height: drag.height })
  return entries
}

// --- 백로그 (C8) ---

export function Backlog({ sections, all, selectedId, drag, now, sectionView, handleOf, onSelect, sectionAdd, partial = false }: {
  sections: { id: 'board' | 'backlog'; label: string; rows: TasksRow[] }[]
  all: boolean
  selectedId: string | null
  drag: TaskDragState | null
  now: number
  sectionView: (id: 'board' | 'backlog') => ColumnDragView
  handleOf: (row: TasksRow) => CardProps['handle']
  onSelect: (row: TasksRow) => void
  /** 섹션 머리 「추가」(LIFE-604) — 그 섹션 배치로 빠른 생성을 연다. 그리지 않으면 null. */
  sectionAdd?: (id: 'board' | 'backlog') => React.ReactNode
  /** 수가 받은 것만의 집계인가(CORR-33 C10). */
  partial?: boolean
}): React.JSX.Element {
  return (
    <div className="tasks-backlog" data-tasks-backlog="">
      {sections.map((section) => {
        const view = drag === null ? IDLE_VIEW : sectionView(section.id)
        const zone = `sec:${section.id}`
        const showGap = drag !== null && drag.zone === zone && view.mode === 'target'
        return (
          <section key={section.id} className={`tasks-backlog-section drag-${view.mode}${drag?.zone === zone ? ' is-over' : ''}`} data-backlog-section={section.id}>
            <header className="tasks-backlog-head"><span className="tasks-backlog-title"><span>{section.label}</span><Count value={section.rows.length} partial={partial} /></span>{sectionAdd?.(section.id) ?? null}</header>
            {view.reason !== null ? <div className="tasks-column-reason" data-column-reason="">{view.reason}</div> : null}
            <div className="tasks-backlog-list" data-drop-zone={zone}>
              {section.rows.length === 0 && !showGap ? <div className="tasks-backlog-empty">비어 있음</div> : null}
              {withGap({ rows: section.rows, drag, showGap }).map((entry) => (entry.kind === 'gap'
                ? <div key="gap" className="tasks-drop-gap is-row" style={{ height: entry.height }} data-drop-gap="" />
                : <IssueRow key={rowUid(entry.row)} row={entry.row} all={all} now={now} selected={selectedId === rowUid(entry.row)} dragging={drag?.itemId === rowUid(entry.row)} handle={handleOf(entry.row)} onSelect={() => onSelect(entry.row)} keyHit={false} />))}
            </div>
          </section>
        )
      })}
    </div>
  )
}

// --- 행 (리스트·백로그) ---

export function IssueRow({ row, all, now, selected, dragging, handle, onSelect, keyHit, spaceName, hitConnectionId = null, columns = null }: {
  row: TasksRow | { item: WorkItem; space: null; status: WorkStatus | null }
  all: boolean
  now: number
  selected: boolean
  dragging: boolean
  handle: CardProps['handle']
  onSelect: () => void
  keyHit: boolean
  spaceName?: string
  /** 키 일치 결과 행(space 없음)의 연결 — 부모 칩이 (연결, 부모 id) 로 찾는다(LIFE-745). */
  hitConnectionId?: string | null
  /** 리스트 열(CORR-30 C13·C14) — 있으면 열 머리와 같은 순서·폭의 칸으로 그리고 상태·우선순위·마감 칸은 눌러 고친다(C5). 백로그는 null(옛 배치). */
  columns?: TasksColumn[] | null
}): React.JSX.Element {
  const { item } = row
  const actions = useContext(ItemActionsContext)
  const parentsView = useContext(ParentsContext)
  const connectionId = row.space?.connectionId ?? hitConnectionId
  const parent = connectionId === null || parentsView === null ? null : parentsView.parentOf({ connectionId, item })
  const target: OpTarget | null = connectionId === null ? null : { uid: itemUid({ connectionId, itemId: item.id }), connectionId, item, row: row.space === null ? null : row }
  // 키 이동·다중 선택 대상 = 받은 행(키 일치 결과 제외)이고 페이지 조작이 있을 때(CORR-31 — 범위 밖 줄은 빠진다).
  const navUid = actions === null || target === null || row.space === null || keyHit ? null : target.uid
  const multiSet = useContext(MultiSelectContext)
  const multi = navUid !== null && multiSet.has(navUid)
  const className = `tasks-row${selected ? ' is-selected' : ''}${multi ? ' is-multi-selected' : ''}${dragging ? ' is-drag-source' : ''}${keyHit ? ' is-key-hit' : ''}`
  const statusText = row.status?.label ?? (row.space === null ? '' : '보드에 칸이 없는 상태')
  const spaceCell = (
    <span className="tasks-row-space">
      {row.space !== null ? <SpaceDot color={row.space.color} index={row.space.colorIndex} /> : null}
      {spaceName ?? row.space?.spaceName ?? ''}
    </span>
  )
  const common = {
    className: columns === null ? className : `${className} tasks-list-row`,
    'data-issue-row': item.key,
    'data-drag-item': handle === null || row.space === null ? undefined : itemUid({ connectionId: row.space.connectionId, itemId: item.id }),
    'data-nav-uid': navUid ?? undefined,
    'data-multi-selected': multi ? '' : undefined,
    'aria-selected': selected,
    tabIndex: actions === null || target === null ? undefined : 0,
    onClick: onSelect,
    ...menuHandlers({ actions, target }),
  }
  if (columns !== null) {
    const cell = (column: TasksColumn): React.JSX.Element => {
      switch (column) {
        // 부모 칸은 칩 자신이 제목 바로 뒤 칸이다(LIFE-745 「제목 뒤 칩」) — 폭은 CSS 로 고정, 부모가 없으면 같은 폭의 빈 칸.
        case 'parent': return parent === null ? <span key={column} className="tasks-row-parent" /> : <ParentChip key={column} parent={parent} compact={false} />
        case 'space': return <Fragment key={column}>{spaceCell}</Fragment>
        case 'status': return <EditCell key={column} field="status" target={target} className="tasks-row-status">{statusText}</EditCell>
        case 'priority': return <EditCell key={column} field="priority" target={target} className="tasks-row-prio"><PriorityMark item={item} /></EditCell>
        case 'due': return <EditCell key={column} field="due" target={target} className="tasks-row-due"><DueMark item={item} now={now} /></EditCell>
      }
    }
    return (
      <div {...common}>
        <StatusCircle category={item.category} fill={0.5} />
        <KindIcon kind={item.kind} />
        <MultiMark on={multi} />
        <span className="tasks-row-key">{item.key}</span>
        {keyHit ? <span className="tasks-key-hit" data-search-hit="">키 일치</span> : null}
        {spaceName !== undefined && !columns.includes('space') ? <span className="tasks-row-hit-space">{spaceName}</span> : null}
        <span className="tasks-row-title">{item.title}</span>
        {columns.includes('parent') ? cell('parent') : null}
        {/* 막힘·worktree 칩은 고정 폭 칸 하나에 — 뒤 열들이 머리와 같은 x 에 선다. */}
        <span className="tasks-row-badges"><BlockedBadge item={item} /><WorktreeChip connectionId={connectionId} item={item} /></span>
        {columns.filter((column) => column !== 'parent').map(cell)}
        <span className="tasks-row-work">{target === null ? null : <WorkStartButton target={target} />}</span>
      </div>
    )
  }
  return (
    <div {...common}>
      {handle === null ? null : (
        <span className={`tasks-grip${handle.blocked ? ' is-locked' : ''}`} title={handle.blocked ?? '끌어서 옮기기'} onMouseDown={handle.onMouseDown} aria-hidden>⋮⋮</span>
      )}
      <StatusCircle category={item.category} fill={0.5} />
      <KindIcon kind={item.kind} />
      <MultiMark on={multi} />
      <span className="tasks-row-key">{item.key}</span>
      {keyHit ? <span className="tasks-key-hit" data-search-hit="">키 일치</span> : null}
      <span className="tasks-row-title">{item.title}</span>
      <ParentChipOf connectionId={connectionId} item={item} compact={false} />
      <BlockedBadge item={item} />
      <WorktreeChip connectionId={row.space?.connectionId ?? null} item={item} />
      {all || spaceName !== undefined ? spaceCell : null}
      <span className="tasks-row-status">{statusText}</span>
      <span className="tasks-row-prio"><PriorityMark item={item} /></span>
      <span className="tasks-row-due"><DueMark item={item} now={now} /></span>
      {target === null ? null : <WorkStartButton target={target} />}
    </div>
  )
}

/** 리스트의 고치는 칸(C5) — 누르면 그 칸 자리에 편집기. 막힌 칸은 흐림 + 이유(title·aria-disabled), 편집기가 열리지 않는다. 누름은 행 선택으로 가지 않는다. */
function EditCell({ field, target, className, children }: { field: 'status' | 'priority' | 'due'; target: OpTarget | null; className: string; children: React.ReactNode }): React.JSX.Element {
  const actions = useContext(ItemActionsContext)
  if (actions === null || target === null) return <span className={className}>{children}</span>
  const block = actions.cellBlock({ target, field })
  return (
    <button
      type="button"
      className={`${className} tasks-cell-edit${block === null ? '' : ' is-disabled'}`}
      data-cell-edit={field}
      aria-disabled={block === null ? undefined : true}
      title={block ?? `${TASKS_COLUMN_LABEL[field]} 바꾸기`}
      onClick={(event) => {
        event.stopPropagation()
        if (block === null) actions.cell({ event, target, field })
      }}
    >{children}</button>
  )
}

// --- 리스트 (C9) ---

export function ListView({ groups, allRows, all, now, selectedId, sort, group, preset, defaultPreset, groupLabel, hits, more, onSort, onGroup, onPreset, onDefaultPreset, onSelect, onLoadMore, sortDir = 'asc', columns = [], hidden = [], onHeadSort, onColumns, groupAdd }: {
  groups: ListGroup[]
  /** 받은 행 전부 — 그룹 「부모」 머리의 자식 진행을 센다(LIFE-745). */
  allRows: TasksRow[]
  all: boolean
  now: number
  selectedId: string | null
  sort: TasksSort
  group: TasksGroup
  preset: TasksPreset | null
  defaultPreset: TasksPreset
  groupLabel: (group: TasksGroup) => string
  hits: { connectionId: string; item: WorkItem; spaceName: string }[]
  more: MoreState
  onSort: (sort: TasksSort) => void
  onGroup: (group: TasksGroup) => void
  onPreset: (preset: TasksPreset) => void
  onDefaultPreset: (preset: TasksPreset) => void
  onSelect: (uid: string) => void
  onLoadMore: () => void
  /** 정렬 방향(CORR-30 C13). */
  sortDir?: TasksSortDir
  /** 보이는 열(순서대로) — 머리·칸 둘 다. */
  columns?: TasksColumn[]
  /** 「열 ▾」 에 고를 수 있는 열 중 끈 것. */
  hidden?: TasksColumn[]
  /** 열 머리 누름 — 같은 정렬이면 방향을 뒤집는다(페이지가 정한다). */
  onHeadSort?: (sort: TasksSort) => void
  /** 「열 ▾」 체크 — 고를 수 있는 열과 끈 열. */
  onColumns?: (hidden: TasksColumn[]) => void
  /** 그룹 끝 「+ 추가」(C10) — 그리지 않으면 null. */
  groupAdd?: (group: ListGroup) => React.ReactNode
}): React.JSX.Element {
  // 다음 커서가 있거나 상한에서 잘렸으면 그룹 수는 받은 것만의 집계다(R3-J).
  const hasMore = more?.kind === 'cursor' || more?.kind === 'capped'
  const choosable: TasksColumn[] = ['parent', ...(all ? ['space' as const] : []), 'status', 'priority', 'due']
  return (
    <div className="tasks-list" data-tasks-list="">
      <div className="tasks-list-tools" data-tasks-list-tools="">
        <label className="tasks-select">정렬
          <select value={sort} onChange={(event) => onSort(TASKS_SORTS.find((entry) => entry === event.target.value) ?? 'rank')} data-tasks-sort="">
            {TASKS_SORTS.map((entry) => <option key={entry} value={entry}>{TASKS_SORT_LABEL[entry]}</option>)}
          </select>
        </label>
        <label className="tasks-select">그룹
          <select value={group} onChange={(event) => onGroup(TASKS_GROUPS.find((entry) => entry === event.target.value) ?? 'status')} data-tasks-group="">
            {TASKS_GROUPS.map((entry) => <option key={entry} value={entry}>{groupLabel(entry)}</option>)}
          </select>
        </label>
        <span className="tasks-list-sep" aria-hidden />
        <span className="tasks-list-presets-label">프리셋</span>
        {TASKS_PRESETS.map((entry) => (
          <button
            key={entry}
            type="button"
            className={`tasks-preset${preset === entry ? ' is-on' : ''}`}
            data-tasks-preset={entry}
            title="우클릭 = 기본 프리셋으로"
            onClick={() => onPreset(entry)}
            onContextMenu={(event) => { event.preventDefault(); onDefaultPreset(entry) }}
          >
            {TASKS_PRESET_LABEL[entry]}
            {defaultPreset === entry ? <span className="tasks-preset-default" data-preset-default="">기본</span> : null}
          </button>
        ))}
        {/* 우클릭 말고 보이는 지정 길(CORR-29 C2ⓑ) — 켜진 프리셋이 기본이 아닐 때만. */}
        {preset !== null && preset !== defaultPreset ? (
          <button type="button" className="tasks-preset-set-default" data-preset-set-default={preset} title={`‘${TASKS_PRESET_LABEL[preset]}’ 을(를) 리스트 기본 프리셋으로`} onClick={() => onDefaultPreset(preset)}>기본으로</button>
        ) : null}
        <span className="tasks-head-spacer" />
        {onColumns === undefined ? null : <ColumnsMenu choosable={choosable} hidden={hidden} onColumns={onColumns} />}
      </div>
      <div className="tasks-list-scroll" data-tasks-scroll="list">
        {/* 안쪽 래퍼 하나 — 행이 보기보다 넓으면 묶음 머리·행·푸터가 같은 폭(가장 넓은 행)으로 스크롤 폭을 채운다(LIFE-670 r3 L-F). */}
        <div className="tasks-list-inner">
        <ListHead columns={columns} sort={sort} dir={sortDir} onHeadSort={onHeadSort} />
        {hits.map((hit) => {
          const uid = itemUid({ connectionId: hit.connectionId, itemId: hit.item.id })
          return <IssueRow key={`hit-${uid}`} row={{ item: hit.item, space: null, status: null }} all={all} now={now} selected={selectedId === uid} dragging={false} handle={null} onSelect={() => onSelect(uid)} keyHit spaceName={hit.spaceName} hitConnectionId={hit.connectionId} columns={columns} />
        })}
        {groups.map((entry) => (
          <Fragment key={entry.id}>
            <div className="tasks-list-group" data-list-group={entry.id} title={hasMore ? '받아 둔 행 기준 — 더 있을 수 있습니다' : undefined}>
              <span className="tasks-list-group-title">
                {entry.lane?.parent != null ? <ParentChip parent={entry.lane.parent} compact={false} /> : <span>{entry.label}</span>}
                <Count value={entry.rows.length} partial={hasMore} />
                {entry.lane?.parent != null ? <LaneProgress parent={entry.lane.parent} rows={allRows} /> : null}
              </span>
            </div>
            {entry.rows.map((row) => (
              <IssueRow key={rowUid(row)} row={row} all={all} now={now} selected={selectedId === rowUid(row)} dragging={false} handle={null} onSelect={() => onSelect(rowUid(row))} keyHit={false} columns={columns} />
            ))}
            <GroupAddSlot node={groupAdd?.(entry) ?? null} />
          </Fragment>
        ))}
        <MoreBar more={more} onLoadMore={onLoadMore} />
        </div>
      </div>
    </div>
  )
}

/** 그룹 끝 「+ 추가」 줄(C10) — 그릴 것이 없으면 줄도 없다. */
function GroupAddSlot({ node }: { node: React.ReactNode }): React.JSX.Element | null {
  return node === null || node === undefined ? null : <div className="tasks-list-add">{node}</div>
}

/**
 * 리스트 열 머리(C13) — 행과 같은 칸 순서·폭(같은 클래스)이라 머리와 칸이 같은 x 에 선다. 정렬되는 열(키·우선순위·마감)은 누르면 그 열로 정렬 + ▲,
 * 같은 머리를 다시 = ▼. 기본 순서(rank)는 머리가 없다(정렬 select).
 */
function ListHead({ columns, sort, dir, onHeadSort }: { columns: TasksColumn[]; sort: TasksSort; dir: TasksSortDir; onHeadSort?: (sort: TasksSort) => void }): React.JSX.Element {
  const head = ({ label, by, className }: { label: string; by: TasksSort | undefined; className: string }): React.JSX.Element => {
    if (by === undefined || onHeadSort === undefined) return <span key={className} className={`${className} tasks-list-head-cell`}>{label}</span>
    const on = sort === by
    return (
      <button key={className} type="button" className={`${className} tasks-list-head-cell is-sortable${on ? ' is-on' : ''}`} data-list-head-sort={by} aria-sort={on ? (dir === 'asc' ? 'ascending' : 'descending') : undefined} onClick={() => onHeadSort(by)}>
        {label}{on ? <span className="tasks-list-head-dir" data-list-head-dir={dir}>{dir === 'asc' ? '▲' : '▼'}</span> : null}
      </button>
    )
  }
  const className: Record<TasksColumn, string> = { parent: 'tasks-row-parent', space: 'tasks-row-space', status: 'tasks-row-status', priority: 'tasks-row-prio', due: 'tasks-row-due' }
  return (
    <div className="tasks-row tasks-list-head" data-list-head="">
      <span className="tasks-list-head-lead" aria-hidden />
      <span className="tasks-list-head-kind" aria-hidden />
      {head({ label: '키', by: 'key', className: 'tasks-row-key' })}
      <span className="tasks-row-title tasks-list-head-cell">제목</span>
      {columns.includes('parent') ? head({ label: TASKS_COLUMN_LABEL.parent, by: undefined, className: className.parent }) : null}
      <span className="tasks-row-badges" aria-hidden />
      {columns.filter((column) => column !== 'parent').map((column) => head({ label: TASKS_COLUMN_LABEL[column], by: COLUMN_SORT[column], className: className[column] }))}
      <span className="tasks-row-work" aria-hidden />
    </div>
  )
}

/** 「열 ▾」(C14) — 보일 열 체크. 키·제목은 늘 보인다. Esc·바깥 누름에 닫힌다. */
function ColumnsMenu({ choosable, hidden, onColumns }: { choosable: TasksColumn[]; hidden: TasksColumn[]; onColumns: (hidden: TasksColumn[]) => void }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLSpanElement | null>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent): void => { if (!(event.target instanceof Node && anchor.current?.contains(event.target) === true)) setOpen(false) }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])
  return (
    <span className="tasks-filter-anchor" ref={anchor}>
      <button type="button" className="tasks-filter" data-list-columns="" aria-expanded={open} onClick={() => setOpen(!open)}>열 <span className="tasks-caret" aria-hidden>▾</span></button>
      {open ? (
        <div className="tasks-menu tasks-filter-menu tasks-columns-menu" data-tasks-menu="columns" role="menu">
          <div className="tasks-menu-note">키 · 제목은 늘 보입니다</div>
          {choosable.map((column) => {
            const shown = !hidden.includes(column)
            return (
              <button key={column} type="button" className={`tasks-menu-row${shown ? ' is-on' : ''}`} role="menuitemcheckbox" aria-checked={shown} data-list-column={column} onClick={() => onColumns(shown ? [...hidden, column] : hidden.filter((entry) => entry !== column))}>
                <span className="tasks-check" aria-hidden>{shown ? '✓' : ''}</span>
                <span className="tasks-menu-name">{TASKS_COLUMN_LABEL[column]}</span>
              </button>
            )
          })}
        </div>
      ) : null}
    </span>
  )
}

// --- 더 불러오기 (C9) — 리스트·보드·백로그 공통. 커서가 있으면 다음 쪽, 커서가 꺼진 출처가 상한에 닿았으면 「최대 N건」 + 흐림 + 이유. ---

export type MoreState = { kind: 'cursor'; loaded: number; loading: boolean } | { kind: 'capped'; loaded: number; reason: string | null } | null

export function MoreBar({ more, onLoadMore }: { more: MoreState; onLoadMore: () => void }): React.JSX.Element | null {
  if (more === null) return null
  if (more.kind === 'cursor') {
    return (
      <div className="tasks-list-more" data-tasks-more="">
        <span>{more.loaded} / 전체 — 더 있습니다</span>
        <button type="button" className="tasks-more-btn" data-tasks-more-button="" onClick={onLoadMore} disabled={more.loading}>{more.loading ? '불러오는 중…' : '더 불러오기'}</button>
      </div>
    )
  }
  return (
    <div className="tasks-list-more is-capped" data-tasks-more="capped" title={more.reason ?? undefined}>
      <span>최대 {more.loaded}건까지만 받았습니다</span>
      <button type="button" className="tasks-more-btn" disabled title={more.reason ?? undefined}>더 불러오기</button>
      {more.reason !== null ? <span className="tasks-more-reason">{more.reason}</span> : null}
    </div>
  )
}

// --- 작업 중 (C11) ---

export type WorkingView = { entry: WorkingEntry; lookup: WorkingLookup }

/** `pr` = worktree 경로 → PR 상태(LIFE-624 C7). 칩만 그린다 — 오류는 여기서 그리지 않는다(실행 영역 몫). */
export function WorkingList({ views, now, onOpen, pr }: { views: WorkingView[]; now: number; onOpen: (tree: WorkingTree) => void; pr?: ReadonlyMap<string, PrLookup> }): React.JSX.Element {
  return (
    <div className="tasks-working" data-tasks-working="">
      {views.map(({ entry, lookup }) => (
        <section key={`${entry.connectionId}::${entry.key}`} className="tasks-working-item" data-working-item={entry.key}>
          <header className="tasks-working-head">
            {lookup.state === 'found' ? (
              <>
                <StatusCircle category={lookup.item.category} fill={0.5} />
                <KindIcon kind={lookup.item.kind} />
                <span className="tasks-row-key">{lookup.item.key}</span>
                <span className="tasks-row-title">{lookup.item.title}</span>
                <ParentChipOf connectionId={entry.connectionId} item={lookup.item} compact={false} />
                <span className="tasks-row-space">{lookup.spaceName}</span>
              </>
            ) : (
              <>
                <span className="tasks-row-key">{entry.key}</span>
                <span className="tasks-row-title is-missing" data-working-missing={lookup.state}>
                  {lookup.state === 'loading' ? '작업을 찾는 중…' : lookup.state === 'missing' ? '작업을 찾지 못함 — 출처에 이 키가 없습니다' : `작업을 찾지 못함 — ${lookup.message}`}
                </span>
              </>
            )}
          </header>
          {entry.trees.map((tree) => (
            <button key={tree.path} type="button" className="tasks-working-tree" data-working-worktree={tree.branch} onClick={() => onOpen(tree)} title={tree.path}>
              <span className="tasks-working-dot">{tree.dot === null ? null : <AgentStateDot dot={tree.dot} />}</span>
              <span className="tasks-working-state">{tree.dot === null ? '에이전트 없음' : AGENT_DOT_LABEL[tree.dot]}</span>
              <span className="tasks-working-branch"><span className="tasks-working-repo">{tree.repoName}</span> / {tree.branch}</span>
              <PrChip lookup={pr?.get(tree.path)} />
              {/* 시간 = 그 worktree 세션의 마지막 활동(세션 지문). 없으면 그리지 않는다 — 지어낸 시각을 쓰지 않는다(R1-R). */}
              {elapsedLabel(tree.activityAt, now) === null ? null : <span className="tasks-working-time" data-working-time="">{elapsedLabel(tree.activityAt, now)}</span>}
              <span className="tasks-working-chevron" aria-hidden>›</span>
            </button>
          ))}
        </section>
      ))}
    </div>
  )
}

/** 출처 능력 → 끌기 방향별 막힘 이유. `hidden` 이면 null 이 아니라 'hidden'(손잡이·표시 없음). */
export function capabilityGate(capabilities: WorkCapabilities | null, name: 'order' | 'placement'): { state: 'on' } | { state: 'hidden' } | { state: 'disabled'; reason: string } {
  if (capabilities === null) return { state: 'on' }
  return capabilities[name]
}
