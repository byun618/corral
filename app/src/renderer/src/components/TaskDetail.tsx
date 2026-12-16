// 작업 상세 (LIFE-602 · LIFE-372 묶음 T3 · design-handoff B) — 작업 페이지 안 오른쪽 560 패널 ↔ ⤢ 페이지 전체(본문 820).
//
// 그리기만 한다 — 읽기·쓰기·충돌·활동은 `useTaskDetail`. 화면은 출처 이름으로 분기하지 않는다: 능력 표(`hidden` = 없음 · `disabled` = 흐림 + 이유)와
// descriptor(이름·키 모양)만 본다. LIFE-603(T5) — 상태 줄 오른쪽 「▶ 시작 / 열기 · 하나 더 시작」 과 본문 뒤 「실행」(링크된 worktree)은
// `WorkLinkChips` 가 그린다. 링크는 main 이 해석해 트리에 실은 것 — 여기서 고르지 않는다.
// `Esc` 단계(C1): 열린 메뉴·확인 팝오버(여기 `escapeRef`) → 입력 blur → 상세 닫기 → 페이지 닫기(앞 셋은 작업 페이지 키 처리기가 차례로 묻는다).
// 편집기·제목 칸의 Esc 는 그 칸이 먼저 받아 「버림」 으로 끝낸다(기본 동작을 막아 페이지가 다시 처리하지 않는다). 편집기는 바뀐 초안이면 Esc 두 번(C6).
//
// CORR-18 — 두 열: 가운데(`data-detail-main`) = 제목·본문·자식·활동, 사이드바(`data-detail-side`) = 상태·종류·부모·우선순위·마감·배치·막힘·작업·연결(C9).
// 좁은 패널 모드는 CSS 가 한 열로 놓는다(제목 → 사이드바 → 본문…, C10). 위 경로 막대 = ← → + 조상 경로 + 지금 키(C8).
// 앞 쓰기 확인 중에도 칸은 막지 않는다 — 저장은 hook 이 줄에 세우고 그 칸에 「저장 중」·「대기」 를 그린다(C5). 본문 초안이 바뀐 채 다른 작업으로 가거나
// 상세를 닫으려 하면 「버리고 이동 / 계속 편집」 을 묻는다(C7 — `leave`, 작업 페이지의 이동도 `leaveRef` 로 같은 길).
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { WORK_PRIORITIES, type WorkCall, type WorkFieldPatch, type WorkItem, type WorkRelation, type WorkRelationKind, type WorkStatus } from '../../../shared/work.js'
import { commentSlot, type DetailFinal, type EditSlot, type TaskDetailModel, type WriteSlot } from '../hooks/useTaskDetail.js'
import { emptyReason, parentCandidates } from '../parent-picker-model.js'
import { kindChangeCall, kindOptions, type KindOption } from '../kind-change-model.js'
import { DetailSideRow, SlotNote } from './DetailSideRow.js'
import { WorkParentPicker } from './WorkParentPicker.js'
import {
  ACTIVITY_FILTERS,
  ACTIVITY_FILTER_LABEL,
  CONFLICT_FIELD_LABEL,
  RELATION_LABEL,
  RELATION_ORDER,
  activityCounts,
  activityRows,
  checkRelationKey,
  doneRow,
  dueFromInput,
  dueInputValue,
  passesActivity,
  relativeTime,
  statusFill,
  statusMenuRows,
  statusText,
  type ActivityFilter,
  type ActivityRow,
  type StatusMenuRow,
} from '../task-detail-model.js'
import { toggleCheckLine } from '../markdown.js'
import { treesFor, type LinkedTree } from '../work-links-model.js'
import { RemoteLinksSection, WorkButtons, WorkLinksContext, WorkRunSection, type DetailWorkActions } from './WorkLinkChips.js'
import { PRIORITY_GLYPH, PRIORITY_LABEL, UNRESTORABLE_RESOLUTION, dueTone, imeComposing, optimisticDoneAt, picksResolution, restorableResolution } from '../tasks-model.js'
import { MarkdownEditor } from './MarkdownEditor.js'
import { MarkdownView } from './MarkdownView.js'
import { KindIcon, SpaceDot, StatusCircle } from './TasksViews.js'

type Menu = 'status' | 'priority' | 'parent' | 'kind' | 'more' | null

/** 상세 이동 이력의 ← → (CORR-18 C8) — 작업 페이지의 `useDetailHistory`. */
export type DetailHistoryNav = { canBack: boolean; canForward: boolean; back: () => void; forward: () => void }
/** 이동 확인(C7) — 본문 초안이 바뀌었으면 확인을 띄우고 true(부르는 쪽은 이동하지 않는다), 아니면 false. */
export type DetailLeave = (action: () => void) => boolean

/** 보관·꺼내기·삭제(LIFE-862) — 작업 페이지가 보내고 목록을 다시 읽는다. 실패면 그 문구, 성공이면 null. */
export type DetailManage = { send: (call: WorkCall) => Promise<string | null> }

/** 상세를 받기 전에 보낸 입력 — 보내지 않았음을 그 자리에 알린다(R3-E: 화면에만 남지 않게). */
const NOT_READY = '상세를 받는 중이라 보내지 않았습니다 — 받은 뒤 다시 하세요.'

const NO_TREES: LinkedTree[] = []
/** 앞 변경 확인 중 체크 칸이 막힌 이유(r1 E — 줄 서기 대신 막음: 같은 본문 칸 대체로 앞 체크가 지워지지 않게). */
const CHECK_HOLD = '앞 변경을 출처가 확인하는 중… — 확인된 뒤 체크할 수 있습니다'

