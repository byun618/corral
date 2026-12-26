// 레포 그룹 헤더 (CORR-58) — 이름 + 멤버 레포 수 + 접힘 화살표 + ⋯(이름 바꾸기·삭제). 레포 헤더(`RepoRow`)·「전체」 구획 머리의 부품을 따라 쌓는다.
//
// 헤더는 레포 목록의 **직계 자식**이고 멤버 레포 행은 그 뒤 형제다 — 레포 끌기 측정(`useSidebarReorder` `:scope > [data-repo]`)이 그룹 안 레포를
// 그대로 본다. 헤더 자신도 측정 키(`repoGroupKey`)로 잡혀 접힌 그룹이 최상위 한 칸으로 선다. 헤더는 끌기 손잡이가 아니다(누르면 접힘만).
//
// 이름 입력(`RepoGroupNameInput` — 새 그룹·이름 바꾸기): Enter 확정(거절이면 이유 표시·입력 유지) · Esc 취소(변화 0) · Tab 막음 · 그 밖은 입력칸 기본.
// 키는 입력칸에서 멈춘다(`stopPropagation`) — 전역 단축키는 `data-inline-rename` 을 보고 양보한다(`useKeybindings` — 카드 이름 바꾸기와 같은 길).
import { useEffect, useRef, useState } from 'react'
import { useMenuBus } from '../menu-bus.js'
import { Chevron, EllipsisIcon } from './AgentStateDot.js'

export type NameResult = { kind: 'ok' } | { kind: 'rejected'; reason: string }

export function RepoGroupNameInput({ initial, label, onSubmit, onCancel }: { initial: string; label: string; onSubmit: (name: string) => NameResult; onCancel: () => void }): React.JSX.Element {
  const [value, setValue] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<HTMLInputElement | null>(null)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  return (
    <div className="repo-group-name-edit" onClick={(event) => event.stopPropagation()}>
      <input
        ref={ref}
        className="repo-group-name-input"
        data-repo-group-name-input=""
        data-inline-rename=""
        aria-label={label}
        value={value}
        onChange={(event) => {
          setValue(event.target.value)
          setError(null)
        }}
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.nativeEvent.isComposing) return
          switch (event.key) {
            case 'Enter': {
              event.preventDefault()
              const result = onSubmit(value)
              if (result.kind === 'rejected') setError(result.reason)
              return
            }
            case 'Escape':
              event.preventDefault()
              onCancel()
              return
            case 'Tab':
              event.preventDefault()
              return
          }
        }}
        onBlur={onCancel}
      />
      {error === null ? null : (
        <p className="repo-group-name-error" data-repo-group-name-error="" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

export function RepoGroupRow({
  id,
  measureKey,
  name,
  count,
  collapsed,
  reordering,
  onToggleCollapse,
  onRename,
  onDelete,
}: {
  id: string
  /** 끌기 측정 키(`repoGroupKey(id)`). */
  measureKey: string
  name: string
  /** 지금 그려지는(필터 뒤) 멤버 레포 수. */
  count: number
  collapsed: boolean
  /** 끌어 옮기는 중 — 열린 메뉴·이름 입력을 닫는다(레포 헤더와 같다). */
  reordering: boolean
  onToggleCollapse: () => void
  onRename: (name: string) => NameResult
  onDelete: () => void
}): React.JSX.Element {
  const [menuOpen, setMenuOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [hovered, setHovered] = useState(false)

  useEffect(() => {
    if (!reordering) return
    setMenuOpen(false)
    setRenaming(false)
  }, [reordering])

  return (
    <div className="repo-group-row" data-repo={measureKey} data-repo-group={id}>
      <div className={`repo-group-head ${menuOpen ? 'is-menu-open' : ''}`} data-repo-head="">
        {renaming ? (
          <RepoGroupNameInput
            initial={name}
            label="그룹 이름"
            onSubmit={(next) => {
              const result = onRename(next)
              if (result.kind === 'ok') setRenaming(false)
              return result
            }}
            onCancel={() => setRenaming(false)}
          />
        ) : (
          <div
            className={`repo-group-title ${hovered || menuOpen ? 'is-active' : ''}`}
            data-repo-group-toggle={id}
            role="button"
            aria-expanded={!collapsed}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            onClick={() => {
              setMenuOpen(false)
              onToggleCollapse()
            }}
          >
            <Chevron direction="down" className={`repo-group-caret ${collapsed ? 'is-collapsed' : ''}`} />
            <span className="repo-group-name" data-repo-group-name={id} title={name}>
              {name}
            </span>
            <span className="repo-group-count" data-repo-group-count={id}>
              {count}
            </span>
            <button
              type="button"
              className="repo-row-action-btn repo-group-menu-toggle"
              data-repo-group-menu-toggle={id}
              title="더보기"
              aria-label="더보기"
              onClick={(event) => {
                event.stopPropagation()
                setMenuOpen((prev) => !prev)
              }}
            >
              <EllipsisIcon className="repo-row-action-icon" />
            </button>
          </div>
        )}
        {menuOpen ? (
          <RepoGroupMenu
            id={id}
            onRename={() => {
              setMenuOpen(false)
              setRenaming(true)
            }}
            onDelete={() => {
              setMenuOpen(false)
              onDelete()
            }}
            onClose={() => setMenuOpen(false)}
          />
        ) : null}
      </div>
    </div>
  )
}

/** 그룹 헤더 ⋯ — 레포 ⋯ 메뉴와 같은 규칙(메뉴 하나 · Esc · 바깥 누름 닫힘). 삭제는 확인 없이 바로(멤버는 묶이지 않은 레포로 — 해석 I-c). */
function RepoGroupMenu({ id, onRename, onDelete, onClose }: { id: string; onRename: () => void; onDelete: () => void; onClose: () => void }): React.JSX.Element {
  const ref = useRef<HTMLDivElement | null>(null)
  useMenuBus({ open: true, close: onClose })
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  useEffect(() => {
    const onDocPointerDown = (event: MouseEvent): void => {
      if (event.target instanceof Element && event.target.closest('[data-repo-group-menu-toggle]') !== null) return
      if (ref.current !== null && event.target instanceof Node && !ref.current.contains(event.target)) onClose()
    }
    document.addEventListener('mousedown', onDocPointerDown)
    return () => document.removeEventListener('mousedown', onDocPointerDown)
  }, [onClose])
  return (
    <div className="repo-row-menu" data-repo-group-menu={id} ref={ref} onClick={(event) => event.stopPropagation()}>
      <div className="repo-row-menu-item" data-repo-group-menu-rename={id} onClick={onRename}>
        <span className="repo-row-menu-glyph">✎</span>
        <span>이름 바꾸기</span>
      </div>
      <div className="repo-row-menu-sep" />
      <div className="repo-row-menu-item repo-row-menu-danger" data-repo-group-menu-delete={id} onClick={onDelete}>
        <span className="repo-row-menu-glyph">−</span>
        <span>그룹 삭제</span>
      </div>
    </div>
  )
}
