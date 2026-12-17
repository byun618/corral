// 카드·행 조작 상태 (CORR-30) — 우클릭(키) 메뉴 · 리스트 칸 인라인 편집 · 마감 날짜 고르기 · 「열기 ▾」 · 완료 칸 놓기 갈래 고르기.
// 화면(`ItemOpsLayer`)은 그리기만, 항목은 `item-ops-model.ts`, 쓰기는 `useTasksPage`(같은 잠금)로.
//
// 떠 있는 것(`surface`)은 하나다 — 새로 열면 앞의 것은 닫힌다. 01-criteria R3 상태 표 한 규칙으로 짠다:
// - **세우는 것**: 연 표면이 대상(uid)과 회차(`seq`)를 갖는다. `allowed` 출처의 상태 목록은 열 때 그 작업의 `listTransitions` 를 1회 보낸다.
// - **지우는 것**: Esc·바깥 클릭·항목 실행·페이지 닫힘 — 그리고 대상이 받은 목록에서 빠지면(칸 편집기·메뉴) 닫는다. 늦게 온 전이 응답은 회차가 다르면 버린다.
// - **적용 시점 확인**: 항목을 실행할 때 대상이 받은 목록(행·키 일치 결과)에 아직 있나, 상태 쓰기면 그 상태 칸이 아직 있나 — 없으면 보내지 않고 이유.
// - **포커스**: Esc·바깥 클릭으로 닫히면 연 카드·행(아직 문서에 있으면)으로 — 닫힘 사이 포커스가 다른 곳으로 갔으면(모달·입력) 되돌리지 않는다.
// 쓰기: 상태 = `page.changeStatus`(끌기와 같은 잠금·낙관 이동·되돌리기) · 우선순위·마감 = `page.writeItem`(상세와 같은 잠금) + 되돌리기 토스트 ·
// 보관 = 상세 ⋯ 메뉴와 같은 `archive` 경로. 잠금이 있으면 보내지 않고 이유를 알린다(R2).
import { useCallback, useEffect, useRef, useState } from 'react'
import type { WorkCall, WorkCapabilities, WorkFieldPatch, WorkItem, WorkKind, WorkResolutionChoice } from '../../../shared/work.js'
import { kindChangeCall, kindOptions } from '../kind-change-model.js'
import { emptyReason, parentCandidates } from '../parent-picker-model.js'
import { cellMenu, itemMenu, treeMenu, type ItemMenu, type ItemOp, type ItemTree, type StatusSource } from '../item-ops-model.js'
import { PRIORITY_LABEL, dueLabel, itemUid, picksResolution, rowUid, type TasksRow } from '../tasks-model.js'
import { treesFor, type LinkedTree } from '../work-links-model.js'
import { undoVerdict } from '../undo-rule.js'
import { request, type MoveNotice, type TasksPageModel } from './useTasksPage.js'

/** 조작 대상 — 받은 목록의 행이면 `row`, 다른 스페이스의 키 일치 결과면 null(상태 목록이 없다). */
export type OpTarget = { uid: string; connectionId: string; item: WorkItem; row: TasksRow | null }
/** 연 자리 — 포인터 좌표(키로 열면 요소 왼쪽 아래)와 연 요소(닫힌 뒤 포커스 자리). */
export type OpAnchor = { x: number; y: number; opener: HTMLElement | null }

export type OpSurface =
  /** `sub` = 열 때 펼쳐 둘 서브메뉴(글자 키 S·P·D — CORR-31 C4). */
  | { kind: 'menu'; seq: number; target: OpTarget; anchor: OpAnchor; sub: string | null }
  /** 「부모 바꾸기…」 의 부모 피커(CORR-31 C12). */
  | { kind: 'parent'; seq: number; target: OpTarget; anchor: OpAnchor }
  | { kind: 'cell'; seq: number; field: 'status' | 'priority'; target: OpTarget; anchor: OpAnchor }
  | { kind: 'due'; seq: number; target: OpTarget; anchor: OpAnchor }
  | { kind: 'trees'; seq: number; target: OpTarget; anchor: OpAnchor }
  | { kind: 'drop'; seq: number; uid: string; key: string; statusKey: string; anchor: OpAnchor }

