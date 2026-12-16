// 일괄 막대 상태·쓰기 (CORR-31 C9·C10·C11). 항목·막힘은 `bulk-model.ts`, 화면은 `BulkBar`.
//
// 01-criteria R4 한 규칙:
// - **막대 고르기**: 떠 있는 고르기는 하나(연 회차). Esc·바깥 클릭·항목 실행·대상 0 에 닫힌다. 실행 때 대상을 다시 계산하고 막힘(R1)을 다시 본다 —
//   그 사이 막힌 대상이 생겼으면 보내지 않고 이유.
// - **일괄 쓰기**: 대상마다 기존 단건 경로 1건(상태·배치 = `page.move`/`changeStatus`, 우선순위·부모 = `page.writeItem`, 보관 = 메뉴 보관과 같은 요청) —
//   잠금·낙관·실패 원복은 그 경로 그대로. 단건 토스트 대신 `sink` 로 결과를 받아 **대상 전원 결과가 정해진 뒤** 토스트 1개(늦음 = 「확인 지연」).
// - **일괄 되돌리기**: 성공한 대상과 각자 이전 값. 누를 때 대상마다 단건 되돌리기 규칙 — 잠김·목록에서 빠짐(보관은 빠진 것이 정상)·그 뒤 같은 칸이 바뀜이면
//   건너뛰고 건너뛴 수를 알린다. 결과 토스트도 1개.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { WorkItem } from '../../../shared/work.js'
import { bulkGate, changes, pickLabel, type BulkAction, type BulkGate, type BulkPick, type BulkTarget } from '../bulk-model.js'
import { picksResolution, restorableResolution, rowUid } from '../tasks-model.js'
import { restoreFocus, type OpAnchor } from './useItemOps.js'
import type { ItemWriteOutcome, MoveNotice, TasksPageModel } from './useTasksPage.js'

export type BulkPicker = { seq: number; action: Exclude<BulkAction, 'archive'>; anchor: OpAnchor }

/** 대상 하나의 결과 — 성공(되돌릴 이전 값) · 실패(이유) · 확인 지연 · 조용히 끝남(세대 바뀜 등). */
type Outcome = { kind: 'ok'; target: BulkTarget; before: WorkItem } | { kind: 'failed'; key: string; message: string } | { kind: 'delayed' } | { kind: 'quiet' }

/** 보관 한 건 — TasksPage 의 메뉴 보관과 같은 요청(토스트 없이). */
export type ArchiveOne = (target: { connectionId: string; itemId: string }) => Promise<{ ok: true; key: string } | { ok: false; message: string }>

