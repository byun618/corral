// 「보관된 작업」 보기 (LIFE-862 C11ⓓ) — 한 스페이스의 보관 일감만(`listItems` archived only). 행을 누르면 상세가 열리고 거기서 꺼내기·삭제한다.
// 보드·백로그·리스트 자료와 따로 읽는다 — 기본 읽기는 보관 일감을 빼고(D1) 이 목록만 보관 일감을 본다. `seq` 가 오르면(보관·꺼내기·삭제 뒤) 다시 읽는다.
import { useEffect, useState } from 'react'
import type { WorkItem } from '../../../shared/work.js'
import { itemUid } from '../tasks-model.js'
import { request } from '../hooks/useTasksPage.js'
import { KindIcon } from './TasksViews.js'

type Archived = { state: 'loading' } | { state: 'ready'; items: WorkItem[]; more: boolean } | { state: 'error'; message: string }

export function ArchivedTasks({ connectionId, spaceKey, seq, selectedId, onSelect }: {
  connectionId: string
  spaceKey: string
  seq: number
  selectedId: string | null
  onSelect: (uid: string) => void
}): React.JSX.Element {
  const [list, setList] = useState<Archived>({ state: 'loading' })
  useEffect(() => {
    let live = true
    void request({ requestId: `archived:${connectionId}:${spaceKey}:${seq}:${Date.now()}`, connectionId, call: { op: 'listItems', spaceKey, cursor: null, archived: 'only' } }).then((response) => {
      if (!live) return
      if (!response.ok) { setList({ state: 'error', message: response.error.message }); return }
      if (response.result.op !== 'listItems') { setList({ state: 'error', message: '출처 응답 모양이 다릅니다.' }); return }
      setList({ state: 'ready', items: response.result.items, more: response.result.nextCursor !== null })
    })
    return () => { live = false }
  }, [connectionId, spaceKey, seq])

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
          {list.more ? <div className="tasks-archived-note" data-archived-more="">더 있습니다 — 처음 한 쪽만 보입니다.</div> : null}
        </div>
      ) : null}
    </div>
  )
}