type Transitions = { seq: number; state: 'loading' } | { seq: number; state: 'ready'; keys: string[]; blocked: { statusKey: string; reason: string }[] } | { seq: number; state: 'error'; message: string }

export const GONE = '목록에서 사라진 작업이라 보내지 않았습니다'
const NO_STATUSES = '이 작업의 상태 목록을 받지 않았습니다 — 상세에서 바꾸세요'
const NOT_LISTED = '받은 목록에 없는 작업입니다 — 상세에서 바꾸세요'

export function targetOfRow(row: TasksRow): OpTarget {
  return { uid: rowUid(row), connectionId: row.space.connectionId, item: row.item, row }
}

/** 요소에서 연 자리 — 키(Shift+F10·메뉴 키)·버튼은 요소 왼쪽 아래. */
export function anchorOf(element: HTMLElement): OpAnchor {
  const rect = element.getBoundingClientRect()
  return { x: rect.left, y: rect.bottom, opener: element }
}

/** 위로 여는 표면의 연 자리 — 요소 왼쪽 **위**(일괄 막대 고르기, CORR-34 BD-19). 메뉴 아래 끝이 단추 위 끝에 닿아 단추를 덮지 않는다. */
export function anchorAboveOf(element: HTMLElement): OpAnchor {
  const rect = element.getBoundingClientRect()
  return { x: rect.left, y: rect.top, opener: element }
}

/**
 * 닫힘 뒤 포커스(R4) — 닫힘이 정해진 다음, 포커스가 body 거나 열 때 자리 그대로면 연 요소로. 다른 입력·모달로 옮겨 갔으면 두기.
 * 연 카드·행이 다시 그려졌으면(상태를 바꿔 다른 칸으로 — CORR-31) 같은 작업(`data-nav-uid`)의 새 요소로, 사라졌으면(보관 등) 그대로 둔다 — body 의 키는 페이지가 받는다.
 */
export function restoreFocus({ opener, before }: { opener: HTMLElement | null; before: Element | null }): void {
  setTimeout(() => {
    if (opener === null) return
    const uid = opener.getAttribute('data-nav-uid')
    const target = opener.isConnected ? opener : uid === null ? null : [...document.querySelectorAll<HTMLElement>('[data-nav-uid]')].find((element) => element.getAttribute('data-nav-uid') === uid) ?? null
    if (target === null) return
    const active = document.activeElement
    if (active === null || active === document.body || active === before) target.focus({ preventScroll: true })
  }, 0)
}

