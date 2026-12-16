// 작업 부모 피커 (CORR-18 C1·C2·C13) — 상세 사이드바 「부모」 칸이 연다. 상세 hook 에 기대지 않는다: 대상 작업·후보·고름 콜백만 받는다
// (CORR-31 우클릭 「부모 바꾸기…」 가 그대로 다시 쓴다). 후보 계산은 `parent-picker-model.ts`.
// 검색(키·제목) · 「부모 없음」 · ↑ ↓ Enter · Esc 닫기. 지금 부모는 표시만 하고, 다시 골라도 부르는 쪽이 쓰기를 보내지 않는다.
import { useEffect, useRef, useState } from 'react'
import type { WorkItem } from '../../../shared/work.js'
import { filterParents } from '../parent-picker-model.js'
import { imeComposing } from '../tasks-model.js'
import { KindIcon } from './TasksViews.js'

/** 고를 수 있는 줄 — 「부모 없음」(null) 또는 후보 작업. */
type PickRow = { id: string | null; item: WorkItem | null }

export function WorkParentPicker({ item, candidates, emptyReason, onPick, onClose }: {
  /** 부모를 바꿀 작업. */
  item: WorkItem
  /** 후보 — 부르는 쪽이 `parentCandidates` 로 낸다. */
  candidates: WorkItem[]
  /** 후보가 0 일 때 보일 이유(`emptyReason`). */
  emptyReason: string
  /** 고름 — 후보 id, 「부모 없음」 은 null. */
  onPick: (parentId: string | null) => void
  onClose: () => void
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const shown = filterParents({ candidates, query })
  const rows: PickRow[] = [...(query.trim().length === 0 ? [{ id: null, item: null }] : []), ...shown.map((candidate) => ({ id: candidate.id, item: candidate }))]
  useEffect(() => inputRef.current?.focus(), [])
  useEffect(() => setActive(0), [query])
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [active])

  const onKeyDown = (event: React.KeyboardEvent): void => {
    if (imeComposing(event.nativeEvent)) return
    const last = rows.length - 1
    switch (event.key) {
      case 'ArrowDown':
        setActive((value) => (rows.length === 0 ? 0 : value >= last ? 0 : value + 1))
        break
      case 'ArrowUp':
        setActive((value) => (rows.length === 0 ? 0 : value <= 0 ? last : value - 1))
        break
      case 'Enter': {
        const row = rows[active]
        if (row !== undefined) onPick(row.id)
        break
      }
      case 'Escape':
        onClose()
        break
      default:
        return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  return (
    <div className="tasks-menu work-parent-picker" data-parent-picker={item.key} data-detail-menu="" role="dialog" aria-label={`${item.key} 부모 고르기`} onKeyDown={onKeyDown}>
      <input
        ref={inputRef}
        className="issue-inline-input work-parent-search"
        data-parent-search=""
        placeholder="키·제목으로 찾기"
        value={query}
        spellCheck={false}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div ref={listRef} className="work-parent-list" role="listbox">
        {rows.map((row, index) => (
          <button
            key={row.id ?? 'none'}
            type="button"
            role="option"
            aria-selected={index === active}
            className={`tasks-menu-row${index === active ? ' is-active' : ''}${row.id === item.parentId ? ' is-on' : ''}`}
            data-parent-pick={row.item?.key ?? 'none'}
            onMouseMove={() => setActive(index)}
            onClick={() => onPick(row.id)}
          >
            {row.item === null ? <span className="tasks-menu-name issue-muted">부모 없음</span> : (
              <>
                <KindIcon kind={row.item.kind} />
                <span className="issue-row-key">{row.item.key}</span>
                <span className="tasks-menu-name issue-row-title">{row.item.title}</span>
              </>
            )}
          </button>
        ))}
        {candidates.length === 0 ? <div className="tasks-menu-note" data-parent-empty="">{emptyReason}</div>
          : shown.length === 0 ? <div className="tasks-menu-note" data-parent-empty="query">「{query.trim()}」 에 맞는 후보가 없습니다</div> : null}
      </div>
    </div>
  )
}
