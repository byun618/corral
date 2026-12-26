// 사이드바 좌하단 프로필 버튼 + 팝오버 (CORR-57 C9) — 활성 프로필 이름·다른 프로필 받은 함 배지, 누르면 목록·전환·새 프로필·설정으로.
//
// 키(raw/claude/popover-keys.md 표): 열린 동안 모든 키는 팝오버 뿌리에서 전파를 끊는다(사이드바·문서 버블로 안 간다). 전역 단축키(문서 캡처)는
// App 이 `onOpenChange` 를 받아 `useKeybindings` 의 `blocked` 에 더해 막는다. 목록: ↑↓·Home·End 이동, Enter 실행, Esc 닫기(포커스 버튼으로),
// Tab·PageUp·PageDown 막음. 입력 줄: Enter 확정(거절이면 이유·입력 유지), Esc 취소(목록으로), Tab 막음, 그 밖은 입력칸 기본.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ProfileChange, UserProfile } from '../../../shared/user-profiles.js'
import { useMenuBus } from '../menu-bus.js'
import { CheckIcon, PlusIcon, SettingsGearIcon, UserRoundIcon } from './SidebarIcons.js'

export type UserProfileButtonProps = {
  profiles: readonly UserProfile[]
  activeId: string
  /** 다른 프로필 받은 함 줄 수 — 0 이면 배지 없음(C8②). */
  otherInboxCount: number
  onSwitch: (id: string) => void
  onCreate: (name: string) => ProfileChange
  onOpenSettings: () => void
  onOpenChange: (open: boolean) => void
}

const ITEM_SELECTOR = '[data-user-profile-nav]'

