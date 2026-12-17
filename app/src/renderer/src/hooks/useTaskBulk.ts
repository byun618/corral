// 일괄 막대 상태·쓰기 (CORR-31 C9·C10·C11). 항목·막힘은 `bulk-model.ts`, 화면은 `BulkBar`.
//
// 01-criteria R4 한 규칙:
// - **막대 고르기**: 떠 있는 고르기는 하나(연 회차). Esc·바깥 클릭·항목 실행·대상 0 에 닫힌다. 실행 때 대상을 다시 계산하고 막힘(R1)을 다시 본다 —
//   그 사이 막힌 대상이 생겼으면 보내지 않고 이유.
// - **일괄 쓰기**: 대상마다 기존 단건 경로 1건(상태·배치 = `page.move`/`changeStatus`, 우선순위·부모 = `page.writeItem`, 보관 = 메뉴 보관과 같은 요청) —
//   잠금·낙관·실패 원복은 그 경로 그대로. 단건 토스트 대신 `sink` 로 결과를 받아 **대상 전원 결과가 정해진 뒤** 토스트 1개(늦음 = 「확인 지연」,
//   늦은 결과는 그 일괄당 후속 토스트 하나). 되돌리기 목록 = 단건이 되돌리기를 준 성공만(r1 C).
// - **일괄 되돌리기**: 성공한 대상과 각자 이전 값. 누를 때 대상마다 단건 되돌리기 규칙 — 잠김·목록에서 빠짐(보관은 빠진 것이 정상)·그 뒤 같은 칸이 바뀜이면
//   건너뛰고 건너뛴 수를 알린다. 결과 토스트도 1개.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { WorkItem } from '../../../shared/work.js'
import { bulkGate, changes, pickLabel, type BulkAction, type BulkGate, type BulkPick, type BulkTarget } from '../bulk-model.js'
import { picksResolution, restorableResolution, rowUid, type TasksRow } from '../tasks-model.js'
import { OUTSIDE_RECEIVING, undoVerdict, type UndoVerdict } from '../undo-rule.js'
import { restoreFocus, type OpAnchor } from './useItemOps.js'
import type { ItemWriteOutcome, MoveNotice, SinkNotice, TasksPageModel } from './useTasksPage.js'

export type BulkPicker = { seq: number; action: Exclude<BulkAction, 'archive'>; anchor: OpAnchor }

/**
 * 대상 하나의 결과(r1 C) — 단건 경로가 낸 알림 그대로 가른다:
 * 성공(`undoable` = 단건이 되돌리기를 줬다 — `moved`. `final` 은 성공이지만 되돌리기 없음) · 실패(이유) ·
 * 확인 지연(`later` = 늦게 정해질 결과 — 일괄당 후속 토스트 하나, r1 F) · 결과 모름(알림 없는 반환 — 세대 버림 등. 성공으로 세지 않는다).
 */
type Outcome =
  | { kind: 'ok'; target: BulkTarget; before: WorkItem; undoable: boolean }
  | { kind: 'failed'; key: string; message: string }
  | { kind: 'delayed'; later: Promise<Settled> }
  | { kind: 'unknown' }
/** 늦게 정해진 결과 — 다시 늦을 수는 없다. */
type Settled = Exclude<Outcome, { kind: 'delayed' }>

/** 보관 한 건 — TasksPage 의 메뉴 보관과 같은 요청(토스트 없이). */
export type ArchiveOne = (target: { connectionId: string; itemId: string }) => Promise<{ ok: true; key: string } | { ok: false; message: string }>
/** 보관 되돌리기의 값 검사(CORR-34 R2 보관 행) — 누를 때 단건 읽기 1회. 보관된 채인가 · 꺼내져 있음 · 읽기 실패(이유). */
export type ArchivedNow = (target: { connectionId: string; itemId: string }) => Promise<{ state: 'archived' } | { state: 'changed' } | { state: 'failed'; message: string }>
/** 되돌리기 한 건을 건너뛴 까닭 — 그 뒤 바뀜(③) · 잠김(①) · 바깥 변경 확인 못 함(②) · 바깥 변경 받는 중(②). */
type Skipped = 'changed' | 'locked' | 'unconfirmed' | 'waiting'
function skippedOf(why: Extract<UndoVerdict, { kind: 'skip' }>['why']): Skipped {
  switch (why) {
    case 'changed': return 'changed'
    case 'locked': return 'locked'
    case 'unknown': return 'unconfirmed'
    case 'receiving': return 'waiting'
  }
}

