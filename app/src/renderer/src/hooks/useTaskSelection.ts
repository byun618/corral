// 작업 화면 다중 선택 (CORR-31 C6·C7) — uid 집합 + 범위 기준점. `useTasksPage` 밖에 둔다(CORR-32 가 그 파일의 다시 읽기를 고친다).
//
// 01-criteria R4 「다중 선택」 한 규칙:
// - **세우는 것**: X·⌘클릭 = 토글, Shift 클릭·Shift 이동 = 더하기. 기준점 = 마지막으로 X·⌘클릭·일반 클릭한 항목.
// - **지우는 것**: Esc 단계·일반 클릭·Enter 열기(`clear`) · 스페이스 바꾸기 · 페이지 닫힘 · **받은 목록에서 빠진 uid** — 목록(`rows`)이 바뀔 때마다 본다
//   (키·요청 때가 아니라). 보기 전환(보드·백로그·리스트)에서는 그대로다.
// - **적용 시점**: 일괄 대상 = 선택 ∩ 지금 그려진 항목 — 페이지가 그리는 배치로 거른다(이 훅은 받은 목록만 안다).
import { useCallback, useEffect, useState } from 'react'
import { rowUid, type TasksRow } from '../tasks-model.js'

export type TaskSelection = { uids: ReadonlySet<string>; anchor: string | null }

const EMPTY: TaskSelection = { uids: new Set(), anchor: null }

export function useTaskSelection({ rows, scope, open }: {
  /** 받은 목록 — 빠진 uid 는 조용히 뺀다. */
  rows: TasksRow[]
  /** 지금 스페이스(「전체」 포함) — 바뀌면 비운다. */
  scope: string
  open: boolean
}) {
  const [selection, setSelection] = useState<TaskSelection>(EMPTY)

  useEffect(() => {
    const present = new Set(rows.map(rowUid))
    setSelection((current) => {
      const kept = [...current.uids].filter((uid) => present.has(uid))
      if (kept.length === current.uids.size) return current
      return { uids: new Set(kept), anchor: current.anchor }
    })
  }, [rows])
  useEffect(() => { setSelection(EMPTY) }, [scope])
  useEffect(() => { if (!open) setSelection(EMPTY) }, [open])

  /** X·⌘클릭 — 그 항목 토글, 기준점 = 그 항목. */
  const toggle = useCallback((uid: string) => {
    setSelection((current) => {
      const uids = new Set(current.uids)
      if (uids.has(uid)) uids.delete(uid)
      else uids.add(uid)
      return { uids, anchor: uid }
    })
  }, [])
  /** Shift 클릭·Shift 이동 — 더하기만(기준점은 그대로, 없으면 `anchor`). */
  const add = useCallback(({ uids: more, anchor }: { uids: string[]; anchor: string | null }) => {
    setSelection((current) => ({ uids: new Set([...current.uids, ...more]), anchor: current.anchor ?? anchor }))
  }, [])
  /** 비우기 — 일반 클릭·Enter 는 그 항목을 기준점으로 남긴다(다음 Shift 클릭 범위의 시작). */
  const clear = useCallback((anchor: string | null = null) => {
    setSelection((current) => (current.uids.size === 0 && current.anchor === anchor ? current : { uids: new Set(), anchor }))
  }, [])

  return { selection, toggle, add, clear }
}

export type TaskSelectionModel = ReturnType<typeof useTaskSelection>