export function UserProfileButton({ profiles, activeId, otherInboxCount, onSwitch, onCreate, onOpenSettings, onOpenChange }: UserProfileButtonProps): React.JSX.Element {
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<{ name: string; error: string | null } | null>(null)
  const active = profiles.find((profile) => profile.id === activeId) ?? null
  const openChange = useRef(onOpenChange)
  openChange.current = onOpenChange

  const close = useCallback((input: { refocus: boolean }) => {
    setOpen(false)
    setDraft(null)
    if (input.refocus) buttonRef.current?.focus()
  }, [])
  useMenuBus({ open, close: () => close({ refocus: false }) })
  useEffect(() => {
    openChange.current(open)
  }, [open])
  useEffect(() => () => openChange.current(false), [])

  // 열리면 활성 행에 포커스 — 키가 팝오버로 온다.
  useEffect(() => {
    if (!open || draft !== null) return
    const items = [...(popoverRef.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? [])]
    ;(items.find((item) => item.getAttribute('data-user-profile-item') === activeId) ?? items[0])?.focus()
  }, [open, draft === null, activeId])
  useEffect(() => {
    if (draft !== null) inputRef.current?.focus()
  }, [draft === null])

  // 바깥 mousedown — 닫고 포커스를 버튼으로(C9③). 버튼 자신은 토글이 맡는다.
  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent): void => {
      if (!(event.target instanceof Node)) return
      if (popoverRef.current?.contains(event.target) || buttonRef.current?.contains(event.target)) return
      close({ refocus: true })
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open, close])

  const submit = (): void => {
    if (draft === null) return
    const result = onCreate(draft.name)
    switch (result.kind) {
      case 'ok':
        close({ refocus: false })
        return
      case 'rejected':
        setDraft({ name: draft.name, error: result.reason })
        return
    }
  }

  const moveFocus = (step: 'next' | 'prev' | 'first' | 'last'): void => {
    const items = [...(popoverRef.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? [])]
    if (items.length === 0) return
    const at = items.findIndex((item) => item === document.activeElement)
    const next = step === 'first' ? 0 : step === 'last' ? items.length - 1 : step === 'next' ? (at + 1) % items.length : (at <= 0 ? items.length : at) - 1
    items[next]?.focus()
  }

  const onKeyDown = (event: React.KeyboardEvent): void => {
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    if (draft !== null) {
      switch (event.key) {
        case 'Enter':
          event.preventDefault()
          submit()
          return
        case 'Escape':
          event.preventDefault()
          setDraft(null)
          return
        case 'Tab':
        case 'PageUp':
        case 'PageDown':
          event.preventDefault()
          return
        default:
          return
      }
    }
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        moveFocus('next')
        return
      case 'ArrowUp':
        event.preventDefault()
        moveFocus('prev')
        return
      case 'Home':
        event.preventDefault()
        moveFocus('first')
        return
      case 'End':
        event.preventDefault()
        moveFocus('last')
        return
      case 'Escape':
        event.preventDefault()
        close({ refocus: true })
        return
      case 'Enter':
        event.preventDefault()
        if (document.activeElement instanceof HTMLElement && document.activeElement.matches(ITEM_SELECTOR)) document.activeElement.click()
        return
      case 'Tab':
      case 'PageUp':
      case 'PageDown':
      case ' ':
        event.preventDefault()
        return
      default:
        return
    }
  }

  const label = active?.name ?? ''
  return (
    <div className="user-profile" data-user-profile="">
      <button
        ref={buttonRef}
        type="button"
        className="sidebar-footer-btn user-profile-btn"
        data-user-profile-toggle=""
        title={`프로필: ${label}`}
        aria-label={otherInboxCount > 0 ? `프로필: ${label} · 다른 프로필 받은 함 ${otherInboxCount}` : `프로필: ${label}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? close({ refocus: false }) : setOpen(true))}
      >
        <UserRoundIcon className="sidebar-footer-icon" />
        <span className="user-profile-name" data-user-profile-name="">{label}</span>
        {otherInboxCount > 0 ? <span className="user-profile-badge" data-user-profile-badge="">{otherInboxCount > 99 ? '99+' : otherInboxCount}</span> : null}
      </button>
      {open ? (
        <div
          ref={popoverRef}
          className="user-profile-popover"
          data-user-profile-popover=""
          role="dialog"
          aria-label="프로필"
          // R1-7 — 뿌리도 포커스를 받을 수 있게 하고, 빈 곳(구분선·여백) mousedown 은 포커스를 옮기지 않는다 — 키가 늘 이 뿌리의 onKeyDown 을 지난다.
          tabIndex={-1}
          onMouseDown={(event) => {
            if (event.target instanceof Element && event.target.closest('button, input') === null) event.preventDefault()
          }}
          onKeyDown={onKeyDown}
        >
          <div className="user-profile-list" role="list">
            {profiles.map((profile) => (
              <button
                key={profile.id}
                type="button"
                role="listitem"
                className={`user-profile-item${profile.id === activeId ? ' is-active' : ''}`}
                data-user-profile-nav=""
                data-user-profile-item={profile.id}
                aria-current={profile.id === activeId ? 'true' : undefined}
                onClick={() => {
                  close({ refocus: false })
                  if (profile.id !== activeId) onSwitch(profile.id)
                }}
              >
                <span className="user-profile-item-name">{profile.name}</span>
                {profile.id === activeId ? <CheckIcon className="user-profile-item-check" /> : null}
              </button>
            ))}
          </div>
          <div className="user-profile-sep" />
          {draft === null ? (
            <button type="button" className="user-profile-item" data-user-profile-nav="" data-user-profile-new="" onClick={() => setDraft({ name: '', error: null })}>
              <PlusIcon className="user-profile-item-icon" />
              <span>새 프로필</span>
            </button>
          ) : (
            <div className="user-profile-new" data-user-profile-new-row="">
              <input
                ref={inputRef}
                className="user-profile-input"
                data-user-profile-new-input=""
                aria-label="새 프로필 이름"
                placeholder="프로필 이름"
                value={draft.name}
                onChange={(event) => setDraft({ name: event.target.value, error: null })}
              />
              {draft.error === null ? null : (
                <p className="user-profile-error" role="alert" data-user-profile-error="">
                  {draft.error}
                </p>
              )}
            </div>
          )}
          <button
            type="button"
            className="user-profile-item"
            data-user-profile-nav=""
            data-user-profile-settings=""
            onClick={() => {
              close({ refocus: false })
              onOpenSettings()
            }}
          >
            <SettingsGearIcon className="user-profile-item-icon" />
            <span>프로필 설정…</span>
          </button>
        </div>
      ) : null}
    </div>
  )
}