export function TaskDetail({ detail, full, now, escapeRef, onToggleFull, onClose, spaceOf, work, manage, history, leaveRef, onCreateChild }: {
  detail: TaskDetailModel
  full: boolean
  now: number
  /** 작업 페이지 키 처리기가 Esc 첫 단계로 묻는다 — 열린 메뉴·팝오버를 닫았으면 true. */
  escapeRef: React.MutableRefObject<(() => boolean) | null>
  onToggleFull: () => void
  onClose: () => void
  /** 스페이스 키 → 이름·색(설정의 스페이스 목록). 모르면 null. */
  spaceOf: (spaceKey: string) => { name: string; color: string | null; index: number } | null
  /** 작업 버튼·실행 영역(LIFE-603). 없으면 그리지 않는다. */
  work?: DetailWorkActions
  /** 보관·꺼내기·삭제(LIFE-862). 없으면 ⋯ 메뉴를 그리지 않는다. */
  manage?: DetailManage
  /** 이동 이력 ← →(C8). 없으면 버튼이 흐리다. */
  history?: DetailHistoryNav
  /** 작업 페이지의 이동(카드·검색·닫기)이 묻는 이동 확인(C7). */
  leaveRef?: React.MutableRefObject<DetailLeave | null>
  /** 「이 작업의 자식으로 만들기」(C12) — 만들기 창을 부모 채워 연다. 없으면 버튼이 없다. */
  onCreateChild?: (input: { parentId: string; kindKey: string }) => void
}): React.JSX.Element | null {
  const { item, base, phase, statuses, descriptor, connection, blocked, conflict } = detail
  const [menu, setMenu] = useState<Menu>(null)
  const [confirm, setConfirm] = useState<StatusMenuRow | null>(null)
  const [editing, setEditing] = useState(false)
  const [bodySaving, setBodySaving] = useState(false)
  const [bodyError, setBodyError] = useState<string | null>(null)
  const [bodyNote, setBodyNote] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [manageBusy, setManageBusy] = useState(false)
  const [manageError, setManageError] = useState<string | null>(null)
  /** 본문 초안을 버릴지 묻는 중인 이동(C7). */
  const [leaving, setLeaving] = useState<{ run: () => void } | null>(null)
  const keyPattern = descriptor?.keyPattern ?? null
  const sourceName = descriptor?.name ?? connection?.name ?? '출처'
  const links = useContext(WorkLinksContext)
  const trees = links === null || item === null || detail.target === null ? NO_TREES : treesFor({ trees: links.trees, connectionId: detail.target.connectionId, itemId: item.id, key: item.key })
  // 열린 상세에서 이 작업의 로컬 링크(경로 묶음)가 바뀌면 단건을 다시 읽는다(LIFE-635 X5-1) — 같은 작업 안의 변화만, 처음 그릴 때는 아니다.
  const linkPaths = trees.map((tree) => tree.path).sort().join('\n')
  const seenLinks = useRef<{ uid: string | null; paths: string } | null>(null)
  const loaded = item !== null
  useEffect(() => {
    if (!loaded) return
    const seen = seenLinks.current
    seenLinks.current = { uid: detail.uid, paths: linkPaths }
    if (seen !== null && seen.uid === detail.uid && seen.paths !== linkPaths) detail.refreshLinks()
  }, [linkPaths, detail.uid, loaded])

  // 다른 작업으로 바뀌면 열린 메뉴·편집을 버린다.
  useEffect(() => {
    setMenu(null)
    setConfirm(null)
    setEditing(false)
    setBodySaving(false)
    setBodyError(null)
    setBodyNote(null)
    setDeleting(false)
    setManageError(null)
    setLeaving(null)
  }, [detail.uid])
  // 같은 작업의 새 열기 회차(연결 세대 변경) — 앞 회차의 저장은 결과를 받지 않으므로 「저장 중」 만 풀고 초안은 둔다(R2-C).
  const savingRef = useRef(bodySaving)
  savingRef.current = bodySaving
  useEffect(() => {
    if (!savingRef.current) return
    setBodySaving(false)
    setBodyNote(null)
    setBodyError('연결이 바뀌어 저장 결과를 확인하지 못했습니다 — 초안은 그대로입니다. 다시 저장하세요.')
  }, [detail.session])
  /** 본문 편집기의 지금 초안 — 보낸 값과 비교한다(R2-B). */
  const bodyDraft = useRef('')
  /** 본문 초안이 연 값과 다른가(C7) — 편집기가 열려 있고 초안 ≠ 지금 본문. 초안은 편집기만 다시 그리므로 물을 때 견준다. */
  const shownRef = useRef({ editing, body: item?.body ?? '' })
  shownRef.current = { editing, body: item?.body ?? '' }
  /** 사용자 조작의 이동·닫기 — 초안이 바뀌었으면 확인을 띄우고 true. */
  const guard: DetailLeave = (action) => {
    if (!shownRef.current.editing || bodyDraft.current === shownRef.current.body) return false
    setMenu(null)
    setLeaving({ run: action })
    return true
  }
  if (leaveRef !== undefined) leaveRef.current = guard
  useEffect(() => () => { if (leaveRef !== undefined) leaveRef.current = null }, [leaveRef])
  const leave = (action: () => void): void => { if (!guard(action)) action() }
  // 이동 확인이 뜨면 보이게 — 스크롤 맨 위라 화면 밖일 수 있다(r1 H).
  const leaveRefEl = useRef<HTMLDivElement | null>(null)
  useEffect(() => { if (leaving !== null) leaveRefEl.current?.scrollIntoView?.({ block: 'nearest' }) }, [leaving])
  // 편집기가 닫히면 본문의 편집 기준도 놓는다(열 때 `openEditor` 가 잡는다 — R3-A).
  useEffect(() => { if (!editing) detail.dropBasis('body') }, [editing])

  escapeRef.current = () => {
    if (leaving !== null) { setLeaving(null); return true }
    if (deleting) { if (!manageBusy) setDeleting(false); return true }
    if (confirm !== null) { setConfirm(null); return true }
    if (menu !== null) { setMenu(null); return true }
    return false
  }
  // 언마운트되면 비운다 — 옛 클로저(메뉴 열림)가 남아 페이지 Esc 를 계속 삼키지 않게(LIFE-682 r1 지적 2).
  useEffect(() => () => { escapeRef.current = null }, [escapeRef])

  // 상세 단건 읽기 실패(첫 읽기·새로 불러오기) — 목록 값이 있어도 보이고 다시 읽는다(R6-E). 받기 전이면 편집은 계속 막혀 있다(이유 = 받지 못함).
  const loadError = phase.state !== 'error' ? null : (
    <div className="issue-conflict is-error" data-issue-load-error="" role="status">
      <div className="issue-conflict-text">{base === null ? '작업을 열지 못했습니다' : '서버 값을 다시 받지 못했습니다'} — {phase.message}</div>
      <div className="issue-conflict-actions">
        <button type="button" className="issue-btn is-primary" data-issue-retry="" disabled={!detail.canReload} onClick={() => detail.reloadFromServer()}>다시 시도</button>
      </div>
    </div>
  )

  // 이동 이력 ← →(C8) — 편집 화면·「없는 작업」·불러오는 중 화면 모두(r1 C — 이력의 사라진 작업에서 막다른 길이 되지 않게).
  const back = (): void => { if (history?.canBack === true) leave(history.back) }
  const forward = (): void => { if (history?.canForward === true) leave(history.forward) }
  const pathNav = (
    <>
      <button type="button" className="issue-detail-icon issue-path-nav" data-detail-back="" disabled={history?.canBack !== true} onClick={back} title="뒤로 (←)" aria-label="뒤로">←</button>
      <button type="button" className="issue-detail-icon issue-path-nav" data-detail-forward="" disabled={history?.canForward !== true} onClick={forward} title="앞으로 (→)" aria-label="앞으로">→</button>
    </>
  )
  /** ← → 키(C8 H10) — 입력·편집기·열린 메뉴·확인 밖, 수식 키·조합 없을 때만. 입력 칸 안의 ← → 는 캐럿 이동 그대로. */
  const arrowKeys = (event: React.KeyboardEvent): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || imeComposing(event.nativeEvent)) return
    if (menu !== null || confirm !== null || leaving !== null || deleting) return
    const target = event.target
    if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, [role="menu"], [role="listbox"]') !== null)) return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'ArrowLeft') back()
    else forward()
  }

  // 출처가 단건을 거절했다(LIFE-862 C11ⓖ — 다른 곳에서 지운 작업). 편집 화면 대신 안내만 — 목록 값으로 그리지 않는다.
  if (detail.gone !== null) {
    return (
      <aside className={`issue-detail${full ? ' is-full' : ''}`} data-issue-detail="" data-issue-gone={item?.key ?? ''} aria-label="없는 작업" onKeyDown={arrowKeys}>
        <div className="issue-detail-head">
          <span className="issue-detail-key">{item?.key ?? ''}</span>
          <span className="issue-detail-head-spacer" />
          <button type="button" className="issue-detail-icon" onClick={onClose} aria-label="상세 닫기">✕</button>
        </div>
        <div className="issue-detail-path" data-detail-path="">{pathNav}</div>
        <div className="issue-detail-scroll">
          <div className="issue-detail-inner">
            <div className="issue-gone" role="status">
              <div className="issue-gone-title">없는 작업</div>
              <div className="issue-gone-body">{item === null ? '이 작업' : `${item.key} 「${item.title}」`} 은(는) 출처에 없습니다 — 다른 곳에서 지웠을 수 있습니다.</div>
              <div className="issue-gone-note">{detail.gone}</div>
            </div>
          </div>
        </div>
      </aside>
    )
  }

  if (item === null) {
    return (
      <aside className={`issue-detail${full ? ' is-full' : ''}`} data-issue-detail="" aria-label="작업 상세" onKeyDown={arrowKeys}>
        <div className="issue-detail-head">
          <span className="issue-detail-head-spacer" />
          <button type="button" className="issue-detail-icon" onClick={onClose} aria-label="상세 닫기">✕</button>
        </div>
        <div className="issue-detail-path" data-detail-path="">{pathNav}</div>
        <div className="issue-detail-scroll">
          <div className="issue-detail-inner">
            {loadError ?? <div className="issue-detail-loading">불러오는 중…</div>}
          </div>
        </div>
      </aside>
    )
  }

  const status = statuses?.find((entry) => entry.key === item.statusKey) ?? null
  const space = spaceOf(item.spaceKey)
  const versionOf = detail.versionOf
  // ⋯ 메뉴(LIFE-862) — 능력이 숨김이면 그 줄이 없고(LA·Jira), 흐림이면 이유와 함께 막힌다. 줄이 하나도 없으면 단추도 없다.
  const archived = item.archived === true
  const manageRows = manage === undefined ? [] : [
    { cap: detail.caps?.itemArchive, id: archived ? 'unarchive' : 'archive', label: archived ? '꺼내기' : '보관', danger: false },
    { cap: detail.caps?.itemDelete, id: 'delete', label: '삭제…', danger: true },
  ].filter((row) => row.cap !== undefined && row.cap.state !== 'hidden')
  const runManage = async (call: WorkCall): Promise<void> => {
    if (manage === undefined || manageBusy) return
    setManageBusy(true)
    setManageError(null)
    const failed = await manage.send(call)
    setManageBusy(false)
    setManageError(failed)
    if (failed === null) setDeleting(false)
  }
  const pickManage = (id: string): void => {
    setMenu(null)
    if (id === 'delete') { setManageError(null); setDeleting(true); return }
    void runManage(id === 'archive' ? { op: 'archiveItem', itemId: item.id } : { op: 'unarchiveItem', itemId: item.id })
  }
  /** 쓸 수 있는가 — hook 의 막힘에는 「상세를 아직 받지 않음」 도 들어 있다(R3-E: 제목·필드·연결·자식도 받은 뒤에만). */
  const writable = blocked === null
  /** 상세(본문 포함)를 출처에서 받았는가 — 받기 전에는 본문 편집·체크 칸을 막는다(R1-B: 목록 값엔 본문이 없어 빈 본문을 저장할 수 있다). */
  const bodyReady = base !== null
  /** 본문에 corral 이 바꿀 수 없는 요소가 있으면(LIFE-605 C6 — 출처가 준 이유) 편집을 열지 않는다. 체크 칸은 그 상태만 바꾸므로 열어 둔다. */
  const bodyLock = item.bodyLock
  /** 본문 편집을 연다 — 지금 서버 값을 본문의 편집 기준으로 잡는다(R3-A). */
  const openEditor = (): void => {
    detail.holdBasis('body')
    setEditing(true)
  }

  const pickStatus = (row: StatusMenuRow): void => {
    setMenu(null)
    if (row.current) return
    if (row.back) { setConfirm(row); return }
    applyStatus(row)
  }
  const applyStatus = (row: StatusMenuRow): void => {
    setConfirm(null)
    const before = { statusKey: item.statusKey, category: item.category, resolution: item.resolution }
    const resolution = row.category === 'done' ? row.resolution : null
    // 원래 완료 갈래를 다시 쓸 수 없으면(LA archived·duplicate 등) 되돌리기를 내지 않고 그 사실을 알린다 — 완료함으로 바꿔 끼우지 않는다(R1-G).
    const restorable = restorableResolution({ item: before, picks: picksResolution(detail.caps) })
    void detail.write({
      call: { op: 'changeStatus', itemId: item.id, statusKey: row.statusKey, ifVersion: versionOf(base), resolution: row.resolution },
      optimistic: (value) => ({ ...value, statusKey: row.statusKey, category: row.category, resolution, doneAt: optimisticDoneAt({ from: value.category, to: row.category, doneAt: value.doneAt }) }),
      label: restorable.restorable ? `${item.key} → ${row.label}` : `${item.key} → ${row.label} · ${UNRESTORABLE_RESOLUTION}`,
      undo: restorable.restorable
        ? (now) => ({
          call: { op: 'changeStatus', itemId: item.id, statusKey: before.statusKey, ifVersion: versionOf(now), resolution: restorable.resolution },
          // 되돌리기도 상태 이동이다 — done 으로 돌아가면 출처는 진입 시각을 새로 쓴다(LA resolveDoneAt). 옛 doneAt 을 되살리지 않는다(LIFE-702 H1).
          optimistic: (value) => ({ ...value, ...before, doneAt: optimisticDoneAt({ from: value.category, to: before.category, doneAt: value.doneAt }) }),
          label: null,
          undo: null,
        })
        : null,
    })
  }
  const saveFields = ({ fields, label, optimistic, undoFields, basis, slot }: SaveFieldsInput): Promise<unknown> => detail.write({
    call: fieldCall({ itemId: item.id, fields, ifVersion: versionOf(base) }),
    optimistic,
    label,
    basis,
    slot,
    undo: (now) => ({ call: fieldCall({ itemId: item.id, fields: undoFields, ifVersion: versionOf(now) }), optimistic: (value) => ({ ...value, ...undoFields }), label: null, undo: null, slot }),
  })

  // 체크 칸은 앞 쓰기 확인 중 막는다(C5 줄 서기 밖) — 줄의 본문은 칸마다 1건이라, 확인 전 본문에서 만든 다음 체크가 앞 체크를 지운다.
  const toggleCheck = ({ line, checked }: { line: number; checked: boolean }): void => {
    if (!writable || !bodyReady || detail.holding) return
    const source = item.body ?? ''
    const next = toggleCheckLine({ source, line, checked })
    if (next === null) return
    // 체크 칸은 되돌리기 토스트를 내지 않는다(수정 5 — 되돌리기가 그 뒤 본문 변경까지 지우는 길을 없앤다). 저장 자체는 그 줄만 바뀐 본문.
    void detail.write({ call: fieldCall({ itemId: item.id, fields: { body: next }, ifVersion: versionOf(base) }), optimistic: (value) => ({ ...value, body: next }), label: null, undo: null, slot: 'body' })
  }
  const saveBody = async (text: string): Promise<void> => {
    if (!bodyReady) return
    setBodySaving(true)
    setBodyError(null)
    setBodyNote(null)
    const outcome = await detail.write({ call: fieldCall({ itemId: item.id, fields: { body: text }, ifVersion: versionOf(base) }), optimistic: (value) => ({ ...value, body: text }), label: null, undo: null, quiet: true, basis: 'body' })
    // 확인 지연 — 편집기(초안)를 둔 채 기다린다. 늦게 거절되면 초안이 남는다(R1-C). 늦은 결과도 아래 같은 정리로 간다.
    if (outcome.kind === 'late') setBodyNote('출처 확인이 늦어지고 있습니다 — 답이 오면 닫습니다. 초안은 그대로 둡니다.')
    const final = await detail.finalOf(outcome)
    // 떠난 회차의 결과는 지금 상세(새 회차의 편집기·초안)를 건드리지 않는다(R1-A·R2-A). 「저장 중」 은 회차 변경이 푼다.
    if (final.kind === 'left') return
    setBodySaving(false)
    setBodyNote(null)
    if (final.kind === 'ok') {
      // 보낸 값과 지금 초안이 같을 때만 닫는다 — 저장 중 더 고쳤으면 편집기를 두고 알린다(R2-B).
      if (bodyDraft.current === text) setEditing(false)
      else setBodyNote('보낸 내용은 저장했습니다 — 그 뒤 고친 내용은 아직 저장하지 않았습니다.')
      return
    }
    if (final.kind === 'failed') setBodyError(final.error.kind === 'conflict' ? '저장하지 않았습니다 — 위 충돌을 먼저 정하세요.' : `저장하지 못했습니다 — ${final.error.message}`)
    else if (final.kind === 'dropped') setBodyError(`저장하지 않았습니다 — ${final.message}`)
    else if (final.kind === 'busy') setBodyError('앞 변경을 출처가 확인하는 중입니다 — 잠시 뒤 다시 저장하세요.')
    else setBodyError('상세를 다시 받는 중입니다 — 잠시 뒤 다시 저장하세요.')
  }

  /**
   * 「내 값으로 덮기」 — 덮은 요청의 종류대로 정리한다(R3-B). 본문 덮기가 성공하면 「보낸 값 = 지금 값」 일 때만 편집기를 닫고,
   * 다른 칸 덮기는 본문 편집(초안·편집기)을 건드리지 않는다.
   */
  const overrideConflict = async (): Promise<void> => {
    const sentBody = conflict !== null && conflict.call.op === 'updateItem' ? conflict.call.fields.body : undefined
    const final = await detail.overrideConflict()
    if (final?.kind !== 'ok' || sentBody === undefined || !editing) return
    setBodyError(null)
    if (bodyDraft.current === sentBody) setEditing(false)
    else setBodyNote('보낸 내용은 저장했습니다 — 그 뒤 고친 내용은 아직 저장하지 않았습니다.')
  }

  const slots = detail.slots
  const open = (id: string): void => leave(() => detail.openItem(id))
  const openKey = (key: string): void => leave(() => void detail.openKey(key))

  return (
    <aside
      className={`issue-detail${full ? ' is-full' : ''}`}
      data-issue-detail={item.key}
      aria-label={`${item.key} 상세`}
      onKeyDownCapture={(event) => {
        // Esc 단계: 열린 메뉴·확인 팝오버가 입력보다 먼저 닫힌다 — 포커스가 제목·편집기에 있어도(R1-I). 입력 칸은 이 Esc 를 받지 않는다.
        if (event.key !== 'Escape' || imeComposing(event.nativeEvent) || (menu === null && confirm === null && leaving === null)) return
        event.preventDefault()
        event.stopPropagation()
        setMenu(null)
        setConfirm(null)
        setLeaving(null)
      }}
      onKeyDown={arrowKeys}
    >
      <div className="issue-detail-head">
        <KindIcon kind={item.kind} />
        <span className="issue-detail-key">{item.key}</span>
        <span className="issue-detail-kind">{item.kind.label}</span>
        <span className="issue-detail-space" data-issue-space={item.spaceKey}>
          {space === null ? null : <SpaceDot color={space.color} index={space.index} />}
          {space?.name ?? item.spaceKey} · {sourceName}
        </span>
        {archived ? <span className="issue-archived-chip" data-issue-archived="">보관됨</span> : null}
        <span className="issue-detail-head-spacer" />
        {manageRows.length === 0 ? null : (
          <div className="issue-more-anchor" data-detail-menu="">
            <button type="button" className="issue-detail-icon" data-issue-more="" aria-expanded={menu === 'more'} title="더 보기" aria-label="더 보기" onClick={() => setMenu(menu === 'more' ? null : 'more')}>⋯</button>
            {menu === 'more' ? (
              <div className="tasks-menu issue-more-menu" data-tasks-menu="more" role="menu">
                {manageRows.map((row) => {
                  const reason = row.cap?.state === 'disabled' ? row.cap.reason : blocked
                  return (
                    <button
                      key={row.id}
                      type="button"
                      role="menuitem"
                      className={`tasks-menu-row${row.danger ? ' is-danger' : ''}${reason === null ? '' : ' is-disabled'}`}
                      data-issue-manage={row.id}
                      aria-disabled={reason === null ? undefined : true}
                      title={reason ?? undefined}
                      onClick={() => { if (reason === null && !manageBusy) pickManage(row.id) }}
                    >
                      <span className="tasks-menu-name">{row.label}</span>
                    </button>
                  )
                })}
              </div>
            ) : null}
          </div>
        )}
        <button type="button" className="issue-detail-icon" data-issue-full={full ? 'full' : 'panel'} onClick={onToggleFull} title={full ? '패널로' : '페이지 전체로'} aria-label={full ? '패널로' : '페이지 전체로'}>⤢</button>
        <button type="button" className="issue-detail-icon" data-issue-close="" onClick={() => (full ? onClose() : leave(onClose))} title="닫기 (Esc)" aria-label="상세 닫기">✕</button>
      </div>
      <div className="issue-detail-path" data-detail-path="">
        {pathNav}
        {detail.parents.length === 0 ? null : (
          <nav className="issue-parents" data-issue-parents="" aria-label="부모 경로">
            {[...detail.parents].reverse().map((parent) => (
              <span key={parent.id} className="issue-parent">
                <button type="button" className="issue-parent-link" data-issue-parent={parent.key} onClick={() => open(parent.id)} title={parent.title}>
                  <span className="issue-parent-key">{parent.key}</span> <span className="issue-parent-title">{parent.title}</span>
                </button>
                <span className="issue-parent-sep" aria-hidden>›</span>
              </span>
            ))}
          </nav>
        )}
        <span className="issue-path-current" data-detail-path-current={item.key}>{item.key}</span>
        <span className="issue-detail-head-spacer" />
        {detail.busy ? <span className="issue-busy" data-issue-busy="">다시 받는 중…</span> : null}
      </div>
      <div className="issue-detail-scroll">
        <div className="issue-detail-inner" onMouseDown={(event) => { if (menu !== null && !(event.target instanceof Element && event.target.closest('[data-detail-menu]'))) setMenu(null) }}>
          {leaving === null ? null : (
            <div ref={leaveRefEl} className="issue-conflict" data-issue-leave-confirm="" role="alertdialog" aria-label="본문 초안 확인">
              <div className="issue-conflict-text">본문에 저장하지 않은 내용이 있습니다 — 버리고 이동할까요?</div>
              <div className="issue-conflict-actions">
                <button type="button" className="issue-btn" data-leave-keep="" onClick={() => setLeaving(null)}>계속 편집</button>
                <button type="button" className="issue-btn is-primary" data-leave-discard="" onClick={() => {
                  const run = leaving.run
                  setLeaving(null)
                  setEditing(false)
                  setBodyError(null)
                  setBodyNote(null)
                  run()
                }}>버리고 이동</button>
              </div>
            </div>
          )}
          {loadError}
          {manageError === null || deleting ? null : <div className="issue-conflict is-error" data-issue-manage-error="" role="alert"><div className="issue-conflict-text">{manageError}</div></div>}
          {conflict === null ? null : (
            <div className="issue-conflict" data-issue-conflict="" role="status">
              <div className="issue-conflict-text">
                <strong>{conflict.by ?? '다른 곳에서'}</strong> 가 {relativeTime({ at: conflict.at, now })} 이 작업을 바꿔 저장하지 않았습니다 —{' '}
                {conflict.fields.length === 0 ? '바뀐 칸을 알 수 없습니다' : conflict.fields.map((field) => <span key={field} className="issue-conflict-field" data-conflict-field={field}>{CONFLICT_FIELD_LABEL[field]}</span>)}
              </div>
              {editing ? <div className="issue-conflict-note">새로 불러오면 편집 중인 본문은 버려집니다.</div> : null}
              <div className="issue-conflict-actions">
                <button type="button" className="issue-btn is-primary" data-conflict-reload="" disabled={!writable || detail.holding} onClick={() => { setEditing(false); setBodyError(null); detail.reloadFromServer() }}>새로 불러오기</button>
                <button type="button" className="issue-btn" data-conflict-override="" disabled={!writable} onClick={() => { void overrideConflict() }}>내 값으로 덮기</button>
              </div>
            </div>
          )}

          <div className="issue-detail-cols">
            <div className="issue-detail-main" data-detail-main="">
              <div className="issue-title-box">
                <TitleField
                  item={item}
                  writable={writable}
                  blocked={blocked}
                  onHold={() => detail.holdBasis('title')}
                  onDone={() => detail.dropBasis('title')}
                  onSave={(title) => saveFields({ fields: { title }, label: `${item.key} 제목을 바꿨습니다`, optimistic: (value) => ({ ...value, title }), undoFields: { title: item.title }, basis: 'title', slot: 'title' })}
                />
                <SlotNote state={slots.get('title')} />
              </div>

              <section className="issue-section" data-issue-body="">
                <div className="issue-section-head">
                  <span>본문</span>
                  <SlotNote state={editing ? undefined : slots.get('body')} />
                  <span className="issue-detail-head-spacer" />
                  {editing ? null : <button type="button" className="issue-link-btn" data-issue-body-edit="" disabled={!writable || !bodyReady || bodyLock !== null} title={blocked ?? bodyLock ?? (bodyReady ? undefined : '본문을 불러오는 중…')} onClick={openEditor}>편집</button>}
                </div>
                {bodyLock === null || editing ? null : <div className="issue-body-lock" data-issue-body-lock="">{bodyLock}</div>}
                {editing && item.bodySaveNote !== undefined ? <div className="issue-body-lock" data-issue-body-save-note="">{item.bodySaveNote}</div> : null}
                {editing ? (
                  <MarkdownEditor key={detail.uid ?? ''} initial={item.body ?? ''} keyPattern={keyPattern} saving={bodySaving} error={bodyError ?? bodyNote ?? (slots.get('body')?.state === 'waiting' ? '대기 — 앞 변경을 출처가 확인한 뒤 저장합니다' : null)} draftRef={bodyDraft} onSave={(text) => void saveBody(text)} onCancel={() => { setEditing(false); setBodyError(null); setBodyNote(null) }} />
                ) : (
                  <div
                    className="issue-body-view"
                    onClick={(event) => {
                      if (!writable || !bodyReady || bodyLock !== null || (event.target instanceof Element && event.target.closest('a, input, button'))) return
                      if ((window.getSelection()?.toString() ?? '') !== '') return
                      openEditor()
                    }}
                  >
                    {(item.body ?? '').trim().length === 0
                      ? <div className="md-empty">{base === null ? (phase.state === 'error' ? '본문을 받지 못했습니다 — 위의 「다시 시도」' : '본문을 불러오는 중…') : '본문이 없습니다 — 눌러서 쓰기'}</div>
                      : <MarkdownView source={item.body ?? ''} keyPattern={keyPattern} onOpenKey={openKey} onToggleCheck={writable && bodyReady && !detail.holding ? toggleCheck : undefined} checkReason={detail.holding ? CHECK_HOLD : undefined} />}
                  </div>
                )}
              </section>

              <Children detail={detail} item={item} onOpen={open} onCreateChild={onCreateChild} />
              <Activity detail={detail} statuses={statuses ?? []} sourceName={sourceName} now={now} keyPattern={keyPattern} onOpenKey={openKey} />
            </div>

            <div className="issue-detail-side" data-detail-side="">
              <div className="issue-fields" data-issue-fields="">
                <DetailSideRow label="상태" field="status" slot={slots.get('status')}>
                  <span className="issue-status-anchor" data-detail-menu="">
                    <button
                      type="button"
                      className={`issue-status-btn${writable ? '' : ' is-blocked'}${item.category === 'done' && item.resolution === 'cancelled' ? ' is-cancel' : ''}`}
                      data-issue-status={item.statusKey}
                      data-issue-resolution={item.resolution ?? ''}
                      title={blocked ?? undefined}
                      aria-disabled={writable ? undefined : true}
                      aria-expanded={menu === 'status'}
                      onClick={() => {
                        if (!writable) return
                        if (menu === 'status') { setMenu(null); return }
                        setMenu('status')
                        void detail.loadTransitions()
                      }}
                    >
                      <StatusCircle category={item.category} fill={statusFill({ statuses: statuses ?? [], statusKey: item.statusKey })} />
                      <span>{statusText({ status, item })}</span>
                      <span className="tasks-caret" aria-hidden>▾</span>
                    </button>
                    {menu === 'status' ? <StatusMenu detail={detail} statuses={statuses ?? []} item={item} onPick={pickStatus} /> : null}
                    {confirm === null ? null : (
                      <div className="issue-confirm" data-issue-confirm="" role="dialog" aria-label="되돌리기 확인">
                        <div className="issue-confirm-text">{statusText({ status, item })} → {confirm.label} 로 되돌릴까요?</div>
                        <div className="issue-confirm-actions">
                          <button type="button" className="issue-btn" data-confirm-cancel="" onClick={() => setConfirm(null)}>취소</button>
                          <button type="button" className="issue-btn is-primary" data-confirm-ok="" onClick={() => applyStatus(confirm)}>되돌리기</button>
                        </div>
                      </div>
                    )}
                  </span>
                </DetailSideRow>
                <KindField detail={detail} item={item} menu={menu} setMenu={setMenu} writable={writable} />
                <ParentField detail={detail} item={item} menu={menu} setMenu={setMenu} writable={writable} onOpen={open} />
                <Fields detail={detail} item={item} now={now} menu={menu} setMenu={setMenu} writable={writable} saveFields={saveFields} />
                <BlockedRow item={item} onOpen={open} />
              </div>
              {work === undefined ? null : (
                <section className="issue-section issue-side-work" data-issue-work="">
                  <div className="issue-section-head"><span>작업</span><span className="issue-detail-head-spacer" /><WorkButtons trees={trees} actions={work} /></div>
                  <WorkRunSection trees={trees} itemKey={item.key} now={now} actions={work} />
                  <RemoteLinksSection item={item} trees={trees} now={now} />
                </section>
              )}
              <Relations detail={detail} item={item} spaceOf={spaceOf} onOpen={open} />
            </div>
          </div>
        </div>
      </div>
      {/* 삭제 확인(LIFE-862 C11ⓑ) — 상세 패널 밖(body)에 띄운다. 확인 키는 이 작업의 키 그대로 보낸다(저장소가 다시 견준다). */}
      {deleting ? createPortal(
        <div className="modal-scrim" data-modal-scrim="" onClick={() => { if (!manageBusy) setDeleting(false) }}>
          <div className="modal modal-confirm" role="dialog" aria-label="작업 삭제 확인" data-issue-delete-confirm={item.key} onClick={(event) => event.stopPropagation()}>
            <div className="modal-head modal-head-plain">
              <h2 className="modal-title">{item.key} 작업을 지울까요?</h2>
              <button type="button" className="modal-close" aria-label="닫기" disabled={manageBusy} onClick={() => setDeleting(false)}>✕</button>
            </div>
            <div className="modal-body">
              <p className="modal-desc">「{item.title}」 과 그 코멘트·변경 기록·연결·작업 링크를 함께 지웁니다. 되돌릴 수 없습니다.</p>
            </div>
            {manageError === null ? null : <p className="modal-note" data-issue-delete-error="" role="alert">{manageError}</p>}
            <div className="modal-footer">
              <button type="button" className="btn-ghost" data-delete-cancel="" disabled={manageBusy} onClick={() => setDeleting(false)}>취소</button>
              <button type="button" className="btn-danger" data-delete-ok="" disabled={manageBusy} onClick={() => void runManage({ op: 'deleteItem', itemId: item.id, confirmKey: item.key })}>{manageBusy ? '지우는 중…' : '삭제'}</button>
            </div>
          </div>
        </div>,
        document.body,
      ) : null}
    </aside>
  )
}