export function useItemOps({ page, open, spaceCapsOf, lockOf, notify, archive, start, openTree }: {
  page: TasksPageModel
  /** 페이지가 열려 있나 — 닫히면 떠 있는 것을 닫는다. */
  open: boolean
  /** 그 작업 스페이스로 좁힌 능력(TasksPage `spaceCapsOf`). */
  spaceCapsOf: (target: { connectionId: string; spaceKey: string }) => WorkCapabilities | null
  /** 쓰기 잠금 이유 — 연결 막힘 · 앞 변경 확인 중 · 상세 읽는 중. */
  lockOf: (target: { connectionId: string; uid: string }) => string | null
  notify: (notice: MoveNotice) => void
  /** 상세 ⋯ 메뉴와 같은 보관 경로 — 실패면 이유. */
  archive: (target: { connectionId: string; itemId: string }) => Promise<string | null>
  start: (target: OpTarget) => void
  openTree: (tree: LinkedTree) => void
}) {
  const [surface, setSurface] = useState<OpSurface | null>(null)
  const [transitions, setTransitions] = useState<Transitions | null>(null)
  const seqRef = useRef(0)
  /** 열 때 포커스가 있던 곳 — 닫힘 사이 포커스가 그대로(또는 body)면 연 요소로 되돌린다. */
  const focusAtOpen = useRef<Element | null>(null)
  const surfaceRef = useRef(surface)
  surfaceRef.current = surface
  const latest = useRef({ page, spaceCapsOf, lockOf, notify, archive, start, openTree })
  latest.current = { page, spaceCapsOf, lockOf, notify, archive, start, openTree }

  /** 받은 목록에서 대상 찾기 — 행, 없으면 키 일치 결과. 둘 다 없으면 null(목록에서 빠짐). */
  const findNow = useCallback((uid: string): OpTarget | null => {
    const now = latest.current.page
    const row = now.rows.find((entry) => rowUid(entry) === uid)
    if (row !== undefined) return targetOfRow(row)
    const hit = now.hits.find((entry) => itemUid({ connectionId: entry.connectionId, itemId: entry.item.id }) === uid)
    return hit === undefined ? null : { uid, connectionId: hit.connectionId, item: hit.item, row: null }
  }, [])

  /** 그 작업에 연결된 worktree — 상세 `WorkButtons` 와 같은 판정(`treesFor`, 급한 순). */
  const treesOf = useCallback((target: OpTarget): LinkedTree[] => treesFor({ trees: latest.current.page.linked, connectionId: target.connectionId, itemId: target.item.id, key: target.item.key }), [])

  // --- 열기·닫기 ---
  const close = useCallback(() => {
    const current = surfaceRef.current
    if (current === null) return
    // 회차를 올린다 — 닫힌 표면에 늦게 온 전이 응답은 상태에 들어가지 않는다(R3 2행).
    seqRef.current += 1
    setSurface(null)
    setTransitions(null)
    // Esc·바깥 클릭 뒤 포커스 — 연 요소로. 닫힘 뒤 포커스가 정해진 다음, body 거나 열 때 있던 자리(페이지 몸통 등) 그대로일 때만 되돌린다 —
    // 다른 입력·모달로 옮겨 갔으면 거기 둔다.
    restoreFocus({ opener: current.anchor.opener, before: focusAtOpen.current })
  }, [])

  const show = useCallback((next: (seq: number) => OpSurface) => {
    seqRef.current += 1
    const seq = seqRef.current
    const built = next(seq)
    focusAtOpen.current = document.activeElement
    setSurface(built)
    setTransitions(null)
    // 허용 전이만인 출처 — 상태 목록을 쓰는 표면이면 그 작업의 허용 전이를 1회 받는다. 회차가 바뀌었으면(닫힘·다른 표면) 버린다.
    if (built.kind !== 'menu' && !(built.kind === 'cell' && built.field === 'status')) return
    const { target } = built
    const caps = target.row === null ? null : latest.current.spaceCapsOf({ connectionId: target.connectionId, spaceKey: target.item.spaceKey })
    if (target.row === null || caps?.transition.mode !== 'allowed') return
    setTransitions({ seq, state: 'loading' })
    void request({ requestId: `menu-transitions:${seq}:${target.uid}`, connectionId: target.connectionId, call: { op: 'listTransitions', itemId: target.item.id } }).then((response) => {
      if (seqRef.current !== seq) return
      if (!response.ok) { setTransitions({ seq, state: 'error', message: response.error.message }); return }
      setTransitions(response.result.op === 'listTransitions' ? { seq, state: 'ready', keys: response.result.statusKeys, blocked: response.result.blocked } : { seq, state: 'error', message: '출처 응답 모양이 다릅니다.' })
    })
  }, [])

  const openMenu = useCallback(({ target, anchor, sub = null }: { target: OpTarget; anchor: OpAnchor; sub?: string | null }) => show((seq) => ({ kind: 'menu', seq, target, anchor, sub })), [show])
  const openCell = useCallback(({ target, field, anchor }: { target: OpTarget; field: 'status' | 'priority' | 'due'; anchor: OpAnchor }) => show((seq) => (field === 'due' ? { kind: 'due', seq, target, anchor } : { kind: 'cell', seq, field, target, anchor })), [show])
  const openTrees = useCallback(({ target, anchor }: { target: OpTarget; anchor: OpAnchor }) => show((seq) => ({ kind: 'trees', seq, target, anchor })), [show])
  const askResolution = useCallback(({ uid, key, statusKey, anchor }: { uid: string; key: string; statusKey: string; anchor: OpAnchor }) => show((seq) => ({ kind: 'drop', seq, uid, key, statusKey, anchor })), [show])

  // 페이지가 닫히면 닫는다. 대상이 받은 목록에서 빠지면(필터·다시 읽기·보관) 닫고 이유를 알린다 — 빠진 작업의 편집기·메뉴를 남기지 않는다.
  useEffect(() => { if (!open) close() }, [open, close])
  const surfaceUid = surface === null ? null : surface.kind === 'drop' ? surface.uid : surface.target.uid
  const present = surfaceUid === null || findNow(surfaceUid) !== null
  useEffect(() => {
    const current = surfaceRef.current
    if (present || current === null) return
    close()
    latest.current.notify({ kind: 'failed', message: `${current.kind === 'drop' ? current.key : current.target.item.key} — ${GONE}` })
  }, [present, close])

  // --- 막힘 ---
  /** 상태 목록 출처 — 받은 행이면 그 스페이스 상태, `allowed` 면 받은 허용 전이. 다른 스페이스 결과(행 없음)는 「상세에서」. */
  const statusSource = useCallback(({ target, seq }: { target: OpTarget; seq: number }): StatusSource => {
    if (target.row === null) return { state: 'none', reason: NO_STATUSES }
    const caps = latest.current.spaceCapsOf({ connectionId: target.connectionId, spaceKey: target.item.spaceKey })
    if (caps?.transition.mode !== 'allowed') return { state: 'ready', statuses: target.row.space.statuses, allowed: null, blocked: [] }
    if (transitions === null || transitions.seq !== seq || transitions.state === 'loading') return { state: 'loading' }
    if (transitions.state === 'error') return { state: 'error', message: transitions.message }
    return { state: 'ready', statuses: target.row.space.statuses, allowed: transitions.keys, blocked: transitions.blocked }
  }, [transitions])

  /** 리스트 칸이 편집기를 못 여는 이유(C5 · R1) — 쓰기 잠금, 상태 칸은 상태 목록이 없을 때. 없으면 null. */
  const cellBlock = useCallback(({ target, field }: { target: OpTarget; field: 'status' | 'priority' | 'due' }): string | null => {
    const lock = latest.current.lockOf(target)
    if (lock !== null) return lock
    if (field === 'status' && target.row === null) return NO_STATUSES
    return null
  }, [])

  /** 그 작업 스페이스의 받은 자료 — 종류 정의·받은 작업·다 받았나. 받은 행이 아니면 null. */
  const spaceData = useCallback((target: OpTarget) => {
    if (target.row === null) return null
    return latest.current.page.load.data.find((entry) => entry.connectionId === target.connectionId && entry.spaceKey === target.item.spaceKey) ?? null
  }, [])
  /**
   * 종류 후보(C13 — CORR-19 `kindOptions`). 부모 종류는 받은 목록에서(없으면 부모 쪽 흐림 없음), 자식은 그 스페이스를 **다 받았을 때만** 넘긴다 —
   * 다음 쪽이 있거나 잘렸으면 null(모르는 자식으로 흐리지 않는다, 출처가 권위).
   */
  const kindsFor = useCallback((target: OpTarget) => {
    const data = spaceData(target)
    if (data === null) return []
    const parent = target.item.parentId === null ? null : data.items.find((entry) => entry.id === target.item.parentId) ?? null
    const complete = data.nextCursor === null && !data.truncated
    return kindOptions({
      item: target.item, kinds: data.kinds,
      parent: parent === null ? null : { key: parent.key, kindKey: parent.kind.key },
      children: complete ? data.items.filter((entry) => entry.parentId === target.item.id) : null,
    })
  }, [spaceData])
  /** 부모 피커 자료(C12) — 후보 = 받아 둔 같은 스페이스 목록(`parentCandidates`), 빈 이유(`emptyReason`). */
  const parentChoices = useCallback((target: OpTarget): { candidates: WorkItem[]; emptyReason: string } => {
    const data = spaceData(target)
    return { candidates: data === null ? [] : parentCandidates({ item: target.item, items: data.items }), emptyReason: emptyReason({ kind: target.item.kind, kinds: data?.kinds ?? [] }) }
  }, [spaceData])

  const menuOf = useCallback((current: OpSurface): ItemMenu | null => {
    switch (current.kind) {
      case 'menu': {
        const { target } = current
        const caps = latest.current.spaceCapsOf({ connectionId: target.connectionId, spaceKey: target.item.spaceKey })
        const trees: ItemTree[] = treesOf(target).map((tree) => ({ path: tree.path, label: `${tree.repoName} / ${tree.branch}` }))
        return itemMenu({
          item: target.item, status: statusSource({ target, seq: current.seq }), picks: caps !== null && picksResolution(caps), lock: latest.current.lockOf(target), trees,
          archive: caps?.itemArchive ?? { state: 'hidden' }, now: Date.now(),
          parentChange: caps?.parentChange ?? { state: 'hidden' }, kindChange: caps?.kindChange ?? { state: 'hidden' },
          kinds: kindsFor(target), elsewhere: target.row === null ? NOT_LISTED : null,
        })
      }
      case 'cell': {
        const { target } = current
        const caps = latest.current.spaceCapsOf({ connectionId: target.connectionId, spaceKey: target.item.spaceKey })
        return cellMenu({ field: current.field, item: target.item, status: statusSource({ target, seq: current.seq }), picks: caps !== null && picksResolution(caps), lock: latest.current.lockOf(target), now: Date.now() })
      }
      case 'trees':
        return treeMenu(treesOf(current.target).map((tree) => ({ path: tree.path, label: `${tree.repoName} / ${tree.branch}` })))
      case 'due':
      case 'drop':
      case 'parent':
        return null
    }
  }, [statusSource, treesOf, kindsFor])

  // --- 쓰기 ---
  /** 우선순위·마감 쓰기(C3) — 상세와 같은 `writeItem` 잠금. 성공이면 되돌리기 토스트(되돌리면 이전 값으로 `updateItem`). */
  const writeFields = useCallback(async ({ target, fields, before, undo }: { target: OpTarget; fields: WorkFieldPatch; before: WorkFieldPatch; undo: boolean }): Promise<void> => {
    const { page: now, notify: say } = latest.current
    const { item } = target
    const outcome = await now.writeItem({
      connectionId: target.connectionId, spaceKey: item.spaceKey, itemId: item.id,
      call: { op: 'updateItem', itemId: item.id, fields, ifVersion: null },
      optimistic: (entry) => ({ ...entry, ...fields }),
    })
    switch (outcome.kind) {
      case 'busy':
        say({ kind: 'failed', message: `${item.key} — 앞 변경을 출처가 확인하는 중입니다. 확인된 뒤 다시 하세요.` })
        return
      case 'failed':
        say({ kind: 'failed', message: `${item.key} — ${outcome.error.message}` })
        return
      case 'late':
      case 'stale':
        return
      case 'ok':
        break
    }
    if (undo) { say({ kind: 'undone', label: `${item.key} 를 되돌렸습니다` }); return }
    say({
      kind: 'moved',
      label: `${item.key} ${fieldsLabel(fields)}`,
      undo: () => {
        // R1 한 규칙(CORR-34) — ① 잠금 ② 바깥 변경 받는 중 ③ 그 뒤 같은 칸이 바뀜(다른 쓰기·재조회)·목록에서 빠짐 — 후행 값을 덮지 않는다.
        const current = findNow(target.uid)
        const verdict = undoVerdict({ lock: latest.current.lockOf(target), outside: latest.current.page.outsideOf(target.uid), holds: () => current !== null && sameFields({ item: current.item, fields }) })
        if (verdict.kind === 'skip') {
          latest.current.notify({ kind: 'failed', message: `${item.key} — ${verdict.reason}` })
          return !verdict.keep
        }
        if (current !== null) void writeFieldsRef.current({ target: current, fields: before, before: fields, undo: true })
        return true
      },
    })
  }, [findNow])
  const writeFieldsRef = useRef(writeFields)
  writeFieldsRef.current = writeFields

  /**
   * 부모·종류 쓰기(C12·C13) — 상세와 같은 `writeItem` 잠금·낙관·실패 원복. 성공이면 되돌리기 토스트 — 누를 때 잠김이면 보내지 않고, 그 뒤 같은 칸이
   * 바뀌었거나 목록에서 빠졌으면 되돌리지 않는다(우선순위·마감 되돌리기와 같은 규칙). 출처 거절은 이유 토스트(원복은 hook).
   */
  const writeShape = useCallback(async ({ target, change, undo }: { target: OpTarget; change: ShapeChange; undo: boolean }): Promise<void> => {
    const { page: now, notify: say } = latest.current
    const { item } = target
    const outcome = await now.writeItem({ connectionId: target.connectionId, spaceKey: item.spaceKey, itemId: item.id, call: shapeCall({ item, change }), optimistic: (entry) => shapeApply({ item: entry, change }) })
    switch (outcome.kind) {
      case 'busy':
        say({ kind: 'failed', message: `${item.key} — 앞 변경을 출처가 확인하는 중입니다. 확인된 뒤 다시 하세요.` })
        return
      case 'failed':
        say({ kind: 'failed', message: `${item.key} — ${outcome.error.message}` })
        return
      case 'late':
      case 'stale':
        return
      case 'ok':
        break
    }
    if (undo) { say({ kind: 'undone', label: `${item.key} 를 되돌렸습니다` }); return }
    const before = shapeBefore({ item, change })
    say({
      kind: 'moved',
      label: `${item.key} ${shapeLabel(change)}`,
      undo: () => {
        // R1 한 규칙(CORR-34) — 우선순위·마감 되돌리기와 같다.
        const current = findNow(target.uid)
        const verdict = undoVerdict({ lock: latest.current.lockOf(target), outside: latest.current.page.outsideOf(target.uid), holds: () => current !== null && shapeHolds({ item: current.item, change }) })
        if (verdict.kind === 'skip') {
          latest.current.notify({ kind: 'failed', message: `${item.key} — ${verdict.reason}` })
          return !verdict.keep
        }
        if (current !== null) void writeShapeRef.current({ target: current, change: before, undo: true })
        return true
      },
    })
  }, [findNow])
  const writeShapeRef = useRef(writeShape)
  writeShapeRef.current = writeShape

  /** 고른 동작 실행 — 적용 시점에 대상이 아직 목록에 있나(R3), 잠금이 없나(R2) 본다. */
  const run = useCallback(({ target, op, anchor }: { target: OpTarget; op: ItemOp; anchor: OpAnchor }) => {
    const { notify: say } = latest.current
    const now = findNow(target.uid)
    // 렌더 commit 과 빠짐 effect 사이에 온 클릭 방어 — 보통은 effect 가 먼저 표면을 닫아 여기 오지 않는다(시험으로 결정적 재현 불가, r2 E).
    if (now === null) { say({ kind: 'failed', message: `${target.item.key} — ${GONE}` }); return }
    switch (op.kind) {
      case 'start':
        latest.current.start(now)
        return
      case 'open': {
        const tree = treesOf(now).find((entry) => entry.path === op.path)
        if (tree !== undefined) latest.current.openTree(tree)
        return
      }
      case 'duePick':
        show((seq) => ({ kind: 'due', seq, target: now, anchor }))
        return
      case 'parentPick': {
        // 피커는 카드 왼쪽 아래(C12) — 우클릭으로 연 메뉴여도 포인터 자리가 아니라 연 카드 자리. 포커스 되돌릴 자리는 같은 카드.
        const at = anchor.opener !== null && anchor.opener.isConnected ? anchorOf(anchor.opener) : anchor
        show((seq) => ({ kind: 'parent', seq, target: now, anchor: at }))
        return
      }
      default:
        break
    }
    const lock = latest.current.lockOf(now)
    if (lock !== null) { say({ kind: 'failed', message: `${now.item.key} — ${lock}` }); return }
    switch (op.kind) {
      case 'status': {
        const { row } = now
        if (row === null || !row.space.statuses.some((status) => status.key === op.statusKey)) { say({ kind: 'failed', message: `${now.item.key} — 그 상태가 지금 목록에 없어 보내지 않았습니다` }); return }
        if (row.item.statusKey === op.statusKey && (op.resolution === null || op.resolution === row.item.resolution)) return
        void latest.current.page.changeStatus({ row, statusKey: op.statusKey, resolution: op.resolution })
        return
      }
      case 'priority':
        if (now.item.priority === op.priority) return
        void writeFields({ target: now, fields: { priority: op.priority }, before: { priority: now.item.priority }, undo: false })
        return
      case 'due':
        if (now.item.dueAt === op.dueAt) return
        void writeFields({ target: now, fields: { dueAt: op.dueAt }, before: { dueAt: now.item.dueAt }, undo: false })
        return
      case 'archive':
        void latest.current.archive({ connectionId: now.connectionId, itemId: now.item.id }).then((failed) => {
          if (failed !== null) latest.current.notify({ kind: 'failed', message: `${now.item.key} — ${failed}` })
        })
        return
      case 'kind': {
        if (now.item.kind.key === op.kindKey) return
        const kind = spaceData(now)?.kinds.find((entry) => entry.key === op.kindKey)
        if (kind === undefined) { say({ kind: 'failed', message: `${now.item.key} — 그 종류가 지금 목록에 없어 보내지 않았습니다` }); return }
        void writeShape({ target: now, change: { kind: 'kind', to: kind, from: now.item.kind }, undo: false })
        return
      }
    }
  }, [findNow, treesOf, show, writeFields, writeShape, spaceData])

  /** 메뉴·칸 항목 고름 — ContextMenu 는 고르기 전에 닫는다(onClose → onAction). */
  const choose = useCallback(({ current, action }: { current: OpSurface; action: string }) => {
    if (current.kind === 'drop' || current.kind === 'due' || current.kind === 'parent') return
    const op = menuOf(current)?.opOf(action) ?? null
    if (op !== null) run({ target: current.target, op, anchor: current.anchor })
  }, [menuOf, run])

  /** 마감 날짜 칸 확정(C3 날짜 고르기 · C5 마감 칸) — 빈 값 = 지움. */
  const commitDue = useCallback(({ current, dueAt }: { current: OpSurface; dueAt: string | null }) => {
    if (current.kind !== 'due') return
    setSurface(null)
    run({ target: current.target, op: { kind: 'due', dueAt }, anchor: current.anchor })
  }, [run])

  /** 완료 칸 놓기 갈래 고름(C12) — 고를 때 작업과 목표 상태가 아직 있나 본 뒤 그 갈래로 `changeStatus` 1회. */
  const chooseResolution = useCallback(({ current, resolution }: { current: OpSurface; resolution: WorkResolutionChoice }) => {
    if (current.kind !== 'drop') return
    const now = findNow(current.uid)
    if (now === null || now.row === null) { latest.current.notify({ kind: 'failed', message: `${current.key} — ${GONE}` }); return }
    run({ target: now, op: { kind: 'status', statusKey: current.statusKey, resolution }, anchor: current.anchor })
  }, [findNow, run])

  /**
   * 부모 피커 고름(C12) — 고를 때 대상과 고른 부모가 아직 받은 목록에 있나(R4) 본다. 지금 부모를 다시 고르면 쓰기 0. 고르면 피커는 닫히고 포커스는 연 카드로.
   */
  const pickParent = useCallback(({ current, parentId }: { current: OpSurface; parentId: string | null }) => {
    if (current.kind !== 'parent') return
    close()
    const now = findNow(current.target.uid)
    if (now === null) { latest.current.notify({ kind: 'failed', message: `${current.target.item.key} — ${GONE}` }); return }
    if (now.item.parentId === parentId) return
    const parent = parentId === null ? null : parentChoices(now).candidates.find((entry) => entry.id === parentId) ?? null
    if (parentId !== null && parent === null) { latest.current.notify({ kind: 'failed', message: `${now.item.key} — 고른 부모가 지금 목록에 없어 보내지 않았습니다` }); return }
    const lock = latest.current.lockOf(now)
    if (lock !== null) { latest.current.notify({ kind: 'failed', message: `${now.item.key} — ${lock}` }); return }
    void writeShape({ target: now, change: { kind: 'parent', to: parent === null ? null : { id: parent.id, key: parent.key }, from: now.item.parentId }, undo: false })
  }, [close, findNow, parentChoices, writeShape])

  return { surface, close, openMenu, openCell, openTrees, askResolution, cellBlock, treesOf, menuOf, choose, commitDue, chooseResolution, parentChoices, pickParent }
}