export function useTaskBulk({ page, notify, targetsNow, lockOf, archiveOne, unarchiveOne, archivedNow, afterArchive }: {
  page: TasksPageModel
  /** 쓰기 잠금 이유(연결 막힘·앞 변경 확인 중·상세 읽는 중) — 되돌리기 때 대상마다 본다(r1 D). */
  lockOf: (row: TasksRow) => string | null
  notify: (notice: MoveNotice) => void
  /** 지금 대상 = 선택 ∩ 지금 그려진 항목(R4) — 부를 때마다 새로 계산한다. */
  targetsNow: () => BulkTarget[]
  archiveOne: ArchiveOne
  unarchiveOne: ArchiveOne
  archivedNow: ArchivedNow
  /** 보관·꺼내기가 하나라도 성공한 뒤 — 목록·보관 목록을 한 번 다시 읽는다. */
  afterArchive: () => void
}) {
  const [picker, setPicker] = useState<BulkPicker | null>(null)
  const seqRef = useRef(0)
  const latest = useRef({ page, notify, targetsNow, lockOf, archiveOne, unarchiveOne, archivedNow, afterArchive })
  latest.current = { page, notify, targetsNow, lockOf, archiveOne, unarchiveOne, archivedNow, afterArchive }
  /** 열 때 포커스가 있던 곳 — 닫힌 뒤 그 자리(연 카드·막대 단추)로 되돌린다(R4 「닫힘 뒤 포커스」). */
  const focusAtOpen = useRef<Element | null>(null)

  const open = useCallback(({ action, anchor }: { action: Exclude<BulkAction, 'archive'>; anchor: OpAnchor }) => {
    seqRef.current += 1
    focusAtOpen.current = document.activeElement
    setPicker({ seq: seqRef.current, action, anchor })
  }, [])
  const pickerRef = useRef(picker)
  pickerRef.current = picker
  /** 닫기 — 닫힘 뒤 포커스가 body 거나 열 때 자리 그대로면 연 요소로(사용자가 입력·모달로 옮겼으면 두기). */
  const close = useCallback(() => {
    const current = pickerRef.current
    if (current === null) return
    seqRef.current += 1
    setPicker(null)
    restoreFocus({ opener: current.anchor.opener, before: focusAtOpen.current })
  }, [])

  // 대상이 0 이 되면(목록에서 빠짐·해제) 고르기를 닫는다.
  const count = targetsNow().length
  useEffect(() => { if (count === 0) close() }, [count, close])

  /** 대상 하나의 단건 쓰기 — 그 경로의 알림은 `sink` 로 받아 결과로 바꾼다(페이지 토스트로 새지 않는다). */
  const writeOne = useCallback(async ({ target, pick }: { target: BulkTarget; pick: BulkPick }): Promise<Outcome> => {
    const { page: now } = latest.current
    const { row } = target
    const { item } = row
    const heard: SinkNotice[] = []
    /** 결과를 정한 뒤 온 알림의 받는 곳 — 확인 지연이면 늦은 결과를 기다리고, 아니면 버린다(일괄 토스트가 이미 셌다). */
    let after: ((notice: SinkNotice) => void) | null = null
    const sink = (notice: SinkNotice): void => {
      if (after === null) heard.push(notice)
      else after(notice)
    }
    /**
     * 알림 하나 → 정해진 결과. 확인 지연은 아직(null). 실패 문구는 「키 — 이유」 라 이유만(결과 토스트가 키를 붙인다).
     * 늦은 답이 알림 없이 끝남(`unsettled`) = 결과 모름 — 늦은 결과가 늘 정해진다(r2 M).
     */
    const settledOf = (notice: SinkNotice): Settled | null => {
      switch (notice.kind) {
        case 'moved': return { kind: 'ok', target, before: item, undoable: true }
        case 'final': return { kind: 'ok', target, before: item, undoable: false }
        case 'unsettled': return { kind: 'unknown' }
        case 'failed': return { kind: 'failed', key: item.key, message: notice.message.startsWith(`${item.key} — `) ? notice.message.slice(item.key.length + 3) : notice.message }
        case 'delayed':
        case 'undone':
          return null
      }
    }
    const fromNotices = (): Outcome => {
      const decided = heard.map(settledOf).find((outcome) => outcome !== null)
      if (decided !== undefined && decided !== null) { after = () => {}; return decided }
      if (!heard.some((notice) => notice.kind === 'delayed')) { after = () => {}; return { kind: 'unknown' } }
      // 확인 지연 — 단건 경로가 늦은 답에 내는 첫 결과 알림을 기다린다(늦은 성공 = 되돌리기 토스트, 늦은 실패 = 실패).
      return {
        kind: 'delayed',
        later: new Promise<Settled>((resolve) => {
          after = (notice) => {
            const outcome = settledOf(notice)
            if (outcome === null) return
            after = () => {}
            resolve(outcome)
          }
        }),
      }
    }
    switch (pick.kind) {
      case 'status':
        await now.changeStatus({ row, statusKey: pick.statusKey, resolution: pick.resolution, sink })
        return fromNotices()
      case 'placement':
        await now.move({ row, intent: { kind: 'placement', placement: pick.placement }, sink })
        return fromNotices()
      case 'priority':
      case 'parent': {
        const outcome = await now.writeItem({
          connectionId: row.space.connectionId, spaceKey: row.space.spaceKey, itemId: item.id, sink,
          call: pick.kind === 'priority'
            ? { op: 'updateItem', itemId: item.id, fields: { priority: pick.priority }, ifVersion: null }
            : { op: 'setParent', itemId: item.id, spaceKey: item.spaceKey, parentId: pick.parent?.id ?? null, ifVersion: null },
          optimistic: (entry) => (pick.kind === 'priority' ? { ...entry, priority: pick.priority } : { ...entry, parentId: pick.parent?.id ?? null }),
        })
        // `writeItem` 의 늦은 실패 알림은 `settled` 결과로 받는다 — 알림은 버린다.
        after = () => {}
        return writeOutcome({ outcome, target })
      }
      case 'archive': {
        const result = await latest.current.archiveOne({ connectionId: row.space.connectionId, itemId: item.id })
        return result.ok ? { kind: 'ok', target, before: item, undoable: true } : { kind: 'failed', key: item.key, message: result.message }
      }
    }
  }, [])

  /**
   * 되돌리기 한 건 — 단건 되돌리기 규칙(CORR-34 R1 `undoVerdict`): 잠김(연결 쓰기 막힘·앞 변경 확인 중·상세 읽는 중 — `lockOf`, r1 D) = `locked`,
   * 바깥 변경 받는 중 = `waiting`(누를 때 먼저 걸러 여기 오지 않는다)·확인 못 함 = `unconfirmed`, 목록에서 빠짐·그 뒤 같은 칸(상태는 갈래까지 — r1 H)이 바뀜 = `changed`.
   * 보관은 누를 때 단건 읽기 1회가 값 검사다(보관된 채가 아니면 `changed`, 읽기 실패 = `unconfirmed`). 아니면 이전 값으로 단건 쓰기 1회.
   */
  const undoOne = useCallback(async ({ entry, pick }: { entry: Extract<Outcome, { kind: 'ok' }>; pick: BulkPick }): Promise<Skipped | Outcome> => {
    const { page: now, lockOf } = latest.current
    const uid = rowUid(entry.target.row)
    const { before } = entry
    if (pick.kind === 'archive') {
      // ② 는 이 단건 읽기가 맡는다 — 누를 때 시작하므로 그 전 신호를 다 본다(R1 ② 보관).
      if (lockOf(entry.target.row) !== null) return 'locked'
      const target = { connectionId: entry.target.row.space.connectionId, itemId: before.id }
      const read = await latest.current.archivedNow(target)
      if (read.state === 'failed') return 'unconfirmed'
      if (read.state === 'changed') return 'changed'
      const result = await latest.current.unarchiveOne(target)
      return result.ok ? { kind: 'ok', target: entry.target, before, undoable: false } : { kind: 'failed', key: before.key, message: result.message }
    }
    const row = now.rows.find((candidate) => rowUid(candidate) === uid) ?? null
    const lock = row === null ? null : lockOf(row)
    const verdict = undoVerdict({ lock, outside: now.outsideOf(uid), holds: () => row !== null && holds({ item: row.item, pick }) })
    if (verdict.kind === 'skip') return skippedOf(verdict.why)
    if (row === null) return 'changed'
    const target: BulkTarget = { row, caps: entry.target.caps, lock: null }
    const back = ((): BulkPick => {
      switch (pick.kind) {
        case 'status': {
          // 되돌리기 목록에는 단건이 되돌리기를 준 대상만 온다(r1 C) — 원래 갈래를 다시 쓸 수 있다.
          const restorable = restorableResolution({ item: before, picks: picksResolution(entry.target.caps) })
          return { kind: 'status', statusKey: before.statusKey, resolution: restorable.restorable ? restorable.resolution : null, label: '' }
        }
        case 'priority': return { kind: 'priority', priority: before.priority }
        case 'placement': return { kind: 'placement', placement: before.placement ?? 'board' }
        case 'parent': return { kind: 'parent', parent: before.parentId === null ? null : { id: before.parentId, key: '' } }
      }
    })()
    // 늦음은 기다리지 않는다 — 결과 토스트에 「확인 지연」 으로 세고 늦은 결과는 후속 토스트로(r2 L).
    return writeOne({ target, pick: back })
  }, [writeOne])

  /**
   * 되돌린 결과 토스트 1개(C11) — 대상 전원이 정해진 뒤 한 번. 늦음은 「K건 확인 지연」 으로 세고 기다리지 않는다(r2 L),
   * 그 늦은 결과는 다 정해지면 후속 토스트 하나(「늦게 확인 — 」, 첫 일괄의 후속 토스트와 같은 규칙).
   */
  const undoReport = useCallback(({ pick, results, late }: { pick: BulkPick; results: (Skipped | Outcome)[]; late: boolean }) => {
    const sent = results.flatMap((result) => (typeof result === 'object' ? [result] : []))
    const back = sent.filter((result) => result.kind === 'ok').length
    const changed = results.filter((result) => result === 'changed').length
    const locked = results.filter((result) => result === 'locked').length
    const unconfirmed = results.filter((result) => result === 'unconfirmed').length
    const waiting = results.filter((result) => result === 'waiting').length
    const lost = sent.flatMap((result) => (result.kind === 'failed' ? [result] : []))
    const delayed = sent.flatMap((result) => (result.kind === 'delayed' ? [result] : []))
    const unsure = sent.filter((result) => result.kind === 'unknown').length
    const parts = [
      back > 0 ? `${back}건 되돌렸습니다` : null,
      changed > 0 ? `${changed}건은 그 뒤 바뀌어 되돌리지 않았습니다` : null,
      locked > 0 ? `${locked}건은 잠겨 있어 되돌리지 않았습니다` : null,
      unconfirmed > 0 ? `${unconfirmed}건은 바깥 변경을 확인하지 못해 되돌리지 않았습니다` : null,
      waiting > 0 ? `${waiting}건은 바깥 변경을 받는 중이라 되돌리지 않았습니다` : null,
      lost.length > 0 ? `${lost.length}건 되돌리기 실패 — ${lost.map((entry) => `${entry.key}(${entry.message})`).join(', ')}` : null,
      delayed.length > 0 ? `${delayed.length}건 확인 지연` : null,
      unsure > 0 ? `${unsure}건 결과 확인 못 함` : null,
    ].filter((part) => part !== null)
    if (delayed.length > 0) {
      void Promise.all(delayed.map((entry) => entry.later)).then((settled) => { undoReportRef.current({ pick, results: settled, late: true }) })
    }
    if (pick.kind === 'archive' && back > 0) latest.current.afterArchive()
    if (parts.length === 0) return
    const label = `${late ? '늦게 확인 — ' : ''}${parts.join(' · ')}`
    if (back > 0) latest.current.notify({ kind: 'undone', label })
    else latest.current.notify({ kind: 'failed', message: label })
  }, [])
  const undoReportRef = useRef(undoReport)
  undoReportRef.current = undoReport

  /**
   * 결과 토스트 1개 — 「N건 <동작>」(되돌리기 없는 성공 포함) + 되돌릴 수 없음·실패·확인 지연·결과 모름. 단건이 되돌리기를 준 성공이 있으면 「되돌리기」.
   * `late` = 확인 지연으로 센 대상의 늦은 결과(일괄당 후속 토스트 하나, r1 F).
   */
  const report = useCallback(({ pick, outcomes, late }: { pick: BulkPick; outcomes: Outcome[]; late: boolean }) => {
    const { notify: say } = latest.current
    const done = outcomes.flatMap((outcome) => (outcome.kind === 'ok' ? [outcome] : []))
    const undoable = done.filter((outcome) => outcome.undoable)
    const failed = outcomes.flatMap((outcome) => (outcome.kind === 'failed' ? [outcome] : []))
    const delayed = outcomes.flatMap((outcome) => (outcome.kind === 'delayed' ? [outcome] : []))
    const unknown = outcomes.filter((outcome) => outcome.kind === 'unknown').length
    const head = `${late ? '늦게 확인 — ' : ''}${done.length}건 ${pickLabel(pick)}`
    const tail = [
      done.length > undoable.length ? `${done.length - undoable.length}건은 되돌릴 수 없음` : null,
      failed.length > 0 ? `${failed.length}건 실패 — ${failed.map((entry) => `${entry.key}(${entry.message})`).join(', ')}` : null,
      delayed.length > 0 ? `${delayed.length}건 확인 지연` : null,
      unknown > 0 ? `${unknown}건 결과 확인 못 함` : null,
    ].filter((part) => part !== null)
    if (delayed.length > 0) {
      void Promise.all(delayed.map((entry) => entry.later)).then((settled) => {
        if (pick.kind === 'archive' && settled.some((outcome) => outcome.kind === 'ok')) latest.current.afterArchive()
        reportRef.current({ pick, outcomes: settled, late: true })
      })
    }
    if (done.length === 0) {
      if (tail.length > 0) say({ kind: 'failed', message: `${late ? '늦게 확인 — ' : ''}${tail.join(' · ')}` })
      return
    }
    const label = [head, ...tail].join(' · ')
    if (undoable.length === 0) { say({ kind: 'final', label }); return }
    say({
      kind: 'moved',
      label,
      undo: () => {
        // R1 ②(CORR-34) — 바깥 변경을 받는 중인 대상이 있으면 아무것도 보내지 않고 단추를 남긴다(받은 뒤 다시 누르면 대상마다 값 검사).
        // 보관은 누를 때 단건 읽기가 ② 를 맡아 여기서 걸지 않는다.
        const waiting = pick.kind === 'archive' ? [] : undoable.filter((entry) => latest.current.page.outsideOf(rowUid(entry.target.row)) === 'receiving')
        if (waiting.length > 0) {
          latest.current.notify({ kind: 'failed', message: `${waiting.map((entry) => entry.before.key).join('·')} — ${OUTSIDE_RECEIVING}` })
          return false
        }
        void Promise.all(undoable.map((entry) => undoOne({ entry, pick }))).then((results) => { undoReport({ pick, results, late: false }) })
        return true
      },
    })
  }, [undoOne, undoReport])
  const reportRef = useRef(report)
  reportRef.current = report

  /** 고른 값 실행 — 대상·막힘을 지금 다시 본다(R4). 같은 값 대상은 0회, 나머지는 대상마다 단건 1회(동시에). */
  const run = useCallback(({ action, pick }: { action: BulkAction; pick: BulkPick }) => {
    const { targetsNow: targetsOf, notify: say } = latest.current
    const targets = targetsOf()
    const gate: BulkGate = bulkGate({ targets, action })
    if (gate.state === 'off') { say({ kind: 'failed', message: gate.reason }); return }
    const sending = changes({ targets, pick })
    if (sending.length === 0) return
    void Promise.all(sending.map((target) => writeOne({ target, pick }))).then((outcomes) => {
      if (pick.kind === 'archive' && outcomes.some((outcome) => outcome.kind === 'ok')) latest.current.afterArchive()
      report({ pick, outcomes, late: false })
    })
  }, [writeOne, report])

  /** 막대 고르기에서 고름 — 고르기는 닫고(포커스는 연 자리로) 실행. */
  const choose = useCallback(({ current, pick }: { current: BulkPicker; pick: BulkPick }) => {
    if (pickerRef.current?.seq !== current.seq) return
    close()
    run({ action: current.action, pick })
  }, [close, run])

  return { picker, open, close, choose, run }
}