function fieldCall({ itemId, fields, ifVersion }: { itemId: string; fields: WorkFieldPatch; ifVersion: string | null }): WorkCall {
  return { op: 'updateItem', itemId, fields, ifVersion }
}

function StatusMenu({ detail, statuses, item, onPick }: { detail: TaskDetailModel; statuses: WorkStatus[]; item: WorkItem; onPick: (row: StatusMenuRow) => void }): React.JSX.Element {
  const mode = detail.caps?.transition.mode ?? 'any'
  const known = detail.transitions
  const allowed = mode === 'allowed' ? (known?.state === 'ready' ? known.value : []) : null
  const rows = statusMenuRows({ statuses, item, allowed, picks: picksResolution(detail.caps) })
  return (
    <div className="tasks-menu issue-status-menu" data-tasks-menu="status" data-detail-menu="" role="menu">
      {mode === 'allowed' && known?.state === 'loading' ? <div className="tasks-menu-note">허용 전이를 받는 중…</div> : null}
      {mode === 'allowed' && known?.state === 'error' ? <div className="tasks-menu-note">허용 전이를 받지 못했습니다 — {known.message}</div> : null}
      {rows.map((row) => (
        <button
          key={`${row.statusKey}:${row.resolution ?? ''}`}
          type="button"
          role="menuitem"
          className={`tasks-menu-row${row.current ? ' is-on' : ''}${row.resolution === 'cancelled' ? ' is-cancel' : ''}`}
          data-status-row={row.statusKey}
          data-status-resolution={row.resolution ?? ''}
          onClick={() => onPick(row)}
        >
          <StatusCircle category={row.category} fill={statusFill({ statuses, statusKey: row.statusKey })} />
          <span className="tasks-menu-name">{row.label}</span>
          {row.back ? <span className="issue-status-back">되돌리기</span> : null}
        </button>
      ))}
      {mode === 'allowed' && known?.state === 'ready'
        ? detail.transitionBlocks.flatMap((entry) => {
          const status = statuses.find((candidate) => candidate.key === entry.statusKey)
          if (status === undefined || rows.some((row) => row.statusKey === entry.statusKey)) return []
          return [(
            <div key={`blocked:${entry.statusKey}`} className="tasks-menu-row is-blocked" role="menuitem" aria-disabled="true" title={entry.reason} data-status-blocked={entry.statusKey}>
              <StatusCircle category={status.category} fill={statusFill({ statuses, statusKey: status.key })} />
              <span className="tasks-menu-name">{status.label}</span>
              <span className="issue-status-blocked-reason" data-status-blocked-reason="">{entry.reason}</span>
            </div>
          )]
        })
        : null}
      {mode === 'allowed' && known?.state === 'ready' ? <div className="issue-status-foot" data-status-foot="">허용 전이 {known.value.length}개만</div> : null}
    </div>
  )
}