export type ItemOpsModel = ReturnType<typeof useItemOps>

function fieldsLabel(fields: WorkFieldPatch): string {
  if (fields.priority !== undefined) return `우선순위 → ${fields.priority === null ? '없음' : PRIORITY_LABEL[fields.priority]}`
  if (fields.dueAt !== undefined) return fields.dueAt === null ? '마감 지움' : `마감 → ${dueLabel(fields.dueAt) ?? fields.dueAt}`
  return '바꿨습니다'
}

function sameFields({ item, fields }: { item: WorkItem; fields: WorkFieldPatch }): boolean {
  if (fields.priority !== undefined && item.priority !== fields.priority) return false
  if (fields.dueAt !== undefined && item.dueAt !== fields.dueAt) return false
  return true
}

/** 부모·종류 바꿈 하나 — `from` 은 되돌릴 값(부모는 id, 종류는 정의). */
type ShapeChange =
  | { kind: 'parent'; to: { id: string; key: string } | null; from: string | null }
  | { kind: 'kind'; to: WorkKind; from: WorkKind }

function shapeCall({ item, change }: { item: WorkItem; change: ShapeChange }): WorkCall {
  switch (change.kind) {
    case 'parent': return { op: 'setParent', itemId: item.id, spaceKey: item.spaceKey, parentId: change.to?.id ?? null, ifVersion: null }
    case 'kind': return kindChangeCall({ item, kindKey: change.to.key, ifVersion: null })
  }
}

