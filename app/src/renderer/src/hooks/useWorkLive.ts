// 바깥 변경 실시간 반영 (CORR-32) — 로컬 저장소 변경 신호(`window.corral.onWorkChange`)를 받아 작업 페이지 목록·열린 상세·한 줄 알림으로.
//
// - **자기·바깥** — 신호의 `origin`(그 쓰기가 지난 길의 표시, 런타임이 정한다)만 본다. `app`(이 앱이 낸 쓰기)은 아무것도 하지 않는다 —
//   자기 쓰기 뒤 다시 읽기는 지금 경로(쓰기 뒤 재조회)가 맡는다. 시각으로 가르지 않는다.
// - **로컬 출처만** — 신호는 로컬 저장소 것이라 로컬 출처 연결(`sourceId === 'local'`)에만 닿는다. Jira·LA 스페이스는 건드리지 않는다.
// - **목록(R4 1행·R4b)** — 보이는 스페이스에 닿은 바깥 신호 = 그 대상(`연결::스페이스`)의 「다시 읽기 필요」 표지(받은 시각 = 이 hook 의 시계 값).
//   표지 **뒤에 시작한** 목록 읽기(이 hook 의 것이든 다른 다시 읽기든)가 그 대상을 **받아 썼을 때만** 지운다(`accepted` — `reload` 가 부른다).
//   실패·밀림이면 남기되 저절로 다시 읽지 않는다(`asked` — 다음 신호·「다시 시도」·다른 다시 읽기가 받아들여질 때 지운다).
//   목록 읽기는 이 hook 이 한 번에 하나만 낸다 — 읽는 중 온 신호는 끝난 뒤 한 번 더. 읽기 시작 때 대상이 지금 보이는 것이 아니면(스페이스 전환) 버리고,
//   페이지가 닫혔으면 전부 버린다(다시 열기의 읽기가 맡는다).
// - **바뀐 것 없는 쓰기**(`changed: false` — 같은 값·없는 링크 삭제)는 아무것도 하지 않는다(C10b). **스페이스 연산**은 목록을 읽지 않는다 —
//   main 이 설정의 스페이스 목록을 새로 받아 push 하고, 지워지거나 보관된 스페이스는 설정에서 사라질 때의 기존 경로로 간다(C5b).
// - **상세(R4 2행)** — 신호를 `feed` 로 내보내 열린 상세(`useTaskDetail`)가 자기 작업에 닿은 것을 고른다.
// - **알림(R4 3행)** — 페이지가 열린 동안 보이는 스페이스·열린 상세에 닿은 바깥 쓰기를 짧은 창(`NOTICE_WINDOW_MS`) 동안 모아 한 줄로 낸다(건수 포함).
//   낼 때 페이지가 닫혔으면 내지 않는다.

import { useCallback, useEffect, useRef, useState } from 'react'
import { LOCAL_SOURCE_ID, LOCAL_SPACE_OPS, type LocalWorkChange } from '../../../shared/local-work.js'
import type { WorkSettingsState } from '../../../shared/work.js'
import type { SpaceData } from '../tasks-model.js'

/** 받은 바깥 신호 하나 — 로컬 연결마다 하나(`seq` 는 이 hook 안 순번). */
export type LiveEntry = { seq: number; connectionId: string; change: LocalWorkChange }
/** 상세가 읽는 신호 묶음 — `seq` 는 마지막 순번, `entries` 는 최근 것부터 잘린 꼬리(`FEED_MAX`). */
export type LiveFeed = { seq: number; entries: readonly LiveEntry[] }

/** 연발 알림을 한 줄로 묶는 창. 첫 신호부터 센다(미는 창이 아니다 — 계속 쓰는 에이전트에도 알림이 늦게나마 뜬다). */
export const NOTICE_WINDOW_MS = 800
const FEED_MAX = 64

export const EMPTY_FEED: LiveFeed = { seq: 0, entries: [] }