/**
 * 제목 — 막힌 동안(상세를 받는 중·다시 받는 중·연결 끊김·미확인 — `blocked`)은 입력 자체가 잠긴다(readOnly + 입력 무시 — 화면에만 남는 제목 없음, 수정 5).
 * 앞 쓰기 확인 중은 잠그지 않는다 — 저장(blur)은 hook 이 줄에 세운다(CORR-18 C5 S8).
 * 편집 기준은 **처음 고칠 때**의 base 로 잡는다(포커스가 아니다 — 잠긴 동안 포커스한 칸이 풀린 뒤 옛 판으로 저장하지 않게).
 */
function TitleField({ item, writable, blocked, onSave, onHold, onDone }: { item: WorkItem; writable: boolean; blocked: string | null; onSave: (title: string) => Promise<unknown>; onHold: () => void; onDone: () => void }): React.JSX.Element {
  const [draft, setDraft] = useState(item.title)
  const focused = useRef(false)
  const held = useRef(false)
  useEffect(() => { if (!focused.current) setDraft(item.title) }, [item.title, item.id])
  const commit = (): void => {
    const title = draft.trim()
    if (title.length === 0 || title === item.title) { setDraft(item.title); return }
    void onSave(title)
  }
  return (
    <input
      className="issue-title"
      data-issue-title=""
      value={draft}
      readOnly={!writable}
      title={blocked ?? undefined}
      aria-label="제목"
      onFocus={() => { focused.current = true }}
      onChange={(event) => {
        if (!writable) return
        if (!held.current) { held.current = true; onHold() }
        setDraft(event.target.value)
      }}
      onBlur={() => {
        focused.current = false
        held.current = false
        if (writable) commit()
        else setDraft(item.title)
        onDone()
      }}
      onKeyDown={(event) => {
        if (imeComposing(event.nativeEvent)) return
        if (event.key === 'Enter') {
          event.preventDefault()
          event.currentTarget.blur()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          setDraft(item.title)
          focused.current = false
          // blur 가 저장하지 않게 — 값을 먼저 되돌린 뒤 흐린다.
          const element = event.currentTarget
          requestAnimationFrame(() => element.blur())
        }
      }}
    />
  )
}