function shapeApply({ item, change }: { item: WorkItem; change: ShapeChange }): WorkItem {
  switch (change.kind) {
    case 'parent': return { ...item, parentId: change.to?.id ?? null }
    case 'kind': return { ...item, kind: change.to }
  }
}

/** 되돌리기 바꿈 — 앞 값으로. 부모 키는 라벨에만 쓰여 되돌릴 때는 모른다(id 만). */
function shapeBefore({ item, change }: { item: WorkItem; change: ShapeChange }): ShapeChange {
  switch (change.kind) {
    case 'parent': return { kind: 'parent', to: change.from === null ? null : { id: change.from, key: '' }, from: item.parentId }
    case 'kind': return { kind: 'kind', to: change.from, from: change.to }
  }
}

/** 그 뒤에도 이 바꿈 값 그대로인가 — 아니면 되돌리지 않는다. */
function shapeHolds({ item, change }: { item: WorkItem; change: ShapeChange }): boolean {
  switch (change.kind) {
    case 'parent': return item.parentId === (change.to?.id ?? null)
    case 'kind': return item.kind.key === change.to.key
  }
}

function shapeLabel(change: ShapeChange): string {
  switch (change.kind) {
    case 'parent': return change.to === null ? '부모 뗌' : `부모 → ${change.to.key}`
    case 'kind': return `종류 → ${change.to.label}`
  }
}