type Target = { connectionId: string; spaceKey: string }
/** 대상 하나의 「다시 읽기 필요」 표지 — 신호를 받은 시각(`at`)과 그 뒤 이 hook 이 읽기를 낸 시각(`asked`). 둘 다 이 hook 의 시계. */
type Mark = { at: number; asked: number }
/** 알림 묶음 — 마지막 것은 받을 때의 이름(상태·스페이스)으로 적어 둔다(뒤에 스페이스가 설정에서 빠져도 내부 id 를 내지 않게). */
type Batch = { count: number; change: LocalWorkChange; statusLabel: string | null; spaceName: string | null }
/** `reload` 가 받아 쓴 대상을 알린다 — 그 읽기를 시작한 시각(`stamp()`) 이하의 표지만 지운다. */
export type LiveAccept = { stamp: () => number; accepted: (input: { keys: readonly string[]; startedAt: number }) => void }

const FIELD_NAMES: Record<string, string> = { title: '제목', body: '본문', priority: '우선순위', dueAt: '마감' }

/** 무엇이 바뀌었는지 — 연산(상태면 새 상태 이름, 칸 바꾸기면 칸 이름). */
export function changeWhat({ change, statusLabel }: { change: LocalWorkChange; statusLabel: string | null }): string {
  switch (change.op) {
    case 'changeStatus': return `상태 → ${statusLabel ?? change.statusKey ?? '?'}`
    case 'updateItem': return `${change.fields.map((field) => FIELD_NAMES[field] ?? field).join('·') || '칸'} 바뀜`
    case 'createItem': return '만들어짐'
    case 'deleteItem': return '지워짐'
    case 'archiveItem': return '보관됨'
    case 'unarchiveItem': return '보관 풀림'
    case 'setPlacement': return '보드·백로그 위치 바뀜'
    case 'setParent': return '부모 바뀜'
    case 'changeKind': return '종류 바뀜'
    case 'reorder': return '순서 바뀜'
    case 'addRelation': return '관계 추가'
    case 'removeRelation': return '관계 삭제'
    case 'addComment': return '코멘트 추가'
    case 'updateComment': return '코멘트 수정'
    case 'deleteComment': return '코멘트 삭제'
    case 'saveWorkLink': return '작업 링크 추가'
    case 'removeWorkLink': return '작업 링크 삭제'
    case 'createSpace': return '스페이스 만들어짐'
    case 'updateSpace': return '스페이스 바뀜'
    case 'archiveSpace': return '스페이스 보관됨'
    case 'unarchiveSpace': return '스페이스 꺼냄'
    case 'deleteSpace': return '스페이스 지워짐'
    default: return '바뀜'
  }
}

/** 알림 한 줄 — `바깥 변경 — DEMO-3 상태 → 진행 중`, 연발이면 건수와 마지막 것. */
export function noticeLine({ count, change, statusLabel, spaceName }: { count: number; change: LocalWorkChange; statusLabel: string | null; spaceName: string | null }): string {
  const what = changeWhat({ change, statusLabel })
  const subject = change.item?.key ?? spaceName ?? ''
  const last = subject.length > 0 ? `${subject} ${what}` : what
  return count > 1 ? `바깥 변경 ${count}건 — 마지막: ${last}` : `바깥 변경 — ${last}`
}