type SaveFieldsInput = { fields: WorkFieldPatch; label: string; optimistic: (value: WorkItem) => WorkItem; undoFields: WorkFieldPatch; basis?: EditSlot; slot?: WriteSlot }

function Fields({ detail, item, now, menu, setMenu, writable, saveFields }: {
  detail: TaskDetailModel
  item: WorkItem
  now: number
  menu: Menu
  setMenu: (menu: Menu) => void
  writable: boolean
  saveFields: (input: SaveFieldsInput) => Promise<unknown>
}): React.JSX.Element {
  const placement = detail.caps?.placement ?? { state: 'on' as const }
  const tone = dueTone({ dueAt: item.dueAt, now })
  const done = doneRow({ item, now })
  const setPlacement = (next: 'board' | 'backlog'): void => {
    if (item.placement === next) return
    const before = item.placement ?? 'board'
    void detail.write({
      call: { op: 'setPlacement', itemId: item.id, placement: next, ifVersion: detail.versionOf(detail.base) },
      optimistic: (value) => ({ ...value, placement: next }),
      label: `${item.key} → ${next === 'board' ? '보드' : '백로그'}`,
      undo: (now) => ({ call: { op: 'setPlacement', itemId: item.id, placement: before, ifVersion: detail.versionOf(now) }, optimistic: (value) => ({ ...value, placement: before }), label: null, undo: null }),
    })
  }
  return (
    <>
      <DetailSideRow label="우선순위" field="priority" slot={detail.slots.get('priority')}>
      <span className="issue-status-anchor" data-detail-menu="">
        <button type="button" className="issue-field-btn" data-field="priority" disabled={!writable} title={detail.blocked ?? undefined} onClick={() => setMenu(menu === 'priority' ? null : 'priority')}>
          {item.priority === null ? <span className="issue-muted">없음</span> : <><span className={`tasks-prio prio-${item.priority}`}>{PRIORITY_GLYPH[item.priority] ?? '–'}</span> {PRIORITY_LABEL[item.priority]}</>}
        </button>
        {menu === 'priority' ? (
          <div className="tasks-menu issue-priority-menu" data-tasks-menu="priority-field" data-detail-menu="" role="menu">
            {[...WORK_PRIORITIES, null].map((priority) => (
              <button
                key={priority ?? 'none'}
                type="button"
                role="menuitem"
                className={`tasks-menu-row${item.priority === priority ? ' is-on' : ''}`}
                data-priority-row={priority ?? 'none'}
                onClick={() => {
                  setMenu(null)
                  if (priority === item.priority) return
                  const before = item.priority
                  void saveFields({ fields: { priority }, label: `${item.key} 우선순위 → ${priority === null ? '없음' : PRIORITY_LABEL[priority]}`, optimistic: (value) => ({ ...value, priority }), undoFields: { priority: before }, slot: 'priority' })
                }}
              >
                <span className={`tasks-prio${priority === null ? '' : ` prio-${priority}`}`}>{priority === null ? '' : PRIORITY_GLYPH[priority] ?? '–'}</span>
                <span className="tasks-menu-name">{priority === null ? '없음' : PRIORITY_LABEL[priority]}</span>
              </button>
            ))}
          </div>
        ) : null}
      </span>
      </DetailSideRow>
      <DetailSideRow label="마감" field="due" slot={detail.slots.get('due')}>
        <input
          type="date"
          className={`issue-due${tone === 'over' || tone === 'soon' ? ` due-${tone}` : ''}`}
          data-field="due"
          value={dueInputValue(item.dueAt)}
          disabled={!writable}
          title={detail.blocked ?? undefined}
          onChange={(event) => {
            const dueAt = dueFromInput(event.target.value)
            if (dueAt === undefined || dueInputValue(dueAt) === dueInputValue(item.dueAt)) return
            const before = item.dueAt
            void saveFields({ fields: { dueAt }, label: `${item.key} 마감 → ${dueAt === null ? '없음' : event.target.value}`, optimistic: (value) => ({ ...value, dueAt }), undoFields: { dueAt: before }, slot: 'due' })
          }}
        />
      </DetailSideRow>
      {done === null ? null : (
        <>
          <span className="issue-field-label">완료</span>
          <span className="issue-field-value issue-done-at" data-field="done-at" title="출처가 기록한 완료 시각 — 고칠 수 없습니다">
            {/* 값 칸은 flex 라 날짜와 숨김 span 이 따로 놓이면 span 앞 공백이 접힌다 — 한 inline 흐름으로 감싼다. */}
            <span>
              {done.date}
              {done.hidden ? <span className="issue-muted"> · 보드에서 숨김</span> : null}
            </span>
          </span>
        </>
      )}
      {placement.state === 'hidden' ? null : (
        <DetailSideRow label="배치" field="placement" slot={detail.slots.get('placement')}>
          <span className={`issue-segment${placement.state === 'disabled' ? ' is-disabled' : ''}`} data-field="placement" title={placement.state === 'disabled' ? placement.reason : detail.blocked ?? undefined}>
            {(['board', 'backlog'] as const).map((value) => (
              <button
                key={value}
                type="button"
                className={(item.placement ?? 'board') === value ? 'is-on' : ''}
                data-placement={value}
                disabled={placement.state !== 'on' || !writable}
                onClick={() => setPlacement(value)}
              >
                {value === 'board' ? '보드' : '백로그'}
              </button>
            ))}
          </span>
        </DetailSideRow>
      )}
    </>
  )
}

/**
 * 부모 칸(CORR-18 C1·C3·G5) — 값(키 + 제목, 누르면 그 작업으로) + 「바꾸기」(피커). 능력 `parentChange` 가 숨김이면 값만, 흐림이면 흐린 단추 + 이유(쓰기 0).
 * 고르면 `setParent` 1건(지금 부모를 다시 고르면 0) — 성공하면 되돌리기 토스트, 거절은 이 칸에 사유(낙관 값은 hook 이 되돌린다), 충돌은 배너.
 */
function ParentField({ detail, item, menu, setMenu, writable, onOpen }: { detail: TaskDetailModel; item: WorkItem; menu: Menu; setMenu: (menu: Menu) => void; writable: boolean; onOpen: (itemId: string) => void }): React.JSX.Element {
  const capability = detail.caps?.parentChange ?? { state: 'on' as const }
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { setError(null) }, [detail.uid])
  const items = detail.spaceData?.items ?? []
  const known = (id: string): { key: string; title: string } | null => {
    const chain = detail.parents.find((parent) => parent.id === id)
    if (chain !== undefined) return chain
    const listed = items.find((entry) => entry.id === id)
    return listed === undefined ? null : { key: listed.key, title: listed.title }
  }
  const parent = item.parentId === null ? null : known(item.parentId)
  const candidates = parentCandidates({ item, items })
  const reason = capability.state === 'disabled' ? capability.reason : null

  const pick = (parentId: string | null): void => {
    setMenu(null)
    if (parentId === item.parentId) return
    const before = item.parentId
    const target = parentId === null ? null : known(parentId)
    const beforeRef = before === null ? null : known(before)
    setError(null)
    void (async () => {
      const final = await detail.finalOf(await detail.write({
        call: { op: 'setParent', itemId: item.id, spaceKey: item.spaceKey, parentId, ifVersion: detail.versionOf(detail.base) },
        optimistic: (value) => ({ ...value, parentId }),
        label: `${item.key} 부모 → ${target === null ? '없음' : target.key}`,
        undo: (now) => ({ call: { op: 'setParent', itemId: item.id, spaceKey: item.spaceKey, parentId: before, ifVersion: detail.versionOf(now) }, optimistic: (value) => ({ ...value, parentId: before }), label: null, undo: null, slot: 'parent' }),
        quiet: true,
        slot: 'parent',
      }))
      if (final.kind === 'failed' && final.error.kind !== 'conflict') setError(`부모를 바꾸지 못했습니다 — ${final.error.message}${beforeRef === null ? '' : ` (그대로 ${beforeRef.key})`}`)
      else if (final.kind === 'ok') setError(null)
    })()
  }

  return (
    <DetailSideRow label="부모" field="parent" slot={detail.slots.get('parent')}>
      <span className="issue-status-anchor issue-parent-field" data-detail-menu="" data-issue-parent-field={item.parentId ?? ''}>
        {item.parentId === null ? <span className="issue-muted" data-parent-value="none">없음</span> : (
          <button type="button" className="issue-field-btn issue-parent-value" data-parent-value={parent?.key ?? item.parentId} title={parent?.title} onClick={() => { if (item.parentId !== null) onOpen(item.parentId) }}>
            <span className="issue-parent-value-title">{parent?.title ?? '(받아 두지 않은 작업)'}</span>
            <span className="issue-row-key">{parent?.key ?? ''}</span>
          </button>
        )}
        {capability.state === 'hidden' ? null : (
          <button
            type="button"
            className={`issue-link-btn${reason === null ? '' : ' is-disabled'}`}
            data-parent-change=""
            aria-disabled={reason !== null || !writable ? true : undefined}
            aria-expanded={menu === 'parent'}
            title={reason ?? detail.blocked ?? '부모 고르기'}
            onClick={() => {
              if (reason !== null || !writable) return
              setMenu(menu === 'parent' ? null : 'parent')
            }}
          >
            바꾸기
          </button>
        )}
        {menu === 'parent' ? (
          <WorkParentPicker
            item={item}
            candidates={candidates}
            emptyReason={detail.spaceData === null ? `이 스페이스(${item.spaceKey})의 작업을 받아 두지 않아 후보가 없습니다 — 작업 페이지에서 그 스페이스를 열면 후보가 생깁니다` : emptyReason({ kind: item.kind, kinds: detail.spaceData.kinds })}
            onPick={pick}
            onClose={() => setMenu(null)}
          />
        ) : null}
      </span>
      {reason === null ? null : <span className="issue-muted issue-reason" data-parent-reason="">{reason}</span>}
      {error === null ? null : <span className="issue-inline-error" data-parent-error="" role="status">{error}</span>}
    </DetailSideRow>
  )
}

