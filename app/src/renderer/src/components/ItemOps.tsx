// 카드·행 조작 표면 (CORR-30) — 우클릭(키) 메뉴 · 리스트 칸 편집기 · 「열기 ▾」 · 완료 칸 놓기 갈래 고르기(모두 `ContextMenu`) · 마감 날짜 칸.
// 상태는 `useItemOps`, 이 파일은 그리기·키만. 메뉴 모양은 기존 `ContextMenu`(포인터 자리·창 안 밀기·↑↓ Enter → ← Esc·바깥 누름 닫힘) 그대로다.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ItemOpsModel } from '../hooks/useItemOps.js'
import { resolutionMenu } from '../item-ops-model.js'
import { dueFromInput, dueInputValue } from '../task-detail-model.js'
import { ContextMenu, clampToView } from './ContextMenu.js'
import { WorkParentPicker } from './WorkParentPicker.js'

export function ItemOpsLayer({ ops }: { ops: ItemOpsModel }): React.JSX.Element | null {
  const { surface } = ops
  if (surface === null) return null
  const { x, y } = surface.anchor
  switch (surface.kind) {
    case 'drop':
      return createPortal(
        <ContextMenu
          key={surface.seq}
          x={x}
          y={y}
          entries={resolutionMenu()}
          attrs={{ 'data-drop-resolution': surface.statusKey }}
          onClose={ops.close}
          onAction={(resolution) => ops.chooseResolution({ current: surface, resolution })}
        />,
        document.body,
      )
    case 'parent': {
      const choices = ops.parentChoices(surface.target)
      return createPortal(
        <ParentPickerAt key={surface.seq} x={x} y={y} onCancel={ops.close}>
          <WorkParentPicker item={surface.target.item} candidates={choices.candidates} emptyReason={choices.emptyReason} onPick={(parentId) => ops.pickParent({ current: surface, parentId })} onClose={ops.close} />
        </ParentPickerAt>,
        document.body,
      )
    }
    case 'due':
      return createPortal(<DuePicker key={surface.seq} x={x} y={y} value={dueInputValue(surface.target.item.dueAt)} onCancel={ops.close} onCommit={(dueAt) => ops.commitDue({ current: surface, dueAt })} />, document.body)
    case 'menu':
    case 'cell':
    case 'trees': {
      const menu = ops.menuOf(surface)
      if (menu === null) return null
      return createPortal(
        <ContextMenu
          key={surface.seq}
          x={x}
          y={y}
          entries={menu.entries}
          initialSub={surface.kind === 'menu' ? (surface.sub ?? undefined) : undefined}
          attrs={{ 'data-item-menu': surface.kind === 'cell' ? `cell:${surface.field}` : surface.kind, 'data-item-menu-key': surface.target.item.key }}
          onClose={ops.close}
          onAction={(action) => ops.choose({ current: surface, action })}
        />,
        document.body,
      )
    }
  }
}

/**
 * 마감 날짜 칸(C3 「날짜 고르기…」 · C5 마감 칸) — 날짜 입력 + 확인 · 지우기 · 취소. Enter = 확인, Esc·바깥 누름 = 보내지 않고 닫기.
 * 날짜 → ISO 는 상세와 같은 `dueFromInput`(그날 로컬 23:59:59). 모양이 아닌 값은 보내지 않는다.
 */
function DuePicker({ x, y, value, onCommit, onCancel }: { x: number; y: number; value: string; onCommit: (dueAt: string | null) => void; onCancel: () => void }): React.JSX.Element {
  const [draft, setDraft] = useState(value)
  const [position, setPosition] = useState({ left: x, top: y })
  const rootRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const latest = useRef({ onCancel })
  latest.current = { onCancel }
  useEffect(() => { inputRef.current?.focus() }, [])
  // 창 안으로 — 메뉴와 같은 밀기(`clampToView`).
  useLayoutEffect(() => {
    const element = rootRef.current
    if (element === null) return
    setPosition(clampToView({ x, y, size: element.getBoundingClientRect(), view: { width: window.innerWidth, height: window.innerHeight } }))
  }, [x, y])
  useEffect(() => {
    const onDown = (event: MouseEvent): void => {
      if (!(event.target instanceof Node && rootRef.current?.contains(event.target) === true)) latest.current.onCancel()
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      latest.current.onCancel()
    }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [])
  const parsed = dueFromInput(draft)
  const commit = (): void => { if (parsed !== undefined) onCommit(parsed) }
  return (
    <div ref={rootRef} className="ctx-menu tasks-due-picker" role="dialog" aria-label="마감 고르기" data-due-picker="" style={{ left: position.left, top: position.top }} onMouseDown={(event) => event.stopPropagation()}>
      <input
        ref={inputRef}
        type="date"
        className="tasks-due-input"
        data-due-input=""
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          commit()
        }}
      />
      <div className="tasks-due-actions">
        <button type="button" className="tasks-due-btn is-primary" data-due-commit="" disabled={parsed === undefined} onClick={commit}>확인</button>
        {value === '' ? null : <button type="button" className="tasks-due-btn" data-due-clear="" onClick={() => onCommit(null)}>지우기</button>}
        <button type="button" className="tasks-due-btn" data-due-cancel="" onClick={onCancel}>취소</button>
      </div>
    </div>
  )
}

/**
 * 우클릭 「부모 바꾸기…」 의 피커 자리(CORR-31 C12) — 메뉴를 연 자리(카드 왼쪽 아래)에 띄우고 창 안으로 민다. 바깥 누름 = 고르지 않고 닫기.
 * 검색·↑↓·Enter·Esc 는 `WorkParentPicker` 가 한다(상세 「부모」 칸과 같은 부품).
 */
function ParentPickerAt({ x, y, onCancel, children }: { x: number; y: number; onCancel: () => void; children: React.ReactNode }): React.JSX.Element {
  const [position, setPosition] = useState({ left: x, top: y })
  const rootRef = useRef<HTMLDivElement | null>(null)
  const latest = useRef({ onCancel })
  latest.current = { onCancel }
  useLayoutEffect(() => {
    const element = rootRef.current
    if (element === null) return
    setPosition(clampToView({ x, y, size: element.getBoundingClientRect(), view: { width: window.innerWidth, height: window.innerHeight } }))
  }, [x, y])
  useEffect(() => {
    const onDown = (event: MouseEvent): void => {
      if (!(event.target instanceof Node && rootRef.current?.contains(event.target) === true)) latest.current.onCancel()
    }
    window.addEventListener('mousedown', onDown, true)
    return () => window.removeEventListener('mousedown', onDown, true)
  }, [])
  return (
    <div ref={rootRef} className="tasks-parent-picker-at" data-item-parent-picker="" style={{ left: position.left, top: position.top }} onMouseDown={(event) => event.stopPropagation()}>
      {children}
    </div>
  )
}
