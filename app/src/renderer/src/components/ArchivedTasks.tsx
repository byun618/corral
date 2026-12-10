// 「보관된 작업」 보기 (LIFE-862 C11ⓓ) — 한 스페이스의 보관 일감만(`listItems` archived only). 행을 누르면 상세가 열리고 거기서 꺼내기·삭제한다.
// 보드·백로그·리스트 자료와 따로 읽는다 — 기본 읽기는 보관 일감을 빼고(D1) 이 목록만 보관 일감을 본다. `seq` 가 오르면(보관·꺼내기·삭제 뒤) 첫 쪽부터 다시 읽는다.
// 한 쪽은 출처 쪽 크기(로컬 100) — 「더 보기」 가 `nextCursor` 로 다음 쪽을 이어 붙인다. 다시 읽기가 시작되면 늦게 온 옛 쪽은 버린다.
import { useEffect, useRef, useState } from 'react'
import type { WorkItem } from '../../../shared/work.js'
import { itemUid } from '../tasks-model.js'
import { request } from '../hooks/useTasksPage.js'
import { KindIcon } from './TasksViews.js'

type Archived = { state: 'loading' } | { state: 'ready'; items: WorkItem[]; cursor: string | null; loadingMore: boolean; moreError: string | null } | { state: 'error'; message: string }

export function ArchivedTasks({ connectionId, spaceKey, seq, selectedId, onSelect }: {
  connectionId: string
  spaceKey: string
  seq: number
  selectedId: string | null
  onSelect: (uid: string) => void
}): React.JSX.Element {
  const [list, setList] = useState<Archived>({ state: 'loading' })
  /** 읽기 회차 — 첫 쪽 다시 읽기마다 오른다. 「더 보기」 답은 시작한 회차가 아직 현재일 때만 붙인다. */
  const round = useRef(0)
  useEffect(() => {
    round.current += 1
    const mine = round.current
    setList({ state: 'loading' })
    void request({ requestId: `archived:${connectionId}:${spaceKey}:${seq}:${Date.now()}`, connectionId, call: { op: 'listItems', spaceKey, cursor: null, archived: 'only' } }).then((response) => {
      if (round.current !== mine) return
      if (!response.ok) { setList({ state: 'error', message: response.error.message }); return }
      if (response.result.op !== 'listItems') { setList({ state: 'error', message: '출처 응답 모양이 다릅니다.' }); return }
      setList({ state: 'ready', items: response.result.items, cursor: response.result.nextCursor, loadingMore: false, moreError: null })
    })
  }, [connectionId, spaceKey, seq])
  const loadMore = (): void => {
    if (list.state !== 'ready' || list.cursor === null || list.loadingMore) return
    const mine = round.current
    const cursor = list.cursor
    setList({ ...list, loadingMore: true, moreError: null })
    void request({ requestId: `archived-more:${connectionId}:${spaceKey}:${Date.now()}`, connectionId, call: { op: 'listItems', spaceKey, cursor, archived: 'only' } }).then((response) => {
      if (round.current !== mine) return
      setList((current) => {
        if (current.state !== 'ready') return current
        if (!response.ok || response.result.op !== 'listItems') return { ...current, loadingMore: false, moreError: response.ok ? '출처 응답 모양이 다릅니다.' : response.error.message }
        const seen = new Set(current.items.map((entry) => entry.id))
        return { state: 'ready', items: [...current.items, ...response.result.items.filter((entry) => !seen.has(entry.id))], cursor: response.result.nextCursor, loadingMore: false, moreError: null }
      })
    })
  }

  return (
    <div className="tasks-scroll" data-tasks-scroll="archived">
      {list.state === 'loading' ? <div className="tasks-archived-note" data-archived-loading="">보관된 작업을 받는 중…</div> : null}
      {list.state === 'error' ? <div className="tasks-archived-note is-error" data-archived-error="" role="status">보관된 작업을 받지 못했습니다 — {list.message}</div> : null}
      {list.state === 'ready' && list.items.length === 0 ? <div className="tasks-archived-note" data-archived-empty="">보관된 작업이 없습니다</div> : null}
      {list.state === 'ready' && list.items.length > 0 ? (
        <div className="tasks-archived-list" data-archived-list="">
          {list.items.map((item) => {
            const uid = itemUid({ connectionId, itemId: item.id })
            return (
              <button key={item.id} type="button" className={`tasks-archived-row${selectedId === uid ? ' is-selected' : ''}`} data-archived-row={item.key} onClick={() => onSelect(uid)}>
                <KindIcon kind={item.kind} />
                <span className="tasks-row-key">{item.key}</span>
                <span className="tasks-row-title">{item.title}</span>
              </button>
            )
          })}
          {list.moreError === null ? null : <div className="tasks-archived-note is-error" data-archived-more-error="" role="status">다음 쪽을 받지 못했습니다 — {list.moreError}</div>}
          {list.cursor === null ? null : <button type="button" className="tasks-archived-more" data-archived-more="" disabled={list.loadingMore} onClick={loadMore}>{list.loadingMore ? '받는 중…' : '더 보기'}</button>}
        </div>
      ) : null}
    </div>
  )
}