/**
 * 종류 칸(CORR-19 C10·C11) — 값 + 「바꾸기」(스페이스 종류 목록). 능력 `kindChange` 가 숨김이면 값만, 흐림이면 흐린 단추 + 이유(쓰기 0).
 * 규칙에 걸리는 후보는 흐리고 이유(`kind-change-model.ts` — 편의, 출처가 권위). 고르면 `changeKind` 1건(지금 종류 = 0) —
 * 성공하면 되돌리기 토스트, 거절은 이 칸에 사유(낙관 값은 hook 이 되돌린다), 충돌은 배너. 쓰기는 줄 서기 칸 `kind`.
 */
function KindField({ detail, item, menu, setMenu, writable }: { detail: TaskDetailModel; item: WorkItem; menu: Menu; setMenu: (menu: Menu) => void; writable: boolean }): React.JSX.Element {
  const capability = detail.caps?.kindChange ?? { state: 'on' as const }
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { setError(null) }, [detail.uid])
  const reason = capability.state === 'disabled' ? capability.reason : null
  const kinds = detail.kinds ?? detail.spaceData?.kinds ?? []
  // 부모 종류 — 받아 둔 목록에 있으면 그것, 없으면 부모 경로(단건으로 읽은 사슬)에서. 목록 없이 연 상세도 흐린다(리뷰 r1 D).
  const listedParent = item.parentId === null ? null : (detail.spaceData?.items ?? []).find((entry) => entry.id === item.parentId) ?? null
  const chainParent = item.parentId === null ? null : detail.parents.find((entry) => entry.id === item.parentId) ?? null
  const parentRow = listedParent !== null ? { key: listedParent.key, kindKey: listedParent.kind.key } : chainParent === null ? null : { key: chainParent.key, kindKey: chainParent.kindKey }
  const options = kindOptions({
    item,
    kinds,
    parent: parentRow,
    children: detail.children.state === 'ready' ? detail.children.value : null,
  })

  const pick = (option: KindOption): void => {
    if (option.blocked !== null) return
    setMenu(null)
    if (option.current) return
    const before = item.kind
    const next = option.kind
    setError(null)
    void (async () => {
      const final = await detail.finalOf(await detail.write({
        call: kindChangeCall({ item, kindKey: next.key, ifVersion: detail.versionOf(detail.base) }),
        optimistic: (value) => ({ ...value, kind: next }),
        label: `${item.key} 종류 → ${next.label}`,
        undo: (now) => ({ call: kindChangeCall({ item, kindKey: before.key, ifVersion: detail.versionOf(now) }), optimistic: (value) => ({ ...value, kind: before }), label: null, undo: null, slot: 'kind' }),
        quiet: true,
        slot: 'kind',
      }))
      if (final.kind === 'failed' && final.error.kind !== 'conflict') setError(`종류를 바꾸지 못했습니다 — ${final.error.message} (그대로 ${before.label})`)
      else if (final.kind === 'ok') setError(null)
    })()
  }

  return (
    <DetailSideRow label="종류" field="kind" slot={detail.slots.get('kind')}>
      <span className="issue-status-anchor issue-kind-field" data-detail-menu="">
        <span className="issue-kind-value" data-issue-kind={item.kind.key}><KindIcon kind={item.kind} /> {item.kind.label}</span>
        {capability.state === 'hidden' ? null : (
          <button
            type="button"
            className={`issue-link-btn${reason === null ? '' : ' is-disabled'}`}
            data-kind-change=""
            aria-disabled={reason !== null || !writable ? true : undefined}
            aria-expanded={menu === 'kind'}
            title={reason ?? detail.blocked ?? '종류 고르기'}
            onClick={() => {
              if (reason !== null || !writable) return
              setMenu(menu === 'kind' ? null : 'kind')
            }}
          >
            바꾸기
          </button>
        )}
        {menu === 'kind' ? (
          <div className="tasks-menu issue-kind-menu" data-kind-menu={item.key} data-detail-menu="" role="menu" aria-label={`${item.key} 종류 고르기`}>
            {options.length === 0 ? <div className="tasks-menu-note" data-kind-empty="">이 스페이스의 종류 목록을 아직 받지 못했습니다</div> : null}
            {options.map((option) => (
              <button
                key={option.kind.key}
                type="button"
                role="menuitem"
                className={`tasks-menu-row${option.current ? ' is-on' : ''}${option.blocked === null ? '' : ' is-blocked'}`}
                data-kind-option={option.kind.key}
                aria-disabled={option.blocked === null ? undefined : true}
                title={option.blocked ?? undefined}
                onClick={() => pick(option)}
              >
                <KindIcon kind={option.kind} />
                <span className="tasks-menu-name">{option.kind.label}</span>
                {option.current ? <span className="issue-muted" data-kind-current="">지금</span> : null}
                {option.blocked === null ? null : <span className="issue-status-blocked-reason" data-kind-blocked="">{option.blocked}</span>}
              </button>
            ))}
          </div>
        ) : null}
      </span>
      {reason === null ? null : <span className="issue-muted issue-reason" data-kind-reason="">{reason}</span>}
      {error === null ? null : <span className="issue-inline-error" data-kind-error="" role="status">{error}</span>}
    </DetailSideRow>
  )
}

/** 막힘 칸 — 열린(완료 아닌) 「막힘」 연결 수와 키. 연결을 아직 받지 않았으면 —. */
function BlockedRow({ item, onOpen }: { item: WorkItem; onOpen: (itemId: string) => void }): React.JSX.Element {
  const open = item.relations === null ? null : item.relations.filter((relation) => relation.kind === 'is_blocked_by' && relation.other.category !== 'done')
  return (
    <DetailSideRow label="막힘" field="blocked">
      {open === null ? <span className="issue-muted">—</span> : open.length === 0 ? <span className="issue-muted" data-blocked-count="0">없음</span> : (
        <span className="issue-blocked-value" data-blocked-count={open.length}>
          <span className="issue-blocked-count">{open.length}</span>
          {open.map((relation) => (
            <button key={relation.id} type="button" className="issue-field-btn issue-row-key" data-blocked-key={relation.other.key} title={relation.other.title} onClick={() => onOpen(relation.other.id)}>{relation.other.key}</button>
          ))}
        </span>
      )}
    </DetailSideRow>
  )
}