export function useTaskBulk({ page, notify, targetsNow, archiveOne, unarchiveOne, afterArchive }: {
  page: TasksPageModel
  notify: (notice: MoveNotice) => void
  /** 지금 대상 = 선택 ∩ 지금 그려진 항목(R4) — 부를 때마다 새로 계산한다. */
  targetsNow: () => BulkTarget[]
  archiveOne: ArchiveOne
  unarchiveOne: ArchiveOne
  /** 보관·꺼내기가 하나라도 성공한 뒤 — 목록·보관 목록을 한 번 다시 읽는다. */
  afterArchive: () => void
}) {
  const [picker, setPicker] = useState<BulkPicker | null>(null)
  const seqRef = useRef(0)
  const latest = useRef({ page, notify, targetsNow, archiveOne, unarchiveOne, afterArchive })
  latest.current = { page, notify, targetsNow, archiveOne, unarchiveOne, afterArchive }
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

  /** 대상 하나의 단건 쓰기 — 그 경로의 알림은 `sink` 로 받아 결과로 바꾼다. */
  const writeOne = useCallback(async ({ target, pick }: { target: BulkTarget; pick: BulkPick }): Promise<Outcome> => {
    const { page: now } = latest.current
    const { row } = target
    const { item } = row
    const heard: MoveNotice[] = []
    // 결과가 정해진 뒤에 온 알림(확인 지연 뒤의 늦은 실패·성공)은 페이지 토스트로 그대로 — 결과 토스트에 이미 「확인 지연」 으로 셌다.
    let settled = false
    const sink = (notice: MoveNotice): void => {
      if (settled) latest.current.notify(notice)
      else heard.push(notice)
    }
    const done = (outcome: Outcome): Outcome => {
      settled = true
      return outcome
    }
    const fromNotices = (): Outcome => {
      const failed = heard.find((notice) => notice.kind === 'failed')
      // 단건 경로의 실패 문구는 「키 — 이유」 — 결과 토스트가 키를 따로 붙이므로 이유만.
      if (failed?.kind === 'failed') return { kind: 'failed', key: item.key, message: failed.message.startsWith(`${item.key} — `) ? failed.message.slice(item.key.length + 3) : failed.message }
      if (heard.some((notice) => notice.kind === 'delayed')) return { kind: 'delayed' }
      return { kind: 'ok', target, before: item }
    }
    switch (pick.kind) {
      case 'status':
        await now.changeStatus({ row, statusKey: pick.statusKey, resolution: pick.resolution, sink })
        return done(fromNotices())
      case 'placement':
        await now.move({ row, intent: { kind: 'placement', placement: pick.placement }, sink })
        return done(fromNotices())
      case 'priority':
      case 'parent': {
        const outcome = await now.writeItem({
          connectionId: row.space.connectionId, spaceKey: row.space.spaceKey, itemId: item.id, sink,
          call: pick.kind === 'priority'
            ? { op: 'updateItem', itemId: item.id, fields: { priority: pick.priority }, ifVersion: null }
            : { op: 'setParent', itemId: item.id, spaceKey: item.spaceKey, parentId: pick.parent?.id ?? null, ifVersion: null },
          optimistic: (entry) => (pick.kind === 'priority' ? { ...entry, priority: pick.priority } : { ...entry, parentId: pick.parent?.id ?? null }),
        })
        return done(writeOutcome({ outcome, target }))
      }
      case 'archive': {
        const result = await latest.current.archiveOne({ connectionId: row.space.connectionId, itemId: item.id })
        return result.ok ? { kind: 'ok', target, before: item } : { kind: 'failed', key: item.key, message: result.message }
      }
    }
  }, [])

  /**
   * 되돌리기 한 건 — 단건 되돌리기 규칙(R4): 잠김·목록에서 빠짐(보관 제외)·그 뒤 같은 칸이 바뀜이면 건너뜀(`skipped`). 아니면 이전 값으로 단건 쓰기 1회.
   */
  const undoOne = useCallback(async ({ entry, pick }: { entry: Extract<Outcome, { kind: 'ok' }>; pick: BulkPick }): Promise<'done' | 'skipped' | Outcome> => {
    const { page: now } = latest.current
    const uid = rowUid(entry.target.row)
    const { before } = entry
    if (pick.kind === 'archive') {
      const result = await latest.current.unarchiveOne({ connectionId: entry.target.row.space.connectionId, itemId: before.id })
      return result.ok ? 'done' : { kind: 'failed', key: before.key, message: result.message }
    }
    const row = now.rows.find((candidate) => rowUid(candidate) === uid)
    if (row === undefined || now.busy.has(uid) || now.reading.has(uid) || !holds({ item: row.item, pick })) return 'skipped'
    const target: BulkTarget = { row, caps: entry.target.caps, lock: null }
    const back = ((): BulkPick => {
      switch (pick.kind) {
        case 'status': {
          // 원래 완료 갈래로 — 다시 쓸 수 없는 갈래(「기타」 등)면 갈래 없이 상태만(출처가 정한다).
          const restorable = restorableResolution({ item: before, picks: picksResolution(entry.target.caps) })
          return { kind: 'status', statusKey: before.statusKey, resolution: restorable.restorable ? restorable.resolution : null, label: '' }
        }
        case 'priority': return { kind: 'priority', priority: before.priority }
        case 'placement': return { kind: 'placement', placement: before.placement ?? 'board' }
        case 'parent': return { kind: 'parent', parent: before.parentId === null ? null : { id: before.parentId, key: '' } }
      }
    })()
    const outcome = await writeOne({ target, pick: back })
    return outcome.kind === 'ok' ? 'done' : outcome
  }, [writeOne])

  /** 결과 토스트 1개 — 「N건 <동작>」 + 실패·확인 지연. 성공이 있으면 「되돌리기」. */
  const report = useCallback(({ pick, outcomes }: { pick: BulkPick; outcomes: Outcome[] }) => {
    const { notify: say } = latest.current
    const done = outcomes.flatMap((outcome) => (outcome.kind === 'ok' ? [outcome] : []))
    const failed = outcomes.flatMap((outcome) => (outcome.kind === 'failed' ? [outcome] : []))
    const delayed = outcomes.filter((outcome) => outcome.kind === 'delayed').length
    const tail = [
      failed.length > 0 ? `${failed.length}건 실패 — ${failed.map((entry) => `${entry.key}(${entry.message})`).join(', ')}` : null,
      delayed > 0 ? `${delayed}건 확인 지연` : null,
    ].filter((part) => part !== null)
    if (done.length === 0) {
      if (tail.length > 0) say({ kind: 'failed', message: tail.join(' · ') })
      return
    }
    say({
      kind: 'moved',
      label: [`${done.length}건 ${pickLabel(pick)}`, ...tail].join(' · '),
      undo: () => {
        void Promise.all(done.map((entry) => undoOne({ entry, pick }))).then((results) => {
          const back = results.filter((result) => result === 'done').length
          const skipped = results.filter((result) => result === 'skipped').length
          const lost = results.flatMap((result) => (typeof result === 'object' && result.kind === 'failed' ? [result] : []))
          const parts = [
            back > 0 ? `${back}건 되돌렸습니다` : null,
            skipped > 0 ? `${skipped}건은 그 뒤 바뀌어 되돌리지 않았습니다` : null,
            lost.length > 0 ? `${lost.length}건 되돌리기 실패 — ${lost.map((entry) => `${entry.key}(${entry.message})`).join(', ')}` : null,
          ].filter((part) => part !== null)
          if (pick.kind === 'archive' && back > 0) latest.current.afterArchive()
          if (parts.length === 0) return
          if (back > 0) latest.current.notify({ kind: 'undone', label: parts.join(' · ') })
          else latest.current.notify({ kind: 'failed', message: parts.join(' · ') })
        })
        return true
      },
    })
  }, [undoOne])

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
      report({ pick, outcomes })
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

/** `writeItem` 결과 → 대상 결과. 늦음은 확인 지연, 버림(세대 바뀜)은 조용히. */
function writeOutcome({ outcome, target }: { outcome: ItemWriteOutcome; target: BulkTarget }): Outcome {
  const { item } = target.row
  switch (outcome.kind) {
    case 'ok': return { kind: 'ok', target, before: item }
    case 'failed': return { kind: 'failed', key: item.key, message: outcome.error.message }
    case 'busy': return { kind: 'failed', key: item.key, message: '앞 변경을 출처가 확인하는 중입니다' }
    case 'late': return { kind: 'delayed' }
    case 'stale': return { kind: 'quiet' }
  }
}

/** 그 뒤에도 일괄로 쓴 값 그대로인가 — 아니면 되돌리지 않는다(단건 되돌리기와 같은 규칙). */
function holds({ item, pick }: { item: WorkItem; pick: BulkPick }): boolean {
  switch (pick.kind) {
    case 'status': return item.statusKey === pick.statusKey
    case 'priority': return item.priority === pick.priority
    case 'placement': return (item.placement ?? 'board') === pick.placement
    case 'parent': return item.parentId === (pick.parent?.id ?? null)
    case 'archive': return true
  }
}