export function useWorkLive({ open, settings, targets, selected, data, unanswered, reload, notify }: {
  /** 작업 페이지가 열려 있는가 — 닫혀 있으면 목록을 읽지 않고 알리지 않는다. */
  open: boolean
  settings: WorkSettingsState | null
  /** 보이는 스페이스(연결 + 스페이스). */
  targets: readonly Target[]
  /** 열린 상세의 작업 — 알림이 닿는지 본다. */
  selected: { connectionId: string; itemId: string } | null
  /** 받아 둔 목록 자료 — 알림의 상태 이름·스페이스 이름. */
  data: readonly SpaceData[]
  /** 답이 안 온 내 쓰기(카드 uid `연결::작업`) — 그 작업에 바깥 신호가 오면 그 쓰기의 답(바깥 쓰기 전 값일 수 있다) 뒤에 한 번 더 읽는다. */
  unanswered: ReadonlySet<string>
  /** 목록 다시 읽기 — `only` = 다시 읽을 대상(`연결::스페이스`, 보이는 로컬 스페이스). 다른 출처 스페이스는 읽지 않는다(C11). */
  reload: (options: { quiet: boolean; only: ReadonlySet<string> }) => Promise<unknown>
  notify: (line: string) => void
}): LiveAccept & { feed: LiveFeed } {
  const latest = useRef({ open, settings, targets, selected, data, unanswered, reload, notify })
  latest.current = { open, settings, targets, selected, data, unanswered, reload, notify }
  const [feed, setFeed] = useState<LiveFeed>(EMPTY_FEED)
  const seqRef = useRef(0)
  const clock = useRef(0)
  const marks = useRef(new Map<string, Mark>())
  const pumping = useRef(false)
  const alive = useRef(true)
  const batch = useRef<Batch | null>(null)
  const timer = useRef<number | null>(null)
  /** 바깥 신호가 닿은 작업에 답 안 온 내 쓰기가 있었다 — 그 uid → 다시 읽을 대상. 그 쓰기가 답하면(집합에서 빠지면) 표지를 다시 세운다. */
  const afterWrites = useRef(new Map<string, Set<string>>())

  /** 표지를 세우고(받은 시각 = 지금 시계) 목록 읽기를 돌린다. */
  const raise = (keys: Iterable<string>): void => {
    clock.current += 1
    for (const key of keys) marks.current.set(key, { at: clock.current, asked: marks.current.get(key)?.asked ?? 0 })
    void pumpRef.current()
  }
  const pumpRef = useRef<() => Promise<void>>(async () => {})

  /** 목록 읽기 — 한 번에 하나. 신호 뒤 아직 읽기를 내지 않은 표지가 있는 동안 돈다(R4 1행). */
  const pump = useCallback(async (): Promise<void> => {
    if (pumping.current) return
    pumping.current = true
    try {
      while (alive.current) {
        const now = latest.current
        if (!now.open) { marks.current.clear(); break }
        // 읽기 시작 때 대상이 아직 보이는가 — 아니면(스페이스 전환) 그 표지를 버린다. 전환의 읽기가 새 대상을 맡는다.
        const shown = new Set(now.targets.map((target) => `${target.connectionId}::${target.spaceKey}`))
        for (const key of [...marks.current.keys()]) if (!shown.has(key)) marks.current.delete(key)
        const due = [...marks.current].filter(([, mark]) => mark.at > mark.asked).map(([key]) => key)
        if (due.length === 0) break
        for (const key of due) marks.current.set(key, { at: marks.current.get(key)?.at ?? 0, asked: clock.current })
        // 지우는 것은 `accepted` — 받아 쓴 대상만. 실패·밀린 대상은 표지가 남고(asked ≥ at) 다음 신호까지 다시 읽지 않는다.
        await now.reload({ quiet: true, only: new Set(due) })
      }
    } finally {
      pumping.current = false
    }
  }, [])

  const stamp = useCallback((): number => clock.current, [])
  const accepted = useCallback(({ keys, startedAt }: { keys: readonly string[]; startedAt: number }): void => {
    for (const key of keys) {
      const mark = marks.current.get(key)
      if (mark !== undefined && mark.at <= startedAt) marks.current.delete(key)
    }
  }, [])

  const flush = useCallback((): void => {
    timer.current = null
    const due = batch.current
    batch.current = null
    const now = latest.current
    if (due === null || !now.open || !alive.current) return
    now.notify(noticeLine({ count: due.count, change: due.change, statusLabel: due.statusLabel, spaceName: due.spaceName }))
  }, [])

  const receive = useCallback((change: LocalWorkChange): void => {
    if (change.origin !== 'outside' || !change.changed) return
    const now = latest.current
    const locals = (now.settings?.connections ?? []).filter((connection) => connection.sourceId === LOCAL_SOURCE_ID)
    if (locals.length === 0) return
    const entries = locals.map((connection): LiveEntry => {
      seqRef.current += 1
      return { seq: seqRef.current, connectionId: connection.id, change }
    })
    const last = seqRef.current
    setFeed((current) => ({ seq: last, entries: [...current.entries, ...entries].slice(-FEED_MAX) }))
    const visible = entries.filter((entry) => now.targets.some((target) => target.connectionId === entry.connectionId && target.spaceKey === entry.change.spaceKey))
    const detail = entries.filter((entry) => now.selected !== null && entry.connectionId === now.selected.connectionId
      && (entry.change.item?.id === now.selected.itemId || entry.change.related.includes(now.selected.itemId)))
    const lists = LOCAL_SPACE_OPS.has(change.op) ? [] : visible
    if (now.open && lists.length > 0) {
      for (const entry of lists) {
        const uid = entry.change.item === null ? null : `${entry.connectionId}::${entry.change.item.id}`
        if (uid === null || !now.unanswered.has(uid)) continue
        afterWrites.current.set(uid, (afterWrites.current.get(uid) ?? new Set()).add(`${entry.connectionId}::${entry.change.spaceKey}`))
      }
      raise(lists.map((entry) => `${entry.connectionId}::${entry.change.spaceKey}`))
    }
    const touched = visible[0] ?? detail[0]
    if (!now.open || touched === undefined) return
    // 이름은 받을 때 적는다 — 상태는 받아 둔 목록 자료에서, 스페이스는 설정의 스페이스 목록에서(이름, 없으면 접두사). 내부 id 는 내지 않는다(C5b).
    const space = now.data.find((entry) => entry.connectionId === touched.connectionId && entry.spaceKey === change.spaceKey) ?? null
    const listed = now.settings?.connections.find((connection) => connection.id === touched.connectionId)?.spaces?.find((entry) => entry.key === change.spaceKey) ?? null
    const statusLabel = change.statusKey === null ? null : space?.statuses.find((status) => status.key === change.statusKey)?.label ?? null
    batch.current = { count: (batch.current?.count ?? 0) + 1, change, statusLabel, spaceName: listed?.name ?? listed?.keyPrefix ?? null }
    if (timer.current === null) timer.current = window.setTimeout(flush, NOTICE_WINDOW_MS)
  }, [flush])
  pumpRef.current = pump

  // 답이 오는 것은 요청 없이 일어난다 — 집합이 바뀔 때마다 본다(R4 — 외부 상태로 풀리는 표지). 그 쓰기의 답이 목록에 쓴 값 위로 서버를 다시 읽는다.
  useEffect(() => {
    const due = [...afterWrites.current].filter(([uid]) => !unanswered.has(uid))
    if (due.length === 0) return
    for (const [uid] of due) afterWrites.current.delete(uid)
    if (!latest.current.open) return
    raise(due.flatMap(([, keys]) => [...keys]))
  }, [unanswered])

  useEffect(() => {
    alive.current = true
    // 옛 시험의 가짜 `window.corral` 에는 이 손잡이가 없을 수 있다 — 없으면 구독하지 않는다(실제 preload 는 늘 노출한다).
    const subscribe: unknown = window.corral.onWorkChange
    const off = typeof subscribe === 'function' ? window.corral.onWorkChange(receive) : null
    return () => {
      alive.current = false
      off?.()
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = null
      batch.current = null
      marks.current.clear()
      afterWrites.current.clear()
    }
  }, [receive])

  return { feed, stamp, accepted }
}