function Relations({ detail, item, spaceOf, onOpen }: { detail: TaskDetailModel; item: WorkItem; spaceOf: (spaceKey: string) => { name: string; color: string | null; index: number } | null; onOpen: (itemId: string) => void }): React.JSX.Element | null {
  const capability = detail.caps?.relations ?? { state: 'on' as const }
  const [form, setForm] = useState(false)
  const [kind, setKind] = useState<WorkRelationKind>('relates_to')
  const [key, setKey] = useState('')
  const keyRef = useRef(key)
  keyRef.current = key
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  useEffect(() => { setForm(false); setKey(''); setError(null); setSending(false) }, [detail.uid])
  // 새 열기 회차(세대 변경) — 앞 회차의 요청은 결과를 받지 않는다. 보내는 중만 풀고 입력은 둔다(R2-C).
  useEffect(() => { setSending(false) }, [detail.session])
  if (capability.state === 'hidden') return null
  const enabled = capability.state === 'on' && detail.blocked === null
  const relations = item.relations ?? []
  const groups = RELATION_ORDER.map((relationKind) => ({ kind: relationKind, rows: relations.filter((relation) => relation.kind === relationKind) })).filter((group) => group.rows.length > 0)

  const remove = (relation: WorkRelation): void => {
    void detail.write({
      call: { op: 'removeRelation', itemId: item.id, relationId: relation.id },
      optimistic: (value) => ({ ...value, relations: value.relations === null ? null : value.relations.filter((entry) => entry.id !== relation.id) }),
      label: `${item.key} 연결 뗌 · ${RELATION_LABEL[relation.kind]} ${relation.other.key}`,
      undo: () => ({ call: { op: 'addRelation', itemId: item.id, kind: relation.kind, otherKey: relation.other.key }, optimistic: null, label: null, undo: null }),
    })
  }
  const submit = async (): Promise<void> => {
    const checked = checkRelationKey({ input: key, selfKey: item.key, keyPattern: detail.descriptor?.keyPattern ?? null })
    if (!checked.ok) { setError(checked.message); return }
    setSending(true)
    setError(null)
    // 대상이 있는지 읽어 본 뒤에만 쓴다 — 없는 키에는 출처 쓰기를 보내지 않는다(R1-H). 떠났으면(null) 아무것도 하지 않는다.
    const found = await detail.lookupKey(checked.key)
    if (found === null) return
    if (!found.found) { setSending(false); setError(found.message); return }
    const sent = key
    const final = await detail.finalOf(await detail.write({ call: { op: 'addRelation', itemId: item.id, kind, otherKey: found.item.key }, optimistic: null, label: null, undo: null, quiet: true }))
    if (final.kind === 'left') return
    setSending(false)
    if (final.kind === 'ok') {
      // 보낸 키 그대로일 때만 칸을 비우고 닫는다 — 그 사이 다른 키를 쳤으면 둔다(R2-B 같은 규칙).
      if (keyRef.current === sent) { setKey(''); setForm(false) }
      return
    }
    if (final.kind === 'failed') setError(final.error.message)
    else if (final.kind === 'dropped') setError(final.message)
    else if (final.kind === 'busy') setError('앞 변경을 출처가 확인하는 중입니다.')
    else if (final.kind === 'stale') setError(NOT_READY)
  }

  return (
    <section className={`issue-section${capability.state === 'disabled' ? ' is-disabled' : ''}`} data-issue-links="" title={capability.state === 'disabled' ? capability.reason : undefined}>
      <div className="issue-section-head"><span>연결</span><SlotNote state={detail.slots.get('relation')} /></div>
      {capability.state === 'disabled' ? <div className="issue-muted issue-reason">{capability.reason}</div> : null}
      {groups.map((group) => (
        <div key={group.kind} className="issue-link-group" data-link-group={group.kind}>
          <div className="issue-link-group-label">{RELATION_LABEL[group.kind]}</div>
          {group.rows.map((relation) => {
            const resolved = relation.other.category === 'done'
            const otherSpace = relation.other.spaceKey !== null && relation.other.spaceKey !== item.spaceKey ? spaceOf(relation.other.spaceKey) : null
            return (
              <div key={relation.id} className={`issue-link-row${resolved ? ' is-resolved' : ''}`} data-link-row={relation.other.key}>
                <StatusCircle category={relation.other.category} fill={0.5} />
                <button type="button" className="issue-link-open" onClick={() => onOpen(relation.other.id)} title={relation.other.statusLabel}>
                  <span className="issue-row-key">{relation.other.key}</span>
                  <span className="issue-row-title">{relation.other.title}</span>
                </button>
                {otherSpace === null ? null : (
                  <span className="issue-link-space" data-link-space={relation.other.spaceKey ?? ''}><SpaceDot color={otherSpace.color} index={otherSpace.index} />{otherSpace.name}</span>
                )}
                {enabled ? <button type="button" className="issue-row-remove" data-link-remove={relation.id} title="연결 떼기" aria-label="연결 떼기" onClick={() => remove(relation)}>✕</button> : null}
              </div>
            )
          })}
        </div>
      ))}
      {capability.state !== 'on' ? null : form ? (
        <div className="issue-link-form" data-link-form="">
          <div className="issue-segment" role="radiogroup" aria-label="연결 종류">
            {RELATION_ORDER.map((relationKind) => (
              <button key={relationKind} type="button" role="radio" aria-checked={kind === relationKind} className={kind === relationKind ? 'is-on' : ''} data-link-kind={relationKind} onClick={() => setKind(relationKind)}>{RELATION_LABEL[relationKind]}</button>
            ))}
          </div>
          <input
            className="issue-inline-input"
            data-link-key=""
            placeholder="작업 키"
            value={key}
            autoFocus
            spellCheck={false}
            onChange={(event) => { setKey(event.target.value); setError(null) }}
            onKeyDown={(event) => {
              if (imeComposing(event.nativeEvent)) return
              if (event.key === 'Enter') { event.preventDefault(); if (!sending) void submit() }
            }}
          />
          <button type="button" className="issue-btn is-primary" data-link-submit="" disabled={sending || !enabled} onClick={() => void submit()}>추가</button>
          <button type="button" className="issue-btn" onClick={() => { setForm(false); setError(null) }}>취소</button>
          {error === null ? null : <div className="issue-inline-error" data-link-error="" role="status">{error}</div>}
        </div>
      ) : (
        <button type="button" className="issue-add" data-link-add="" disabled={!enabled} title={detail.blocked ?? undefined} onClick={() => setForm(true)}>+ 연결 추가</button>
      )}
    </section>
  )
}

function Children({ detail, item, onOpen, onCreateChild }: { detail: TaskDetailModel; item: WorkItem; onOpen: (itemId: string) => void; onCreateChild?: (input: { parentId: string; kindKey: string }) => void }): React.JSX.Element | null {
  const [adding, setAdding] = useState(false)
  const childKinds = item.kind.childKinds
  /** 자식 추가의 종류(C11) — 받는 종류가 둘 이상이면 고른다, 기본 첫 종류. 고른 종류가 목록에 없으면(종류 정의가 바뀜) 첫 종류. */
  const [picked, setPicked] = useState<string | null>(null)
  const kindKey = picked !== null && childKinds.includes(picked) ? picked : childKinds[0]
  const kindLabel = (key: string): string => detail.spaceData?.kinds.find((kind) => kind.key === key)?.label ?? key
  const [title, setTitle] = useState('')
  const titleRef = useRef(title)
  titleRef.current = title
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  useEffect(() => { setAdding(false); setTitle(''); setError(null); setSending(false); setPicked(null) }, [detail.uid])
  useEffect(() => { setSending(false) }, [detail.session])
  const children = detail.children
  const canAdd = item.kind.childKinds.length > 0
  const rows = children.state === 'ready' ? children.value : []
  if (!canAdd && rows.length === 0) return null
  const done = rows.filter((row) => row.category === 'done').length

  const submit = async (): Promise<void> => {
    const value = title.trim()
    if (value.length === 0 || kindKey === undefined) return
    setSending(true)
    setError(null)
    const sent = title
    // 즉시든 30초 뒤든 확정까지 기다린다 — 자식 목록·부모 판·활동은 hook 이 다시 읽는다(R2-E·F). 여기서는 입력만 정리한다.
    const final = await detail.finalOf(await detail.write({ call: { op: 'createItem', spaceKey: item.spaceKey, parentId: item.id, kindKey, title: value }, optimistic: null, label: null, undo: null, quiet: true }))
    if (final.kind === 'left') return
    setSending(false)
    if (final.kind === 'ok') {
      if (titleRef.current === sent) { setTitle(''); setAdding(false) }
      return
    }
    if (final.kind === 'failed') setError(final.error.message)
    else if (final.kind === 'dropped') setError(final.message)
    else if (final.kind === 'busy') setError('앞 변경을 출처가 확인하는 중입니다.')
    else if (final.kind === 'stale') setError(NOT_READY)
  }

  return (
    <section className="issue-section" data-issue-children="">
      <div className="issue-section-head">
        <span>자식</span>
        {children.state === 'ready' ? <span className="issue-count" data-children-count="">{done}/{rows.length}</span> : null}
        <SlotNote state={detail.slots.get('child')} />
        <span className="issue-detail-head-spacer" />
        {/* 이 작업의 자식으로 만들기(C12) — 만들기 창을 부모·첫 자식 종류로 채워 연다. */}
        {!canAdd || onCreateChild === undefined || kindKey === undefined ? null : (
          <button type="button" className="issue-link-btn" data-child-create="" title="만들기 창에서 이 작업의 자식으로 만듭니다" onClick={() => onCreateChild({ parentId: item.id, kindKey: childKinds[0] ?? kindKey })}>이 작업의 자식으로 만들기</button>
        )}
      </div>
      {children.state === 'error' ? <div className="issue-inline-error">자식을 불러오지 못했습니다 — {children.message}</div> : null}
      {rows.map((child) => (
        <button key={child.id} type="button" className="issue-child-row" data-child-row={child.key} onClick={() => onOpen(child.id)}>
          <StatusCircle category={child.category} fill={0.5} />
          <span className="issue-row-key">{child.key}</span>
          <span className="issue-row-title">{child.title}</span>
        </button>
      ))}
      {!canAdd ? null : adding ? (
        <div className="issue-child-form" data-child-form="">
          {childKinds.length > 1 ? (
            <div className="issue-segment" role="radiogroup" aria-label="자식 종류" data-child-kinds="">
              {childKinds.map((key) => (
                <button key={key} type="button" role="radio" aria-checked={kindKey === key} className={kindKey === key ? 'is-on' : ''} data-child-kind={key} onClick={() => setPicked(key)}>{kindLabel(key)}</button>
              ))}
            </div>
          ) : null}
          <input
            className="issue-inline-input"
            data-child-title=""
            placeholder="자식 제목 — Enter"
            value={title}
            autoFocus
            onChange={(event) => { setTitle(event.target.value); setError(null) }}
            onKeyDown={(event) => {
              if (imeComposing(event.nativeEvent)) return
              if (event.key === 'Enter') { event.preventDefault(); if (!sending) void submit() }
            }}
          />
          <button type="button" className="issue-btn" onClick={() => { setAdding(false); setError(null) }}>취소</button>
          {error === null ? null : <div className="issue-inline-error" data-child-error="" role="status">{error}</div>}
        </div>
      ) : (
        <button type="button" className="issue-add" data-child-add="" disabled={detail.blocked !== null} title={detail.blocked ?? undefined} onClick={() => setAdding(true)}>+ 자식 추가</button>
      )}
    </section>
  )
}

