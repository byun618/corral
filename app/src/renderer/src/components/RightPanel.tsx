// 오른쪽 패널 (LIFE-589 F1 · E1 · LIFE-682) — 머리는 Orca top 모드 activity bar(`right-sidebar-top-activity-bar.tsx`): 36px 줄에 보기 아이콘 단추
// (36×36 · 아이콘 16 · 활성 = 아래 2px 막대) + 오른쪽 끝 PanelRight 닫기. top 모드라 제목 글자는 없다. 보기 목록은 `right-panel-views.tsx` 한 곳.
// 왼쪽 가장자리 리사이저는 지금 보기의 폭을 바꾼다(보기별 폭, A3).
//
// **닫아도 마운트를 유지한다**(LIFE-589 E1ⓔ — Orca 는 언마운트하지만 corral 결정을 따른다). 보기를 바꿔도 각 보기 몸통은 마운트를 유지하고
// 안 보이는 쪽은 `hidden` — 탐색기의 펼침·선택·스크롤 상태가 사라지지 않는다(A11).
// 머리 단추 이름은 DOM 툴팁(`Tooltip` — Orca `TooltipContent side="bottom" sideOffset=6`)으로 띄운다. native `title` 은 쓰지 않는다(LIFE-755 — 실제 앱에서 안 떴다).
// 닫혀 있으면 여는 버튼은 오른쪽 위 영역 탭 줄 끝(Orca `TitlebarMainStrip` 의 `RightSidebarToggle` 자리)·작업 페이지 머리 끝에 선다 — App 이 그 자리에 넘긴다.
//
// CORR-39 — Orca activity bar 수준으로:
//   · 더보기 — 실제 줄 폭(ResizeObserver)으로 `layoutActivity` 를 돌려 넘친 보기는 더보기 메뉴로. 활성 보기는 늘 줄에, 닫기는 줄지 않는 칸
//   · 신호 — 단추 위 개수 배지(활성이면 숨김)·상태 점(활성이어도), 넘친 보기에 신호가 있으면 더보기 단추에 점. 신호는 aria-label 에 싣고 툴팁 글은 그대로
//   · 순서 — 우클릭·⇧F10·ContextMenu 키 메뉴(왼쪽/오른쪽 이동·순서 초기화)와 pointer 끌기(문턱 4px 아래는 클릭). HTML5 DnD 는 쓰지 않는다(app-region)
//   · 포커스 — 메뉴가 닫히면(Esc·선택) 그 보기(옮겼으면 옮긴 자리)·더보기 단추로 돌아간다. 적용 시점에 포커스가 body 거나 열 때 자리 그대로이고
//     목적지 단추가 아직 줄에 있을 때만(coding.md — 다른 곳으로 옮겨 간 포커스는 뺏지 않는다)
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Ref } from 'react'
import type { RightPanelView } from '../../../shared/types.js'
import type { ScmRemoteAction } from '../../../shared/scm-remote.js'
import { DEFAULT_RIGHT_PANEL_ORDER, isDefaultRightPanelOrder, layoutActivity, moveStripView, type ActivityLayout } from '../../../shared/right-panel-order.js'
import { ContextMenu, type MenuEntry } from './ContextMenu.js'
import { PanelRightIcon } from './SidebarIcons.js'
import { RIGHT_PANEL_VIEWS, viewLabel, type RightPanelViewDef } from './right-panel-views.js'
import { Tooltip } from './Tooltip.js'

/** 보기 단추 신호 — `count` 개수 배지(0·null 이면 없음), `dot` 상태 점의 접근 이름(null 이면 점 없음). */
export type ViewSignal = { count: number | null; dot: string | null }
export const NO_SIGNAL: ViewSignal = { count: null, dot: null }

/** 끌기 문턱 — 이보다 덜 움직이면 클릭(보기 선택). Orca dnd-kit PointerSensor `distance` 와 같은 자리. */
const DRAG_THRESHOLD = 4
const BUTTON_FALLBACK = 36
const MORE_FALLBACK = 32

/** 배지 글자 — 두 자리를 넘으면 99+(36px 단추를 넘지 않게). */
export function badgeText(count: number): string {
  return count > 99 ? '99+' : String(count)
}

function hasSignal(signal: ViewSignal): boolean {
  return (signal.count !== null && signal.count > 0) || signal.dot !== null
}