export type TaskBulkModel = ReturnType<typeof useTaskBulk>

/** `writeItem` 결과 → 대상 결과. 늦음은 확인 지연(늦은 결과 = `settled`), 버림(세대 바뀜)은 결과 모름. 성공은 되돌리기 있음(메뉴 쓰기와 같다). */
function writeOutcome({ outcome, target }: { outcome: ItemWriteOutcome; target: BulkTarget }): Outcome {
  const { item } = target.row
  switch (outcome.kind) {
    case 'ok': return { kind: 'ok', target, before: item, undoable: true }
    case 'failed': return { kind: 'failed', key: item.key, message: outcome.error.message }
    case 'busy': return { kind: 'failed', key: item.key, message: '앞 변경을 출처가 확인하는 중입니다' }
    case 'late':
      return {
        kind: 'delayed',
        later: outcome.settled.then((late): Settled => {
          switch (late.kind) {
            case 'ok': return { kind: 'ok', target, before: item, undoable: true }
            case 'failed': return { kind: 'failed', key: item.key, message: late.error.message }
            case 'stale': return { kind: 'unknown' }
          }
        }),
      }
    case 'stale': return { kind: 'unknown' }
  }
}

/** 그 뒤에도 일괄로 쓴 값 그대로인가 — 아니면 되돌리지 않는다(단건 되돌리기와 같은 규칙). */
function holds({ item, pick }: { item: WorkItem; pick: BulkPick }): boolean {
  switch (pick.kind) {
    // 갈래를 실어 보냈으면 갈래까지(r1 H) — 같은 상태에 다른 갈래로 바뀌었으면 「그 뒤 바뀜」.
    case 'status': return item.statusKey === pick.statusKey && (pick.resolution === null || item.resolution === pick.resolution)
    case 'priority': return item.priority === pick.priority
    case 'placement': return (item.placement ?? 'board') === pick.placement
    case 'parent': return item.parentId === (pick.parent?.id ?? null)
    case 'archive': return true
  }
}