function Activity({ detail, statuses, sourceName, now, keyPattern, onOpenKey }: { detail: TaskDetailModel; statuses: WorkStatus[]; sourceName: string; now: number; keyPattern: string | null; onOpenKey: (key: string) => void }): React.JSX.Element {
  const [filter, setFilter] = useState<ActivityFilter>('all')
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  /** 코멘트 행의 수정·삭제 문구(CORR-20) — 코멘트 id 별. 행이 사라져도(이미 지워진 코멘트 — D9) 활동 머리에 남긴다. */
  const [notes, setNotes] = useState<ReadonlyMap<string, string>>(new Map())
  useEffect(() => { setDraft(''); setError(null); setSending(false); setNotes(new Map()) }, [detail.uid])
  useEffect(() => { setSending(false) }, [detail.session])
  const history = detail.history.state === 'ready' ? detail.history.value : []
  const comments = detail.comments.state === 'ready' ? detail.comments.value : []
  const rows = useMemo(() => activityRows({ records: detail.records, history, comments, statuses, sourceName }), [detail.records, history, comments, statuses, sourceName])
  const counts = activityCounts(rows)
  const shown = rows.filter((row) => passesActivity({ row, filter }))
  const gate = detail.commentsGate
  const editGate = detail.commentEditGate
  const item = detail.item
  const noteOf = (commentId: string) => (message: string | null): void => setNotes((current) => {
    const next = new Map(current)
    if (message === null) next.delete(commentId)
    else next.set(commentId, message)
    return next
  })
  // 사라짐은 목록을 읽었을 때만 판정한다 — 읽는 중·실패면 빈 목록이라 남은 메모가 전부 사라진 것처럼 보인다.
  const gone = detail.comments.state === 'ready' ? [...notes].filter(([id]) => !comments.some((comment) => comment.id === id)) : []

  const submit = async (): Promise<void> => {
    if (item === null || draft.trim().length === 0) return
    setSending(true)
    setError(null)
    const sent = draft
    // 즉시든 30초 뒤든 확정까지 기다린다 — 코멘트 목록은 hook 이 다시 읽는다(R2-F).
    const final = await detail.finalOf(await detail.write({ call: { op: 'addComment', itemId: item.id, body: sent }, optimistic: null, label: null, undo: null, quiet: true }))
    // 떠난 회차(다른 작업·같은 작업 다시 열기·세대 변경)의 응답은 새 회차의 초안을 건드리지 않는다(R1-A·R2-A).
    if (final.kind === 'left') return
    setSending(false)
    if (final.kind === 'ok') {
      // 보낸 초안 그대로일 때만 비운다 — 보내는 중 더 쓴 초안은 둔다(R2-B 같은 규칙).
      setDraft((current) => (current === sent ? '' : current))
      return
    }
    if (final.kind === 'failed') setError(`남기지 못했습니다 — ${final.error.message}`)
    else if (final.kind === 'dropped') setError(`남기지 않았습니다 — ${final.message}`)
    else if (final.kind === 'busy') setError('앞 변경을 출처가 확인하는 중입니다.')
    else if (final.kind === 'stale') setError(NOT_READY)
  }

  return (
    <section className="issue-section issue-activity" data-issue-activity="">
      <div className="issue-section-head"><span>활동</span><SlotNote state={detail.slots.get('comment')} /></div>
      <div className="issue-segment issue-activity-filters" role="tablist">
        {ACTIVITY_FILTERS.map((entry) => (
          <button key={entry} type="button" role="tab" aria-selected={filter === entry} className={filter === entry ? 'is-on' : ''} data-activity-filter={entry} onClick={() => setFilter(entry)}>
            {ACTIVITY_FILTER_LABEL[entry]} <span className="issue-count">{counts[entry]}</span>
          </button>
        ))}
      </div>
      {gate === null ? (
        <div className="issue-composer" data-comment-composer="">
          <textarea
            data-editor-keys=""
            className="issue-composer-input"
            placeholder="코멘트 — markdown, ⌘↵ 로 남기기"
            value={draft}
            onChange={(event) => { setDraft(event.target.value); setError(null) }}
            onKeyDown={(event) => {
              if (imeComposing(event.nativeEvent)) return
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); if (!sending) void submit() }
            }}
          />
          {error === null ? null : <div className="issue-inline-error" data-comment-error="" role="status">{error}</div>}
        </div>
      ) : gate.state === 'off' && gate.reason !== null ? (
        <div className="issue-muted issue-reason" data-comment-off="">{gate.reason}</div>
      ) : null}
      {gate === null && editGate !== null && editGate.state === 'off' && editGate.reason !== null && comments.length > 0 ? <div className="issue-muted issue-reason" data-comment-edit-off="">{editGate.reason}</div> : null}
      {gone.map(([id, message]) => <div key={id} className="issue-inline-error" data-comment-gone={id} role="status">{message}</div>)}
      {shown.length === 0 && (filter === 'agent' || filter === 'run') ? <div className="issue-muted issue-empty" data-activity-empty={filter}>아직 없습니다 — 작업을 시작하거나 worktree 가 연결되면 채워집니다.</div> : null}
      {shown.length === 0 && (filter === 'all' || filter === 'change' || filter === 'comment') ? <div className="issue-muted issue-empty">아직 활동이 없습니다.</div> : null}
      <ol className="issue-activity-list">
        {shown.map((row) => (
          <li key={row.id} className={`issue-activity-row is-${row.kind}`} data-activity-row={row.kind} data-activity-origin={row.kind === 'change' ? row.origin : row.kind === 'comment' ? 'comment' : 'corral'}>
            <div className="issue-activity-meta"><span className="issue-activity-who">{row.who}</span> · <span title={new Date(row.at).toLocaleString()}>{relativeTime({ at: row.at, now })}</span></div>
            {row.kind === 'comment'
              ? <CommentBody detail={detail} row={row} keyPattern={keyPattern} onOpenKey={onOpenKey} note={notes.get(row.commentId) ?? null} setNote={noteOf(row.commentId)} />
              : <div className="issue-activity-text">{row.text}</div>}
            {(row.kind === 'agent' || row.kind === 'run') && row.quote !== null ? <div className="issue-activity-quote" data-activity-quote="">{row.quote}</div> : null}
          </li>
        ))}
      </ol>
    </section>
  )
}

/** 코멘트 쓰기 결과 → 그 행의 문구. 성공·떠남은 문구 없음. */
function commentFailText({ final, verb }: { final: DetailFinal; verb: '저장' | '삭제' }): string | null {
  switch (final.kind) {
    case 'failed': return `${verb}하지 못했습니다 — ${final.error.message}`
    case 'dropped': return `${verb}하지 않았습니다 — ${final.message}`
    case 'busy': return '앞 변경을 출처가 확인하는 중입니다.'
    case 'stale': return NOT_READY
    case 'ok':
    case 'left':
      return null
  }
}

/**
 * 코멘트 행 본문 + 수정·삭제(CORR-20). 능력 `commentEdit` — 켜짐이면 단추, 흐림이면 흐린 단추(이유는 title·활동 머리 한 줄), 숨김이면 단추 없음.
 * - 수정: 행 안 편집기(본문 편집기와 같은 Esc 규칙 — 바뀐 초안이면 첫 Esc 경고). 연 값 그대로면 쓰기 0 으로 닫고, 공백뿐이면 쓰기 0 + 문구.
 * - 삭제: 행 안 두 단계(「삭제」 → 「삭제 확인 / 취소」, Esc = 취소). 네이티브 대화상자를 쓰지 않는다.
 * - 쓰기 칸은 코멘트마다(`commentSlot`) — 「저장 중」 인 동안 그 행의 단추는 다시 누를 수 없다(Q8). 「대기」 중 다시 고르면 나중 값이 대신한다(Q4·Q5).
 */
function CommentBody({ detail, row, keyPattern, onOpenKey, note, setNote }: {
  detail: TaskDetailModel
  row: Extract<ActivityRow, { kind: 'comment' }>
  keyPattern: string | null
  onOpenKey: (key: string) => void
  note: string | null
  setNote: (message: string | null) => void
}): React.JSX.Element {
  /** 편집 중이면 연 때 본문. */
  const [editing, setEditing] = useState<{ opened: string } | null>(null)
  const [confirming, setConfirming] = useState(false)
  const draft = useRef('')
  const confirmRef = useRef<HTMLButtonElement | null>(null)
  useEffect(() => { if (confirming) confirmRef.current?.focus() }, [confirming])
  const gate = detail.commentEditGate
  const item = detail.item
  const slot = detail.slots.get(commentSlot(row.commentId))
  const saving = slot?.state === 'saving'
  const hidden = gate !== null && gate.state === 'off' && gate.reason === null
  const reason = (gate?.state === 'off' ? gate.reason : null) ?? detail.blocked ?? (saving ? '저장 중…' : null)

  const save = async (text: string): Promise<void> => {
    if (item === null || editing === null) return
    if (text.trim().length === 0) { setNote('코멘트 본문이 비었습니다 — 지우려면 「삭제」 를 쓰세요.'); return }
    if (text === editing.opened) { setEditing(null); setNote(null); return }
    setNote(null)
    const final = await detail.finalOf(await detail.write({ call: { op: 'updateComment', itemId: item.id, commentId: row.commentId, body: text }, optimistic: null, label: null, undo: null, quiet: true }))
    // 떠난 회차·같은 코멘트의 나중 쓰기에 밀림 — 이 결과로는 아무것도 하지 않는다.
    if (final.kind === 'left') return
    if (final.kind === 'ok') {
      // 보낸 값 그대로일 때만 닫는다 — 저장 중 더 고친 초안은 둔다(본문 편집기와 같은 규칙).
      if (draft.current === text) setEditing(null)
      else setNote('보낸 내용은 저장했습니다 — 그 뒤 고친 내용은 아직 저장하지 않았습니다.')
      return
    }
    setNote(commentFailText({ final, verb: '저장' }))
  }

  const remove = async (): Promise<void> => {
    if (item === null) return
    setConfirming(false)
    setNote(null)
    const final = await detail.finalOf(await detail.write({ call: { op: 'deleteComment', itemId: item.id, commentId: row.commentId }, optimistic: null, label: null, undo: null, quiet: true }))
    if (final.kind === 'left' || final.kind === 'ok') return
    setNote(commentFailText({ final, verb: '삭제' }))
  }

  return (
    <div className="issue-comment" data-comment-id={row.commentId}>
      {hidden ? null : (
        <div className="issue-comment-actions">
          <SlotNote state={slot} />
          {editing === null ? <button type="button" className="issue-link-btn" data-comment-edit="" disabled={reason !== null} title={reason ?? undefined} onClick={() => { draft.current = row.body; setEditing({ opened: row.body }); setNote(null) }}>수정</button> : null}
          {confirming ? null : <button type="button" className="issue-link-btn" data-comment-delete="" disabled={reason !== null} title={reason ?? undefined} onClick={() => { setConfirming(true); setNote(null) }}>삭제</button>}
        </div>
      )}
      {confirming ? (
        <div className="issue-comment-confirm" data-comment-confirm="" onKeyDown={(event) => { if (event.key === 'Escape' && !imeComposing(event.nativeEvent)) { event.preventDefault(); event.stopPropagation(); setConfirming(false) } }}>
          <span>이 코멘트를 지울까요? 되돌릴 수 없습니다.</span>
          <button ref={confirmRef} type="button" className="issue-link-btn is-danger" data-comment-delete-confirm="" disabled={reason !== null} onClick={() => void remove()}>삭제</button>
          <button type="button" className="issue-link-btn" data-comment-delete-cancel="" onClick={() => setConfirming(false)}>취소</button>
        </div>
      ) : null}
      {editing !== null ? (
        <MarkdownEditor initial={editing.opened} keyPattern={keyPattern} saving={saving} label="코멘트" draftRef={draft}
          error={note ?? (slot?.state === 'waiting' ? '대기 — 앞 변경을 출처가 확인한 뒤 저장합니다' : null)}
          onSave={(text) => void save(text)} onCancel={() => { setEditing(null); setNote(null) }} />
      ) : (
        <div className="issue-activity-comment"><MarkdownView source={row.body} keyPattern={keyPattern} onOpenKey={onOpenKey} /></div>
      )}
      {note !== null && editing === null ? <div className="issue-inline-error" data-comment-row-error="" role="status">{note}</div> : null}
    </div>
  )
}