/** 접근 이름 — 「이름」 뒤에 신호를 붙인다(툴팁 글은 이름 그대로). */
export function signalLabel({ label, signal }: { label: string; signal: ViewSignal }): string {
  const parts = [...(signal.count !== null && signal.count > 0 ? [`변경 ${signal.count}개`] : []), ...(signal.dot === null ? [] : [signal.dot])]
  return parts.length === 0 ? label : `${label} — ${parts.join(', ')}`
}

/** 원격 동작 진행 점의 접근 이름(LIFE-831 동작 이름과 같은 말). */
const SCM_REMOTE_DOT: Record<ScmRemoteAction, string> = { fetch: '가져오기 진행 중', pull: '끌어오기 진행 중', push: '밀어넣기 진행 중', publish: '브랜치 게시 진행 중' }

/** 소스 제어 단추 신호 — 변경 수 배지 + 원격 동작 진행 점. */
export function scmSignal({ count, remote }: { count: number | null; remote: ScmRemoteAction | null }): ViewSignal {
  return { count, dot: remote === null ? null : SCM_REMOTE_DOT[remote] }
}

const viewDef = (view: RightPanelView): RightPanelViewDef | undefined => RIGHT_PANEL_VIEWS.find((entry) => entry.id === view)

export function RightPanelToggle({ label, shortcut, onToggle, placement }: { label: string; shortcut: string | null; onToggle: () => void; placement: 'tabbar' | 'head' | 'tasks' }): React.JSX.Element {
  return (
    <Tooltip
      label={shortcut === null ? label : `${label} (${shortcut})`}
      render={(trigger) => (
        <button {...trigger} type="button" className={`right-panel-toggle is-${placement}`} data-right-panel-toggle={placement} aria-label={label} onClick={onToggle}>
          <PanelRightIcon className="sidebar-head-toggle-icon" />
        </button>
      )}
    />
  )
}

type MoveAction = 'left' | 'right' | 'reset'
type HeadMenu = { kind: 'view'; view: RightPanelView; x: number; y: number } | { kind: 'more'; x: number; y: number }
/** 메뉴가 닫힌 뒤 포커스를 돌려줄 단추. */
type FocusTarget = { kind: 'view'; view: RightPanelView } | { kind: 'more' }
/** 메뉴 하나의 포커스 복귀 — 열 때 만들고 그 메뉴의 닫힘 처리만 읽는다(뒤에 열린 메뉴의 것을 지우지 않는다 — 리뷰 r1 F). `target` 은 선택이 덮는다. */
type FocusReturn = { target: FocusTarget; before: Element | null }
type DragSession = {
  view: RightPanelView
  pointerId: number
  startX: number
  startY: number
  element: HTMLElement
  /** 문턱을 넘겼나. */
  dragging: boolean
  /** Esc·blur 로 접었다 — 놓아도 순서를 바꾸지 않는다. */
  cancelled: boolean
  /** 끌기를 시작할 때의 줄 — 미리보기와 놓을 자리 계산은 이 값에서만(움직이는 단추 위치로 다시 재지 않는다). */
  layout: ActivityLayout
  /** 끈 단추를 뺀 나머지 줄 단추의 가운데 x(시작 때 잰 값). */
  centers: number[]
  to: number
  /** 미리보기를 한 번 그렸나. */
  previewed: boolean
  detach: () => void
}

type Metrics = { width: number | null; button: number; more: number }

function cssPx({ style, name, fallback }: { style: CSSStyleDeclaration; name: string; fallback: number }): number {
  const parsed = Number.parseFloat(style.getPropertyValue(name).trim())
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export function RightPanel({
  open,
  view,
  order = DEFAULT_RIGHT_PANEL_ORDER,
  shortcutOf,
  signalOf = () => NO_SIGNAL,
  onSelectView,
  onReorder = () => {},
  panelRef,
  toggleShortcut,
  onToggle,
  onResizeStart,
  bodies,
}: {
  open: boolean
  view: RightPanelView
  /** 머리 보기 순서(CORR-39) — 보기 전부. 없으면 기본 순서. */
  order?: readonly RightPanelView[]
  /** 보기 단추 툴팁의 단축키 — 설정에서 바꾼 키를 따른다. 없으면 null. */
  shortcutOf: (view: RightPanelView) => string | null
  /** 보기 단추 신호(CORR-39). */
  signalOf?: (view: RightPanelView) => ViewSignal
  onSelectView: (view: RightPanelView) => void
  /** 새 순서(보기 전부) — 이동·끌기·초기화. */
  onReorder?: (order: RightPanelView[]) => void
  panelRef: Ref<HTMLDivElement>
  toggleShortcut: string | null
  onToggle: () => void
  onResizeStart: (event: React.MouseEvent) => void
  bodies: Record<RightPanelView, React.ReactNode>
}): React.JSX.Element {
  const stripRef = useRef<HTMLDivElement | null>(null)
  const [metrics, setMetrics] = useState<Metrics>({ width: null, button: BUTTON_FALLBACK, more: MORE_FALLBACK })
  const [menu, setMenu] = useState<HeadMenu | null>(null)
  const [preview, setPreview] = useState<{ view: RightPanelView; strip: RightPanelView[] } | null>(null)
  /** 지금 열린 메뉴의 포커스 복귀 — 닫힘 처리가 떼어 간다. */
  const focusReturnRef = useRef<FocusReturn | null>(null)
  const dragRef = useRef<DragSession | null>(null)
  /** 끌기를 끝낸 단추 — 바로 뒤따르는 마우스 click 은 보기 선택이 아니다(키보드 click 은 `detail === 0` 이라 막지 않는다). */
  const suppressClickRef = useRef<RightPanelView | null>(null)

  useLayoutEffect(() => {
    const element = stripRef.current
    if (element === null) return
    const measure = (): void => {
      const style = getComputedStyle(element)
      const inner = element.getBoundingClientRect().width - (Number.parseFloat(style.paddingLeft) || 0) - (Number.parseFloat(style.paddingRight) || 0)
      // 내림 — 소수 폭에서 「다 들어간다」 로 올려 판정해 끝 단추가 잘리지 않게(리뷰 r1 E).
      const measured = inner > 0 ? Math.floor(inner) : null
      const button = cssPx({ style, name: '--right-panel-activity-btn', fallback: BUTTON_FALLBACK })
      const more = cssPx({ style, name: '--right-panel-activity-more', fallback: MORE_FALLBACK })
      setMetrics((current) => {
        // 닫혀 폭이 0 이면 마지막 잰 폭을 둔다 — 다시 열린 첫 프레임부터 그 폭의 배치(CORR-39 B5). 연 커밋의 이 layout effect 가 그리기 전에 다시 잰다.
        const width = measured ?? current.width
        return current.width === width && current.button === button && current.more === more ? current : { width, button, more }
      })
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
    // 열림이 바뀌는 커밋마다 그리기 전에 잰다 — ResizeObserver 의 setState 는 다음 프레임에 그려진다(B5).
  }, [open])

  const layout = layoutActivity({ width: metrics.width, order, active: view, button: metrics.button, more: metrics.more })
  const strip = preview === null ? layout.strip : preview.strip
  const latestLayoutRef = useRef(layout)
  latestLayoutRef.current = layout

  const buttonOf = useCallback((target: FocusTarget): HTMLElement | null => {
    const selector = target.kind === 'more' ? '[data-right-panel-more]' : `[data-right-panel-view-btn="${target.view}"]`
    return stripRef.current?.querySelector<HTMLElement>(selector) ?? null
  }, [])

  const openMenu = (next: HeadMenu): void => {
    focusReturnRef.current = { target: next.kind === 'more' ? { kind: 'more' } : { kind: 'view', view: next.view }, before: document.activeElement }
    window.corral.activateWindow()
    setMenu(next)
  }
  const closeMenu = useCallback((): void => {
    setMenu(null)
    // 이 메뉴의 복귀만 떼어 간다. 선택이면 `onAction` 이 같은 틱에 이 객체의 목적지를 바꾼다 — 목적지는 적용 시점에 읽는다.
    const entry = focusReturnRef.current
    if (entry === null) return
    setTimeout(() => {
      if (focusReturnRef.current === entry) focusReturnRef.current = null
      const button = buttonOf(entry.target)
      if (button === null || !button.isConnected || button.closest('[inert]') !== null) return
      const active = document.activeElement
      if (active === null || active === document.body || active === entry.before) button.focus({ preventScroll: true })
    }, 0)
  }, [buttonOf])

  const anchorOf = (element: HTMLElement): { x: number; y: number } => {
    const rect = element.getBoundingClientRect()
    return { x: rect.left, y: rect.bottom }
  }

  const onViewMenuAction = ({ target, action }: { target: RightPanelView; action: MoveAction }): void => {
    if (focusReturnRef.current !== null) focusReturnRef.current.target = { kind: 'view', view: target }
    switch (action) {
      case 'left':
      case 'right': {
        const index = layout.strip.indexOf(target)
        if (index < 0) return
        onReorder(moveStripView({ layout, view: target, to: action === 'left' ? index - 1 : index + 1 }))
        return
      }
      case 'reset':
        onReorder([...DEFAULT_RIGHT_PANEL_ORDER])
        return
    }
  }

  const viewMenuEntries = (target: RightPanelView): MenuEntry<MoveAction>[] => {
    const index = layout.strip.indexOf(target)
    return [
      { kind: 'item', action: 'left', label: '왼쪽으로 이동', disabled: index <= 0 },
      { kind: 'item', action: 'right', label: '오른쪽으로 이동', disabled: index < 0 || index >= layout.strip.length - 1 },
      { kind: 'sep', key: 'sep' },
      { kind: 'item', action: 'reset', label: '순서 초기화', disabled: isDefaultRightPanelOrder(order) },
    ]
  }

  const moreEntries: MenuEntry<RightPanelView>[] = layout.overflow.flatMap((id) => {
    const entry = viewDef(id)
    if (entry === undefined) return []
    const signal = signalOf(id)
    const Icon = entry.icon
    return [{
      kind: 'item' as const,
      action: id,
      label: entry.title,
      shortcut: shortcutOf(id),
      icon: <Icon className="right-panel-activity-icon" />,
      badge: signal.count !== null && signal.count > 0 ? badgeText(signal.count) : null,
      dot: signal.dot !== null,
      // 단추 aria-label 과 같은 문구(리뷰 r2 M) — 단축키는 메뉴 항목에 따로 보인다.
      ariaLabel: signalLabel({ label: entry.title, signal }),
    }]
  })

  // --- 끌기 ------------------------------------------------------------------------------------
  const endDrag = useCallback((): void => {
    const session = dragRef.current
    if (session === null) return
    dragRef.current = null
    session.detach()
    try {
      if (session.element.hasPointerCapture?.(session.pointerId)) session.element.releasePointerCapture(session.pointerId)
    } catch {
      // 이미 풀렸다.
    }
    setPreview(null)
  }, [])
  useEffect(() => endDrag, [endDrag])

  // 패널이 닫히면 머리 메뉴를 닫는다(리뷰 r2 K) — inert 칼럼 밖에 fixed 로 떠 남아 누를 수 없는 메뉴가 되지 않게. 포커스 복귀는 inert 단추라 하지 않는다.
  useEffect(() => {
    if (!open && menu !== null) closeMenu()
  }, [open, menu, closeMenu])

  // 끌기 중 줄 배치(줄·넘침)가 시작 때와 달라지면(활성·폭이 바뀜) 끌기를 접는다 — 순서 그대로, 미리보기 해제(리뷰 r2 L, B3 끌기 세션).
  useEffect(() => {
    const session = dragRef.current
    if (session === null || !session.dragging || session.cancelled) return
    const same = (left: readonly RightPanelView[], right: readonly RightPanelView[]): boolean => left.length === right.length && left.every((id, index) => id === right[index])
    if (same(session.layout.strip, layout.strip) && same(session.layout.overflow, layout.overflow)) return
    session.cancelled = true
    setPreview(null)
  })

  const startPointer = ({ event, target }: { event: React.PointerEvent<HTMLElement>; target: RightPanelView }): void => {
    if (event.button !== 0) return
    endDrag()
    suppressClickRef.current = null
    const element = event.currentTarget
    const onMove = (move: PointerEvent): void => {
      const session = dragRef.current
      if (session === null || move.pointerId !== session.pointerId || session.cancelled) return
      if (!session.dragging) {
        if (Math.abs(move.clientX - session.startX) < DRAG_THRESHOLD && Math.abs(move.clientY - session.startY) < DRAG_THRESHOLD) return
        session.dragging = true
        try {
          session.element.setPointerCapture(session.pointerId)
        } catch {
          // 캡처를 못 해도 window 듣기로 이어 간다.
        }
      }
      const to = session.centers.filter((center) => center < move.clientX).length
      if (to === session.to && session.previewed) return
      session.to = to
      session.previewed = true
      const strip = moveStripView({ layout: session.layout, view: session.view, to }).slice(0, session.layout.strip.length)
      setPreview({ view: session.view, strip })
    }
    const onUp = (up: PointerEvent): void => {
      const session = dragRef.current
      if (session === null || up.pointerId !== session.pointerId) return
      if (session.dragging) {
        suppressClickRef.current = session.view
        setTimeout(() => {
          if (suppressClickRef.current === session.view) suppressClickRef.current = null
        }, 0)
        // 창 안에서 놓으면 마지막 칸으로 확정(머리 아래여도 — 기준 C6ⓑ·r1 C), 창 밖이면 그대로. 제자리면 저장하지 않는다(줄 + 넘침을 순서로 굳히지 않게 — r1 D).
        // 확정 때 그 보기가 아직 줄에 있어야 한다(끌기 중 폭·활성이 바뀌었을 수 있다 — B3).
        const inWindow = up.clientX >= 0 && up.clientY >= 0 && up.clientX <= window.innerWidth && up.clientY <= window.innerHeight
        const moved = session.to !== session.layout.strip.indexOf(session.view)
        if (!session.cancelled && inWindow && moved && latestLayoutRef.current.strip.includes(session.view)) onReorder(moveStripView({ layout: session.layout, view: session.view, to: session.to }))
      }
      endDrag()
    }
    const cancel = (): void => {
      const session = dragRef.current
      if (session === null) return
      if (!session.dragging) {
        endDrag()
        return
      }
      session.cancelled = true
      setPreview(null)
    }
    const onKey = (key: KeyboardEvent): void => {
      if (key.key !== 'Escape' || dragRef.current?.dragging !== true) return
      key.preventDefault()
      key.stopPropagation()
      cancel()
    }
    const onPointerCancel = (cancelEvent: PointerEvent): void => {
      if (cancelEvent.pointerId !== dragRef.current?.pointerId) return
      endDrag()
    }
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onPointerCancel, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', cancel)
    const others = layout.strip.filter((id) => id !== target)
    dragRef.current = {
      view: target,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      element,
      dragging: false,
      cancelled: false,
      layout,
      centers: others.map((id) => {
        const rect = buttonOf({ kind: 'view', view: id })?.getBoundingClientRect()
        return rect === undefined ? Number.POSITIVE_INFINITY : rect.left + rect.width / 2
      }),
      to: layout.strip.indexOf(target),
      previewed: false,
      detach: () => {
        window.removeEventListener('pointermove', onMove, true)
        window.removeEventListener('pointerup', onUp, true)
        window.removeEventListener('pointercancel', onPointerCancel, true)
        window.removeEventListener('keydown', onKey, true)
        window.removeEventListener('blur', cancel)
      },
    }
  }

  const overflowSignals = layout.overflow.flatMap((id) => {
    const signal = signalOf(id)
    const entry = viewDef(id)
    return entry !== undefined && hasSignal(signal) ? [signalLabel({ label: entry.title, signal })] : []
  })

  return (
    <div className={`right-panel-column${open ? '' : ' is-closed'}`} data-right-panel={open ? 'open' : 'closed'} data-right-panel-view={view} aria-hidden={!open} inert={!open}>
      {open ? (
        <div className="right-panel-resizer" data-right-panel-resizer="" onMouseDown={onResizeStart}>
          <div className="sidebar-resizer-line" />
        </div>
      ) : null}
      <div className="right-panel" ref={panelRef}>
        <div className="right-panel-head" data-right-panel-head="">
          <div className="right-panel-activity" data-right-panel-activity="" role="toolbar" aria-label="오른쪽 패널 보기" ref={stripRef}>
            {strip.map((id) => {
              const entry = viewDef(id)
              if (entry === undefined) return null
              const label = viewLabel({ title: entry.title, shortcut: shortcutOf(entry.id) })
              const active = entry.id === view
              const signal = signalOf(entry.id)
              const Icon = entry.icon
              const dragging = preview?.view === entry.id
              return (
                <Tooltip
                  key={entry.id}
                  label={label}
                  // 문턱을 넘긴 끌기 동안은 머리 툴팁을 띄우지 않는다(CORR-39 N).
                  suppressed={preview !== null}
                  render={(trigger) => (
                    <button
                      {...trigger}
                      type="button"
                      className={`right-panel-activity-btn${active ? ' is-active' : ''}${dragging ? ' is-dragging' : ''}`}
                      data-right-panel-view-btn={entry.id}
                      aria-pressed={active}
                      aria-label={signalLabel({ label, signal })}
                      onClick={(event) => {
                        if (event.detail !== 0 && suppressClickRef.current === entry.id) {
                          suppressClickRef.current = null
                          return
                        }
                        onSelectView(entry.id)
                      }}
                      onPointerDown={(event) => startPointer({ event, target: entry.id })}
                      onContextMenu={(event) => {
                        event.preventDefault()
                        if (menu?.kind === 'view' && menu.view === entry.id) return
                        // 키보드(ContextMenu 키)가 낸 contextmenu 는 좌표가 0 — 단추 왼쪽 아래에 연다.
                        const at = event.clientX === 0 && event.clientY === 0 ? anchorOf(event.currentTarget) : { x: event.clientX, y: event.clientY }
                        openMenu({ kind: 'view', view: entry.id, ...at })
                      }}
                      onKeyDown={(event) => {
                        // VS Code·Orca 와 같은 키로 메뉴 — ⇧F10 · ContextMenu 키(Orca `activity-bar-buttons.tsx:64-78`).
                        if (!((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu')) return
                        event.preventDefault()
                        event.stopPropagation()
                        openMenu({ kind: 'view', view: entry.id, ...anchorOf(event.currentTarget) })
                      }}
                    >
                      <Icon className="right-panel-activity-icon" />
                      {active ? <span className="right-panel-activity-bar" aria-hidden /> : null}
                      {!active && signal.count !== null && signal.count > 0 ? <span className="right-panel-activity-badge" data-right-panel-badge="" aria-hidden>{badgeText(signal.count)}</span> : null}
                      {signal.dot === null ? null : <span className="right-panel-activity-dot" data-right-panel-dot="" aria-hidden />}
                    </button>
                  )}
                />
              )
            })}
            {layout.overflow.length === 0 ? null : (
              <Tooltip
                label="더보기"
                suppressed={preview !== null}
                render={(trigger) => (
                  <button
                    {...trigger}
                    type="button"
                    className="right-panel-activity-btn right-panel-activity-more"
                    data-right-panel-more=""
                    aria-haspopup="menu"
                    aria-expanded={menu?.kind === 'more'}
                    aria-label={overflowSignals.length === 0 ? '더보기' : `더보기 — ${overflowSignals.join(' · ')}`}
                    onClick={(event) => {
                      if (menu?.kind === 'more') {
                        closeMenu()
                        return
                      }
                      openMenu({ kind: 'more', ...anchorOf(event.currentTarget) })
                    }}
                  >
                    <span className="codicon right-panel-activity-icon is-codicon is-more" data-codicon="ellipsis" aria-hidden />
                    {overflowSignals.length === 0 ? null : <span className="right-panel-activity-dot" data-right-panel-dot="" aria-hidden />}
                  </button>
                )}
              />
            )}
          </div>
          <RightPanelToggle label="오른쪽 패널 닫기" shortcut={toggleShortcut} onToggle={onToggle} placement="head" />
        </div>
        {RIGHT_PANEL_VIEWS.map((entry) => (
          <div key={entry.id} className="right-panel-body" data-right-panel-body={entry.id} hidden={entry.id !== view}>
            {bodies[entry.id]}
          </div>
        ))}
      </div>
      {menu?.kind === 'view' ? (
        <ContextMenu<MoveAction>
          x={menu.x}
          y={menu.y}
          entries={viewMenuEntries(menu.view)}
          attrs={{ 'data-right-panel-menu': 'view', 'data-right-panel-menu-view': menu.view }}
          onAction={(action) => onViewMenuAction({ target: menu.view, action })}
          onClose={closeMenu}
        />
      ) : null}
      {menu?.kind === 'more' ? (
        <ContextMenu<RightPanelView>
          x={menu.x}
          y={menu.y}
          entries={moreEntries}
          className="right-panel-more-menu"
          attrs={{ 'data-right-panel-menu': 'more' }}
          toggleSelector="[data-right-panel-more]"
          onAction={(id) => {
            if (focusReturnRef.current !== null) focusReturnRef.current.target = { kind: 'view', view: id }
            onSelectView(id)
          }}
          onClose={closeMenu}
        />
      ) : null}
    </div>
  )
}
